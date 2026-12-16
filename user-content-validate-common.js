"use strict";

// 共用的文字、相容欄位與選擇值驗證。
const createUserValidateCommon = ({
  globalScope,
  format: { isPlainObject },
  kinds: {
    LIMITS, MAX_LEVEL, RAW_ITEM_LIMITS, RAW_KEY_PATTERN, EXTRA_LIMIT, EXTRA_MAX_DEPTH, EXTRA_MAX_ITEMS, EXTRA_KEY_PATTERN,
    DANGEROUS_KEYS, USER_ITEM_ID_PATTERN, ABILITIES, ABILITY_LABELS, CONTROL_CHARS, SUBCLASS_LIMITS, rawKindLimit
  }
}) => {
  // 武器熟練的分類（grants.weapons.categories，規劃 20.2）：臨時武器取代舊的 improvisedWeapons: true；特殊武器只有這裡勾或指定才熟練。
  const WEAPON_CATEGORIES = Object.freeze({ simple: "簡易武器", martial: "軍用武器", improvised: "臨時武器", special: "特殊武器" });
  // grants.weapons 認得的鍵；withProperty 的分類（簡易、軍用，可以兩個都選）與組數上限；指定武器、護甲最多幾項。
  const WEAPON_GRANT_KEYS = Object.freeze(["categories", "items", "withProperty"]);
  const WITH_PROPERTY_CATEGORIES = Object.freeze({ simple: "簡易", martial: "軍用" });
  const WITH_PROPERTY_MAX = 4;
  const EQUIPMENT_ITEM_MAX = 20;

  // 武器屬性的 id 與名稱（裝備內容檔的 EQUIPMENT_WEAPON_PROPERTIES；沒載入時用同一份固定清單）。
  const WEAPON_PROPERTY_FALLBACK = Object.freeze([["finesse", "靈巧"], ["light", "輕型"], ["heavy", "重型"], ["twoHanded", "雙手"], ["reach", "觸及"],
    ["thrown", "投擲"], ["versatile", "兩用"], ["ammunition", "彈藥"], ["loading", "裝填"]]);
  const weaponProperties = () => (Array.isArray(globalScope.EQUIPMENT_WEAPON_PROPERTIES)
    ? globalScope.EQUIPMENT_WEAPON_PROPERTIES.map(property => [property.id, property.label]) : WEAPON_PROPERTY_FALLBACK);

  const featTypes = () => globalScope.getFeatTypes?.() || ["origin", "general", "style", "epic"];

  // ── 驗證 ──

  // 由拒絕該欄位的檢查直接提供原因。只記錄程式指定的欄位與提示，不帶入玩家的值。
  function invalidField(budget, field, message) {
    budget.issues?.push({ field, message });
    return null;
  }

  const invalidWorkId = (budget, prefix) => invalidField(budget, "id", `請用 ${prefix} 加上 8 碼小寫英文字母或數字，例如 ${prefix}abcd1234。`);

  function cleanName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && name.length <= LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 作品名稱結尾的編號「(2)」「(3)」（從 JSON 檔加入時同名改的）不算進名稱字數上限。
  const NAME_NUMBER_PATTERN = /\((\d{1,3})\)$/u;
  const nameBase = name => name.replace(NAME_NUMBER_PATTERN, "");
  function cleanItemName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    const base = nameBase(name).trim();
    return name && base && base.length <= LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 說明文字可以有換行與 Tab，不能有其他控制字元。
  const TEXT_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
  const TEXT_CONTROL_CHARS_GLOBAL = /[\u0000-\u0008\u000b-\u001f\u007f]/gu;

  function cleanText(value, limit) {
    if (typeof value !== "string") return null;
    const text = value.replace(/\r\n?/gu, "\n").trim();
    return text && text.length <= limit && !TEXT_CONTROL_CHARS.test(text) ? text : null;
  }

  // 護甲訓練的類別（和角色卡的護甲訓練 ARMOR_TRAINING_LABELS 同一組 ID；先決條件「具某護甲訓練」用這一組）。
  const ARMOR_TRAINING = Object.freeze({ light: "輕甲", medium: "中甲", heavy: "重甲", shield: "盾牌" });
  // 給予的護甲訓練多一個「特殊」（規劃 20.2、22.3）：特殊護甲只有明確給予才受過訓練；指定護甲（armorItems）只列特殊護甲（21.1）。
  const ARMOR_GRANTS = Object.freeze({ ...ARMOR_TRAINING, special: "特殊護甲" });
  // ── 不認得的欄位：原樣保存、不使用 ──
  // budget：{ left }，整份 normalize 共用；回傳 INVALID 表示不合格（整份拒絕）。
  const INVALID = Symbol("invalid");

  // limits：不認得的欄位用 EXTRA_*；還沒實作的種類用 RAW_ITEM_LIMITS（較寬，另外量每一筆的長度）。
  const EXTRA_CLONE_LIMITS = Object.freeze({ depth: EXTRA_MAX_DEPTH, items: EXTRA_MAX_ITEMS, text: EXTRA_LIMIT, keys: EXTRA_KEY_PATTERN });
  const RAW_CLONE_LIMITS = Object.freeze({ depth: RAW_ITEM_LIMITS.depth, items: RAW_ITEM_LIMITS.items, text: RAW_ITEM_LIMITS.text, keys: RAW_KEY_PATTERN });

  function cloneExtra(value, budget, depth = 0, limits = EXTRA_CLONE_LIMITS) {
    if (depth > limits.depth) return INVALID;
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : INVALID;
    if (typeof value === "string") return value.length <= limits.text && !TEXT_CONTROL_CHARS.test(value) ? value : INVALID;
    if (Array.isArray(value)) {
      if (value.length > limits.items) return INVALID;
      const list = [];
      for (const item of value) {
        const copy = cloneExtra(item, budget, depth + 1, limits);
        if (copy === INVALID) return INVALID;
        list.push(copy);
      }
      return list;
    }
    if (!isPlainObject(value)) return INVALID;
    const keys = Object.keys(value);
    if (keys.length > limits.items) return INVALID;
    const object = {};
    for (const key of keys) {
      if (DANGEROUS_KEYS.has(key) || !limits.keys.test(key)) return INVALID;
      const copy = cloneExtra(value[key], budget, depth + 1, limits);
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

  function normalizeResolutionField(value, spellLevel) {
    if (value.resolution === undefined) return {};
    const resolution = globalScope.TabletopResolution?.normalize?.(value.resolution, spellLevel);
    return resolution ? { resolution } : null;
  }

  // 強化沿用原按鈕的身分和資源。主職、子職與選項庫另在讀完作品後核對是否為點數池。
  function normalizeActionUpgrades(action, budget, start, validDice, allowCost = false) {
    if (action.upgrades === undefined) return {};
    if (!Array.isArray(action.upgrades) || !action.upgrades.length || action.upgrades.length > MAX_LEVEL - start) return null;
    const upgrades = [];
    for (const row of action.upgrades) {
      const extras = takeExtras(row, ["level", "label", "text", "append", "dice", "cost"], budget);
      if (!extras || !Number.isInteger(row.level) || row.level <= start || row.level > MAX_LEVEL
        || upgrades.some(other => other.level === row.level)) return null;
      const changes = {};
      if (row.label !== undefined) {
        changes.label = cleanName(row.label);
        if (!changes.label) return null;
      }
      if (row.text !== undefined) {
        changes.text = cleanText(row.text, LIMITS.effectText);
        if (!changes.text) return null;
      }
      if (row.append !== undefined) {
        if (!changes.text || row.append !== true) return null;
        changes.append = true;
      }
      if (row.dice !== undefined) {
        if (typeof row.dice !== "string" || !validDice(row.dice.trim())) return null;
        changes.dice = row.dice.trim();
      }
      if (row.cost !== undefined) {
        if (!allowCost || !isInt(row.cost, 1, SUBCLASS_LIMITS.poolCost)) return null;
        changes.cost = row.cost;
      }
      if (!Object.keys(changes).length) return null;
      upgrades.push({ level: row.level, ...changes, ...extras });
    }
    return { upgrades: upgrades.sort((a, b) => a.level - b.level) };
  }

  const sortedAbilities = list => ABILITIES.map(([id]) => id).filter(id => list.includes(id));
  const isAbilityList = (list, min = 1) => Array.isArray(list) && list.length >= min && new Set(list).size === list.length
    && list.every(id => Object.hasOwn(ABILITY_LABELS, id));

  // ── 先決條件：條件清單＋全部符合（all，且）／任一符合（any，或），一層 ──
  // 只有通用專長與傳奇恩惠能寫（同內容檔）。條件：屬性 13+（可多選屬性，條件內是「或」）、護甲訓練（輕甲／中甲／重甲／盾牌）、
  // 具有戰鬥風格（職業能力給的戰鬥風格專長選擇）、具施法能力。
  // 不認得的條件種類（之後的版本新增的）原樣保存，判斷時當成不符合。
  // 已有某專長（feat：專長 ID，內建是中文名、自訂是 user-feat-…；排在這一格前面、而且可用的專長才算，可重複的有一次就算）、
  // 軍用武器熟練（全部軍用武器；只熟練部分軍用武器不算）。判斷在 feat-ui.js 的 meetsUserFeatCondition。
  const PREREQUISITE_KINDS = Object.freeze({ ability: "屬性 13+", armor: "護甲訓練", fightingStyle: "具有戰鬥風格", spellcasting: "具施法能力",
    feat: "已有某專長", martialWeapons: "軍用武器熟練" });
  const FEAT_REFERENCE_MAX = 64;
  const isFeatReference = value => typeof value === "string" && value.length > 0 && value.length <= FEAT_REFERENCE_MAX
    && !/[\u0000-\u001f\u007f]/u.test(value) && !DANGEROUS_KEYS.has(value);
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
    if (kind === "feat") {
      const extras = takeExtras(value, ["kind", "feat"], budget);
      return extras && isFeatReference(value.feat) ? { kind, feat: value.feat, ...extras } : null;
    }
    if (kind === "fightingStyle" || kind === "spellcasting" || kind === "martialWeapons") {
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

  const CLASS_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u;
  const SPELL_LEVEL_MAX = 9;

  // 技能（角色卡的技能名稱）、傷害類型（ID）、職業（ID）：讀 character-rules.js 與職業內容，這裡不另存一份。
  const skillNames = () => Object.keys(globalScope.CharacterSkillAbilities || {});
  const damageTypes = () => globalScope.getDamageTypes?.() || [];
  const classIds = () => Object.keys((typeof classRules === "undefined" ? null : classRules) || {}).filter(id => globalScope.getClassRules?.(id));
  const spellClassIds = () => [...(globalScope.SpellCatalog?.spellClassIds || [])];
  const damageLabel = id => globalScope.getDamageTypeLabel?.(id) || id;
  const classLabel = id => globalScope.getClassRules?.(id)?.name || id;
  const abilityIds = () => ABILITIES.map(([id]) => id);
  // 語言（給予的可選清單）：index.html 的標準＋稀有語言（同遊俠額外語言，不含盜賊黑話、德魯伊語），存語言代號。
  const languageOptions = () => globalScope.getGrantLanguageOptions?.() || [];
  const languageIds = () => languageOptions().map(option => option.value);
  const languageLabel = id => languageOptions().find(option => option.value === id)?.label || id;
  // 自己寫的語言名稱（grants.languageNames，規劃 21.23、21.24）：1～2 個、每個 1～8 字的純文字、不重複；
  // 和清單語言同名只在編輯視窗擋（清單之後可能變長，舊作品照樣讀得進來）。
  const LANGUAGE_NAME_LIMITS = Object.freeze({ count: 2, length: 8 });
  function normalizeLanguageNames(value) {
    if (!Array.isArray(value) || !value.length || value.length > LANGUAGE_NAME_LIMITS.count) return null;
    const names = value.map(item => (typeof item === "string" ? item.trim() : ""));
    if (names.some(name => !name || Array.from(name).length > LANGUAGE_NAME_LIMITS.length || CONTROL_CHARS.test(name))) return null;
    return new Set(names).size === names.length ? names : null;
  }
  // 清單裡的語言（含給予不能選的盜賊黑話、德魯伊語）中文名稱相同時的代號；自己寫的名稱不能和它們同名。
  // 語言清單是 sheet-utils.js 的全域 const（不在 window 上），直接用名稱讀。
  const listLanguageForName = name => (typeof BASE_LANGUAGE_OPTIONS === "undefined" ? [] : [...BASE_LANGUAGE_OPTIONS, ...RARE_LANGUAGE_OPTIONS])
    .find(option => option.label === name) || null;
  // 狀態（condition.js 的 15 種狀態，不含燃燒、墜落等環境危害）：存狀態 key。
  const conditionIds = () => (globalScope.DND_CONDITIONS || []).map(condition => condition.key);
  const conditionLabel = id => (globalScope.DND_CONDITIONS || []).find(condition => condition.key === id)?.zh || id;

  function normalizeIdList(list, universe) {
    if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(item => typeof item !== "string" || !universe.includes(item))) return null;
    return universe.filter(item => list.includes(item));
  }

  // 指定武器、護甲（grants.weapons.items、grants.armorItems）：內建用品名（known；裝備資料還沒載入時只看名稱格式），
  // 自訂物品用作品 ID（user-item-…）。順序照寫的順序，不可重複，最多 EQUIPMENT_ITEM_MAX 項。
  function normalizeEquipmentItems(list, known) {
    if (!Array.isArray(list) || !list.length || list.length > EQUIPMENT_ITEM_MAX || new Set(list).size !== list.length) return null;
    // user-item- 開頭的一律要是作品 ID 的格式，不當成品名。
    const valid = item => typeof item === "string"
      && (item.startsWith("user-item-") ? USER_ITEM_ID_PATTERN.test(item) : known ? known.includes(item) : cleanName(item) === item);
    return list.every(valid) ? [...list] : null;
  }
  // 內建武器名稱（含特殊武器）；裝備資料還沒載入時是 null。
  const weaponDefinitionNames = () => Array.isArray(globalScope.EQUIPMENT_WEAPON_DEFINITIONS)
    ? globalScope.EQUIPMENT_WEAPON_DEFINITIONS.map(weapon => weapon.name) : null;
  // 內建的特殊護甲（目前沒有）。
  const specialArmorNames = () => Array.isArray(globalScope.armors)
    ? globalScope.armors.filter(armor => armor.分類 === "特殊").map(armor => armor.名稱) : null;

  // 有某些屬性的某分類武器：[{ categories: [simple|martial…], properties: [屬性 id…] }]，最多 WITH_PROPERTY_MAX 組。
  function normalizeWithProperty(list, budget) {
    if (!Array.isArray(list) || !list.length || list.length > WITH_PROPERTY_MAX) return null;
    const result = [];
    for (const group of list) {
      const extras = takeExtras(group, ["categories", "properties"], budget);
      const categories = normalizeIdList(group?.categories, Object.keys(WITH_PROPERTY_CATEGORIES));
      const properties = normalizeIdList(group?.properties, weaponProperties().map(([id]) => id));
      if (!extras || !categories || !properties) return null;
      result.push({ categories, properties, ...extras });
    }
    return result;
  }

  // 指定武器、護甲的顯示名稱：自訂物品查使用者物品層（找不到時寫「找不到的自訂物品」），內建的就是品名。
  function equipmentItemLabel(item) {
    if (!USER_ITEM_ID_PATTERN.test(item)) return item;
    const catalog = globalScope.MagicItemCatalog;
    return catalog?.get?.(item) ? catalog.getShownName(catalog.getDisplayName(item, {})) : "找不到的自創物品";
  }

  const isKnownSkill = skill => typeof skill === "string" && (globalScope.CharacterSkillAbilities
    ? Object.hasOwn(globalScope.CharacterSkillAbilities, skill) : Boolean(skill) && skill.length <= 10 && !CONTROL_CHARS.test(skill));
  const isKnownTool = tool => typeof tool === "string" && (globalScope.ToolProficiencyCatalog?.isTool
    ? globalScope.ToolProficiencyCatalog.isTool(tool) : Boolean(tool) && tool.length <= 20 && !CONTROL_CHARS.test(tool));

  function cleanToggleStateLabel(value) {
    if (typeof value !== "string") return "";
    const label = value.trim();
    return Array.from(label).length <= 6 && !CONTROL_CHARS.test(label) ? label : "";
  }

  // 跑團提示顯示在哪幾頁（同職業內容檔的 hint.panels）。
  const HINT_PANELS = Object.freeze({ overview: "總覽", skills: "技能", spells: "法術", weapons: "武器" });
  const USER_PICK_STALE_SUFFIX = Object.freeze({ pick: "（已不在清單）", mastery: "（舊資料）" });

  function cleanShortName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    return name && name.length <= SUBCLASS_LIMITS.shortName && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 單筆沿用 hint，複數用 hints。所有讀取端都按清單順序處理，不合併兩種寫法。
  const HINT_KEYS = ["panels", "text", "group", "while", "unless", "modeCondition"];
  const tabletopHints = value => value.hints ?? (value.hint ? [value.hint] : []);
  const hintFields = rows => rows.length === 1 ? { hint: rows[0] } : rows.length ? { hints: rows } : {};

  function normalizeTabletopHint(value, budget, stateIds, { allowMode = false, prefix = "" } = {}) {
    const problem = (field, message) => {
      budget.onInvalidHint?.(value);
      return invalidField(budget, prefix + field, message);
    };
    const result = {};
    if (value.summary !== undefined) {
      const summary = cleanText(value.summary, SUBCLASS_LIMITS.summary);
      if (!summary) return problem("summary", `請填寫 1 至 ${SUBCLASS_LIMITS.summary} 字的摘要，或省略此欄位。`);
      result.summary = summary;
    }
    if (value.hint === undefined && value.hints === undefined) return result;
    if (value.hint !== undefined && value.hints !== undefined) return problem("hints", "hint 和 hints 只能擇一填寫。");
    const rows = value.hints !== undefined ? value.hints : [value.hint];
    if (!Array.isArray(rows) || !rows.length || rows.length > SUBCLASS_LIMITS.hints) {
      return problem("hints", `請用陣列列出 1 至 ${SUBCLASS_LIMITS.hints} 筆提示。`);
    }
    const hints = [];
    for (const [index, hint] of rows.entries()) {
      const path = value.hints === undefined ? "hint" : `hints[${index}]`;
      const extras = takeExtras(hint, HINT_KEYS, budget);
      if (!extras) return problem(path, "請用物件表示提示，並檢查額外欄位。");
      if (!keyList(hint.panels, HINT_PANELS, Object.keys(HINT_PANELS).length)) {
        return problem(path + ".panels", `請用陣列列出至少一個頁面，不可重複。可用 ${Object.keys(HINT_PANELS).join("、")}。`);
      }
      const entry = { panels: Object.keys(HINT_PANELS).filter(panel => hint.panels.includes(panel)), ...extras };
      if (hint.text !== undefined) {
        entry.text = cleanText(hint.text, SUBCLASS_LIMITS.summary);
        if (!entry.text) return problem(path + ".text", `請填寫 1 至 ${SUBCLASS_LIMITS.summary} 字的提示，或省略此欄位。`);
      }
      if (hint.group !== undefined && !["defense", "ability"].includes(hint.group)) return problem(path + ".group", "請填寫 defense 或 ability。");
      if (hint.group === "defense") entry.group = hint.group;
      if (hint.while !== undefined && hint.unless !== undefined) return problem(path + ".unless", "同一筆提示只能設定 while 或 unless 其中一種。");
      for (const key of ["while", "unless"]) {
        if (hint[key] === undefined) continue;
        if (!stateIds.has(hint[key])) return problem(path + "." + key, "請填入這筆提示可用的跑團狀態 ID。");
        entry[key] = hint[key];
      }
      // 等所有能力與選項完成正規化後，由 validModeLinks 驗證並複製條件。
      if (hint.modeCondition !== undefined) {
        if (!allowMode) return problem(path + ".modeCondition", "這類作品的提示不支援選項條件，請移除 modeCondition。");
        // 單筆陣列會轉成 hint，專長效果會攤平。保留原欄位位置供稍後檢查引用。
        if (budget.issues || budget.onInvalidHint) {
          budget.hintErrors ??= new Map();
          budget.hintErrors.set(entry, (suffix, message) => problem(path + ".modeCondition" + suffix, message));
        }
        entry.modeCondition = hint.modeCondition;
      }
      hints.push(entry);
    }
    return { ...result, ...hintFields(hints) };
  }

  // 還沒實作或不認得的種類：一筆是一個一般物件，原樣複製（危險鍵、控制字元、過深、過大都整份拒絕）。
  function normalizeRawKind(kind, list) {
    if (!Array.isArray(list) || list.length > rawKindLimit(kind)) return null;
    const result = [];
    for (const item of list) {
      if (!isPlainObject(item)) return null;
      const copy = cloneExtra(item, null, 1, RAW_CLONE_LIMITS);
      if (copy === INVALID || JSON.stringify(copy).length > RAW_ITEM_LIMITS.length) return null;
      result.push(copy);
    }
    return result;
  }

  const copyState = value => JSON.parse(JSON.stringify(value));
  // 已整理過的物件裡，不在 known 的欄位（不認得、要原樣留著的）；value 不是物件時是空的。
  const extrasOf = (value, known) => isPlainObject(value)
    ? copyState(Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key)))) : {};

  const isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

  const keyList = (value, table, max) => Array.isArray(value) && value.length >= 1 && value.length <= max && new Set(value).size === value.length
    && value.every(key => typeof key === "string" && Object.hasOwn(table, key)) ? [...value] : null;
  const onlyKeys = (value, keys) => isPlainObject(value) && Object.keys(value).every(key => keys.includes(key));

  const isIntIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

  return Object.freeze({
    WEAPON_CATEGORIES, WEAPON_GRANT_KEYS, WITH_PROPERTY_CATEGORIES, WITH_PROPERTY_MAX, EQUIPMENT_ITEM_MAX,
    weaponProperties, featTypes, invalidField, invalidWorkId, cleanName, nameBase, cleanItemName, TEXT_CONTROL_CHARS, TEXT_CONTROL_CHARS_GLOBAL,
    cleanText, ARMOR_TRAINING, ARMOR_GRANTS, takeExtras, normalizeResolutionField, normalizeActionUpgrades, sortedAbilities, isAbilityList,
    PREREQUISITE_KINDS, isFeatReference, PREREQUISITE_MODES, PREREQUISITE_MAX, normalizePrerequisite,
    CLASS_ID_PATTERN, SPELL_LEVEL_MAX, skillNames, damageTypes, classIds, spellClassIds, damageLabel, classLabel,
    abilityIds, languageOptions, languageIds, languageLabel, LANGUAGE_NAME_LIMITS, normalizeLanguageNames,
    listLanguageForName, conditionIds, conditionLabel, normalizeIdList, normalizeEquipmentItems,
    weaponDefinitionNames, specialArmorNames, normalizeWithProperty, equipmentItemLabel, isKnownSkill, isKnownTool,
    cleanToggleStateLabel, HINT_PANELS, HINT_KEYS, tabletopHints, hintFields, USER_PICK_STALE_SUFFIX, cleanShortName, normalizeTabletopHint,
    normalizeRawKind, copyState, extrasOf, isInt, keyList, onlyKeys, isIntIn
  });
};
