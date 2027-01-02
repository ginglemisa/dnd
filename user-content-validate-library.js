"use strict";

// 正規化各類作品並核對整份候選庫的識別與相依。
const createUserValidateLibrary = ({
  globalScope,
  format: { isPlainObject, VERSION, inspect: inspectVersion },
  kinds: {
    KINDS, LIMITS, READ_COUNT_LIMITS, UNKNOWN_KIND_MAX, MAX_LEVEL, FEAT_ID_PATTERN, FEAT_KEYS, EXTRA_LIMIT, EXTRA_KEY_PATTERN,
    DANGEROUS_KEYS, ACTION_SEQ_MAX, RESOURCE_MAX_USES, ABILITY_LABELS, ACTION_MODES, CONTROL_CHARS, SPELL_LIMITS,
    SPELL_ID_PATTERN, SPELL_CLASS_IDS, SPELL_OPTIONS, SPELL_KEYS, SPELL_LEGACY_KEYS, SPELL_BOOLEAN_KEYS,
    SPELL_SHORT_TEXT_KEYS, SUBCLASS_LIMITS, CLASS_RESOURCE_KEY_PATTERN, CLASS_LIMITS, isUserClassId, RACE_LIMITS,
    RACE_KEYS, RACE_TRAIT_KEYS, RACE_TRAIT_LEVELS, RACE_SIZES, RACE_SPEEDS, RACE_DARKVISION, isUserRaceId,
    BACKGROUND_LIMITS, BACKGROUND_KEYS, BACKGROUND_GRANT_KEYS, BACKGROUND_TOOL_GROUPS, BACKGROUND_SPELL_LISTS, isUserBackgroundId,
    CLASS_OPTION_LIMITS, CLASS_OPTION_ID_PATTERN, CLASS_OPTION_KINDS, CLASS_OPTION_KEYS, INVOCATION_ONLY_KEYS,
    METAMAGIC_ONLY_KEYS, CLASS_OPTION_SPELL_USES, CLASS_OPTION_SPELL_ID_PATTERN, GRANTED_SPELL_MAX,
    OPTION_LIBRARY_LIMITS, OPTION_LIBRARY_ATTACH_KINDS, OPTION_LIBRARY_KEYS, LIBRARY_OPTION_KEYS,
    isOptionLibraryId, isKindList, isUserSubclassId, CREATURE_LIMITS, ITEM_LIMITS
  },
  common: {
    featTypes, invalidField, invalidWorkId, cleanName, nameBase, cleanItemName, TEXT_CONTROL_CHARS, cleanText, takeExtras,
    normalizeResolutionField, normalizeActionUpgrades, isFeatReference, normalizePrerequisite, CLASS_ID_PATTERN, SPELL_LEVEL_MAX,
    damageTypes, classIds, damageLabel, classLabel, normalizeIdList, isKnownSkill, isKnownTool,
    normalizeTabletopHint, tabletopHints, normalizeRawKind, onlyKeys
  },
  grants: {
    formulaRule, normalizeCombinedUses, normalizeResource, normalizeWorkFields, GRANT_TEXT_NAMES, BUILTIN_STATE_IDS,
    copyStateGrants, normalizeGrants, upgradeLegacyGrants, normalizeGrantedSpellPayment, normalizeGrantedSpells,
    hasPlayerPickGrant
  },
  templates,
  classValidation: {
    validModeLinks, copySingleOptions, SUBCLASS_CLASS_RESOURCES, classSubclassResource, normalizeSubclassTable, normalizeSubclassResource,
    normalizeFeatureState, normalizeSubclass, classCanCast, classEquipmentRuleIsFixed, normalizeClass
  },
  creatureValidation: { normalizeCreature },
  itemValidation: { normalizeItem },
  getCharacterClasses,
  getCatalogs
}) => {
  const { parseDiceTemplate, textNameInfo, classOptionNameContext, libraryDiceSyntaxOk } = templates;
  // ── 選擇（選填，最多 3 組）：只存資料，角色卡先不顯示、不能代入（2026-11-25 使用者決定，之後再決定怎麼用） ──
  // 專長、之後的子職能力與種族特質共用這個形狀：
  //   { id: "g" 加 4 碼（穩定）, label: 組名, kind, count, from?: [...]（傷害類型、職業：只開放其中幾項；沒有就是全部）,
  //     items?: [...]（自訂清單）, spellClass?, spellLevel?（職業法術：法術表與環數，0 是戲法） }
  // 屬性、技能不是選擇種類，由「給予」涵蓋。
  const CHOICE_KINDS = Object.freeze({ damage: "傷害類型", class: "職業", classSpell: "職業法術", list: "自訂清單" });
  const CHOICE_GROUPS_MAX = 3;
  const CHOICE_ID_PATTERN = /^g[a-z0-9]{4}$/u;
  const CHOICE_ITEMS_MIN = 2;
  const CHOICE_ITEMS_MAX = 12;
  // 職業法術一組最多選幾個；職業最多 12 個（其他種類的上限是可選的項數）。
  const CHOICE_SPELL_COUNT_MAX = 6;
  const CHOICE_CLASS_COUNT_MAX = 12;

  // 組名不能有大括號，也不能和說明的名稱（{熟練}、{力量}、{豁免}…）相同。
  const isChoiceLabelAllowed = label => !/[{}]/u.test(label) && !textNameInfo(label) && !Object.hasOwn(GRANT_TEXT_NAMES, label);

  function normalizeChoice(value, budget) {
    const extras = takeExtras(value, ["id", "label", "kind", "count", "from", "items", "spellClass", "spellLevel"], budget);
    const label = cleanName(value?.label);
    if (!extras || !label || !isChoiceLabelAllowed(label) || typeof value.id !== "string" || !CHOICE_ID_PATTERN.test(value.id)) return null;
    const kind = value.kind;
    if (typeof kind !== "string" || !Object.hasOwn(CHOICE_KINDS, kind)) return null;
    const choice = { id: value.id, label, kind };
    let size = 0;
    if (kind === "damage" || kind === "class") {
      if (value.items !== undefined || value.spellClass !== undefined || value.spellLevel !== undefined) return null;
      if (value.from !== undefined) {
        // 職業只檢查格式（私人職業不在公開版也照存），依原順序。
        const from = kind === "class"
          ? (Array.isArray(value.from) && value.from.length && new Set(value.from).size === value.from.length
            && value.from.every(id => typeof id === "string" && CLASS_ID_PATTERN.test(id)) ? [...value.from] : null)
          : normalizeIdList(value.from, damageTypes());
        if (!from) return null;
        choice.from = from;
      }
      size = kind === "class" ? Math.min(choice.from ? choice.from.length : CHOICE_CLASS_COUNT_MAX, CHOICE_CLASS_COUNT_MAX)
        : (choice.from || damageTypes()).length;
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

  /** 一組的選項清單：[{ value, label }]（傷害類型 ID、職業 ID、法術 ID、自訂清單的文字）。之後接角色卡時用。 */
  function choiceOptions(choice) {
    if (choice.kind === "list") return choice.items.map(item => ({ value: item, label: item }));
    if (choice.kind === "classSpell") {
      return (globalScope.SpellCatalog?.getSpells?.(choice.spellClass, choice.spellLevel) || []).map(spell => ({ value: spell.spellId, label: spell.nameZh }));
    }
    if (choice.kind === "class") return (choice.from || classIds()).map(id => ({ value: id, label: classLabel(id) }));
    return (choice.from || damageTypes()).map(id => ({ value: id, label: damageLabel(id) }));
  }

  // 種族名稱：≤4 字（結尾的編號「(2)」不算），同內建種族與自訂背景。
  function cleanRaceName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    const base = nameBase(name).trim();
    return name && base && Array.from(base).length <= RACE_LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 特質資源的等級是角色等級，短休可選不恢復或全恢復。
  function normalizeRaceResource(value, budget) {
    const extras = takeExtras(value, ["uses", "recover", "label"], budget);
    if (!extras || !isPlainObject(value.uses) || !isPlainObject(value.recover)) return null;
    const uses = value.uses;
    let normalizedUses = null;
    if (uses.kind === "fixed" && Object.keys(uses).length === 2 && Number.isInteger(uses.count) && uses.count >= 1 && uses.count <= RESOURCE_MAX_USES) {
      normalizedUses = { kind: "fixed", count: uses.count };
    } else if (formulaRule(uses)) normalizedUses = { kind: "formula", formula: uses.formula };
    else if (uses.kind === "proficiency" && Object.keys(uses).length === 1) normalizedUses = { kind: "proficiency" };
    else normalizedUses = normalizeCombinedUses(uses);
    if (!normalizedUses || Object.keys(value.recover).length !== 1 || ![0, "all"].includes(value.recover.short)) return null;
    const resource = { uses: normalizedUses, recover: { short: value.recover.short } };
    if (value.label !== undefined) {
      const label = cleanName(value.label);
      if (!label) return null;
      resource.label = label;
    }
    return { ...resource, ...extras };
  }

  // 特質的跑團按鈕：{ n, mode, label, dice?, use?: { from: "self" } | { from: "trait", n } }（扣的資源對照在 normalizeRace 整份看完後再查）。
  function normalizeRaceActions(trait, budget) {
    if (trait.actionSeq !== undefined && (!Number.isInteger(trait.actionSeq) || trait.actionSeq < 1 || trait.actionSeq > RACE_LIMITS.actionSeq)) return null;
    if (!Array.isArray(trait.actions) || !trait.actions.length || trait.actions.length > RACE_LIMITS.actionsPerTrait) return null;
    const numbers = new Set();
    const actions = [];
    for (const action of trait.actions) {
      const extras = takeExtras(action, ["n", "mode", "label", "dice", "use", "resolution", "modeCondition", "upgrades"], budget);
      if (!extras || !Number.isInteger(action.n) || action.n < 1 || action.n > (trait.actionSeq ?? 0) || numbers.has(action.n)) return null;
      const resolution = normalizeResolutionField(action);
      if (!resolution) return null;
      numbers.add(action.n);
      const label = cleanName(action.label);
      if (!label || !Object.hasOwn(ACTION_MODES, action.mode)) return null;
      const normalized = { n: action.n, mode: action.mode, label };
      if (action.modeCondition !== undefined) normalized.modeCondition = action.modeCondition;
      if (action.dice !== undefined) {
        if (typeof action.dice !== "string" || !parseDiceTemplate(action.dice.trim(), null).ok) return null;
        normalized.dice = action.dice.trim();
      }
      if (action.use !== undefined) {
        const use = action.use;
        const useExtras = takeExtras(use, ["from", "n"], budget);
        if (!useExtras || !["self", "trait"].includes(use.from) || (use.from === "trait") !== (use.n !== undefined)) return null;
        if (use.n !== undefined && (!Number.isInteger(use.n) || use.n === trait.n)) return null;
        normalized.use = { from: use.from, ...(use.n !== undefined ? { n: use.n } : {}), ...useExtras };
      }
      const upgrades = normalizeActionUpgrades(action, budget, trait.level, dice => parseDiceTemplate(dice, null).ok);
      if (!upgrades) return null;
      actions.push({ ...normalized, ...resolution, ...upgrades, ...extras });
    }
    return actions;
  }

  // 按鈕扣的資源：{ key, label, level } 或 null（self：這項特質；trait：同種族另一項有次數的特質）。
  function raceActionTarget(race, trait, use) {
    if (!use) return null;
    const owner = use.from === "self" ? trait : use.from === "trait" ? race.traits.find(item => item.n === use.n) : null;
    return owner?.resource ? { key: `${race.id}-t${owner.n}-r`, label: owner.resource.label || owner.name, level: owner.level } : null;
  }

  function normalizeRace(value, budget = { left: EXTRA_LIMIT }) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, [...RACE_KEYS], budget);
    if (!extras) return null;
    if (!isUserRaceId(value.id)) return invalidWorkId(budget, "user-race-");
    const name = cleanRaceName(value.name);
    const creatureType = typeof value.creatureType === "string" ? value.creatureType.trim() : "";
    if (!name) return invalidField(budget, "name", `請填寫種族名稱，最多 ${RACE_LIMITS.name} 字。`);
    if (!creatureType || Array.from(creatureType).length > RACE_LIMITS.creatureType || CONTROL_CHARS.test(creatureType)) {
      return invalidField(budget, "creatureType", `請填寫生物類型，最多 ${RACE_LIMITS.creatureType} 字。`);
    }
    if (!Array.isArray(value.sizes) || !value.sizes.length || value.sizes.some(size => !RACE_SIZES.includes(size)) || new Set(value.sizes).size !== value.sizes.length) {
      return invalidField(budget, "sizes", `請用陣列列出至少一種體型，不可重複。可用 ${RACE_SIZES.join("、")}。`);
    }
    if (!RACE_SPEEDS.includes(value.speed)) return invalidField(budget, "speed", `請填入速度數值，可用 ${RACE_SPEEDS.join("、")}。`);
    if (value.originFeatChoice !== undefined && typeof value.originFeatChoice !== "boolean") return null;
    if (value.darkvision !== undefined && !RACE_DARKVISION.includes(value.darkvision)) return null;
    let intro = "";
    if (value.intro !== undefined) {
      intro = cleanText(value.intro, RACE_LIMITS.intro);
      if (!intro) return null;
    }
    const traitSource = value.traits === undefined ? [] : value.traits;
    if (!Array.isArray(traitSource) || traitSource.length > RACE_LIMITS.traits) return null;
    if (value.traitSeq !== undefined && (!Number.isInteger(value.traitSeq) || value.traitSeq < 1 || value.traitSeq > RACE_LIMITS.traitSeq)) return null;
    const numbers = new Set();
    const traits = [];
    let total = 0;
    for (const [index, item] of traitSource.entries()) {
      if (!isPlainObject(item)) return null;
      const traitExtras = takeExtras(item, [...RACE_TRAIT_KEYS], budget);
      if (!traitExtras || !Number.isInteger(item.n) || item.n < 1 || item.n > (value.traitSeq ?? 0) || numbers.has(item.n)) return null;
      numbers.add(item.n);
      if (!RACE_TRAIT_LEVELS.includes(item.level)) return null;
      const traitName = cleanName(item.name);
      const text = cleanText(item.text, RACE_LIMITS.traitText);
      if (!traitName || !text) return null;
      total += text.length;
      const stateIds = new Set(BUILTIN_STATE_IDS);
      if (item.state !== undefined) stateIds.add(`${value.id}-t${item.n}`);
      const tips = normalizeTabletopHint(item, budget, stateIds, { allowMode: true, prefix: `traits[${index}].` });
      if (!tips) return null;
      const trait = { n: item.n, level: item.level, name: traitName, text, ...tips };
      if (!copySingleOptions(trait, item, budget)) return null;
      if (item.modeCondition !== undefined) trait.modeCondition = item.modeCondition;
      if (!copyStateGrants(trait, item, stateIds, budget)) return null;
      if (item.state !== undefined) {
        const definition = normalizeFeatureState(item.state, item, budget);
        if (!definition || definition.temporaryHp?.kind === "classLevel" ||
          (definition.start && (!item.resource || definition.start.use.from !== "self" || definition.start.use.cost !== undefined))) return null;
        trait.state = definition;
      }
      if (item.grants !== undefined) {
        const grants = normalizeGrants(item.grants, budget);
        if (!grants) return null;
        trait.grants = grants;
      }
      if (item.hideGrantLine !== undefined && typeof item.hideGrantLine !== "boolean") return null;
      if (item.hideGrantLine) trait.hideGrantLine = true;
      if (item.resource !== undefined) {
        const resource = normalizeRaceResource(item.resource, budget);
        if (!resource) return null;
        trait.resource = resource;
      }
      if (item.actions !== undefined) {
        const actions = normalizeRaceActions(item, budget);
        if (!actions) return null;
        trait.actions = actions;
      } else if (item.actionSeq !== undefined && (!Number.isInteger(item.actionSeq) || item.actionSeq < 1 || item.actionSeq > RACE_LIMITS.actionSeq)) return null;
      if (item.actionSeq !== undefined) trait.actionSeq = item.actionSeq;
      // 給予法術（5b）：取得等級是角色等級，不低於特質的等級。
      const granted = normalizeGrantedSpells(item, budget, GRANTED_SPELL_MAX.race, item.level, true);
      if (!granted) return null;
      Object.assign(trait, granted);
      traits.push({ ...trait, ...traitExtras });
    }
    if (!validModeLinks(traits, budget) || total > RACE_LIMITS.raceText) return null;
    const race = { id: value.id, name, creatureType, sizes: [...value.sizes], speed: value.speed, ...(value.darkvision ? { darkvision: value.darkvision } : {}),
      ...(value.originFeatChoice ? { originFeatChoice: true } : {}), ...(intro ? { intro } : {}),
      ...(value.traitSeq !== undefined ? { traitSeq: value.traitSeq } : {}), traits, ...extras };
    // 按鈕扣的資源要對得上：目標特質要有次數，而且取得的等級不晚於這個按鈕的特質。
    if (traits.some(trait => (trait.actions || []).some(action => action.use && !(raceActionTarget(race, trait, action.use)?.level <= trait.level)))) return null;
    return race;
  }

  function cleanBackgroundName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    const base = nameBase(name).trim();
    return name && base && Array.from(base).length <= BACKGROUND_LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 背景的一項工具。內建清單之後可能變長，和內建工具同名的自填名稱照樣讀入，由編輯器引導改選。
  function normalizeBackgroundTool(tool) {
    if (!isPlainObject(tool) || Object.keys(tool).length !== 1) return null;
    if (Object.hasOwn(tool, "fixed")) return isKnownTool(tool.fixed) ? { fixed: tool.fixed } : null;
    if (Object.hasOwn(tool, "chooseFrom")) return BACKGROUND_TOOL_GROUPS.includes(tool.chooseFrom) ? { chooseFrom: tool.chooseFrom } : null;
    const name = typeof tool.name === "string" ? tool.name.trim() : "";
    return name && Array.from(name).length <= BACKGROUND_LIMITS.toolName && !CONTROL_CHARS.test(name) ? { name } : null;
  }

  function normalizeBackgroundTools(value, budget) {
    if (!Array.isArray(value)) {
      const tool = normalizeBackgroundTool(value);
      return tool || !Object.hasOwn(Object(value), "name") ? tool
        : invalidField(budget, "tool", `自填的工具請只填 name，名稱 1～${BACKGROUND_LIMITS.toolName} 字。`);
    }
    const tools = value.map(normalizeBackgroundTool);
    if (tools.length !== BACKGROUND_LIMITS.tools || tools.some(tool => !tool) || new Set(tools.map(tool => JSON.stringify(tool))).size !== tools.length) {
      return invalidField(budget, "tool", `兩項工具請用陣列列出兩個不同的物件，每個只填 fixed（內建工具）、chooseFrom（${BACKGROUND_TOOL_GROUPS.join("、")}）或 name（自填名稱，最多 ${BACKGROUND_LIMITS.toolName} 字）。只有一項時直接填物件，不提供時省略 tool。`);
    }
    return tools;
  }

  function normalizeBackground(value, budget = { left: EXTRA_LIMIT }) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, [...BACKGROUND_KEYS], budget);
    if (!extras) return null;
    if (!isUserBackgroundId(value.id)) return invalidWorkId(budget, "user-bg-");
    const name = cleanBackgroundName(value.name);
    if (!name) return invalidField(budget, "name", `請填寫背景名稱，最多 ${BACKGROUND_LIMITS.name} 字。`);
    let intro = "";
    if (value.intro !== undefined) {
      intro = cleanText(value.intro, BACKGROUND_LIMITS.legacyIntro);
      if (!intro) return invalidField(budget, "intro", `請填寫背景介紹，最多 ${BACKGROUND_LIMITS.legacyIntro} 字。`);
    }
    const abilities = value.abilities;
    if (abilities !== undefined && (!Array.isArray(abilities) || abilities.length !== 3 || new Set(abilities).size !== 3
      || abilities.some(id => !Object.hasOwn(ABILITY_LABELS, id)))) {
      return invalidField(budget, "abilities", `請用陣列列出 3 種不同屬性，可用 ${Object.keys(ABILITY_LABELS).join("、")}。`);
    }
    const skills = value.skills;
    if (!Array.isArray(skills) || skills.length !== 2 || new Set(skills).size !== 2 || !skills.every(isKnownSkill)) {
      return invalidField(budget, "skills", "請用陣列列出 2 種不同的技能。");
    }
    let feat;
    if (value.feat !== undefined) {
      if (!isPlainObject(value.feat)) return invalidField(budget, "feat", "請用物件指定起源專長，並填入 id。");
      const featExtras = takeExtras(value.feat, ["id", "spellList"], budget);
      const featId = value.feat.id;
      if (!featExtras || !isFeatReference(featId)) return null;
      if (value.feat.spellList !== undefined && !Object.hasOwn(BACKGROUND_SPELL_LISTS, value.feat.spellList)) return null;
      feat = { id: featId, ...(value.feat.spellList ? { spellList: value.feat.spellList } : {}), ...featExtras };
    }
    const tool = value.tool === undefined ? undefined : normalizeBackgroundTools(value.tool, budget);
    if (tool === null) return null;
    let grants;
    if (value.grants !== undefined) {
      grants = onlyKeys(value.grants, BACKGROUND_GRANT_KEYS) ? normalizeGrants(value.grants, budget) : null;
      if (!grants) return invalidField(budget, "grants", "背景的 grants 只能用 languages 和 languageNames 給語言，至少填一項，寫法同種族特質。不給語言時省略 grants。");
    }
    if (typeof value.equipmentA !== "string") return null;
    const equipmentA = value.equipmentA.trim() ? cleanText(value.equipmentA, BACKGROUND_LIMITS.legacyEquipmentA) : "";
    if (equipmentA === null) return null;
    return { id: value.id, name, ...(intro ? { intro } : {}), ...(abilities ? { abilities: [...abilities] } : {}), ...(feat ? { feat } : {}),
      skills: [...skills], ...(tool ? { tool } : {}), ...(grants ? { grants } : {}), equipmentA, ...extras };
  }

  // 先決條件「需要另一個祈喚」寫內建祈喚的名稱（內容庫格式；判斷時換成小節 ID，見 builtinInvocationByName），所以自訂不能和內建同名。
  const BUILTIN_REFERENCE_MAX = 40;

  // 魔能祈喚的跑團按鈕（不扣資源、沒有等級：跟著祈喚）；不合格回傳 null。
  function normalizeClassOptionActions(value, context, budget) {
    if (value.actionSeq !== undefined && (!Number.isInteger(value.actionSeq) || value.actionSeq < 1 || value.actionSeq > CLASS_OPTION_LIMITS.actionSeq)) return null;
    if (value.actions === undefined) return [];
    if (!Array.isArray(value.actions) || !value.actions.length || value.actions.length > CLASS_OPTION_LIMITS.actions) return null;
    const numbers = new Set();
    const actions = [];
    for (const action of value.actions) {
      const extras = takeExtras(action, ["n", "mode", "label", "dice", "resolution", "upgrades"], budget);
      if (!extras || !Number.isInteger(action.n) || action.n < 1 || action.n > (value.actionSeq ?? 0) || numbers.has(action.n)) return null;
      const resolution = normalizeResolutionField(action);
      if (!resolution) return null;
      numbers.add(action.n);
      const label = cleanName(action.label);
      if (!label || !Object.hasOwn(ACTION_MODES, action.mode)) return null;
      const normalized = { n: action.n, mode: action.mode, label };
      if (action.dice !== undefined) {
        if (typeof action.dice !== "string" || !parseDiceTemplate(action.dice.trim(), context).ok) return null;
        normalized.dice = action.dice.trim();
      }
      const upgrades = normalizeActionUpgrades(action, budget, value.prereq?.level || 1, dice => parseDiceTemplate(dice, context).ok);
      if (!upgrades) return null;
      actions.push({ ...normalized, ...resolution, ...upgrades, ...extras });
    }
    return actions;
  }

  /** 一個自訂職業選項；已知欄位不合格就回傳 null（匯入整份拒絕）。不認得的欄位原樣保存（budget 是這一筆的上限）。 */
  function normalizeClassOption(value, budget = { left: EXTRA_LIMIT }) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, [...CLASS_OPTION_KEYS], budget);
    if (!extras) return null;
    if (typeof value.id !== "string" || !CLASS_OPTION_ID_PATTERN.test(value.id)) return invalidWorkId(budget, "user-co-");
    if (!Object.hasOwn(CLASS_OPTION_KINDS, value.kind)) return invalidField(budget, "kind", `請指定選項種類，可用 ${Object.keys(CLASS_OPTION_KINDS).join("、")}。`);
    const invocation = value.kind === "invocation";
    if (!invocation && (value.hint !== undefined || value.hints !== undefined)) {
      budget.onInvalidHint?.(value);
      return invalidField(budget, value.hints === undefined ? "hint" : "hints", "超魔法不支援跑團提示，請移除提示設定。");
    }
    if ((invocation ? METAMAGIC_ONLY_KEYS : INVOCATION_ONLY_KEYS).some(key => value[key] !== undefined)) return null;
    const name = cleanItemName(value.name);
    const text = cleanText(value.text, CLASS_OPTION_LIMITS.text);
    if (!name) return invalidField(budget, "name", `請填寫選項名稱，最多 ${LIMITS.name} 字。`);
    if (!text) return invalidField(budget, "text", `請填寫選項說明，最多 ${CLASS_OPTION_LIMITS.text} 字。`);
    const option = { id: value.id, kind: value.kind, name, text };
    const context = classOptionNameContext(value.kind, null);
    if (invocation) {
      if (value.prereq !== undefined) {
        const prereq = value.prereq;
        const prereqExtras = takeExtras(prereq, ["level", "invocation"], budget);
        if (!prereqExtras || (prereq.level === undefined && prereq.invocation === undefined)) return null;
        const result = {};
        if (prereq.level !== undefined) {
          if (!Number.isInteger(prereq.level) || prereq.level < 1 || prereq.level > MAX_LEVEL) return null;
          result.level = prereq.level;
        }
        if (prereq.invocation !== undefined) {
          const reference = typeof prereq.invocation === "string" ? prereq.invocation.trim() : "";
          if (!reference || reference.length > BUILTIN_REFERENCE_MAX || CONTROL_CHARS.test(reference) || reference === value.id) return null;
          if (reference.startsWith("user-") && !CLASS_OPTION_ID_PATTERN.test(reference)) return null;
          result.invocation = reference;
        }
        option.prereq = { ...result, ...prereqExtras };
      }
      if (value.spell !== undefined) {
        const spell = value.spell;
        const spellExtras = takeExtras(spell, ["id", "use", "resourceKey", "resourceCost", "allowSlots"], budget);
        if (!spellExtras || typeof spell.id !== "string" || !CLASS_OPTION_SPELL_ID_PATTERN.test(spell.id) || !Object.hasOwn(CLASS_OPTION_SPELL_USES, spell.use)) return null;
        const payment = normalizeGrantedSpellPayment(spell);
        if (!payment || payment.resourceKey === "self" || /^[ft]:/u.test(payment.resourceKey)) return null;
        option.spell = { id: spell.id, use: spell.use, ...payment, ...spellExtras };
      }
      if (value.hideSpellLine !== undefined && typeof value.hideSpellLine !== "boolean") return null;
      if (value.hideSpellLine) option.hideSpellLine = true;
      const tips = normalizeTabletopHint(value, budget, BUILTIN_STATE_IDS);
      if (!tips) return null;
      Object.assign(option, tips);
        if (!copyStateGrants(option, value, BUILTIN_STATE_IDS, budget)) return null;
      if (value.grants !== undefined) {
        const grants = normalizeGrants(value.grants, budget);
        if (!grants || hasPlayerPickGrant(grants)) return null;
        if (Object.keys(grants).length) option.grants = grants;
      }
      if (value.hideGrantLine !== undefined && typeof value.hideGrantLine !== "boolean") return null;
      if (value.hideGrantLine) option.hideGrantLine = true;
      const actions = normalizeClassOptionActions(value, context, budget);
      if (!actions) return null;
      if (actions.length) option.actions = actions;
      if (value.actionSeq !== undefined) option.actionSeq = value.actionSeq;
    } else {
      if (!Number.isInteger(value.cost) || value.cost < 1 || value.cost > CLASS_OPTION_LIMITS.cost) return null;
      const resolution = normalizeResolutionField(value);
      if (!resolution) return null;
      Object.assign(option, resolution);
      option.cost = value.cost;
      if (value.dice !== undefined) {
        if (typeof value.dice !== "string" || !parseDiceTemplate(value.dice.trim(), context).ok) return null;
        option.dice = value.dice.trim();
      }
    }
    return { ...option, ...extras };
  }

  // 掛在哪裡；不合格回傳 null。對象存不存在不在這裡看（找不到時庫保留、不出現）。
  function normalizeLibraryAttach(value, budget) {
    if (!isPlainObject(value)) return null;
    const extras = takeExtras(value, ["kind", "id"], budget);
    if (!extras || typeof value.kind !== "string" || !/^[a-z][A-Za-z0-9]{0,19}$/u.test(value.kind)) return null;
    const attach = { kind: value.kind };
    if (value.id !== undefined) {
      const id = typeof value.id === "string" ? value.id.trim() : "";
      if (!id || id !== value.id || id.length > OPTION_LIBRARY_LIMITS.attachId || CONTROL_CHARS.test(id)) return null;
      attach.id = id;
    }
    // 認得的種類：兼職沒有對象，其他一定有。
    if (value.kind === "multiclass" ? attach.id !== undefined : OPTION_LIBRARY_ATTACH_KINDS.includes(value.kind) && attach.id === undefined) return null;
    return { ...attach, ...extras };
  }

  // 能選幾個：掛專長是數字；其他是 [{ level, value }]（等級不重複、依等級排）。
  function normalizeLibraryPicks(value, attachKind, budget) {
    if (attachKind === "feat") return Number.isInteger(value) && value >= 1 && value <= OPTION_LIBRARY_LIMITS.picksMax ? value : null;
    if (Number.isInteger(value) && !OPTION_LIBRARY_ATTACH_KINDS.includes(attachKind)) return value >= 1 && value <= OPTION_LIBRARY_LIMITS.picksMax ? value : null;
    if (!Array.isArray(value) || !value.length || value.length > OPTION_LIBRARY_LIMITS.picksRows) return null;
    const rows = [];
    for (const row of value) {
      const extras = takeExtras(row, ["level", "value"], budget);
      if (!extras || !Number.isInteger(row.level) || row.level < 1 || row.level > MAX_LEVEL || rows.some(other => other.level === row.level)) return null;
      if (!Number.isInteger(row.value) || row.value < 0 || row.value > OPTION_LIBRARY_LIMITS.picksMax) return null;
      rows.push({ level: row.level, value: row.value, ...extras });
    }
    return rows.sort((a, b) => a.level - b.level);
  }

  // 庫的次數資源（格式照子職能力的 resource；label 必填 ≤6 字；recover.long: 0 是長休也不恢復，這時短休也要是 0）。
  function normalizeLibraryResource(value, table, budget) {
    if (!isPlainObject(value) || !isPlainObject(value.recover)) return null;
    const extras = takeExtras(value, ["uses", "recover", "label", "pool"], budget);
    if (!extras) return null;
    const recover = value.recover;
    const recoverExtras = takeExtras(recover, ["short", "long"], budget);
    if (!recoverExtras || ![0, 1, "all"].includes(recover.short) || (recover.long !== undefined && (recover.long !== 0 || recover.short !== 0))) return null;
    const base = normalizeSubclassResource({ uses: value.uses, recover: { short: recover.short }, ...(value.pool !== undefined ? { pool: value.pool } : {}) }, { level: 1 }, table, { left: 0 });
    const label = typeof value.label === "string" ? value.label.trim() : "";
    if (!base || !label || label !== value.label || label.length > OPTION_LIBRARY_LIMITS.resourceLabel || CONTROL_CHARS.test(label)) return null;
    return { uses: base.uses, recover: { short: recover.short, ...(recover.long === 0 ? { long: 0 } : {}), ...recoverExtras }, label, ...(base.pool ? { pool: true } : {}), ...extras };
  }

  // 「使用」扣哪個資源；不合格回傳 null。目標存不存在在執行時才看（找不到時「使用」停用）。
  function normalizeLibrarySpend(value, budget) {
    if (!isPlainObject(value)) return null;
    const extras = takeExtras(value, ["from", "key", "n"], budget);
    if (!extras) return null;
    if (value.from === "library" && value.key === undefined && value.n === undefined) return { from: "library", ...extras };
    if (value.from === "class" && value.n === undefined && typeof value.key === "string"
      && (CLASS_RESOURCE_KEY_PATTERN.test(value.key) || Object.values(SUBCLASS_CLASS_RESOURCES).some(keys => keys.includes(value.key)))) {
      return { from: "class", key: value.key, ...extras };
    }
    if (value.from === "feature" && value.key === undefined && Number.isInteger(value.n) && value.n >= 1 && value.n <= SUBCLASS_LIMITS.featureSeq) return { from: "feature", n: value.n, ...extras };
    return null;
  }

  // 一個選項；不合格回傳 null。spend 是整理過的「扣哪個資源」（沒有時不能扣）。
  function normalizeLibraryOption(value, optionSeq, spend, budget, index) {
    if (!isPlainObject(value)) return null;
    const extras = takeExtras(value, [...LIBRARY_OPTION_KEYS], budget);
    if (!extras || !Number.isInteger(value.n) || value.n < 1 || value.n > optionSeq) return null;
    const name = cleanName(value.name);
    const text = cleanText(value.text, OPTION_LIBRARY_LIMITS.text);
    if (!name || !text) return null;
    const option = { n: value.n, name, text };
    const tips = normalizeTabletopHint(value, budget, BUILTIN_STATE_IDS, { prefix: `options[${index}].` });
    if (!tips) return null;
    Object.assign(option, tips);
    if (!copyStateGrants(option, value, BUILTIN_STATE_IDS, budget)) return null;
    if (value.grants !== undefined) {
      const grants = normalizeGrants(value.grants, budget);
      if (!grants || hasPlayerPickGrant(grants)) return null;
      if (Object.keys(grants).length) option.grants = grants;
    }
    if (value.hideGrantLine !== undefined && typeof value.hideGrantLine !== "boolean") return null;
    if (value.hideGrantLine) option.hideGrantLine = true;
    const spells = normalizeGrantedSpells(value, budget, OPTION_LIBRARY_LIMITS.spells);
    if (!spells) return null;
    Object.assign(option, spells);
    if (value.prereq !== undefined) {
      const prereq = value.prereq;
      const prereqExtras = takeExtras(prereq, ["level", "option"], budget);
      if (!prereqExtras || (prereq.level === undefined && prereq.option === undefined)) return null;
      const result = {};
      if (prereq.level !== undefined) {
        if (!Number.isInteger(prereq.level) || prereq.level < 1 || prereq.level > MAX_LEVEL) return null;
        result.level = prereq.level;
      }
      if (prereq.option !== undefined) {
        if (!Number.isInteger(prereq.option) || prereq.option < 1 || prereq.option > optionSeq || prereq.option === value.n) return null;
        result.option = prereq.option;
      }
      option.prereq = { ...result, ...prereqExtras };
    }
    const costOk = cost => cost === undefined || (Number.isInteger(cost) && cost >= 1 && cost <= OPTION_LIBRARY_LIMITS.cost && Boolean(spend));
    if (value.use !== undefined) {
      const use = value.use;
      const useExtras = takeExtras(use, ["cost", "dice", "resolution"], budget);
      if (!useExtras || !costOk(use.cost)) return null;
      const resolution = normalizeResolutionField(use);
      if (!resolution || (use.cost === undefined && use.dice === undefined && !resolution.resolution?.length)) return null;
      if (use.dice !== undefined && !libraryDiceSyntaxOk(use.dice)) return null;
      option.use = { ...(use.cost !== undefined ? { cost: use.cost } : {}), ...(use.dice !== undefined ? { dice: use.dice.trim() } : {}), ...resolution, ...useExtras };
    }
    if (value.actionSeq !== undefined && (!Number.isInteger(value.actionSeq) || value.actionSeq < 1 || value.actionSeq > OPTION_LIBRARY_LIMITS.actionSeq)) return null;
    if (value.actions !== undefined) {
      if (!Array.isArray(value.actions) || !value.actions.length || value.actions.length > OPTION_LIBRARY_LIMITS.actions) return null;
      const numbers = new Set();
      option.actions = [];
      for (const action of value.actions) {
        const actionExtras = takeExtras(action, ["n", "mode", "label", "dice", "cost", "resolution", "upgrades"], budget);
        if (!actionExtras || !Number.isInteger(action.n) || action.n < 1 || action.n > (value.actionSeq ?? 0) || numbers.has(action.n)) return null;
        const resolution = normalizeResolutionField(action);
        if (!resolution) return null;
        numbers.add(action.n);
        const label = cleanName(action.label);
        if (!label || !Object.hasOwn(ACTION_MODES, action.mode) || !costOk(action.cost)) return null;
        if (action.dice !== undefined && !libraryDiceSyntaxOk(action.dice)) return null;
        const upgrades = normalizeActionUpgrades(action, budget, option.prereq?.level || 1, libraryDiceSyntaxOk, Boolean(action.cost));
        if (!upgrades) return null;
        option.actions.push({ n: action.n, mode: action.mode, label, ...(action.dice !== undefined ? { dice: action.dice.trim() } : {}),
          ...(action.cost !== undefined ? { cost: action.cost } : {}), ...resolution, ...upgrades, ...actionExtras });
      }
    }
    if (value.actionSeq !== undefined) option.actionSeq = value.actionSeq;
    if (value.repeatable !== undefined && value.repeatable !== true) return null;
    if (value.repeatable) option.repeatable = true;
    if (value.repeatNote !== undefined) {
      const note = value.repeatNote;
      const noteExtras = takeExtras(note, ["label"], budget);
      const label = typeof note?.label === "string" ? note.label.trim() : "";
      if (!option.repeatable || !noteExtras || !label || label !== note.label || label.length > OPTION_LIBRARY_LIMITS.noteLabel || CONTROL_CHARS.test(label)) return null;
      option.repeatNote = { label, ...noteExtras };
    }
    return { ...option, ...extras };
  }

  /** 一個選項庫；已知欄位不合格就回傳 null（匯入整份拒絕）。不認得的欄位原樣保存（budget 是這一筆的上限）。 */
  function normalizeOptionLibrary(value, budget = { left: EXTRA_LIMIT }) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, [...OPTION_LIBRARY_KEYS], budget);
    if (!extras) return null;
    if (!isOptionLibraryId(value.id)) return invalidWorkId(budget, "user-ol-");
    const name = cleanItemName(value.name);
    const shortName = typeof value.shortName === "string" ? value.shortName.trim() : "";
    if (!name) return invalidField(budget, "name", `請填寫選項庫名稱，最多 ${LIMITS.name} 字。`);
    if (!shortName || shortName !== value.shortName || shortName.length > OPTION_LIBRARY_LIMITS.shortName || CONTROL_CHARS.test(shortName)) {
      return invalidField(budget, "shortName", `請填寫不含首尾空白的簡稱，最多 ${OPTION_LIBRARY_LIMITS.shortName} 字。`);
    }
    const library = { id: value.id, name, shortName };
    if (value.intro !== undefined) {
      const intro = cleanText(value.intro, OPTION_LIBRARY_LIMITS.intro);
      if (!intro) return null;
      library.intro = intro;
    }
    const attach = normalizeLibraryAttach(value.attach, budget);
    if (!attach) return invalidField(budget, "attach", "請用物件指定掛載對象，核對 kind 和 id。");
    library.attach = attach;
    const picks = normalizeLibraryPicks(value.picks, attach.kind, budget);
    if (picks === null) return null;
    library.picks = picks;
    let table = [];
    if (value.tableSeq !== undefined && (!Number.isInteger(value.tableSeq) || value.tableSeq < 1 || value.tableSeq > SUBCLASS_LIMITS.tableSeq)) return null;
    if (value.table !== undefined) {
      if (attach.kind === "feat") return null;
      table = normalizeSubclassTable(value.table, value.tableSeq ?? 0, budget);
      if (!table) return null;
      library.table = table;
    }
    if (value.tableSeq !== undefined) library.tableSeq = value.tableSeq;
    if (value.resource !== undefined) {
      const resource = normalizeLibraryResource(value.resource, attach.kind === "feat" ? null : table, budget);
      if (!resource) return null;
      library.resource = resource;
    }
    if (value.spend !== undefined) {
      const spend = normalizeLibrarySpend(value.spend, budget);
      if (!spend || (spend.from === "library" && !library.resource) || (spend.from === "feature" && attach.kind !== "subclass")) return null;
      library.spend = spend;
    }
    if (value.panels !== undefined) {
      if (!Array.isArray(value.panels) || value.panels.length !== 1 || value.panels[0] !== "spells") return null;
      library.panels = ["spells"];
    }
    if (!Number.isInteger(value.optionSeq) || value.optionSeq < 1 || value.optionSeq > OPTION_LIBRARY_LIMITS.optionSeq) return null;
    library.optionSeq = value.optionSeq;
    if (!Array.isArray(value.options) || value.options.length > OPTION_LIBRARY_LIMITS.options) return null;
    const options = [];
    for (const [index, item] of value.options.entries()) {
      const option = normalizeLibraryOption(item, value.optionSeq, library.spend || null, budget, index);
      if (!option || options.some(other => other.n === option.n || other.name === option.name)) return null;
      options.push(option);
    }
    // 先決條件要指到同庫的選項；說明合計上限。
    if (options.some(option => option.prereq?.option !== undefined && !options.some(other => other.n === option.prereq.option))) return null;
    if (options.reduce((total, option) => total + option.text.length, 0) > OPTION_LIBRARY_LIMITS.textTotal) return null;
    library.options = options;
    return { ...library, ...extras };
  }
  const libraryTextTotal = library => (library?.options || []).reduce((total, option) => total + option.text.length, 0);

  // 一個自訂專長；已知欄位不合格就回傳 null，由 normalize 整份拒絕。不認得的欄位原樣保存（budget 是整份共用的上限）。
  function normalizeFeat(value, budget = { left: EXTRA_LIMIT }) {
    const extras = normalizeWorkFields(value, [...FEAT_KEYS], budget);
    if (!extras) return null;
    if (typeof value.id !== "string" || !FEAT_ID_PATTERN.test(value.id)) return invalidWorkId(budget, "user-feat-");
    const name = cleanItemName(value.name);
    if (!name) return invalidField(budget, "name", `請填寫專長名稱，最多 ${LIMITS.name} 字。`);
    if (!featTypes().includes(value.type)) return invalidField(budget, "type", `請指定專長種類，可用 ${featTypes().join("、")}。`);
    const feat = { id: value.id, name, type: value.type };
    if (value.resource !== undefined) {
      const resource = normalizeResource(value.resource, budget);
      if (!resource) return null;
      feat.resource = resource;
    }
    const stateIds = new Set(BUILTIN_STATE_IDS);
    if (value.state !== undefined) {
      const definition = normalizeFeatureState(value.state, feat, budget);
      if (!definition || definition.temporaryHp?.kind === "classLevel") return null;
      if (definition.start && (!feat.resource || definition.start.use.from !== "self" || definition.start.use.cost !== undefined)) return null;
      feat.state = definition;
      stateIds.add(feat.id);
    }
    if (!copyStateGrants(feat, value, stateIds, budget)) return null;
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
      const grants = normalizeGrants(rawGrants, budget);
      if (!grants) return null;
      feat.grants = grants;
    }
    // 只收布林，照 repeatable：false 不寫，其他型別整份拒絕。
    if (value.hideGrantLine !== undefined && typeof value.hideGrantLine !== "boolean") return null;
    if (value.hideGrantLine) feat.hideGrantLine = true;
    if (!Array.isArray(value.effects) || !value.effects.length || value.effects.length > LIMITS.effects) {
      return invalidField(budget, "effects", `請用陣列列出 1 至 ${LIMITS.effects} 項效果。`);
    }
    feat.effects = [];
    let textLength = 0;
    for (const [index, effect] of value.effects.entries()) {
      const effectExtras = takeExtras(effect, ["name", "text", "summary", "hint", "hints"], budget);
      if (!effectExtras) return invalidField(budget, `effects[${index}]`, "請使用效果物件並檢查額外欄位。");
      const effectName = cleanName(effect.name);
      const text = cleanText(effect.text, LIMITS.effectText);
      if (!effectName) return invalidField(budget, `effects[${index}].name`, `請填寫效果名稱，最多 ${LIMITS.name} 字。`);
      if (!text) return invalidField(budget, `effects[${index}].text`, `請填寫效果說明，最多 ${LIMITS.effectText} 字。`);
      // 跑團提示（選填，4a）：標題是效果名稱，同子職能力的 summary／hint。
      const tips = normalizeTabletopHint(effect, budget, stateIds, { allowMode: true, prefix: `effects[${index}].` });
      if (!tips) return null;
      textLength += text.length;
      feat.effects.push({ name: effectName, text, ...tips, ...effectExtras });
    }
    if (textLength > LIMITS.featText) return invalidField(budget, "effects", `效果說明合計最多 ${LIMITS.featText} 字，請縮短說明。`);
    if (value.actionSeq !== undefined && (!Number.isInteger(value.actionSeq) || value.actionSeq < 1 || value.actionSeq > ACTION_SEQ_MAX)) return null;
    if (value.actions !== undefined) {
      if (!Array.isArray(value.actions) || value.actions.length > LIMITS.actions) return null;
      const actions = [];
      const numbers = new Set();
      for (const action of value.actions) {
        const actionExtras = takeExtras(action, ["n", "mode", "label", "level", "dice", "useResource", "resolution", "modeCondition", "upgrades"], budget);
        if (!actionExtras) return null;
        const resolution = normalizeResolutionField(action);
        if (!resolution) return null;
        if (!Number.isInteger(action.n) || action.n < 1 || action.n > (value.actionSeq ?? 0) || numbers.has(action.n)) return null;
        numbers.add(action.n);
        // 使用時扣 1 次：專長要有次數資源。
        if (action.useResource !== undefined && (action.useResource !== true || !feat.resource)) return null;
        const label = cleanName(action.label);
        if (!label || !Object.hasOwn(ACTION_MODES, action.mode)
          || !Number.isInteger(action.level) || action.level < 1 || action.level > MAX_LEVEL) return null;
        // 骰式（選填）：存模板（「1d8+{感知}」），和編輯視窗用同一個 parseDiceTemplate 檢查；不填時不寫這個鍵。
        if (action.dice !== undefined && (typeof action.dice !== "string" || !action.dice.trim() || !parseDiceTemplate(action.dice.trim()).ok)) return null;
        const upgrades = normalizeActionUpgrades(action, budget, action.level, dice => parseDiceTemplate(dice).ok);
        if (!upgrades) return null;
        actions.push({ n: action.n, mode: action.mode, label, level: action.level, ...upgrades, ...(action.useResource ? { useResource: true } : {}),
          ...(action.modeCondition !== undefined ? { modeCondition: action.modeCondition } : {}),
          ...(action.dice !== undefined ? { dice: action.dice.trim() } : {}), ...resolution, ...actionExtras });
      }
      if (actions.length) feat.actions = actions;
    }
    if (value.actionSeq !== undefined) feat.actionSeq = value.actionSeq;
    // 給予法術（5b）：取得等級是角色等級。
    if (!copySingleOptions(feat, value, budget)) return null;
    const granted = normalizeGrantedSpells(value, budget, GRANTED_SPELL_MAX.feat, 1, true);
    if (!granted) return null;
    Object.assign(feat, granted);
    // 所有效果的提示都引用專長本身的單選，沿用動作與法術的虛擬能力序號 1。
    if (!validModeLinks([{ ...feat, n: 1, level: 1, hints: feat.effects.flatMap(tabletopHints) }], budget)) return null;
    return { ...feat, ...extras };
  }

  // 編輯器檢查內建 ID 與本機譯名。已存在的自創專長即使和新譯名相同，仍可保留原名。
  function isBuiltInFeatName(name, existingName) {
    const rules = typeof featRules === "undefined" ? null : featRules;
    if (rules && Object.hasOwn(rules, name) && rules[name]?.source !== "user") return true;
    return name !== existingName && typeof privateFeatText !== "undefined" && Object.values(privateFeatText).some(text => text.name === name);
  }

  const featTextLength = feat => feat.effects.reduce((total, effect) => total + effect.text.length, 0);

  // 自創法術名稱：1～80 字（結尾的「(2)」編號不算），不能有換行與控制字元。
  function cleanSpellName(value) {
    if (typeof value !== "string") return null;
    const name = value.trim();
    const base = nameBase(name).trim();
    return name && base && base.length <= SPELL_LIMITS.name && !CONTROL_CHARS.test(name) ? name : null;
  }

  // 內建法術的名稱（中文、英文、「中文 英文」、改名前的舊名）：自創法術不能取一樣的名字（編輯視窗擋；從 JSON 檔加入、
  // 舊資料轉換時加「(2)」）。內容庫驗證不擋：網站日後新增同名的內建法術時，舊內容庫仍要讀得進來（讀不懂就不寫）。
  const isBuiltInSpellName = name => Boolean(globalScope.SpellCatalog?.resolveSpellId?.(String(name || "").trim()));

  /** 一個自創法術：整理過的複本；不合格回傳 null（整份拒絕）。不認得的欄位原樣保存（每一筆 EXTRA_LIMIT）。 */
  function spellClassesInOrder(classes) {
    return [...SPELL_CLASS_IDS.filter(id => classes.includes(id)), ...classes.filter(isUserClassId).sort()];
  }

  function normalizeSpell(value, budget = { left: EXTRA_LIMIT }, candidateClasses = null) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, [...SPELL_KEYS, ...SPELL_LEGACY_KEYS], budget);
    const resolution = normalizeResolutionField(value, value.level);
    if (!extras) return null;
    if (typeof value.spellId !== "string" || !SPELL_ID_PATTERN.test(value.spellId)) {
      return invalidField(budget, "spellId", "請用 custom-spell- 加上 1 至 80 碼英數字或 _ . : -。");
    }
    if (!resolution) return invalidField(budget, "resolution", "請核對法術結算的欄位與數值。");
    const nameZh = cleanSpellName(value.nameZh);
    const description = cleanText(value.description, SPELL_LIMITS.description);
    if (!nameZh) return invalidField(budget, "nameZh", `請填寫法術名稱，最多 ${SPELL_LIMITS.name} 字。`);
    if (!description) return invalidField(budget, "description", `請填寫法術說明，最多 ${SPELL_LIMITS.description} 字。`);
    const text = {};
    for (const key of SPELL_SHORT_TEXT_KEYS) {
      const raw = value[key] === undefined ? "" : value[key];
      if (typeof raw !== "string") return null;
      const trimmed = raw.trim();
      if (trimmed.length > SPELL_LIMITS[key] || TEXT_CONTROL_CHARS.test(trimmed) || trimmed.includes("\n")) return null;
      text[key] = trimmed;
    }
    if (!Number.isInteger(value.level) || value.level < 0 || value.level > 9
      || !SPELL_OPTIONS.schools.includes(value.school)
      || !Object.hasOwn(SPELL_OPTIONS.castingTimes, value.castingTime)
      || !Object.hasOwn(SPELL_OPTIONS.ranges, value.rangeType)
      || !Object.hasOwn(SPELL_OPTIONS.durations, value.duration)
      || SPELL_BOOLEAN_KEYS.some(key => typeof value[key] !== "boolean")
      || !Number.isInteger(value.rangeFeet) || value.rangeFeet < 1 || value.rangeFeet > 9999) return null;
    if ((value.castingTime === "custom" && !text.castingTimeText) || (value.rangeType === "custom" && !text.rangeText)
      || (value.duration === "custom" && !text.durationText)) return null;
    const classes = value.classes;
    if (!Array.isArray(classes) || new Set(classes).size !== classes.length
      || !classes.every(id => {
        if (SPELL_CLASS_IDS.includes(id)) return true;
        if (!isUserClassId(id)) return false;
        const record = candidateClasses ? candidateClasses.get(id) : getCharacterClasses().classById(id);
        return !record || classCanCast(record);
      })) return null;
    return { spellId: value.spellId, nameZh, level: value.level, school: value.school,
      castingTime: value.castingTime, castingTimeText: text.castingTimeText, ritual: value.ritual,
      rangeType: value.rangeType, rangeFeet: value.rangeFeet, rangeText: text.rangeText,
      verbal: value.verbal, somatic: value.somatic, material: value.material, materials: text.materials,
      duration: value.duration, durationText: text.durationText, concentration: value.concentration,
      description, classes: spellClassesInOrder(classes), ...resolution, ...extras };
  }

  function optionLibraryClassReferenceProblem(library, classes, subclasses) {
    const { attach, spend } = library;
    // 舊庫接受暫時找不到的私人掛載對象；只有候選庫確實找到作品、且種類不符時才拒絕。
    if (attach.kind === "class" && subclasses.some(subclass => subclass.id === attach.id)) return "attach.id";
    if (attach.kind === "subclass" && classes.has(attach.id)) return "attach.id";
    // 舊選項庫的非自創主職來源曾接受 2～5 次的固定消耗，仍須可讀。新放寬的 6～99 點與升級改費都只適用點數池。
    const needsPoints = library.options.some(option => option.use?.cost > 5 || option.actions?.some(action =>
      action.cost > 5 || action.upgrades?.some(row => row.cost !== undefined)));
    if (needsPoints && spend?.from === "library" && !library.resource?.pool) return "spend.from";
    if (needsPoints && spend?.from === "feature") {
      const source = subclasses.find(subclass => subclass.id === attach.id)?.features.find(item => item.n === spend.n);
      if (source?.resource && !source.resource.pool) return "spend.n";
    }
    if (spend?.from !== "class") return "";
    const resourceClass = CLASS_RESOURCE_KEY_PATTERN.exec(spend.key)?.[1];
    const owner = attach.kind === "class" ? attach.id : attach.kind === "subclass"
      ? subclasses.find(subclass => subclass.id === attach.id)?.class : null;
    if (!resourceClass) {
      if (isUserClassId(owner)) return "spend.key";
      return needsPoints && classSubclassResource(owner, spend.key, null)?.points === false ? "spend.key" : "";
    }
    // 即使子職暫缺，已知資源的父職仍要驗證。補回子職時再核對其所屬職業。
    if (owner ? owner !== resourceClass : attach.kind !== "subclass" || !isUserSubclassId(attach.id)) return "spend.key";
    const record = classes.get(resourceClass);
    if (!record) return "";
    const target = classSubclassResource(resourceClass, spend.key, record);
    if (!target) return "spend.key";
    return !target.points && (needsPoints || library.options.some(option => option.use?.cost > 1 || option.actions?.some(action => action.cost > 1)))
      ? "spend.key" : "";
  }

  // 第 9 版以前，這些鍵只是額外資料。只在新格式無法讀取時改用同層、等長的保留鍵，
  // 讓舊資料仍受原本的字數、深度及安全檢查。單筆的 panels、group 和非物品的 while 仍須有效。
  function preserveLegacyHint(owner, item) {
    if (!isPlainObject(owner)) return null;
    const copy = { ...owner };
    function reserve(target, key) {
      const upper = key.toUpperCase();
      let alias = Object.hasOwn(target, upper) ? upper[0] + key.slice(1) : upper;
      for (let i = 1; Object.hasOwn(target, alias); i += 1) {
        const suffix = i.toString(36);
        alias = upper.slice(0, -suffix.length) + suffix;
      }
      target[alias] = target[key];
      delete target[key];
    }
    if (Object.hasOwn(owner, "hints")) reserve(copy, "hints");
    else {
      if (!isPlainObject(owner.hint)) return null;
      const fields = ["text", "unless", "modeCondition"];
      if (item) fields.push("while");
      const keys = fields.filter(key => Object.hasOwn(owner.hint, key));
      if (!keys.length) return null;
      copy.hint = { ...owner.hint };
      keys.forEach(key => reserve(copy.hint, key));
    }
    return copy;
  }

  /**
   * 驗證整份內容庫並回傳 { status, library }：status 是 ok（library 是整理過的複本，KINDS 的種類都有）、
   * newer（version 比程式認得的新）或 invalid（任何一處不合格；匯入時整份拒絕、不覆寫原存檔）。
   * 舊版本（1 ≤ version < VERSION）先經 LIBRARY_MIGRATIONS 轉換再驗證。
   * 不認得的欄位（任何一層）原樣保存、不使用，每一筆作品各自不超過 EXTRA_LIMIT 字，不能有 __proto__ 等危險鍵；
   * 還沒實作的種類與頂層不認得的種類（頂層由一般物件組成的陣列）各自套數量與大小上限，接在 KINDS 後面。
   */
  function inspectLibrary(value) {
    return inspectVersion(value, source => validateLibrary(source, value.version < 10));
  }

  function validateLibrary(source, legacyHints, encoded = false) {
    const invalid = { status: "invalid", library: null };
    // 仍在第一件不合格的作品停止。path 保留作品位置，issues 是該作品內的相對欄位。
    const issues = [];
    const workBudget = () => ({ left: EXTRA_LIMIT, issues });
    function normalizeWork(normalize, work, list, context) {
      if (!legacyHints) return normalize(work, workBudget(), context);
      // 每次只處理驗證器指出的那一筆，其他能力及可讀的新格式提示不受影響。
      let candidate = work;
      while (true) {
        let owner;
        const result = normalize(candidate, { ...workBudget(), onInvalidHint: value => { owner = value; } }, context);
        if (result || !owner) return result;
        const copy = preserveLegacyHint(owner, normalize === normalizeItem);
        if (!copy) return null;
        if (owner === candidate) candidate = copy;
        else {
          if (!candidate[list]?.includes(owner)) return null;
          candidate = { ...candidate, [list]: candidate[list].map(entry => entry === owner ? copy : entry) };
        }
        issues.length = 0;
      }
    }
    const invalidList = kind => ({ ...invalid, path: kind, issues: [{ field: "", message: Array.isArray(source[kind])
      ? `每份資料庫最多可讀取 ${READ_COUNT_LIMITS()[kind]} 筆，請核對作品數量。` : "請用陣列 [ ] 列出作品，即使只有一筆也要加上方括號。" }] });
    function invalidWork(kind, index, duplicate) {
      if (!isPlainObject(source[kind][index])) issues.push({ field: "", message: "每件作品都要用一個物件 { } 表示。" });
      else if (duplicate) issues.push({ field: kind === "spells" ? "spellId" : "id", message: "與前面的作品重複。請核對作品編號和引用。" });
      return { ...invalid, path: `${kind}[${index}]`, issues };
    }
    const unknownKinds = Object.keys(source).filter(key => key !== "version" && !KINDS.includes(key) && isKindList(source[key]));
    if (unknownKinds.length > UNKNOWN_KIND_MAX || unknownKinds.some(key => DANGEROUS_KEYS.has(key) || !EXTRA_KEY_PATTERN.test(key))) return invalid;
    // 頂層其他不認得的欄位：自己一份額度。
    const extras = takeExtras(source, ["version", ...KINDS, ...unknownKinds], { left: EXTRA_LIMIT });
    if (!extras) return invalid;
    const feats = source.feats === undefined ? [] : source.feats;
    if (!Array.isArray(feats) || feats.length > LIMITS.feats) return invalidList("feats");
    const ids = new Set();
    const result = [];
    for (const [index, item] of feats.entries()) {
      const feat = normalizeWork(normalizeFeat, item, "effects");
      // 同名只在編輯視窗擋：存檔與匯入照常接受（ID 是 user-feat-…，不會撞；網站日後新增同名的內建專長時舊存檔仍讀得進來）。
      if (!feat || ids.has(feat.id)) return invalidWork("feats", index, feat);
      ids.add(feat.id);
      result.push(feat);
    }
    const classSource = source.classes === undefined ? [] : source.classes;
    if (!Array.isArray(classSource) || classSource.length > CLASS_LIMITS.classes) return invalidList("classes");
    const classes = new Map();
    for (const [index, item] of classSource.entries()) {
      const record = normalizeWork(normalizeClass, item, "features");
      if (!record || classes.has(record.id)) return invalidWork("classes", index, record);
      classes.set(record.id, record);
    }
    const subclassSource = source.subclasses === undefined ? [] : source.subclasses;
    if (!Array.isArray(subclassSource) || subclassSource.length > SUBCLASS_LIMITS.subclasses) return invalidList("subclasses");
    const subclassIds = new Set();
    const perClass = new Map();
    const subclasses = [];
    for (const [index, item] of subclassSource.entries()) {
      const subclass = normalizeWork(normalizeSubclass, item, "features", classes);
      if (!subclass || subclassIds.has(subclass.id)) return invalidWork("subclasses", index, subclass);
      perClass.set(subclass.class, (perClass.get(subclass.class) || 0) + 1);
      if (perClass.get(subclass.class) > SUBCLASS_LIMITS.perClass) {
        invalidField({ issues }, "class", `每個職業最多可讀取 ${SUBCLASS_LIMITS.perClass} 個子職，請核對所屬職業。`);
        return invalidWork("subclasses", index);
      }
      subclassIds.add(subclass.id);
      subclasses.push(subclass);
    }
    // 自訂種族（5a）：正式檢查取代 1a 的暫定檢查；同名只在編輯視窗擋。
    const raceSource = source.races === undefined ? [] : source.races;
    if (!Array.isArray(raceSource) || raceSource.length > RACE_LIMITS.races) return invalidList("races");
    const raceIds = new Set();
    const races = [];
    for (const [index, item] of raceSource.entries()) {
      const race = normalizeWork(normalizeRace, item, "traits");
      if (!race || raceIds.has(race.id)) return invalidWork("races", index, race);
      raceIds.add(race.id);
      races.push(race);
    }
    const spellSource = source.spells === undefined ? [] : source.spells;
    if (!Array.isArray(spellSource) || spellSource.length > SPELL_LIMITS.spells) return invalidList("spells");
    const spellIds = new Set();
    const spells = [];
    for (const [index, item] of spellSource.entries()) {
      const spell = normalizeSpell(item, workBudget(), classes);
      if (!spell || spellIds.has(spell.spellId)) return invalidWork("spells", index, spell);
      spellIds.add(spell.spellId);
      spells.push(spell);
    }
    // 自訂背景（第 8 步）：正式檢查取代 1a 的暫定檢查；同名只在編輯視窗擋。
    const backgroundSource = source.backgrounds === undefined ? [] : source.backgrounds;
    if (!Array.isArray(backgroundSource) || backgroundSource.length > BACKGROUND_LIMITS.backgrounds) return invalidList("backgrounds");
    const backgrounds = [];
    for (const [index, item] of backgroundSource.entries()) {
      const background = normalizeBackground(item, workBudget());
      if (!background || backgrounds.some(other => other.id === background.id)) return invalidWork("backgrounds", index, background);
      backgrounds.push(background);
    }
    const classOptionSource = source.classOptions === undefined ? [] : source.classOptions;
    if (!Array.isArray(classOptionSource) || classOptionSource.length > CLASS_OPTION_LIMITS.options) return invalidList("classOptions");
    const classOptionIds = new Set();
    const classOptions = [];
    for (const [index, item] of classOptionSource.entries()) {
      const option = normalizeWork(normalizeClassOption, item);
      if (!option || classOptionIds.has(option.id)) return invalidWork("classOptions", index, option);
      classOptionIds.add(option.id);
      classOptions.push(option);
    }
    const library = { version: VERSION };
    for (const kind of [...KINDS, ...unknownKinds]) {
      if (kind === "feats") library.feats = result;
      else if (kind === "classes") library.classes = [...classes.values()];
      else if (kind === "items") {
        // 自訂物品（6a）：顯示名稱（裝備欄位的值）不能重複，否則整份拒絕（規劃 22.6 第 1 點：resolveEquipmentName 用 Map，同名會配錯）。
        const list = source.items === undefined ? [] : source.items;
        if (!Array.isArray(list) || list.length > ITEM_LIMITS.items) return invalidList(kind);
        const items = [];
        for (const [index, entry] of list.entries()) {
          const item = normalizeWork(normalizeItem, entry);
          if (!item || items.some(other => other.id === item.id)) return invalidWork(kind, index, item);
          if (items.some(other => other.name === item.name)) {
            invalidField({ issues }, "name", "與前面的物品同名。請為每件物品使用不同的名稱。");
            return invalidWork(kind, index);
          }
          items.push(item);
        }
        library.items = items;
      }
      else if (kind === "subclasses") library.subclasses = subclasses;
      else if (kind === "races") library.races = races;
      else if (kind === "spells") library.spells = spells;
      else if (kind === "classOptions") library.classOptions = classOptions;
      else if (kind === "optionLibraries") {
        // 選項庫（21.37）：同名只在編輯視窗擋。
        const list = source.optionLibraries === undefined ? [] : source.optionLibraries;
        if (!Array.isArray(list) || list.length > OPTION_LIBRARY_LIMITS.libraries) return invalidList(kind);
        const libraries = [];
        for (const [index, item] of list.entries()) {
          const entry = normalizeWork(normalizeOptionLibrary, item, "options");
          if (!entry || libraries.some(other => other.id === entry.id)) return invalidWork(kind, index, entry);
          const problem = optionLibraryClassReferenceProblem(entry, classes, subclasses);
          if (problem) return { ...invalid, path: `optionLibraries[${index}].${problem}` };
          libraries.push(entry);
        }
        library.optionLibraries = libraries;
      }
      else if (kind === "backgrounds") library.backgrounds = backgrounds;
      else if (kind === "creatures") {
        // 自訂生物（5c）：同名只在編輯視窗擋。
        const list = source.creatures === undefined ? [] : source.creatures;
        if (!Array.isArray(list) || list.length > CREATURE_LIMITS.creatures) return invalidList(kind);
        const creatures = [];
        for (const [index, item] of list.entries()) {
          const creature = normalizeCreature(item, workBudget());
          if (!creature || creatures.some(other => other.id === creature.id)) return invalidWork(kind, index, creature);
          creatures.push(creature);
        }
        library.creatures = creatures;
      }
      else {
        const list = normalizeRawKind(kind, source[kind] === undefined ? [] : source[kind]);
        if (!list) return invalid;
        library[kind] = list;
      }
    }
    const itemsById = new Map(library.items.map(item => [item.id, item]));
    for (const [index, record] of library.classes.entries()) {
      const invalidFixedItem = item => item.kind === "magic" && itemsById.has(item.id)
        && !classEquipmentRuleIsFixed(getCatalogs().toItemRule(itemsById.get(item.id)));
      if (record.equipment?.A.items.some(invalidFixedItem)) {
        return { ...invalid, path: `classes[${index}].equipment.A.items` };
      }
      for (const [featureIndex, feature] of record.features.entries()) {
        const itemIndex = feature.optionSet?.items.findIndex(item => item.template && invalidFixedItem(item.template)) ?? -1;
        if (itemIndex >= 0) return { ...invalid, path: `classes[${index}].features[${featureIndex}].optionSet.items[${itemIndex}].template` };
      }
    }
    const formulas = UserFormulaLinks.inspect(library, KINDS, templates);
    if (formulas.issues) return { ...invalid, ...formulas };
    // 名稱換成編號可能變長，補回主職也會改到既有的子職。用原驗證器核對轉換後整庫的各欄與合計額度。
    if (formulas.changed) return encoded ? invalid : validateLibrary({ ...library, ...extras }, false, true);
    return { status: "ok", library: { ...library, ...extras } };
  }

  /** 整理過的內容庫複本；不合格（含版本較新）回傳 null。 */
  const normalizeLibrary = value => inspectLibrary(value).library;

  return Object.freeze({
    CHOICE_KINDS, CHOICE_GROUPS_MAX, CHOICE_ITEMS_MIN, CHOICE_ITEMS_MAX, CHOICE_SPELL_COUNT_MAX,
    CHOICE_CLASS_COUNT_MAX, isChoiceLabelAllowed, normalizeChoices, choiceOptions, cleanRaceName, raceActionTarget,
    normalizeRace, cleanBackgroundName, normalizeBackground, normalizeClassOption, normalizeOptionLibrary,
    normalizeFeat, isBuiltInFeatName, featTextLength, isBuiltInSpellName, spellClassesInOrder, normalizeSpell,
    optionLibraryClassReferenceProblem, inspectLibrary, normalizeLibrary
  });
};
