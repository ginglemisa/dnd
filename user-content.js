/**
 * 角色卡上的自訂內容（全域 UserContent）：玩家在這張角色上自己寫的專長，之後的自訂子職也接在同一份資料。
 *
 * - 存在角色資料頂層 __userContent（{ version: 1, feats: [...], subclasses: [...] }），autosave、JSON 匯出都帶全部；
 *   分享只帶有被選到的自訂專長（getShareState）。沒有這個欄位的角色就是沒有自訂內容。
 * - apply() 把自訂內容轉成和內容檔建置產物相同的形狀，掛進 featRules／featText（先拿下上一次掛的，再掛新的），
 *   選單、資格、跑團按鈕、PDF 等既有讀取路徑都不用另寫一套。自訂專長的 ID 是 user-feat- 加 8 碼，
 *   內建內容不得使用 user- 開頭的 ID（建置檢查，見 tools/build.js）。
 * - 使用者的文字只用 DOM API 組成 HTML（textContent、createElement），不放進 innerHTML。
 * - 頂層只宣告，不碰 DOM；編輯視窗在玩家按按鈕時才建立。index.html 以 defer 載入，排在產生檔與 character-rules.js 之後。
 */
(function attachUserContent(globalScope) {
  "use strict";

  const VERSION = 1;
  // 上限（2026-11-24 使用者定案）：名稱同時是效果名稱與跑團按鈕名稱的上限；文字上限只算說明文字（不含名稱）。
  const LIMITS = Object.freeze({
    feats: 12,
    effects: 8,
    actions: 4,
    name: 12,
    effectText: 1000,
    featText: 1000,
    totalText: 10000,
    // 不認得的欄位合計（JSON 長度）。
    extra: 4000
  });
  const MAX_LEVEL = 20;
  const FEAT_ID_PATTERN = /^user-feat-[a-z0-9]{8}$/u;
  // proficiencies 是第一版的給予名額（只有 skills／expertise／tools），讀進來時併進 grants。
  const FEAT_KEYS = new Set(["id", "name", "type", "prerequisite", "repeatable", "choices", "grants", "proficiencies", "resource", "effects", "actions", "actionSeq"]);
  // 不認得的欄位（之後的版本新增的）原樣保存、不使用：鍵名要像識別字、不能是危險鍵，
  // 值只能是 JSON 的基本型別、陣列與一般物件，整份資料合計不超過 EXTRA_LIMIT 字（JSON 長度）。
  const EXTRA_LIMIT = LIMITS.extra;
  const EXTRA_MAX_DEPTH = 6;
  const EXTRA_MAX_ITEMS = 50;
  const EXTRA_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/u;
  const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  // 跑團按鈕的序號（n）只增不減：刪掉的號碼不重用，按鈕 key「<專長 ID>-a<n>」與隱藏偏好不會因為刪掉前面的按鈕而位移。
  // actionSeq 記到目前發過的最大序號。
  const ACTION_SEQ_MAX = 999;
  // 次數資源（一個專長最多一個）：固定 1～20 次、等於熟練加值，或某屬性調整值（至少 1）；短休不恢復／恢復 1 次／全部恢復，長休全部恢復。
  const RESOURCE_MAX_USES = 20;
  const RESOURCE_SHORT_RECOVERY = Object.freeze({ 0: "短休不恢復", 1: "短休恢復 1 次", all: "短休全部恢復" });

  function normalizeResource(value, budget) {
    const extras = takeExtras(value, ["uses", "recover", "label"], budget);
    if (!extras) return null;
    const uses = value.uses;
    if (!isPlainObject(uses)) return null;
    let normalizedUses = null;
    if (uses.kind === "fixed" && Object.keys(uses).length === 2 && Number.isInteger(uses.count) && uses.count >= 1 && uses.count <= RESOURCE_MAX_USES) {
      normalizedUses = { kind: "fixed", count: uses.count };
    } else if (uses.kind === "proficiency" && Object.keys(uses).length === 1) {
      normalizedUses = { kind: "proficiency" };
    } else if (uses.kind === "ability" && Object.keys(uses).length === 2 && Object.hasOwn(ABILITY_LABELS, uses.ability)) {
      normalizedUses = { kind: "ability", ability: uses.ability };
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
  // 技能熟練、專精改成接「選技能」的那一組（fromChoices），提醒寫出是哪幾項。
  const COUNT_GRANTS = Object.freeze({ weaponMastery: "武器精通", tools: "工具熟練" });
  const PROFICIENCY_GRANT_MAX = 6;
  // 第一版的給予名額 proficiencies 認得的鍵（讀進來時併進 grants；skills、expertise 現在是不認得的欄位，原樣保存）。
  const LEGACY_PROFICIENCY_KEYS = Object.freeze(["skills", "expertise", "tools"]);
  // 武器熟練的類別：目前只開放軍用武器（簡易武器每個職業都有）。
  const WEAPON_CATEGORIES = Object.freeze({ martial: "軍用武器" });
  // 徒手打擊傷害骰（grants.unarmedStrike 的 dice／freeHandsDice）可選的骰子，由小到大。
  const UNARMED_STRIKE_DICE = Object.freeze(["1d4", "1d6", "1d8", "1d10", "1d12"]);
  const ABILITIES = Object.freeze([["str", "力量"], ["dex", "敏捷"], ["con", "體質"], ["int", "智力"], ["wis", "感知"], ["cha", "魅力"]]);
  const ABILITY_LABELS = Object.freeze(Object.fromEntries(ABILITIES));
  const ACTION_MODES = Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應", movement: "移動" });
  const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;
  const EMPTY_STATE = Object.freeze({ version: VERSION, feats: Object.freeze([]) });

  let state = EMPTY_STATE;
  // 目前掛在 featRules／featText 上的自訂專長 ID（拿下時用）。
  let appliedFeatIds = [];
  let managing = false;

  // 一般物件（JSON 物件）：原型是 null 或某個 realm 的 Object.prototype（原型的原型是 null），不收陣列與類別實例。
  const isPlainObject = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || Object.getPrototypeOf(prototype) === null;
  };
  const featTypes = () => globalScope.getFeatTypes?.() || ["origin", "general", "style", "epic"];

  // ── 驗證 ──

  function cleanName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && name.length <= LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 說明文字可以有換行與 Tab，不能有其他控制字元。
  const TEXT_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
  const TEXT_CONTROL_CHARS_GLOBAL = /[\u0000-\u0008\u000b-\u001f\u007f]/gu;

  function cleanText(value, limit) {
    if (typeof value !== "string") return null;
    const text = value.replace(/\r\n?/gu, "\n").trim();
    return text && text.length <= limit && !TEXT_CONTROL_CHARS.test(text) ? text : null;
  }

  // 護甲訓練的類別（和角色卡的護甲訓練 ARMOR_TRAINING_LABELS 同一組 ID）。
  const ARMOR_TRAINING = Object.freeze({ light: "輕甲", medium: "中甲", heavy: "重甲", shield: "盾牌" });
  // ── 不認得的欄位：原樣保存、不使用 ──
  // budget：{ left }，整份 normalize 共用；回傳 INVALID 表示不合格（整份拒絕）。
  const INVALID = Symbol("invalid");

  function cloneExtra(value, budget, depth = 0) {
    if (depth > EXTRA_MAX_DEPTH) return INVALID;
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : INVALID;
    if (typeof value === "string") return value.length <= EXTRA_LIMIT && !TEXT_CONTROL_CHARS.test(value) ? value : INVALID;
    if (Array.isArray(value)) {
      if (value.length > EXTRA_MAX_ITEMS) return INVALID;
      const list = [];
      for (const item of value) {
        const copy = cloneExtra(item, budget, depth + 1);
        if (copy === INVALID) return INVALID;
        list.push(copy);
      }
      return list;
    }
    if (!isPlainObject(value)) return INVALID;
    const keys = Object.keys(value);
    if (keys.length > EXTRA_MAX_ITEMS) return INVALID;
    const object = {};
    for (const key of keys) {
      if (DANGEROUS_KEYS.has(key) || !EXTRA_KEY_PATTERN.test(key)) return INVALID;
      const copy = cloneExtra(value[key], budget, depth + 1);
      if (copy === INVALID) return INVALID;
      object[key] = copy;
    }
    return object;
  }

  /**
   * 物件裡不在 known 的欄位：複製出來（{ 鍵: 值 }）並從 budget 扣掉 JSON 長度；不合格回傳 null。
   * 呼叫端再把它接在整理過的已知欄位後面。value 不是一般物件時也回傳 null。
   */
  function takeExtras(value, known, budget) {
    if (!isPlainObject(value)) return null;
    const extras = {};
    for (const key of Object.keys(value)) {
      if (known.includes(key)) continue;
      if (DANGEROUS_KEYS.has(key) || !EXTRA_KEY_PATTERN.test(key)) return null;
      const copy = cloneExtra(value[key], budget, 1);
      if (copy === INVALID) return null;
      extras[key] = copy;
    }
    if (Object.keys(extras).length) {
      budget.left -= JSON.stringify(extras).length;
      if (budget.left < 0) return null;
    }
    return extras;
  }

  const sortedAbilities = list => ABILITIES.map(([id]) => id).filter(id => list.includes(id));
  const isAbilityList = (list, min = 1) => Array.isArray(list) && list.length >= min && new Set(list).size === list.length
    && list.every(id => Object.hasOwn(ABILITY_LABELS, id));

  // ── 先決條件：條件清單＋全部符合（all，且）／任一符合（any，或），一層 ──
  // 只有通用專長與傳奇恩惠能寫（同內容檔）。條件：屬性 13+（可多選屬性，條件內是「或」）、護甲訓練（輕甲／中甲／重甲／盾牌）、
  // 具有戰鬥風格（職業能力給的戰鬥風格專長選擇）、具施法能力。
  // 不認得的條件種類（之後的版本新增的）原樣保存，判斷時當成不符合。
  const PREREQUISITE_KINDS = Object.freeze({ ability: "屬性 13+", armor: "護甲訓練", fightingStyle: "具有戰鬥風格", spellcasting: "具施法能力" });
  const PREREQUISITE_MODES = Object.freeze({ all: "全部符合（且）", any: "任一符合（或）" });
  const PREREQUISITE_MAX = 6;
  const CONDITION_KIND_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,23}$/u;
  // 第一版（一次一種）的寫法：{ abilities: [...] }／{ armor }／{ fightingStyle: true }／{ spellcasting: true }。
  const LEGACY_PREREQUISITE_KINDS = Object.freeze({ abilities: "ability", armor: "armor", fightingStyle: "fightingStyle", spellcasting: "spellcasting" });

  function upgradeLegacyPrerequisite(value) {
    if (!isPlainObject(value) || Object.hasOwn(value, "conditions")) return value;
    const keys = Object.keys(value);
    if (keys.length !== 1 || !Object.hasOwn(LEGACY_PREREQUISITE_KINDS, keys[0])) return value;
    const kind = LEGACY_PREREQUISITE_KINDS[keys[0]];
    if (kind === "ability") return { mode: "all", conditions: [{ kind, abilities: value.abilities }] };
    if (kind === "armor") return { mode: "all", conditions: [{ kind, armor: value.armor }] };
    return value[keys[0]] === true ? { mode: "all", conditions: [{ kind }] } : value;
  }

  function normalizeCondition(value, budget) {
    if (!isPlainObject(value) || typeof value.kind !== "string") return null;
    const { kind } = value;
    if (kind === "ability") {
      const extras = takeExtras(value, ["kind", "abilities"], budget);
      return extras && isAbilityList(value.abilities) ? { kind, abilities: sortedAbilities(value.abilities), ...extras } : null;
    }
    if (kind === "armor") {
      const extras = takeExtras(value, ["kind", "armor"], budget);
      return extras && typeof value.armor === "string" && Object.hasOwn(ARMOR_TRAINING, value.armor) ? { kind, armor: value.armor, ...extras } : null;
    }
    if (kind === "fightingStyle" || kind === "spellcasting") {
      const extras = takeExtras(value, ["kind"], budget);
      return extras ? { kind, ...extras } : null;
    }
    if (!CONDITION_KIND_PATTERN.test(kind)) return null;
    const copy = cloneExtra(value, budget, 1);
    if (copy === INVALID) return null;
    budget.left -= JSON.stringify(copy).length;
    return budget.left < 0 ? null : copy;
  }

  function normalizePrerequisite(value, type, budget) {
    if (!["general", "epic"].includes(type)) return null;
    const prerequisite = upgradeLegacyPrerequisite(value);
    const extras = takeExtras(prerequisite, ["mode", "conditions"], budget);
    if (!extras || !Object.hasOwn(PREREQUISITE_MODES, prerequisite.mode)) return null;
    const list = prerequisite.conditions;
    if (!Array.isArray(list) || !list.length || list.length > PREREQUISITE_MAX) return null;
    const conditions = [];
    for (const item of list) {
      const condition = normalizeCondition(item, budget);
      if (!condition) return null;
      conditions.push(condition);
    }
    return { mode: prerequisite.mode, conditions, ...extras };
  }

  // ── 每次取得時選：最多 3 組，每組有名稱、種類、選幾項、從哪些選；選的值存在專長列（每一格各自選） ──
  // 專長、之後的子職能力與種族特質共用這個形狀：
  //   { id: "g" 加 4 碼（穩定，專長列存選的值用）, label: 組名（也是說明代入用的 {組名}）, kind, count,
  //     from?: [...]（屬性、技能、傷害類型、職業：只開放其中幾項；沒有就是全部）,
  //     items?: [...]（自訂清單）, spellClass?, spellLevel?（職業法術：法術表與環數，0 是戲法） }
  const CHOICE_KINDS = Object.freeze({ ability: "屬性", skill: "技能", damage: "傷害類型", class: "職業", classSpell: "職業法術", list: "自訂清單" });
  const CHOICE_GROUPS_MAX = 3;
  const CHOICE_ID_PATTERN = /^g[a-z0-9]{4}$/u;
  const CHOICE_ITEMS_MIN = 2;
  const CHOICE_ITEMS_MAX = 12;
  // 職業法術一組最多選幾個；職業最多 12 個（其他種類的上限是可選的項數）。
  const CHOICE_SPELL_COUNT_MAX = 6;
  const CHOICE_CLASS_COUNT_MAX = 12;
  const CLASS_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u;
  const SPELL_LEVEL_MAX = 9;

  // 技能（角色卡的技能名稱）、傷害類型（ID）、職業（ID）：讀 character-rules.js 與職業內容，這裡不另存一份。
  const skillNames = () => Object.keys(globalScope.CharacterSkillAbilities || {});
  const damageTypes = () => globalScope.getDamageTypes?.() || [];
  const classIds = () => Object.keys((typeof classRules === "undefined" ? null : classRules) || {}).filter(id => globalScope.getClassRules?.(id));
  const spellClassIds = () => [...(globalScope.SpellCatalog?.spellClassIds || [])];
  const damageLabel = id => globalScope.getDamageTypeLabel?.(id) || id;
  const classLabel = id => globalScope.getClassRules?.(id)?.name || id;
  // 會和說明的名稱（{熟練}、{力量}…）衝突的組名不能用；組名不能有大括號。
  const isChoiceLabelAllowed = label => !/[{}]/u.test(label) && !Object.hasOwn(TEXT_NAMES, label);

  // 這種組的全部選項值（from 省略時）；職業法術與自訂清單沒有固定的全集。
  function choiceUniverse(kind) {
    if (kind === "ability") return ABILITIES.map(([id]) => id);
    if (kind === "skill") return skillNames();
    if (kind === "damage") return damageTypes();
    if (kind === "class") return classIds();
    return [];
  }

  // 一組的 from（只開放其中幾項）：不重複、都在全集裡（職業只檢查格式，私人職業不在公開版也照存），依全集的順序。
  function normalizeChoiceFrom(kind, list) {
    if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(item => typeof item !== "string")) return null;
    if (kind === "class") return list.every(id => CLASS_ID_PATTERN.test(id)) ? [...list] : null;
    const universe = choiceUniverse(kind);
    return list.every(item => universe.includes(item)) ? universe.filter(item => list.includes(item)) : null;
  }

  function normalizeChoice(value, budget) {
    const extras = takeExtras(value, ["id", "label", "kind", "count", "from", "items", "spellClass", "spellLevel"], budget);
    const label = cleanName(value?.label);
    if (!extras || !label || !isChoiceLabelAllowed(label) || typeof value.id !== "string" || !CHOICE_ID_PATTERN.test(value.id)) return null;
    const kind = value.kind;
    if (typeof kind !== "string" || !Object.hasOwn(CHOICE_KINDS, kind)) return null;
    const choice = { id: value.id, label, kind };
    let size = 0;
    if (["ability", "skill", "damage", "class"].includes(kind)) {
      if (value.items !== undefined || value.spellClass !== undefined || value.spellLevel !== undefined) return null;
      if (value.from !== undefined) {
        const from = normalizeChoiceFrom(kind, value.from);
        if (!from) return null;
        choice.from = from;
      }
      size = choice.from ? choice.from.length : choiceUniverse(kind).length;
      if (kind === "class") size = Math.min(choice.from ? size : CHOICE_CLASS_COUNT_MAX, CHOICE_CLASS_COUNT_MAX);
    } else if (kind === "list") {
      if (value.from !== undefined || value.spellClass !== undefined || value.spellLevel !== undefined) return null;
      const list = value.items;
      if (!Array.isArray(list) || list.length < CHOICE_ITEMS_MIN || list.length > CHOICE_ITEMS_MAX) return null;
      const items = list.map(cleanName);
      if (items.some(item => !item) || new Set(items).size !== items.length) return null;
      choice.items = items;
      size = items.length;
    } else {
      if (value.from !== undefined || value.items !== undefined) return null;
      if (typeof value.spellClass !== "string" || !CLASS_ID_PATTERN.test(value.spellClass)
        || !Number.isInteger(value.spellLevel) || value.spellLevel < 0 || value.spellLevel > SPELL_LEVEL_MAX) return null;
      choice.spellClass = value.spellClass;
      choice.spellLevel = value.spellLevel;
      size = CHOICE_SPELL_COUNT_MAX;
    }
    if (!Number.isInteger(value.count) || value.count < 1 || value.count > size) return null;
    choice.count = value.count;
    return { ...choice, ...extras };
  }

  /** 選擇組的清單（專長、子職能力、種族特質共用）：1～3 組，ID 與組名都不重複；不合格回傳 null。 */
  function normalizeChoices(value, budget = { left: EXTRA_LIMIT }) {
    if (!Array.isArray(value) || !value.length || value.length > CHOICE_GROUPS_MAX) return null;
    const choices = [];
    for (const item of value) {
      const choice = normalizeChoice(item, budget);
      if (!choice || choices.some(other => other.id === choice.id || other.label === choice.label)) return null;
      choices.push(choice);
    }
    return choices;
  }

  /** 一組的選項清單：[{ value, label }]（屬性 str…cha、技能名稱、傷害類型 ID、職業 ID、法術 ID、自訂清單的文字）。 */
  function choiceOptions(choice) {
    if (choice.kind === "list") return choice.items.map(item => ({ value: item, label: item }));
    if (choice.kind === "classSpell") {
      return (globalScope.SpellCatalog?.getSpells?.(choice.spellClass, choice.spellLevel) || []).map(spell => ({ value: spell.spellId, label: spell.nameZh }));
    }
    const values = choice.from || choiceUniverse(choice.kind);
    const label = choice.kind === "ability" ? id => ABILITY_LABELS[id] : choice.kind === "damage" ? damageLabel : choice.kind === "class" ? classLabel : item => item;
    return values.map(item => ({ value: item, label: label(item) }));
  }

  // 選的值的顯示文字（不在清單上的照原值；屬性、傷害類型、職業、法術換成名稱）。
  function choiceValueLabel(choice, value) {
    const option = choiceOptions(choice).find(item => item.value === value);
    if (option) return option.label;
    if (choice.kind === "ability") return ABILITY_LABELS[value] || value;
    if (choice.kind === "damage") return damageLabel(value);
    if (choice.kind === "class") return classLabel(value);
    if (choice.kind === "classSpell") return globalScope.SpellCatalog?.getSpell?.(value)?.nameZh || value;
    return value;
  }

  /**
   * 一格選的值（picks：{ 組 ID: [值…] }）整理成有效的值：只留在清單上、不重複的，最多 count 個。
   * 回傳 { 組 ID: [值…] }；沒有選的組是空陣列。
   */
  function cleanPicks(choices, picks) {
    return Object.fromEntries((choices || []).map(choice => {
      const allowed = new Set(choiceOptions(choice).map(option => option.value));
      const list = Array.isArray(picks?.[choice.id]) ? picks[choice.id] : [];
      return [choice.id, [...new Set(list.filter(value => typeof value === "string" && allowed.has(value)))].slice(0, choice.count)];
    }));
  }

  // 說明裡的 {組名}：選的值用頓號連接；還沒選時寫「［組名］」。多格（可重複取得）的值合在一起。
  const CHOICE_NAME_PATTERN = /\{([^{}\n]{1,12})\}/gu;

  /** 說明文字的 {組名} 代入選的值（picksList：每一格的 picks，可以是空陣列）。不是組名的 {…} 照原文（之後再換數值）。 */
  function fillChoiceNames(text, choices, picksList = []) {
    if (!choices?.length) return String(text ?? "");
    return String(text ?? "").replace(CHOICE_NAME_PATTERN, (whole, label) => {
      const choice = choices.find(item => item.label === label);
      if (!choice) return whole;
      const values = [...new Set(picksList.flatMap(picks => picks?.[choice.id] || []))];
      return values.length ? values.map(value => choiceValueLabel(choice, value)).join("、") : `［${choice.label}］`;
    });
  }

  /**
   * 給予（grants）：專長、之後的子職能力與種族特質共用的形狀，對齊內容檔職業選項的 grants。
   *   armor: [light, medium, heavy, shield]（護甲訓練，實際生效）
   *   weapons: { categories: [martial] }（武器熟練，實際生效）
   *   saves: [con…]（豁免熟練，實際生效）
   *   advantage: ["隱匿", "先攻", "敏捷豁免"…]（無條件的檢定優勢，同內容檔的 advantage：技能名稱、先攻、各屬性豁免）
   *   resistances: [fire…]（傷害抗性，實際生效，傷害類型 ID）
   *   fromChoices: { saves, advantage, skills, expertise, resistances: [組 ID…] }（等於那一組選的值：屬性→豁免、優勢；
   *     技能→技能熟練、專精、優勢；傷害類型→抗性。技能熟練、專精只提醒、不替玩家勾）
   *   weaponMastery: N（武器精通名額，在專長列旁選）
   *   tools: N（只提醒技能頁要自己加的工具數量）
   *   improvisedWeapons: true（臨時武器熟練，實際生效：臨時武器的命中加熟練加值）
   *   unarmedStrike: { dice, freeHandsDice }（徒手打擊傷害骰，1d4～1d12，至少一個；freeHandsDice 是雙手都空時的骰。
   *     攻擊列和武藝骰、魔法物品比，用最大的；內建專長的 YAML grants 也是這個形狀）
   * 不認得的鍵原樣保存。choices：這個來源的選擇組（fromChoices 只能指到種類對得上的組）。空的 grants 不合格。
   */
  const GRANT_CHOICE_TARGETS = Object.freeze({ saves: ["ability"], advantage: ["ability", "skill"], skills: ["skill"], expertise: ["skill"], resistances: ["damage"] });
  const advantageTargets = () => globalScope.CharacterRollModeTargets
    || ["先攻", ...skillNames(), ...ABILITIES.map(([, label]) => `${label}豁免`)];

  function normalizeIdList(list, universe) {
    if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(item => typeof item !== "string" || !universe.includes(item))) return null;
    return universe.filter(item => list.includes(item));
  }

  function normalizeGrants(value, { choices = [] } = {}, budget = { left: EXTRA_LIMIT }) {
    const extras = takeExtras(value, GRANT_KEYS, budget);
    if (!extras) return null;
    const grants = {};
    if (value.armor !== undefined) {
      const armor = normalizeIdList(value.armor, Object.keys(ARMOR_TRAINING));
      if (!armor) return null;
      grants.armor = armor;
    }
    if (value.weapons !== undefined) {
      const weaponExtras = takeExtras(value.weapons, ["categories"], budget);
      const categories = normalizeIdList(value.weapons?.categories, Object.keys(WEAPON_CATEGORIES));
      if (!weaponExtras || !categories) return null;
      grants.weapons = { categories, ...weaponExtras };
    }
    if (value.saves !== undefined) {
      if (!isAbilityList(value.saves)) return null;
      grants.saves = sortedAbilities(value.saves);
    }
    if (value.advantage !== undefined) {
      const advantage = normalizeIdList(value.advantage, advantageTargets());
      if (!advantage) return null;
      grants.advantage = advantage;
    }
    if (value.resistances !== undefined) {
      const resistances = normalizeIdList(value.resistances, damageTypes());
      if (!resistances) return null;
      grants.resistances = resistances;
    }
    if (value.fromChoices !== undefined) {
      const linkExtras = takeExtras(value.fromChoices, Object.keys(GRANT_CHOICE_TARGETS), budget);
      if (!linkExtras) return null;
      const links = {};
      for (const [target, kinds] of Object.entries(GRANT_CHOICE_TARGETS)) {
        const list = value.fromChoices[target];
        if (list === undefined) continue;
        const allowed = (choices || []).filter(choice => kinds.includes(choice.kind)).map(choice => choice.id);
        if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(id => !allowed.includes(id))) return null;
        links[target] = allowed.filter(id => list.includes(id));
      }
      const fromChoices = { ...links, ...linkExtras };
      if (!Object.keys(fromChoices).length) return null;
      grants.fromChoices = fromChoices;
    }
    for (const key of Object.keys(COUNT_GRANTS)) {
      if (value[key] === undefined) continue;
      if (!Number.isInteger(value[key]) || value[key] < 1 || value[key] > PROFICIENCY_GRANT_MAX) return null;
      grants[key] = value[key];
    }
    if (value.improvisedWeapons !== undefined) {
      if (value.improvisedWeapons !== true) return null;
      grants.improvisedWeapons = true;
    }
    if (value.unarmedStrike !== undefined) {
      const strike = value.unarmedStrike;
      const strikeExtras = takeExtras(strike, ["dice", "freeHandsDice"], budget);
      if (!strikeExtras || (strike.dice === undefined && strike.freeHandsDice === undefined)) return null;
      if ([strike.dice, strike.freeHandsDice].some(dice => dice !== undefined && !UNARMED_STRIKE_DICE.includes(dice))) return null;
      grants.unarmedStrike = { ...(strike.dice ? { dice: strike.dice } : {}), ...(strike.freeHandsDice ? { freeHandsDice: strike.freeHandsDice } : {}), ...strikeExtras };
    }
    const result = { ...grants, ...extras };
    return Object.keys(result).length ? result : null;
  }

  // grants 認得的鍵；其他鍵原樣保存。
  const GRANT_KEYS = Object.freeze(["armor", "weapons", "saves", "advantage", "resistances", "fromChoices", ...Object.keys(COUNT_GRANTS), "improvisedWeapons", "unarmedStrike"]);

  /**
   * 一格實際給的（純函式）：grants 的 fromChoices 換成那一格選的值（picks 先經 cleanPicks）。
   * 回傳的 saves／advantage／resistances 已併入選的值；skills、expertise 是選的技能名稱（只提醒）。不改傳入的資料。
   */
  function resolveGrants(grants, choices = [], picks = {}) {
    const resolved = JSON.parse(JSON.stringify(grants || {}));
    const links = resolved.fromChoices || {};
    delete resolved.fromChoices;
    delete resolved.skills;
    delete resolved.expertise;
    const clean = cleanPicks(choices, picks);
    const linked = target => (links[target] || []).flatMap(id => {
      const choice = (choices || []).find(item => item.id === id);
      return choice ? clean[id].map(value => ({ choice, value })) : [];
    });
    const merge = (list, extra, universe) => {
      const set = new Set([...(list || []), ...extra]);
      return universe.filter(item => set.has(item));
    };
    const saves = linked("saves").map(({ value }) => value);
    if (resolved.saves || saves.length) resolved.saves = sortedAbilities([...(resolved.saves || []), ...saves]);
    const advantage = linked("advantage").map(({ choice, value }) => choice.kind === "ability" ? `${ABILITY_LABELS[value]}豁免` : value);
    if (resolved.advantage || advantage.length) resolved.advantage = merge(resolved.advantage, advantage, advantageTargets());
    const resistances = linked("resistances").map(({ value }) => value);
    if (resolved.resistances || resistances.length) resolved.resistances = merge(resolved.resistances, resistances, damageTypes());
    const skills = linked("skills").map(({ value }) => value);
    const expertise = linked("expertise").map(({ value }) => value);
    if (skills.length) resolved.skills = merge([], skills, skillNames());
    if (expertise.length) resolved.expertise = merge([], expertise, skillNames());
    return resolved;
  }

  // ── 跑團按鈕的骰式（dice）：純函式，不碰 DOM，Node 可以直接測 ──
  // 模板例如「1d8+{感知}」「{熟練}d6」「2d6+{力量}+1d4」；只做字串比對與數字代入，不經 eval。
  const DICE_TEMPLATE_MAX_LENGTH = 40;
  const DICE_TEMPLATE_MAX_TERMS = 6;
  const DICE_TEMPLATE_MAX_NAMES = 4;
  const DICE_TEMPLATE_MAX_COUNT = 20;
  const DICE_TEMPLATE_MAX_NUMBER = 99;
  const DICE_TEMPLATE_SIDES = Object.freeze([3, 4, 6, 8, 10, 12, 20, 100]);
  // DiceRoller.parseExpression 的上限：總骰數 100、常數 999。
  const DICE_TOTAL_LIMIT = 100;
  const DICE_CONSTANT_LIMIT = 999;
  // 可用的名稱；signed：來源說明寫正負號（調整值、命中加值），熟練與等級不寫。
  const DICE_TEMPLATE_NAMES = Object.freeze({
    熟練: { signed: false }, 力量: { signed: true }, 敏捷: { signed: true }, 體質: { signed: true },
    智力: { signed: true }, 感知: { signed: true }, 魅力: { signed: true }, 等級: { signed: false }, 法術攻擊: { signed: true }
  });
  const DICE_ABILITY_NAMES = Object.freeze(["力量", "敏捷", "體質", "智力", "感知", "魅力"]);
  const DICE_MESSAGES = Object.freeze({
    tooLong: `骰式最多 ${DICE_TEMPLATE_MAX_LENGTH} 字。`,
    characters: "骰式只能用數字、d、＋、－ 和下方的名稱。",
    missingCount: "骰子前面要寫骰數，例如 1d6。",
    danglingSign: "＋、－ 後面要接數字或骰子。",
    firstTerm: "骰式要從骰子開始，例如 1d8+{感知}。",
    sides: "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。",
    count: `骰數請填 1～${DICE_TEMPLATE_MAX_COUNT}，或用 {熟練}、{等級} 等名稱，例如 {熟練}d6。`,
    number: `骰式裡的數字請填 0～${DICE_TEMPLATE_MAX_NUMBER}。`,
    size: `骰式最多 ${DICE_TEMPLATE_MAX_TERMS} 項、${DICE_TEMPLATE_MAX_NAMES} 個名稱。`,
    tooMany: `這個骰式在某些等級會擲不了（超過 ${DICE_TOTAL_LIMIT} 顆骰子），請改小骰數。`
  });
  const unknownNameMessage = name => `不認得「{${name}}」。`;
  // 全形數字、ｄ、｛｝、＋與各種減號先換成半形（手機輸入法常打出全形）。
  const toHalfWidth = text => text.replace(/[０-９ｄＤ｛｝]/gu, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/＋/gu, "+").replace(/[−－‐‑–—]/gu, "-");

  /**
   * 檢查骰式模板，回傳 { ok, error, terms }。terms 每項是
   * { sign: 1|-1, kind: "dice", count（數字）或 countName（名稱）, sides } 、{ sign, kind: "number", value } 或 { sign, kind: "name", name }。
   * 編輯視窗與 normalize 共用；全形＋、−、－先換成半形，空白忽略，d 大小寫都可以。
   */
  function parseDiceTemplate(text) {
    const fail = error => ({ ok: false, error, terms: [] });
    if (typeof text !== "string") return fail(DICE_MESSAGES.characters);
    if (text.length > DICE_TEMPLATE_MAX_LENGTH) return fail(DICE_MESSAGES.tooLong);
    const source = toHalfWidth(text).replace(/\s+/gu, "");
    if (!source) return fail(DICE_MESSAGES.firstTerm);
    if (/[+-]$/u.test(source) || /[+-]{2,}/u.test(source)) return fail(DICE_MESSAGES.danglingSign);
    if (/(^|[+-])[dD]/u.test(source)) return fail(DICE_MESSAGES.missingCount);
    for (const match of source.matchAll(/\{([^{}]*)\}/gu)) {
      if (!Object.hasOwn(DICE_TEMPLATE_NAMES, match[1])) return fail(unknownNameMessage(match[1]));
    }
    if (!/^(?:[0-9dD+-]|\{[^{}]+\})+$/u.test(source)) return fail(DICE_MESSAGES.characters);
    const terms = [];
    let names = 0;
    const pattern = /([+-]?)((?:\{[^{}]+\}|[0-9dD])+)/gu;
    let cursor = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index !== cursor) return fail(DICE_MESSAGES.characters);
      cursor = match.index + match[0].length;
      const sign = match[1] === "-" ? -1 : 1;
      if (!match[1] && terms.length) return fail(DICE_MESSAGES.characters);
      if (match[1] && !terms.length) return fail(DICE_MESSAGES.firstTerm);
      const body = match[2];
      const dice = /^(\{[^{}]+\}|\d+)[dD](.*)$/u.exec(body);
      if (dice) {
        if (!/^\d+$/u.test(dice[2]) || !DICE_TEMPLATE_SIDES.includes(Number(dice[2]))) return fail(DICE_MESSAGES.sides);
        const sides = Number(dice[2]);
        if (dice[1].startsWith("{")) {
          names += 1;
          terms.push({ sign, kind: "dice", countName: dice[1].slice(1, -1), sides });
        } else {
          const count = Number(dice[1]);
          if (!Number.isInteger(count) || count < 1 || count > DICE_TEMPLATE_MAX_COUNT) return fail(DICE_MESSAGES.count);
          terms.push({ sign, kind: "dice", count, sides });
        }
      } else if (/^\{[^{}]+\}$/u.test(body)) {
        names += 1;
        terms.push({ sign, kind: "name", name: body.slice(1, -1) });
      } else if (/^\d+$/u.test(body)) {
        const value = Number(body);
        if (value > DICE_TEMPLATE_MAX_NUMBER) return fail(DICE_MESSAGES.number);
        terms.push({ sign, kind: "number", value });
      } else {
        return fail(DICE_MESSAGES.characters);
      }
    }
    if (cursor !== source.length || !terms.length) return fail(DICE_MESSAGES.characters);
    if (terms.length > DICE_TEMPLATE_MAX_TERMS || names > DICE_TEMPLATE_MAX_NAMES) return fail(DICE_MESSAGES.size);
    if (terms[0].kind !== "dice") return fail(DICE_MESSAGES.firstTerm);
    // 每個名稱代入 1 和 20 都要擲得了（骰數上限是 parseExpression 的總骰數 100）。
    for (const trial of [1, 20]) {
      const values = Object.fromEntries(Object.keys(DICE_TEMPLATE_NAMES).map(name => [name, trial]));
      if (!resolveDiceTemplate(terms, values).ok) return fail(DICE_MESSAGES.tooMany);
    }
    return { ok: true, error: "", terms };
  }

  const signedNumber = value => `${value < 0 ? "−" : "+"}${Math.abs(value)}`;

  /**
   * 代入角色數值（values：名稱 → 數字，沒有值為 null），回傳
   * { ok, expression, note, skipped, reason, name }：
   * - expression 是交給 DiceRoller 的一般骰式；note 是代入來源（「感知 +3」「熟練 3」）。
   * - 名稱當骰數、代入後 0 或負數：那組不擲，記在 skipped（[{ name, count, sides }]）；全部骰子都不擲時 ok 為 false、reason "noDice"。
   * - 名稱沒有值（例如沒有施法能力的 {法術攻擊}）：ok false、reason "missing"、name。
   * - 總骰數超過 100 或常數超過 999：ok false、reason "tooMany"。
   */
  function resolveDiceTemplate(terms, values) {
    const notes = new Map();
    const skipped = [];
    const dice = [];
    let constant = 0;
    const read = name => {
      const value = values?.[name];
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
      const number = Math.trunc(Number(value));
      if (!notes.has(name)) notes.set(name, `${name} ${DICE_TEMPLATE_NAMES[name]?.signed ? signedNumber(number) : number}`);
      return number;
    };
    for (const term of terms) {
      if (term.kind === "dice") {
        let count = term.count;
        if (term.countName) {
          count = read(term.countName);
          if (count === null) return { ok: false, reason: "missing", name: term.countName, expression: "", note: "", skipped };
          if (count <= 0) {
            skipped.push({ name: term.countName, count, sides: term.sides });
            continue;
          }
        }
        dice.push({ sign: term.sign, count, sides: term.sides });
      } else if (term.kind === "name") {
        const value = read(term.name);
        if (value === null) return { ok: false, reason: "missing", name: term.name, expression: "", note: "", skipped };
        constant += term.sign * value;
      } else {
        constant += term.sign * term.value;
      }
    }
    const note = [...notes.values()].join("、");
    // parseExpression 要求第一項是骰子：拿第一組正的骰子打頭，其餘照原順序。
    const leadIndex = dice.findIndex(term => term.sign > 0);
    if (leadIndex < 0) return { ok: false, reason: "noDice", expression: "", note, skipped };
    const ordered = [dice[leadIndex], ...dice.filter((_, index) => index !== leadIndex)];
    const totalDice = ordered.reduce((total, term) => total + term.count, 0);
    if (totalDice > DICE_TOTAL_LIMIT || Math.abs(constant) > DICE_CONSTANT_LIMIT) return { ok: false, reason: "tooMany", expression: "", note, skipped };
    const expression = ordered.map((term, index) => `${index ? (term.sign < 0 ? "-" : "+") : ""}${term.count}d${term.sides}`).join("")
      + (constant ? `${constant < 0 ? "-" : "+"}${Math.abs(constant)}` : "");
    return { ok: true, reason: "", expression, note, skipped };
  }

  // 「{力量}d6 的骰數是 −1，這組不擲」。
  const describeSkippedDice = skipped => skipped.map(item => `{${item.name}}d${item.sides} 的骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}，這組不擲`).join("；");

  // ── 說明文字裡的名稱：骰式的名稱，另加只用在說明裡的 {法術DC} 與 {DC力量}…{DC魅力} ──
  // 跑團顯示目前的數值（例如「1d8+{感知}」→「1d8+3」，之後可以點來擲），角色卡（專長說明、動作頁）顯示文字。
  const TEXT_NAMES = Object.freeze({
    熟練: { word: "熟練加值", signed: false },
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [name, { word: `${name}調整值`, signed: true }])),
    等級: { word: "角色等級", signed: false },
    法術攻擊: { word: "法術命中加值", signed: true },
    法術DC: { word: "法術豁免難度", signed: false },
    ...Object.fromEntries(DICE_ABILITY_NAMES.map(name => [`DC${name}`, { word: `8＋熟練加值＋${name}調整值`, signed: false }]))
  });
  // 名稱前面緊接的正負號一起處理（「+{力量}」在力量 −1 時是「-1」）；名稱後面緊接「d數字」時是骰數，只寫數字。
  const TEXT_NAME_PATTERN = /([+＋\-−－]?)([ \t]*)\{([^{}\n]{1,12})\}([dD](?=\d))?/gu;

  /** 角色卡顯示：名稱換成文字（「感知調整值」），不認得的照原文。 */
  function describeUserText(text) {
    return String(text ?? "").replace(TEXT_NAME_PATTERN, (whole, sign, space, name, die) => Object.hasOwn(TEXT_NAMES, name)
      ? `${sign}${space}${TEXT_NAMES[name].word}${die || ""}` : whole);
  }

  /** 跑團顯示：名稱換成目前的數值（values：名稱 → 數字，沒有值為 null，顯示「—」），不認得的照原文。 */
  function substituteUserText(text, values) {
    return String(text ?? "").replace(TEXT_NAME_PATTERN, (whole, sign, space, name, die) => {
      if (!Object.hasOwn(TEXT_NAMES, name)) return whole;
      const raw = values?.[name];
      const value = raw === null || raw === undefined || !Number.isFinite(Number(raw)) ? null : Math.trunc(Number(raw));
      if (value === null) return `${sign}${space}—${die || ""}`;
      if (die) return `${sign}${space}${value}${die}`;
      if (sign) {
        const signed = /[-−－]/u.test(sign) ? -value : value;
        return `${signed < 0 ? "-" : "+"}${Math.abs(signed)}`;
      }
      return `${space}${TEXT_NAMES[name].signed ? signedNumber(value) : value}`;
    });
  }

  // 第一版的給予名額 proficiencies（skills／expertise／tools）併進 grants；兩邊都寫同一項時以 grants 為準。
  function upgradeLegacyGrants(value) {
    if (value.proficiencies === undefined) return value.grants;
    if (!isPlainObject(value.proficiencies) || !Object.keys(value.proficiencies).length
      || Object.keys(value.proficiencies).some(key => !LEGACY_PROFICIENCY_KEYS.includes(key))) return null;
    if (value.grants !== undefined && !isPlainObject(value.grants)) return null;
    return { ...value.proficiencies, ...(value.grants || {}) };
  }

  // 一個自訂專長；已知欄位不合格就回傳 null，由 normalize 整份拒絕。不認得的欄位原樣保存（budget 是整份共用的上限）。
  function normalizeFeat(value, budget = { left: EXTRA_LIMIT }) {
    const extras = takeExtras(value, [...FEAT_KEYS], budget);
    if (!extras) return null;
    if (typeof value.id !== "string" || !FEAT_ID_PATTERN.test(value.id)) return null;
    const name = cleanName(value.name);
    if (!name || !featTypes().includes(value.type)) return null;
    const feat = { id: value.id, name, type: value.type };
    if (value.prerequisite !== undefined) {
      const prerequisite = normalizePrerequisite(value.prerequisite, value.type, budget);
      if (!prerequisite) return null;
      feat.prerequisite = prerequisite;
    }
    if (value.repeatable !== undefined && typeof value.repeatable !== "boolean") return null;
    if (value.repeatable) feat.repeatable = true;
    if (value.choices !== undefined) {
      const choices = normalizeChoices(value.choices, budget);
      if (!choices) return null;
      feat.choices = choices;
    }
    const rawGrants = upgradeLegacyGrants(value);
    if (rawGrants === null) return null;
    if (rawGrants !== undefined) {
      const grants = normalizeGrants(rawGrants, { choices: feat.choices || [] }, budget);
      if (!grants) return null;
      feat.grants = grants;
    }
    if (!Array.isArray(value.effects) || !value.effects.length || value.effects.length > LIMITS.effects) return null;
    feat.effects = [];
    let textLength = 0;
    for (const effect of value.effects) {
      const effectExtras = takeExtras(effect, ["name", "text"], budget);
      if (!effectExtras) return null;
      const effectName = cleanName(effect.name);
      const text = cleanText(effect.text, LIMITS.effectText);
      if (!effectName || !text) return null;
      textLength += text.length;
      feat.effects.push({ name: effectName, text, ...effectExtras });
    }
    if (textLength > LIMITS.featText) return null;
    if (value.resource !== undefined) {
      const resource = normalizeResource(value.resource, budget);
      if (!resource) return null;
      feat.resource = resource;
    }
    if (value.actionSeq !== undefined && (!Number.isInteger(value.actionSeq) || value.actionSeq < 1 || value.actionSeq > ACTION_SEQ_MAX)) return null;
    if (value.actions !== undefined) {
      if (!Array.isArray(value.actions) || value.actions.length > LIMITS.actions) return null;
      const actions = [];
      const numbers = new Set();
      for (const action of value.actions) {
        const actionExtras = takeExtras(action, ["n", "mode", "label", "level", "dice", "useResource"], budget);
        if (!actionExtras) return null;
        if (!Number.isInteger(action.n) || action.n < 1 || action.n > (value.actionSeq ?? 0) || numbers.has(action.n)) return null;
        numbers.add(action.n);
        // 使用時扣 1 次：專長要有次數資源。
        if (action.useResource !== undefined && (action.useResource !== true || !feat.resource)) return null;
        const label = cleanName(action.label);
        if (!label || !Object.hasOwn(ACTION_MODES, action.mode)
          || !Number.isInteger(action.level) || action.level < 1 || action.level > MAX_LEVEL) return null;
        // 骰式（選填）：存模板（「1d8+{感知}」），和編輯視窗用同一個 parseDiceTemplate 檢查；不填時不寫這個鍵。
        if (action.dice !== undefined && (typeof action.dice !== "string" || !action.dice.trim() || !parseDiceTemplate(action.dice.trim()).ok)) return null;
        actions.push({ n: action.n, mode: action.mode, label, level: action.level, ...(action.useResource ? { useResource: true } : {}),
          ...(action.dice !== undefined ? { dice: action.dice.trim() } : {}), ...actionExtras });
      }
      if (actions.length) feat.actions = actions;
    }
    if (value.actionSeq !== undefined) feat.actionSeq = value.actionSeq;
    return { ...feat, ...extras };
  }

  // 內建專長的 ID 就是名稱；自訂專長（source: user）掛進 featRules 時鍵是 user-feat-…，不會和名稱相撞。
  function isBuiltInFeatName(name) {
    const rules = typeof featRules === "undefined" ? null : featRules;
    return Boolean(rules && Object.hasOwn(rules, name) && rules[name]?.source !== "user");
  }

  const featTextLength = feat => feat.effects.reduce((total, effect) => total + effect.text.length, 0);

  /**
   * 驗證整份自訂內容並回傳整理過的複本（{ version, feats, ...不認得的欄位 }）；有任何不合格的地方就回傳 null（匯入時整份拒絕、不覆寫原存檔）。
   * subclasses：自訂子職下一階段才做，這一版只接受空陣列（子職能力的 grants 屆時也用 normalizeGrants）。
   * 不認得的欄位（任何一層）原樣保存、不使用，合計不超過 EXTRA_LIMIT 字，不能有 __proto__ 等危險鍵。
   */
  function normalize(value) {
    if (!isPlainObject(value) || value.version !== VERSION) return null;
    const budget = { left: EXTRA_LIMIT };
    const extras = takeExtras(value, ["version", "feats", "subclasses"], budget);
    if (!extras) return null;
    const feats = value.feats === undefined ? [] : value.feats;
    const subclasses = value.subclasses === undefined ? [] : value.subclasses;
    if (!Array.isArray(feats) || feats.length > LIMITS.feats) return null;
    if (!Array.isArray(subclasses) || subclasses.length) return null;
    const ids = new Set();
    const result = [];
    let totalText = 0;
    for (const item of feats) {
      const feat = normalizeFeat(item, budget);
      // 同名只在編輯視窗擋：存檔與匯入照常接受（ID 是 user-feat-…，不會撞；網站日後新增同名的內建專長時舊存檔仍讀得進來）。
      if (!feat || ids.has(feat.id)) return null;
      ids.add(feat.id);
      totalText += featTextLength(feat);
      result.push(feat);
    }
    if (totalText > LIMITS.totalText) return null;
    return { version: VERSION, feats: result, ...extras };
  }

  const copyState = value => JSON.parse(JSON.stringify(value));
  // 已整理過的物件裡，不在 known 的欄位（不認得、要原樣留著的）；value 不是物件時是空的。
  const extrasOf = (value, known) => isPlainObject(value)
    ? copyState(Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key)))) : {};

  // ── 轉成內建形狀（featRules／featText）──

  // 說明文字：空一行分段；行首「- 」是清單（顯示「·」）；**粗體**。回傳 [{ kind: "line"|"item"|"spacer", text }]。
  function textBlocks(text) {
    const blocks = [];
    text.split(/\n[ \t]*\n+/u).forEach((paragraph, index) => {
      if (index) blocks.push({ kind: "spacer", text: "" });
      paragraph.split("\n").map(line => line.trim()).filter(Boolean).forEach(line => {
        const item = /^-\s+(.*)$/u.exec(line);
        blocks.push(item ? { kind: "item", text: item[1] } : { kind: "line", text: line });
      });
    });
    return blocks;
  }

  // **粗體**：成對的 ** 之間是粗體，沒配對的 ** 照原文顯示。
  function appendInline(parent, text) {
    const parts = text.split("**");
    if (parts.length % 2 === 0) parts.splice(parts.length - 2, 2, `${parts[parts.length - 2]}**${parts[parts.length - 1]}`);
    parts.forEach((part, index) => {
      if (!part) return;
      if (index % 2) {
        const strong = document.createElement("strong");
        strong.textContent = part;
        parent.appendChild(strong);
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    });
  }

  const plainInline = text => {
    const parts = text.split("**");
    return parts.length % 2 ? parts.join("") : text;
  };
  // 效果的純文字；跑團按鈕的說明保留名稱（跑團顯示時才代入數值），其餘（plain）換成文字。
  const effectPlain = (effect, { describe = false } = {}) => textBlocks(describe ? describeUserText(effect.text) : effect.text)
    .map(block => block.kind === "spacer" ? "" : `${block.kind === "item" ? "·" : ""}${plainInline(block.text)}`).join("\n");

  function conditionText(condition) {
    if (condition.kind === "ability") return `${condition.abilities.map(id => ABILITY_LABELS[id]).join("或")} 13+`;
    if (condition.kind === "armor") return `具${ARMOR_TRAINING[condition.armor]}訓練`;
    if (condition.kind === "fightingStyle") return "具職業特性「戰鬥風格」";
    if (condition.kind === "spellcasting") return "具施法或契約魔法能力";
    return "此版本無法辨識的條件";
  }

  function prerequisiteText(feat) {
    if (feat.type === "style") return "需具備職業特性「戰鬥風格」";
    const minLevel = globalScope.getFeatTypeMinLevel?.(feat.type) || 1;
    const prerequisite = feat.prerequisite;
    const condition = prerequisite ? prerequisite.conditions.map(conditionText).join(prerequisite.mode === "any" ? " 或 " : " 且 ") : "";
    return [minLevel > 1 ? `${minLevel} 級以上` : "", condition].filter(Boolean).join("；");
  }

  // 說明裡的「給予」一行（網站實際計算的部分；技能、專精、工具寫「自己勾」）。
  // 接選擇組的部分寫選的值（picksList：每一格選的值；沒有選時寫「［組名］」），和說明的 {組名} 同一套。
  function grantsText(grants, choices = [], picksList = []) {
    if (!grants) return "";
    const parts = [];
    const links = grants.fromChoices || {};
    const linked = (target, format = value => value) => (links[target] || []).flatMap(id => {
      const choice = choices.find(item => item.id === id);
      if (!choice) return [];
      const values = [...new Set(picksList.flatMap(picks => picks?.[id] || []))];
      return values.length ? values.map(value => format(choiceValueLabel(choice, value), choice)) : [`［${choice.label}］`];
    });
    (grants.armor || []).forEach(id => parts.push(`${ARMOR_TRAINING[id]}訓練`));
    (grants.weapons?.categories || []).forEach(id => parts.push(`${WEAPON_CATEGORIES[id]}熟練`));
    if (grants.improvisedWeapons) parts.push("臨時武器熟練");
    const list = (label, items, suffix = "") => { if (items.length) parts.push(`${label}：${items.join("、")}${suffix}`); };
    list("豁免熟練", [...(grants.saves || []).map(id => ABILITY_LABELS[id]), ...linked("saves")]);
    list("檢定優勢", [...(grants.advantage || []), ...linked("advantage", (label, choice) => choice.kind === "ability" ? `${label}豁免` : label)]);
    list("傷害抗性", [...(grants.resistances || []).map(damageLabel), ...linked("resistances")]);
    list("技能熟練", linked("skills"), "（自己勾）");
    list("技能專精", linked("expertise"), "（自己勾）");
    if (grants.weaponMastery) parts.push(`武器精通 ${grants.weaponMastery} 種`);
    if (grants.tools) parts.push(`工具熟練 ${grants.tools} 個（自己加）`);
    const strike = grants.unarmedStrike;
    if (strike?.dice) parts.push(`徒手打擊 ${strike.dice}${strike.freeHandsDice ? `（雙手都空 ${strike.freeHandsDice}）` : ""}`);
    else if (strike?.freeHandsDice) parts.push(`雙手都空時徒手打擊 ${strike.freeHandsDice}`);
    return parts.join("；");
  }

  // 說明裡的「選擇」一行：「屬性選 1（智力、感知、魅力）；技能選 3（任一技能）」。
  function choiceRange(choice) {
    if (choice.kind === "classSpell") {
      return `${classLabel(choice.spellClass)}的${choice.spellLevel ? `${choice.spellLevel} 環法術` : "戲法"}`;
    }
    if (choice.kind !== "list" && !choice.from) return `任一${CHOICE_KINDS[choice.kind] === "傷害類型" ? "傷害類型" : CHOICE_KINDS[choice.kind]}`;
    return choiceOptions(choice).map(option => option.label).join("、") || (choice.from || []).map(value => choiceValueLabel(choice, value)).join("、");
  }
  const choiceText = choices => (choices || []).map(choice => `${choice.label}選 ${choice.count}（${choiceRange(choice)}）`).join("；");

  // 效果文字的 {組名}（picksList 是空陣列時寫「［組名］」）。
  const fillFeatChoices = (feat, text, picksList = []) => fillChoiceNames(text, feat.choices, picksList);

  function featSubtitle(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const sourceLabel = globalScope.getContentSourceLabel?.("user") || "自訂";
    const prerequisite = prerequisiteText(feat);
    return `${type?.full || ""}・${sourceLabel}${prerequisite ? `（${prerequisite}）` : ""}`;
  }

  // 說明 HTML 與內容檔建置的結構相同（標題、副標，每個效果前空一段），由 DOM 序列化產生。
  // picksList：這一格（或這個專長每一格）選的值，說明的 {組名} 與「給予」代入；沒有時寫「［組名］」。
  function renderFeatHtml(feat, picksList = []) {
    const root = document.createElement("div");
    const div = (className, text) => {
      const element = document.createElement("div");
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const body = div("feat-desc-body");
    // 「選擇」「給予」各一行，放在效果前面。
    [["選擇", choiceText(feat.choices)], ["給予", grantsText(feat.grants, feat.choices, picksList)]].filter(([, text]) => text).forEach(([label, text]) => {
      const line = div("feat-desc-grants");
      const head = document.createElement("strong");
      head.textContent = label;
      line.append(head, document.createTextNode(`：${text}`));
      body.appendChild(line);
    });
    feat.effects.forEach(effect => {
      body.appendChild(div("feat-desc-spacer"));
      // 第一行是「**效果名稱**：」接說明的第一行；說明以清單開頭時，名稱自成一行。
      const head = document.createElement("strong");
      head.textContent = effect.name;
      const headLine = div();
      headLine.append(head, document.createTextNode("："));
      body.appendChild(headLine);
      let headFilled = false;
      textBlocks(describeUserText(fillFeatChoices(feat, effect.text, picksList))).forEach(block => {
        if (block.kind === "spacer") {
          body.appendChild(div("feat-desc-spacer"));
          return;
        }
        if (!headFilled && block.kind === "line") {
          appendInline(headLine, block.text);
          headFilled = true;
          return;
        }
        headFilled = true;
        const line = div();
        appendInline(line, `${block.kind === "item" ? "·" : ""}${block.text}`);
        body.appendChild(line);
      });
    });
    root.append(div("feat-desc-title", feat.name), div("feat-desc-subtitle", featSubtitle(feat)), body);
    return root.innerHTML;
  }

  const actionKey = (feat, action) => `${feat.id}-a${action.n}`;

  function toFeatRules(feat) {
    return {
      type: feat.type,
      source: "user",
      ...(feat.repeatable ? { repeatable: true } : {}),
      // 自訂專長的先決條件（feat-ui.js 的 isFeatChoiceEligible 讀；內建專長仍是 abilities／heavyArmor／spellcasting）。
      // 不認得的條件只留 kind，判斷時當成不符合。
      ...(feat.prerequisite ? { prerequisite: { mode: feat.prerequisite.mode, conditions: feat.prerequisite.conditions.map(condition =>
        Object.hasOwn(PREREQUISITE_KINDS, condition.kind)
          ? { kind: condition.kind, ...(condition.abilities ? { abilities: [...condition.abilities] } : {}), ...(condition.armor ? { armor: condition.armor } : {}) }
          : { kind: condition.kind, unknown: true }) } } : {}),
      // 每次取得時選：專長列下方每組一行、選幾項就幾個下拉（feat-ui.js）。
      ...(feat.choices ? { choices: feat.choices.map(choice => ({ id: choice.id, label: choice.label, kind: choice.kind, count: choice.count,
        options: choiceOptions(choice) })) } : {}),
      // 熟練給予：讀取端一律經 UserContent.getActiveGrantEntries()，這裡只給專長列判斷要不要顯示武器精通下拉。
      ...(feat.grants ? { grants: copyState(feat.grants) } : {}),
      // 次數資源：character-rules.js 的 getCharacterResourceSpecs 讀這裡（選了而且可用的專長才出現），休息恢復、資源區與「使用能力」照職業資源。
      ...(feat.resource ? { resource: { key: `${feat.id}-r`, label: feat.resource.label || feat.name, uses: { ...feat.resource.uses },
        recover: { short: feat.resource.recover.short } } } : {}),
      actions: (feat.actions || []).map(action => ({ key: actionKey(feat, action), mode: action.mode, label: action.label, level: action.level,
        ...(action.useResource ? { useResource: true } : {}), ...(action.dice ? { dice: action.dice } : {}) }))
    };
  }

  function toFeatText(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const format = globalScope.formatContentSourceName || ((name, source, tags) => `${name}(${tags.join("・")})`);
    // 角色卡顯示的純文字（describe）先把 {組名} 換成「［組名］」；跑團按鈕的說明保留，顯示時才代入選的值（action-panel.js）。
    const effectsPlain = (options = {}) => feat.effects.map(effect => `${effect.name}：${effectPlain(options.describe
      ? { text: fillFeatChoices(feat, effect.text) } : effect, options)}`).join("\n\n");
    return {
      name: feat.name,
      // 選單文字「［自訂］名稱(類別)」：自訂標記放前面，手機的下拉常把結尾截掉。
      label: `［${globalScope.getContentSourceLabel?.("user") || "自訂"}］${format(feat.name, "", [type?.short].filter(Boolean))}`,
      html: renderFeatHtml(feat),
      plain: [feat.name, featSubtitle(feat), "", ...[["選擇", choiceText(feat.choices)], ["給予", grantsText(feat.grants, feat.choices)]]
        .filter(([, text]) => text).map(([label, text]) => `${label}：${text}`), effectsPlain({ describe: true })].join("\n"),
      // PDF 專長欄只印「名稱（自訂）」（使用者決定）。
      pdf: [`${feat.name}（${globalScope.getContentSourceLabel?.("user") || "自訂"}）`],
      // 跑團按鈕的說明：同名效果的內容；沒有同名效果時是全部效果。保留 {名稱}，跑團顯示時才代入（renderUserActionDescription）。
      actions: Object.fromEntries((feat.actions || []).map(action => {
        const effect = feat.effects.find(item => item.name === action.label);
        return [actionKey(feat, action), effect ? effectPlain(effect) : effectsPlain()];
      }))
    };
  }

  // ── 掛上與拿下 ──

  function featStores() {
    return {
      rules: typeof featRules === "undefined" ? null : featRules,
      text: typeof featText === "undefined" ? null : featText
    };
  }

  function detach() {
    const { rules, text } = featStores();
    appliedFeatIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedFeatIds = [];
  }

  function attach() {
    const { rules, text } = featStores();
    if (!rules || !text) return;
    // 接在內建專長之後：選單依類別篩選，自訂專長排在同類別最後。
    state.feats.forEach(feat => {
      rules[feat.id] = toFeatRules(feat);
      text[feat.id] = toFeatText(feat);
      appliedFeatIds.push(feat.id);
    });
  }

  /**
   * 換上一份自訂內容（載入角色時在設任何欄位之前呼叫；沒有 __userContent 的角色傳 undefined，清掉上一張角色的內容）。
   * 不合格的資料當成沒有自訂內容（正常流程在 validateCharacterState 已先拒絕）。回傳是否為合格資料。
   */
  function apply(value) {
    const next = value === undefined || value === null ? EMPTY_STATE : normalize(value);
    detach();
    state = next || EMPTY_STATE;
    attach();
    invalidateGrants();
    return Boolean(next);
  }

  // 頂層除了 version、feats 以外的欄位（之後的版本新增的，例如自訂種族）。
  const topLevelExtras = () => Object.fromEntries(Object.entries(state).filter(([key]) => !["version", "feats"].includes(key)));

  /** 存檔用：目前的自訂內容；沒有任何自訂內容時回傳 null（不寫進存檔）。不認得的欄位一起存回去。 */
  function getState() {
    return state.feats.length || Object.keys(topLevelExtras()).length ? copyState(state) : null;
  }

  // ── 熟練給予：自訂內容目前生效的 grants（專長；之後的子職能力、種族特質也接在這裡） ──
  // 讀取端（index.html 的護甲訓練、武器熟練、豁免熟練、武器精通，proficiency-check.js 的提醒名額）只讀這一個來源。
  // 同一個同步流程裡重複讀取時用快取；專長選擇、專長列的選項或自訂內容改變時由呼叫端 invalidateGrants()，下一個 microtask 也會清掉。
  let grantCache = null;
  let computingGrants = false;

  function invalidateGrants() {
    grantCache = null;
  }

  // 內建專長（內容檔）的 grants：featRules 的 grants（目前只有 unarmedStrike、improvisedWeapons）。
  function getBuiltinFeatGrants(id) {
    const rules = globalScope.getFeatRules?.(id);
    return rules && rules.source !== "user" && rules.grants ? rules.grants : null;
  }
  const hasBuiltinFeatGrants = () => Object.keys(globalScope.getAllFeatRules?.() || {}).some(getBuiltinFeatGrants);

  /**
   * 目前生效的每一個來源：[{ source: { kind: "feat", id, name, builtin? }, grants（fromChoices 已換成選的值，見 resolveGrants）,
   *   picks（這一格每組選的值，{ 組 ID: [值…] }，已去掉不在清單上的）, masteries, row }]。
   * 專長只算「選了而且可用」的那幾格（feat-ui.js 的 getFeatUsageEntries），每一格各算一次（可重複取得的專長拿兩次就有兩筆）。
   * 自訂專長的 picks／masteries 是那一格專長列下方選的值（feat-ui.js 的 getUserFeatRowChoice）；內建專長（內容檔的 grants）標 builtin。
   */
  function getActiveGrantEntries() {
    if (computingGrants) return [];
    if (grantCache) return grantCache;
    if (!state.feats.some(feat => feat.grants) && !hasBuiltinFeatGrants()) return [];
    computingGrants = true;
    try {
      const byId = new Map(state.feats.map(feat => [feat.id, feat]));
      grantCache = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable).flatMap(entry => {
        const feat = byId.get(entry.value);
        if (!feat) {
          const builtin = getBuiltinFeatGrants(entry.value);
          return builtin ? [{ source: { kind: "feat", id: entry.value, name: entry.value, builtin: true }, grants: copyState(builtin),
            picks: {}, masteries: [], row: entry.row }] : [];
        }
        if (!feat.grants) return [];
        const picked = globalScope.getUserFeatRowChoice?.(entry.row) || { picks: {}, masteries: [] };
        const picks = cleanPicks(feat.choices, picked.picks);
        return [{ source: { kind: "feat", id: feat.id, name: feat.name }, grants: resolveGrants(feat.grants, feat.choices, picks),
          picks, masteries: picked.masteries, row: entry.row }];
      });
      Promise.resolve().then(invalidateGrants);
      return grantCache;
    } finally {
      computingGrants = false;
    }
  }

  // 徒手打擊骰取最大（都是 1dN，比骰面）。
  const largerDie = (current, next) => !next ? current : !current || UNARMED_STRIKE_DICE.indexOf(next) > UNARMED_STRIKE_DICE.indexOf(current) ? next : current;

  /**
   * 合併多個來源的 grants（純函式，grants 是 resolveGrants 之後的）：護甲、武器類別、豁免、優勢、抗性、
   * 技能熟練與專精（選的技能名稱，只提醒）取聯集（固定順序），名額相加；臨時武器熟練任一來源有就有，
   * 徒手打擊骰兩種各取最大（unarmedStrike: { dice, freeHandsDice }，沒有時是 null；攻擊列另依來源逐一比較，見 index.html）。
   */
  function summarizeGrants(entries) {
    const has = (key, id) => entries.some(entry => (key === "weapons" ? entry.grants.weapons?.categories : entry.grants[key])?.includes?.(id));
    const union = (key, universe) => universe.filter(id => has(key, id));
    const total = key => entries.reduce((sum, entry) => sum + (Number.isInteger(entry.grants[key]) ? entry.grants[key] : 0), 0);
    return {
      armor: union("armor", Object.keys(ARMOR_TRAINING)),
      weaponCategories: union("weapons", Object.keys(WEAPON_CATEGORIES)),
      saves: union("saves", ABILITIES.map(([id]) => id)),
      advantage: union("advantage", advantageTargets()),
      resistances: union("resistances", damageTypes()),
      skills: union("skills", skillNames()),
      expertise: union("expertise", skillNames()),
      ...Object.fromEntries(Object.keys(COUNT_GRANTS).map(key => [key, total(key)])),
      improvisedWeapons: entries.some(entry => entry.grants.improvisedWeapons === true),
      unarmedStrike: entries.reduce((best, entry) => {
        const strike = entry.grants.unarmedStrike;
        if (!strike) return best;
        return { dice: largerDie(best?.dice || "", strike.dice || ""), freeHandsDice: largerDie(best?.freeHandsDice || "", strike.freeHandsDice || "") };
      }, null)
    };
  }

  /**
   * 無條件的檢定優勢與來源：{ 目標（技能名稱、「先攻」、「力量豁免」…）: [來源名稱…] }（角色卡的圓框 A、跑團的「優勢」標籤讀）。
   */
  function getActiveAdvantages() {
    const result = {};
    getActiveGrantEntries().forEach(entry => (entry.grants.advantage || []).forEach(target => {
      result[target] ||= [];
      const label = `${entry.source.name}（專長）`;
      if (!result[target].includes(label)) result[target].push(label);
    }));
    return result;
  }

  /** 自訂專長某一格（或這個專長每一格）選的值代入後的專長說明 HTML；不是自訂專長時回傳 null。 */
  function renderFeatDescription(featId, picksList = []) {
    const feat = state.feats.find(item => item.id === featId);
    return feat ? renderFeatHtml(feat, picksList.map(picks => cleanPicks(feat.choices, picks))) : null;
  }

  /**
   * 自訂專長的文字（跑團按鈕的名稱、說明）代入 {組名}：用這個專長每一格選的值（可重複取得時合在一起）。
   * 不是自訂專長或沒有選擇組時照原文。
   */
  function fillFeatChoiceText(featId, text) {
    const feat = state.feats.find(item => item.id === featId);
    if (!feat?.choices) return String(text ?? "");
    const picksList = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.value === featId)
      .map(entry => cleanPicks(feat.choices, globalScope.getUserFeatRowChoice?.(entry.row)?.picks));
    return fillChoiceNames(text, feat.choices, picksList);
  }

  const getActiveGrants = () => summarizeGrants(getActiveGrantEntries());

  /** 角色資料 __userGrantedSaves（自訂內容自動勾上的豁免）：1～6 個不重複的屬性 ID；不合格回傳 null（匯入整份拒絕）。 */
  const normalizeTickedSaves = value => isAbilityList(value) ? sortedAbilities(value) : null;

  // 資料裡用到的自訂專長 ID：任何一個字串值剛好是自訂專長 ID（專長選單、自行管理列、自訂背景的起源專長）。
  function collectUsedIds(data, ids) {
    const used = new Set();
    const pending = [data];
    let nodes = 0;
    while (pending.length && nodes < 50000) {
      const value = pending.pop();
      nodes += 1;
      if (typeof value === "string") {
        if (ids.has(value)) used.add(value);
      } else if (value && typeof value === "object") {
        Object.entries(value).forEach(([key, child]) => { if (key !== "__userContent") pending.push(child); });
      }
    }
    return used;
  }

  /** 分享用：只帶分享資料（data，已去掉不分享的欄位）裡有被選到的自訂專長；都沒用到時回傳 null。 */
  function getShareState(data) {
    const used = collectUsedIds(data, new Set(state.feats.map(feat => feat.id)));
    const feats = state.feats.filter(feat => used.has(feat.id));
    const extras = topLevelExtras();
    return feats.length || Object.keys(extras).length ? copyState({ version: VERSION, feats, ...extras }) : null;
  }

  // ── 跑團：讀角色卡的數值、擲骰、顯示說明 ──

  // 屬性調整值（含魔法物品的有效值）；屬性未填當 0。
  function abilityModifier(id) {
    const raw = globalScope.getEffectiveAbilityValue?.(id) ?? document.getElementById(id)?.value;
    const score = Number.parseInt(String(raw ?? "").trim(), 10);
    return Number.isInteger(score) ? Math.floor((score - 10) / 2) : 0;
  }

  function readSignedField(id) {
    const text = String(document.getElementById(id)?.value || "").trim().replace(/[−－]/gu, "-").replace(/＋/gu, "+");
    return /^[+-]?\d+$/u.test(text) ? Number(text) : null;
  }

  /** 名稱代入用的角色數值：熟練加值、六項屬性調整值、等級、法術命中加值與豁免難度（沒有時為 null）、各屬性的 8＋熟練＋調整值。 */
  function getUserTextValues() {
    const levelValue = Number.parseInt(document.getElementById("level")?.value || "", 10);
    const level = Number.isInteger(levelValue) && levelValue > 0 ? levelValue : 1;
    const proficiency = Number(globalScope.getProficiencyBonus?.() ?? globalScope.calculateProficiencyBonus?.(level) ?? 2);
    const values = { 熟練: Number.isFinite(proficiency) ? proficiency : 2, 等級: level,
      法術攻擊: readSignedField("spell-attack-bonus"), 法術DC: readSignedField("spell-save-dc") };
    ABILITIES.forEach(([id, label]) => {
      values[label] = abilityModifier(id);
      values[`DC${label}`] = 8 + values.熟練 + values[label];
    });
    return values;
  }

  const diceRollerEnabled = () => globalScope.DiceRoller?.isEnabled?.() === true;
  const skippedCountText = item => `骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}（${item.name}）`;

  /**
   * 擲按鈕的骰式：按下時才讀角色卡的值，代入後交給 DiceRoller.rollExpression()。紀錄名稱「按鈕名稱 代入後骰式（代入來源；不擲的那組）」。
   * 擲不了時只用 toast 說明原因、不擲。回傳 DiceRoller 的結果或 null。
   */
  function rollUserDice(template, label) {
    const parsed = parseDiceTemplate(String(template || "").trim());
    if (!parsed.ok) return null;
    const notify = message => globalScope.AppDialog?.notify(message, { tone: "warning" });
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
    if (!resolved.ok) {
      if (resolved.reason === "missing") notify(`角色卡沒有${TEXT_NAMES[resolved.name]?.word || resolved.name}，請手動擲 ${template}。`);
      else if (resolved.reason === "noDice") notify(`${resolved.skipped.map(skippedCountText).join("、")}，這次沒有骰子可擲。`);
      else notify(`骰子太多（超過 ${DICE_TOTAL_LIMIT} 顆），請手動擲。`);
      return null;
    }
    const detail = [resolved.note, describeSkippedDice(resolved.skipped)].filter(Boolean).join("；");
    const shown = `${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}`;
    if (!diceRollerEnabled()) {
      notify(`擲骰功能已關閉，請手動擲 ${shown}。`);
      return null;
    }
    if (!globalScope.DiceRoller.canRollExpression(resolved.expression)) {
      notify(`骰子太多（超過 ${DICE_TOTAL_LIMIT} 顆），請手動擲。`);
      return null;
    }
    return globalScope.DiceRoller.rollExpression(resolved.expression, { label: `${label} ${resolved.expression}${detail ? `（${detail}）` : ""}` });
  }

  /** 「使用能力」確認視窗的骰式說明（「並擲 1d8+3（感知 +3）」）；擲不了時寫出原因，次數仍會扣。 */
  function describeActionDice(option) {
    const parsed = parseDiceTemplate(String(option?.dice || "").trim());
    if (!parsed.ok) return "";
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
    if (resolved.ok) return `並擲 ${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}`;
    if (resolved.reason === "missing") return `角色卡沒有${TEXT_NAMES[resolved.name]?.word || resolved.name}，不會擲骰`;
    if (resolved.reason === "noDice") return `${resolved.skipped.map(skippedCountText).join("、")}，這次沒有骰子可擲`;
    return "骰子太多，不會擲骰";
  }

  /**
   * 跑團說明區的自訂專長按鈕（action-panel.js 標 userContent 的選項）：說明的 {名稱} 代入目前數值，裡面的骰式照自訂動作可點；
   * 有骰式時下面多一個「擲骰：…」按鈕，按下直接擲（自訂專長沒有次數資源，沒有其他副作用）。
   */
  function renderUserActionDescription(target, option) {
    const values = getUserTextValues();
    const text = substituteUserText(option.userText ?? option.description, values);
    if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(target, text, option.label);
    else target.textContent = text;
    // 有次數資源的按鈕由「使用能力」先扣次數再擲（tabletop-actions.js），這裡不另外放擲骰按鈕。
    const parsed = option.dice && !option.resourceKey ? parseDiceTemplate(option.dice) : null;
    if (!parsed?.ok) return;
    const resolved = resolveDiceTemplate(parsed.terms, values);
    const row = element("div", "tabletop-user-dice");
    const button = element("button", "tabletop-dice-expression tabletop-user-dice__roll", `擲骰：${resolved.ok ? resolved.expression : option.dice}`);
    button.type = "button";
    button.disabled = !diceRollerEnabled();
    button.setAttribute("aria-label", button.disabled ? `${button.textContent}；請先開啟擲骰系統`
      : `擲 ${option.label} ${resolved.ok ? resolved.expression : option.dice}${resolved.note ? `（${resolved.note}）` : ""}`);
    button.addEventListener("click", () => rollUserDice(option.dice, option.label));
    row.appendChild(button);
    target.appendChild(row);
  }

  // ── 編輯視窗 ──

  const element = (tag, className = "", text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function createFeatId() {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const taken = new Set(state.feats.map(feat => feat.id));
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let token = "";
      if (globalScope.crypto?.getRandomValues) {
        const bytes = new Uint8Array(8);
        globalScope.crypto.getRandomValues(bytes);
        token = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
      } else {
        token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gu, "").slice(-8).padStart(8, "0");
      }
      const id = `user-feat-${token}`;
      if (!taken.has(id) && !globalScope.getFeatRules?.(id)) return id;
    }
    throw new Error("無法產生自訂專長 ID");
  }

  const featTypeShort = type => globalScope.getFeatTypeLabel?.(type)?.short || type;
  const usedByCustomBackground = featId => globalScope.CustomBackground?.getState()?.專長 === featId;
  const selectionLocations = featId => globalScope.getFeatSelectionLocations?.(featId) || [];
  const totalTextExcept = featId => state.feats.filter(feat => feat.id !== featId).reduce((total, feat) => total + featTextLength(feat), 0);

  // 自訂專長改動之後：重列專長選單、自訂背景說明，立刻存檔；存不了就換回原本的內容。
  function refreshSheet() {
    globalScope.refreshFeatMenusForContentChange?.();
    if (document.getElementById("background")?.value === "custom") globalScope.updateBackgroundFeature?.();
    // 依自訂內容的提醒（選項不在清單、精通、技能名額）立刻重算，不必重新整理。
    globalScope.updateClassFeatureChoiceReminder?.();
  }

  function commit(nextState) {
    const previous = copyState(state);
    if (!normalize(nextState)) return false;
    apply(nextState);
    refreshSheet();
    if (globalScope.saveAllFields?.() === false) {
      apply(previous);
      refreshSheet();
      return false;
    }
    return true;
  }

  // 字數提示：「已輸入／上限」（超過上限時變紅，骰式欄位不截斷、照打）。
  // 輸入框 → 字數提示（必填欄位空白時變警示色，並由 aria-describedby 指過來）。
  const counters = new WeakMap();

  function counter(input, limit) {
    const output = element("span", "user-content-counter");
    output.setAttribute("aria-hidden", "true");
    if (input.id) output.id = `${input.id}-counter`;
    counters.set(input, output);
    const update = () => {
      const max = limit();
      output.textContent = `${input.value.length}／${max}`;
      output.classList.toggle("user-content-counter--full", input.value.length >= max);
    };
    input.addEventListener("input", update);
    update();
    return { output, update };
  }

  // 欄位下方的一行訊息（錯誤或「已截到 12 字」），以 aria-describedby 連到輸入框。
  const fieldMessages = new WeakMap();

  function attachFieldMessage(input) {
    const message = element("p", "user-content-field-message");
    message.id = `${input.id}-message`;
    message.hidden = true;
    input.setAttribute("aria-describedby", message.id);
    fieldMessages.set(input, message);
    return message;
  }

  function setFieldMessage(input, text, kind = "error") {
    const message = fieldMessages.get(input);
    if (!message) return;
    message.textContent = text;
    message.dataset.kind = kind;
    message.hidden = !text;
  }

  // 貼上的字超過上限被截掉時，欄位下方說一聲（maxlength 會悄悄截斷）。
  function watchTruncation(input) {
    let truncated = false;
    input.addEventListener("paste", event => {
      const pasted = event.clipboardData?.getData("text") ?? "";
      const selected = (input.selectionEnd ?? 0) - (input.selectionStart ?? 0);
      truncated = input.maxLength >= 0 && input.value.length - selected + pasted.length > input.maxLength;
    });
    input.addEventListener("input", () => {
      const message = fieldMessages.get(input);
      if (truncated) setFieldMessage(input, `已截到 ${input.maxLength} 字`, "note");
      else if (message?.dataset.kind === "note") setFieldMessage(input, "");
      truncated = false;
    });
  }

  function textInput(id, value, limit, { multiline = false, truncate = true } = {}) {
    const input = document.createElement(multiline ? "textarea" : "input");
    input.id = id;
    input.dataset.stateTransient = "true";
    if (multiline) input.rows = 3;
    else {
      input.type = "text";
      input.autocomplete = "off";
    }
    if (truncate) input.maxLength = limit;
    input.value = value || "";
    attachFieldMessage(input);
    if (truncate) watchTruncation(input);
    return input;
  }

  function numberInput(id, value, min, max) {
    const input = document.createElement("input");
    input.type = "number";
    input.id = id;
    input.dataset.stateTransient = "true";
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.inputMode = "numeric";
    input.value = String(value);
    attachFieldMessage(input);
    return input;
  }

  function labeled(labelText, input, counterOutput = null) {
    const wrap = element("div", "user-content-field");
    const head = element("div", "user-content-field__head");
    const label = element("label", "", labelText);
    label.htmlFor = input.id;
    head.appendChild(label);
    if (counterOutput) head.appendChild(counterOutput);
    wrap.append(head, input);
    const message = fieldMessages.get(input);
    if (message) wrap.appendChild(message);
    return wrap;
  }

  function selectInput(id, options, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    options.forEach(([optionValue, text]) => select.appendChild(new Option(text, optionValue)));
    select.value = value;
    return select;
  }

  // 單選鈕或勾選框＋文字；extra 是同一行的附屬控制項（下拉、數字框）與後面的文字。
  function choice(type, { name = "", id, value = "", checked = false, text, extra = [] }) {
    const row = element("div", "user-content-choice-row");
    const label = element("label", "user-content-choice");
    const input = document.createElement("input");
    input.type = type;
    if (name) input.name = name;
    input.id = id;
    input.value = value;
    input.dataset.stateTransient = "true";
    input.checked = checked;
    label.append(input, document.createTextNode(text));
    row.append(label, ...extra.map(item => typeof item === "string" ? element("span", "user-content-choice-text", item) : item));
    // 同一行的數字框有自己的錯誤訊息時，接在這一行下面。
    extra.forEach(item => { if (typeof item !== "string" && fieldMessages.has(item)) row.appendChild(fieldMessages.get(item)); });
    return { row, input };
  }

  async function confirmDelete(feat, trigger) {
    if (usedByCustomBackground(feat.id)) {
      await globalScope.AppDialog.showMessage({
        title: "無法刪除自訂專長", trigger, confirmLabel: "知道了",
        message: `自訂背景的起源專長選了「${feat.name}」。請先在自訂背景改選其他起源專長，再刪除這個專長。`
      });
      return false;
    }
    const locations = selectionLocations(feat.id);
    const message = locations.length
      ? `「${feat.name}」目前用在：${locations.join("、")}。刪除後這些位置會改回未選擇。刪除後無法復原。`
      : `刪除「${feat.name}」？刪除後無法復原。`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: "刪除自訂專長", message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除專長", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 編輯（featId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openFeatEditor(featId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true) return false;
    const existing = featId ? state.feats.find(feat => feat.id === featId) || null : null;
    if (featId && !existing) return false;
    if (!existing && state.feats.length >= LIMITS.feats) return false;
    const inUse = existing ? selectionLocations(existing.id).length > 0 || usedByCustomBackground(existing.id) : false;
    const draft = existing ? copyState(existing) : { name: "", type: "general", effects: [{ name: "", text: "" }], actions: [] };
    const otherText = totalTextExcept(existing?.id);
    // 跑團按鈕的序號只增不減（刪掉的號碼不重用）。
    let actionSeq = Math.max(draft.actionSeq || 0, ...(draft.actions || []).map(action => action.n));
    let fieldSequence = 0;
    let effectRows = [];
    let actionRows = [];
    let result = false;
    let dialogControls = null;
    const fields = {};

    // 效果說明的上限：每項 1000 字，且不超過整個專長（與整張角色）合計剩下的字數。
    const featBudget = () => Math.min(LIMITS.featText, LIMITS.totalText - otherText);
    const featTextUsed = () => effectRows.reduce((total, row) => total + row.text.value.length, 0);
    const budgetMessage = () => featBudget() < LIMITS.featText ? `這張角色的自訂說明合計已達 ${LIMITS.totalText} 字`
      : `說明合計已達 ${LIMITS.featText} 字`;

    function syncLimits() {
      const used = featTextUsed();
      const remaining = featBudget() - used;
      effectRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(LIMITS.effectText, remaining + row.text.value.length));
        row.textCounter.update();
        row.remove.disabled = effectRows.length <= 1;
        row.legend.textContent = `效果 ${index + 1}`;
      });
      totals.textContent = `合計 ${used}／${featBudget()}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addEffect.disabled = effectRows.length >= LIMITS.effects || remaining <= 0;
      effectLimitNote.textContent = remaining <= 0 ? budgetMessage() : `最多 ${LIMITS.effects} 項效果`;
      effectLimitNote.hidden = !addEffect.disabled;
      actionRows.forEach((row, index) => { row.legend.textContent = `跑團按鈕 ${index + 1}`; });
      addAction.disabled = actionRows.length >= LIMITS.actions;
      actionLimitNote.hidden = !addAction.disabled;
    }

    function addEffectRow(effect = { name: "", text: "" }, focus = false) {
      const index = ++fieldSequence;
      const fieldset = element("fieldset", "user-content-item");
      const legend = element("legend", "user-content-item__legend");
      const name = textInput(`user-feat-effect-name-${index}`, effect.name, LIMITS.name);
      const nameCounter = counter(name, () => LIMITS.name);
      const text = textInput(`user-feat-effect-text-${index}`, effect.text, LIMITS.effectText, { multiline: true });
      const row = { fieldset, legend, name, text, remove: null, textCounter: null, extras: extrasOf(effect, ["name", "text"]) };
      row.textCounter = counter(text, () => text.maxLength);
      text.addEventListener("input", syncLimits);
      const remove = element("button", "user-content-item__remove", "刪除這項效果");
      remove.type = "button";
      remove.addEventListener("click", () => {
        effectRows = effectRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        (effectRows[0]?.name || addEffect).focus();
      });
      row.remove = remove;
      fieldset.append(legend, labeled("名稱", name, nameCounter.output), labeled("說明", text, row.textCounter.output), remove);
      effectList.appendChild(fieldset);
      effectRows.push(row);
      syncLimits();
      if (focus) name.focus();
    }

    function addActionRow(action = null, focus = false) {
      const index = ++fieldSequence;
      const minLevel = globalScope.getFeatTypeMinLevel?.(fields.type.value) || 1;
      const value = action || { n: ++actionSeq, mode: "action", label: effectRows[0]?.name.value.trim() || "", level: minLevel };
      const fieldset = element("fieldset", "user-content-item user-content-item--action");
      const legend = element("legend", "user-content-item__legend");
      const mode = selectInput(`user-feat-action-mode-${index}`, Object.entries(ACTION_MODES), value.mode);
      const label = textInput(`user-feat-action-label-${index}`, value.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = numberInput(`user-feat-action-level-${index}`, value.level, 1, MAX_LEVEL);
      // 骰式不用 maxlength 截斷（會改到結尾的數字）：照打，超過 40 字由檢查擋下。
      const dice = textInput(`user-feat-action-dice-${index}`, value.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      dice.spellcheck = false;
      dice.placeholder = "例如 1d8+{感知}";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const diceNames = element("div", "user-content-dice-names");
      // 名稱按鈕：插在游標位置，手機上不必打大括號。
      Object.keys(DICE_TEMPLATE_NAMES).forEach(name => {
        const insert = element("button", "user-content-dice-name", `{${name}}`);
        insert.type = "button";
        insert.setAttribute("aria-label", `在骰式插入 {${name}}`);
        insert.addEventListener("click", () => {
          const start = dice.selectionStart ?? dice.value.length;
          dice.setRangeText(`{${name}}`, start, dice.selectionEnd ?? start, "end");
          dice.dispatchEvent(new Event("input", { bubbles: true }));
          dice.focus();
        });
        diceNames.appendChild(insert);
      });
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.id = `user-feat-action-dice-preview-${index}`;
      dicePreview.setAttribute("aria-live", "polite");
      dice.setAttribute("aria-describedby", `${dicePreview.id} ${dice.getAttribute("aria-describedby")}`);
      const diceReminder = element("p", "user-content-note", "屬性調整值可能是 0 或負數，那時這組骰子不會擲。");
      // 即時預覽：用角色卡目前的數值代入；有錯時改成錯誤訊息。名稱當骰數而且是屬性時，多一行提醒（不擋儲存）。
      const updateDicePreview = () => {
        const template = dice.value.trim();
        const parsed = template ? parseDiceTemplate(template) : null;
        dicePreview.classList.toggle("user-content-dice-preview--error", Boolean(parsed && !parsed.ok));
        diceReminder.hidden = !parsed?.ok || !parsed.terms.some(term => DICE_ABILITY_NAMES.includes(term.countName));
        if (!parsed) {
          dicePreview.textContent = "不擲骰。";
          return;
        }
        if (!parsed.ok) {
          dicePreview.textContent = parsed.error;
          return;
        }
        const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues());
        const skipped = describeSkippedDice(resolved.skipped);
        dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${TEXT_NAMES[resolved.name].word}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      };
      dice.addEventListener("input", updateDicePreview);
      updateDicePreview();
      const use = choice("checkbox", { id: `user-feat-action-use-${index}`, checked: value.useResource === true, text: "使用時扣 1 次次數資源" });
      const row = { n: value.n, fieldset, legend, mode, label, level, dice, useResource: use.input,
        extras: extrasOf(action, ["n", "mode", "label", "level", "dice", "useResource"]) };
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      remove.addEventListener("click", () => {
        actionRows = actionRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        addAction.focus();
      });
      const grid = element("div", "user-content-action-grid");
      grid.append(labeled("分頁", mode), labeled("按鈕名稱", label, labelCounter.output), labeled("幾級起出現", level));
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      diceField.append(diceNames, dicePreview, diceReminder);
      fieldset.append(legend, grid, use.row, diceField, remove);
      actionList.appendChild(fieldset);
      actionRows.push(row);
      syncResourceControls();
      syncLimits();
      if (focus) mode.focus();
    }

    const content = element("div", "user-content-form");
    content.appendChild(element("p", "user-content-intro", "自訂專長只存在這張角色裡；網站不會自動計算效果或改屬性。"));

    // 名稱（寬）與類別（窄）同一列，比例同數值頁的「職業｜等級」；「可以重複取得」在下一行。
    fields.name = textInput("user-feat-name", draft.name, LIMITS.name);
    const nameCounter = counter(fields.name, () => LIMITS.name);
    fields.type = selectInput("user-feat-type", featTypes().map(type => [type, featTypeShort(type)]), draft.type);
    // 換類別會讓已選的位置對不上（選單只列同類別），使用中的專長先鎖住。
    fields.type.disabled = inUse;
    const nameRow = element("div", "user-content-name-row");
    nameRow.append(labeled("專長名稱", fields.name, nameCounter.output), labeled("類別", fields.type));
    content.appendChild(nameRow);
    if (inUse) {
      const typeNote = element("p", "user-content-note", "使用中，不能改類別。");
      typeNote.id = "user-feat-type-note";
      fields.type.setAttribute("aria-describedby", typeNote.id);
      content.appendChild(typeNote);
    }
    const repeatable = choice("checkbox", { id: "user-feat-repeatable", checked: draft.repeatable === true, text: "可以重複取得" });
    fields.repeatable = repeatable.input;
    content.appendChild(repeatable.row);

    // 先決條件：條件清單（每列一個條件＋移除鈕），兩個以上條件時上方有「全部符合／任一符合」。附屬的勾選框、下拉放在同一行。
    const prerequisiteBox = element("fieldset", "user-content-box user-content-prerequisite");
    prerequisiteBox.appendChild(element("legend", "", "先決條件（選填）"));
    const modeRow = element("div", "user-content-choice-row user-content-condition-mode");
    const modeSelect = selectInput("user-feat-prerequisite-mode", Object.entries(PREREQUISITE_MODES), draft.prerequisite?.mode || "all");
    const modeLabel = element("label", "user-content-choice-text", "條件要");
    modeLabel.htmlFor = modeSelect.id;
    modeRow.append(modeLabel, modeSelect);
    const conditionList = element("div", "user-content-conditions");
    const addCondition = element("button", "user-content-add", "＋新增條件");
    addCondition.type = "button";
    addCondition.addEventListener("click", () => addConditionRow(null, true));
    const conditionLimitNote = element("span", "user-content-note", `最多 ${PREREQUISITE_MAX} 個條件`);
    // 沒有條件時只有一行「沒有先決條件 ［＋新增條件］」。
    const conditionEmpty = element("span", "user-content-choice-text", "沒有先決條件");
    const conditionTools = element("div", "user-content-tools");
    conditionTools.append(conditionEmpty, addCondition, conditionLimitNote);
    prerequisiteBox.append(modeRow, conditionList, conditionTools);
    const prerequisiteNote = element("p", "user-content-note", "只有通用專長與傳奇恩惠能設定先決條件。");
    content.append(prerequisiteBox, prerequisiteNote);
    let conditionRows = [];

    function syncConditions() {
      modeRow.hidden = conditionRows.length < 2;
      conditionEmpty.hidden = conditionRows.length > 0;
      addCondition.disabled = conditionRows.length >= PREREQUISITE_MAX;
      conditionLimitNote.hidden = !addCondition.disabled;
      conditionRows.forEach((row, index) => {
        row.remove.setAttribute("aria-label", `移除第 ${index + 1} 個條件`);
        if (!row.kind) return;
        row.kind.setAttribute("aria-label", `第 ${index + 1} 個條件`);
        const kind = row.kind.value;
        row.abilityGroup.hidden = kind !== "ability";
        row.armor.hidden = kind !== "armor";
      });
    }

    // condition：既有條件（含此版本不認得的，原樣保留、只能移除）；null 為新條件（預設屬性）。
    function addConditionRow(condition = null, focus = false) {
      const index = ++fieldSequence;
      const rowElement = element("div", "user-content-choice-row user-content-condition");
      const known = !condition || Object.hasOwn(PREREQUISITE_KINDS, condition.kind);
      const remove = element("button", "user-content-item__remove user-content-condition__remove", "移除");
      remove.type = "button";
      const row = { element: rowElement, kind: null, abilities: [], abilityGroup: null, armor: null, remove,
        raw: known ? null : condition, extras: condition && known ? extrasOf(condition, ["kind", "abilities", "armor"]) : {} };
      remove.addEventListener("click", () => {
        conditionRows = conditionRows.filter(item => item !== row);
        rowElement.remove();
        syncConditions();
        (conditionRows[0]?.kind || conditionRows[0]?.remove || addCondition).focus();
      });
      if (known) {
        row.kind = selectInput(`user-feat-condition-${index}`, Object.entries(PREREQUISITE_KINDS), condition?.kind || "ability");
        attachFieldMessage(row.kind);
        row.abilityGroup = element("div", "user-content-abilities user-content-abilities--grid user-content-condition__abilities");
        row.abilities = ABILITIES.map(([id, labelText]) => {
          const check = choice("checkbox", { id: `user-feat-condition-${index}-${id}`, value: id, checked: Boolean(condition?.abilities?.includes(id)), text: labelText });
          row.abilityGroup.appendChild(check.row);
          return check.input;
        });
        row.armor = selectInput(`user-feat-condition-${index}-armor`, Object.entries(ARMOR_TRAINING), condition?.armor || "medium");
        row.armor.setAttribute("aria-label", "需要哪一種護甲訓練");
        row.kind.addEventListener("change", syncConditions);
        // 種類、護甲下拉與移除鈕在第一行，屬性勾選框換到下一行（桌機也放不下一行）。
        rowElement.append(row.kind, row.armor, remove, row.abilityGroup, fieldMessages.get(row.kind));
      } else {
        // 之後的版本新增的條件：看不懂內容，原樣保留（判斷時當成不符合）。
        rowElement.append(element("span", "user-content-choice-text", "此版本無法辨識的條件（保留原樣）"), remove);
      }
      conditionList.appendChild(rowElement);
      conditionRows.push(row);
      syncConditions();
      if (focus) row.kind?.focus();
    }

    function syncPrerequisite() {
      const allowed = ["general", "epic"].includes(fields.type.value);
      prerequisiteBox.hidden = !allowed;
      prerequisiteNote.hidden = allowed;
    }

    // ── 每次取得時選（最多 3 組）與給予：小型控制項、標籤和控制項同一行（.user-content-compact），子職能力、種族特質沿用同一套 ──
    const compactCheck = (id, value, checked, text) => {
      const label = element("label", "user-content-tick");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = id;
      input.value = value;
      input.checked = checked;
      input.dataset.stateTransient = "true";
      label.append(input, document.createTextNode(text));
      return { label, input };
    };
    // 「標籤｜控制項」一行；控制項放不下時換行。
    const compactLine = (labelText, ...items) => {
      const line = element("div", "user-content-line");
      const head = element("span", "user-content-line__label", labelText);
      const body = element("div", "user-content-line__body");
      body.append(...items);
      line.append(head, body);
      return { line, body, head };
    };
    // 多選的收合清單：摘要寫目前勾了哪些（「技能：隱匿、察覺」），展開是勾選框。
    const multiPicker = (idPrefix, labelText, options, selected) => {
      const details = element("details", "user-content-multi");
      const summary = element("summary", "user-content-multi__summary");
      const panel = element("div", "user-content-multi__panel");
      const inputs = options.map(([value, text]) => {
        const check = compactCheck(`${idPrefix}-${value}`, value, selected.includes(value), text);
        panel.appendChild(check.label);
        return check.input;
      });
      const update = () => {
        const picked = inputs.filter(input => input.checked).map(input => input.labels?.[0]?.textContent || input.value);
        summary.textContent = `${labelText}：${picked.length ? picked.join("、") : "無"}`;
      };
      inputs.forEach(input => input.addEventListener("change", update));
      update();
      details.append(summary, panel);
      return { element: details, inputs, summary };
    };

    const choiceBox = element("fieldset", "user-content-box user-content-compact user-content-choice-box");
    choiceBox.appendChild(element("legend", "", "每次取得時選（選填）"));
    const groupList = element("div", "user-content-groups");
    const addGroup = element("button", "user-content-add", "＋新增一組");
    addGroup.type = "button";
    const groupLimitNote = element("span", "user-content-note", `最多 ${CHOICE_GROUPS_MAX} 組`);
    const groupTools = element("div", "user-content-tools");
    groupTools.append(addGroup, groupLimitNote);
    choiceBox.append(groupList, groupTools,
      element("p", "user-content-note", "角色卡的專長下方每組一行。說明和跑團按鈕寫 {組名} 會換成選的值。"));
    content.appendChild(choiceBox);
    let groupRows = [];
    const groupNumber = row => groupRows.indexOf(row) + 1;
    const groupName = row => stripText(row.label.value).trim() || `組${groupNumber(row)}`;
    function stripText(text) {
      return String(text).replace(TEXT_CONTROL_CHARS_GLOBAL, "");
    }
    // 每種組的選項（編輯時的全集）：[[值, 文字]]。
    const kindOptions = kind => kind === "ability" ? ABILITIES.map(([id, label]) => [id, label])
      : kind === "skill" ? skillNames().map(name => [name, name])
        : kind === "damage" ? damageTypes().map(id => [id, damageLabel(id)])
          : kind === "class" ? classIds().map(id => [id, classLabel(id)]) : [];
    const countLimit = row => {
      const kind = row.kind.value;
      if (kind === "list") return CHOICE_ITEMS_MAX;
      if (kind === "classSpell") return CHOICE_SPELL_COUNT_MAX;
      if (kind === "class") return CHOICE_CLASS_COUNT_MAX;
      return kindOptions(kind).length;
    };

    function createChoiceId() {
      const taken = new Set(groupRows.map(row => row.id));
      const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const bytes = new Uint8Array(4);
        if (globalScope.crypto?.getRandomValues) globalScope.crypto.getRandomValues(bytes);
        else bytes.forEach((unused, index) => { bytes[index] = Math.floor(Math.random() * 256); });
        const id = `g${Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("")}`;
        if (!taken.has(id)) return id;
      }
      throw new Error("無法產生選擇組 ID");
    }

    // group：既有的組（含不認得的欄位，原樣保留）；null 為新的一組（屬性、選 1 項、全部）。
    function addGroupRow(group = null, focus = false) {
      const index = ++fieldSequence;
      const value = group || { id: createChoiceId(), label: "", kind: "ability", count: 1 };
      const element_ = element("div", "user-content-group");
      const title = element("span", "user-content-group__title");
      const label = textInput(`user-feat-group-label-${index}`, value.label, LIMITS.name);
      label.placeholder = "組名";
      label.setAttribute("aria-label", "組名");
      const kind = selectInput(`user-feat-group-kind-${index}`, Object.entries(CHOICE_KINDS), value.kind);
      kind.setAttribute("aria-label", "種類");
      const count = numberInput(`user-feat-group-count-${index}`, value.count, 1, CHOICE_ITEMS_MAX);
      count.setAttribute("aria-label", "選幾項");
      const remove = element("button", "user-content-item__remove user-content-group__remove", "移除");
      remove.type = "button";
      const head = element("div", "user-content-group__head");
      // 「選［1］項」包在一起，換行時不拆開。
      const countWrap = element("span", "user-content-group__count");
      countWrap.append(element("span", "user-content-choice-text", "選"), count, element("span", "user-content-choice-text", "項"));
      head.append(title, label, kind, countWrap, remove);
      // 「從：」各種類各一組控制項，依種類顯示其中一組。
      const fromLine = element("div", "user-content-group__from");
      const fromLabel = element("span", "user-content-line__label", "從");
      const fromBody = element("div", "user-content-line__body");
      fromLine.append(fromLabel, fromBody);
      const fromChecks = {};
      const fromWraps = {};
      ["ability", "skill", "damage", "class"].forEach(kindId => {
        const wrap = element("div", "user-content-ticks");
        const selected = value.kind === kindId && value.from ? value.from : null;
        fromChecks[kindId] = kindOptions(kindId).map(([optionValue, text]) => {
          const check = compactCheck(`user-feat-group-${index}-${kindId}-${optionValue}`, optionValue, selected ? selected.includes(optionValue) : true, text);
          wrap.appendChild(check.label);
          return check.input;
        });
        // 私人職業等不在目前清單上的值：原樣保留（勾著，取消勾選就拿掉）。
        if (kindId === "class" && selected) selected.filter(id => !classIds().includes(id)).forEach(id => {
          const check = compactCheck(`user-feat-group-${index}-class-${id}`, id, true, `${id}（不在清單）`);
          wrap.appendChild(check.label);
          fromChecks.class.push(check.input);
        });
        fromWraps[kindId] = wrap;
        fromBody.appendChild(wrap);
      });
      const items = textInput(`user-feat-group-items-${index}`, (value.items || []).join("、"), CHOICE_ITEMS_MAX * (LIMITS.name + 1));
      items.placeholder = "用頓號分隔，例如 強酸、寒冷、火焰";
      items.setAttribute("aria-label", "自訂清單");
      fromWraps.list = items;
      const spellClass = selectInput(`user-feat-group-spell-class-${index}`, spellClassIds().map(id => [id, classLabel(id)]), value.spellClass || "wizard");
      spellClass.setAttribute("aria-label", "哪個職業的法術表");
      if (value.spellClass && !spellClassIds().includes(value.spellClass)) {
        spellClass.appendChild(new Option(`${value.spellClass}（不在清單）`, value.spellClass));
        spellClass.value = value.spellClass;
      }
      const spellLevel = selectInput(`user-feat-group-spell-level-${index}`,
        Array.from({ length: SPELL_LEVEL_MAX + 1 }, (unused, level) => [String(level), level ? `${level} 環` : "戲法"]), String(value.spellLevel ?? 1));
      spellLevel.setAttribute("aria-label", "環數");
      const spellWrap = element("span", "user-content-ticks");
      spellWrap.append(spellClass, spellLevel);
      fromWraps.classSpell = spellWrap;
      fromBody.append(items, spellWrap);
      const fromMessage = element("p", "user-content-field-message");
      fromMessage.id = `user-feat-group-from-${index}-message`;
      fromMessage.hidden = true;
      element_.append(head, fieldMessages.get(label), fieldMessages.get(count), fromLine, fieldMessages.get(items), fromMessage);
      const row = { id: value.id, element: element_, title, label, kind, count, remove, fromChecks, fromWraps, items, spellClass, spellLevel, fromMessage,
        extras: group ? extrasOf(group, ["id", "label", "kind", "count", "from", "items", "spellClass", "spellLevel"]) : {} };
      // 「從」的勾選框群組的錯誤標在這一組的第一個勾選框（各種類各自的第一個）。
      Object.values(fromChecks).forEach(list => {
        if (!list[0]) return;
        fieldMessages.set(list[0], fromMessage);
        list[0].setAttribute("aria-describedby", fromMessage.id);
      });
      remove.addEventListener("click", () => {
        groupRows = groupRows.filter(item => item !== row);
        element_.remove();
        syncGroups();
        (groupRows[0]?.label || addGroup).focus();
      });
      [label, kind].forEach(control => control.addEventListener(control === label ? "input" : "change", syncGroups));
      groupList.appendChild(element_);
      groupRows.push(row);
      syncGroups();
      if (focus) label.focus();
    }
    addGroup.addEventListener("click", () => addGroupRow(null, true));

    // 給予：每一行「標籤｜勾選或小型下拉」，接選擇組的勾選（「☐屬性（組1）」）放在同一行最後。
    const grantBox = element("fieldset", "user-content-box user-content-compact user-content-grants");
    grantBox.appendChild(element("legend", "", "給予（選填）"));
    const grants0 = draft.grants || {};
    const links0 = grants0.fromChoices || {};
    const armorLine = compactLine("護甲");
    const armorGrantInputs = Object.entries(ARMOR_TRAINING).map(([id, label]) => {
      const check = compactCheck(`user-feat-grant-armor-${id}`, id, Boolean(grants0.armor?.includes(id)), label);
      armorLine.body.appendChild(check.label);
      return check.input;
    });
    const weaponLine = compactLine("武器");
    const weaponGrantInputs = Object.entries(WEAPON_CATEGORIES).map(([id, label]) => {
      const check = compactCheck(`user-feat-grant-weapon-${id}`, id, Boolean(grants0.weapons?.categories?.includes(id)), label.replace("武器", ""));
      weaponLine.body.appendChild(check.label);
      return check.input;
    });
    const improvisedGrant = compactCheck("user-feat-grant-improvised", "improvised", grants0.improvisedWeapons === true, "臨時武器");
    weaponLine.body.appendChild(improvisedGrant.label);
    const advantage0 = grants0.advantage || [];
    const advantageLine = compactLine("檢定優勢");
    const advantageSkills = multiPicker("user-feat-grant-advantage-skill", "技能", skillNames().map(name => [name, name]), advantage0);
    const advantageInitiative = compactCheck("user-feat-grant-advantage-initiative", "先攻", advantage0.includes("先攻"), "先攻");
    const advantageSaves = multiPicker("user-feat-grant-advantage-save", "豁免", ABILITIES.map(([, label]) => [`${label}豁免`, label]), advantage0);
    advantageLine.body.append(advantageSkills.element, advantageInitiative.label, advantageSaves.element);
    const saveLine = compactLine("豁免熟練");
    const saveGrantInputs = ABILITIES.map(([id, label]) => {
      const check = compactCheck(`user-feat-grant-save-${id}`, id, Boolean(grants0.saves?.includes(id)), label);
      saveLine.body.appendChild(check.label);
      return check.input;
    });
    const skillLine = compactLine("技能熟練");
    const expertiseLine = compactLine("技能專精");
    const resistanceLine = compactLine("傷害抗性");
    const resistanceInputs = damageTypes().map(id => {
      const check = compactCheck(`user-feat-grant-resistance-${id}`, id, Boolean(grants0.resistances?.includes(id)), damageLabel(id));
      resistanceLine.body.appendChild(check.label);
      return check.input;
    });
    // 接選擇組的勾選：每個給予目標一個容器，依目前的組（種類對得上的）重建；勾選狀態跟著組（換種類就拿掉）。
    const linkLines = { advantage: advantageLine, saves: saveLine, skills: skillLine, expertise: expertiseLine, resistances: resistanceLine };
    const linkState = new Map(Object.keys(GRANT_CHOICE_TARGETS).map(target => [target, new Map()]));
    const linkWraps = Object.fromEntries(Object.entries(linkLines).map(([target, line]) => {
      const wrap = element("span", "user-content-links");
      line.body.appendChild(wrap);
      return [target, wrap];
    }));
    const linkEmpty = {
      skills: element("span", "user-content-note", "要先有一組技能"),
      expertise: element("span", "user-content-note", "要先有一組技能")
    };
    skillLine.body.appendChild(linkEmpty.skills);
    expertiseLine.body.appendChild(linkEmpty.expertise);
    // 名額：武器精通、工具（小數字框）；徒手打擊傷害骰：兩個小下拉。
    const countLine = compactLine("名額");
    const grantInputs = Object.fromEntries(Object.entries(COUNT_GRANTS).map(([kind, label]) => {
      const input = numberInput(`user-feat-grant-${kind}`, grants0[kind] || 0, 0, PROFICIENCY_GRANT_MAX);
      const item = element("span", "user-content-count");
      const text = element("label", "user-content-choice-text", label.replace("熟練", ""));
      text.htmlFor = input.id;
      item.append(text, input);
      countLine.body.appendChild(item);
      return [kind, input];
    }));
    Object.values(grantInputs).forEach(input => countLine.line.appendChild(fieldMessages.get(input)));
    const unarmedLine = compactLine("徒手骰");
    const unarmedOptions = [["", "無"], ...UNARMED_STRIKE_DICE.map(dice => [dice, dice])];
    const unarmedSelects = [["dice", ""], ["freeHandsDice", "雙手都空"]].map(([key, label]) => {
      const select = selectInput(`user-feat-grant-unarmed-${key === "dice" ? "dice" : "free-hands"}`, unarmedOptions, grants0.unarmedStrike?.[key] || "");
      select.setAttribute("aria-label", key === "dice" ? "徒手打擊傷害骰" : "雙手都空時的徒手打擊傷害骰");
      if (label) unarmedLine.body.appendChild(element("span", "user-content-choice-text", label));
      unarmedLine.body.appendChild(select);
      return select;
    });
    const unarmedNote = element("p", "user-content-note", "");
    const syncUnarmedNote = () => {
      const [dice, freeHands] = unarmedSelects.map(select => UNARMED_STRIKE_DICE.indexOf(select.value));
      unarmedNote.hidden = !(dice >= 0 && freeHands >= 0 && freeHands <= dice);
      unarmedNote.textContent = "雙手都空時的骰沒有比一般的大，網站會用比較大的那顆。";
    };
    unarmedSelects.forEach(select => select.addEventListener("change", syncUnarmedNote));
    syncUnarmedNote();
    grantBox.append(armorLine.line, weaponLine.line, advantageLine.line, saveLine.line, skillLine.line, expertiseLine.line, resistanceLine.line,
      countLine.line, unarmedLine.line, unarmedNote,
      element("p", "user-content-note", "技能熟練、專精與工具只提醒，要自己勾；其他會直接生效。徒手打擊的骰會和武藝、魔法物品比，用最大的。"));
    content.appendChild(grantBox);

    // 組的名稱、種類改了：重寫組號、「從」的控制項與給予裡接組的勾選（只列種類對得上的組）。
    function syncGroups() {
      addGroup.disabled = groupRows.length >= CHOICE_GROUPS_MAX;
      groupLimitNote.hidden = !addGroup.disabled;
      groupRows.forEach(row => {
        const number = groupNumber(row);
        row.title.textContent = `組${number}`;
        row.remove.setAttribute("aria-label", `移除組${number}`);
        const kind = row.kind.value;
        Object.entries(row.fromWraps).forEach(([kindId, wrap]) => { wrap.hidden = kindId !== kind; });
        row.count.max = String(countLimit(row));
      });
      Object.entries(GRANT_CHOICE_TARGETS).forEach(([target, kinds]) => {
        const state = linkState.get(target);
        const wrap = linkWraps[target];
        const rows = groupRows.filter(row => kinds.includes(row.kind.value));
        // 已經不在（移除或換種類）的組，勾選狀態一起拿掉。
        [...state.keys()].filter(row => !rows.includes(row)).forEach(row => state.delete(row));
        wrap.replaceChildren(...rows.map(row => {
          if (!state.has(row)) {
            const check = compactCheck(`user-feat-grant-link-${target}-${row.label.id.replace(/\D+/gu, "")}`, row.id,
              Boolean(links0[target]?.includes(row.id)), "");
            state.set(row, check);
          }
          const check = state.get(row);
          check.label.lastChild.textContent = `${groupName(row)}（組${groupNumber(row)}）`;
          return check.label;
        }));
        if (linkEmpty[target]) linkEmpty[target].hidden = rows.length > 0;
      });
    }

    const effectSection = element("section", "user-content-section");
    const effectHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    effectHead.append(element("h3", "user-content-section__title", "效果"), totals);
    effectSection.append(effectHead, element("p", "user-content-note", "空一行分段；行首「- 」是清單；**粗體**；{感知} 這類名稱在跑團顯示數值。"));
    const effectList = element("div", "user-content-list");
    const addEffect = element("button", "user-content-add", "＋新增效果");
    addEffect.type = "button";
    addEffect.addEventListener("click", () => addEffectRow(undefined, true));
    const effectLimitNote = element("span", "user-content-note");
    const effectTools = element("div", "user-content-tools");
    effectTools.append(addEffect, effectLimitNote);
    effectSection.append(effectList, effectTools);
    content.appendChild(effectSection);

    // 次數資源：勾了才填；固定次數、熟練加值、屬性調整值三選一，附屬控制項同一行。
    const resourceBox = element("fieldset", "user-content-box user-content-resource");
    resourceBox.appendChild(element("legend", "", "次數資源（選填）"));
    const resourceEnabled = choice("checkbox", { id: "user-feat-resource-enabled", checked: Boolean(draft.resource), text: "這個專長有使用次數" });
    const resourceFields = element("div", "user-content-resource-fields");
    const usesKind = draft.resource?.uses.kind || "fixed";
    const usesCount = numberInput("user-feat-resource-count", draft.resource?.uses.count || 1, 1, RESOURCE_MAX_USES);
    usesCount.setAttribute("aria-label", "固定次數");
    const usesAbility = selectInput("user-feat-resource-ability", ABILITIES, draft.resource?.uses.ability || "wis");
    usesAbility.setAttribute("aria-label", "等於哪一項屬性的調整值");
    const usesRadio = (kind, text, extra) => choice("radio", { name: "user-feat-resource-uses", id: `user-feat-resource-uses-${kind}`,
      value: kind, checked: kind === usesKind, text, extra });
    const usesRows = [
      usesRadio("fixed", "固定", [usesCount, "次"]),
      usesRadio("proficiency", "等於熟練加值"),
      usesRadio("ability", "等於", [usesAbility, "調整值（至少 1）"])
    ];
    const shortRecovery = selectInput("user-feat-resource-short", Object.entries(RESOURCE_SHORT_RECOVERY), String(draft.resource?.recover.short ?? 0));
    shortRecovery.setAttribute("aria-label", "短休");
    const recoveryRow = element("div", "user-content-choice-row");
    recoveryRow.append(shortRecovery, element("span", "user-content-choice-text", "長休全部恢復"));
    const resourceLabel = textInput("user-feat-resource-label", draft.resource?.label || "", LIMITS.name);
    const resourceLabelCounter = counter(resourceLabel, () => LIMITS.name);
    resourceFields.append(...usesRows.map(item => item.row), recoveryRow, labeled("資源名稱（選填，預設是專長名稱）", resourceLabel, resourceLabelCounter.output));
    resourceBox.append(resourceEnabled.row, resourceFields);
    content.appendChild(resourceBox);
    function syncResourceControls() {
      const enabled = resourceEnabled.input.checked;
      resourceFields.hidden = !enabled;
      const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
      usesCount.disabled = kind !== "fixed";
      usesAbility.disabled = kind !== "ability";
      actionRows.forEach(row => {
        row.useResource.disabled = !enabled;
        if (!enabled) row.useResource.checked = false;
      });
    }
    resourceEnabled.input.addEventListener("change", syncResourceControls);
    usesRows.forEach(({ input }) => input.addEventListener("change", syncResourceControls));

    const actionSection = element("section", "user-content-section");
    actionSection.append(element("h3", "user-content-section__title", "跑團按鈕（選填）"),
      element("p", "user-content-note", "填了骰式，跑團說明會多一個擲骰按鈕。"));
    const actionList = element("div", "user-content-list");
    const addAction = element("button", "user-content-add", "＋新增跑團按鈕");
    addAction.type = "button";
    addAction.addEventListener("click", () => addActionRow(null, true));
    const actionLimitNote = element("span", "user-content-note", `最多 ${LIMITS.actions} 個按鈕`);
    const actionTools = element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    actionSection.append(actionList, actionTools);
    content.appendChild(actionSection);

    if (existing) {
      const remove = element("button", "user-content-delete", "刪除這個專長");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (await confirmDelete(existing, remove)) dialogControls?.close("delete");
      });
      content.appendChild(remove);
    }

    // 錯誤摘要：儲存按鈕上方一行（視窗開好後移到按鈕列前面）；各欄位的錯誤另外寫在欄位正下方。
    const summary = element("p", "user-content-error-summary");
    summary.id = "user-feat-error";
    summary.setAttribute("role", "alert");
    content.appendChild(summary);

    draft.effects.forEach(effect => addEffectRow(effect));
    (draft.actions || []).forEach(action => addActionRow(action));
    (draft.prerequisite?.conditions || []).forEach(condition => addConditionRow(condition));
    fields.type.addEventListener("change", syncPrerequisite);
    syncPrerequisite();
    syncConditions();
    (draft.choices || []).forEach(group => addGroupRow(group));
    syncResourceControls();
    syncLimits();

    // 有沒有改過：開視窗時記下所有欄位的值，關閉前比對。
    const snapshot = () => JSON.stringify([effectRows.length, actionRows.map(row => row.n),
      Array.from(content.querySelectorAll("input, select, textarea"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：每個欄位各自標示（紅框＋欄位下方一行；空白的必填欄位只看計數就懂，只標紅框與計數），
    // 儲存按鈕上方的摘要寫「有 N 個欄位要修正」，點了跳到第一個。沒有對應欄位的錯誤（存不了）摘要直接寫原因。
    const describedBy = new WeakMap();

    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
      if (describedBy.has(input)) {
        const original = describedBy.get(input);
        if (original) input.setAttribute("aria-describedby", original);
        else input.removeAttribute("aria-describedby");
        describedBy.delete(input);
      }
    }

    function clearErrors() {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summary.replaceChildren();
    }

    // 改了出錯的欄位就拿掉它的標示（摘要等下次儲存再算）。
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      // 勾選框群組（屬性）的錯誤標在群組的第一個控制項（條件種類下拉、第一個屬性）。
      [target?.closest?.(".user-content-condition"), target?.closest?.(".user-content-abilities"), target?.closest?.(".user-content-group__from")]
        .forEach(group => group?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError));
    }));

    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summary.nextElementSibling !== actions) actions.before(summary);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          // 計數變成警示色，報讀軟體經 aria-describedby 讀到「0／12」。
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summary.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位要修正`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summary.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }

    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      // 同一個欄位只記第一個錯誤；silent：空白的必填欄位（計數看得出原因）。
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      // 必填的文字欄位：完全沒填只標紅框與計數；只有空白另寫一行。
      const requireText = (input, value, blankMessage) => {
        if (value) return true;
        if (input.value.length) flag(blankMessage, input);
        else flag(blankMessage, input, true);
        return false;
      };
      const name = stripControls(fields.name.value).trim();
      if (requireText(fields.name, name, "名稱不能只有空白。")) {
        if (name.length > LIMITS.name || CONTROL_CHARS.test(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
        // 同名只在這裡擋（存檔與匯入照常接受）。
        else if (state.feats.some(feat => feat.id !== existing?.id && feat.name === name) || isBuiltInFeatName(name)) flag("已有同名的專長。", fields.name);
      }
      const type = fields.type.value;
      const feat = { id: existing?.id || createFeatId(), name, type };
      if (["general", "epic"].includes(type) && conditionRows.length) {
        const conditions = [];
        const seen = new Map();
        for (const [index, row] of conditionRows.entries()) {
          if (row.raw) {
            conditions.push(copyState(row.raw));
            continue;
          }
          const kind = row.kind.value;
          const condition = { kind, ...row.extras };
          if (kind === "ability") {
            condition.abilities = row.abilities.filter(check => check.checked).map(check => check.value);
            if (!condition.abilities.length) flag("請至少勾一項屬性。", row.kind);
          } else if (kind === "armor") condition.armor = row.armor.value;
          const key = JSON.stringify([kind, condition.abilities || [], condition.armor || ""]);
          if (seen.has(key)) flag(`和第 ${seen.get(key) + 1} 個條件重複，請改掉或移除。`, row.kind);
          else seen.set(key, index);
          conditions.push(condition);
        }
        feat.prerequisite = { ...extrasOf(existing?.prerequisite, ["mode", "conditions"]), mode: conditions.length > 1 ? modeSelect.value : "all", conditions };
      }
      if (fields.repeatable.checked) feat.repeatable = true;
      if (groupRows.length) {
        const labels = new Map();
        feat.choices = groupRows.map((row, index) => {
          const label = stripControls(row.label.value).trim();
          if (requireText(row.label, label, "請填組名。")) {
            if (/[{}]/u.test(label) || Object.hasOwn(TEXT_NAMES, label)) flag("組名不能用大括號，也不能和 {熟練}、{力量} 這類名稱相同。", row.label);
            else if (labels.has(label)) flag(`和組${labels.get(label) + 1}同名。`, row.label);
            else labels.set(label, index);
          }
          const kind = row.kind.value;
          const choice = { ...row.extras, id: row.id, label, kind };
          let size = countLimit(row);
          if (["ability", "skill", "damage", "class"].includes(kind)) {
            const checks = row.fromChecks[kind];
            const picked = checks.filter(check => check.checked).map(check => check.value);
            const universe = kindOptions(kind).map(([value]) => value);
            // 全部勾著就是「全部」（不寫 from，之後新增的職業也算）。
            if (picked.length < checks.length || picked.some(value => !universe.includes(value))) choice.from = picked;
            size = kind === "class" ? Math.min(picked.length, CHOICE_CLASS_COUNT_MAX) : picked.length;
            if (!picked.length) flag("請至少勾一項。", checks[0]);
          } else if (kind === "list") {
            const items = stripControls(row.items.value).split(/[、,，;；\n]+/u).map(item => item.trim()).filter(Boolean);
            const long = items.find(item => item.length > LIMITS.name);
            const duplicate = items.find((item, itemIndex) => items.indexOf(item) !== itemIndex);
            if (items.length < CHOICE_ITEMS_MIN) flag(`至少要 ${CHOICE_ITEMS_MIN} 項，用頓號分隔。`, row.items);
            else if (items.length > CHOICE_ITEMS_MAX) flag(`最多 ${CHOICE_ITEMS_MAX} 項。`, row.items);
            else if (long) flag(`每一項最多 ${LIMITS.name} 字：「${long.slice(0, LIMITS.name)}…」。`, row.items);
            else if (duplicate) flag(`「${duplicate}」重複了。`, row.items);
            choice.items = items;
            size = Math.max(items.length, 1);
          } else {
            choice.spellClass = row.spellClass.value;
            choice.spellLevel = Number(row.spellLevel.value);
          }
          const count = Number(row.count.value);
          if (!Number.isInteger(count) || count < 1 || count > size) flag(size > 1 ? `請填 1～${size}。` : "請填 1。", row.count);
          choice.count = count;
          return choice;
        });
      }
      const grants = extrasOf(existing?.grants, GRANT_KEYS);
      const checkedValues = inputs => inputs.filter(check => check.checked).map(check => check.value);
      const armor = checkedValues(armorGrantInputs);
      if (armor.length) grants.armor = armor;
      const categories = checkedValues(weaponGrantInputs);
      if (categories.length) grants.weapons = { ...extrasOf(existing?.grants?.weapons, ["categories"]), categories };
      const saves = checkedValues(saveGrantInputs);
      if (saves.length) grants.saves = saves;
      const advantage = [...checkedValues(advantageSkills.inputs), ...(advantageInitiative.input.checked ? ["先攻"] : []), ...checkedValues(advantageSaves.inputs)];
      if (advantage.length) grants.advantage = advantage;
      const resistances = checkedValues(resistanceInputs);
      if (resistances.length) grants.resistances = resistances;
      const fromChoices = extrasOf(existing?.grants?.fromChoices, Object.keys(GRANT_CHOICE_TARGETS));
      linkState.forEach((checks, target) => {
        const ids = groupRows.filter(row => checks.get(row)?.input.checked).map(row => row.id);
        if (ids.length) fromChoices[target] = ids;
      });
      if (Object.keys(fromChoices).length) grants.fromChoices = fromChoices;
      for (const [kind, input] of Object.entries(grantInputs)) {
        const count = Number(input.value || 0);
        if (!Number.isInteger(count) || count < 0 || count > PROFICIENCY_GRANT_MAX) flag(`${COUNT_GRANTS[kind]}請填 0～${PROFICIENCY_GRANT_MAX}。`, input);
        else if (count) grants[kind] = count;
      }
      if (improvisedGrant.input.checked) grants.improvisedWeapons = true;
      const [unarmedDice, freeHandsDice] = unarmedSelects.map(select => select.value);
      if (unarmedDice || freeHandsDice) {
        grants.unarmedStrike = { ...extrasOf(existing?.grants?.unarmedStrike, ["dice", "freeHandsDice"]),
          ...(unarmedDice ? { dice: unarmedDice } : {}), ...(freeHandsDice ? { freeHandsDice } : {}) };
      }
      if (Object.keys(grants).length) feat.grants = grants;
      const effectNames = new Set();
      feat.effects = [];
      const budgetFull = featTextUsed() >= featBudget();
      for (const [index, row] of effectRows.entries()) {
        const effectName = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (requireText(row.name, effectName, "名稱不能只有空白。") && effectNames.has(effectName)) flag(`和前面的效果同名（第 ${index + 1} 項）。`, row.name);
        // 合計已經用完時，空白的說明是合計的問題，不是這一項沒寫。
        if (!text && budgetFull) flag(`${budgetMessage()}，請縮短其他效果的說明，或刪掉這一項。`, row.text);
        else requireText(row.text, text, "說明不能只有空白。");
        effectNames.add(effectName);
        feat.effects.push({ name: effectName, text, ...row.extras });
      }
      const used = featTextLength(feat);
      if (used > featBudget() && effectRows[0]) flag(`${budgetMessage()}（目前 ${used} 字），請縮短說明。`, effectRows[0].text);
      if (resourceEnabled.input.checked) {
        const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
        const count = Number(usesCount.value);
        if (kind === "fixed" && (!Number.isInteger(count) || count < 1 || count > RESOURCE_MAX_USES)) flag(`固定次數請填 1～${RESOURCE_MAX_USES}。`, usesCount);
        const resourceName = stripControls(resourceLabel.value).trim();
        if (!resourceName && resourceLabel.value.length) flag("資源名稱不能只有空白；不填就用專長名稱。", resourceLabel);
        feat.resource = {
          uses: kind === "fixed" ? { kind, count } : kind === "ability" ? { kind, ability: usesAbility.value } : { kind: "proficiency" },
          recover: { short: shortRecovery.value === "all" ? "all" : Number(shortRecovery.value) },
          ...(resourceName ? { label: resourceName } : {}),
          ...extrasOf(existing?.resource, ["uses", "recover", "label"])
        };
      }
      const actions = [];
      for (const row of actionRows) {
        const label = stripControls(row.label.value).trim();
        const level = Number(row.level.value);
        requireText(row.label, label, "按鈕名稱不能只有空白。");
        if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) flag(`請填 1～${MAX_LEVEL} 級。`, row.level);
        const diceText = stripControls(row.dice.value).trim();
        if (diceText) {
          const parsed = parseDiceTemplate(diceText);
          if (!parsed.ok) flag(parsed.error, row.dice);
        }
        actions.push({ n: row.n, mode: row.mode.value, label, level, ...(feat.resource && row.useResource.checked ? { useResource: true } : {}),
          ...(diceText ? { dice: diceText } : {}), ...row.extras });
      }
      if (errors.length) return showErrors(errors);
      if (actions.length) feat.actions = actions;
      if (actionSeq > 0) feat.actionSeq = actionSeq;
      // 這一版不認得的欄位（之後的版本新增的）照原樣留著。
      const normalized = normalizeFeat({ ...extrasOf(existing, [...FEAT_KEYS]), ...feat });
      return normalized || fail("專長資料不正確，請檢查各欄位。");
    }

    const outcome = await globalScope.AppDialog.showContent({
      title: existing ? "編輯自訂專長" : "新增自訂專長",
      variant: "user-feat-editor", trigger, allowNested: true,
      renderContent(body, dialog) {
        dialogControls = dialog;
        body.appendChild(content);
      },
      initialFocus: "content", dismissOnBackdrop: false,
      cancelLabel: "取消", confirmLabel: "儲存專長",
      // Esc、✕、取消：有修改時先問。
      async confirmClose() {
        if (snapshot() === initialSnapshot) return true;
        const decision = await globalScope.AppDialog.requestDecision({
          title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
          actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
        });
        return decision === true;
      },
      resolveConfirm() {
        const feat = readDraft();
        if (!feat) return false;
        const feats = existing ? state.feats.map(item => item.id === existing.id ? feat : item) : [...state.feats, feat];
        // 頂層不認得的欄位（topLevelExtras）一起留著。
        if (!commit({ ...copyState(state), feats })) return fail("無法儲存，原設定已保留，請重試。");
        return true;
      }
    });
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      globalScope.clearFeatSelection?.(existing.id);
      if (commit({ ...copyState(state), feats: state.feats.filter(feat => feat.id !== existing.id) })) {
        globalScope.AppDialog.notify(`已刪除自訂專長「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        globalScope.AppDialog.notify("無法儲存，原設定已保留，請重試。", { tone: "warning" });
      }
    }
    return result;
  }

  // 自訂專長清單：名稱、類別、使用中的位置與「編輯」；回傳 { edit: 專長 ID }、"new" 或 false（關閉）。
  function showManager(trigger) {
    return globalScope.AppDialog.showContent({
      title: "自訂專長", variant: "user-feats", trigger, initialFocus: "content",
      message: "選單裡標「［自訂］」，排在同類別最後。",
      // 連點「儲存專長」時，多出來的那一下會落在剛重新打開的清單外圍：清單不因點背景而關閉。
      showActions: false, dismissOnBackdrop: false,
      renderContent(body, dialog) {
        const list = element("ul", "user-content-manager");
        if (!state.feats.length) list.appendChild(element("li", "user-content-manager__empty", "還沒有自訂專長。"));
        state.feats.forEach(feat => {
          const item = element("li", "user-content-manager__item");
          const info = element("div", "user-content-manager__info");
          const locations = selectionLocations(feat.id);
          if (usedByCustomBackground(feat.id)) locations.unshift("自訂背景");
          info.append(
            element("strong", "user-content-manager__name", feat.name),
            element("span", "user-content-manager__type", featTypeShort(feat.type)),
            element("span", "user-content-manager__usage", locations.length ? `使用中：${locations.join("、")}` : "未使用")
          );
          const edit = element("button", "user-content-manager__edit", "編輯");
          edit.type = "button";
          edit.setAttribute("aria-label", `編輯${feat.name}`);
          edit.addEventListener("click", () => dialog.close({ edit: feat.id }));
          item.append(info, edit);
          list.appendChild(item);
        });
        const tools = element("div", "user-content-manager__tools");
        const add = element("button", "user-content-add", "＋新增自訂專長");
        add.type = "button";
        add.disabled = state.feats.length >= LIMITS.feats;
        add.addEventListener("click", () => dialog.close("new"));
        tools.appendChild(add);
        if (add.disabled) tools.appendChild(element("span", "user-content-note", `最多 ${LIMITS.feats} 個自訂專長`));
        const close = element("button", "app-dialog__button app-dialog__button--secondary user-content-manager__close", "關閉");
        close.type = "button";
        close.addEventListener("click", () => dialog.close(false));
        tools.appendChild(close);
        body.append(list, tools);
      }
    });
  }

  /** 數值頁「管理自訂專長」：清單 → 編輯 → 回到清單，直到玩家關閉清單。分享模式沒有這個入口。 */
  async function openFeatManager(trigger = document.getElementById("user-feat-manage")) {
    if (managing || globalScope.SHARE_MODE === true) return;
    managing = true;
    try {
      for (;;) {
        const choice = await showManager(trigger);
        if (choice === "new") await openFeatEditor(null, trigger);
        else if (choice?.edit) await openFeatEditor(choice.edit, trigger);
        else break;
      }
    } finally {
      managing = false;
    }
  }

  globalScope.UserContent = Object.freeze({
    VERSION,
    LIMITS,
    normalize,
    apply,
    getState,
    getShareState,
    getFeats: () => copyState(state.feats),
    // 骰式與名稱代入：純函式（Node 可測）與跑團用的讀值、擲骰、說明顯示；子職與種族沿用。
    parseDiceTemplate,
    resolveDiceTemplate,
    describeUserText,
    substituteUserText,
    getUserTextValues,
    rollUserDice,
    describeActionDice,
    renderUserActionDescription,
    openFeatManager,
    openFeatEditor,
    // 給予與每次取得時選的共用底層（專長；之後的子職能力、種族特質沿用）：
    // normalizeChoices／normalizeGrants／resolveGrants／summarizeGrants／cleanPicks／fillChoiceNames 是純函式。
    CHOICE_KINDS,
    normalizeChoices,
    normalizeGrants,
    resolveGrants,
    summarizeGrants,
    cleanPicks,
    choiceOptions,
    fillChoiceNames,
    getActiveGrantEntries,
    getActiveGrants,
    getActiveAdvantages,
    renderFeatDescription,
    fillFeatChoiceText,
    invalidateGrants,
    normalizeTickedSaves
  });
})(window);
