"use strict";

// 驗證能力給予、次數、狀態與給予法術。
const createUserValidateGrants = ({
  globalScope,
  format: { isPlainObject },
  kinds: {
    LIMITS, MAX_LEVEL, EXTRA_LIMIT, RESOURCE_MAX_USES, isCombinedUses, ABILITIES, ABILITY_LABELS, CONTROL_CHARS,
    SPELL_CLASS_IDS, SPELL_SCHOOL_IDS, CLASS_OPTION_SPELL_ID_PATTERN, GRANTED_SPELL_USES, GRANTED_SPELL_SEQ_MAX,
    GRANTED_SPELL_ROW_KEYS, grantUsesSlotsByDefault, SPELL_RESOURCE_KEY, SPELL_PICK_KEYS, SPELL_ABILITY_KINDS,
    SPELL_PICK_GROUP_PATTERN, SPELL_ABILITY_PICK_KEY
  },
  common: {
    WEAPON_CATEGORIES, WEAPON_GRANT_KEYS, cleanName, ARMOR_GRANTS, takeExtras, SPELL_LEVEL_MAX, skillNames,
    damageTypes, damageLabel, abilityIds, languageIds, languageLabel, normalizeLanguageNames, conditionIds,
    conditionLabel, normalizeIdList, normalizeEquipmentItems, weaponDefinitionNames, specialArmorNames,
    normalizeWithProperty, cleanToggleStateLabel, invalidField
  }
}) => {
  // 先檢查欄位結構。完整作品及上層職業都讀入後，才有足夠資料驗證名稱、循環與型別，並以存檔的編號計算 120 字上限。
  const formulaAmount = value => isPlainObject(value) && Object.keys(value).length === 1 &&
    typeof value.formula === "string" && value.formula.trim() && value.formula.length <= UserFormulas.limits.source;
  const formulaRule = value => value.kind === "formula" && Object.keys(value).length === 2 && formulaAmount({ formula: value.formula });
  // 有作品等級表時保存欄位序號；專長和種族沒有共用表，將級距保存在規則內。
  function normalizeCombinedUses(uses, table) {
    if (!isCombinedUses(uses.kind) || typeof uses.ability !== "string" || !Object.hasOwn(ABILITY_LABELS, uses.ability)) return null;
    const bounded = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
    const field = uses.kind === "abilityFixed" ? "bonus" : table ? "column" : "stages";
    if (Object.keys(uses).some(key => !["kind", "ability", "minimum", field].includes(key))) return null;
    if (uses.minimum !== undefined && !bounded(uses.minimum, 99)) return null;
    const result = { kind: uses.kind, ability: uses.ability };
    if (uses.minimum !== undefined) result.minimum = uses.minimum;
    if (field === "bonus") return bounded(uses.bonus, 99) ? { ...result, bonus: uses.bonus } : null;
    if (table) return table.some(column => column.n === uses.column && column.kind === "number") ? { ...result, column: uses.column } : null;
    if (!Array.isArray(uses.stages) || !uses.stages.length || uses.stages.length > MAX_LEVEL) return null;
    const levels = new Set();
    for (const stage of uses.stages) {
      if (!isPlainObject(stage) || Object.keys(stage).length !== 2 || !bounded(stage.level, MAX_LEVEL) || stage.level < 1 ||
          levels.has(stage.level) || !bounded(stage.value, 99)) return null;
      levels.add(stage.level);
    }
    return { ...result, stages: uses.stages.map(({ level, value }) => ({ level, value })).sort((a, b) => a.level - b.level) };
  }

  function normalizeResource(value, budget) {
    const extras = takeExtras(value, ["uses", "recover", "label"], budget);
    if (!extras) return null;
    const uses = value.uses;
    if (!isPlainObject(uses)) return null;
    let normalizedUses = null;
    if (uses.kind === "fixed" && Object.keys(uses).length === 2 && Number.isInteger(uses.count) && uses.count >= 1 && uses.count <= RESOURCE_MAX_USES) {
      normalizedUses = { kind: "fixed", count: uses.count };
    } else if (formulaRule(uses)) {
      normalizedUses = { kind: "formula", formula: uses.formula };
    } else if (uses.kind === "proficiency" && Object.keys(uses).length === 1) {
      normalizedUses = { kind: "proficiency" };
    } else if (uses.kind === "ability" && Object.keys(uses).length === 2 && Object.hasOwn(ABILITY_LABELS, uses.ability)) {
      normalizedUses = { kind: "ability", ability: uses.ability };
    } else {
      normalizedUses = normalizeCombinedUses(uses);
    }
    if (!normalizedUses) return null;
    const recover = value.recover;
    if (!isPlainObject(recover) || Object.keys(recover).length !== 1 || ![0, 1, "all"].includes(recover.short)) return null;
    const resource = { uses: normalizedUses, recover: { short: recover.short } };
    if (value.label !== undefined) {
      const label = cleanName(value.label);
      if (!label) return null;
      resource.label = label;
    }
    return { ...resource, ...extras };
  }
  // 給予的名額：工具熟練只給技能頁的缺項提醒用（不替玩家加）；武器精通在專長列旁選。各 1～6 個。
  // 技能熟練、專精是「給予」的一項（固定或技能頁勾 N 項），提醒寫出是哪幾項。
  const COUNT_GRANTS = Object.freeze({ weaponMastery: "武器精通", tools: "工具熟練" });
  const PROFICIENCY_GRANT_MAX = 6;
  // 第一版的給予名額 proficiencies 認得的鍵（讀進來時併進 grants；skills、expertise 現在是不認得的欄位，原樣保存）。
  const LEGACY_PROFICIENCY_KEYS = Object.freeze(["skills", "expertise", "tools"]);

  // 徒手打擊傷害骰（grants.unarmedStrike 的 dice／freeHandsDice）可選的骰子，由小到大。
  const UNARMED_STRIKE_DICE = Object.freeze(["1d4", "1d6", "1d8", "1d10", "1d12"]);
  // 徒手打擊的傷害類型（沒寫是鈍擊）與攻擊用的屬性（沒寫是力量；strOrDex 是力量、敏捷取高），規劃 20.6、21.7。
  const UNARMED_DAMAGE_TYPES = Object.freeze(["bludgeoning", "piercing", "slashing"]);
  const UNARMED_DAMAGE_LABELS = Object.freeze({ bludgeoning: "鈍擊", piercing: "穿刺", slashing: "揮砍" });
  const UNARMED_ABILITIES = Object.freeze({ str: "力量", dex: "敏捷", strOrDex: "力量、敏捷取高" });

  // 作品共用的選填欄位與未識別欄位。留白與舊檔未填的儲存結果相同。
  function normalizeWorkFields(value, known, budget) {
    const fields = takeExtras(value, [...known, "workState", "formulaSeq", "formulas"], budget);
    // 正式欄位不占用整件作品保留給未來版本的額度。來源與型別要等整庫讀入後才檢查。
    if (fields && value.formulaSeq !== undefined) fields.formulaSeq = value.formulaSeq;
    if (fields && value.formulas !== undefined) {
      if (!Array.isArray(value.formulas) || value.formulas.length > UserFormulas.limits.count) return null;
      fields.formulas = [];
      for (const row of value.formulas) {
        const extras = takeExtras(row, ["n", "name", "expr", "shared"], budget);
        if (!extras || typeof row.expr !== "string" || typeof row.name !== "string" || !Number.isInteger(row.n)) return null;
        fields.formulas.push({ n: row.n, name: row.name, expr: row.expr, ...(row.shared !== undefined ? { shared: row.shared } : {}), ...extras });
      }
    }
    if (fields && value.workState !== undefined) {
      const definition = value.workState;
      const extras = takeExtras(definition, ["label", "keepOnLongRest", "grants"], budget);
      if (!extras) return null;
      const label = cleanToggleStateLabel(definition.label);
      if (!label || (definition.keepOnLongRest !== undefined && typeof definition.keepOnLongRest !== "boolean")) return null;
      fields.workState = { ...extras, label, ...(definition.keepOnLongRest ? { keepOnLongRest: true } : {}) };
      if (definition.grants !== undefined) {
        const rows = normalizeStateGrants([{ state: "self", grants: definition.grants }], new Set(["self"]), budget);
        if (!rows) return null;
        fields.workState.grants = rows[0].grants;
      }
    }
    if (!fields || value.nameEn === undefined) return fields;
    if (typeof value.nameEn !== "string") return invalidField(budget, "nameEn", "請用字串填寫英文名稱。");
    const nameEn = value.nameEn.trim();
    if (nameEn.length > LIMITS.nameEn || CONTROL_CHARS.test(nameEn)) return invalidField(budget, "nameEn", `英文名稱最多 ${LIMITS.nameEn} 字，不能含控制字元。`);
    if (nameEn) fields.nameEn = nameEn;
    return fields;
  }

  /**
   * 給予（grants）：專長、之後的子職能力與種族特質共用的形狀，對齊內容檔職業選項的 grants。編輯視窗「＋新增給予」一項一行（GRANT_ITEMS）。
   *   abilityIncrease: { choose: N, from?: [str…] }（屬性+1：只顯示文字，不自動加、不提醒）
   *   saves: [con…]（固定）或 { choose: N, from? }（玩家在專長列下方選）——豁免熟練，實際生效
   *   skills: [隱匿…]（固定）或 { choose: N, from?, expertiseIfProficient? }（技能頁勾）——只提醒，比照內建專長的 skillChoice
   *   expertise: [隱匿…] 或 { choose: N, from? }——技能專精，只提醒
   *   tools: N（工具熟練名額，只提醒）
   *   resistances: [fire…] 或 { choose: N, from? }——傷害抗性，實際生效（跑團總覽）
   *   advantage: ["隱匿", "先攻", "敏捷豁免"…] 或 { choose: N, from? }——檢定優勢（同內容檔 advantage），跑團擲前合併判定
   *   armor: [light, medium, heavy, shield, special]（護甲訓練，實際生效；special 是特殊護甲）、armorItems: [品名或 user-item-…]（指定的特殊護甲）
   *   weapons: { categories?: [simple, martial, improvised, special], items?: [武器名稱或 user-item-…], withProperty?: [{ categories, properties }] }
   *     （三種寫法取聯集；舊的 improvisedWeapons: true 讀進來時併進 categories 的 improvised）、weaponMastery: N（武器：熟練實際生效，精通在專長列下方選）
   *   unarmedStrike: { dice?, freeHandsDice?, type?（bludgeoning／piercing／slashing，沒寫是鈍擊）, ability?（str／dex／strOrDex，沒寫是力量） }
   *     （每個有 unarmedStrike 的來源是一種徒手攻擊，攻擊列旁選用哪一種，預設骰子最大的；內建專長的 YAML 也是這個形狀）
   *   languages: [elvish…] 或 { fixed?, choose: N, from? }——語言（語言代號；技能頁語言區列一行、PDF 語言欄，玩家選的在專長方框裡選）
   *   languageNames: ["鴉語"…]——自己寫的語言名稱（1～2 個、每個 ≤8 字，編輯視窗「語言」一項的「自己寫」；技能頁、PDF 語言欄、{語言} 接在固定的語言後面）
   *   immunities: [poison…]——傷害免疫；conditionImmunities: [charmed…]——狀態免疫（condition.js 的 key）；都只有固定，跑團總覽列出
   *   disadvantage: ["隱匿"…]——檢定劣勢（目標同 advantage，只有固定）
   *   darkvision: N（呎，5～300，5 的倍數）——黑暗視覺，和種族、魔鬼視界、魔法物品取最大
   *   movement: { swim?, climb?, fly?（呎數或 "speed"＝等於步行速度）, hover?: true（要有 fly）, minimum?（步行至少幾呎） }——同魔法物品，各來源同一種取最大
   *   deathSaveMinimum: N（2～19）——死亡豁免原骰低於 N 時算 N，和魔法物品取最大
   *   wildShapeMaxCr: { divisor: 2|3|4, minimum?: CR } 或 { cr: CR }（CR 寫 "1/4"、"1/2"、"1"…"10"）——德魯伊荒野形態的 CR 上限，
   *     和德魯伊本身的上限取高的（5e，character-rules.js 的 getDruidWildShapeMaxCr）；編輯視窗只有德魯伊的自訂子職能力出現這一項
   * 不認得的鍵原樣保存。空的 grants 不合格。
   */
  const advantageTargets = () => globalScope.CharacterRollModeTargets
    || ["先攻", ...skillNames(), ...ABILITIES.map(([, label]) => `${label}豁免`)];
  // 每一項的名稱、模式（fixed 固定；choose 玩家在專長方框裡選；sheet 技能頁勾；mixed 固定＋玩家選可以同時有）與可選的值。
  const GRANT_ITEMS = Object.freeze({
    abilityIncrease: { label: "屬性+1", modes: ["choose"], universe: abilityIds },
    saves: { label: "豁免熟練", modes: ["mixed"], universe: abilityIds },
    skills: { label: "技能熟練", modes: ["fixed", "sheet"], universe: skillNames },
    expertise: { label: "技能專精", modes: ["fixed", "sheet"], universe: skillNames },
    tools: { label: "工具熟練", modes: [] },
    languages: { label: "語言", modes: ["mixed"], universe: languageIds },
    resistances: { label: "傷害抗性", modes: ["mixed"], universe: damageTypes },
    immunities: { label: "傷害免疫", modes: ["fixed"], universe: damageTypes },
    conditionImmunities: { label: "狀態免疫", modes: ["fixed"], universe: conditionIds },
    advantage: { label: "檢定優勢", modes: ["mixed"], universe: advantageTargets },
    disadvantage: { label: "檢定劣勢", modes: ["fixed"], universe: advantageTargets },
    darkvision: { label: "黑暗視覺", modes: [] },
    movement: { label: "移動", modes: [] },
    deathSaveMinimum: { label: "死亡豁免", modes: [] },
    armor: { label: "護甲", modes: [] },
    weapons: { label: "武器", modes: [] },
    unarmedStrike: { label: "徒手傷害", modes: [] },
    // 只有德魯伊的自訂子職能力能加（createGrantEditor 的 allowGrant）。
    wildShapeMaxCr: { label: "荒野形態 CR 上限", modes: [], druidSubclassOnly: true },
    wildShapeAc: { label: "荒野形態 AC 下限", modes: [], stateOnly: true, bonus: true },
    wildShapeTempHp: { label: "荒野形態臨時 HP", modes: [], stateOnly: true, bonus: true },
    wildShapeCasting: { label: "荒野形態施法", modes: [], stateOnly: true },
    // B 層固定加值（第 7 步）：「＋新增給予」選單的第二組「數值加值（會改角色卡上的數字）」。
    acBonus: { label: "AC 加值", menuLabel: "增加 AC", modes: [], bonus: true },
    acMinimum: { label: "AC 下限", menuLabel: "設定 AC 下限", modes: [], bonus: true },
    acFinal: { label: "固定 AC", modes: [], bonus: true },
    unarmoredAc: { label: "無甲 AC", modes: [], bonus: true },
    mediumArmorDexMax: { label: "敏捷上限", modes: [], bonus: true },
    saveBonus: { label: "豁免加值", modes: [], bonus: true },
    checkBonus: { label: "檢定加值", modes: [], bonus: true },
    initiativeBonus: { label: "先攻加值", modes: [], bonus: true },
    speedBonus: { label: "速度加值", modes: [], bonus: true },
    hitPoints: { label: "最大 HP", modes: [], bonus: true },
    hitDieHealingBonus: { label: "短休加值", menuLabel: "短休時，每顆生命骰額外恢復 HP", modes: [], bonus: true },
    hitDieMaximum: { label: "短休生命骰取最大值", modes: [], bonus: true },
    attackBonus: { label: "攻擊加值", modes: [], bonus: true },
    spellBonus: { label: "法術加值", modes: [], bonus: true },
    // 屬性值（設為 N、+N 最高 M）只有自訂物品的奇物有（7c，21.33 第 2 項）：存在物品的 effects.abilities，不是 grants。
    abilityScore: { label: "屬性值", modes: [], bonus: true, itemOnly: true }
  });
  // 角色卡專長列下方出下拉的項目（玩家選）；說明裡用 {豁免}、{語言}、{抗性}、{優勢} 代入選的值（{劣勢} 只有固定的值）。
  const PICK_KEYS = Object.freeze(["saves", "languages", "resistances", "advantage"]);
  const GRANT_TEXT_NAMES = Object.freeze({ 豁免: "saves", 語言: "languages", 抗性: "resistances", 優勢: "advantage", 劣勢: "disadvantage" });
  const PICK_LABELS = Object.freeze({ saves: "豁免", languages: "語言", resistances: "抗性", advantage: "優勢" });
  const grantValueLabel = (key, value) => ["abilityIncrease", "saves"].includes(key) ? ABILITY_LABELS[value] || value
    : ["resistances", "immunities"].includes(key) ? damageLabel(value) : key === "languages" ? languageLabel(value)
      : key === "conditionImmunities" ? conditionLabel(value) : value;
  // 黑暗視覺、移動速度：呎數 5～300、5 的倍數；死亡豁免最低值 2～19（同魔法物品 deathSaveMinimum）。
  const FEET_MIN = 5;
  const FEET_MAX = 300;
  const isFeet = value => Number.isInteger(value) && value >= FEET_MIN && value <= FEET_MAX && value % 5 === 0;
  const DEATH_SAVE_MINIMUM = Object.freeze({ min: 2, max: 19 });
  // 荒野形態 CR 上限：判斷與文字和 character-rules.js 同一套（那支沒載入時，例如 Node 測試，用這裡的同一份規則）。
  const WILD_SHAPE_CRS = Object.freeze(["1/4", "1/2", ...Array.from({ length: 10 }, (_, index) => String(index + 1))]);
  const WILD_SHAPE_DIVISORS = Object.freeze([2, 3, 4]);
  const isWildShapeCrValue = value => globalScope.isWildShapeCrGrant ? globalScope.isWildShapeCrGrant(value)
    : isPlainObject(value) && (value.cr !== undefined ? Object.keys(value).length === 1 && WILD_SHAPE_CRS.includes(value.cr)
      : WILD_SHAPE_DIVISORS.includes(value.divisor) && Object.keys(value).every(key => key === "divisor" || key === "minimum")
        && (value.minimum === undefined || WILD_SHAPE_CRS.includes(value.minimum)));
  const wildShapeCrText = value => value.cr !== undefined ? `CR ${value.cr}`
    : `德魯伊等級 ÷ ${value.divisor}（無條件捨去${value.minimum === undefined ? "" : `，至少 ${value.minimum}`}）`;
  const MOVEMENT_MODES = Object.freeze({ swim: "游泳", climb: "攀爬", fly: "飛行" });
  const MOVEMENT_KEYS = Object.freeze([...Object.keys(MOVEMENT_MODES), "hover", "minimum"]);

  // ── B 層固定加值（第 7 步，規劃 20.5、21.33）：會改角色卡數字的給予，由 character-rules.js 經 getActiveEffectSources() 計算 ──
  //   acBonus: { value, condition? }——AC 加值；value 是 1～10、"proficiency"（熟練加值）或 { ability, minimum?: 1 }（屬性調整值，可「至少 +1」）；
  //     condition：armor 穿著護甲時、noArmor 沒穿護甲時、noShield 沒拿盾牌時、unarmored 沒穿護甲也沒拿盾牌時，沒寫是一律。
  //   unarmoredAc: { ability, condition } 或 { base, condition }——無甲 AC：10＋敏捷＋另一項屬性，或固定數字（11～20）＋敏捷；
  //     condition 是 noArmor（可以拿盾牌）或 unarmored，和職業的無甲防禦、魔法物品的基礎 AC 擇優。
  //   mediumArmorDexMax: 3——中甲（和敏捷最多 +2 的特殊護甲）的敏捷最多 +3。
  //   speedBonus: { value: 5～60（5 的倍數）, condition? }——速度加值；condition：notHeavyArmor 沒穿重甲時、unarmored，沒寫是一律。
  //   hitPoints: { perLevel: 1～5 } 或 { fixed: 1～50 }——最大 HP；每級的子職照職業等級，專長、種族照角色等級。
  //   （7b）saveBonus: { value, saves?: [屬性…] }——豁免加值，沒寫 saves 是全部豁免；checkBonus: { value, skills?: [技能…] }——檢定加值，
  //     沒寫 skills 是所有屬性檢定（技能與先攻）；initiativeBonus: { value }——先攻加值；
  //   attackBonus: { attack?, damage?, weapons? }——攻擊加值，attack／damage 是 value 的寫法、至少一個，weapons 是 melee（近戰含徒手）或 ranged，
  //     沒寫是所有武器（含徒手）。攻擊傷害也接受 ATTACK_DAMAGE_DICE。spellBonus 各欄可選 1～10，治療量另可選骰式。
  // 同一個來源重複取得只算一次（20.3）。物件裡不認得的欄位原樣保存。
  const BONUS_VALUE_MAX = 10;
  const BONUS_CONDITIONS = Object.freeze({
    acBonus: Object.freeze(["armor", "noArmor", "noShield", "unarmored"]),
    speedBonus: Object.freeze(["notHeavyArmor", "unarmored"]),
    unarmoredAc: Object.freeze(["noArmor", "unarmored"])
  });
  const BONUS_CONDITION_LABELS = Object.freeze({
    armor: "穿著護甲時", noArmor: "沒穿護甲時", noShield: "沒拿盾牌時", unarmored: "沒穿護甲也沒拿盾牌時", notHeavyArmor: "沒穿重甲時"
  });
  const SPEED_BONUS = Object.freeze({ min: 5, max: 60 });
  const UNARMORED_AC_BASE = Object.freeze({ min: 11, max: 20 });
  const AC_MINIMUM_BASE = Object.freeze({ min: 1, max: 30 });
  const HIT_POINT_BONUS = Object.freeze({ perLevel: 5, fixed: 50 });
  const MEDIUM_ARMOR_DEX_MAX = 3;
  // 自訂物品的屬性值（7c）：設為 11～30，或 +1～+10 最高 11～30（照內建魔法物品的 set／bonus＋max）。
  const ABILITY_SCORE_EFFECT = Object.freeze({ min: 11, max: 30 });

  const isBonusNumber = value => Number.isInteger(value) && value >= 1 && value <= BONUS_VALUE_MAX;
  const bonusDice = count => [3, 4, 6, 8, 10, 12, 20].map(sides => `${count}d${sides}`);
  const HEALING_BONUS_DICE = Object.freeze(bonusDice(1));
  const ATTACK_DAMAGE_DICE = Object.freeze([...HEALING_BONUS_DICE, ...bonusDice(2), ...bonusDice(3)]);
  const isFixedOrDiceBonus = (value, diceOptions) => isBonusNumber(value) || diceOptions.includes(value);
  const SPELL_BONUS_LABELS = Object.freeze({ attack: "法術命中", dc: "法術 DC", damage: "法術傷害", healing: "法術治療量" });
  const ITEM_SPELL_EFFECTS = Object.freeze({ attack: "spellAttack", dc: "spellSaveDc", damage: "spellDamage", healing: "spellHealing" });
  const SPELL_BONUS_PARTS = Object.freeze(Object.keys(SPELL_BONUS_LABELS));

  // 加值的數字：1～10、熟練加值或屬性調整值（{ ability, minimum?: 1 }）；不合格時是 null。
  function normalizeBonusValue(value) {
    if (formulaAmount(value)) return { formula: value.formula };
    if (Number.isInteger(value)) return isBonusNumber(value) ? value : null;
    if (value === "proficiency") return value;
    if (!isPlainObject(value) || !Object.keys(value).every(key => key === "ability" || key === "minimum")) return null;
    if (!abilityIds().includes(value.ability) || (value.minimum !== undefined && value.minimum !== 1)) return null;
    return { ability: value.ability, ...(value.minimum === 1 ? { minimum: 1 } : {}) };
  }

  // B 層各項的整理（normalizeGrants 呼叫）；不合格時回傳 null，沒有這一項時回傳 undefined。
  function normalizeBonusGrant(key, value, budget, { stateGrants = false } = {}) {
    if (value === undefined) return undefined;
    if (key === "acFinal") return Number.isInteger(value) && value >= 0 && value <= 99 ? value : null;
    if (key === "hitDieHealingBonus") return Number.isInteger(value) && value >= 1 && value <= 999 ? value : null;
    if (key === "hitDieMaximum") return value === true ? true : null;
    if (key === "mediumArmorDexMax") return value === MEDIUM_ARMOR_DEX_MAX ? value : null;
    const known = { acBonus: ["value", "condition"], acMinimum: ["base", "ability", "wildShapeOnly"],
      speedBonus: ["value", "condition"], unarmoredAc: ["ability", "base", "condition"],
      hitPoints: ["perLevel", "fixed"], saveBonus: ["value", "saves"], checkBonus: ["value", "skills"], initiativeBonus: ["value"],
      attackBonus: ["attack", "damage", "weapons", ...(stateGrants ? ["ability"] : [])], spellBonus: SPELL_BONUS_PARTS }[key];
    const extras = takeExtras(value, known, budget);
    if (!extras) return null;
    if (key === "acMinimum") {
      if (!Number.isInteger(value.base) || value.base < AC_MINIMUM_BASE.min || value.base > AC_MINIMUM_BASE.max ||
        (value.ability !== undefined && !abilityIds().includes(value.ability)) ||
        (value.wildShapeOnly !== undefined && typeof value.wildShapeOnly !== "boolean")) return null;
      return { base: value.base, ...(value.ability ? { ability: value.ability } : {}),
        ...(value.wildShapeOnly ? { wildShapeOnly: true } : {}), ...extras };
    }
    // 7b：豁免、檢定、先攻（範圍沒寫是全部）、攻擊（命中、傷害至少一個）、法術。
    if (["saveBonus", "checkBonus", "initiativeBonus"].includes(key)) {
      const bonus = normalizeBonusValue(value.value);
      if (bonus === null) return null;
      const rangeKey = { saveBonus: "saves", checkBonus: "skills" }[key];
      if (!rangeKey || value[rangeKey] === undefined) return { value: bonus, ...extras };
      const range = normalizeIdList(value[rangeKey], rangeKey === "saves" ? abilityIds() : skillNames());
      return range ? { value: bonus, [rangeKey]: range, ...extras } : null;
    }
    if (key === "attackBonus") {
      if (value.attack === undefined && value.damage === undefined) return null;
      if (value.weapons !== undefined && !ATTACK_BONUS_WEAPONS.includes(value.weapons) && !(stateGrants && value.weapons === "meleeWeapon")) return null;
      const parts = {};
      for (const name of ["attack", "damage"]) {
        if (value[name] === undefined) continue;
        parts[name] = name === "damage" && ATTACK_DAMAGE_DICE.includes(value[name]) ? value[name] : normalizeBonusValue(value[name]);
        if (parts[name] === null) return null;
      }
      return { ...parts, ...(value.weapons ? { weapons: value.weapons } : {}), ...(stateGrants && value.ability ? { ability: value.ability } : {}), ...extras };
    }
    if (key === "spellBonus") {
      const parts = SPELL_BONUS_PARTS.filter(part => value[part] !== undefined);
      if (!parts.length || parts.some(part => !isFixedOrDiceBonus(value[part], part === "healing" ? HEALING_BONUS_DICE : []))) return null;
      return { ...Object.fromEntries(parts.map(part => [part, value[part]])), ...extras };
    }
    const condition = value.condition;
    if (key !== "hitPoints" && condition !== undefined && !BONUS_CONDITIONS[key].includes(condition)) return null;
    if (key === "acBonus") {
      const bonus = normalizeBonusValue(value.value);
      return bonus === null ? null : { value: bonus, ...(condition ? { condition } : {}), ...extras };
    }
    if (key === "speedBonus") {
      const feet = value.value;
      if (formulaAmount(feet)) return { value: { formula: feet.formula }, ...(condition ? { condition } : {}), ...extras };
      if (!Number.isInteger(feet) || feet < SPEED_BONUS.min || feet > SPEED_BONUS.max || feet % 5 !== 0) return null;
      return { value: feet, ...(condition ? { condition } : {}), ...extras };
    }
    if (key === "unarmoredAc") {
      if (!condition || (value.ability === undefined) === (value.base === undefined)) return null;
      if (value.ability !== undefined) {
        if (!abilityIds().includes(value.ability) || value.ability === "dex") return null;
        return { ability: value.ability, condition, ...extras };
      }
      if (!Number.isInteger(value.base) || value.base < UNARMORED_AC_BASE.min || value.base > UNARMORED_AC_BASE.max) return null;
      return { base: value.base, condition, ...extras };
    }
    // hitPoints：每級或固定，只能寫一種。
    if ((value.perLevel === undefined) === (value.fixed === undefined)) return null;
    const [name, max] = value.perLevel !== undefined ? ["perLevel", HIT_POINT_BONUS.perLevel] : ["fixed", HIT_POINT_BONUS.fixed];
    if (!Number.isInteger(value[name]) || value[name] < 1 || value[name] > max) return null;
    return { [name]: value[name], ...extras };
  }
  const BONUS_GRANT_KEYS = Object.freeze(["acBonus", "acMinimum", "unarmoredAc", "mediumArmorDexMax", "saveBonus", "checkBonus", "initiativeBonus", "speedBonus", "hitPoints",
    "attackBonus", "spellBonus", "acFinal", "hitDieHealingBonus", "hitDieMaximum"]);
  const ATTACK_BONUS_WEAPONS = Object.freeze(["melee", "ranged"]);
  const ATTACK_BONUS_WEAPON_LABELS = Object.freeze({ "": "所有武器（含徒手）", melee: "近戰武器（含徒手）", ranged: "遠程武器" });
  // 摘要裡的範圍（括號內的「含徒手」省略）：「近戰武器：命中 +1、傷害 +1」。
  const ATTACK_BONUS_SUMMARY_LABELS = Object.freeze({ "": "所有武器", melee: "近戰武器", ranged: "遠程武器" });
  // 加值的文字（編輯視窗摘要、角色卡「給予：」）：「+1」「+熟練加值」「+魅力調整值」；「至少 +1」另外接在括號裡。
  const bonusValueText = value => value?.formula ? "+公式" : Number.isInteger(value) || ATTACK_DAMAGE_DICE.includes(value) ? `+${value}` : value === "proficiency" ? "+熟練加值"
    : isPlainObject(value) ? `+${ABILITY_LABELS[value.ability] || value.ability}調整值` : "";
  const bonusNotes = (value, condition) => [isPlainObject(value?.value) && value.value.minimum === 1 ? "至少 +1" : "",
    BONUS_CONDITION_LABELS[condition] || ""].filter(Boolean);

  // 固定的清單，或 { choose, from? }（choose 1～可選的項數；from 省略是全部）。
  // 豁免、抗性、優勢（mixed）的物件另可有 fixed（固定給的部分）：玩家選的範圍不含固定已給的值，fixed 與 choose 至少一個；
  // 只有 fixed 時存成清單。
  function normalizeListOrChoose(value, key, budget) {
    const item = GRANT_ITEMS[key];
    const universe = item.universe();
    const mixed = item.modes.includes("mixed");
    if (Array.isArray(value)) return mixed || item.modes.includes("fixed") ? normalizeIdList(value, universe) : null;
    // 技能熟練、專精（與屬性+1）只能固定或技能頁勾二選一：物件裡寫了 fixed 就整份拒絕，不當成不認得的欄位收下。
    if (!mixed && value?.fixed !== undefined) return null;
    const flags = key === "skills" ? ["expertiseIfProficient"] : [];
    const extras = takeExtras(value, ["choose", "from", ...(mixed ? ["fixed"] : []), ...flags], budget);
    if (!extras) return null;
    const result = {};
    if (mixed && value.fixed !== undefined) {
      const fixed = normalizeIdList(value.fixed, universe);
      if (!fixed) return null;
      result.fixed = fixed;
    }
    if (mixed && value.choose === undefined) {
      return result.fixed && value.from === undefined && !Object.keys(extras).length ? result.fixed : null;
    }
    const range = universe.filter(id => !result.fixed?.includes(id));
    if (value.from !== undefined) {
      const from = normalizeIdList(value.from, range);
      if (!from) return null;
      result.from = from;
    }
    const size = (result.from || range).length;
    if (!Number.isInteger(value.choose) || value.choose < 1 || value.choose > size) return null;
    if (value.expertiseIfProficient !== undefined) {
      if (value.expertiseIfProficient !== true) return null;
      result.expertiseIfProficient = true;
    }
    return { ...(result.fixed ? { fixed: result.fixed } : {}), choose: value.choose, ...(result.from ? { from: result.from } : {}),
      ...(result.expertiseIfProficient ? { expertiseIfProficient: true } : {}), ...extras };
  }

  const BUILTIN_TOGGLE_STATES = Object.freeze({
    "barbarian-rage": { classId: "barbarian", label: "狂暴中" },
    "druid-wild-shape": { classId: "druid", label: "荒野形態中" },
    "sorcerer-innate-sorcery": { classId: "sorcerer", label: "天生術法中" },
    "paladin-sacred-weapon": { classId: "paladin", label: "祝聖武器生效中" },
    "monk-superior-defense": { classId: "monk", label: "卓越護體中" },
    "sorcerer-dragon-wings": { classId: "sorcerer", label: "龍翼展開中" },
    "paladin-holy-nimbus": { classId: "paladin", label: "聖潔光輪中" }
  });
  const STATE_GRANT_KEYS = new Set(["resistances", "immunities", "conditionImmunities", "advantage", "disadvantage", "darkvision",
    "movement", "acBonus", "acMinimum", "unarmoredAc", "saveBonus", "checkBonus", "initiativeBonus", "speedBonus", "attackBonus", "spellBonus",
    "skills", "expertise", "acFinal", "hitDieHealingBonus", "hitDieMaximum"]);
  const WILD_SHAPE_STATE_GRANT_KEYS = new Set(["wildShapeAc", "wildShapeTempHp", "wildShapeCasting"]);
  const STATE_GRANT_MAX = 2;
  const CUSTOM_WORK_STATE_MAX = 3;
  const BUILTIN_STATE_IDS = new Set(Object.keys(BUILTIN_TOGGLE_STATES));
  const CUSTOM_STATE_ENDS_ON = Object.freeze({ incapacitated: "陷入失能", unconscious: "陷入昏迷", shortRest: "短休後" });

  function normalizeStateGrants(value, stateIds, budget) {
    if (!Array.isArray(value) || value.length > STATE_GRANT_MAX) return null;
    const entries = [];
    for (const entry of value) {
      if (!isPlainObject(entry) || Object.keys(entry).length !== 2 || !stateIds.has(entry.state) ||
        !isPlainObject(entry.grants) || !Object.keys(entry.grants).length) return null;
      const grants = { ...entry.grants };
      const wildShape = {};
      for (const key of Object.keys(grants)) {
        if (STATE_GRANT_KEYS.has(key)) continue;
        if (entry.state !== "druid-wild-shape" || !WILD_SHAPE_STATE_GRANT_KEYS.has(key)) return null;
        const item = grants[key];
        if (key === "wildShapeAc" && (!isPlainObject(item) || Object.keys(item).length !== 2 ||
          !Number.isInteger(item.base) || item.base < 10 || item.base > 20 || !abilityIds().includes(item.ability))) return null;
        if (key === "wildShapeTempHp" && (!isPlainObject(item) || Object.keys(item).length !== 1 ||
          !Number.isInteger(item.multiplier) || item.multiplier < 2 || item.multiplier > 5)) return null;
        if (key === "wildShapeCasting" && item !== true) return null;
        wildShape[key] = item;
        delete grants[key];
      }
      if (hasPlayerPickGrant(grants) || ["skills", "expertise"].some(key => grants[key] !== undefined && !Array.isArray(grants[key]))) return null;
      if (grants.attackBonus && Object.hasOwn(grants.attackBonus, "ability") && !["str", "dex"].includes(grants.attackBonus.ability)) return null;
      if (grants.spellBonus && Object.hasOwn(grants.spellBonus, "classId")) return null;
      // 這組狀態給予也可能只有荒野形態專用效果，上面已驗證。
      const normalized = Object.keys(grants).length ? normalizeGrants(grants, budget, { stateGrants: true }) : {};
      if (!normalized) return null;
      entries.push({ state: entry.state, grants: { ...normalized, ...wildShape } });
    }
    return entries;
  }

  function copyStateGrants(target, value, stateIds, budget) {
    if (value.stateGrants === undefined) return true;
    const grants = normalizeStateGrants(value.stateGrants, stateIds, budget);
    if (!grants) return false;
    if (grants.length) target.stateGrants = grants;
    return true;
  }

  function stateEffectSources(holder, source, extra = {}) {
    return (holder?.stateGrants || []).map(({ state, grants }) => ({
      source, effects: grants, picks: {}, masteries: [], state, ...extra
    }));
  }

  function normalizeGrants(value, budget = { left: EXTRA_LIMIT }, options = {}) {
    const extras = takeExtras(value, GRANT_KEYS, budget);
    if (!extras) return null;
    const grants = {};
    for (const key of ["abilityIncrease", "saves", "skills", "expertise", "languages", "resistances", "advantage"]) {
      if (value[key] === undefined) continue;
      const normalized = normalizeListOrChoose(value[key], key, budget);
      if (!normalized) return null;
      grants[key] = normalized;
    }
    if (value.languageNames !== undefined) {
      const names = normalizeLanguageNames(value.languageNames);
      if (!names) return null;
      grants.languageNames = names;
    }
    // 只有固定的清單（傷害免疫、狀態免疫、檢定劣勢）。
    for (const key of ["immunities", "conditionImmunities", "disadvantage"]) {
      if (value[key] === undefined) continue;
      const list = normalizeIdList(value[key], GRANT_ITEMS[key].universe());
      if (!list) return null;
      grants[key] = list;
    }
    if (value.darkvision !== undefined) {
      if (!isFeet(value.darkvision)) return null;
      grants.darkvision = value.darkvision;
    }
    if (value.deathSaveMinimum !== undefined) {
      const minimum = value.deathSaveMinimum;
      if (!Number.isInteger(minimum) || minimum < DEATH_SAVE_MINIMUM.min || minimum > DEATH_SAVE_MINIMUM.max) return null;
      grants.deathSaveMinimum = minimum;
    }
    if (value.wildShapeMaxCr !== undefined) {
      if (!isWildShapeCrValue(value.wildShapeMaxCr)) return null;
      grants.wildShapeMaxCr = { ...value.wildShapeMaxCr };
    }
    if (value.movement !== undefined) {
      const movement = value.movement;
      const movementExtras = takeExtras(movement, MOVEMENT_KEYS, budget);
      if (!movementExtras) return null;
      const result = {};
      for (const mode of Object.keys(MOVEMENT_MODES)) {
        if (movement[mode] === undefined) continue;
        if (movement[mode] !== "speed" && !isFeet(movement[mode])) return null;
        result[mode] = movement[mode];
      }
      if (movement.hover !== undefined) {
        if (movement.hover !== true || result.fly === undefined) return null;
        result.hover = true;
      }
      if (movement.minimum !== undefined) {
        if (!isFeet(movement.minimum)) return null;
        result.minimum = movement.minimum;
      }
      if (!Object.keys(result).some(key => key !== "hover")) return null;
      grants.movement = { ...result, ...movementExtras };
    }
    if (value.armor !== undefined) {
      const armor = normalizeIdList(value.armor, Object.keys(ARMOR_GRANTS));
      if (!armor) return null;
      grants.armor = armor;
    }
    if (value.armorItems !== undefined) {
      const items = normalizeEquipmentItems(value.armorItems, specialArmorNames());
      if (!items) return null;
      grants.armorItems = items;
    }
    // 武器（規劃 20.2）：分類、指定武器、有某些屬性的某分類武器，三種寫法可以一起寫；舊寫法 improvisedWeapons: true 併進分類的 improvised。
    if (value.weapons !== undefined || value.improvisedWeapons !== undefined) {
      if (value.improvisedWeapons !== undefined && value.improvisedWeapons !== true) return null;
      const weapons = value.weapons === undefined ? {} : value.weapons;
      const weaponExtras = takeExtras(weapons, WEAPON_GRANT_KEYS, budget);
      if (!weaponExtras) return null;
      const result = {};
      let categories = null;
      if (weapons.categories !== undefined) {
        categories = normalizeIdList(weapons.categories, Object.keys(WEAPON_CATEGORIES));
        if (!categories) return null;
      }
      if (value.improvisedWeapons === true) categories = Object.keys(WEAPON_CATEGORIES).filter(id => id === "improvised" || categories?.includes(id));
      if (categories) result.categories = categories;
      if (weapons.items !== undefined) {
        const items = normalizeEquipmentItems(weapons.items, weaponDefinitionNames());
        if (!items) return null;
        result.items = items;
      }
      if (weapons.withProperty !== undefined) {
        const groups = normalizeWithProperty(weapons.withProperty, budget);
        if (!groups) return null;
        result.withProperty = groups;
      }
      if (!Object.keys(result).length) return null;
      grants.weapons = { ...result, ...weaponExtras };
    }
    for (const key of Object.keys(COUNT_GRANTS)) {
      if (value[key] === undefined) continue;
      if (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > PROFICIENCY_GRANT_MAX) return null;
      grants[key] = value[key];
    }
    // 徒手打擊（規劃 20.6、21.7）：骰子（一般、雙手都空）、傷害類型、攻擊屬性至少一項；只寫類型或屬性時傷害照舊 1＋屬性。
    if (value.unarmedStrike !== undefined) {
      const strike = value.unarmedStrike;
      const keys = ["dice", "freeHandsDice", "type", "ability"];
      const strikeExtras = takeExtras(strike, keys, budget);
      if (!strikeExtras || keys.every(key => strike[key] === undefined)) return null;
      if ([strike.dice, strike.freeHandsDice].some(dice => dice !== undefined && !UNARMED_STRIKE_DICE.includes(dice))) return null;
      if (strike.type !== undefined && !UNARMED_DAMAGE_TYPES.includes(strike.type)) return null;
      if (strike.ability !== undefined && !Object.hasOwn(UNARMED_ABILITIES, strike.ability)) return null;
      grants.unarmedStrike = { ...(strike.dice ? { dice: strike.dice } : {}), ...(strike.freeHandsDice ? { freeHandsDice: strike.freeHandsDice } : {}),
        ...(strike.type ? { type: strike.type } : {}), ...(strike.ability ? { ability: strike.ability } : {}), ...strikeExtras };
    }
    for (const key of BONUS_GRANT_KEYS) {
      const bonus = normalizeBonusGrant(key, value[key], budget, options);
      if (bonus === null) return null;
      if (bonus !== undefined) grants[key] = bonus;
    }
    const result = { ...grants, ...extras };
    return Object.keys(result).length ? result : null;
  }

  // grants 認得的鍵；其他鍵原樣保存。
  const GRANT_KEYS = Object.freeze(["abilityIncrease", "saves", "skills", "expertise", "tools", "languages", "languageNames", "resistances", "immunities",
    "conditionImmunities", "advantage", "disadvantage", "darkvision", "movement", "deathSaveMinimum", "armor", "armorItems", "weapons",
    "improvisedWeapons", "weaponMastery", "unarmedStrike", "wildShapeMaxCr", ...BONUS_GRANT_KEYS]);

  /** 玩家選的那幾項（{ fixed?, choose, from? }）可選的值：[值…]（不含固定已給的）。 */
  const isPickGrant = value => isPlainObject(value) && Number.isInteger(value.choose);
  const pickOptions = (grants, key) => isPickGrant(grants?.[key])
    ? (grants[key].from || GRANT_ITEMS[key].universe()).filter(id => !grants[key].fixed?.includes(id)) : [];
  // 固定給的部分（清單本身，或物件的 fixed）。
  const fixedPart = value => Array.isArray(value) ? value : Array.isArray(value?.fixed) ? value.fixed : [];

  /**
   * 一格選的值（picks：{ saves|resistances|advantage: [值…] }）整理成有效的值：只留可選、不重複的，最多 choose 個。
   * 只有那一項是「玩家選」時才有；回傳 { 項目: [值…] }。
   */
  function cleanPicks(grants, picks) {
    return Object.fromEntries(PICK_KEYS.filter(key => isPickGrant(grants?.[key])).map(key => {
      const allowed = new Set(pickOptions(grants, key));
      const list = Array.isArray(picks?.[key]) ? picks[key] : [];
      return [key, [...new Set(list.filter(value => typeof value === "string" && allowed.has(value)))].slice(0, grants[key].choose)];
    }));
  }

  /**
   * 一格實際給的（純函式）：玩家選的豁免、抗性、優勢換成「固定的＋那一格選的值」（固定順序）；其他項目照原樣。不改傳入的資料。
   */
  function resolveGrants(grants, picks = {}) {
    const resolved = JSON.parse(JSON.stringify(grants || {}));
    const clean = cleanPicks(grants, picks);
    Object.entries(clean).forEach(([key, values]) => {
      const all = new Set([...fixedPart(grants[key]), ...values]);
      const universe = GRANT_ITEMS[key].universe();
      if (all.size) resolved[key] = universe.filter(item => all.has(item));
      else delete resolved[key];
    });
    return resolved;
  }

  // 說明裡的 {豁免}、{語言}、{抗性}、{優勢}、{劣勢}：固定的值或選的值用頓號連接（多格合在一起）；還沒選時寫「［豁免］」。沒有這一項時照原文。
  const GRANT_NAME_PATTERN = /\{(豁免|語言|抗性|優勢|劣勢)\}/gu;

  function fillGrantNames(text, grants, picksList = []) {
    return String(text ?? "").replace(GRANT_NAME_PATTERN, (whole, name) => {
      const key = GRANT_TEXT_NAMES[name];
      const value = grants?.[key];
      const extraNames = key === "languages" && Array.isArray(grants?.languageNames) ? grants.languageNames : [];
      if (value === undefined && extraNames.length) return extraNames.join("、");
      if (value === undefined) return whole;
      // 固定的接在前面；玩家選的還沒選時寫「［豁免］」。
      const picked = isPickGrant(value) ? [...new Set(picksList.flatMap(picks => cleanPicks(grants, picks)[key] || []))] : [];
      const labels = [...[...fixedPart(value), ...picked].map(item => grantValueLabel(key, item)), ...extraNames];
      if (isPickGrant(value) && !picked.length) labels.push(`［${name}］`);
      return labels.join("、");
    });
  }

  // 第一版的給予名額 proficiencies（skills／expertise／tools）併進 grants：技能、專精的名額換成「技能頁勾 N 項」；兩邊都寫同一項時以 grants 為準。
  function upgradeLegacyGrants(value) {
    if (value.proficiencies === undefined) return value.grants;
    const legacy = value.proficiencies;
    if (!isPlainObject(legacy) || !Object.keys(legacy).length || Object.keys(legacy).some(key => !LEGACY_PROFICIENCY_KEYS.includes(key))) return null;
    if (value.grants !== undefined && !isPlainObject(value.grants)) return null;
    const upgraded = Object.fromEntries(Object.entries(legacy).map(([key, count]) => [key, key === "tools" ? count : { choose: count }]));
    return { ...upgraded, ...(value.grants || {}) };
  }

  function normalizeGrantedSpellPayment(row) {
    const payment = {};
    if (row.use === "resource") {
      if (typeof row.resourceKey !== "string" || !SPELL_RESOURCE_KEY.test(row.resourceKey)
        || !Number.isInteger(row.resourceCost) || row.resourceCost < 1 || row.resourceCost > 999) return null;
      payment.resourceKey = row.resourceKey;
      payment.resourceCost = row.resourceCost;
    } else if (row.resourceKey !== undefined || row.resourceCost !== undefined) return null;
    if (row.allowSlots !== undefined) {
      if (typeof row.allowSlots !== "boolean" || (row.use === "prepared" && !row.allowSlots)) return null;
      if (row.allowSlots !== grantUsesSlotsByDefault(row.use)) payment.allowSlots = row.allowSlots;
    }
    return payment;
  }
  const isSpellPickKey = key => SPELL_PICK_GROUP_PATTERN.test(String(key)) || key === SPELL_ABILITY_PICK_KEY;

  // 照 ABILITIES 的順序、不重複；不合格回傳 null。
  function sortedAbilityList(list, min, max) {
    if (!Array.isArray(list) || list.length < min || list.length > max || new Set(list).size !== list.length || !list.every(id => Object.hasOwn(ABILITY_LABELS, id))) return null;
    return ABILITIES.map(([id]) => id).filter(id => list.includes(id));
  }

  function normalizeSpellAbility(value, budget) {
    if (!isPlainObject(value) || !Object.hasOwn(SPELL_ABILITY_KINDS, value.kind)) return null;
    const known = value.kind === "fixed" ? ["kind", "ability"] : value.kind === "choose" ? ["kind", "from"] : ["kind"];
    const extras = takeExtras(value, known, budget);
    if (!extras) return null;
    if (value.kind === "fixed") return Object.hasOwn(ABILITY_LABELS, value.ability) ? { kind: "fixed", ability: value.ability, ...extras } : null;
    if (value.kind === "choose") {
      const from = sortedAbilityList(value.from, 2, ABILITIES.length);
      return from ? { kind: "choose", from, ...extras } : null;
    }
    return { kind: "sheet", ...extras };
  }

  // 玩家選的篩選：環階（一個，0 是戲法）＋法表（多選，省略是任何）＋學派（多選，省略是不限）＋只能選儀式。
  function normalizeSpellPick(value, budget) {
    if (!isPlainObject(value)) return null;
    const extras = takeExtras(value, [...SPELL_PICK_KEYS], budget);
    if (!extras || !Number.isInteger(value.ring) || value.ring < 0 || value.ring > SPELL_LEVEL_MAX) return null;
    const pick = { ring: value.ring };
    if (value.classes !== undefined) {
      if (!Array.isArray(value.classes) || !value.classes.length || new Set(value.classes).size !== value.classes.length || !value.classes.every(id => SPELL_CLASS_IDS.includes(id))) return null;
      pick.classes = SPELL_CLASS_IDS.filter(id => value.classes.includes(id));
    }
    const schools = Object.values(SPELL_SCHOOL_IDS);
    if (value.schools !== undefined) {
      if (!Array.isArray(value.schools) || !value.schools.length || new Set(value.schools).size !== value.schools.length || !value.schools.every(id => schools.includes(id))) return null;
      pick.schools = schools.filter(id => value.schools.includes(id));
    }
    if (value.ritual !== undefined && (value.ritual !== true || value.ring === 0)) return null;
    if (value.ritual) pick.ritual = true;
    return { ...pick, ...extras };
  }

  /**
   * 一處（專長、子職能力、種族特質）的給予法術：回傳 { spells?, spellSeq?, spellAbility? }（沒寫的鍵不放），不合格回傳 null（整份拒絕）。
   * max 是這一處最多幾列；minLevel 是列的取得等級下限（子職能力、種族特質的等級）。
   */
  function normalizeGrantedSpells(value, budget, max, minLevel = 1, allowModes = false) {
    const result = {};
    if (value.spellSeq !== undefined && (!Number.isInteger(value.spellSeq) || value.spellSeq < 1 || value.spellSeq > GRANTED_SPELL_SEQ_MAX)) return null;
    if (value.spells !== undefined) {
      if (!Array.isArray(value.spells) || !value.spells.length || value.spells.length > max) return null;
      const numbers = new Set();
      const spells = [];
      for (const row of value.spells) {
        if (!isPlainObject(row)) return null;
        const extras = takeExtras(row, [...GRANTED_SPELL_ROW_KEYS], budget);
        if (!extras || !Number.isInteger(row.n) || row.n < 1 || row.n > (value.spellSeq ?? 0) || numbers.has(row.n)) return null;
        numbers.add(row.n);
        if (!Object.hasOwn(GRANTED_SPELL_USES, row.use) || (row.spell === undefined) === (row.pick === undefined)) return null;
        const entry = { n: row.n };
        if (row.modeCondition !== undefined) {
          if (!allowModes) return null;
          entry.modeCondition = row.modeCondition;
        }
        if (row.level !== undefined) {
          if (!Number.isInteger(row.level) || row.level < minLevel || row.level > MAX_LEVEL) return null;
          entry.level = row.level;
        }
        if (row.spell !== undefined) {
          if (typeof row.spell !== "string" || !CLASS_OPTION_SPELL_ID_PATTERN.test(row.spell)) return null;
          entry.spell = row.spell;
        } else {
          const pick = normalizeSpellPick(row.pick, budget);
          if (!pick) return null;
          entry.pick = pick;
        }
        entry.use = row.use;
        const payment = normalizeGrantedSpellPayment(row);
        if (!payment) return null;
        spells.push({ ...entry, ...payment, ...extras });
      }
      result.spells = spells;
    }
    if (value.spellAbility !== undefined) {
      const ability = normalizeSpellAbility(value.spellAbility, budget);
      if (!ability) return null;
      result.spellAbility = ability;
    }
    if (value.spellSeq !== undefined) result.spellSeq = value.spellSeq;
    // 角色卡不顯示「給予法術」那一行（只在不顯示時寫 true；同 hideGrantLine，12-02）。
    if (value.hideSpellLine !== undefined && typeof value.hideSpellLine !== "boolean") return null;
    if (value.hideSpellLine) result.hideSpellLine = true;
    return result;
  }

  // 選項的給予只能給固定的值：玩家選（豁免、語言、抗性、優勢）與武器精通名額不收（選項本身已經是選擇）。
  const hasPlayerPickGrant = grants => PICK_KEYS.some(key => isPickGrant(grants?.[key])) || Boolean(grants?.weaponMastery);

  return Object.freeze({
    formulaAmount, formulaRule, normalizeCombinedUses, normalizeResource, COUNT_GRANTS, PROFICIENCY_GRANT_MAX, UNARMED_STRIKE_DICE,
    UNARMED_DAMAGE_TYPES, UNARMED_DAMAGE_LABELS, UNARMED_ABILITIES, normalizeWorkFields, advantageTargets,
    GRANT_ITEMS, PICK_KEYS, GRANT_TEXT_NAMES, PICK_LABELS, grantValueLabel, FEET_MIN, FEET_MAX, isFeet,
    DEATH_SAVE_MINIMUM, WILD_SHAPE_CRS, WILD_SHAPE_DIVISORS, isWildShapeCrValue, wildShapeCrText, MOVEMENT_MODES,
    MOVEMENT_KEYS, BONUS_VALUE_MAX, BONUS_CONDITIONS, BONUS_CONDITION_LABELS, SPEED_BONUS, UNARMORED_AC_BASE,
    AC_MINIMUM_BASE, HIT_POINT_BONUS, MEDIUM_ARMOR_DEX_MAX, ABILITY_SCORE_EFFECT, isBonusNumber,
    HEALING_BONUS_DICE, ATTACK_DAMAGE_DICE, isFixedOrDiceBonus, SPELL_BONUS_LABELS, ITEM_SPELL_EFFECTS,
    SPELL_BONUS_PARTS, normalizeBonusGrant, BONUS_GRANT_KEYS, ATTACK_BONUS_WEAPON_LABELS,
    ATTACK_BONUS_SUMMARY_LABELS, bonusValueText, bonusNotes, BUILTIN_TOGGLE_STATES, STATE_GRANT_KEYS,
    WILD_SHAPE_STATE_GRANT_KEYS, STATE_GRANT_MAX, CUSTOM_WORK_STATE_MAX, BUILTIN_STATE_IDS, CUSTOM_STATE_ENDS_ON,
    copyStateGrants, stateEffectSources, normalizeGrants, GRANT_KEYS, isPickGrant, pickOptions, fixedPart,
    cleanPicks, resolveGrants, fillGrantNames, upgradeLegacyGrants, normalizeGrantedSpellPayment, isSpellPickKey,
    normalizeGrantedSpells, hasPlayerPickGrant
  });
};
