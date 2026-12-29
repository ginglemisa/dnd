"use strict";

// 驗證物品、裝備、效果與充能設定。
const createUserValidateItems = ({
  globalScope,
  format: { isPlainObject },
  kinds: { EXTRA_LIMIT, SPELL_ID_PATTERN, isUserSpellId, ITEM_LIMITS, ITEM_KINDS, isUserItemId },
  common: {
    cleanName, cleanItemName, cleanText, takeExtras, skillNames, damageTypes, abilityIds, normalizeTabletopHint,
    onlyKeys, isIntIn, invalidField, invalidWorkId
  },
  grants: {
    normalizeWorkFields, SPEED_BONUS, UNARMORED_AC_BASE, HIT_POINT_BONUS, ABILITY_SCORE_EFFECT, isBonusNumber,
    HEALING_BONUS_DICE, ATTACK_DAMAGE_DICE, isFixedOrDiceBonus, ITEM_SPELL_EFFECTS, normalizeGrants, GRANT_KEYS,
    hasPlayerPickGrant, BUILTIN_STATE_IDS
  }
}) => {
  const ITEM_KIND_BUTTONS = Object.freeze([["wondrous", "奇物"], ["weapon", "武器"], ["armor", "護甲／盾牌"], ["base", "改造既有裝備"]]);
  const ITEM_KIND_NOTES = Object.freeze({
    wondrous: "設定物品的穿戴、手持或攜帶方式。",
    base: "選擇基本款，沿用它的數值，再設定魔法效果。",
    weapon: "自行設定武器分類、傷害骰與屬性。",
    armor: "自行設定護甲分類與 AC，也可以製作盾牌。"
  });
  // 新武器・護甲的選項（規劃 21.32 第 4 項：只收內建裝備資料出現過的值）。
  const NEW_WEAPON_CATEGORIES = Object.freeze({ simple: "簡易", martial: "軍用", special: "特殊" });
  const NEW_WEAPON_KINDS = Object.freeze({ melee: "近戰", ranged: "遠程" });
  const NEW_WEAPON_DICE = Object.freeze(["1", "1d4", "1d6", "1d8", "1d10", "1d12", "2d6"]);
  const NEW_WEAPON_DAMAGE_TYPES = Object.freeze({ bludgeoning: "鈍擊", piercing: "穿刺", slashing: "揮砍" });
  const NEW_WEAPON_PROPERTIES = Object.freeze({ light: "輕型", finesse: "靈巧", heavy: "重型", twoHanded: "雙手", reach: "觸及", thrown: "投擲", ammunition: "彈藥", loading: "裝填", versatile: "兩用" });
  const NEW_WEAPON_PROPERTY_MAX = 4;
  const NEW_WEAPON_THROWN = Object.freeze([[20, 60], [30, 120]]);
  const NEW_WEAPON_AMMO_RANGES = Object.freeze([[25, 100], [30, 90], [30, 120], [40, 120], [80, 320], [100, 400], [150, 600]]);
  const NEW_WEAPON_AMMO = Object.freeze(["箭矢", "弩矢", "彈丸", "針", "子彈"]);
  const NEW_WEAPON_VERSATILE = Object.freeze(["1d8", "1d10"]);
  const NEW_WEAPON_MASTERIES = Object.freeze(["緩速", "迅切", "推離", "侵擾", "削弱", "失衡", "劃傷", "順劈"]);
  const NEW_WEAPON_WEIGHTS = Object.freeze(["1/4 磅", "1 磅", "2 磅", "3 磅", "4 磅", "5 磅", "6 磅", "7 磅", "10 磅", "18 磅"]);
  const NEW_ARMOR_CATEGORIES = Object.freeze({ light: "輕甲", medium: "中甲", heavy: "重甲", shield: "盾牌", special: "特殊" });
  const NEW_ARMOR_AC = Object.freeze([11, 12, 13, 14, 15, 16, 17, 18]);
  const NEW_ARMOR_DEX = Object.freeze({ full: "全加", max2: "最多 +2", none: "不加" });
  const NEW_ARMOR_DEX_BY_CATEGORY = Object.freeze({ light: "full", medium: "max2", heavy: "none" });
  const NEW_ARMOR_STRENGTH = Object.freeze([13, 15]);
  const NEW_ARMOR_WEIGHTS = Object.freeze(["6 磅", "8 磅", "10 磅", "12 磅", "13 磅", "20 磅", "40 磅", "45 磅", "55 磅", "60 磅", "65 磅"]);
  const sameRange = (a, b) => Array.isArray(a) && a.length === 2 && a[0] === b[0] && a[1] === b[1];
  // 重量的顯示文字（「1/4 磅」「3 磅」）→ 每件磅數。
  const poundsOf = text => {
    const match = /^(\d+)(?:\/(\d+))? 磅$/u.exec(String(text || ""));
    return match ? Number(match[1]) / (match[2] ? Number(match[2]) : 1) : null;
  };

  const validItemMasteries = list => Array.isArray(list) && list.length > 0 && list.length <= NEW_WEAPON_MASTERIES.length
    && list.every(name => NEW_WEAPON_MASTERIES.includes(name)) && new Set(list).size === list.length;
  const newWeaponMasteries = weapon => weapon.masteries || (weapon.mastery ? [weapon.mastery] : []);

  // 新武器（weapon 欄位）：寫法同 weapons.yaml；不合格回傳 null。
  function normalizeNewWeapon(value, budget) {
    const extras = takeExtras(value, ["category", "kind", "damage", "properties", "mastery", "masteries", "weight"], budget);
    if (!extras || !Object.hasOwn(NEW_WEAPON_CATEGORIES, value.category) || !Object.hasOwn(NEW_WEAPON_KINDS, value.kind)) return null;
    const damage = value.damage;
    if (!isPlainObject(damage) || Object.keys(damage).some(key => !["dice", "type"].includes(key))
      || !NEW_WEAPON_DICE.includes(damage.dice) || !Object.hasOwn(NEW_WEAPON_DAMAGE_TYPES, damage.type)) return null;
    if (!Array.isArray(value.properties) || value.properties.length > NEW_WEAPON_PROPERTY_MAX) return null;
    const seen = new Set();
    const properties = [];
    for (const property of value.properties) {
      if (typeof property === "string") {
        if (["thrown", "ammunition", "versatile"].includes(property) || !Object.hasOwn(NEW_WEAPON_PROPERTIES, property) || seen.has(property)) return null;
        seen.add(property);
        properties.push(property);
        continue;
      }
      if (!isPlainObject(property) || Object.keys(property).length !== 1) return null;
      const [id, setting] = Object.entries(property)[0];
      if (seen.has(id)) return null;
      seen.add(id);
      if (id === "thrown" && NEW_WEAPON_THROWN.some(range => sameRange(setting, range))) properties.push({ thrown: [...setting] });
      else if (id === "versatile" && NEW_WEAPON_VERSATILE.includes(setting)) properties.push({ versatile: setting });
      else if (id === "ammunition" && isPlainObject(setting) && Object.keys(setting).every(key => ["range", "ammo"].includes(key))
        && NEW_WEAPON_AMMO_RANGES.some(range => sameRange(setting.range, range)) && NEW_WEAPON_AMMO.includes(setting.ammo)) properties.push({ ammunition: { range: [...setting.range], ammo: setting.ammo } });
      else return null;
    }
    // 遠程武器要有投擲或彈藥；彈藥只給遠程；兩用和雙手不能同時有（內建沒有這種武器）。
    if (value.kind === "ranged" && !seen.has("thrown") && !seen.has("ammunition")) return null;
    if (value.kind === "melee" && seen.has("ammunition")) return null;
    if (seen.has("versatile") && seen.has("twoHanded")) return null;
    const weapon = { category: value.category, kind: value.kind, damage: { dice: damage.dice, type: damage.type }, properties };
    if (value.mastery !== undefined) {
      if (!NEW_WEAPON_MASTERIES.includes(value.mastery)) return null;
      weapon.mastery = value.mastery;
    }
    if (value.masteries !== undefined) {
      if (value.mastery !== undefined || !validItemMasteries(value.masteries)) return null;
      weapon.masteries = [...value.masteries];
    }
    if (value.weight !== undefined) {
      if (!NEW_WEAPON_WEIGHTS.includes(value.weight)) return null;
      weapon.weight = value.weight;
    }
    return { ...weapon, ...extras };
  }

  // 新護甲（armor 欄位）；盾牌固定 AC +2、熟練與重量照網站的盾牌，只存分類。不合格回傳 null。
  function normalizeNewArmor(value, budget) {
    const extras = takeExtras(value, ["category", "ac", "dex", "strength", "stealthDisadvantage", "weight"], budget);
    if (!extras || !Object.hasOwn(NEW_ARMOR_CATEGORIES, value.category)) return null;
    if (value.category === "shield") {
      return ["ac", "dex", "strength", "stealthDisadvantage", "weight"].some(key => value[key] !== undefined) ? null : { category: "shield", ...extras };
    }
    if (!NEW_ARMOR_AC.includes(value.ac)) return null;
    const armor = { category: value.category, ac: value.ac };
    if (value.category === "special") {
      if (!Object.hasOwn(NEW_ARMOR_DEX, value.dex)) return null;
      armor.dex = value.dex;
    } else if (value.dex !== undefined) return null;
    if (value.strength !== undefined) {
      if (!NEW_ARMOR_STRENGTH.includes(value.strength)) return null;
      armor.strength = value.strength;
    }
    if (value.stealthDisadvantage !== undefined && typeof value.stealthDisadvantage !== "boolean") return null;
    if (value.stealthDisadvantage) armor.stealthDisadvantage = true;
    if (value.weight !== undefined) {
      if (!NEW_ARMOR_WEIGHTS.includes(value.weight)) return null;
      armor.weight = value.weight;
    }
    return { ...armor, ...extras };
  }
  // 自訂物品的數值加值（7c）：作品的 effects 鍵；依物品種類只收用得到的（weapon 武器、armor 護甲與盾牌、wondrous 奇物）。
  const ITEM_SPELL_EFFECT_KEYS = Object.freeze(Object.values(ITEM_SPELL_EFFECTS));
  const ITEM_EFFECT_KEYS = Object.freeze(["attack", "damage", "extraDamage", "ac", "acCondition", "unarmoredAc", "saves", "checks", "skills", "initiative", "speed", "hitPoints",
    ...ITEM_SPELL_EFFECT_KEYS, "abilities"]);
  // 列出需要特定裝備種類的效果，其餘數值效果依物品的使用方式生效。
  const ITEM_WEAPON_ONLY = Object.freeze(["weapon"]);
  const ITEM_EFFECT_SCOPES = Object.freeze({ attack: ITEM_WEAPON_ONLY, damage: ITEM_WEAPON_ONLY, extraDamage: ITEM_WEAPON_ONLY,
    acCondition: Object.freeze(["weapon", "wondrous"]), unarmoredAc: Object.freeze(["weapon", "shield", "wondrous"]) });
  const ITEM_AC_EQUIPMENT_NOTES = Object.freeze({ weapon: "主手或副手持用這件武器時生效。",
    armor: "穿著這件護甲時生效。", shield: "拿著這面盾牌時生效。" });
  // 編輯器及讀檔共用分類。基本款的裝備資料還沒載入時回傳 null，先驗證各欄位的值。
  function itemEffectGroup(kind, base, armorCategory) {
    if (kind === "base") return itemBaseKind(base);
    return kind === "armor" && armorCategory === "shield" ? "shield" : kind;
  }
  function itemAllowsEffect(key, group) {
    return group === null || !Object.hasOwn(ITEM_EFFECT_SCOPES, key) || ITEM_EFFECT_SCOPES[key].includes(group);
  }
  // 內建魔法物品 effects.condition 的兩個值（手寫在自訂物品的 effects 時照樣生效，見 toItemRule）。
  const ITEM_EFFECT_CONDITIONS = Object.freeze(["unarmored", "held"]);

  /** 作品的 effects（7c）：依物品種類只收用得到的鍵；不合格回傳 null，不認得的鍵原樣保存。 */
  function normalizeItemEffects(value, group, budget) {
    const extras = takeExtras(value, ITEM_EFFECT_KEYS, budget);
    if (!extras) return null;
    if (ITEM_EFFECT_KEYS.some(key => value[key] !== undefined && !itemAllowsEffect(key, group))) return null;
    const effects = {};
    for (const key of ["attack", "damage", "ac", "saves", "checks", "initiative", ...ITEM_SPELL_EFFECT_KEYS]) {
      if (value[key] === undefined) continue;
      const dice = key === "damage" ? ATTACK_DAMAGE_DICE : key === "spellHealing" ? HEALING_BONUS_DICE : [];
      if (!isFixedOrDiceBonus(value[key], dice)) return null;
      effects[key] = value[key];
    }
    if (value.extraDamage !== undefined) {
      if (!Array.isArray(value.extraDamage) || value.extraDamage.length !== 1 || typeof effects.damage === "string") return null;
      const extra = value.extraDamage[0];
      if (!isPlainObject(extra) || !onlyKeys(extra, ["dice", "type"]) || !ATTACK_DAMAGE_DICE.includes(extra.dice)
        || typeof extra.type !== "string" || (extra.type !== "weapon" && !(damageTypes().length ? damageTypes().includes(extra.type) : /^[a-z]{2,16}$/u.test(extra.type)))) return null;
      effects.extraDamage = [{ dice: extra.dice, type: extra.type }];
    }
    if (value.acCondition !== undefined) {
      if (value.acCondition !== "unarmored" || effects.ac === undefined) return null;
      effects.acCondition = "unarmored";
    }
    if (value.unarmoredAc !== undefined) {
      if (!Number.isInteger(value.unarmoredAc) || value.unarmoredAc < UNARMORED_AC_BASE.min || value.unarmoredAc > UNARMORED_AC_BASE.max) return null;
      effects.unarmoredAc = value.unarmoredAc;
    }
    if (value.skills !== undefined) {
      if (effects.checks !== undefined || !isPlainObject(value.skills)) return null;
      const entries = Object.entries(value.skills);
      const skills = skillNames();
      if (!entries.length || entries.some(([skill, bonus]) => (skills.length && !skills.includes(skill)) || !isBonusNumber(bonus))
        || new Set(entries.map(([, bonus]) => bonus)).size !== 1) return null;
      effects.skills = Object.fromEntries((skills.length ? skills.filter(skill => Object.hasOwn(value.skills, skill)) : Object.keys(value.skills)).map(skill => [skill, value.skills[skill]]));
    }
    if (value.speed !== undefined) {
      if (!Number.isInteger(value.speed) || value.speed < SPEED_BONUS.min || value.speed > SPEED_BONUS.max || value.speed % 5 !== 0) return null;
      effects.speed = value.speed;
    }
    if (value.hitPoints !== undefined) {
      const hitPoints = value.hitPoints;
      if (!isPlainObject(hitPoints) || Object.keys(hitPoints).length !== 1) return null;
      const key = Object.keys(hitPoints)[0];
      if (!Object.hasOwn(HIT_POINT_BONUS, key) || !isIntIn(hitPoints[key], 1, HIT_POINT_BONUS[key])) return null;
      effects.hitPoints = { [key]: hitPoints[key] };
    }
    if (value.abilities !== undefined) {
      const entries = isPlainObject(value.abilities) ? Object.entries(value.abilities) : [];
      if (entries.length !== 1) return null;
      const [ability, effect] = entries[0];
      const inRange = number => Number.isInteger(number) && number >= ABILITY_SCORE_EFFECT.min && number <= ABILITY_SCORE_EFFECT.max;
      if (!abilityIds().includes(ability) || !isPlainObject(effect)) return null;
      if (effect.set !== undefined ? Object.keys(effect).length !== 1 || !inRange(effect.set)
        : Object.keys(effect).length !== 2 || !isBonusNumber(effect.bonus) || !inRange(effect.max)) return null;
      effects.abilities = { [ability]: effect.set !== undefined ? { set: effect.set } : { bonus: effect.bonus, max: effect.max } };
    }
    return { ...effects, ...extras };
  }

  /** 編輯視窗的數值加值（GRANT_ITEMS 的形狀）→ 作品的 effects（魔法物品的形狀）。 */
  function itemEffectsFromGrants(grants) {
    const effects = {};
    if (grants.attackBonus) {
      if (grants.attackBonus.attack !== undefined) effects.attack = grants.attackBonus.attack;
      if (grants.attackBonus.damage !== undefined) effects.damage = grants.attackBonus.damage;
      if (grants.attackBonus.extraDamage) effects.extraDamage = [grants.attackBonus.extraDamage];
    }
    if (grants.acBonus) {
      effects.ac = grants.acBonus.value;
      if (grants.acBonus.condition === "unarmored") effects.acCondition = "unarmored";
    }
    if (grants.unarmoredAc?.base) effects.unarmoredAc = grants.unarmoredAc.base;
    if (grants.saveBonus) effects.saves = grants.saveBonus.value;
    if (grants.checkBonus) {
      if (grants.checkBonus.skills) effects.skills = Object.fromEntries(grants.checkBonus.skills.map(skill => [skill, grants.checkBonus.value]));
      else effects.checks = grants.checkBonus.value;
    }
    if (grants.initiativeBonus) effects.initiative = grants.initiativeBonus.value;
    if (grants.speedBonus) effects.speed = grants.speedBonus.value;
    if (grants.hitPoints) effects.hitPoints = { ...grants.hitPoints };
    if (grants.spellBonus) {
      for (const [name, key] of Object.entries(ITEM_SPELL_EFFECTS)) {
        if (grants.spellBonus[name] !== undefined) effects[key] = grants.spellBonus[name];
      }
    }
    if (grants.abilityScore) {
      const { ability, ...effect } = grants.abilityScore;
      effects.abilities = { [ability]: effect };
    }
    return effects;
  }

  /** 作品的 effects → 編輯視窗與文字用的數值加值（GRANT_ITEMS 的形狀）。 */
  function grantsFromItemEffects(effects) {
    if (!isPlainObject(effects)) return {};
    const grants = {};
    if (effects.attack !== undefined || effects.damage !== undefined || effects.extraDamage) {
      const extraDamage = effects.extraDamage?.[0] || (typeof effects.damage === "string" ? { dice: effects.damage, type: "weapon" } : null);
      grants.attackBonus = { ...(effects.attack !== undefined ? { attack: effects.attack } : {}),
        ...(Number.isInteger(effects.damage) ? { damage: effects.damage } : {}), ...(extraDamage ? { extraDamage } : {}) };
    }
    if (effects.ac !== undefined) grants.acBonus = { value: effects.ac, ...(effects.acCondition === "unarmored" ? { condition: "unarmored" } : {}) };
    if (effects.unarmoredAc !== undefined) grants.unarmoredAc = { base: effects.unarmoredAc, condition: "noArmor" };
    if (effects.saves !== undefined) grants.saveBonus = { value: effects.saves };
    if (effects.checks !== undefined) grants.checkBonus = { value: effects.checks };
    else if (isPlainObject(effects.skills) && Object.keys(effects.skills).length) {
      grants.checkBonus = { value: Object.values(effects.skills)[0], skills: Object.keys(effects.skills) };
    }
    if (effects.initiative !== undefined) grants.initiativeBonus = { value: effects.initiative };
    if (effects.speed !== undefined) grants.speedBonus = { value: effects.speed };
    if (effects.hitPoints) grants.hitPoints = { ...effects.hitPoints };
    for (const [name, key] of Object.entries(ITEM_SPELL_EFFECTS)) {
      if (effects[key] !== undefined) (grants.spellBonus ||= {})[name] = effects[key];
    }
    const ability = isPlainObject(effects.abilities) ? Object.entries(effects.abilities)[0] : null;
    if (ability) grants.abilityScore = { ability: ability[0], ...ability[1] };
    return grants;
  }
  // 數值加值的鍵（編輯視窗讀出來的 grants 裡，要轉進 effects 的那幾個）。
  const ITEM_BONUS_GRANT_KEYS = Object.freeze(["attackBonus", "acBonus", "unarmoredAc", "saveBonus", "checkBonus", "initiativeBonus", "speedBonus", "hitPoints", "spellBonus", "abilityScore"]);

  const ITEM_USES = Object.freeze({ worn: "穿戴", held: "手持", carried: "攜帶" });
  const ITEM_RARITIES = Object.freeze(["common", "uncommon", "rare", "very-rare", "legendary", "artifact"]);
  const ITEM_RARITY_FALLBACK = Object.freeze({ common: "常見", uncommon: "非常見", rare: "稀有", "very-rare": "極稀有", legendary: "傳說", artifact: "神器" });
  // 不改數字的效果（規劃 21.32 第 3 項）：語言（含自己寫的名稱）、傷害抗性、傷害免疫、狀態免疫、檢定優勢、檢定劣勢、黑暗視覺、移動、死亡豁免最低值。
  const ITEM_GRANT_KEYS = Object.freeze(["languages", "languageNames", "resistances", "immunities", "conditionImmunities", "advantage", "disadvantage", "darkvision", "movement", "deathSaveMinimum", "acMinimum", "acFinal", "hitDieHealingBonus", "hitDieMaximum"]);
  const ITEM_KEYS = Object.freeze(["id", "kind", "name", "nameEn", "rarity", "text", "weight", "use", "attunement", "base", "damageType", "masteries", "weapon", "armor", "grants", "hideGrantLine",
    "summary", "hint", "hints", "effects", "pool", "pools", "poolSeq", "spells", "uses", "actionSeq", "transformationCr"]);
  // 第 6c 步：次數池與從物品施法（規劃 21.34）。四種物品都可以有；轉成內建魔法物品同一種 pools／actions（toItemRule），
  // 跑團、物品詳情、休息恢復、施法視窗都走內建的路。
  // pool?: { label（≤6 字）, max: 1～50, recover?: "dawn"|"longRest"|"shortRest"（沒寫＝不恢復）, amount?: 整數 1～max 或骰式「XdY」「XdY + Z」（骰式只有黎明；沒寫＝全部） }
  //   舊單池沿用 charges，多池按穩定 ID 與物品實例保存剩餘次數；名稱與排列順序可變更。
  // spells?: [{ n, spell（內建或自創法術 ID）, pool?（扣除的池 ID）, cost: 0～10（0＝隨意施放，不消耗）, maxCost?（可以多花升環：一次最多花幾次，> cost）,
  //   level?（比法術高的固定環階，戲法沒有）, saveDc?: 10～20 與 attackBonus?: 2～12（兩個一起寫＝固定；都沒寫＝用角色卡的數字） }]，最多 8 列。
  // uses?: [{ n, name（≤8 字）, type: action|magic|bonus|reaction, cost, maxCost?, text（純文字） }]，最多 4 個。
  // actionSeq：施法列與用法共用的編號（n）只增不減，最大號記在這裡；跑團的 key 是 s<n>（法術）與 u<n>（用法），刪掉的編號不重用。
  const ITEM_POOL_ID = "charges";
  const ITEM_POOL_LIMITS = Object.freeze({ pools: 12, label: 6, max: 50, spells: 8, uses: 4, cost: 10, useName: 8, useText: 500, seq: 999 });
  const ITEM_POOL_RECOVERS = Object.freeze({ dawn: "黎明", longRest: "長休", shortRest: "短休或長休" });
  const ITEM_POOL_DICE_PATTERN = /^([1-4])d(3|4|6|8|10|12)(?: \+ ([1-6]))?$/u;
  const ITEM_POOL_KEYS = Object.freeze(["label", "max", "recover", "amount"]);
  const ITEM_SPELL_ROW_KEYS = Object.freeze(["n", "spell", "pool", "cost", "maxCost", "level", "saveDc", "attackBonus"]);
  const ITEM_USE_ROW_KEYS = Object.freeze(["n", "name", "type", "pool", "cost", "maxCost", "text"]);
  const ITEM_USE_TYPES = Object.freeze({ action: "動作", magic: "魔法動作", bonus: "附贈動作", reaction: "反應" });
  const ITEM_SPELL_DC = Object.freeze([10, 20]);
  const ITEM_SPELL_ATTACK = Object.freeze([2, 12]);
  const ITEM_ONLY_KEYS = Object.freeze({ wondrous: ["use", "weight"], base: ["base", "damageType", "masteries"], weapon: ["weapon"], armor: ["armor"] });
  const USER_ITEM_NAME_SUFFIX = "(自訂)";
  // 刪除作品後物品欄那一筆變成便條型自訂物品，描述的上限（inventory.js 的 LIMITS.desc；Inventory 還沒載入時用 200）。
  const ITEM_NOTE_DESC_MAX_FALLBACK = 200;
  const itemNoteDescMax = () => globalScope.Inventory?.LIMITS?.desc || ITEM_NOTE_DESC_MAX_FALLBACK;

  const itemRarityLabel = rarity => globalScope.MagicItemCatalog?.getRarityLabel?.(rarity) || ITEM_RARITY_FALLBACK[rarity] || rarity;

  // 基本款的種類（weapon／armor／shield）；裝備資料還沒載入時是 null（只檢查名稱格式）。
  function itemBaseGroups() {
    return globalScope.MagicItemCatalog?.getUserItemBaseGroups?.() || null;
  }
  function itemBaseKind(name) {
    const groups = itemBaseGroups();
    if (!groups) return null;
    const index = groups.findIndex(group => group.names.includes(name));
    if (index < 0) return "";
    return groups[index].kind;
  }

  // 自創法術可能隨備份稍後才掛上，缺失時保留合法 ID。
  function itemCastSpell(spellId) {
    if (typeof spellId !== "string") return null;
    if (isUserSpellId(spellId)) return SPELL_ID_PATTERN.test(spellId) ? globalScope.SpellCatalog?.getItemSpell?.(spellId) || { spellId, level: null } : null;
    const catalog = globalScope.SpellCatalog;
    if (typeof catalog?.getItemSpell === "function") return catalog.getItemSpell(spellId) || null;
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(spellId) ? { spellId, level: null } : null;
  }

  function normalizeItemPool(value, budget) {
    const extras = takeExtras(value, ITEM_POOL_KEYS, budget);
    const label = cleanName(value?.label);
    if (!extras || !label || label.length > ITEM_POOL_LIMITS.label || !isIntIn(value.max, 1, ITEM_POOL_LIMITS.max)) return null;
    const pool = { label, max: value.max };
    if (value.recover !== undefined) {
      if (!Object.hasOwn(ITEM_POOL_RECOVERS, value.recover)) return null;
      pool.recover = value.recover;
    }
    if (value.amount !== undefined) {
      if (!pool.recover) return null;
      if (Number.isInteger(value.amount)) {
        if (!isIntIn(value.amount, 1, pool.max)) return null;
      } else if (typeof value.amount !== "string" || !ITEM_POOL_DICE_PATTERN.test(value.amount) || pool.recover !== "dawn") return null;
      pool.amount = value.amount;
    }
    return { ...pool, ...extras };
  }

  function itemPools(item) {
    return [...(item.pool ? [{ ...item.pool, id: ITEM_POOL_ID }] : []), ...(item.pools || [])];
  }

  // 花費：cost 0～10（0＝不消耗），maxCost 是「一次最多花幾次」（> cost）；有花費就要有次數池、而且不超過最多次數。
  function normalizeItemCost(value, pools, row) {
    const pool = pools.find(candidate => candidate.id === (value.pool ?? ITEM_POOL_ID));
    if (value.pool !== undefined && (!pool || !value.cost)) return false;
    if (value.pool !== undefined) row.pool = value.pool;
    if (!isIntIn(value.cost, 0, ITEM_POOL_LIMITS.cost)) return false;
    if (value.cost > 0 && (!pool || value.cost > pool.max)) return false;
    row.cost = value.cost;
    if (value.maxCost !== undefined) {
      if (!value.cost || !isIntIn(value.maxCost, value.cost + 1, Math.min(ITEM_POOL_LIMITS.cost, pool.max))) return false;
      row.maxCost = value.maxCost;
    }
    return true;
  }

  function normalizeItemSpellRow(value, pool, budget) {
    const extras = takeExtras(value, ITEM_SPELL_ROW_KEYS, budget);
    if (!extras || !isIntIn(value.n, 1, ITEM_POOL_LIMITS.seq)) return null;
    if (typeof value.spell !== "string") return null;
    const spell = SPELL_ID_PATTERN.test(value.spell) ? { level: null } : itemCastSpell(value.spell);
    if (!spell) return null;
    const row = { n: value.n, spell: value.spell };
    if (!normalizeItemCost(value, pool, row)) return null;
    // 戲法沒有環階，也不能多花升環。
    if (spell.level === 0 && (value.level !== undefined || row.maxCost !== undefined)) return null;
    if (value.level !== undefined) {
      if (!isIntIn(value.level, Math.max(2, (spell.level ?? 0) + 1), 9)) return null;
      row.level = value.level;
    }
    if ((value.saveDc === undefined) !== (value.attackBonus === undefined)) return null;
    if (value.saveDc !== undefined) {
      if (!isIntIn(value.saveDc, ...ITEM_SPELL_DC) || !isIntIn(value.attackBonus, ...ITEM_SPELL_ATTACK)) return null;
      Object.assign(row, { saveDc: value.saveDc, attackBonus: value.attackBonus });
    }
    return { ...row, ...extras };
  }

  function normalizeItemUseRow(value, pool, budget) {
    const extras = takeExtras(value, ITEM_USE_ROW_KEYS, budget);
    if (!extras || !isIntIn(value.n, 1, ITEM_POOL_LIMITS.seq) || !Object.hasOwn(ITEM_USE_TYPES, value.type)) return null;
    const name = cleanName(value.name);
    const text = cleanText(value.text, ITEM_POOL_LIMITS.useText);
    if (!name || name.length > ITEM_POOL_LIMITS.useName || !text) return null;
    const row = { n: value.n, name, type: value.type };
    if (!normalizeItemCost(value, pool, row)) return null;
    row.text = text;
    return { ...row, ...extras };
  }

  // 次數池、施法列、用法與編號（第 6c 步）；不合格回傳 false（整份拒絕）。
  function normalizeItemCharges(value, item, budget) {
    if (value.pool !== undefined) {
      if (!isPlainObject(value.pool)) return false;
      const pool = normalizeItemPool(value.pool, budget);
      if (!pool) return false;
      item.pool = pool;
    }
    if (value.pools !== undefined) {
      if (!Array.isArray(value.pools) || value.pools.length + Number(Boolean(item.pool)) > ITEM_POOL_LIMITS.pools) return false;
      const seen = new Set();
      item.pools = [];
      for (const entry of value.pools) {
        if (!isPlainObject(entry) || typeof entry.id !== "string" || (entry.id !== ITEM_POOL_ID && !/^p[1-9][0-9]{0,2}$/u.test(entry.id)) || (entry.id === ITEM_POOL_ID && item.pool) || seen.has(entry.id)) return false;
        const { id, ...settings } = entry;
        const pool = normalizeItemPool(settings, budget);
        if (!pool) return false;
        seen.add(id);
        item.pools.push({ id, ...pool });
      }
    }
    if (value.poolSeq !== undefined || item.pools?.some(pool => pool.id !== ITEM_POOL_ID)) {
      if (!isIntIn(value.poolSeq, 0, ITEM_POOL_LIMITS.seq) || item.pools?.some(pool => Number(pool.id.slice(1)) > value.poolSeq)) return false;
      item.poolSeq = value.poolSeq;
    }
    const pools = itemPools(item);
    const numbers = new Set();
    for (const [key, limit, normalizeRow] of [["spells", ITEM_POOL_LIMITS.spells, normalizeItemSpellRow], ["uses", ITEM_POOL_LIMITS.uses, normalizeItemUseRow]]) {
      if (value[key] === undefined) continue;
      if (!Array.isArray(value[key]) || value[key].length > limit) return false;
      const rows = [];
      for (const entry of value[key]) {
        const row = isPlainObject(entry) ? normalizeRow(entry, pools, budget) : null;
        if (!row || numbers.has(row.n)) return false;
        numbers.add(row.n);
        rows.push(row);
      }
      if (rows.length) item[key] = rows;
    }
    if (value.actionSeq !== undefined) {
      if (!isIntIn(value.actionSeq, 1, ITEM_POOL_LIMITS.seq)) return false;
      item.actionSeq = value.actionSeq;
    }
    const highest = Math.max(0, ...numbers);
    return highest === 0 || (item.actionSeq ?? 0) >= highest;
  }

  /** 一件自訂物品；已知欄位不合格就回傳 null（匯入整份拒絕）。不認得的欄位原樣保存（budget 是這一筆的上限）。 */
  function normalizeItem(value, budget = { left: EXTRA_LIMIT }) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, ITEM_KEYS, budget);
    if (!extras) return null;
    if (!isUserItemId(value.id)) return invalidWorkId(budget, "user-item-");
    if (!Object.hasOwn(ITEM_KINDS, value.kind)) return invalidField(budget, "kind", `請指定物品種類，可用 ${Object.keys(ITEM_KINDS).join("、")}。`);
    if (Object.entries(ITEM_ONLY_KEYS).some(([kind, keys]) => kind !== value.kind && keys.some(key => value[key] !== undefined && !ITEM_ONLY_KEYS[value.kind].includes(key)))) return null;
    const name = cleanItemName(value.name);
    // 「(自訂)」是目錄名稱的結尾（裝備欄位的值），作品名稱不能自己寫。
    if (!name || name.includes(USER_ITEM_NAME_SUFFIX)) return invalidField(budget, "name", `請填寫物品名稱，勿加上「${USER_ITEM_NAME_SUFFIX}」。`);
    if (!ITEM_RARITIES.includes(value.rarity)) return invalidField(budget, "rarity", `請指定稀有度，可用 ${ITEM_RARITIES.join("、")}。`);
    const item = { id: value.id, kind: value.kind, name, rarity: value.rarity };
    if (value.text !== undefined) {
      const text = cleanText(value.text, ITEM_LIMITS.text);
      if (!text) return null;
      item.text = text;
    }
    if (value.attunement !== undefined && typeof value.attunement !== "boolean") return null;
    if (value.attunement) item.attunement = true;
    if (value.kind === "weapon") {
      const weapon = normalizeNewWeapon(value.weapon, budget);
      if (!weapon) return null;
      item.weapon = weapon;
    } else if (value.kind === "armor") {
      const armor = normalizeNewArmor(value.armor, budget);
      if (!armor) return null;
      item.armor = armor;
    } else if (value.kind === "wondrous") {
      if (!Object.hasOwn(ITEM_USES, value.use)) return null;
      item.use = value.use;
      if (value.weight !== undefined) {
        if (typeof value.weight !== "number" || !Number.isFinite(value.weight) || value.weight < 0 || value.weight > ITEM_LIMITS.weight) return null;
        item.weight = Math.round(value.weight * 1000) / 1000;
      }
    } else {
      const baseKind = typeof value.base === "string" ? itemBaseKind(value.base) : "";
      if (baseKind === "" || (baseKind === null && cleanName(value.base) !== value.base)) return null;
      item.base = value.base;
      if (value.masteries !== undefined) {
        if ((baseKind !== null && baseKind !== "weapon") || !validItemMasteries(value.masteries)) return null;
        item.masteries = [...value.masteries];
      }
      if (value.damageType !== undefined) {
        const types = damageTypes();
        if (typeof value.damageType !== "string" || (types.length ? !types.includes(value.damageType) : !/^[a-z]{2,16}$/u.test(value.damageType))) return null;
        if (baseKind !== null && baseKind !== "weapon") return null;
        item.damageType = value.damageType;
      }
    }
    if (value.grants !== undefined) {
      const grants = normalizeGrants(value.grants, budget);
      if (!grants || hasPlayerPickGrant(grants) || GRANT_KEYS.some(key => grants[key] !== undefined && !ITEM_GRANT_KEYS.includes(key))) return null;
      item.grants = grants;
    }
    if (value.hideGrantLine !== undefined && typeof value.hideGrantLine !== "boolean") return null;
    if (value.hideGrantLine) item.hideGrantLine = true;
    const tips = normalizeTabletopHint(value, budget, BUILTIN_STATE_IDS);
    if (!tips) return null;
    Object.assign(item, tips);
    // 第 7c 步的數值加值：依物品種類只收用得到的鍵（itemEffectGroup），不認得的鍵原樣保存。
    if (value.effects !== undefined) {
      if (!isPlainObject(value.effects)) return null;
      const effects = normalizeItemEffects(value.effects, itemEffectGroup(item.kind, item.base, item.armor?.category), budget);
      if (!effects) return null;
      item.effects = effects;
    }
    if (!normalizeItemCharges(value, item, budget)) return null;
    if (value.transformationCr !== undefined) {
      const boost = globalScope.Transformation?.normalizeBoost(value.transformationCr);
      if (!boost) return null;
      item.transformationCr = boost;
    }
    return { ...item, ...extras };
  }

  // 內建物品的名稱（魔法物品與物品欄目錄的品名）：自訂物品不能和它們同名（目錄名稱另有「(自訂)」，不會真的撞，只是避免混淆）。
  function isBuiltinItemName(name) {
    // 本機選用包不影響房規匯入時的自動改名。
    return Boolean((globalScope.MagicItemCatalog?.getAll?.() || []).some(item => item.source !== "dmg" && item.name === name) || globalScope.Inventory?.getCatalogItem?.(name));
  }

  return Object.freeze({
    ITEM_KIND_BUTTONS, ITEM_KIND_NOTES, NEW_WEAPON_CATEGORIES, NEW_WEAPON_KINDS, NEW_WEAPON_DICE,
    NEW_WEAPON_DAMAGE_TYPES, NEW_WEAPON_PROPERTIES, NEW_WEAPON_PROPERTY_MAX, NEW_WEAPON_THROWN,
    NEW_WEAPON_AMMO_RANGES, NEW_WEAPON_AMMO, NEW_WEAPON_VERSATILE, NEW_WEAPON_MASTERIES, NEW_WEAPON_WEIGHTS,
    NEW_ARMOR_CATEGORIES, NEW_ARMOR_AC, NEW_ARMOR_DEX, NEW_ARMOR_STRENGTH, NEW_ARMOR_WEIGHTS, poundsOf,
    newWeaponMasteries, ITEM_EFFECT_KEYS, ITEM_AC_EQUIPMENT_NOTES, itemEffectGroup, itemAllowsEffect,
    ITEM_EFFECT_CONDITIONS, itemEffectsFromGrants, grantsFromItemEffects, ITEM_BONUS_GRANT_KEYS, ITEM_USES,
    ITEM_RARITIES, ITEM_GRANT_KEYS, ITEM_KEYS, ITEM_POOL_ID, ITEM_POOL_LIMITS, ITEM_POOL_RECOVERS,
    ITEM_POOL_DICE_PATTERN, ITEM_POOL_KEYS, ITEM_SPELL_ROW_KEYS, ITEM_USE_ROW_KEYS, ITEM_USE_TYPES, ITEM_SPELL_DC,
    ITEM_SPELL_ATTACK, USER_ITEM_NAME_SUFFIX, itemNoteDescMax, itemRarityLabel, itemBaseGroups, itemBaseKind,
    itemCastSpell, itemPools, normalizeItem, isBuiltinItemName
  });
};
