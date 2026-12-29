// 法術目錄（SpellCatalog）：法術資料來自 content/srd/spells 的內容檔，npm run build 產生 spell-content.generated.js
// （spellRules、spellText，須在本檔之前載入）。本檔只建立索引與公開 API，不另存規則資料。
// 只有角色可用的法術（spellRules 的 playable，有網站版）進入 getSpell／getAllSpells／職業法表等 API；只供查閱的 SRD 法術不在其中。
// 使用者法術層（自創法術，user-content.js 由內容庫呼叫 setUserSpells）：getSpell、getClassIds、getDisplayName、getSchool、
// getSpellHeader、getCastingTimes、isRitual、isConcentration、getTabletopText、getItemSpell 認得自創法術；列清單的 getAllSpells／getSpells／getSpellIds
// 預設也含（排在每一環最後），只有快速創角帶 { includeUser: false }。SRD 查閱用的 getReferenceSpell／getAllReferenceSpells／
// compatSpellList、名稱轉 ID 的 resolveSpellId、施法自動化的 getCastMetadata 等只有內建法術。
globalThis.SpellCatalog = (() => {
  if (typeof spellRules === "undefined" || typeof spellText === "undefined") {
    throw new Error("法術資料（spell-content.generated.js）尚未載入：請先執行 npm run build");
  }
  const CLASS_IDS = Object.freeze(["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"]);

  // 本機私人資料與公開產物分開，建立索引前才合併。
  const pack = typeof privateSpellContent !== "undefined" ? privateSpellContent : [];
  let privateSpellCount = 0;
  if (pack.length) {
    for (const [id, rules, text] of pack) {
      // 既有法術的私人版說明沿用同一個 ID 和規則，保留標頭、跑團變體等其他文字。
      if (rules === null) {
        if (spellRules[id]?.source !== "srd" || !Object.hasOwn(spellText, id)) throw new Error("私人法術說明缺少對應的 SRD 網站版：" + id);
        spellText[id] = { ...spellText[id], desc: text.desc, references: text.references };
        continue;
      }
      if (Object.hasOwn(spellRules, id)) throw new Error("私人法術 ID 與公開法術重複：" + id);
      spellRules[id] = rules;
      spellText[id] = text;
      privateSpellCount++;
    }
  }
  const ruleEntries = Object.entries(spellRules);
  if (privateSpellCount) {
    ruleEntries.sort(([a, left], [b, right]) => left.level - right.level || (a < b ? -1 : a > b ? 1 : 0));
  }

  // 同一 ID 只換顯示名稱。保留公開名稱，讓舊存檔及跨版本的文字引用仍能解析。
  const localNames = typeof privateSpellNames !== "undefined" ? privateSpellNames : {};
  function spellNames(id, rules) {
    const local = Object.hasOwn(localNames, id) ? localNames[id] : null;
    const aliases = [...(rules.formerNames || [])];
    if (local) aliases.push(rules.name, ...(local.formerNames || []));
    return {
      nameZh: local?.name ?? rules.name, nameEn: local?.nameEn ?? rules.nameEn,
      ...(local ? { publicNameZh: rules.name, publicNameEn: rules.nameEn } : {}),
      ...(aliases.length ? { aliasesZh: Object.freeze(aliases) } : {})
    };
  }

  // spellRules 依環階、再依 spellId 排序；每個法術的紀錄只建立一次並有永久 ID。
  const spellsById = Object.freeze(Object.fromEntries(ruleEntries
    .filter(([, rules]) => rules.playable)
    .map(([spellId, rules]) => [spellId, Object.freeze({
      spellId,
      ...spellNames(spellId, rules),
      get name() { return `${this.nameZh} ${this.nameEn}`; },
      desc: spellText[spellId].desc,
      level: rules.level
    })])));

  // 職業法表只存 ID；依環階分組由各法術的 level 決定。
  const fullSpellIdsByClass = Object.freeze(Object.fromEntries(CLASS_IDS.map(classId => [classId,
    Object.freeze(Object.keys(spellsById).filter(spellId => spellRules[spellId].classes.includes(classId)))])));

  const classIdsBySpellId = new Map();
  for (const [classId, spellIds] of Object.entries(fullSpellIdsByClass)) {
    for (const spellId of new Set(spellIds)) {
      if (!classIdsBySpellId.has(spellId)) classIdsBySpellId.set(spellId, []);
      classIdsBySpellId.get(spellId).push(classId);
    }
  }

  // ── 使用者法術層（自創法術）──
  // 每一筆：{ spellId, nameZh, level, school（學派 ID）, classes, header, spell }；由 setUserSpells 整份換掉。
  let userSpellsById = new Map();
  let userRevision = 0;
  const USER_SPELL_ID_PATTERN = /^custom-spell-[A-Za-z0-9_.:-]{1,80}$/;
  const isUserSpell = spellId => typeof spellId === "string" && userSpellsById.has(spellId);
  const userRecord = spellId => isUserSpell(spellId) ? userSpellsById.get(spellId) : undefined;
  const includesUser = options => options?.includeUser !== false;

  const DAMAGE_TYPE_LABELS = Object.freeze({
    acid: "強酸",
    bludgeoning: "鈍擊",
    cold: "冷凍",
    fire: "火焰",
    force: "力場",
    lightning: "閃電",
    necrotic: "黯蝕",
    piercing: "穿刺",
    poison: "毒素",
    psychic: "心靈",
    radiant: "光耀",
    slashing: "揮砍",
    thunder: "雷鳴"
  });

  function freezeOutcome(outcome) {
    const frozen = { ...outcome };
    if (outcome.onHit) frozen.onHit = Object.freeze({ ...outcome.onHit });
    if (Array.isArray(outcome.damageTypes)) frozen.damageTypes = Object.freeze([...outcome.damageTypes]);
    if (Array.isArray(outcome.modifierTags)) frozen.modifierTags = Object.freeze([...outcome.modifierTags]);
    return Object.freeze(frozen);
  }

  // 跑團施法結果（內容檔的 site.outcomes；只有 SRD 版的法術是 srd.outcomes，只供從魔法物品施放）：骰式、升環骰、傷害類型等。
  // 施法用的資料（outcomes、getCastMetadata）涵蓋全部法術；角色可用與否仍只看 playable（getSpell 等 API）。
  const outcomeMetadataBySpellId = Object.freeze(Object.fromEntries(Object.keys(spellRules)
    .map(spellId => [spellId, Object.freeze((spellRules[spellId].outcomes || []).map(freezeOutcome))])));

  // 傷害戲法清單不含只有攻擊檢定或專注的戲法。
  const TABLETOP_DAMAGE_CANTRIP_IDS = Object.freeze(Object.keys(spellsById).filter(spellId => (
    spellsById[spellId].level === 0 && outcomeMetadataBySpellId[spellId].some(outcome => outcome.kind === "damage")
  )));

  function appendExpressionTerm(expression, term, times) {
    const count = Math.max(0, Number.parseInt(times, 10) || 0);
    return count ? `${expression}${Array.from({ length: count }, () => `+${term}`).join("")}` : expression;
  }

  function appendNumericModifier(expression, modifier) {
    const value = Number(modifier) || 0;
    if (!value) return expression;
    return `${expression}${value < 0 ? "" : "+"}${value}`;
  }

  // 骰式的最大值（例如「2d8+3+2d8」→ 35）；只接受骰子、數字與加減，其他寫法回傳 null。
  function getExpressionMaximum(expression) {
    const text = String(expression || "").replace(/\s+/g, "").replace(/−/g, "-").toLowerCase();
    if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(text)) return null;
    return (text.match(/[+-]?(\d*d\d+|\d+)/g) || []).reduce((sum, term) => {
      const sign = term.startsWith("-") ? -1 : 1;
      const body = term.replace(/^[+-]/, "");
      const [count, sides] = body.includes("d") ? body.split("d") : [body, "1"];
      return sum + sign * (Number(count || 1) * Number(sides));
    }, 0);
  }

  // 戲法升級：角色 5、11、17 級起改用的骰式（cantripAt5／11／17）或次數（repeatAt5／11／17），取已達到的最高一級。
  const CANTRIP_UPGRADE_LEVELS = Object.freeze([17, 11, 5]);
  // 只有內建且角色可用的法術有持續效果。武器傷害與跑團摘要共用同一份戲法級距。
  const persistentEffects = new Map();
  for (const { spellId, nameZh } of Object.values(spellsById)) {
    const effect = spellRules[spellId].persistentEffect;
    if (!effect) continue;
    const { weaponDamage, ...stats } = effect;
    if (weaponDamage) {
      const upgrades = CANTRIP_UPGRADE_LEVELS.map(level => Object.freeze({ level, die: weaponDamage[`cantripAt${level}`] })).reverse();
      stats.weaponDamage = Object.freeze({
        weapons: Object.freeze(Object.keys(weaponDamage.originalTypes)), damageType: weaponDamage.damageType,
        originalTypes: Object.freeze({ ...weaponDamage.originalTypes }),
        formula: weaponDamage.formula, upgrades: Object.freeze(upgrades)
      });
    }
    persistentEffects.set(spellId, Object.freeze({ spellId, name: nameZh, duration: spellText[spellId].effectDuration, ...stats }));
  }

  function getPersistentEffect(spellId) {
    return persistentEffects.get(spellId);
  }

  function getCantripTierValue(outcome, prefix, characterLevel) {
    const tier = CANTRIP_UPGRADE_LEVELS.find(level => characterLevel >= level && outcome?.[`${prefix}${level}`]);
    return tier ? outcome[`${prefix}${tier}`] : null;
  }

  function getWeaponBuff(spellId, level) {
    const tiers = getCastMetadata(spellId)?.weaponBuff;
    return tiers?.reduce((current, tier) => level >= tier.level ? tier : current, null) || null;
  }

  function resolveCastOutcomes(spellId, options = {}) {
    const spell = typeof spellId === "string" && Object.hasOwn(spellRules, spellId) ? spellRules[spellId] : null;
    if (!spell) return Object.freeze([]);
    const effectiveLevel = Math.max(spell.level, Number.parseInt(options.effectiveLevel, 10) || spell.level);
    const characterLevel = Math.max(1, Number.parseInt(options.characterLevel, 10) || 1);
    const spellcastingModifier = Number.isSafeInteger(Number(options.spellcastingModifier))
      ? Number(options.spellcastingModifier)
      : 0;
    const modifiers = Array.isArray(options.modifiers) ? options.modifiers : [];
    const usedOnceModifiers = new Set();
    const resolved = [];

    // 不同職業的生命骰加總成一次治療，只套用一次施法調整值與治療加值。
    const outcomes = spell.hitDiceHealing && options.hitDiceFormula
      ? [{ kind: "healing", formula: options.hitDiceFormula, target: "self", autoOnCast: true,
          abilityModifier: "spellcasting", modifierTags: ["restores-hit-points"] }]
      : outcomeMetadataBySpellId[spellId] || [];
    outcomes.forEach((outcome, outcomeIndex) => {
      // 選項先於職業加值判定，避免一次性加值被未選的效果用掉。
      if (outcome.targetHealth && outcome.targetHealth !== (options.targetHealth || "full")) return;
      if (options.triggerIndex !== undefined && options.triggerIndex !== outcomeIndex) return;
      let expression = getCantripTierValue(outcome, "cantripAt", characterLevel) || outcome.formula || "";
      if (spell.weaponBuff) expression = getWeaponBuff(spellId, effectiveLevel).formula;
      const slotDifference = Math.max(0, effectiveLevel - spell.level);
      if (expression && outcome.upcastDice && (!spell.chooseUpcastDamage || outcome.damageType === options.damageType)) {
        expression = appendExpressionTerm(expression, outcome.upcastDice, slotDifference);
      }
      if (expression && outcome.abilityModifier === "spellcasting") {
        expression = appendNumericModifier(expression, spellcastingModifier);
      }
      if (expression && outcome.addSlotLevel) {
        expression = appendNumericModifier(expression, effectiveLevel);
      }
      let fixed = Number.isFinite(outcome.fixed) ? Number(outcome.fixed) : null;
      if (options.maximizeDice && Number.isFinite(outcome.maximizedFixed)) {
        expression = "";
        fixed = outcome.maximizedFixed;
      }
      if (expression && Number.isFinite(outcome.upcastFixed)) {
        expression = appendNumericModifier(expression, slotDifference * Number(outcome.upcastFixed));
      }
      if (fixed !== null && Number.isFinite(outcome.upcastFixed)) {
        fixed += slotDifference * Number(outcome.upcastFixed);
      }
      const originalType = outcome.damageTypes?.includes(options.damageType)
        ? options.damageType
        : outcome.damageType || outcome.damageTypes?.[0] || "";
      const damageType = options.damageOverride && originalType && Object.hasOwn(DAMAGE_TYPE_LABELS, options.damageOverride)
        ? options.damageOverride : options.transmute?.from === originalType ? options.transmute.to : originalType;
      let repeat = Math.max(1, Number.parseInt(outcome.repeat, 10) || 1);
      repeat = Math.max(repeat, getCantripTierValue(outcome, "repeatAt", characterLevel) || 0);
      if (outcome.repeatPerSlot) repeat += slotDifference * outcome.repeatPerSlot;

      for (let repeatIndex = 0; repeatIndex < repeat; repeatIndex += 1) {
        let rollExpression = outcome.kind === "attack"
          ? appendNumericModifier("1d20", spellcastingModifier + (Number(options.proficiencyBonus) || 0))
          : expression;
        let weaponBonusDamage = outcome.attack === "weapon-spellcasting" ? expression : "";
        let rollFixed = fixed;
        const modifierLabels = [];
        const onceLabels = [];
        if (options.fiendOrUndead && outcome.onHit?.fiendOrUndeadDice) {
          rollExpression = appendExpressionTerm(rollExpression, outcome.onHit.fiendOrUndeadDice, 1);
          modifierLabels.push("邪魔或不死生物");
        }
        modifiers.forEach((modifier, modifierIndex) => {
          const value = Number(modifier?.value) || 0;
          // 武器施法攻擊的額外法術傷害獨立結算，命中與武器本身的傷害沿用武器數值。
          const appliesToWeaponBonus = weaponBonusDamage && modifier.kind === "damage";
          const dice = modifier?.dice?.join("+") || "";
          if ((!value && !dice) || (!appliesToWeaponBonus && outcome.kind !== (modifier.kind || "damage"))) return;
          if (modifier.requiredTag && !outcome.modifierTags?.includes(modifier.requiredTag)) return;
          if (modifier.damageType && modifier.damageType !== damageType) return;
          const modifierKey = String(modifier.id || modifierIndex);
          if (modifier.frequency === "once" && usedOnceModifiers.has(modifierKey)) return;
          if (appliesToWeaponBonus) weaponBonusDamage = appendNumericModifier(weaponBonusDamage, value) + (dice ? "+" + dice : "");
          else if (rollExpression) rollExpression = appendNumericModifier(rollExpression, value) + (dice ? "+" + dice : "");
          else if (rollFixed !== null && dice) {
            rollExpression = appendNumericModifier(dice, rollFixed + value);
            rollFixed = null;
          } else if (rollFixed !== null) rollFixed += value;
          else return;
          modifierLabels.push(String(modifier.label || "加值"));
          if (modifier.frequency === "once") {
            usedOnceModifiers.add(modifierKey);
            onceLabels.push(modifier.label);
          }
        });
        // 至高治療在所有加值併入後取最大值，包含房規提供的治療骰。
        const maximum = options.maximizeHealingDice && outcome.kind === "healing" && outcome.modifierTags?.includes("restores-hit-points")
          ? getExpressionMaximum(rollExpression) : null;
        const maximizedHealing = maximum !== null;
        if (maximizedHealing) {
          rollFixed = maximum;
          rollExpression = "";
        }
        resolved.push(Object.freeze({
          spellId,
          outcomeIndex,
          repeatIndex,
          repeat,
          repeatLabel: outcome.repeatLabel || "",
          kind: outcome.kind,
          attack: outcome.attack || "",
          ...(outcome.attackMode ? { attackMode: outcome.attackMode } : {}),
          ...(outcome.quickAttack ? { quickAttack: true } : {}),
          ...(outcome.save ? { save: outcome.save, onSuccess: outcome.onSuccess || "none" } : {}),
          ...(outcome.sharePreviousSave ? { sharePreviousSave: true } : {}),
          ...(outcome.halfOnMiss ? { halfOnMiss: true } : {}),
          ...(outcome.onHit ? { onHit: true } : {}),
          ...(outcome.target ? { target: outcome.target } : {}),
          ...(weaponBonusDamage ? { weaponBonusDamage } : {}),
          expression: rollExpression,
          fixed: rollFixed,
          damageType,
          damageTypeLabel: DAMAGE_TYPE_LABELS[damageType] || "",
          autoOnCast: Boolean(outcome.autoOnCast),
          maximizedHealing,
          context: outcome.context || "",
          ...(options.triggerIndex !== undefined && usedOnceModifiers.size
            ? { usedOnceModifiers: Object.freeze([...usedOnceModifiers]) } : {}),
          ...(outcome.bonusDieOn ? { bonusDieOn: outcome.bonusDieOn } : {}),
          ...(onceLabels.length ? { onceLabels: Object.freeze(onceLabels) } : {}),
          modifierLabels: Object.freeze(modifierLabels)
        }));
      }
    });
    return Object.freeze(resolved);
  }

  // tabletopCast：角色可以從跑團法術頁施放（只有角色可用的法術）；只有 SRD 版的法術只能從魔法物品施放。
  const castMetadataBySpellId = Object.freeze(Object.fromEntries(
    ruleEntries.map(([spellId, rules]) => [spellId, Object.freeze({
      spellId,
      baseLevel: rules.level,
      ...(rules.hitDiceHealing ? { hitDiceHealing: true } : {}),
      ...(rules.fullHealing ? { fullHealing: Object.freeze({ endConditions: Object.freeze([...rules.fullHealing.endConditions]) }) } : {}),
      ...(rules.grantsShortRest ? { grantsShortRest: true } : {}),
      ...(rules.rollMode ? { rollMode: Object.freeze({ ...rules.rollMode,
        ...(rules.rollMode.saves ? { saves: Object.freeze([...rules.rollMode.saves]) } : {}),
        ...(rules.rollMode.checks ? { checks: Object.freeze([...rules.rollMode.checks]) } : {}) }) } : {}),
      ...(rules.endConditions ? { endConditions: Object.freeze({ ...rules.endConditions }) } : {}),
      ...(rules.summon ? { summon: rules.summon } : {}),
      ...(rules.chooseUpcastDamage ? { chooseUpcastDamage: true } : {}),
      ...(rules.weaponBuff ? { weaponBuff: Object.freeze(rules.weaponBuff.map(tier => Object.freeze({ ...tier }))) } : {}),
      // 專注戲法即使沒有擲骰結果，也需要施法入口來開始或替換專注。
      tabletopCast: Boolean(rules.playable) && (rules.level > 0 || rules.concentration === true || outcomeMetadataBySpellId[spellId].length > 0),
      ritual: Boolean(rules.ritual),
      ritualExtraTime: rules.ritual ? "額外 10 分鐘" : "",
      hasUpcastEffect: Boolean(rules.upcast),
      ...(rules.upcastTargets ? { upcastTargets: true } : {}),
      ...(rules.upcastHours ? { concentrationHours: Object.freeze({ [rules.level]: rules.duration.hours, ...rules.upcastHours }) } : {}),
      outcomes: outcomeMetadataBySpellId[spellId]
    })])
  ));

  function getCastMetadata(spellId) {
    return typeof spellId === "string" && Object.hasOwn(castMetadataBySpellId, spellId) ? castMetadataBySpellId[spellId] : undefined;
  }

  function hasDamageOutcome(spellId) {
    if (isUserSpell(spellId)) {
      return Boolean(globalThis.UserContent?.getSpellRecord?.(spellId)?.resolution
        ?.some(({ effect }) => effect?.kind === "damage" && (effect.formula || effect.fixed !== undefined)));
    }
    return Boolean(getCastMetadata(spellId)?.outcomes.some(outcome => outcome.kind === "damage"));
  }

  // 需要攻擊檢定才能造成傷害的法術，含以武器攻擊的真擊術。
  function hasAttackRoll(spellId) {
    if (isUserSpell(spellId)) {
      return Boolean(globalThis.UserContent?.getSpellRecord?.(spellId)?.resolution?.some(({ check }) => check?.kind === "attack"))
        && hasDamageOutcome(spellId);
    }
    return Boolean(getCastMetadata(spellId)?.outcomes.some(outcome => outcome.attack));
  }

  function canCastFromTabletop(spellId) {
    return Boolean(getCastMetadata(spellId)?.tabletopCast);
  }

  function isRitual(spellOrId) {
    const spellId = typeof spellOrId === "string" ? spellOrId : spellOrId?.spellId;
    if (isUserSpell(spellId)) return userRecord(spellId).header.ritual;
    return Boolean(getCastMetadata(spellId)?.ritual);
  }

  function hasUpcastEffect(spellOrId) {
    const spellId = typeof spellOrId === "string" ? spellOrId : spellOrId?.spellId;
    return Boolean(getCastMetadata(spellId)?.hasUpcastEffect);
  }

  function getCastDamageTypes(spellId) {
    const types = (getCastMetadata(spellId)?.outcomes || []).flatMap(outcome => (
      outcome.damageTypes || (outcome.damageType ? [outcome.damageType] : [])
    ));
    return [...new Set(types)];
  }

  function getSelectableCastDamageTypes(spellId) {
    const types = (getCastMetadata(spellId)?.outcomes || []).flatMap(outcome => outcome.damageTypes || []);
    return [...new Set(types)];
  }

  function hasCastOutcomeTag(spellId, tag) {
    if (typeof tag !== "string" || !tag) return false;
    return (getCastMetadata(spellId)?.outcomes || [])
      .some(outcome => outcome.modifierTags?.includes(tag));
  }

  const exactNameToSpellId = new Map();
  function addExactNameAlias(name, spellId) {
    const existing = exactNameToSpellId.get(name);
    if (existing !== undefined && existing !== spellId) {
      throw new Error(`Spell name alias collision: ${name}`);
    }
    exactNameToSpellId.set(name, spellId);
  }
  // 舊存檔可能記錄「舊名 英文名」，各版中文舊名搭配當時的英文名。
  function indexSpellNames(id, { name, nameEn, formerNames = [] }) {
    addExactNameAlias(nameEn, id);
    for (const zh of [name, ...formerNames]) {
      addExactNameAlias(zh, id);
      addExactNameAlias(`${zh} ${nameEn}`, id);
    }
  }
  for (const id of Object.keys(spellsById)) {
    indexSpellNames(id, spellRules[id]);
    if (Object.hasOwn(localNames, id)) indexSpellNames(id, localNames[id]);
  }

  function normalizeLevel(level) {
    if (level === "cantrip" || level === "cantrips") return 0;
    if (typeof level === "number" && Number.isInteger(level) && level >= 0) return level;
    if (typeof level === "string" && /^(?:0|[1-9]\d*)$/.test(level)) return Number(level);
    return undefined;
  }

  function getSpell(spellId) {
    if (typeof spellId !== "string") return undefined;
    return Object.hasOwn(spellsById, spellId) ? spellsById[spellId] : userRecord(spellId)?.spell;
  }

  // 全部法術依環階、再依 spellId 排序（與職業法表相同規則）。
  const allSpells = Object.freeze(Object.values(spellsById));

  // 內建法術接上自創法術：自創法術排在同一環的內建法術之後（同一環內照內容庫順序）。
  function withUserSpells(builtIn, userSpells) {
    if (!userSpells.length) return [...builtIn];
    const result = [];
    let cursor = 0;
    const sortedUser = [...userSpells].sort((a, b) => a.level - b.level);
    builtIn.forEach(spell => {
      while (cursor < sortedUser.length && sortedUser[cursor].level < spell.level) result.push(sortedUser[cursor++]);
      result.push(spell);
    });
    return result.concat(sortedUser.slice(cursor));
  }

  function getAllSpells(options) {
    return includesUser(options) ? withUserSpells(allSpells, [...userSpellsById.values()].map(record => record.spell)) : [...allSpells];
  }

  // 角色可用法術的最高環階（有網站版的法術裡最高的那一環）。法術書、準備法術與手動管理的環階範圍都讀這個數字，
  // 之後補上更高環階的網站版時不用改程式。
  const maxPlayableLevel = allSpells.reduce((highest, spell) => Math.max(highest, spell.level), 0);
  function getMaxLevel() {
    return maxPlayableLevel;
  }

  // 學派 ID（內容檔的 school，例如 evocation）；塑能師「強效塑能」等依學派判斷的規則讀這個，不讀顯示文字。
  function getSchool(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    if (typeof spellId !== "string") return "";
    return Object.hasOwn(spellRules, spellId) ? spellRules[spellId].school : userRecord(spellId)?.school || "";
  }

  // 目標要對抗施法者法術豁免 DC 的豁免屬性（內容檔的 save，例如 ["wis"]）；沒有或自創法術是空陣列。
  function getSaveAbilities(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    return typeof spellId === "string" && Object.hasOwn(spellRules, spellId) ? [...(spellRules[spellId].save || [])] : [];
  }

  // 材料標有價格或會消耗。自創法術的材料是作者自填的文字，由玩家判斷。
  function hasPricedMaterial(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    return typeof spellId === "string" && Object.hasOwn(spellRules, spellId) && spellRules[spellId].pricedMaterial === true;
  }

  // 施法前判斷能不能改動射程、持續時間、豁免等項目用的規則數字。
  // 自創法術由作者自填的文字無法換算，對應項目是 undefined，由玩家判斷。
  function getCastTraits(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    if (typeof spellId !== "string") return undefined;
    if (Object.hasOwn(spellRules, spellId)) {
      const { range, duration, components } = spellRules[spellId];
      return Object.freeze({ castingTimes: getCastingTimes(spellId), range, duration, components, hasSave: getSaveAbilities(spellId).length > 0,
        upcastTargets: Boolean(getCastMetadata(spellId).upcastTargets) });
    }
    const spell = globalThis.UserContent?.getSpellRecord?.(spellId);
    if (!spell) return undefined;
    const range = ["self", "emanation"].includes(spell.rangeType) ? "self" : spell.rangeType === "touch" ? "touch"
      : /^\d+$/.test(spell.rangeType) ? { feet: Number(spell.rangeType) } : undefined;
    const duration = { instant: "instantaneous", round: { rounds: 1 }, minute: { minutes: 1 }, tenMinutes: { minutes: 10 },
      hour: { hours: 1 }, eightHours: { hours: 8 } }[spell.duration];
    return Object.freeze({
      castingTimes: spell.castingTime === "custom" ? undefined : getCastingTimes(spellId), range, duration,
      components: [["verbal", "V"], ["somatic", "S"], ["material", "M"]].filter(([key]) => spell[key]).map(([, label]) => label),
      hasSave: spell.resolution?.some(step => step.check?.kind === "target-save") || undefined,
      upcastTargets: spell.level ? undefined : false
    });
  }

  // 內建法術用不用得到施法屬性的數字：要豁免（save）、法術攻擊（outcomes 的 attack: spell，或以施法屬性進行的武器攻擊）、
  // 或加施法調整值（abilityModifier: spellcasting，例如治療傷口），或內容檔標了 usesSpellcasting。自創法術由 user-content.js 看敘述的名稱另外判斷。
  function usesCastingNumbers(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    if (typeof spellId !== "string" || !Object.hasOwn(spellRules, spellId)) return false;
    // usesSpellcasting：對抗你 DC 的屬性檢定、召喚物用你的攻擊或 DC、用你的施法調整值（內容檔標記）。
    return getSaveAbilities(spellId).length > 0 || spellRules[spellId].usesSpellcasting === true || (spellRules[spellId].outcomes || []).some(outcome =>
      outcome.save || outcome.attack === "spell" || outcome.attack === "weapon-spellcasting" || outcome.abilityModifier === "spellcasting");
  }

  function getSpellIds(classId, level, options) {
    const normalizedLevel = normalizeLevel(level);
    if (normalizedLevel === undefined) return [];
    const classSpellIds = Object.hasOwn(fullSpellIdsByClass, classId) ? fullSpellIdsByClass[classId] : [];
    const ids = classSpellIds.filter(spellId => spellsById[spellId].level === normalizedLevel);
    if (!includesUser(options)) return ids;
    const homebrew = globalThis.getClassRules?.(classId);
    const casting = homebrew?.source === "user" ? homebrew.spellcastingRules : null;
    if (!classSpellIds.length && !casting) return ids;
    if (casting) {
      const list = casting.list;
      if (Object.hasOwn(fullSpellIdsByClass, list)) ids.push(...getSpellIds(list, level));
      ids.push(...(casting.spells || []).filter(spellId => getSpell(spellId)?.level === normalizedLevel
        && !userRecord(spellId)?.noClassList));
    }
    ids.push(...[...userSpellsById.values()]
      .filter(record => record.level === normalizedLevel && record.classes.includes(classId)).map(record => record.spellId));
    const ordered = [...new Set(ids)];
    return casting ? [...ordered.filter(id => !isUserSpell(id)), ...ordered.filter(isUserSpell)] : ordered;
  }

  function getSpells(classId, level, options) {
    return getSpellIds(classId, level, options).map(spellId => getSpell(spellId));
  }

  function getClassIds(spellId) {
    if (!getSpell(spellId)) return [];
    const standard = isUserSpell(spellId) ? userRecord(spellId).classes : classIdsBySpellId.get(spellId) || [];
    if (userRecord(spellId)?.noClassList) return [];
    const classes = new Set(standard);
    for (const { id, spellcastingRules: casting } of globalThis.getCharacterClassCatalog?.({ source: "user" }) || []) {
      if (casting && (standard.includes(casting.list) || casting.spells?.includes(spellId))) classes.add(id);
    }
    return [...classes];
  }

  function getDisplayName(spellId) {
    const spell = getSpell(spellId);
    if (!spell) return undefined;
    return spell.source === "user" ? globalThis.formatUserContentName?.(spell.name) || spell.name : spell.name;
  }

  // 找不到的法術在畫面上的名稱：自創法術（custom-spell-…，作品被刪除或不在內容庫）與其他未知編號分開說。
  function getMissingSpellLabel(spellId) {
    return USER_SPELL_ID_PATTERN.test(String(spellId || "")) ? "找不到的自創法術" : `未知法術（${spellId}）`;
  }

  function resolveSpellId(exactName) {
    return typeof exactName === "string" ? exactNameToSpellId.get(exactName) : undefined;
  }

  const spellIdOf = spellOrId => typeof spellOrId === "string" ? spellOrId : spellOrId?.spellId;

  // 標頭各項的顯示字串與規則旗標（學派、施法時間、射程、成分、材料、持續時間、專注、儀式），
  // PDF、跑團與法術書讀取，不解析 desc。自創法術提供同形狀的 header（tabletop-custom-spells.js）。
  const headersBySpellId = Object.freeze(Object.fromEntries(Object.keys(spellsById).map(spellId => {
    const rules = spellRules[spellId];
    return [spellId, Object.freeze({
      ...spellText[spellId].header,
      castingTimes: Object.freeze(rules.castingTime.map(time => typeof time === "string" ? time : Object.freeze({ ...time }))),
      concentration: Boolean(rules.concentration),
      ritual: Boolean(rules.ritual),
      hasMaterial: rules.components.includes("M")
    })];
  })));

  function getSpellHeader(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    if (typeof spellId !== "string") return undefined;
    return Object.hasOwn(headersBySpellId, spellId) ? headersBySpellId[spellId] : userRecord(spellId)?.header;
  }

  // 施法時間（"action"、"bonus-action"、"reaction"、{ minutes }、{ hours }），可有多個。
  function getCastingTimes(spellOrId) {
    return [...(getSpellHeader(spellOrId)?.castingTimes || [])];
  }

  // 跑團版說明（內容檔的 site.tabletop，含標頭）；沒寫時用網站版說明。
  function getTabletopText(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    if (isUserSpell(spellId)) return userRecord(spellId).spell.desc;
    if (!getSpell(spellId)) return undefined;
    return spellText[spellId].tabletop || spellsById[spellId].desc;
  }

  // 德魯伊荒野夥伴施放時的跑團說明（內容檔的 site.wildCompanion，含標頭）；沒有這個版本時回傳 undefined。
  function getWildCompanionText(spellOrId) {
    return spellText[spellIdOf(spellOrId)]?.wildCompanion;
  }

  // 查閱用：全部法術（含只供查閱、沒有網站版的 SRD 法術）的名稱、環階與職業，依環階、spellId 排序。
  // classIds 是網站法表與 SRD 職業清單（srdClasses）的聯集，只用於查閱分類；角色可準備的職業法表一律用 getClassIds 等 API。
  // playable 為角色可用的法術；只供查閱的法術不在 getSpell 等其他 API，任何情況下都不能準備或加入角色。
  const referenceSpellsById = Object.freeze(Object.fromEntries(ruleEntries.map(([spellId, rules]) => [spellId, Object.freeze({
    spellId,
    ...spellNames(spellId, rules),
    level: rules.level,
    playable: Boolean(rules.playable),
    classIds: Object.freeze(CLASS_IDS.filter(classId => rules.classes.includes(classId) || rules.srdClasses?.includes(classId)))
  })])));
  const allReferenceSpells = Object.freeze(Object.values(referenceSpellsById));

  function getReferenceSpell(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    return typeof spellId === "string" && Object.hasOwn(referenceSpellsById, spellId) ? referenceSpellsById[spellId] : undefined;
  }

  function getAllReferenceSpells() {
    return [...allReferenceSpells];
  }

  // 私人查閱文字只隨本機內容包載入，和 SRD、角色施法資料分開。
  function getPrivateReferences(spellOrId) {
    const id = spellIdOf(spellOrId);
    return Object.hasOwn(spellText, id) ? spellText[id].references : undefined;
  }

  // SRD 版（法術詳情的「SRD 版」，SRD 5.2.1 繁中直譯）：spell-srd.generated.js 在第一次需要時才載入，離線版已內嵌。
  function hasSrdText(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    return typeof spellId === "string" && Object.hasOwn(spellRules, spellId) && spellRules[spellId].source === "srd";
  }

  let srdTextPromise = null;
  function loadSrdTextData() {
    if (globalThis.spellSrdText) return Promise.resolve(globalThis.spellSrdText);
    srdTextPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = typeof spellSrdFile === "string" ? spellSrdFile : "spell-srd.generated.js";
      script.onload = () => globalThis.spellSrdText ? resolve(globalThis.spellSrdText) : reject(new Error("SRD 版資料格式不符"));
      script.onerror = () => {
        script.remove();
        reject(new Error("SRD 版資料載入失敗"));
      };
      document.head.appendChild(script);
    }).catch(error => {
      srdTextPromise = null;
      throw error;
    });
    return srdTextPromise;
  }

  // 回傳 { header, html, en }，en 也有 header 與 html。沒有 SRD 時為 null，載入失敗時可再試。
  async function loadSrdText(spellOrId) {
    const spellId = spellIdOf(spellOrId);
    if (!hasSrdText(spellId)) return null;
    const data = await loadSrdTextData();
    return Object.hasOwn(data, spellId) ? data[spellId] : null;
  }

  // 從魔法物品施放的法術（含只有 SRD 版、角色不能學的法術）：名稱、環階、施法時間、專注、儀式、成分；
  // playable 為角色可用的法術（才有網站版說明）。只給物品施法使用，不會讓法術出現在職業法表、準備法術或搜尋的可用法術。
  const itemSpellsById = Object.freeze(Object.fromEntries(ruleEntries.map(([spellId, rules]) => [spellId, Object.freeze({
    spellId,
    ...spellNames(spellId, rules),
    get name() { return `${this.nameZh} ${this.nameEn}`; },
    level: rules.level,
    playable: Boolean(rules.playable),
    castingTimes: Object.freeze(rules.castingTime.map(time => typeof time === "string" ? time : Object.freeze({ ...time }))),
    concentration: Boolean(rules.concentration),
    ritual: Boolean(rules.ritual),
    hasMaterial: rules.components.includes("M")
  })])));

  function getItemSpell(spellId) {
    const record = userSpellsById.get(spellId);
    return record ? { ...record.spell, ...record.header, playable: true }
      : typeof spellId === "string" && Object.hasOwn(itemSpellsById, spellId) ? itemSpellsById[spellId] : undefined;
  }

  // 專注：目錄內的法術讀規則欄位；目錄外的法術物件（自創法術、只有 SRD 版的物品法術）讀其 concentration。
  function isConcentration(spellOrId) {
    const header = getSpellHeader(spellOrId);
    if (header) return header.concentration;
    return typeof spellOrId === "object" && spellOrId !== null && spellOrId.concentration === true;
  }

  /**
   * 換上整份使用者法術（自創法術）：每一筆 { spellId, nameZh, level, school（學派 ID）, classes, header, desc }，
   * 由 user-content.js 從內容庫轉成（header 和 getSpellHeader 同形狀）。編號不是 custom-spell-、和內建法術撞編號、
   * 環階超過 getMaxLevel() 的略過。每次換上 revision 加 1，依法術清單做快取的地方比對 getUserSpellRevision()。
   */
  function setUserSpells(list) {
    const next = new Map();
    (Array.isArray(list) ? list : []).forEach(item => {
      const spellId = item?.spellId;
      if (!USER_SPELL_ID_PATTERN.test(String(spellId || "")) || Object.hasOwn(spellRules, spellId) || next.has(spellId)) return;
      const level = Number(item.level);
      if (!Number.isInteger(level) || level < 0 || level > maxPlayableLevel || typeof item.nameZh !== "string" || !item.nameZh) return;
      const entries = Array.isArray(item.classes) ? item.classes : [];
      const classes = Object.freeze([...CLASS_IDS.filter(id => entries.includes(id)),
        ...new Set(entries.filter(id => globalThis.UserContent?.isUserClassId?.(id)))]);
      const nameEn = item.nameEn || "";
      const name = nameEn ? item.nameZh + " " + nameEn : item.nameZh;
      const spell = Object.freeze({ spellId, nameZh: item.nameZh, nameEn, name, desc: String(item.desc || ""), level, source: "user" });
      const header = Object.freeze({ ...(item.header || {}),
        castingTimes: Object.freeze((item.header?.castingTimes || []).filter(time => typeof time === "string")),
        concentration: item.header?.concentration === true, ritual: item.header?.ritual === true, hasMaterial: item.header?.hasMaterial === true });
      next.set(spellId, Object.freeze({ spellId, nameZh: item.nameZh, level, school: String(item.school || ""), classes, noClassList: item.noClassList === true, header, spell }));
    });
    userSpellsById = next;
    userRevision += 1;
  }

  const compatSpellList = {};
  for (const [classId, spellIds] of Object.entries(fullSpellIdsByClass)) {
    const levels = {};
    for (const spellId of spellIds) {
      const spell = spellsById[spellId];
      const levelKey = spell.level === 0 ? "cantrips" : String(spell.level);
      (levels[levelKey] ??= []).push(spell);
    }
    for (const spells of Object.values(levels)) Object.freeze(spells);
    compatSpellList[classId] = Object.freeze(levels);
  }
  Object.freeze(compatSpellList);

  return Object.freeze({
    schemaVersion: 3,
    getSpell,
    getAllSpells,
    setUserSpells,
    isUserSpell,
    getUserSpellRevision: () => userRevision,
    getMissingSpellLabel,
    getMaxLevel,
    getSchool,
    getSaveAbilities,
    usesCastingNumbers,
    getCastTraits,
    hasPricedMaterial,
    getSpellIds,
    getSpells,
    getClassIds,
    getDisplayName,
    resolveSpellId,
    getSpellHeader,
    getCastingTimes,
    getTabletopText,
    getWildCompanionText,
    getReferenceSpell,
    getAllReferenceSpells,
    getItemSpell,
    getPrivateReferences,
    hasSrdText,
    loadSrdText,
    isConcentration,
    getCastMetadata,
    getPersistentEffect,
    hasDamageOutcome,
    hasAttackRoll,
    getExpressionMaximum,
    canCastFromTabletop,
    isRitual,
    hasUpcastEffect,
    getCastDamageTypes,
    getSelectableCastDamageTypes,
    getWeaponBuff,
    hasCastOutcomeTag,
    resolveCastOutcomes,
    damageTypeLabels: DAMAGE_TYPE_LABELS,
    // 有法術表的職業 ID（角色卡自訂內容的「職業法術」選擇用）。
    spellClassIds: CLASS_IDS,
    privateSpellCount,
    tabletopDamageCantripIds: TABLETOP_DAMAGE_CANTRIP_IDS,
    compatSpellList
  });
})();

const spellList = SpellCatalog.compatSpellList;
