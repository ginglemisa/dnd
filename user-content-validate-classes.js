"use strict";

// 驗證職業、子職與能力的資源、選項和動作。
const createUserValidateClasses = ({
  globalScope,
  format: { isPlainObject },
  kinds: {
    LIMITS, MAX_LEVEL, EXTRA_LIMIT, DANGEROUS_KEYS, isCombinedUses, ABILITIES, ACTION_MODES, SPELL_CLASS_IDS,
    SUBCLASS_LIMITS, SUBCLASS_ID_PATTERN, CLASS_RESOURCE_KEY_PATTERN, CLASS_LIMITS, isUserClassId,
    CLASS_OPTION_SPELL_ID_PATTERN, GRANTED_SPELL_MAX, subclassFeatureId, isUserCreatureId, isUserItemId
  },
  common: {
    cleanName, cleanItemName, cleanText, ARMOR_TRAINING, takeExtras, normalizeResolutionField, normalizeActionUpgrades, SPELL_LEVEL_MAX,
    skillNames, featTypes, normalizeIdList, normalizeEquipmentItems, weaponDefinitionNames, isKnownTool, cleanToggleStateLabel, cleanShortName, normalizeTabletopHint, tabletopHints, isInt,
    onlyKeys, invalidField, invalidWorkId
  },
  grants: {
    formulaAmount, formulaRule, normalizeCombinedUses, normalizeResource, normalizeWorkFields, GRANT_ITEMS, BUILTIN_TOGGLE_STATES,
    CUSTOM_WORK_STATE_MAX, CUSTOM_STATE_ENDS_ON, copyStateGrants, normalizeGrants, GRANT_KEYS, isPickGrant,
    normalizeGrantedSpells, hasPlayerPickGrant
  },
  templates: {
    parseDiceTemplate, parseTableCell, tableColumnKind, tableValueAt, tableColumnMax, tableLabelProblem,
    subclassNameContext
  },
  getCharacterClasses
}) => {
  const SUBCLASS_KEYS = Object.freeze(["id", "class", "name", "nameEn", "shortName", "intro", "featureSeq", "features", "table", "tableSeq", "spellcasting"]);
  // 成為施法者（B2）的上限：戲法、準備法術的數量是內建職業的最大值（術士戲法 6、法師準備 25）。
  const SUBCLASS_CASTING_LIMITS = Object.freeze({ cantrips: 6, prepared: 25 });
  const SUBCLASS_CASTING_ABILITIES = Object.freeze(ABILITIES.map(([id]) => id));
  const SUBCLASS_FEATURE_KEYS = Object.freeze(["modeCondition", "optionSetSeq", "state", "stateGrants", "n", "level", "name", "text", "summary", "hint", "hints", "grants", "hideGrantLine", "resource", "actionSeq", "actions", "optionSet",
    "spells", "spellSeq", "spellAbility", "hideSpellLine", "transformation"]);
  // 一般單選的改選時機。綁定護甲另有裝備和休息條件。
  const OPTION_CHANGE_LABELS = Object.freeze({ rest: "短休或長休後", never: "選定後不能改選", longRest: "長休後", levelUp: "升級時", anytime: "隨時" });
  // 子職可以扣的職業資源：key 是職業內容檔的資源 key。次數類一次扣 1，點數池（kind: points）一次扣 1～99。
  // 名稱與種類一律讀職業內容檔（classSubclassResource），這裡只列開放哪幾個。
  const SUBCLASS_CLASS_RESOURCES = Object.freeze({
    barbarian: Object.freeze(["barbarian-rage"]),
    bard: Object.freeze(["bard-inspiration"]),
    cleric: Object.freeze(["cleric-channel-divinity"]),
    druid: Object.freeze(["druid-wild-shape"]),
    fighter: Object.freeze(["fighter-second-wind", "fighter-action-surge"]),
    monk: Object.freeze(["monk-focus-points"]),
    paladin: Object.freeze(["paladin-channel-divinity", "paladin-lay-on-hands"]),
    sorcerer: Object.freeze(["sorcerer-sorcery-points", "sorcerer-innate-sorcery"])
  });

  /** 職業內容檔裡可以給子職按鈕扣的職業資源：{ key, label, points, level }；不開放或找不到時 null。 */
  function classSubclassResource(classId, key, customClass = getCharacterClasses().classById(classId)) {
    if (isUserClassId(classId)) {
      const feature = customClass?.features.find(item => `${subclassFeatureId(customClass, item)}-r` === key);
      return feature?.resource?.shareWithSubclass
        ? { key, label: feature.resource.label || feature.name, points: feature.resource.pool === true, level: feature.level } : null;
    }
    if (!(SUBCLASS_CLASS_RESOURCES[classId] || []).includes(key)) return null;
    const feature = (globalScope.getClassRules?.(classId)?.features || []).find(item => item.resource?.key === key);
    return feature ? { key, label: feature.resource.label || feature.name, points: feature.resource.kind === "points", level: feature.level } : null;
  }
  const classSubclassResources = classId => {
    const custom = getCharacterClasses().classById(classId);
    const keys = custom ? custom.features.map(feature => `${subclassFeatureId(custom, feature)}-r`) : SUBCLASS_CLASS_RESOURCES[classId] || [];
    return keys.map(key => classSubclassResource(classId, key)).filter(Boolean);
  };

  // 一份等級表；不合格回傳 null。
  // 職業本身會不會施法（內容檔的 spellcasting 不是 none）；成為施法者只開給不會施法的職業，法術清單只收會施法的職業。
  const classCastsSpells = classId => {
    const progression = globalScope.getClassRules?.(classId)?.spellcasting;
    return Boolean(progression) && progression !== "none";
  };
  const canBorrowSubclassSpellList = classId => !getCharacterClasses().appliedClassIds.has(classId) && classCastsSpells(classId);
  const castingClassIds = () => Object.keys(getCharacterClasses().classStores().rules || {}).filter(canBorrowSubclassSpellList);
  // 法術清單有沒有戲法：照那個職業的特性表有沒有戲法欄（聖騎士、遊俠沒有）。
  const spellListHasCantrips = classId => Object.hasOwn(globalScope.getClassRules?.(classId)?.progression || {}, "cantrips");

  function normalizeCastingRows(list, min, max, firstLevel, budget) {
    if (!Array.isArray(list) || list.length > MAX_LEVEL - firstLevel + 1) return null;
    const result = [];
    for (const row of list) {
      const extras = takeExtras(row, ["level", "value"], budget);
      if (!extras || !Number.isInteger(row.level) || row.level < firstLevel || row.level > MAX_LEVEL
        || !Number.isInteger(row.value) || row.value < min || row.value > max) return null;
      const previous = result[result.length - 1];
      if (previous && (row.level <= previous.level || row.value < previous.value)) return null;
      result.push({ level: row.level, value: row.value, ...extras });
    }
    return result;
  }

  // 自創主職的準備法術數：逐級的固定數字，或一列公式。首列的等級就是開始施法的等級。公式可用的名稱在讀完整庫後檢查。
  function normalizePreparedRows(list, budget) {
    const formula = Array.isArray(list) && list.length === 1 && formulaAmount(list[0]?.value) ? list[0].value.formula : null;
    if (formula === null) return normalizeCastingRows(list, 1, SUBCLASS_CASTING_LIMITS.prepared, 1, budget);
    const extras = takeExtras(list[0], ["level", "value"], budget);
    return extras && isInt(list[0].level, 1, MAX_LEVEL) ? [{ level: list[0].level, value: { formula }, ...extras }] : null;
  }

  /** 子職的成為施法者設定（見 SUBCLASS_KEYS 上面的說明）；不合格回傳 null（整份拒絕）。 */
  function normalizeSubclassCasting(value, classId, budget, subclassLevel = getCharacterClasses().builtinClassRules(classId)?.subclassLevel) {
    if (!isPlainObject(value) || (!isUserClassId(classId) && classCastsSpells(classId)) || !Number.isInteger(subclassLevel)
      || subclassLevel < 1 || subclassLevel > MAX_LEVEL) return null;
    const extras = takeExtras(value, ["progression", "list", "ability", "cantrips", "prepared"], budget);
    if (!extras || value.progression !== "third") return null;
    if (typeof value.list !== "string" || !canBorrowSubclassSpellList(value.list)) return null;
    if (!SUBCLASS_CASTING_ABILITIES.includes(value.ability)) return null;
    const cantrips = normalizeCastingRows(value.cantrips, 0, SUBCLASS_CASTING_LIMITS.cantrips, subclassLevel, budget);
    const prepared = normalizeCastingRows(value.prepared, 1, SUBCLASS_CASTING_LIMITS.prepared, subclassLevel, budget);
    if (!cantrips || !prepared || prepared[0]?.level !== subclassLevel) return null;
    if (cantrips.length && !spellListHasCantrips(value.list)) return null;
    return { progression: "third", list: value.list, ability: value.ability, cantrips, prepared, ...extras };
  }

  function normalizeSubclassTable(value, tableSeq, budget) {
    if (!Array.isArray(value) || !value.length || value.length > SUBCLASS_LIMITS.tableColumns) return null;
    const numbers = new Set();
    const labels = new Set();
    const table = [];
    for (const column of value) {
      const extras = takeExtras(column, ["n", "label", "kind", "values"], budget);
      if (!extras || !Number.isInteger(column.n) || column.n < 1 || column.n > tableSeq || numbers.has(column.n)) return null;
      numbers.add(column.n);
      if (typeof column.label !== "string" || tableLabelProblem(column.label) || labels.has(column.label)) return null;
      labels.add(column.label);
      if (!Array.isArray(column.values) || !column.values.length || column.values.length > MAX_LEVEL) return null;
      const levels = new Set();
      const values = [];
      for (const entry of column.values) {
        const entryExtras = takeExtras(entry, ["level", "value"], budget);
        if (!entryExtras || !Number.isInteger(entry.level) || entry.level < 1 || entry.level > MAX_LEVEL || levels.has(entry.level) || !parseTableCell(entry.value)) return null;
        levels.add(entry.level);
        values.push({ level: entry.level, value: entry.value, ...entryExtras });
      }
      values.sort((a, b) => a.level - b.level);
      const kind = tableColumnKind(values.map(entry => parseTableCell(entry.value)));
      if (!kind || column.kind !== kind) return null;
      table.push({ n: column.n, label: column.label, kind, values, ...extras });
    }
    return table;
  }

  // 一項能力的次數資源；不合格回傳 null。table 是整理過的等級表（等於某一欄時要是數字欄）。
  function normalizeSubclassResource(value, feature, table, budget) {
    const extras = takeExtras(value, ["uses", "recover", "label", "pool", "restoreUse"], budget);
    if (!extras || !isPlainObject(value.uses) || !isPlainObject(value.recover)) return null;
    const uses = value.uses;
    let normalizedUses = null;
    if (formulaRule(uses)) {
      normalizedUses = { kind: "formula", formula: uses.formula };
    } else if (isCombinedUses(uses.kind)) {
      normalizedUses = normalizeCombinedUses(uses, table);
    } else if (uses.kind === "table") {
      if (Object.keys(uses).length === 2 && table?.some(column => column.n === uses.column && column.kind === "number")) normalizedUses = { kind: "table", column: uses.column };
    } else {
      normalizedUses = normalizeResource({ uses, recover: { short: 0 } }, { left: 0 })?.uses || null;
    }
    if (!normalizedUses) return null;
    const recover = value.recover;
    if (Object.keys(recover).some(key => !["short", "long", "byLevel"].includes(key))
      || (![0, 1, "all"].includes(recover.short) && !formulaAmount(recover.short))
      || (recover.long !== undefined && !formulaAmount(recover.long))) return null;
    const result = { uses: normalizedUses, recover: {
      short: isPlainObject(recover.short) ? { ...recover.short } : recover.short,
      ...(recover.long ? { long: { ...recover.long } } : {})
    } };
    if (value.restoreUse !== undefined) {
      const use = normalizeSubclassUse(value.restoreUse, feature, budget);
      if (value.pool || !use || use.from === "self" || use.maxCost !== undefined) return null;
      result.restoreUse = use;
    }
    if (recover.byLevel !== undefined) {
      if (!Array.isArray(recover.byLevel) || !recover.byLevel.length || recover.byLevel.length > SUBCLASS_LIMITS.recoverStages) return null;
      const stages = [];
      for (const stage of recover.byLevel) {
        const stageExtras = takeExtras(stage, ["level", "short"], budget);
        if (!stageExtras || !Number.isInteger(stage.level) || stage.level <= feature.level || stage.level > MAX_LEVEL || ![0, 1, "all"].includes(stage.short)) return null;
        if (stages.some(other => other.level === stage.level)) return null;
        stages.push({ level: stage.level, short: stage.short, ...stageExtras });
      }
      stages.sort((a, b) => a.level - b.level);
      let previous = recover.short;
      for (const stage of stages) {
        if (stage.short === previous) return null;
        previous = stage.short;
      }
      result.recover.byLevel = stages;
    }
    if (value.label !== undefined) {
      const label = cleanName(value.label);
      if (!label) return null;
      result.label = label;
    }
    if (value.pool !== undefined && value.pool !== true) return null;
    if (value.pool) result.pool = true;
    return { ...result, ...extras };
  }

  function normalizeSubclassUse(use, feature, budget, variable = true) {
    const extras = takeExtras(use, ["from", "n", "key", "cost", ...(variable ? ["maxCost"] : [])], budget);
    if (!extras || !["self", "feature", "class"].includes(use.from)) return null;
    if ((use.from === "feature") !== (use.n !== undefined) || (use.from === "class") !== (use.key !== undefined)) return null;
    if (use.n !== undefined && (!Number.isInteger(use.n) || use.n === feature.n)) return null;
    if (use.key !== undefined && typeof use.key !== "string") return null;
    if (use.cost !== undefined && !isInt(use.cost, 1, SUBCLASS_LIMITS.poolCost)) return null;
    if (variable && use.maxCost !== undefined && (use.cost !== undefined || (!isInt(use.maxCost, 1, SUBCLASS_LIMITS.poolCost) && !formulaAmount(use.maxCost)))) return null;
    return { from: use.from, ...(use.n !== undefined ? { n: use.n } : {}), ...(use.key !== undefined ? { key: use.key } : {}),
      ...(use.cost !== undefined ? { cost: use.cost } : {}),
      ...(variable && use.maxCost !== undefined ? { maxCost: isPlainObject(use.maxCost) ? { ...use.maxCost } : use.maxCost } : {}), ...extras };
  }

  function normalizeFeatureState(value, feature, budget, classState = false) {
    const extras = takeExtras(value, ["label", "start", "endsOn", "blocksCasting", "temporaryHp", "keepOnLongRest", ...(classState ? ["shieldDie"] : [])], budget);
    if (!extras) return null;
    const label = cleanToggleStateLabel(value.label);
    if (!label) return null;
    const normalized = { label };
    if (value.keepOnLongRest !== undefined && typeof value.keepOnLongRest !== "boolean") return null;
    if (value.keepOnLongRest) normalized.keepOnLongRest = true;
    if (value.start !== undefined) {
      const start = value.start;
      if (!isPlainObject(start) || Object.keys(start).length !== 1) return null;
      const use = normalizeSubclassUse(start.use, feature, budget, classState);
      if (!use) return null;
      normalized.start = { use };
    }
    if (classState && value.shieldDie !== undefined) {
      if (![4, 6, 8, 10, 12, 20].includes(value.shieldDie) || !normalized.start?.use.maxCost
        || normalized.start.use.maxCost > 20 || normalized.keepOnLongRest) return null;
      normalized.shieldDie = value.shieldDie;
    } else if (classState && normalized.start?.use.maxCost !== undefined) return null;
    if (value.endsOn !== undefined) {
      const endsOn = value.endsOn;
      if (!Array.isArray(endsOn) || new Set(endsOn).size !== endsOn.length ||
        endsOn.some(reason => !Object.hasOwn(CUSTOM_STATE_ENDS_ON, reason))) return null;
      if (endsOn.length) normalized.endsOn = Object.keys(CUSTOM_STATE_ENDS_ON).filter(reason => endsOn.includes(reason));
    }
    if (value.blocksCasting !== undefined && typeof value.blocksCasting !== "boolean") return null;
    if (value.blocksCasting) normalized.blocksCasting = true;
    if (value.temporaryHp !== undefined) {
      const hp = value.temporaryHp;
      if (!isPlainObject(hp)) return null;
      if (classState && formulaRule(hp)) {
        normalized.temporaryHp = { kind: "formula", formula: hp.formula };
      } else if (hp.kind === "fixed") {
        if (Object.keys(hp).length !== 2 || !Number.isInteger(hp.value) || hp.value < 1 || hp.value > 50) return null;
        normalized.temporaryHp = { kind: hp.kind, value: hp.value };
      } else {
        if (!["classLevel", "level"].includes(hp.kind) || Object.keys(hp).some(key => !["kind", "multiplier"].includes(key)) ||
          (hp.multiplier !== undefined && (!Number.isInteger(hp.multiplier) || hp.multiplier < 1 || hp.multiplier > 5))) return null;
        normalized.temporaryHp = { kind: hp.kind, ...(hp.multiplier > 1 ? { multiplier: hp.multiplier } : {}) };
      }
    }
    return { ...normalized, ...extras };
  }

  // 一項能力的跑團按鈕（扣資源的對照在 normalizeSubclass 整份看完後再查）；不合格回傳 null。
  function normalizeSubclassActions(item, context, budget, stateIds) {
    if (item.actionSeq !== undefined && (!Number.isInteger(item.actionSeq) || item.actionSeq < 1 || item.actionSeq > SUBCLASS_LIMITS.actionSeq)) return null;
    if (!Array.isArray(item.actions) || !item.actions.length || item.actions.length > SUBCLASS_LIMITS.actionsPerFeature) return null;
    const numbers = new Set();
    const actions = [];
    for (const action of item.actions) {
      const extras = takeExtras(action, ["n", "mode", "label", "level", "dice", "use", "while", "resolution", "modeCondition", "upgrades"], budget);
      if (!extras || !Number.isInteger(action.n) || action.n < 1 || action.n > (item.actionSeq ?? 0) || numbers.has(action.n)) return null;
      const resolution = normalizeResolutionField(action);
      if (!resolution) return null;
      numbers.add(action.n);
      const label = cleanName(action.label);
      if (!label || !Object.hasOwn(ACTION_MODES, action.mode) || !Number.isInteger(action.level) || action.level < item.level || action.level > MAX_LEVEL) return null;
      const normalized = { n: action.n, mode: action.mode, label, level: action.level };
      const validDice = dice => parseDiceTemplate(dice, context, action.use?.maxCost !== undefined).ok;
      if (action.dice !== undefined) {
        if (typeof action.dice !== "string" || !validDice(action.dice.trim())) return null;
        normalized.dice = action.dice.trim();
      }
      if (action.use !== undefined) {
        const use = action.use?.from === "spellSlot"
          ? (isPlainObject(action.use) && Object.keys(action.use).length === 2 && isInt(action.use.minLevel, 1, 9)
            ? { from: "spellSlot", minLevel: action.use.minLevel } : null)
          : normalizeSubclassUse(action.use, item, budget);
        if (!use) return null;
        normalized.use = use;
      }
      if (action.while !== undefined) {
        if (!stateIds.has(action.while)) return null;
        normalized.while = action.while;
      }
      copyFeatureCondition(normalized, action);
      const upgrades = normalizeActionUpgrades(action, budget, action.level, validDice, true);
      if (!upgrades) return null;
      actions.push({ ...normalized, ...resolution, ...upgrades, ...extras });
    }
    return actions;
  }

  // 按鈕扣的資源：{ key, label, points, level } 或 null（self：這項能力；feature：同子職另一項有資源的能力；class：開放的職業資源）。
  function subclassActionTarget(subclass, feature, use, customClass) {
    if (!use) return null;
    const ownerResource = owner => owner?.name && owner.resource
      ? { key: `${subclass.id}-f${owner.n}-r`, label: owner.resource.label || owner.name, points: owner.resource.pool === true, level: owner.level } : null;
    if (use.from === "self") return ownerResource(feature);
    if (use.from === "feature") return ownerResource(subclass.features.find(item => item.n === use.n));
    if (use.from === "class") return classSubclassResource(subclass.class, use.key, customClass);
    return null;
  }
  // 驗證、主職編輯衝突與合併改編號共用這三個引用位置。只讀已知欄位，避免把動作的額外資料當成兌換設定。
  function featureResourceUses(feature) {
    return [
      ...(feature.actions || []).map(({ use, level, upgrades }) => ({ use, level, upgrades })),
      { use: feature.state?.start?.use, level: feature.level },
      { use: feature.resource?.restoreUse, level: feature.level, restore: true }
    ];
  }
  // 目標要存在、取得的等級不高於能力或按鈕出現的等級，cost 只用在點數池。
  const subclassActionUseValid = (subclass, feature, action, customClass) => {
    const changesCost = action.upgrades?.some(row => row.cost !== undefined);
    if (!action.use || action.use.from === "spellSlot") return !changesCost;
    if (changesCost && action.use.maxCost !== undefined) return false;
    if (action.use.from === "class" && isUserClassId(subclass.class)) {
      if (CLASS_RESOURCE_KEY_PATTERN.exec(action.use.key)?.[1] !== subclass.class) return false;
      if (customClass === null) return true;
    }
    const target = subclassActionTarget(subclass, feature, action.use, customClass);
    if (!target || target.level > action.level) return false;
    // 兌換必須明示點數成本。未帶 cost 只代表次數換次數，來源類型變更後不能改成扣 1 點。
    if (action.restore) return target.points === (action.use.cost !== undefined);
    return (action.use.cost === undefined && action.use.maxCost === undefined && !changesCost) || target.points;
  };

  // 從清單選 N 項的數量：固定的數字，或照等級表數字欄（那一級的值，往後沿用）；level 是職業等級。還沒有值時 0。
  function optionSetCount(optionSet, table, level, owner) {
    if (optionSet.mode === "single") return 1;
    if (Number.isInteger(optionSet.count)) return optionSet.count;
    if (optionSet.count?.formula) {
      const result = globalScope.UserContent.evaluatePassiveFormula(optionSet.count.formula, owner, { classLevel: level });
      return result.ok ? Math.min(optionSet.items.length, Math.max(0, result.value)) : 0;
    }
    const column = (table || []).find(item => item.n === optionSet.count?.column);
    const value = column && level ? tableValueAt(column, level) : null;
    return Number.isInteger(value) ? value : 0;
  }

  // 一項能力的選項清單；不合格回傳 null。table 是整理過的等級表（數量照數字欄時，能力等級那一級要有 ≥1 的值、最大值不超過項數）。
  function normalizeSubclassOptionSet(value, feature, table, budget, { validateItem = () => true, normalizeTemplate, classChoices = false } = {}) {
    const single = value?.mode === "single";
    const extras = takeExtras(value, ["mode", "changeOn", "count", "itemSeq", "items", "sheet", "sheetLabel"], budget);
    if (!extras || !["single", "learn"].includes(value.mode)) return null;
    // 單選組固定選 1 個、從清單選 N 項固定升級時換：寫了另一種的欄位整份拒絕，不當成不認得的欄位收下。
    if (single ? value.count !== undefined : value.changeOn !== undefined) return null;
    if ((!single || feature.armorMode) && (value.sheet !== undefined || value.sheetLabel !== undefined)) return null;
    if (!Number.isInteger(value.itemSeq) || value.itemSeq < 1 || value.itemSeq > SUBCLASS_LIMITS.itemSeq) return null;
    const [min, max] = single ? SUBCLASS_LIMITS.singleOptions : SUBCLASS_LIMITS.learnOptions;
    if (!Array.isArray(value.items) || value.items.length < min || value.items.length > max) return null;
    const result = { mode: value.mode };
    if (single) {
      if (typeof value.changeOn !== "string" || !Object.hasOwn(OPTION_CHANGE_LABELS, value.changeOn)) return null;
      result.changeOn = value.changeOn;
      if (value.sheet !== undefined) {
        if (typeof value.sheet !== "boolean") return null;
        result.sheet = value.sheet;
      }
      if (value.sheetLabel !== undefined) {
        const label = cleanName(value.sheetLabel);
        if (!label || label.length > 16) return null;
        result.sheetLabel = label;
      }
    } else if (Number.isInteger(value.count)) {
      if (value.count < 1 || value.count > value.items.length) return null;
      result.count = value.count;
    } else if (formulaAmount(value.count)) {
      result.count = { formula: value.count.formula };
    } else {
      const count = value.count;
      if (!isPlainObject(count) || Object.keys(count).length !== 1) return null;
      const column = table.find(item => item.n === count.column && item.kind === "number");
      const atLevel = column ? tableValueAt(column, feature.level) : null;
      if (!column || !Number.isInteger(atLevel) || atLevel < 1 || tableColumnMax(column) > value.items.length) return null;
      result.count = { column: count.column };
    }
    result.itemSeq = value.itemSeq;
    const numbers = new Set();
    result.items = [];
    for (const item of value.items) {
      const itemExtras = takeExtras(item, ["n", "name", "text", "grants", ...(normalizeTemplate ? ["template"] : []),
        ...(classChoices ? ["playerChoice"] : [])], budget);
      if (!itemExtras || !Number.isInteger(item.n) || item.n < 1 || item.n > value.itemSeq || numbers.has(item.n)) return null;
      numbers.add(item.n);
      const name = cleanName(item.name);
      const text = cleanText(item.text, SUBCLASS_LIMITS.optionText);
      if (!name || !text) return null;
      const option = { n: item.n, name, text };
      if (classChoices && item.playerChoice !== undefined) {
        const choice = item.playerChoice;
        if (!single) return null;
        if (choice?.kind === "style" && onlyKeys(choice, ["kind"])) option.playerChoice = { kind: "style" };
        else if (choice?.kind === "cantrips" && onlyKeys(choice, ["kind", "list"])
          && SPELL_CLASS_IDS.includes(choice.list) && spellListHasCantrips(choice.list)) option.playerChoice = { kind: "cantrips", list: choice.list };
        else return null;
      }
      if (item.grants !== undefined) {
        const grants = normalizeGrants(item.grants, budget);
        if (!grants || hasPlayerPickGrant(grants)) return null;
        option.grants = grants;
      }
      if (normalizeTemplate && item.template !== undefined) {
        const template = normalizeTemplate(item.template);
        if (!template) return null;
        option.template = template;
      }
      const normalized = { ...option, ...itemExtras };
      if (!validateItem(normalized)) return null;
      result.items.push(normalized);
    }
    return { ...result, ...extras };
  }
  function featureSpellLimit(feature, max) {
    return feature.modeCondition || (Array.isArray(feature.spells) && feature.spells.some(row => row?.modeCondition)) ? GRANTED_SPELL_MAX.conditionalFeature : max;
  }

  // 條件只讀同一作品內已取得的單選。來源本身不得有條件，避免循環或隱藏的選項仍然生效。
  function validModeLinks(features, budget) {
    const sources = new Map(features.map(feature => [feature.n, feature]));
    return features.every(feature => {
      const valid = (row, level) => {
        const condition = row.modeCondition;
        if (condition === undefined) return true;
        const problem = budget.hintErrors?.get(row);
        if (!onlyKeys(condition, ["feature", "options"]) || !feature.name) return problem?.("", "請用物件指定 feature 和 options，不可加入其他欄位。") ?? false;
        const source = sources.get(condition.feature);
        const ids = condition.options;
        const validSource = source && source !== row && source.level <= level
          && source.modeCondition === undefined && !source.armorMode && source.optionSet?.mode === "single";
        if (!validSource) return problem?.(".feature", "請填入同級或更早取得的單選來源序號 n，專長填 1。來源不能附帶條件或綁定護甲。") ?? false;
        if (!Array.isArray(ids) || !ids.length || ids.length > source.optionSet.items.length
          || new Set(ids).size !== ids.length || !ids.every(n => source.optionSet.items.some(item => item.n === n))) {
          return problem?.(".options", "請用陣列列出該清單中至少一個選項的序號 n，不可重複。") ?? false;
        }
        row.modeCondition = { feature: condition.feature, options: [...ids] };
        return true;
      };
      const validChild = row => valid(row, row.level ?? feature.level);
      return valid(feature, feature.level) && (feature.spells || []).every(validChild) && (feature.actions || []).every(validChild)
        && tabletopHints(feature).every(hint => valid(hint, feature.level));
    });
  }

  function copyFeatureCondition(target, source) {
    if (source.modeCondition !== undefined) target.modeCondition = source.modeCondition;
  }

  // 專長與種族特質沿用同一套單選及永久序號。
  function copySingleOptions(target, source, budget) {
    if (source.optionSet !== undefined) {
      if (source.optionSet?.mode !== "single" || source.optionSetSeq !== undefined) return false;
      const set = normalizeSubclassOptionSet(source.optionSet, source, [], budget);
      if (!set) return false;
      target.optionSet = set;
    } else if (source.optionSetSeq !== undefined) {
      if (!isInt(source.optionSetSeq, 1, SUBCLASS_LIMITS.itemSeq)) return false;
      target.optionSetSeq = source.optionSetSeq;
    }
    return true;
  }

  const optionSetTextLength = optionSet => (optionSet?.items || []).reduce((total, item) => total + item.text.length, 0);

  // 一個自訂子職；已知欄位不合格就回傳 null（匯入整份拒絕）。職業要存在、能力等級要是那個職業的子職能力等級。
  function normalizeSubclass(value, budget = { left: EXTRA_LIMIT }, candidateClasses = null) {
    if (!isPlainObject(value)) return null;
    const extras = normalizeWorkFields(value, [...SUBCLASS_KEYS], budget);
    // 先一起檢查能獨立判斷的欄位，再用合格的職業、能力序號檢查引用。
    const issues = budget.issues || [];
    const problem = (field, message) => issues.push({ field, message });
    if (typeof value.id !== "string" || !SUBCLASS_ID_PATTERN.test(value.id)) invalidWorkId({ issues }, "user-sc-");
    const customClass = isUserClassId(value.class)
      ? (candidateClasses ? candidateClasses.get(value.class) || null : getCharacterClasses().classById(value.class)) : undefined;
    const orphan = customClass === null;
    const levels = customClass?.subclassLevels || (orphan || typeof value.class !== "string" ? [] : getSubclassFeatureLevels(getCharacterClasses().builtinClassRules(value.class)));
    if (!orphan && !levels.length) problem("class", value.class === undefined && value.classId !== undefined
      ? "請把 classId 改為 class，填入所屬職業的 ID。" : "請填入有子職能力等級的職業 ID。");
    const name = cleanItemName(value.name);
    const shortName = cleanShortName(value.shortName);
    if (!name) problem("name", `請填寫子職名稱，最多 ${LIMITS.name} 字。`);
    if (!shortName) problem("shortName", `請填寫子職簡稱，最多 ${SUBCLASS_LIMITS.shortName} 字。`);
    const validSeq = isInt(value.featureSeq, 1, SUBCLASS_LIMITS.featureSeq);
    if (!validSeq) problem("featureSeq", `請填入已用過的最大能力序號，須為 1 至 ${SUBCLASS_LIMITS.featureSeq} 的整數。`);
    if (!Array.isArray(value.features) || !value.features.length || value.features.length > SUBCLASS_LIMITS.features) {
      problem("features", `請用陣列列出 1 至 ${SUBCLASS_LIMITS.features} 項能力。`);
      return null;
    }
    const numbers = new Set();
    const features = [];
    for (const [index, item] of value.features.entries()) {
      const row = `features[${index}]`;
      if (!isPlainObject(item)) {
        problem(row, "請用物件 { } 表示一項能力。");
        continue;
      }
      if (!isInt(item.n, 1, validSeq ? value.featureSeq : SUBCLASS_LIMITS.featureSeq) || numbers.has(item.n)) {
        problem(row + ".n", "請填入不重複的正整數序號，不可大於 featureSeq。");
      }
      numbers.add(item.n);
      if (orphan && !isInt(item.level, 1, MAX_LEVEL)) problem(row + ".level", `請填入 1 至 ${MAX_LEVEL} 的整數。`);
      if (levels.length && !levels.includes(item.level)) problem(row + ".level", `這個職業的子職能力等級可用 ${levels.join("、")}。`);
      const featureName = item.name === "" ? "" : cleanName(item.name);
      if (featureName === null) problem(row + ".name", `請填寫能力名稱，最多 ${LIMITS.name} 字。補充段落請填空字串。`);
      const text = cleanText(item.text, SUBCLASS_LIMITS.featureText);
      if (!text) problem(row + ".text", `請填寫能力說明，最多 ${SUBCLASS_LIMITS.featureText} 字。`);
      features.push({ n: item.n, level: item.level, name: featureName, text });
    }
    if (!extras || issues.length) return null;
    // 等級表（4b）：欄的序號只增不減，次數資源與名稱照欄的 n／欄名查。
    if (value.tableSeq !== undefined && (!Number.isInteger(value.tableSeq) || value.tableSeq < 1 || value.tableSeq > SUBCLASS_LIMITS.tableSeq)) return null;
    let table = [];
    if (value.table !== undefined) {
      table = normalizeSubclassTable(value.table, value.tableSeq ?? 0, budget);
      if (!table) return null;
    }
    const context = subclassNameContext(value.class, table, null);
    const ownStates = value.features.filter(feature => isPlainObject(feature) && feature.state !== undefined);
    if (ownStates.length > CUSTOM_WORK_STATE_MAX) return null;
    const stateIds = new Set([...Object.entries(BUILTIN_TOGGLE_STATES).filter(([, definition]) => definition.classId === value.class).map(([id]) => id),
      ...ownStates.filter(feature => Number.isInteger(feature.n)).map(feature => subclassFeatureId(value, feature))]);
    let total = 0;
    let optionTotal = 0;
    for (const [index, item] of value.features.entries()) {
      const featureExtras = takeExtras(item, [...SUBCLASS_FEATURE_KEYS], budget);
      if (!featureExtras) return null;
      const feature = features[index];
      const supplement = feature.name === "";
      total += feature.text.length;
      const tips = normalizeTabletopHint(item, budget, stateIds, { allowMode: true, prefix: `features[${index}].` });
      // 補充段落沒有標題：不能有跑團提示與給予。
      if (!tips) return null;
      if (supplement && (tips.summary || tips.hint || tips.hints)) {
        budget.onInvalidHint?.(item);
        return invalidField(budget, `features[${index}]`, "補充段落不能設定摘要或跑團提示，請填寫能力名稱或移除提示設定。");
      }
      if (supplement && (item.grants !== undefined || item.stateGrants !== undefined || item.state !== undefined)) return null;
      Object.assign(feature, tips);
      copyFeatureCondition(feature, item);
      if (item.optionSetSeq !== undefined && (item.optionSet !== undefined || !copySingleOptions(feature, item, budget))) return null;
      if (!copyStateGrants(feature, item, stateIds, budget)) return null;
      if (item.state !== undefined) {
        const definition = normalizeFeatureState(item.state, item, budget, true);
        if (!definition) return null;
        feature.state = definition;
      }
      if (item.grants !== undefined) {
        const grants = normalizeGrants(item.grants, budget);
        if (!grants) return null;
        if (Object.keys(grants).length) feature.grants = grants;
      }
      if (item.hideGrantLine !== undefined && typeof item.hideGrantLine !== "boolean") return null;
      if (item.hideGrantLine) feature.hideGrantLine = true;
      // 次數資源與跑團按鈕（4b）：補充段落不能有。
      if (supplement && (item.resource !== undefined || item.actions !== undefined || item.actionSeq !== undefined)) return null;
      if (item.resource !== undefined) {
        const resource = normalizeSubclassResource(item.resource, item, table, budget);
        if (!resource) return null;
        feature.resource = resource;
      }
      if (item.transformation !== undefined) {
        const transformation = globalScope.Transformation?.normalizeFeature(item.transformation, Boolean(feature.resource), feature.name);
        if (supplement || !transformation) return null;
        feature.transformation = transformation;
      }
      if (item.actionSeq !== undefined && item.actions === undefined && (!Number.isInteger(item.actionSeq) || item.actionSeq < 1 || item.actionSeq > SUBCLASS_LIMITS.actionSeq)) return null;
      if (item.actions !== undefined) {
        const actions = normalizeSubclassActions(item, context, budget, stateIds);
        if (!actions) return null;
        feature.actions = actions;
      }
      if (item.actionSeq !== undefined) feature.actionSeq = item.actionSeq;
      // 選項清單（4c）：補充段落不能有。
      if (item.optionSet !== undefined) {
        if (supplement) return null;
        const optionSet = normalizeSubclassOptionSet(item.optionSet, item, table, budget);
        if (!optionSet) return null;
        optionTotal += optionSetTextLength(optionSet);
        feature.optionSet = optionSet;
      }
      // 子職法術（5b）：補充段落不能有；取得等級是職業等級，不低於能力的等級。
      if (supplement && (item.spells !== undefined || item.spellSeq !== undefined || item.spellAbility !== undefined)) return null;
      const granted = normalizeGrantedSpells(item, budget, featureSpellLimit(item, GRANTED_SPELL_MAX.subclass), item.level, true);
      if (!granted) return null;
      Object.assign(feature, granted);
      Object.assign(feature, featureExtras);
    }
    if (!validModeLinks(features, budget) || total > SUBCLASS_LIMITS.subclassText || optionTotal > SUBCLASS_LIMITS.optionTextTotal) return null;
    let intro = "";
    if (value.intro !== undefined) {
      intro = cleanText(value.intro, SUBCLASS_LIMITS.intro);
      if (!intro) return null;
    }
    let spellcasting = null;
    if (value.spellcasting !== undefined) {
      if (customClass && customClass.spellcasting.progression !== "none") return null;
      const subclassLevel = orphan ? value.spellcasting?.prepared?.[0]?.level : levels[0];
      spellcasting = normalizeSubclassCasting(value.spellcasting, value.class, budget, subclassLevel);
      if (!spellcasting) return null;
    }
    const subclass = { id: value.id, class: value.class, name, shortName, ...(intro ? { intro } : {}), featureSeq: value.featureSeq, features,
      ...(table.length ? { table } : {}), ...(value.tableSeq !== undefined ? { tableSeq: value.tableSeq } : {}), ...(spellcasting ? { spellcasting } : {}), ...extras };
    // 按鈕扣的資源要對得上（同子職的另一項能力、開放的職業資源），整份看完才查；合計最多 30 個按鈕。
    if (features.reduce((count, feature) => count + (feature.actions?.length || 0), 0) > SUBCLASS_LIMITS.actionsPerSubclass) return null;
    if (features.some(feature => featureResourceUses(feature).some(action => !subclassActionUseValid(subclass, feature, action, customClass)))) return null;
    return subclass;
  }

  // 自創主職使用與內建職業相同的職業骨架，能力、表欄與按鈕的編號則沿用自創子職格式。
  function normalizeClassProficiencies(value) {
    if (!onlyKeys(value, ["weapons", "armor", "tools"])) return null;
    const result = {};
    if (value.weapons !== undefined) {
      const weapons = value.weapons;
      if (!onlyKeys(weapons, ["categories", "martialWithProperty", "items"])) return null;
      result.weapons = {};
      for (const [key, allowed] of [["categories", ["simple", "martial"]], ["martialWithProperty", ["輕型", "靈巧"]]]) {
        if (weapons[key] === undefined) continue;
        const list = normalizeIdList(weapons[key], allowed);
        if (!list) return null;
        result.weapons[key] = list;
      }
      if (weapons.items !== undefined) {
        // 職業要能單獨分享，指名武器只收內建品名。
        const items = normalizeEquipmentItems(weapons.items, weaponDefinitionNames());
        if (!items || items.some(isUserItemId)) return null;
        result.weapons.items = items;
      }
    }
    if (value.armor !== undefined) {
      if (!Array.isArray(value.armor)) return null;
      const armor = value.armor.length ? normalizeIdList(value.armor, Object.keys(ARMOR_TRAINING)) : [];
      if (!armor) return null;
      result.armor = armor;
    }
    if (value.tools !== undefined) {
      const tools = value.tools;
      if (!onlyKeys(tools, ["fixed", "chooseFrom", "count"])) return null;
      if (tools.fixed !== undefined) {
        const names = [].concat(tools.fixed);
        if (Object.keys(tools).length !== 1 || !names.length || names.length > 3
          || new Set(names).size !== names.length || !names.every(isKnownTool)) return null;
        result.tools = { fixed: names.length === 1 ? names[0] : names };
      } else {
        const groups = globalScope.ToolProficiencyCatalog?.groups || [];
        const chooseFrom = normalizeIdList(tools.chooseFrom, groups.map(group => group.id));
        if (!chooseFrom || !Number.isInteger(tools.count) || tools.count < 1 || tools.count > 6) return null;
        result.tools = { chooseFrom, count: tools.count };
      }
    }
    return result;
  }

  const CLASS_KEYS = Object.freeze(["id", "name", "nameEn", "intro", "shortName", "hitDie", "primaryAbility", "saves", "skills", "proficiencies", "multiclass",
    "subclassLevels", "spellcasting", "featureSeq", "features", "tableSeq", "table", "equipment"]);
  const CLASS_FEATURE_KEYS = Object.freeze(["modeCondition", "n", "level", "name", "text", "summary", "hint", "hints", "resource", "actionSeq", "actions", "extraAttack", "optionSet", "optionSetSeq", "crafting", "alchemy",
    "spells", "spellSeq", "spellAbility", "hideSpellLine", "feat", "grants", "hideGrantLine", "state", "stateGrants", "attunementLimit", "chargeConversion", "spellStorage", "spellbook", "armorMode", "deployable", "dyingRescue", "transformation"]);
  const CLASS_FEAT_TYPES = Object.freeze(featTypes());
  const CLASS_ATTUNEMENT_LIMITS = Object.freeze([4, 5, 6]);
  const CLASS_DYING_RESCUE_MAX_ITEMS = 3;
  const CLASS_DYING_RESCUE_MAX_HP = 20;
  const CLASS_CHARGE_CONVERSION_BANKS = Object.freeze({ ordinary: "一般法術位", pact: "契約法術位", either: "兩種皆可" });
  const CLASS_ALCHEMY_BANKS = Object.freeze({ none: "關閉指定調製", ...CLASS_CHARGE_CONVERSION_BANKS });
  const CLASS_CHARGE_CONVERSION_MAX_LEVEL = 9;
  const CLASS_CHARGE_CONVERSION_MAX_AMOUNT = 10;
  const CLASS_SPELL_STORAGE_TARGETS = Object.freeze({ crafted: "本職業製作的成品", weaponOrFocus: "武器或施法法器" });
  const CLASS_SPELL_STORAGE_CASTING_TIMES = Object.freeze({ action: "動作", any: "不限" });
  const CLASS_SPELL_STORAGE_MAX_USES = 99;
  const CLASS_ARMOR_MODE_TARGETS = Object.freeze({ worn: "已穿戴的護甲", crafted: "本職業製作且已穿戴的護甲" });
  const CLASS_ENTITY_EXPIRY = Object.freeze({ longRest: "長休時撤除", keep: "保留" });
  const CLASS_ENTITY_COMMAND_MODES = Object.freeze({ action: "動作", bonus: "附贈動作", reaction: "反應" });
  const CLASS_ENTITY_KINDS = Object.freeze({ turret: "部署砲台", companion: "召喚夥伴" });
  const CLASS_COMPANION_GROWTH = Object.freeze({ template: "使用模板數值", proficiency: "加上角色的熟練加值" });
  const CLASS_COMPANION_MAX_HP_PER_LEVEL = 20;
  const CLASS_COMPANION_MAX_COMMAND_USES = 99;
  const CLASS_ENTITY_MAX = 3;
  const CLASS_ENTITY_MAX_COST = SUBCLASS_LIMITS.poolCost;
  const validClassEntityCreature = id => {
    if (typeof id !== "string") return false;
    // 作品只存引用。即使本機暫缺自創生物或 MM 包，也要能匯入與重存職業。
    if (isUserCreatureId(id) || globalScope.BestiaryCatalog?.isMMId?.(id)) return true;
    const row = globalScope.BestiaryCatalog?.getRow?.(id);
    return Boolean(row && !row.user && !row.summon);
  };

  function normalizeClassDeployable(value, resource) {
    const companion = value?.kind === "companion";
    if (!onlyKeys(value, ["kind", "creatureId", "limit", "expiry", "deployCost", "commandMode", "commandCost", ...(companion ? ["growth"] : [])])) return null;
    const { kind, creatureId, limit, expiry, deployCost, commandMode, commandCost } = value;
    const maxCost = resource?.pool ? CLASS_ENTITY_MAX_COST : resource ? 1 : 0;
    if (typeof kind !== "string" || !Object.hasOwn(CLASS_ENTITY_KINDS, kind) || !validClassEntityCreature(creatureId) || !isInt(limit, 1, CLASS_ENTITY_MAX)
      || typeof expiry !== "string" || !Object.hasOwn(CLASS_ENTITY_EXPIRY, expiry)
      || typeof commandMode !== "string" || !Object.hasOwn(CLASS_ENTITY_COMMAND_MODES, commandMode)
      || !isInt(deployCost, 0, maxCost) || !isInt(commandCost, 0, maxCost)) return null;
    const deployable = { kind, creatureId, limit, expiry, deployCost, commandMode, commandCost };
    if (companion) {
      const growth = value.growth;
      if (!onlyKeys(growth, ["hpPerLevel", "armor", "attack", "commandUses"])) return null;
      const { hpPerLevel, armor, attack, commandUses } = growth;
      if (!isInt(hpPerLevel, 0, CLASS_COMPANION_MAX_HP_PER_LEVEL)
        || typeof armor !== "string" || !Object.hasOwn(CLASS_COMPANION_GROWTH, armor)
        || typeof attack !== "string" || !Object.hasOwn(CLASS_COMPANION_GROWTH, attack)
        || (Object.hasOwn(growth, "commandUses") && !isInt(commandUses, 1, CLASS_COMPANION_MAX_COMMAND_USES))) return null;
      deployable.growth = { hpPerLevel, armor, attack, ...(commandUses === undefined ? {} : { commandUses }) };
    }
    return deployable;
  }
  const CLASS_UNSUPPORTED_FEATURE_KEYS = Object.freeze(SUBCLASS_FEATURE_KEYS.filter(key => !CLASS_FEATURE_KEYS.includes(key)));
  const CLASS_OPTION_UNSUPPORTED_KEYS = Object.freeze([...CLASS_FEATURE_KEYS, ...CLASS_UNSUPPORTED_FEATURE_KEYS,
    "effects", "use", "cost", "prereq"].filter(key => !["n", "name", "text", "grants"].includes(key)));
  const classFeatureAllowsGrant = key => key !== "abilityIncrease" && key !== "tools"
    && !GRANT_ITEMS[key]?.druidSubclassOnly && !GRANT_ITEMS[key]?.stateOnly && !GRANT_ITEMS[key]?.itemOnly;
  const classOptionAllowsGrant = key => classFeatureAllowsGrant(key) && !CLASS_OPTION_UNSUPPORTED_KEYS.includes(key);
  const hasMisplacedClassOptionRules = option => [...CLASS_OPTION_UNSUPPORTED_KEYS, ...GRANT_KEYS].some(key => option?.[key] !== undefined);
  const validateClassOptionItem = item => !hasMisplacedClassOptionRules(item)
    && Object.entries(item.grants || {}).every(([key, value]) => classOptionAllowsGrant(key) && !(GRANT_KEYS.includes(key) && isPickGrant(value)));
  const CLASS_ABILITIES = Object.freeze(ABILITIES.map(([, label]) => label));
  const CLASS_CASTING_PROGRESSIONS = Object.freeze({ none: "不施法", half: "半施法", full: "全施法" });
  const CLASS_SPELL_SLOT_SOURCE = Object.freeze({ half: "paladin", full: "wizard" });
  const classCanCast = record => Boolean(record && record.spellcasting.progression !== "none");

  function classEquipmentRuleIsFixed(rule) {
    // 可攜的房規範本不能要求另一台裝置也安裝本機 DMG。
    return Boolean(rule && rule.source !== "dmg" && (!rule.base || rule.base.fixed) && !rule.options?.length && rule.equipmentName !== "法術卷軸");
  }

  function getClassEquipmentChoices() {
    const items = (globalScope.Inventory?.getCatalog?.() || []).filter(item => !item.generic && item.id !== "法術卷軸");
    const magic = (globalScope.MagicItemCatalog?.getAll?.({ includeUser: true }) || []).filter(classEquipmentRuleIsFixed);
    return [...items.map(item => ({ kind: "gear", id: item.id, label: item.label || item.id })),
      ...magic.map(item => ({ kind: "magic", id: item.id, label: globalScope.MagicItemCatalog.getShownName(item.name, { plain: true }) }))];
  }

  function getClassEquipmentItemLabel(item) {
    if (item.kind === "gear") return globalScope.Inventory?.getCatalogItem?.(item.id)?.label || item.id;
    const rule = globalScope.MagicItemCatalog?.get?.(item.id);
    return rule ? globalScope.MagicItemCatalog.getShownName(rule.name, { plain: true }) : "找不到的自創物品";
  }

  const CLASS_CRAFTING_MAX = 20;
  const CLASS_CRAFTING_EXPIRY = Object.freeze({ nextLongRest: "下次長休時消失", keep: "長休不移除" });
  const isFixedCraftingGear = item => Boolean(item && !item.generic && !item.pack && item.id !== "法術卷軸");

  function getClassCraftingChoices() {
    return getClassEquipmentChoices().filter(item => item.kind !== "gear" || isFixedCraftingGear(globalScope.Inventory?.getCatalogItem?.(item.id)));
  }

  function normalizeClassCraftingTemplate(value) {
    if (!onlyKeys(value, ["kind", "id"]) || typeof value.id !== "string") return null;
    if (value.kind === "gear") {
      if (!isFixedCraftingGear(globalScope.Inventory?.getCatalogItem?.(value.id))) return null;
    } else if (value.kind !== "magic" || (!isUserItemId(value.id) && !classEquipmentRuleIsFixed(globalScope.MagicItemCatalog?.get?.(value.id)))) {
      return null;
    }
    return { kind: value.kind, id: value.id };
  }

  function classCraftingTemplates(record) {
    return record.features.flatMap(feature => (feature.optionSet?.items || []).flatMap(item => item.template ? [item.template] : []));
  }

  function normalizeClassEquipment(value) {
    if (!onlyKeys(value, ["A", "B"]) || !onlyKeys(value.A, ["items", "gold"]) || !onlyKeys(value.B, ["gold"])) return null;
    const inventory = globalScope.Inventory;
    const validGold = gold => Number.isSafeInteger(gold) && gold >= 0 && Number.isSafeInteger(gold * CoreRules.currency.rates.gp);
    const { items, gold } = value.A;
    if (!validGold(gold) || !validGold(value.B.gold) || value.B.gold < 1 || !Array.isArray(items) || !items.length
      || items.length > (inventory?.LIMITS?.items || 300)) return null;
    for (const item of items) {
      if (!onlyKeys(item, ["kind", "id", "quantity"]) || typeof item.id !== "string"
        || !isInt(item.quantity, 1, inventory?.LIMITS?.quantity || 9999)) return null;
      if (item.kind === "gear") {
        const entry = inventory?.getCatalogItem?.(item.id);
        if (!entry || entry.generic || item.id === "法術卷軸") return null;
      } else if (item.kind !== "magic" || (!isUserItemId(item.id) && !classEquipmentRuleIsFixed(globalScope.MagicItemCatalog?.get?.(item.id)))) {
        return null;
      }
    }
    return { A: { items: items.map(({ kind, id, quantity }) => ({ kind, id, quantity })), gold }, B: { gold: value.B.gold } };
  }

  function normalizeClassCasting(value, budget) {
    if (!isPlainObject(value) || !Object.hasOwn(CLASS_CASTING_PROGRESSIONS, value.progression)) return null;
    if (value.progression === "none") return onlyKeys(value, ["progression"]) ? { progression: "none" } : null;
    const extras = takeExtras(value, ["progression", "ability", "list", "spells", "cantrips", "prepared"], budget);
    if (!extras || !SUBCLASS_CASTING_ABILITIES.includes(value.ability)) return null;
    if (value.list !== undefined && !SPELL_CLASS_IDS.includes(value.list)) return null;
    const spells = value.spells;
    if (spells !== undefined && (!Array.isArray(spells) || spells.length > CLASS_LIMITS.spellList || new Set(spells).size !== spells.length
      || spells.some(id => typeof id !== "string" || !CLASS_OPTION_SPELL_ID_PATTERN.test(id) || DANGEROUS_KEYS.has(id)
        || globalScope.SpellCatalog?.getReferenceSpell?.(id)?.playable === false))) return null;
    const cantrips = normalizeCastingRows(value.cantrips, 0, SUBCLASS_CASTING_LIMITS.cantrips, 1, budget);
    const prepared = normalizePreparedRows(value.prepared, budget);
    if (!cantrips || !prepared?.length) return null;
    if (cantrips.some(row => row.value > 0 && row.level < prepared[0].level)) {
      return invalidField(budget, "spellcasting.cantrips", "戲法不能早於開始施法的等級，請核對 prepared 第一列的 level。");
    }
    return { progression: value.progression, ability: value.ability, ...(value.list ? { list: value.list } : {}),
      ...(spells !== undefined ? { spells: [...spells] } : {}), cantrips, prepared, ...extras };
  }

  function normalizeClass(value, budget = { left: EXTRA_LIMIT }) {
    const extras = normalizeWorkFields(value, CLASS_KEYS, budget);
    if (!extras) return null;
    if (!isUserClassId(value.id)) return invalidWorkId(budget, "user-cl-");
    if (getCharacterClasses().builtinClassRules(value.id)) return invalidField(budget, "id", "請使用不同於內建職業的編號。");
    if (![6, 8, 10, 12].includes(value.hitDie)) return invalidField(budget, "hitDie", "請填入生命骰面數 6、8、10 或 12。");
    const equipment = value.equipment === undefined ? null : normalizeClassEquipment(value.equipment);
    if (value.equipment !== undefined && !equipment) return null;
    const intro = cleanText(value.intro, CLASS_LIMITS.intro);
    if (value.intro !== undefined && !intro) return null;
    const name = cleanItemName(value.name);
    if (!name) return invalidField(budget, "name", `請填寫職業名稱，最多 ${LIMITS.name} 字。`);
    if (!onlyKeys(value.shortName, ["medium", "narrow", "pdf"])) return invalidField(budget, "shortName", "請用物件指定 medium、narrow 和 pdf 三種簡稱。");
    const shortName = Object.fromEntries(["medium", "narrow", "pdf"].map(key => [key, cleanShortName(value.shortName[key])]));
    if (Object.values(shortName).some(label => !label)) return invalidField(budget, "shortName", `請填寫 medium、narrow 和 pdf，每個簡稱最多 ${SUBCLASS_LIMITS.shortName} 字。`);
    if (!onlyKeys(value.primaryAbility, ["all", "any"]) || Object.keys(value.primaryAbility).length !== 1) return null;
    const [[requirement, baseAbilities]] = Object.entries(value.primaryAbility);
    const abilities = normalizeIdList(baseAbilities, CLASS_ABILITIES);
    const saves = normalizeIdList(value.saves, CLASS_ABILITIES);
    if (!abilities || saves?.length !== 2) return null;
    if (!onlyKeys(value.skills, ["choose", "from"]) || !Number.isInteger(value.skills.choose) || value.skills.choose < 1 || value.skills.choose > 4) return null;
    const skillsFrom = value.skills.from === "any" ? "any" : normalizeIdList(value.skills.from, skillNames());
    if (!skillsFrom || (Array.isArray(skillsFrom) && value.skills.choose > skillsFrom.length)) return null;
    const proficiencies = normalizeClassProficiencies(value.proficiencies);
    if (!proficiencies || !onlyKeys(value.multiclass, ["proficiencies", "skills"])) return null;
    const multiclassProficiencies = value.multiclass.proficiencies === undefined ? null : normalizeClassProficiencies(value.multiclass.proficiencies);
    if (value.multiclass.proficiencies !== undefined && !multiclassProficiencies) return null;
    const multiclassSkills = value.multiclass.skills;
    if (multiclassSkills !== undefined && (!Number.isInteger(multiclassSkills) || multiclassSkills < 1
      || multiclassSkills > value.skills.choose)) return null;
    const levels = value.subclassLevels;
    if (!Array.isArray(levels) || levels.length > MAX_LEVEL
      || levels.some((level, index) => !Number.isInteger(level) || level < 1 || level > MAX_LEVEL || (index > 0 && level <= levels[index - 1]))) return null;
    const spellcasting = normalizeClassCasting(value.spellcasting, budget);
    if (!spellcasting) return null;
    if (!Number.isInteger(value.featureSeq) || value.featureSeq < 0 || value.featureSeq > SUBCLASS_LIMITS.featureSeq
      || !Array.isArray(value.features) || value.features.length > CLASS_LIMITS.features) return null;
    if (value.tableSeq !== undefined && (!Number.isInteger(value.tableSeq) || value.tableSeq < 1 || value.tableSeq > SUBCLASS_LIMITS.tableSeq)) return null;
    const table = value.table === undefined ? [] : normalizeSubclassTable(value.table, value.tableSeq ?? 0, budget);
    if (!table) return null;
    const context = subclassNameContext(value.id, table, null);
    const ownStates = value.features.filter(feature => isPlainObject(feature) && feature.state !== undefined);
    if (ownStates.length > CUSTOM_WORK_STATE_MAX) return null;
    const stateIds = new Set(ownStates.filter(feature => Number.isInteger(feature.n)).map(feature => subclassFeatureId(value, feature)));
    const features = [];
    const numbers = new Set();
    let optionTotal = 0;
    for (const [index, source] of value.features.entries()) {
      const featureExtras = takeExtras(source, CLASS_FEATURE_KEYS, budget);
      if (!featureExtras || CLASS_UNSUPPORTED_FEATURE_KEYS.some(key => source[key] !== undefined)
        || !Number.isInteger(source.n) || source.n < 1 || source.n > value.featureSeq || numbers.has(source.n)
        || !Number.isInteger(source.level) || source.level < 1 || source.level > MAX_LEVEL) return null;
      numbers.add(source.n);
      const featureName = cleanName(source.name);
      const text = cleanText(source.text, CLASS_LIMITS.featureText);
      const tips = normalizeTabletopHint(source, budget, stateIds, { allowMode: true, prefix: `features[${index}].` });
      if (!featureName || !text || !tips) return null;
      const feature = { n: source.n, level: source.level, name: featureName, text, ...tips, ...featureExtras };
      copyFeatureCondition(feature, source);
      if (!copyStateGrants(feature, source, stateIds, budget)) return null;
      if (source.state !== undefined) {
        const definition = normalizeFeatureState(source.state, feature, budget, true);
        if (!definition || definition.start?.use.from === "class") return null;
        feature.state = definition;
      }
      if (source.grants !== undefined) {
        const grants = normalizeGrants(source.grants, budget);
        if (!grants || !Object.keys(grants).every(classFeatureAllowsGrant)
          || (grants.weapons?.items || []).some(isUserItemId) || (grants.armorItems || []).some(isUserItemId)) return null;
        feature.grants = grants;
      }
      if (source.hideGrantLine !== undefined && typeof source.hideGrantLine !== "boolean") return null;
      if (source.hideGrantLine) feature.hideGrantLine = true;
      if (source.feat !== undefined) {
        const types = normalizeIdList([].concat(source.feat), CLASS_FEAT_TYPES);
        if (!types) return null;
        // 單一類別沿用舊格式，多個類別共用一格。
        feature.feat = types.length === 1 ? types[0] : types;
      }
      if (source.resource !== undefined) {
        if (source.resource?.shareWithSubclass !== undefined && source.resource.shareWithSubclass !== true) return null;
        const resource = normalizeSubclassResource(source.resource, feature, table, budget);
        if (!resource || resource.restoreUse?.from === "class") return null;
        feature.resource = resource;
      }
      if (source.deployable !== undefined) {
        const deployable = normalizeClassDeployable(source.deployable, feature.resource);
        if (!deployable) return null;
        feature.deployable = deployable;
      }
      if (source.transformation !== undefined) {
        const transformation = globalScope.Transformation?.normalizeFeature(source.transformation, Boolean(feature.resource), featureName);
        if (!transformation) return null;
        feature.transformation = transformation;
      }
      if (source.actionSeq !== undefined) {
        if (!Number.isInteger(source.actionSeq) || source.actionSeq < 1 || source.actionSeq > SUBCLASS_LIMITS.actionSeq) return null;
        feature.actionSeq = source.actionSeq;
      }
      if (source.actions !== undefined) {
        const actions = normalizeSubclassActions(source, context, budget, stateIds);
        if (!actions || actions.some(action => action.use?.from === "class")) return null;
        feature.actions = actions;
      }
      if (source.extraAttack !== undefined) {
        const attack = source.extraAttack;
        if (!onlyKeys(attack, ["attacks"]) || ![2, 3, 4].includes(attack.attacks)) return null;
        feature.extraAttack = { attacks: attack.attacks };
      }
      if (source.attunementLimit !== undefined) {
        if (!CLASS_ATTUNEMENT_LIMITS.includes(source.attunementLimit)) return null;
        feature.attunementLimit = source.attunementLimit;
      }
      if (source.chargeConversion !== undefined) {
        const conversion = source.chargeConversion;
        if (!onlyKeys(conversion, ["bank", "minLevel", "amount"]) || typeof conversion.bank !== "string"
          || !Object.hasOwn(CLASS_CHARGE_CONVERSION_BANKS, conversion.bank)
          || !isInt(conversion.minLevel, 1, CLASS_CHARGE_CONVERSION_MAX_LEVEL)
          || !isInt(conversion.amount, 1, CLASS_CHARGE_CONVERSION_MAX_AMOUNT)) return null;
        const { bank, minLevel, amount } = conversion;
        feature.chargeConversion = { bank, minLevel, amount };
      }
      if (source.spellStorage !== undefined) {
        const storage = source.spellStorage;
        if (!onlyKeys(storage, ["target", "maxLevel", "castingTime", "uses"])
          || typeof storage.target !== "string" || !Object.hasOwn(CLASS_SPELL_STORAGE_TARGETS, storage.target)
          || typeof storage.castingTime !== "string" || !Object.hasOwn(CLASS_SPELL_STORAGE_CASTING_TIMES, storage.castingTime)
          || !isInt(storage.maxLevel, 1, SPELL_LEVEL_MAX) || !isInt(storage.uses, 1, CLASS_SPELL_STORAGE_MAX_USES)) return null;
        const { target, maxLevel, castingTime, uses } = storage;
        feature.spellStorage = { target, maxLevel, castingTime, uses };
      }
      if (source.spellbook !== undefined) {
        const book = source.spellbook;
        const name = cleanName(book?.name);
        if (!onlyKeys(book, ["name", "list"]) || !name || name === "法術書"
          || (book.list !== "self" && !SPELL_CLASS_IDS.includes(book.list))) return null;
        feature.spellbook = { name, list: book.list };
      }
      if (source.dyingRescue !== undefined) {
        const rescue = source.dyingRescue;
        if (!onlyKeys(rescue, ["items", "hp"]) || !isInt(rescue.items, 1, CLASS_DYING_RESCUE_MAX_ITEMS)
          || !isInt(rescue.hp, 1, CLASS_DYING_RESCUE_MAX_HP)) return null;
        feature.dyingRescue = { items: rescue.items, hp: rescue.hp };
      }
      if (source.optionSet !== undefined) {
        const optionSet = normalizeSubclassOptionSet(source.optionSet, feature, table, budget, {
          validateItem: validateClassOptionItem, normalizeTemplate: normalizeClassCraftingTemplate, classChoices: true
        });
        if (!optionSet || source.optionSetSeq !== undefined || optionSet.grants !== undefined || hasMisplacedClassOptionRules(optionSet)) return null;
        if (source.armorMode && (optionSet.items.some(item => item.playerChoice) || optionSet.sheet !== undefined || optionSet.sheetLabel !== undefined || !["rest", "longRest", "never"].includes(optionSet.changeOn))) return null;
        feature.optionSet = optionSet;
        optionTotal += optionSetTextLength(optionSet);
      } else if (source.optionSetSeq !== undefined) {
        // 清單整份移除後仍記住已發出的序號，重建時舊角色的選擇不會指到新選項。
        if (!Number.isInteger(source.optionSetSeq) || source.optionSetSeq < 1 || source.optionSetSeq > SUBCLASS_LIMITS.itemSeq) return null;
        feature.optionSetSeq = source.optionSetSeq;
      }
      const hasTemplate = feature.optionSet?.items.some(item => item.template) === true;
      if (source.armorMode !== undefined) {
        const { armorMode } = source;
        if (!onlyKeys(armorMode, ["target"]) || typeof armorMode.target !== "string" || !Object.hasOwn(CLASS_ARMOR_MODE_TARGETS, armorMode.target)
          || feature.optionSet?.mode !== "single" || hasTemplate) return null;
        feature.armorMode = { target: armorMode.target };
      }
      if (source.optionSet?.template !== undefined || hasTemplate !== (source.crafting !== undefined)) return null;
      if (hasTemplate) {
        const { crafting } = source;
        if (!onlyKeys(crafting, ["limit", "expiry"]) || !isInt(crafting.limit, 1, CLASS_CRAFTING_MAX)
          || typeof crafting.expiry !== "string" || !Object.hasOwn(CLASS_CRAFTING_EXPIRY, crafting.expiry)) return null;
        feature.crafting = { limit: crafting.limit, expiry: crafting.expiry };
      }
      if (source.alchemy !== undefined) {
        const alchemy = source.alchemy;
        const selected = alchemy?.bank !== "none";
        if (!feature.crafting || !onlyKeys(alchemy, selected ? ["bank", "minLevel"] : ["bank"])
          || typeof alchemy.bank !== "string" || !Object.hasOwn(CLASS_ALCHEMY_BANKS, alchemy.bank)
          || (selected && !isInt(alchemy.minLevel, 1, SPELL_LEVEL_MAX))) return null;
        feature.alchemy = selected ? { bank: alchemy.bank, minLevel: alchemy.minLevel } : { bank: "none" };
      }
      const granted = normalizeGrantedSpells(source, budget, featureSpellLimit(source, GRANTED_SPELL_MAX.class), feature.level, true);
      if (!granted || granted.spells?.some(row => row.spell && globalScope.SpellCatalog?.getReferenceSpell?.(row.spell)?.playable === false)) return null;
      Object.assign(feature, granted);
      features.push(feature);
    }
    const record = { id: value.id, name, ...(intro ? { intro } : {}), shortName, hitDie: value.hitDie, primaryAbility: { [requirement]: abilities }, saves,
      skills: { choose: value.skills.choose, from: skillsFrom }, proficiencies,
      multiclass: { ...(multiclassProficiencies ? { proficiencies: multiclassProficiencies } : {}), ...(multiclassSkills ? { skills: multiclassSkills } : {}) },
      subclassLevels: [...levels], spellcasting, featureSeq: value.featureSeq, features, ...(equipment ? { equipment } : {}),
      ...(table.length ? { table } : {}), ...(value.tableSeq !== undefined ? { tableSeq: value.tableSeq } : {}), ...extras };
    if (!validModeLinks(features, budget) || optionTotal > SUBCLASS_LIMITS.optionTextTotal || features.reduce((count, feature) => count + feature.text.length, 0) > CLASS_LIMITS.text
      || features.some(feature => featureResourceUses(feature).some(action => !subclassActionUseValid(record, feature, action)))) return null;
    return record;
  }

  // 子職能力等級（規劃 4.1）：該職業的 subclassLevel 加上預設子職各能力的等級（例如戰士 3／7／10／15／18）。
  function subclassFeatureLevels(classId) {
    return getSubclassFeatureLevels(globalScope.getClassRules?.(classId));
  }
  function getSubclassFeatureLevels(rules) {
    if (!rules || !Array.isArray(rules.subclasses)) return [];
    if (Array.isArray(rules.subclassLevels)) return [...rules.subclassLevels];
    const base = rules.subclasses.find(subclass => subclass.id === rules.defaultSubclass) || rules.subclasses.find(subclass => subclass.source !== "user");
    return [...new Set([rules.subclassLevel, ...(base?.features || []).map(feature => feature.level)].filter(Number.isInteger))].sort((a, b) => a - b);
  }

  return Object.freeze({
    SUBCLASS_KEYS, SUBCLASS_CASTING_LIMITS, SUBCLASS_CASTING_ABILITIES, SUBCLASS_FEATURE_KEYS,
    validModeLinks, copySingleOptions, OPTION_CHANGE_LABELS, SUBCLASS_CLASS_RESOURCES, classSubclassResource, classSubclassResources,
    classCastsSpells, castingClassIds, spellListHasCantrips, normalizeSubclassTable, normalizeSubclassResource,
    normalizeFeatureState, subclassActionTarget, featureResourceUses, subclassActionUseValid, optionSetCount, normalizeSubclass,
    CLASS_FEAT_TYPES, CLASS_ATTUNEMENT_LIMITS, CLASS_DYING_RESCUE_MAX_ITEMS, CLASS_DYING_RESCUE_MAX_HP,
    CLASS_CHARGE_CONVERSION_BANKS, CLASS_ALCHEMY_BANKS, CLASS_CHARGE_CONVERSION_MAX_LEVEL,
    CLASS_CHARGE_CONVERSION_MAX_AMOUNT, CLASS_SPELL_STORAGE_TARGETS, CLASS_SPELL_STORAGE_CASTING_TIMES,
    CLASS_SPELL_STORAGE_MAX_USES, CLASS_ARMOR_MODE_TARGETS, CLASS_ENTITY_EXPIRY, CLASS_ENTITY_COMMAND_MODES,
    CLASS_ENTITY_KINDS, CLASS_COMPANION_GROWTH, CLASS_COMPANION_MAX_HP_PER_LEVEL, CLASS_COMPANION_MAX_COMMAND_USES,
    CLASS_ENTITY_MAX, CLASS_ENTITY_MAX_COST, classFeatureAllowsGrant, classOptionAllowsGrant, CLASS_ABILITIES,
    CLASS_CASTING_PROGRESSIONS, CLASS_SPELL_SLOT_SOURCE, classCanCast, classEquipmentRuleIsFixed,
    getClassEquipmentChoices, getClassEquipmentItemLabel, CLASS_CRAFTING_MAX, CLASS_CRAFTING_EXPIRY,
    isFixedCraftingGear, getClassCraftingChoices, classCraftingTemplates, normalizeClass, subclassFeatureLevels
  });
};
