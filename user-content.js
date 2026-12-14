/**
 * 自訂內容（全域 UserContent）：玩家自己寫的專長與自創法術，之後的自訂子職、種族、物品、背景也接在同一份資料。
 *
 * - 角色用作品 ID 引用裝置共用的 IndexedDB 房規庫。單張角色備份帶完整相依作品（getBackupDependencies），
 *   分享快照只帶角色當下用到的資料（getShareState）。舊版搬遷及分享初始化仍經 dndStorage。
 * - 內容庫包含專長、職業、子職、種族、法術、物品、背景、職業選項、生物與選項庫。頂層不認得的種類原樣保存。
 *   舊版本先經 LIBRARY_MIGRATIONS 轉換再驗證。
 *   version 比程式認得的新、或驗證不過時「讀不懂就不寫」：不寫入、不重掛，各編輯視窗停用，提示重新整理頁面。
 * - 選單「角色資料」區的「自創房規資料庫」總覽（openLibraryOverview）是所有自訂內容的唯一入口：各類的新增、編輯，以及「從 JSON 檔加入」。
 * - 編輯從交易重讀作品並等待提交，再更新目前分頁。其他分頁收到通知後重讀、驗證並重掛。
 *   分享頁的內容庫只留在頁面記憶體，分享模式鎖定後不能寫。
 * - 自創法術（spells，沿用已上線的 ID 前綴 custom-spell-）經 SpellCatalog.setUserSpells() 掛進法術目錄，和內建法術走同一條選擇路；
 *   編輯視窗與刪除確認在 tabletop-custom-spells.js（TabletopCustomSpells），寫入經這裡的 saveSpell()／removeSpell()。
 * - apply()／load() 把內容庫轉成和內容檔建置產物相同的形狀，掛進 featRules／featText（先拿下上一次掛的，再掛新的），
 *   選單、資格、跑團按鈕、PDF 等既有讀取路徑都不用另寫一套。自訂專長的 ID 是 user-feat- 加 8 碼，
 *   內建內容不得使用 user- 開頭的 ID（建置檢查，見 tools/build.js）。
 * - 使用者的文字只用 DOM API 組成 HTML（textContent、createElement），不放進 innerHTML。
 * - 頂層只宣告，不碰 DOM；編輯視窗在玩家按按鈕時才建立。index.html 以 defer 載入，排在產生檔與 character-rules.js 之後；
 *   頁面啟動時、還原角色之前由 index.html 呼叫 load()。
 */
// 只處理版本與逐版轉換。所有步驟成功後，才交由內容庫驗證各類作品。
const UserLibraryFormat = (() => {
  "use strict";

  const VERSION = 7;
  // 內容庫的版本轉換（比照 index.html 的 CHARACTER_STATE_MIGRATIONS）：LIBRARY_MIGRATIONS[n] 把第 n 版轉成第 n+1 版，
  // 回傳新物件、不改傳入的資料；轉完才驗證。VERSION 加 1 時一定要補上一版到這一版的轉換：JSON 備份與分享連結會一直帶著舊版本。
  const LIBRARY_MIGRATIONS = Object.freeze({
    1: library => ({ classes: [], ...library }),
    2: library => ({ ...library }),
    3: library => ({ ...library }),
    4: library => ({ ...library }),
    // 多個固定職業工具與多骰攻擊加值需要新版讀取端，舊作品可原樣沿用。
    5: library => ({ ...library }),
    6: library => ({ ...library })
  });

  // 一般物件（JSON 物件）：原型是 null 或某個 realm 的 Object.prototype（原型的原型是 null），不收陣列與類別實例。
  const isPlainObject = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || Object.getPrototypeOf(prototype) === null;
  };

  function inspect(value, validate, targetVersion = VERSION, migrations = LIBRARY_MIGRATIONS) {
    const invalid = { status: "invalid", library: null };
    if (!isPlainObject(value) || !Number.isInteger(value.version) || value.version < 1) return invalid;
    if (value.version > targetVersion) return { status: "newer", library: null };
    let current = value;
    for (let version = value.version; version < targetVersion; version += 1) {
      const migrate = migrations[version];
      if (typeof migrate !== "function") return invalid;
      let next;
      try { next = migrate(current); } catch (_error) { return invalid; }
      if (!isPlainObject(next)) return invalid;
      current = { ...next, version: version + 1 };
    }
    return validate(current);
  }

  return Object.freeze({ VERSION, LIBRARY_MIGRATIONS, isPlainObject, inspect });
})();

(function attachUserContent(globalScope) {
  "use strict";

  const { VERSION, isPlainObject } = UserLibraryFormat;
  const LIBRARY_KEY = "dnd.userContentLibrary.v1";
  const INSTALL_GUIDE_SEEN_KEY = "dnd.userLibraryInstallGuideSeen.v1";

  const STATUS_TEXT = Object.freeze({
    newer: Object.freeze({ title: "自創房規資料庫是較新版本的網站存的", toast: "自創房規資料庫是較新版本的網站存的，請重新整理頁面。" }),
    invalid: Object.freeze({ title: "自創房規資料庫的資料無法讀取",
      toast: "自創房規資料庫的資料無法讀取，請重新整理頁面。若重新整理後仍出現這則訊息，可以在「清除紀錄」時勾選「同時刪除自創房規資料庫」。" })
  });
  // 編輯視窗頂端黃框的內文（標題是 STATUS_TEXT 的 title）。
  const EDITOR_UNREADABLE_TEXT = Object.freeze({
    newer: "這個頁面無法讀取較新版本網站存的資料，因此目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。",
    invalid: "因此目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。若重新整理後仍出現這則訊息，可以在「清除紀錄」時勾選「同時刪除自創房規資料庫」。"
  });
  const statusMessage = status => workspaceOptions && status === "invalid"
    ? "自創房規資料庫的資料無法讀取，請重新整理頁面後再試。" : STATUS_TEXT[status].toast;
  const unreadableEditorMessage = status => workspaceOptions && status === "invalid"
    ? "目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。" : EDITOR_UNREADABLE_TEXT[status];

  // 讀不懂的提示 toast（同一時間最多一個）。
  const STATUS_TOAST_VARIANT = "user-library-status";
  const dismissStatusToast = () => globalScope.AppDialog?.dismissToasts?.({ variant: STATUS_TOAST_VARIANT });

  const kinds = createUserContentKinds({ format: UserLibraryFormat });
  const {
    KINDS, KIND_LABELS, LIMITS, ADD_LIMITS, DELETE_RESTORE_TEXT, MAX_LEVEL, FEAT_ID_PATTERN, FEAT_KEYS,
    EXTRA_LIMIT, RESOURCE_MAX_USES, RESOURCE_SHORT_RECOVERY, combinedUsesKinds, isCombinedUses, ABILITIES,
    ABILITY_LABELS, ACTION_MODES, CONTROL_CHARS, SPELL_LIMITS, SPELL_EDIT_DESCRIPTION, SPELL_ID_PATTERN,
    SPELL_CLASS_LABELS, SPELL_CLASS_IDS, SPELL_LEVEL_LABELS, SPELL_SCHOOL_IDS, SPELL_OPTIONS,
    SPELL_CASTING_TIME_IDS, SPELL_KEYS, emptyLibrary, EMPTY_LIBRARY, SUBCLASS_LIMITS, CLASS_RESOURCE_KEY_PATTERN,
    CLASS_LIMITS, isUserClassId, RACE_LIMITS, RACE_TRAIT_ID_PATTERN, RACE_KEYS, RACE_TRAIT_KEYS, RACE_TRAIT_LEVELS,
    RACE_SIZES, RACE_SPEEDS, RACE_DARKVISION, RACE_SHORT_RECOVERY, isUserRaceId, BACKGROUND_LIMITS,
    BACKGROUND_KEYS, BACKGROUND_TOOL_GROUPS, BACKGROUND_SPELL_LISTS, BACKGROUND_GOLD_B, isUserBackgroundId,
    CLASS_OPTION_LIMITS, CLASS_OPTION_ADD_LIMITS, CLASS_OPTION_KINDS, CLASS_OPTION_LISTS, CLASS_OPTION_KEYS,
    CLASS_OPTION_SPELL_USES, CLASS_OPTION_SPELL_ID_PATTERN, GRANTED_SPELL_USES, GRANTED_SPELL_USE_SHORT,
    GRANTED_SPELL_MAX, GRANTED_SPELL_ROW_KEYS, grantUsesSlotsByDefault, SPELL_PICK_KEYS,
    SPELL_ABILITY_DEFAULT_CHOICES, SPELL_PICK_GROUP_PATTERN, SPELL_ABILITY_PICK_KEY, OPTION_LIBRARY_LIMITS,
    LIBRARY_OPTION_ID_PATTERN, LIBRARY_PICK_ID_PATTERN, OPTION_LIBRARY_ATTACH_KINDS, OPTION_LIBRARY_ATTACH_LABELS,
    OPTION_LIBRARY_KEYS, LIBRARY_OPTION_KEYS, isOptionLibraryId, OFFICIAL_LIBRARY_NAMES, rawKindLimit,
    libraryKinds, kindLabel, topLevelExtrasOf, hasContent, rawItemId, itemId, itemName, IMPLEMENTED_KINDS,
    READ_COUNT_LIMITS, subclassFeatureId, SUBCLASS_FEATURE_ID_PATTERN, USER_CLASS_FEATURE_ID_PATTERN,
    USER_CLASS_OPTION_ID_PATTERN, isClassPickSource, isUserSubclassId, isUserClassOptionId, isUserSpellId,
    CREATURE_LIMITS, CREATURE_ENTRY_ID_PATTERN, isUserCreatureId, ITEM_LIMITS, ITEM_KINDS, isUserItemId,
    EDITABLE_KINDS, KIND_LIMITS, KIND_ADD_LABELS, KIND_EMPTY_TEXT, KIND_LIMIT_NOUNS, KIND_NEW_CHOICES,
    OVERVIEW_KINDS, KIND_COUNT_UNITS, CLASS_OPTION_ADD_BUTTONS
  } = kinds;

  // 多個模組共用的目前值。換庫與還原角色會替換物件，取用時才讀取。
  const session = {
    // 記憶體裡的內容庫（目前掛上的那一份）。讀不懂時（libraryStatus 不是 ok）照舊用這一份，不寫入。
    state: EMPTY_LIBRARY
  };

  const common = createUserValidateCommon({ globalScope, format: UserLibraryFormat, kinds });
  const {
    WEAPON_CATEGORIES, WEAPON_GRANT_KEYS, WITH_PROPERTY_CATEGORIES, WITH_PROPERTY_MAX, EQUIPMENT_ITEM_MAX,
    weaponProperties, featTypes, cleanName, nameBase, cleanItemName, TEXT_CONTROL_CHARS, TEXT_CONTROL_CHARS_GLOBAL,
    cleanText, ARMOR_TRAINING, ARMOR_GRANTS, sortedAbilities, isAbilityList, PREREQUISITE_KINDS,
    PREREQUISITE_MODES, PREREQUISITE_MAX, SPELL_LEVEL_MAX, skillNames, damageTypes, classIds, spellClassIds,
    damageLabel, classLabel, abilityIds, languageOptions, LANGUAGE_NAME_LIMITS, listLanguageForName,
    specialArmorNames, equipmentItemLabel, cleanToggleStateLabel, HINT_PANELS, USER_PICK_STALE_SUFFIX,
    cleanShortName, copyState, extrasOf, isInt, onlyKeys, isIntIn
  } = common;
  const grants = createUserValidateGrants({ globalScope, format: UserLibraryFormat, kinds, common });
  const {
    COUNT_GRANTS, PROFICIENCY_GRANT_MAX, UNARMED_STRIKE_DICE, UNARMED_DAMAGE_TYPES, UNARMED_DAMAGE_LABELS,
    UNARMED_ABILITIES, advantageTargets, GRANT_ITEMS, PICK_KEYS, PICK_LABELS, grantValueLabel, FEET_MIN, FEET_MAX,
    isFeet, DEATH_SAVE_MINIMUM, WILD_SHAPE_CRS, WILD_SHAPE_DIVISORS, isWildShapeCrValue, wildShapeCrText,
    MOVEMENT_MODES, MOVEMENT_KEYS, BONUS_VALUE_MAX, BONUS_CONDITIONS, BONUS_CONDITION_LABELS, SPEED_BONUS,
    UNARMORED_AC_BASE, AC_MINIMUM_BASE, HIT_POINT_BONUS, MEDIUM_ARMOR_DEX_MAX, ABILITY_SCORE_EFFECT,
    HEALING_BONUS_DICE, ATTACK_DAMAGE_DICE, SPELL_BONUS_LABELS, SPELL_BONUS_PARTS, normalizeBonusGrant,
    BONUS_GRANT_KEYS, ATTACK_BONUS_WEAPON_LABELS, ATTACK_BONUS_SUMMARY_LABELS, bonusValueText, bonusNotes,
    BUILTIN_TOGGLE_STATES, STATE_GRANT_KEYS, WILD_SHAPE_STATE_GRANT_KEYS, STATE_GRANT_MAX, CUSTOM_WORK_STATE_MAX,
    CUSTOM_STATE_ENDS_ON, stateEffectSources, normalizeGrants, GRANT_KEYS, isPickGrant, pickOptions, fixedPart,
    cleanPicks, resolveGrants, fillGrantNames, isSpellPickKey, normalizeGrantedSpells
  } = grants;
  const templates = createUserContentTemplates({ globalScope, format: UserLibraryFormat, kinds, common, grants });
  const {
    DICE_TEMPLATE_MAX_LENGTH, DICE_TOTAL_LIMIT, DICE_TEMPLATE_NAMES, DICE_ABILITY_NAMES, isDiceValue,
    diceValueText, DICE_MESSAGES, toHalfWidth, parseDiceTemplate, signedNumber, plainNumber, resolveDiceTemplate,
    describeSkippedDice, textNameInfo, nameInfo, describeUserText, substituteUserText, classOptionNameContext,
    parseTableCell, tableColumnKind, tableValueAt, tableColumnMax, tableLabelProblem, characterClassLevel,
    subclassNameContext, contextForSubclass
  } = templates;
  const classValidation = createUserValidateClasses({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates,
    getCharacterClasses: () => ({ classById, builtinClassRules, appliedClassIds, classStores })
  });
  const {
    SUBCLASS_KEYS, SUBCLASS_CASTING_LIMITS, SUBCLASS_CASTING_ABILITIES, SUBCLASS_FEATURE_KEYS,
    OPTION_CHANGE_LABELS, classSubclassResource, classSubclassResources, classCastsSpells, castingClassIds,
    spellListHasCantrips, subclassActionTarget, subclassActionUseValid, optionSetCount, normalizeSubclass,
    CLASS_FEAT_TYPES, CLASS_ATTUNEMENT_LIMITS, CLASS_DYING_RESCUE_MAX_ITEMS, CLASS_DYING_RESCUE_MAX_HP,
    CLASS_CHARGE_CONVERSION_BANKS, CLASS_ALCHEMY_BANKS, CLASS_CHARGE_CONVERSION_MAX_LEVEL,
    CLASS_CHARGE_CONVERSION_MAX_AMOUNT, CLASS_SPELL_STORAGE_TARGETS, CLASS_SPELL_STORAGE_CASTING_TIMES,
    CLASS_SPELL_STORAGE_MAX_USES, CLASS_ARMOR_MODE_TARGETS, CLASS_ENTITY_EXPIRY, CLASS_ENTITY_COMMAND_MODES,
    CLASS_ENTITY_KINDS, CLASS_COMPANION_GROWTH, CLASS_COMPANION_MAX_HP_PER_LEVEL, CLASS_COMPANION_MAX_COMMAND_USES,
    CLASS_ENTITY_MAX, CLASS_ENTITY_MAX_COST, classFeatureAllowsGrant, classOptionAllowsGrant, CLASS_ABILITIES,
    CLASS_CASTING_PROGRESSIONS, CLASS_SPELL_SLOT_SOURCE, classCanCast, classEquipmentRuleIsFixed,
    getClassEquipmentChoices, getClassEquipmentItemLabel, CLASS_CRAFTING_MAX, CLASS_CRAFTING_EXPIRY,
    isFixedCraftingGear, getClassCraftingChoices, classCraftingTemplates, normalizeClass, subclassFeatureLevels
  } = classValidation;
  const creatureValidation = createUserValidateCreatures({ globalScope, session, format: UserLibraryFormat, kinds, common, grants, templates });
  const {
    CREATURE_SECTIONS, CREATURE_ENTRY_KINDS, CREATURE_KEYS, CREATURE_ENTRY_KEYS, CREATURE_COMMON_EXCLUDED,
    CREATURE_SPEEDS, CREATURE_SENSES, CREATURE_DICE_PATTERN, CREATURE_DEFENSES, MISSING_CREATURE_TEXT,
    creatureLabels, bestiaryNames, creatureDiceAverage, isCreatureFeet, normalizeCreatureUses, normalizeCreature,
    creatureTextTotal, creatureNameProblem
  } = creatureValidation;
  const itemValidation = createUserValidateItems({ globalScope, format: UserLibraryFormat, kinds, common, grants });
  const {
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
  } = itemValidation;
  const validation = createUserValidateLibrary({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates, classValidation, creatureValidation,
    itemValidation, getCharacterClasses: () => ({ classById }), getCatalogs: () => ({ toItemRule })
  });
  const {
    CHOICE_KINDS, CHOICE_GROUPS_MAX, CHOICE_ITEMS_MIN, CHOICE_ITEMS_MAX, CHOICE_SPELL_COUNT_MAX,
    CHOICE_CLASS_COUNT_MAX, isChoiceLabelAllowed, normalizeChoices, choiceOptions, cleanRaceName, raceActionTarget,
    normalizeRace, cleanBackgroundName, normalizeBackground, normalizeClassOption, normalizeOptionLibrary,
    normalizeFeat, isBuiltInFeatName, featTextLength, isBuiltInSpellName, spellClassesInOrder, normalizeSpell,
    optionLibraryClassReferenceProblem, inspectLibrary, normalizeLibrary
  } = validation;
  const ids = createUserContentIds({ globalScope, session, kinds, getCharacterClasses: () => ({ builtinClassEntries }) });
  const {
    createWorkId, createClassId, createFeatId, createSpellId, createSubclassId, createRaceId, createBackgroundId,
    createClassOptionId, createCreatureId, createItemId
  } = ids;

  let libraryStatus = "ok";
  let workspaceOptions = null;
  let workspaceLibrary = null;
  let workspaceRevision;
  let workspaceReadRequest = 0;
  let statusNotified = false;
  // 分享模式鎖定後（ShareReadonly.activate），內容庫的寫入 API 一律拒絕。
  let writesLocked = false;
  let watchingStorage = false;
  // 目前開著的編輯視窗與「自創房規資料庫」總覽（其他分頁改了內容庫、或內容庫變成讀不懂時通知它們）。
  let activeEditor = null;
  let activeOverview = null;
  // 目前掛在 featRules／featText 上的自訂專長 ID（拿下時用）。
  let appliedFeatIds = [];
  let overviewOpen = false;
  let installGuideShownInPage = false;
  // 角色勾的自訂職業選項（__userClassOptions，4d）與生效清單的快取（見「自訂職業選項」一節）。
  let classOptionPicks = { invocations: [], metamagic: [] };
  let classOptionCache = null;
  // 選項庫（21.37）：角色勾的（__userClassOptions.libraries）與每個庫在角色身上的狀態快取（見 libraryState）。
  let libraryPicks = {};
  let libraryStateCache = null;

  function readResolutionField(editor, flag) {
    try {
      const resolution = editor.read();
      return resolution === undefined ? {} : { resolution };
    } catch (error) {
      editor.element.open = true;
      flag(error.message, editor.element.querySelector("select, input"), false, "結算步驟");
      return {};
    }
  }

  const classById = id => session.state.classes.find(item => item.id === id) || null;
  const builtinClassEntries = () => Object.entries(classStores().rules || {}).filter(([id]) => !appliedClassIds.has(id));
  const builtinClassRules = id => appliedClassIds.has(id) ? null : globalScope.getClassRules?.(id);

  // 編輯視窗打的字 → 存的值（全形先換半形、D 換成 d、骰數的 0 開頭拿掉）；空白是 ""，看不懂回傳 null。
  function tableCellFromInput(text) {
    const source = toHalfWidth(String(text ?? "")).replace(/\s+/gu, "").toLowerCase();
    if (!source) return "";
    if (/^[0-9]{1,3}$/u.test(source)) return Number(source);
    const match = /^([0-9]{0,3})d([0-9]{1,3})$/u.exec(source);
    if (!match) return null;
    return match[1] ? `${Number(match[1])}d${Number(match[2])}` : `d${Number(match[2])}`;
  }

  // 自創法術的標頭各項顯示字串（法術詳情、PDF 的 header 讀法和內建法術相同）。
  function spellHeaderText(spell) {
    const castingTime = spell.castingTime === "custom" ? spell.castingTimeText : SPELL_OPTIONS.castingTimes[spell.castingTime];
    const range = spell.rangeType === "custom" ? spell.rangeText : spell.rangeType === "emanation"
      ? `自身（半徑 ${spell.rangeFeet} 呎發散）` : SPELL_OPTIONS.ranges[spell.rangeType];
    const duration = spell.duration === "custom" ? spell.durationText : SPELL_OPTIONS.durations[spell.duration];
    const components = [["verbal", "V"], ["somatic", "S"], ["material", "M"]].filter(([key]) => spell[key]).map(([, label]) => label).join("、") || "無";
    return { school: spell.school, castingTime: [castingTime, ...(spell.ritual ? ["儀式"] : [])].join("／"), range, components,
      ...(spell.material ? { material: spell.materials } : {}), duration: `${spell.concentration ? "專注，" : ""}${duration}` };
  }

  // 掛進法術目錄的形狀（SpellCatalog.setUserSpells）：desc 是標頭加條列的純文字（和內建法術的網站版同形狀，顯示時一律當文字）。
  // 敘述裡的數值填空名稱換成角色卡的文字（「感知調整值」）：搜尋、全職業法術查詢等只讀目錄的地方和角色卡一致；跑團的詳情讀作品本身、另外填數字。
  function toCatalogSpell(spell) {
    const header = spellHeaderText(spell);
    return {
      spellId: spell.spellId, nameZh: spell.nameZh, nameEn: spell.nameEn, level: spell.level, school: SPELL_SCHOOL_IDS[spell.school],
      classes: spell.classes.filter(id => SPELL_CLASS_IDS.includes(id) || classCanCast(classById(id))),
      noClassList: spell.classes.length === 0,
      header: { ...header, castingTimes: SPELL_CASTING_TIME_IDS[spell.castingTime] ? [SPELL_CASTING_TIME_IDS[spell.castingTime]] : [],
        concentration: spell.concentration, ritual: spell.ritual, hasMaterial: spell.material },
      desc: [`學派: ${header.school}`, `施法時間: ${header.castingTime}`, `射程: ${header.range}`, `成分: ${header.components}`,
        ...(spell.material ? [`材料: ${spell.materials}`] : []), `持續時間: ${header.duration}`, "",
        ...spell.description.split("\n").filter(line => line.trim()).map(line => `- ${describeUserText(line)}`)].join("\n")
    };
  }

  // 職業清單的顯示：只有八個內建施法職業全勾時寫「全部施法職業」，另有自創職業則列出名稱。
  const spellClassText = classes => !classes.length ? "不加入任何職業的法術表" : classes.length === SPELL_CLASS_IDS.length && classes.every(id => SPELL_CLASS_IDS.includes(id)) ? "全部施法職業"
    : classes.map(id => SPELL_CLASS_LABELS[id] || classById(id)?.name || "找不到的自創職業").join("、");

  const getSpellClassOptions = () => [
    ...Object.entries(SPELL_CLASS_LABELS).map(([id, name]) => ({ id, name, source: "builtin" })),
    ...session.state.classes.filter(classCanCast).map(({ id, name }) => ({ id, name, source: "user" }))
  ];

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
      const target = index % 2 ? parent.appendChild(document.createElement("strong")) : parent;
      if (globalScope.RuleReferences) globalScope.RuleReferences.appendText(target, part);
      else target.appendChild(document.createTextNode(part));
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
    if (condition.kind === "feat") return `具專長「${featReferenceName(condition.feat)}」`;
    if (condition.kind === "martialWeapons") return "具軍用武器熟練";
    return "此版本無法辨識的條件";
  }

  // 先決條件「已有某專長」指到的專長名稱：自訂專長看內容庫、內建專長是 ID 本身；找不到時寫「找不到的自訂專長」。
  function featReferenceName(id) {
    const own = session.state.feats.find(feat => feat.id === id);
    if (own) return own.name;
    const rules = globalScope.getFeatRules?.(id);
    if (rules && rules.source !== "user") return id;
    return MISSING_FEAT_REFERENCE;
  }
  const MISSING_FEAT_REFERENCE = "找不到的自創專長";

  function prerequisiteText(feat) {
    if (feat.type === "style") return "需具備職業特性「戰鬥風格」";
    const minLevel = globalScope.getFeatTypeMinLevel?.(feat.type) || 1;
    const prerequisite = feat.prerequisite;
    const condition = prerequisite ? prerequisite.conditions.map(conditionText).join(prerequisite.mode === "any" ? " 或 " : " 且 ") : "";
    return [minLevel > 1 ? `${minLevel} 級以上` : "", condition].filter(Boolean).join("；");
  }

  // 「給予」的文字：編輯視窗每一行收起時的摘要、角色卡專長說明的「給予：」一行共用（短寫，項目之間用「；」）。
  // picksList：這一格（或這個專長每一格）選的值；玩家選的項目有選時寫選的值，還沒選時寫「從哪些擇幾」。
  const CHINESE_COUNTS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const countWord = count => CHINESE_COUNTS[count] || String(count);
  // 「智力或感知擇一」「力量、敏捷、體質擇二」「任選一項」。
  function chooseText(key, value, unit = "項") {
    const universe = GRANT_ITEMS[key].universe().filter(id => !value.fixed?.includes(id));
    const from = value.from && value.from.length < universe.length ? value.from : null;
    if (!from) return `任選${countWord(value.choose)}${unit}`;
    const names = from.map(item => grantValueLabel(key, item));
    return `${names.join(value.choose === 1 && names.length === 2 ? "或" : "、")}擇${countWord(value.choose)}`;
  }

  /**
   * 一項給予的文字（key 是 GRANT_ITEMS 的鍵；武器一項看 weapons、improvisedWeapons、weaponMastery 三個鍵）。沒有這一項時是空字串。
   * 開頭一律是編輯視窗的項目名稱（「豁免熟練：」「傷害抗性：」）。
   * abilityMax：屬性+1 的上限（傳奇恩惠 30，其他 20，見 abilityMaxForType）。
   * compact（角色卡）：玩家選的只寫固定的值加上選好的值，還沒選的寫「另外選 N 項」，不列可選範圍；
   * 沒有 compact（編輯視窗的摘要）：寫出可選範圍（「體質，另外智力或感知擇一」）。
   * item（自訂物品的效果）：攻擊加值寫「這件武器」。
   */
  function grantItemText(key, grants, picksList = [], { abilityMax = 20, compact = false, item = false, stateGrants = false } = {}) {
    const value = grants?.[key];
    const names = list => list.map(item => grantValueLabel(key, item)).join("、");
    // 語言：自己寫的名稱（languageNames）接在固定的語言後面。
    const extra = key === "languages" && Array.isArray(grants?.languageNames) ? grants.languageNames : [];
    const namesWithExtra = list => [...list.map(item => grantValueLabel(key, item)), ...extra].join("、");
    const picked = () => [...new Set(picksList.flatMap(picks => cleanPicks(grants, picks)[key] || []))];
    const label = GRANT_ITEMS[key].label;
    if (key === "weapons") {
      const weapons = grants?.weapons || {};
      const parts = [...(weapons.categories || []).map(id => WEAPON_CATEGORIES[id]),
        ...(grants?.improvisedWeapons && !weapons.categories?.includes("improvised") ? ["臨時武器"] : []),
        ...(weapons.items || []).map(equipmentItemLabel),
        ...(weapons.withProperty || []).map(group => `${group.categories.map(id => WITH_PROPERTY_CATEGORIES[id]).join("或")}武器中有${group.properties
          .map(id => weaponProperties().find(([property]) => property === id)?.[1] || id).join("或")}的`)];
      if (grants?.weaponMastery) parts.push(`精通 ${grants.weaponMastery} 種`);
      return parts.length ? `${label}：${parts.join("、")}` : "";
    }
    if (key === "armor") {
      const parts = [...(grants?.armor || []).map(id => ARMOR_GRANTS[id]), ...(grants?.armorItems || []).map(equipmentItemLabel)];
      return parts.length ? `${label}：${parts.join("、")}` : "";
    }
    if (value === undefined) return extra.length ? `${label}：${extra.join("、")}` : "";
    if (key === "abilityIncrease") {
      const all = !value.from || value.from.length === ABILITIES.length;
      return `${label}：${all ? `任選${countWord(value.choose)}項` : chooseText(key, value)}（${value.choose > 1 ? "各 +1，" : ""}最高 ${abilityMax}）`;
    }
    if (key === "tools") return `${label}：任選${countWord(value)}項（自己填）`;
    if (key === "acFinal") return `${label}：${value}`;
    if (key === "hitDieHealingBonus") return `短休時，每顆生命骰額外恢復 ${value} HP`;
    if (key === "hitDieMaximum") return label;
    if (key === "darkvision") return `${label}：${value} 呎`;
    if (key === "deathSaveMinimum") return `${label}：原骰 ${value - 1} 以下算 ${value}`;
    if (key === "wildShapeMaxCr") return isWildShapeCrValue(value) ? `${label}：${wildShapeCrText(value)}` : "";
    if (key === "acMinimum") {
      const modifier = value.ability ? `＋${ABILITY_LABELS[value.ability]}調整值` : "";
      return `${label}：${value.base}${modifier}${value.wildShapeOnly ? "（荒野形態中）" : ""}`;
    }
    if (key === "wildShapeAc") return label + "：" + value.base + "＋" + ABILITY_LABELS[value.ability] + "調整值";
    if (key === "wildShapeTempHp") return label + "：德魯伊等級 × " + value.multiplier;
    if (key === "wildShapeCasting") return label + "：可以施法";
    if (key === "movement") return `${label}：${movementText(value)}`;
    // B 層固定加值：「AC 加值：+1（穿著護甲時）」「無甲 AC：10＋敏捷＋感知（沒穿護甲時）」「最大 HP：每級 +2」。
    if (key === "acBonus" || key === "speedBonus") {
      const notes = bonusNotes(value, value.condition);
      const amount = key === "speedBonus" ? `+${value.value} 呎` : bonusValueText(value.value);
      return `${label}：${amount}${notes.length ? `（${notes.join("，")}）` : ""}`;
    }
    if (key === "unarmoredAc") {
      const formula = value.ability ? `10＋敏捷＋${ABILITY_LABELS[value.ability] || value.ability}` : `${value.base}＋敏捷`;
      return `${label}：${formula}（${BONUS_CONDITION_LABELS[value.condition] || ""}）`;
    }
    if (key === "mediumArmorDexMax") return `${label}：中甲的敏捷最多 +${value}`;
    if (key === "hitPoints") return `${label}：${value.perLevel ? `每級 +${value.perLevel}` : `固定 +${value.fixed}`}`;
    // 7b：「豁免加值：全部豁免 +魅力調整值（至少 +1）」「檢定加值：察覺、求生 +2」「攻擊加值：近戰武器：命中 +1、傷害 +1」「法術加值：法術命中 +1、法術 DC +1」。
    if (key === "saveBonus" || key === "checkBonus" || key === "initiativeBonus") {
      const notes = bonusNotes(value);
      const range = key === "saveBonus" ? (value.saves ? `${value.saves.map(id => ABILITY_LABELS[id] || id).join("、")}豁免` : "全部豁免")
        : key === "checkBonus" ? (value.skills ? value.skills.join("、") : "所有屬性檢定") : "";
      return `${label}：${range ? `${range} ` : ""}${bonusValueText(value.value)}${notes.length ? `（${notes.join("，")}）` : ""}`;
    }
    if (key === "attackBonus") {
      const minimum = ["attack", "damage"].some(name => isPlainObject(value[name]) && value[name].minimum === 1);
      const parts = [["attack", "命中"], ["damage", "傷害"]].filter(([name]) => value[name] !== undefined).map(([name, text]) => `${text} ${bonusValueText(value[name])}`);
      if (item && value.extraDamage) parts.push(`額外 ${value.extraDamage.dice} ${value.extraDamage.type === "weapon" ? "武器傷害" : damageLabel(value.extraDamage.type)}`);
      // 自訂物品（item）的攻擊加值只加在這一件武器。
      const weapons = value.weapons === "meleeWeapon" ? "近戰武器（不含徒手）" : ATTACK_BONUS_SUMMARY_LABELS[value.weapons || ""];
      const range = item ? "這件武器" : weapons + (stateGrants && value.ability ? "／使用" + ABILITY_LABELS[value.ability] : "");
      return `${label}：${range}：${parts.join("、")}${minimum ? "（至少 +1）" : ""}`;
    }
    if (key === "spellBonus") {
      const parts = SPELL_BONUS_PARTS.filter(name => value[name]).map(name => `${SPELL_BONUS_LABELS[name]} +${value[name]}`);
      return `${label}：${parts.join("、")}`;
    }
    // 7c 自訂物品：「屬性值：力量設為 19」「屬性值：力量 +2（最高 22）」。
    if (key === "abilityScore") {
      const ability = ABILITY_LABELS[value.ability] || value.ability;
      return `${label}：${value.set ? `${ability}設為 ${value.set}` : `${ability} +${value.bonus}（最高 ${value.max}）`}`;
    }
    if (key === "unarmedStrike") {
      const typeText = value.type ? UNARMED_DAMAGE_LABELS[value.type] || damageLabel(value.type) : "";
      const parts = value.dice ? [`${value.dice}${typeText ? ` ${typeText}` : ""}`]
        : [...(value.freeHandsDice ? [] : ["不改骰子"]), ...(typeText ? [typeText] : [])];
      if (value.freeHandsDice) parts.push(`雙手都空 ${value.freeHandsDice}`);
      if (value.ability) parts.push(UNARMED_ABILITIES[value.ability]);
      return `${label}：${parts.join("，")}`;
    }
    if (key === "skills" || key === "expertise") {
      if (Array.isArray(value)) return `${label}：${names(value)}（技能頁勾）`;
      return `${label}：${chooseText(key, value)}（技能頁勾${value.expertiseIfProficient ? "；已熟練改專精" : ""}）`;
    }
    // 豁免、抗性、優勢：固定的部分與玩家選的部分。
    const fixed = fixedPart(value);
    if (!isPickGrant(value)) return `${label}：${namesWithExtra(fixed)}`;
    if (compact) {
      const values = [...fixed, ...picked()];
      const remaining = value.choose - (values.length - fixed.length);
      const more = remaining > 0 ? `${values.length || extra.length ? "，另外" : ""}選 ${remaining} 項` : "";
      return `${label}：${namesWithExtra(values)}${more}`;
    }
    const choose = chooseText(key, value, ["resistances", "languages"].includes(key) ? "種" : "項");
    return `${label}：${fixed.length || extra.length ? `${namesWithExtra(fixed)}，另外${choose}` : choose}`;
  }

  // 移動的文字：「游泳＝步行速度、攀爬 30 呎、飛行 30 呎（懸停），步行至少 35 呎」。
  function movementText(movement) {
    const speeds = Object.entries(MOVEMENT_MODES).filter(([mode]) => movement[mode] !== undefined)
      .map(([mode, label]) => `${label}${movement[mode] === "speed" ? "＝步行速度" : ` ${movement[mode]} 呎`}${mode === "fly" && movement.hover ? "（懸停）" : ""}`);
    return [speeds.join("、"), movement.minimum ? `步行至少 ${movement.minimum} 呎` : ""].filter(Boolean).join("，");
  }

  // 屬性+1 的上限：傳奇恩惠 30，其他類別 20（使用者決定）。
  const abilityMaxForType = type => type === "epic" ? 30 : 20;

  // 角色卡專長說明的「給予：」一行。
  const grantsText = (grants, picksList = [], options = {}) => Object.keys(GRANT_ITEMS).map(key => grantItemText(key, grants, picksList, options)).filter(Boolean).join("；");

  function formatStateGrantSummary(sources) {
    return sources.flatMap(({ source, effects }) => {
      const summary = grantsText(effects, [], { stateGrants: true });
      if (!summary) return [];
      return [source?.label ? source.label + "　" + summary : summary];
    });
  }

  // 效果文字的 {豁免}、{抗性}、{優勢}（picksList 是空陣列時，玩家選的寫「［豁免］」）。
  const fillFeatGrants = (feat, text, picksList = []) => fillGrantNames(text, feat.grants, picksList);

  // 副標「起源專長（先決條件）」；分享頁照舊在類別後標「・自創」（規劃 21.24：只有分享頁、選單分組與總覽標來源）。
  function featSubtitle(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const sourceLabel = globalScope.SHARE_MODE === true ? `・${globalScope.getContentSourceLabel?.("user") || "自創"}` : "";
    const prerequisite = prerequisiteText(feat);
    return `${type?.full || ""}${sourceLabel}${prerequisite ? `（${prerequisite}）` : ""}`;
  }

  // 說明 HTML 與內容檔建置的結構相同（標題、副標，每個效果前空一段），由 DOM 序列化產生。
  // picksList：這一格（或這個專長每一格）選的值，說明的 {豁免}、{抗性}、{優勢} 與「給予」代入；沒有時寫「［豁免］」。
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
    // 「給予」一行放在效果前面（「選擇」只存資料，角色卡不顯示）；作品設了 hideGrantLine 時不顯示這一行（效果、玩家選的下拉照舊）。
    [["給予", feat.hideGrantLine ? "" : grantsText(feat.grants, picksList, { abilityMax: abilityMaxForType(feat.type), compact: true })],
      ["給予法術", feat.hideSpellLine ? "" : grantedSpellsText(feat)]].filter(([, text]) => text).forEach(([label, text]) => {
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
      textBlocks(describeUserText(fillFeatGrants(feat, effect.text, picksList))).forEach(block => {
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
    const title = div("feat-desc-title", feat.name);
    appendEnglishName(title, feat.nameEn);
    root.append(title, div("feat-desc-subtitle", featSubtitle(feat)), body);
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
          ? { kind: condition.kind, ...(condition.abilities ? { abilities: [...condition.abilities] } : {}), ...(condition.armor ? { armor: condition.armor } : {}),
            ...(condition.feat ? { feat: condition.feat } : {}) }
          : { kind: condition.kind, unknown: true }) } } : {}),
      // 玩家選的給予（豁免、抗性、優勢）：專長方框裡、說明下方每項一行，選幾項就幾個下拉（feat-ui.js）。「選擇」只存資料，不給角色卡。
      ...(feat.grants && PICK_KEYS.some(key => isPickGrant(feat.grants[key])) ? { picks: PICK_KEYS.filter(key => isPickGrant(feat.grants[key]))
        .map(key => ({ key, label: PICK_LABELS[key], count: feat.grants[key].choose,
          options: pickOptions(feat.grants, key).map(value => ({ value, label: grantValueLabel(key, value) })) })) } : {}),
      // 熟練給予：讀取端一律經 character-rules.js 的 getActiveEffectSources()，這裡只給專長列判斷要不要顯示武器精通下拉。
      ...(feat.grants ? { grants: copyState(feat.grants) } : {}),
      // 次數資源：character-rules.js 的 getCharacterResourceSpecs 讀這裡（選了而且可用的專長才出現），休息恢復、資源區與「使用能力」照職業資源。
      ...(feat.resource ? { resource: { key: `${feat.id}-r`, label: feat.resource.label || feat.name, uses: { ...feat.resource.uses },
        recover: { short: feat.resource.recover.short } } } : {}),
      actions: (feat.actions || []).map(action => ({ key: actionKey(feat, action), mode: action.mode, label: action.label, level: action.level,
        ...(action.useResource ? { useResource: true } : {}), ...(action.dice ? { dice: action.dice } : {}),
        ...(action.resolution ? { resolution: copyState(action.resolution) } : {}) }))
    };
  }

  function toFeatText(feat) {
    const type = globalScope.getFeatTypeLabel?.(feat.type);
    const format = globalScope.formatContentSourceName || ((name, source, tags) => tags.length ? `${name}(${tags.join("・")})` : name);
    // 角色卡顯示的純文字（describe）先代入固定的值、玩家選的寫「［豁免］」；跑團按鈕的說明保留，顯示時才代入選的值（action-panel.js）。
    const effectsPlain = (options = {}) => feat.effects.map(effect => `${effect.name}：${effectPlain(options.describe
      ? { text: fillFeatGrants(feat, effect.text) } : effect, options)}`).join("\n\n");
    return {
      name: feat.name,
      // 選單文字「名稱(類別)」（選單收進最後一組「自創專長」；分享頁是「名稱(類別・自創)」，規劃 21.24）。
      label: format(feat.name, "user", [type?.short].filter(Boolean)),
      html: renderFeatHtml(feat),
      plain: [feat.name, featSubtitle(feat), "", ...[["給予", grantsText(feat.grants, [], { abilityMax: abilityMaxForType(feat.type), compact: true })]]
        .filter(([, text]) => text).map(([label, text]) => `${label}：${text}`), effectsPlain({ describe: true })].join("\n"),
      // PDF 專長欄只印名稱（規劃 21.24 推翻舊決定「名稱（自訂）」）。
      pdf: [feat.name],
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
    detachSubclasses();
    detachClasses();
    detachRaces();
    detachBackgrounds();
    const { rules, text } = featStores();
    appliedFeatIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedFeatIds = [];
  }

  function attach() {
    // 自訂生物（5c）：整份換上（怪物資料、{生物名稱}、異獸夥伴都經 BestiaryCatalog 讀）；排在最前面，之後畫的說明才認得名稱。
    globalScope.BestiaryCatalog?.setUserCreatures?.((session.state.creatures || []).map(toCreatureCard));
    // 自創法術：整份換上（列清單、選法術、跑團與 PDF 都經法術目錄讀）。
    globalScope.SpellCatalog?.setUserSpells?.((session.state.spells || []).map(toCatalogSpell));
    // 自訂物品（6a）：整份換上；所有作品掛好後才通知角色重算裝備與效果。
    globalScope.MagicItemCatalog?.setUserItems?.((session.state.items || []).map(toItemRule));
    const { rules, text } = featStores();
    // 接在內建專長之後：選單依類別篩選，自訂專長排在同類別最後。
    if (rules && text) session.state.feats.forEach(feat => {
      rules[feat.id] = toFeatRules(feat);
      text[feat.id] = toFeatText(feat);
      appliedFeatIds.push(feat.id);
    });
    attachClasses();
    attachSubclasses();
    attachRaces();
    attachBackgrounds();
    // 種族、背景選單最後一組「自創種族」「自創背景」（index.html；還沒載入時略過，開頁時由 index.html 自己畫一次）。
    globalScope.syncUserRaceOptions?.();
    globalScope.syncUserBackgroundOptions?.();
  }

  // ── 內容庫：讀、寫、合併 ──

  // 比較兩份資料是否相同：鍵排序後的 JSON（不靠時間戳記）。
  function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  }

  function inspectLibrarySnapshot(value) {
    if (value === null || value === undefined) return { status: "ok", library: emptyLibrary() };
    if (typeof value === "string") {
      try { value = JSON.parse(value); } catch (_error) { return { status: "invalid", library: null }; }
    }
    return inspectLibrary(value);
  }

  // 新版從已提交的快取讀取，舊資料搬家及分享頁仍同步使用 dndStorage。
  function readStoredLibrary() {
    if (workspaceOptions) {
      return { status: libraryStatus, library: workspaceLibrary ? copyState(workspaceLibrary) : null };
    }
    let raw = null;
    try { raw = globalScope.dndStorage?.getItem(LIBRARY_KEY) ?? null; } catch (_error) { raw = null; }
    return inspectLibrarySnapshot(raw);
  }

  // 換上一份已驗證的內容庫：先拿下上一次掛的，再掛新的。
  function adopt(library) {
    const mountedClasses = appliedClassIds.size || appliedSubclassClasses.size;
    detach();
    session.state = library;
    attach();
    invalidateGrants();
    if (mountedClasses || appliedClassIds.size || appliedSubclassClasses.size) globalScope.markClassContentChanged?.();
    notifyItemsChange();
    globalScope.syncStartingClassOptions?.();
  }

  // 讀不懂（newer／invalid）時提示一次，並通知開著的清單與編輯視窗停用；之後讀得懂了再恢復。
  // 總覽或編輯視窗開著時，視窗上方的黃框已經說明，不另外跳 toast（toast 會蓋住視窗底部的按鈕）。
  function setStatus(status) {
    const changed = status !== libraryStatus;
    libraryStatus = status;
    if (status === "ok") statusNotified = false;
    else if (!statusNotified && globalScope.SHARE_MODE !== true) {
      statusNotified = true;
      if (!activeOverview && !activeEditor) {
        dismissStatusToast();
        globalScope.AppDialog?.notify(statusMessage(status), { tone: "warning", variant: STATUS_TOAST_VARIANT });
      }
    }
    if (changed) {
      activeOverview?.refresh();
      activeEditor?.onStatus();
    }
  }

  /**
   * 依內容庫掛上自訂內容（頁面啟動時、還原角色之前；其他分頁改了內容庫時）。讀不懂就不重掛，照舊用記憶體裡的內容。
   * 回傳狀態：ok、newer、invalid。
   */
  function load() {
    if (workspaceOptions) return libraryStatus;
    const { status, library } = readStoredLibrary();
    if (status === "ok") adopt(library);
    setStatus(status);
    return status;
  }

  /**
   * 寫入內容庫：先重讀那一格（讀不懂就不寫），交給 mutate 只改要改的部分，驗證後整份寫回並重掛。
   * mutate(目前內容庫的複本) 回傳 { next } 或 { fail: { reason, … } }。回傳 { ok: true, library } 或 { ok: false, reason, … }；
   * reason：locked（分享模式）、newer／invalid（內容庫讀不懂，或寫入的資料不合格）、limit（超過上限）、storage（存不了）、unsupported。
   */
  function writeLibrary(mutate, options = {}) {
    if (writesLocked) return { ok: false, reason: "locked" };
    if (workspaceOptions) return writeWorkspaceLibrary(mutate, options);
    const current = readStoredLibrary();
    if (current.status !== "ok") {
      setStatus(current.status);
      return { ok: false, reason: current.status };
    }
    const outcome = mutate(copyState(current.library));
    if (outcome?.fail) return { ok: false, ...outcome.fail };
    const { library, path } = inspectLibrary(outcome?.next);
    if (!library) return { ok: false, reason: "invalid", ...(path ? { path } : {}) };
    let saved = false;
    try { saved = globalScope.dndStorage?.setItem(LIBRARY_KEY, JSON.stringify(library)) === true; } catch (_error) { saved = false; }
    if (!saved) return { ok: false, reason: "storage" };
    options.beforeAdopt?.();
    adopt(library);
    setStatus("ok");
    return { ok: true, library: copyState(library) };
  }

  function checkLibrarySize(library, previous) {
    const data = globalScope.Twd20Data;
    const limit = data?.LIMITS.libraryBytes;
    if (!limit) return null;
    const bytes = data.bytes(library);
    // 可能搬入超過新版額度的舊資料。可逐步縮減，完整保留其他舊作品。
    if (bytes <= limit || (previous && bytes <= data.bytes(previous))) return null;
    return { reason: "bytes", bytes, limit };
  }

  async function writeWorkspaceLibrary(mutate, { expectedRevision, beforeAdopt } = {}) {
    const data = globalScope.Twd20Data;
    let result;
    try {
      const changed = await data.changeLibrary(snapshot => {
        if (expectedRevision !== undefined && snapshot.revision !== expectedRevision) return { ok: false, reason: "stale" };
        const current = inspectLibrarySnapshot(snapshot.value);
        if (current.status !== "ok") return { ok: false, reason: current.status };
        const outcome = mutate(copyState(current.library));
        if (outcome?.fail) return { ok: false, ...outcome.fail };
        const { library, path } = inspectLibrary(outcome?.next);
        if (!library) return { ok: false, reason: "invalid", ...(path ? { path } : {}) };
        const capacity = checkLibrarySize(library, current.library);
        if (capacity) return { ok: false, ...capacity };
        const { removed } = compareNormalizedLibraries(current.library, library);
        if (removed.length && workspaceOptions.onRemoval) return { ok: true, review: { removed, library, current: current.library, revision: snapshot.revision } };
        return { ok: true, next: library };
      });
      result = changed;
      if (changed.review) {
        const review = changed.review;
        if (!await workspaceOptions.onRemoval(review)) return { ok: false, reason: "cancel" };
        result = await data.changeLibrary(snapshot => snapshot.revision === review.revision
          ? { ok: true, next: review.library } : { ok: false, reason: "stale" });
      }
    } catch (_error) {
      return { ok: false, reason: "storage" };
    }
    if (!result.ok) {
      if (["newer", "invalid", "stale", "changed"].includes(result.reason)) await refreshWorkspace();
      return result;
    }
    workspaceReadRequest += 1;
    beforeAdopt?.();
    applyWorkspaceSnapshot({ revision: result.revision, value: result.next }, false);
    data.publish?.("library");
    return { ok: true, library: copyState(result.next) };
  }

  // 舊搬遷呼叫端需要同步回傳，編輯器則等資料庫完成提交。
  function afterLibraryWrite(result, apply) {
    return result instanceof Promise ? result.then(apply) : apply(result);
  }

  /** JSON 匯入（新版檔案）與分享頁：整塊換成 incoming（undefined 是空的內容庫）。 */
  function replaceLibrary(incoming) {
    const inspected = incoming === undefined || incoming === null ? { library: emptyLibrary() } : inspectLibrary(incoming);
    const { library, path } = inspected;
    if (!library) return { ok: false, reason: "invalid", ...(path ? { path } : {}) };
    return writeLibrary(() => ({ next: library }));
  }

  function saveClass(value, { previous } = {}) {
    const record = normalizeClass(value);
    if (!record) return { ok: false, reason: "invalid" };
    return writeClass(record.id, record, previous);
  }

  function removeClass(id, { previous } = {}) {
    if (!isUserClassId(id)) return { ok: false, reason: "invalid" };
    return writeClass(id, null, previous);
  }

  function classResourceConflicts(library, record) {
    const children = library.subclasses.filter(item => item.class === record.id);
    const conflicts = children.flatMap(subclass => subclass.features.flatMap(feature => {
      const referenced = [...(feature.actions || []), { use: feature.state?.start?.use, level: feature.level }]
        .filter(action => action.use?.from === "class" && !subclassActionUseValid(subclass, feature, action, record));
      return [...new Set(referenced.map(action => action.use.key))].map(key => ({
        kind: "subclasses", name: subclass.name, detail: feature.name, key
      }));
    }));
    const byClass = new Map([[record.id, record]]);
    library.optionLibraries.forEach(option => {
      const key = option.spend?.key;
      if (option.spend?.from === "class" && CLASS_RESOURCE_KEY_PATTERN.exec(key)?.[1] === record.id
        && optionLibraryClassReferenceProblem(option, byClass, children)) {
        conflicts.push({ kind: "optionLibraries", name: option.name, key });
      }
    });
    return conflicts;
  }

  function writeClass(id, record, previous) {
    const result = writeLibrary(current => {
      const existing = current.classes.find(item => item.id === id) || null;
      if (previous !== undefined && stableJson(previous) !== stableJson(existing)) {
        return { fail: { reason: "changed", current: existing } };
      }
      const classes = current.classes.filter(item => item.id !== id);
      if (record) {
        if (!existing && classes.length >= ADD_LIMITS.classes) return { fail: { reason: "limit", kind: "classes", limit: ADD_LIMITS.classes } };
        const others = new Set([...classes.map(item => item.name), ...builtinClassEntries().map(([, rules]) => rules.name)]);
        if (record.name !== existing?.name && others.has(record.name)) return { fail: { reason: "name" } };
        const conflicts = current.subclasses.filter(item => item.class === id)
          .map(item => ({ id: item.id, name: item.name, features: item.features
            .filter(feature => !record.subclassLevels.includes(feature.level))
            .map(({ name, level }) => ({ name, level })) }))
          .filter(item => item.features.length);
        if (conflicts.length) return { fail: { reason: "subclassLevels", conflicts } };
        const castingConflicts = classCanCast(record)
          ? current.subclasses.filter(item => item.class === id && item.spellcasting).map(item => ({ id: item.id, name: item.name, kind: "subclasses" }))
          : current.spells.filter(item => item.classes.includes(id)).map(item => ({ id: item.spellId, name: item.nameZh, kind: "spells" }));
        if (castingConflicts.length) return { fail: { reason: "spellcastingInUse", conflicts: castingConflicts } };
        const resourceConflicts = classResourceConflicts(current, record);
        if (resourceConflicts.length) {
          return { fail: { reason: "resourceInUse", conflicts: resourceConflicts.map(entry => ({
            ...entry, resource: (classSubclassResource(id, entry.key, existing) || classSubclassResource(id, entry.key, record))?.label || ""
          })) } };
        }
        return { next: { ...current, classes: existing ? current.classes.map(item => item.id === id ? record : item) : [...classes, record] } };
      }
      return { next: { ...current, classes } };
    });
    return afterLibraryWrite(result, saved => {
      if (saved.ok) {
        refreshSubclassSheet({ classChanged: true });
        globalScope.saveAllFields?.();
        activeOverview?.refresh();
      }
      return saved;
    });
  }

  // 同名時名稱加遞增的編號「(2)」「(3)」，不疊成「(2)(2)」。
  function numberedName(name, taken, reserved = () => false) {
    const base = nameBase(name);
    for (let number = 2; number < 1000; number += 1) {
      const candidate = `${base}(${number})`;
      if (!taken.has(candidate) && !reserved(candidate)) return candidate;
    }
    return null;
  }

  // 把 source 併進 current（15.4）：同 ID 同內容略過；同 ID 不同內容換新 ID（兩筆都留）；名稱和既有的相同時加編號；超過上限整份拒絕。
  // 還沒實作或不認得的種類：相同的略過，其他加在後面；編號相同、內容不同時這一版不知道怎麼改，整份拒絕（unsupported）。
  // 超過上限的失敗帶 { kind, limit, over（超過幾筆）, current（本機原有幾筆） }。
  // 同一份檔案加入兩次不多東西：上一次另存的那筆（換了編號或名稱加了「(2)」，其他都一樣）也算已經有了。
  // 只在檔案這一筆的編號已經被本機另一筆用掉時才這樣比（否則它照原編號加入，角色的引用才對得上）。
  function copyWorkWithId(work, id) {
    const copy = copyState(work);
    if (copy.id === id) return copy;
    const states = new Map(copy.features.filter(feature => feature.state)
      .map(feature => [subclassFeatureId(copy, feature), subclassFeatureId({ id }, feature)]));
    copy.id = id;
    const move = (entry, key) => {
      if (states.has(entry?.[key])) entry[key] = states.get(entry[key]);
    };
    copy.features.forEach(feature => {
      (feature.stateGrants || []).forEach(entry => move(entry, "state"));
      move(feature.hint, "while");
      (feature.actions || []).forEach(action => move(action, "while"));
    });
    return copy;
  }

  function copyRaceWithId(race, id) {
    const copy = copyState(race);
    if (copy.id === id) return copy;
    copy.id = id;
    copy.traits.forEach(trait => {
      const oldId = `${race.id}-t${trait.n}`, newId = `${id}-t${trait.n}`;
      (trait.stateGrants || []).forEach(grant => { if (grant.state === oldId) grant.state = newId; });
      if (trait.hint?.while === oldId) trait.hint.while = newId;
    });
    return copy;
  }

  function copyFeatWithId(feat, id) {
    const copy = copyState(feat);
    copy.id = id;
    if (feat.state && feat.id !== id) {
      for (const grant of copy.stateGrants || []) if (grant.state === feat.id) grant.state = id;
      for (const effect of copy.effects) if (effect.hint?.while === feat.id) effect.hint.while = id;
    }
    return copy;
  }

  function remapClassResource(key, classes) {
    const match = CLASS_RESOURCE_KEY_PATTERN.exec(key);
    const id = match && classes.get(match[1]);
    return id ? `${id}-f${match[2]}-r` : key;
  }

  function remapSubclassClass(subclass, classes) {
    const classId = classes.get(subclass.class);
    if (!classId || classId === subclass.class) return subclass;
    const copy = { ...copyState(subclass), class: classId };
    const remapUse = use => {
      if (use?.from === "class") use.key = remapClassResource(use.key, classes);
    };
    copy.features.forEach(feature => {
      (feature.actions || []).forEach(action => remapUse(action.use));
      remapUse(feature.state?.start?.use);
    });
    return copy;
  }

  const sameWorkExceptCopy = (existing, incoming) => nameBase(existing.name) === nameBase(incoming.name)
    && stableJson({ ...existing, id: incoming.id, name: incoming.name }) === stableJson(incoming);
  const withoutMergeSource = ({ mergeSourceId, ...record }) => record;

  // 撞號副本只對應原始作品 ID。保留同一份檔案的所有直接 ID，避免把同名、同內容的另一件作品拿來當副本。
  function findMergedWork(incoming, direct, current, sourceIds, claimed, { copyWithId = item => item, legacy = false } = {}) {
    const value = withoutMergeSource(incoming);
    const same = item => sameWorkExceptCopy(withoutMergeSource(copyWithId(item, incoming.id)), value);
    if (direct && same(direct)) return direct;
    const available = item => !sourceIds.has(item.id) && !claimed.has(item.id);
    return current.find(item => item.mergeSourceId === incoming.id && available(item) && same(item))
      || (legacy && direct ? current.find(item => !item.mergeSourceId && available(item) && same(item)) : null);
  }

  const sameSpellExceptCopy = (existing, incoming) => nameBase(existing.nameZh) === nameBase(incoming.nameZh)
    && stableJson({ ...existing, spellId: incoming.spellId, nameZh: incoming.nameZh }) === stableJson(incoming);

  function remapGrantedSpellIds(holder, remap) {
    if (!holder.spells?.some(row => row.spell)) return holder;
    return { ...holder, spells: holder.spells.map(row => row.spell ? { ...row, spell: remap(row.spell) } : row) };
  }

  const classSpellReferenceIds = record => [...(record.spellcasting.spells || []),
    ...record.features.flatMap(feature => (feature.spells || []).map(row => row.spell).filter(Boolean))];

  function remapClassSpellIds(record, remap) {
    const casting = record.spellcasting;
    const spellcasting = casting.spells ? { ...casting, spells: casting.spells.map(remap) } : casting;
    return { ...record, spellcasting, features: record.features.map(feature => remapGrantedSpellIds(feature, remap)) };
  }

  function remapSpellClassIds(spell, classes) {
    const resolution = spell.resolution?.map(step => {
      const add = step.effect?.add;
      const classId = add?.source === "class-level" ? classes.get(add.classId) : null;
      if (!classId || classId === add.classId) return step;
      return { ...step, effect: { ...step.effect, add: { ...add, classId } } };
    });
    return { ...spell, classes: spellClassesInOrder(spell.classes.map(id => classes.get(id) || id)),
      ...(resolution ? { resolution } : {}) };
  }

  // 法表與能力可指自創法術，法術的職業清單與結算也可引用自創主職。先規劃兩類的 ID，再比對改寫後的內容與本機副本。
  // 主職最多三件，逐一考慮同編號、之前的撞號副本或新作品。定下主職 ID 後即可唯一比對法術，不必排列法術的組合。
  function planClassSpellMerge(current, source, mode, copyId) {
    const sourceClassIds = new Set(source.classes.map(record => record.id));
    const sourceSpellIds = new Set(source.spells.map(spell => spell.spellId));
    const takenClassIds = new Set([...current.classes.map(record => record.id), ...sourceClassIds]);
    const takenSpellIds = new Set([...current.spells.map(spell => spell.spellId), ...sourceSpellIds]);
    const referencedSpells = new Set(source.classes.flatMap(classSpellReferenceIds));
    const withoutSpellIds = record => remapClassSpellIds(withoutMergeSource(copyWorkWithId(record, "")), () => "");
    const choices = source.classes.map(record => {
      const direct = current.classes.find(item => item.id === record.id);
      const prior = current.classes.filter(item => !sourceClassIds.has(item.id) && item.mergeSourceId === record.id);
      const matches = [direct, ...prior].filter(item => item && sameWorkExceptCopy(withoutSpellIds(item), withoutSpellIds(record)));
      const alternative = direct ? copyId(record.id, () => createWorkId("user-cl-", takenClassIds)) : record.id;
      takenClassIds.add(alternative);
      return matches.map(existing => ({ record, id: existing.id, existing })).concat({ record, id: alternative, existing: null });
    });
    const spellCopies = new Map();
    function planSpells(movedClasses, requiredSpells) {
      const claimed = new Set();
      return source.spells.map(record => {
        const spell = remapSpellClassIds(record, movedClasses);
        const direct = current.spells.find(item => item.spellId === spell.spellId);
        const available = item => !sourceSpellIds.has(item.spellId) && !claimed.has(item.spellId);
        const same = item => sameSpellExceptCopy(withoutMergeSource(item), withoutMergeSource(spell));
        const prior = current.spells.filter(item => item.mergeSourceId === spell.spellId && available(item) && same(item));
        const legacy = direct && !referencedSpells.has(spell.spellId) && !spell.classes.some(isUserClassId)
          ? current.spells.find(item => !item.mergeSourceId && available(item) && same(item)) : null;
        const matches = [...(direct && same(direct) ? [direct] : []), ...prior, ...(legacy ? [legacy] : [])];
        const required = requiredSpells.get(spell.spellId);
        const existing = required ? matches.find(item => item.spellId === required) : matches[0];
        if (existing) {
          claimed.add(existing.spellId);
          return { record: spell, id: existing.spellId, existing };
        }
        if (!direct) return { record: spell, id: spell.spellId, existing: null };
        if (!spellCopies.has(spell.spellId)) {
          const id = copyId(spell.spellId, () => createSpellId(takenSpellIds));
          takenSpellIds.add(id);
          spellCopies.set(spell.spellId, id);
        }
        return { record: spell, id: spellCopies.get(spell.spellId), existing: null };
      });
    }
    let best = null;
    function evaluate(selected) {
      const movedClasses = new Map(selected.map(({ record, id }) => [record.id, id]));
      const requiredSpells = new Map();
      for (const { record, existing } of selected) {
        if (!existing) continue;
        const from = classSpellReferenceIds(record);
        const to = classSpellReferenceIds(existing);
        if (from.length !== to.length) return;
        for (const [index, id] of from.entries()) {
          if (!sourceSpellIds.has(id) && id !== to[index]) return;
          if (requiredSpells.has(id) && requiredSpells.get(id) !== to[index]) return;
          requiredSpells.set(id, to[index]);
        }
      }
      const spells = planSpells(movedClasses, requiredSpells);
      const movedSpells = new Map(spells.map(({ record, id }) => [record.spellId, id]));
      const classes = selected.map(choice => ({ ...choice, record: remapClassSpellIds(choice.record, id => movedSpells.get(id) || id) }));
      if (classes.some(({ record, existing }) => existing
        && !sameWorkExceptCopy(withoutMergeSource(existing), withoutMergeSource(copyWorkWithId(record, existing.id))))) return;
      const addedClasses = classes.filter(item => !item.existing);
      const addedSpells = spells.filter(item => !item.existing);
      const next = { classes: [...current.classes, ...addedClasses], spells: [...current.spells, ...addedSpells] };
      const fail = mergeLimitFailure("classes", current, next, source, mode) || mergeLimitFailure("spells", current, next, source, mode);
      const count = addedClasses.length + addedSpells.length;
      if (!best || (best.fail && !fail) || (Boolean(best.fail) === Boolean(fail) && count < best.count)) {
        best = { classes, spells, movedClasses, movedSpells, count, fail };
      }
    }
    function select(index, selected) {
      if (best?.count === 0 && !best.fail) return;
      if (index === choices.length) evaluate(selected);
      else choices[index].forEach(choice => select(index + 1, [...selected, choice]));
    }
    select(0, []);
    return best;
  }

  const RESOLVE_MERGE_REFERENCES = Symbol("resolve merge references");
  function mergeLimitFailure(kind, current, next, source, mode) {
    if (mode === RESOLVE_MERGE_REFERENCES) return null;
    const before = (current[kind] || []).length;
    const after = (next[kind] || []).length;
    if (after <= before) return null;
    const limit = mode === "keep" ? READ_COUNT_LIMITS()[kind]
      : mode === "file" ? Math.max(ADD_LIMITS[kind], (source[kind] || []).length) : ADD_LIMITS[kind];
    return after > limit ? { fail: { reason: "limit", kind, limit, over: after - limit, current: before } } : null;
  }
  // 官方庫的自創選項各種類的上限（魔能祈喚 10、超魔法 5；21.37）：只在那一種真的多了作品時檢查，讀檔上限照舊是兩種合計 40。
  function classOptionKindLimitFailure(current, next, source, mode) {
    if (mode === "keep" || mode === RESOLVE_MERGE_REFERENCES) return null;
    for (const kind of Object.keys(CLASS_OPTION_ADD_LIMITS)) {
      const count = list => (list || []).filter(option => option.kind === kind).length;
      const before = count(current.classOptions);
      const after = count(next.classOptions);
      if (after <= before) continue;
      const limit = mode === "file" ? Math.max(CLASS_OPTION_ADD_LIMITS[kind], count(source.classOptions)) : CLASS_OPTION_ADD_LIMITS[kind];
      if (after > limit) return { fail: { reason: "limit", kind: "classOptions", optionKind: kind, limit, over: after - limit, current: before } };
    }
    return null;
  }

  // 先定物品副本的編號，主職的套裝才能用改寫後的內容比對之前的副本。
  function planClassEquipmentItems(current, source, mode, copyId) {
    const items = [...current.items];
    const sourceIds = new Set(source.items.map(item => item.id));
    const takenIds = new Set([...items.map(item => item.id), ...sourceIds]);
    const claimed = new Set();
    const moved = new Map();
    const added = [];
    const renamed = [];
    const referenced = new Set(source.classes.flatMap(record => [...(record.equipment?.A.items || []), ...classCraftingTemplates(record)])
      .filter(item => item.kind === "magic").map(item => item.id));
    let skipped = 0;
    for (const item of source.items) {
      const direct = current.items.find(entry => entry.id === item.id);
      const same = findMergedWork(item, direct, current.items, sourceIds, claimed, { legacy: !referenced.has(item.id) });
      if (same) {
        claimed.add(same.id);
        moved.set(item.id, same.id);
        skipped += 1;
        continue;
      }
      const copy = copyState(item);
      if (direct) {
        copy.id = copyId(item.id, () => createItemId(takenIds));
        copy.mergeSourceId = item.id;
      }
      const taken = new Set(items.map(entry => entry.name));
      if (taken.has(copy.name) || isBuiltinItemName(copy.name)) {
        copy.name = numberedName(copy.name, taken, isBuiltinItemName);
      }
      if (!copy.name) return { fail: { reason: "invalid" } };
      takenIds.add(copy.id);
      moved.set(item.id, copy.id);
      items.push(copy);
      added.push({ kind: "items", id: copy.id, name: copy.name });
      if (copy.id !== item.id || copy.name !== item.name) renamed.push({ kind: "items", id: copy.id, sourceId: item.id, from: item.name, to: copy.name });
    }
    const limit = mergeLimitFailure("items", current, { items }, source, mode);
    return limit || { items, moved, added, renamed, skipped };
  }

  function planClassEntityCreatures(current, source, mode) {
    const creatures = [...current.creatures];
    const sourceIds = new Set(source.creatures.map(creature => creature.id));
    const takenIds = new Set([...creatures.map(creature => creature.id), ...sourceIds]);
    const claimed = new Set();
    const moved = new Map();
    const added = [];
    const renamed = [];
    let skipped = 0;
    for (const creature of source.creatures) {
      const direct = current.creatures.find(item => item.id === creature.id);
      const same = findMergedWork(creature, direct, current.creatures, sourceIds, claimed, { legacy: true });
      if (same) {
        claimed.add(same.id);
        moved.set(creature.id, same.id);
        skipped += 1;
        continue;
      }
      const copy = copyState(creature);
      if (direct) {
        copy.id = createCreatureId(takenIds);
        copy.mergeSourceId = creature.id;
      }
      const library = { creatures };
      if (creatureNameProblem(copy.name, copy.id, library)) {
        const takenNames = new Set(creatures.map(item => item.name));
        let candidate = copy.name;
        for (let attempt = 0; attempt < 50 && candidate && creatureNameProblem(candidate, copy.id, library); attempt += 1) {
          candidate = numberedName(candidate, takenNames);
          if (candidate) takenNames.add(candidate);
        }
        copy.name = candidate && !creatureNameProblem(candidate, copy.id, library) ? candidate : null;
      }
      if (!copy.name) return { fail: { reason: "invalid" } };
      takenIds.add(copy.id);
      moved.set(creature.id, copy.id);
      creatures.push(copy);
      added.push({ kind: "creatures", id: copy.id, name: copy.name });
      if (copy.id !== creature.id || copy.name !== creature.name) renamed.push({ kind: "creatures", id: copy.id, sourceId: creature.id, from: creature.name, to: copy.name });
    }
    return mergeLimitFailure("creatures", current, { creatures }, source, mode) || { creatures, moved, added, renamed, skipped };
  }

  function mergeInto(current, source, report, mode, copyId) {
    const next = copyState(current);
    let itemPlan = planClassEquipmentItems(current, source, mode, copyId);
    if (itemPlan.fail) return { fail: itemPlan.fail };
    // 先得知生物撞號後的 ID，同檔的職業才可指向匯入的砲台模板並比對上次加入的副本。
    const creaturePlan = planClassEntityCreatures(current, source, mode);
    if (creaturePlan.fail) return { fail: creaturePlan.fail };
    const remapTemplate = item => item.kind === "magic" && itemPlan.moved.has(item.id)
      ? { ...item, id: itemPlan.moved.get(item.id) } : item;
    const classes = source.classes.map(record => ({
      ...record,
      ...(record.equipment ? { equipment: { ...record.equipment, A: { ...record.equipment.A, items: record.equipment.A.items.map(remapTemplate) } } } : {}),
      features: record.features.map(feature => {
        const creatureId = creaturePlan.moved.get(feature.deployable?.creatureId);
        return { ...feature,
          ...(creatureId ? { deployable: { ...feature.deployable, creatureId } } : {}),
          ...(feature.crafting ? { optionSet: {
            ...feature.optionSet, items: feature.optionSet.items.map(item => item.template ? { ...item, template: remapTemplate(item.template) } : item)
          } } : {})
        };
      })
    }));
    const plan = planClassSpellMerge(current, { ...source, classes }, mode, copyId);
    if (plan.fail) return plan.fail;
    const { movedClasses, movedSpells } = plan;
    const remapGrantedSpells = holder => remapGrantedSpellIds(holder, id => movedSpells.get(id) || id);
    const classNames = new Set([...next.classes.map(record => record.name), ...builtinClassEntries().map(([, rules]) => rules.name)]);
    for (const { record, id, existing } of plan.classes) {
      if (existing) {
        report.skipped += 1;
        continue;
      }
      const copy = copyWorkWithId(record, id);
      if (id !== record.id) copy.mergeSourceId = record.id;
      if (classNames.has(copy.name)) copy.name = numberedName(copy.name, classNames);
      if (!copy.name) return { fail: { reason: "invalid" } };
      classNames.add(copy.name);
      next.classes.push(copy);
      report.added.push({ kind: "classes", id: copy.id, name: copy.name });
      if (copy.id !== record.id || copy.name !== record.name) {
        report.renamed.push({ kind: "classes", id: copy.id, sourceId: record.id, from: record.name, to: copy.name });
      }
    }
    const ids = new Set([...next.feats, ...source.feats].map(feat => feat.id));
    const names = new Set(next.feats.map(feat => feat.name));
    // 加入的作品換了 ID（或和本機另存的那一筆相同而略過）時，同一份檔案裡其他作品的先決條件「已有某專長」跟著指到新的 ID。
    const movedIds = new Map();
    const addedFeats = [];
    for (const original of source.feats) {
      const feat = remapGrantedSpells(original);
      const existing = next.feats.find(item => item.id === feat.id);
      const same = existing && (stableJson(existing) === stableJson(feat) ? existing
        : next.feats.find(item => sameWorkExceptCopy(copyFeatWithId(item, feat.id), feat)));
      if (same) {
        if (same.id !== feat.id) movedIds.set(feat.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyFeatWithId(feat, existing ? copyId(feat.id, () => createFeatId(ids)) : feat.id);
      if (existing) {
        movedIds.set(feat.id, copy.id);
      }
      addedFeats.push(copy);
      if (names.has(copy.name)) copy.name = numberedName(copy.name, names);
      if (!copy.name) return { fail: { reason: "invalid" } };
      ids.add(copy.id);
      names.add(copy.name);
      next.feats.push(copy);
      report.added.push({ kind: "feats", id: copy.id, name: copy.name });
      if (copy.id !== feat.id || copy.name !== feat.name) report.renamed.push({ kind: "feats", id: copy.id, sourceId: feat.id, from: feat.name, to: copy.name });
    }
    const featLimit = mergeLimitFailure("feats", current, next, source, mode);
    if (featLimit) return featLimit;
    addedFeats.forEach(feat => (feat.prerequisite?.conditions || []).forEach(condition => {
      if (condition.kind === "feat" && movedIds.has(condition.feat)) condition.feat = movedIds.get(condition.feat);
    }));
    // 自訂子職：同專長（能力 ID 由子職 ID 推出，換 ID 時跟著換）；名稱和同職業的內建子職相同時也加編號。
    const sourceSubclassIds = new Set(source.subclasses.map(subclass => subclass.id));
    const subclassIds = new Set([...next.subclasses.map(subclass => subclass.id), ...sourceSubclassIds]);
    const subclassNames = new Set(next.subclasses.map(subclass => subclass.name));
    const movedSubclasses = new Map();
    const claimedSubclasses = new Set();
    for (const original of source.subclasses || []) {
      const remapped = remapSubclassClass(original, movedClasses);
      const subclass = { ...remapped, features: remapped.features.map(remapGrantedSpells) };
      const existing = next.subclasses.find(item => item.id === subclass.id);
      const same = findMergedWork(subclass, existing, current.subclasses, sourceSubclassIds, claimedSubclasses,
        { copyWithId: copyWorkWithId, legacy: !isUserClassId(subclass.class) });
      if (same) {
        movedSubclasses.set(subclass.id, same.id);
        claimedSubclasses.add(same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyWorkWithId(subclass, existing ? copyId(subclass.id, () => createSubclassId(subclassIds)) : subclass.id);
      if (existing) copy.mergeSourceId = subclass.id;
      const builtinNames = new Set((globalScope.getClassRules?.(copy.class)?.subclasses || []).filter(item => item.source !== "user").map(item => item.name));
      if (subclassNames.has(copy.name) || builtinNames.has(copy.name)) copy.name = numberedName(copy.name, new Set([...subclassNames, ...builtinNames]));
      if (!copy.name) return { fail: { reason: "invalid" } };
      subclassIds.add(copy.id);
      subclassNames.add(copy.name);
      movedSubclasses.set(subclass.id, copy.id);
      next.subclasses.push(copy);
      report.added.push({ kind: "subclasses", id: copy.id, name: copy.name });
      if (copy.id !== subclass.id || copy.name !== subclass.name) report.renamed.push({ kind: "subclasses", id: copy.id, sourceId: subclass.id, from: subclass.name, to: copy.name });
    }
    const subclassLimit = mergeLimitFailure("subclasses", current, next, source, mode);
    if (subclassLimit) return subclassLimit;
    // 同一職業的上限：只看這次多了作品的職業。
    const fullClass = [...new Set(next.subclasses.map(subclass => subclass.class))].find(classId => next.subclasses.filter(subclass => subclass.class === classId).length > SUBCLASS_LIMITS.perClass
      && next.subclasses.filter(subclass => subclass.class === classId).length > current.subclasses.filter(subclass => subclass.class === classId).length);
    if (fullClass && mode !== RESOLVE_MERGE_REFERENCES) {
      const count = next.subclasses.filter(subclass => subclass.class === fullClass).length;
      return { fail: { reason: "limit", kind: "subclasses", limit: SUBCLASS_LIMITS.perClass, over: count - SUBCLASS_LIMITS.perClass,
        current: current.subclasses.filter(subclass => subclass.class === fullClass).length, perClass: classLabel(fullClass) } };
    }
    // 自訂種族：同子職；名稱和內建種族或其他自訂種族相同時加編號（4 字不含編號）。
    const raceIds = new Set([...next.races, ...source.races].map(race => race.id));
    const movedRaces = new Map();
    const builtinRaceNames = Object.values(globalScope.getAllRaceRules?.() || {}).filter(rules => rules.source !== "user").map(rules => rules.name);
    next.races = next.races || [];
    for (const original of source.races || []) {
      const race = { ...original, traits: original.traits.map(remapGrantedSpells) };
      const existing = next.races.find(item => item.id === race.id);
      const same = existing && (stableJson(existing) === stableJson(race) ? existing : current.races.find(item => sameWorkExceptCopy(copyRaceWithId(item, race.id), race)));
      if (same) {
        movedRaces.set(race.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyRaceWithId(race, existing ? copyId(race.id, () => createRaceId(raceIds)) : race.id);
      movedRaces.set(race.id, copy.id);
      const taken = new Set([...next.races.map(item => item.name), ...builtinRaceNames]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      raceIds.add(copy.id);
      next.races.push(copy);
      report.added.push({ kind: "races", id: copy.id, name: copy.name });
      if (copy.id !== race.id || copy.name !== race.name) report.renamed.push({ kind: "races", id: copy.id, sourceId: race.id, from: race.name, to: copy.name });
    }
    const raceLimit = mergeLimitFailure("races", current, next, source, mode);
    if (raceLimit) return raceLimit;
    // 自訂背景（第 8 步）：同種族；名稱和內建背景或其他自訂背景相同時加編號（4 字不含編號）。
    // 起源專長指到同一份檔案裡換了 ID 的自訂專長時跟著換（同先決條件「已有某專長」）。
    next.backgrounds = next.backgrounds || [];
    const backgroundIds = new Set([...next.backgrounds, ...source.backgrounds].map(background => background.id));
    const movedBackgrounds = new Map();
    const builtinBackgroundNames = builtinBackgroundNameList();
    for (const background of source.backgrounds || []) {
      const incoming = movedIds.has(background.feat.id) ? { ...background, feat: { ...background.feat, id: movedIds.get(background.feat.id) } } : background;
      const existing = next.backgrounds.find(item => item.id === incoming.id);
      const same = existing && (stableJson(existing) === stableJson(incoming) ? existing : current.backgrounds.find(item => sameWorkExceptCopy(item, incoming)));
      if (same) {
        movedBackgrounds.set(background.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyState(incoming);
      if (existing) copy.id = createBackgroundId(backgroundIds);
      movedBackgrounds.set(background.id, copy.id);
      const taken = new Set([...next.backgrounds.map(item => item.name), ...builtinBackgroundNames]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      backgroundIds.add(copy.id);
      next.backgrounds.push(copy);
      report.added.push({ kind: "backgrounds", id: copy.id, name: copy.name });
      if (copy.id !== background.id || copy.name !== background.name) report.renamed.push({ kind: "backgrounds", id: copy.id, sourceId: background.id, from: background.name, to: copy.name });
    }
    const backgroundLimit = mergeLimitFailure("backgrounds", current, next, source, mode);
    if (backgroundLimit) return backgroundLimit;
    // 自創法術：同上；名稱和內建法術相同時也加編號（依名稱找法術的地方才不會對錯）。
    const spellNames = new Set(next.spells.map(spell => spell.nameZh));
    for (const { record: spell, id, existing } of plan.spells) {
      if (existing) {
        report.skipped += 1;
        continue;
      }
      const copy = { ...copyState(spell), spellId: id };
      if (id !== spell.spellId) copy.mergeSourceId = spell.spellId;
      if (spellNames.has(copy.nameZh) || isBuiltInSpellName(copy.nameZh)) copy.nameZh = numberedName(copy.nameZh, spellNames);
      if (!copy.nameZh) return { fail: { reason: "invalid" } };
      spellNames.add(copy.nameZh);
      next.spells.push(copy);
      report.added.push({ kind: "spells", id: copy.spellId, name: copy.nameZh });
      if (copy.spellId !== spell.spellId || copy.nameZh !== spell.nameZh) report.renamed.push({ kind: "spells", id: copy.spellId, sourceId: spell.spellId, from: spell.nameZh, to: copy.nameZh });
    }
    // 自訂職業選項：同子職；名稱和同種類的內建（祈喚、超魔法）或自訂相同時加編號；先決條件「需要的祈喚」指到換了 ID 的作品時跟著換。
    const optionIds = new Set([...next.classOptions, ...source.classOptions].map(option => option.id));
    const movedOptionIds = new Map();
    const addedOptions = [];
    for (const original of source.classOptions || []) {
      const spell = original.spell;
      const option = spell && movedSpells.has(spell.id) ? { ...original, spell: { ...spell, id: movedSpells.get(spell.id) } } : original;
      const existing = next.classOptions.find(item => item.id === option.id);
      if (existing && (stableJson(existing) === stableJson(option) || next.classOptions.some(item => sameWorkExceptCopy(item, option)))) {
        const same = stableJson(existing) === stableJson(option) ? existing : next.classOptions.find(item => sameWorkExceptCopy(item, option));
        if (same.id !== option.id) movedOptionIds.set(option.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyState(option);
      if (existing) {
        copy.id = createClassOptionId(optionIds);
        movedOptionIds.set(option.id, copy.id);
      }
      const taken = new Set([...next.classOptions.filter(item => item.kind === copy.kind).map(item => item.name), ...builtinClassOptionNames(copy.kind)]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      optionIds.add(copy.id);
      addedOptions.push(copy);
      next.classOptions.push(copy);
      report.added.push({ kind: "classOptions", id: copy.id, name: copy.name });
      if (copy.id !== option.id || copy.name !== option.name) report.renamed.push({ kind: "classOptions", id: copy.id, sourceId: option.id, from: option.name, to: copy.name });
    }
    const classOptionLimit = mergeLimitFailure("classOptions", current, next, source, mode) || classOptionKindLimitFailure(current, next, source, mode);
    if (classOptionLimit) return classOptionLimit;
    addedOptions.forEach(option => {
      if (option.prereq?.invocation && movedOptionIds.has(option.prereq.invocation)) option.prereq.invocation = movedOptionIds.get(option.prereq.invocation);
    });
    const movedTransformationOwners = new Map([...movedClasses, ...movedSubclasses]);
    const remappedItems = source.items.map(item => {
      const boost = item.transformationCr;
      if (!boost) return item;
      const owner = boost.target.replace(/-f[1-9][0-9]{0,2}$/u, "");
      const mapped = movedTransformationOwners.get(owner);
      return mapped && mapped !== owner ? { ...item, transformationCr: { ...boost, target: mapped + boost.target.slice(owner.length) } } : item;
    });
    if (remappedItems.some((item, index) => item !== source.items[index])) {
      const remappedPlan = planClassEquipmentItems(current, { ...source, items: remappedItems }, mode, copyId);
      if (remappedPlan.fail) return { fail: remappedPlan.fail };
      const changed = new Map([...itemPlan.moved].flatMap(([oldId, id]) => {
        const mapped = remappedPlan.moved.get(oldId);
        return mapped && mapped !== id ? [[id, mapped]] : [];
      }));
      const remap = item => item?.kind === "magic" && changed.has(item.id) ? { ...item, id: changed.get(item.id) } : item;
      const newClasses = new Set(plan.classes.filter(entry => !entry.existing).map(entry => entry.id));
      next.classes = next.classes.map(record => newClasses.has(record.id) ? {
        ...record,
        ...(record.equipment ? { equipment: { ...record.equipment, A: { ...record.equipment.A, items: record.equipment.A.items.map(remap) } } } : {}),
        features: record.features.map(feature => feature.crafting ? { ...feature, optionSet: {
          ...feature.optionSet, items: feature.optionSet.items.map(item => item.template ? { ...item, template: remap(item.template) } : item)
        } } : feature)
      } : record);
      itemPlan = remappedPlan;
    }
    next.items = itemPlan.items;
    report.added.push(...itemPlan.added);
    report.renamed.push(...itemPlan.renamed);
    report.skipped += itemPlan.skipped;
    next.creatures = creaturePlan.creatures;
    report.added.push(...creaturePlan.added);
    report.renamed.push(...creaturePlan.renamed);
    report.skipped += creaturePlan.skipped;
    // 選項庫（21.37）：同子職（選項 ID 由庫 ID 推出，換 ID 時跟著換）；名稱和其他庫、「魔能祈喚」「超魔法」相同時加編號。
    // 掛的自訂專長、子職、種族在同一份檔案裡換了 ID 時跟著換。
    const movedWorks = new Map([...movedClasses, ...movedSubclasses, ...movedIds, ...movedRaces]);
    next.optionLibraries = next.optionLibraries || [];
    const sourceLibraryIds = new Set(source.optionLibraries.map(item => item.id));
    const libraryIds = new Set([...next.optionLibraries.map(item => item.id), ...sourceLibraryIds]);
    const claimedLibraries = new Set();
    const movedLibraries = new Map();
    for (const item of source.optionLibraries || []) {
      const incoming = { ...item, options: item.options.map(remapGrantedSpells) };
      if (movedWorks.has(item.attach.id)) incoming.attach = { ...item.attach, id: movedWorks.get(item.attach.id) };
      if (item.spend?.from === "class") incoming.spend = { ...item.spend, key: remapClassResource(item.spend.key, movedClasses) };
      const existing = next.optionLibraries.find(entry => entry.id === incoming.id);
      const { attach, spend } = incoming;
      const customClass = (attach.kind === "class" && isUserClassId(attach.id)) || (attach.kind === "subclass"
        && next.subclasses.some(subclass => subclass.id === attach.id && isUserClassId(subclass.class))) || CLASS_RESOURCE_KEY_PATTERN.test(spend?.key);
      const same = findMergedWork(incoming, existing, current.optionLibraries, sourceLibraryIds, claimedLibraries, { legacy: !customClass });
      if (same) {
        movedLibraries.set(item.id, same.id);
        claimedLibraries.add(same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyState(incoming);
      if (existing) {
        copy.id = copyId(item.id, () => createWorkId("user-ol-", libraryIds));
        copy.mergeSourceId = incoming.id;
      }
      movedLibraries.set(item.id, copy.id);
      const taken = new Set([...next.optionLibraries.map(entry => entry.name), ...OFFICIAL_LIBRARY_NAMES]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      libraryIds.add(copy.id);
      next.optionLibraries.push(copy);
      report.added.push({ kind: "optionLibraries", id: copy.id, name: copy.name });
      if (copy.id !== item.id || copy.name !== item.name) report.renamed.push({ kind: "optionLibraries", id: copy.id, sourceId: item.id, from: item.name, to: copy.name });
    }
    const optionLibraryLimit = mergeLimitFailure("optionLibraries", current, next, source, mode);
    if (optionLibraryLimit) return optionLibraryLimit;
    for (const kind of libraryKinds(source).filter(item => !IMPLEMENTED_KINDS.includes(item))) {
      if (!Array.isArray(next[kind])) next[kind] = [];
      const existingValues = new Set(next[kind].map(stableJson));
      const existingIds = new Set(next[kind].map(rawItemId).filter(Boolean));
      for (const item of source[kind]) {
        const json = stableJson(item);
        if (existingValues.has(json)) {
          report.skipped += 1;
          continue;
        }
        const id = rawItemId(item);
        if (id && existingIds.has(id)) return { fail: { reason: "unsupported", kind } };
        next[kind].push(copyState(item));
        existingValues.add(json);
        if (id) existingIds.add(id);
        report.added.push({ kind, id, name: itemName(kind, item) });
      }
      if (next[kind].length > rawKindLimit(kind)) {
        return { fail: { reason: "limit", kind, limit: rawKindLimit(kind), over: next[kind].length - rawKindLimit(kind), current: current[kind]?.length || 0 } };
      }
    }
    // 頂層不認得的欄位：本機已有的照留，沒有的才加。
    Object.entries(topLevelExtrasOf(source)).forEach(([key, value]) => { if (!Object.hasOwn(next, key)) next[key] = copyState(value); });
    // 角色匯入仍要重寫指向既有副本的 ID。renamed 只描述這次真的加入且換名或改號的作品。
    report.referenceRemaps = Object.freeze([
      ["classes", movedClasses], ["creatures", creaturePlan.moved], ["items", itemPlan.moved],
      ["spells", movedSpells], ["subclasses", movedSubclasses], ["feats", movedIds],
      ["races", movedRaces], ["backgrounds", movedBackgrounds], ["classOptions", movedOptionIds], ["optionLibraries", movedLibraries]
    ].flatMap(([kind, ids]) => [...ids].flatMap(([sourceId, id]) =>
      sourceId === id ? [] : [Object.freeze({ kind, sourceId, id })])));
    return { next };
  }

  /**
   * 只把 incoming 的作品加進內容庫（從 JSON 檔加入、沒有確認標記的匯入暫存、本機搬家）；角色資料不動。
   * limits：數量上限怎麼算（mergeLimitFailure 的 mode：add、file、keep），預設 add。
   * 回傳 writeLibrary 的結果加上 added（加入的 [{ kind, id, name }]）、renamed（改了編號或名稱的）、skipped（一模一樣略過的筆數）。
   * referenceRemaps 是角色匯入可用的 [{ kind, sourceId, id }]，也包含辨認到的既有副本。
   */
  function mergeLibrary(incoming, { limits = "add" } = {}) {
    let planned;
    const result = writeLibrary(current => {
      planned = planMerge(current, incoming, { limits });
      return planned.ok ? { next: planned.library } : { fail: planned };
    });
    return afterLibraryWrite(result, saved => {
      if (!saved.ok) return saved;
      if (planned.added.some(item => item.kind === "classes")) refreshSubclassSheet({ classChanged: true });
      return { ...planned, library: saved.library };
    });
  }

  function mergeReferenceRows(kind, work) {
    const result = new Map();
    const holders = kind === "classes" || kind === "subclasses" ? work.features
      : kind === "races" ? work.traits : kind === "optionLibraries" ? work.options : [work];
    for (const holder of holders) {
      const rows = kind === "classOptions" ? (holder.spell ? [holder.spell] : []) : holder.spells || [];
      for (const row of rows) {
        const key = (holder.n || 0) + ":" + (row.n || 0);
        if (kind === "items") {
          if (SPELL_ID_PATTERN.test(row.spell)) result.set(key, { row, field: "spell", owner: row.spell, suffix: "" });
        } else {
          const match = /^(user-(?:feat|cl|sc|race|ol)-[a-z0-9]{8})(-(?:[ft][1-9][0-9]*-)?r)$/u.exec(row.resourceKey);
          if (match) result.set(key, { row, field: "resourceKey", owner: match[1], suffix: match[2] });
        }
      }
    }
    return result;
  }

  function planMerge(current, incoming, { limits = "file" } = {}) {
    const before = inspectLibrarySnapshot(current);
    if (!before.library) return { ok: false, reason: before.status, path: before.path };
    const source = inspectLibrarySnapshot(incoming);
    if (!source.library) return { ok: false, reason: source.status, path: source.path };
    const grantors = new Map();
    const refs = [];
    for (const kind of ["feats", "classes", "subclasses", "races", "optionLibraries", "classOptions", "items"]) {
      for (const work of source.library[kind]) {
        const rows = mergeReferenceRows(kind, work);
        if (!rows.size) continue;
        grantors.set(work.id, { kind, work, rows });
        refs.push(...rows.values());
      }
    }
    const allocated = new Map();
    const copyId = (id, create) => {
      if (!allocated.has(id)) allocated.set(id, create());
      return allocated.get(id);
    };
    function applyReferences(moved) {
      let changed = false;
      for (const { row, field, owner, suffix } of refs) {
        const key = (moved.get(owner) || owner) + suffix;
        if (row[field] === key) continue;
        row[field] = key;
        changed = true;
      }
      return changed;
    }
    // 由相依作品的實際配對重新驗證引用；同一次預演的各次比對使用相同的新 ID。
    function resolveReferences() {
      for (let pass = 0; pass <= refs.length + 1; pass += 1) {
        const report = { added: [], renamed: [], skipped: 0 };
        const outcome = mergeInto(before.library, source.library, report, RESOLVE_MERGE_REFERENCES, copyId);
        if (outcome.fail) return outcome;
        const moved = new Map(report.referenceRemaps.map(({ sourceId, id }) => [sourceId, id]));
        if (!applyReferences(moved)) return { moved, added: new Set(report.added.map(item => item.id)) };
      }
      return { fail: { reason: "invalid" } };
    }
    if (refs.length) {
      let best = resolveReferences();
      if (best.fail) return { ok: false, ...best.fail };
      // 循環引用沒有可以先決定的新 ID。從之前的副本沿同一列的引用讀出整組候選 ID，
      // 交回完整作品比對；只有確實能沿用更多作品才採用，不會憑名稱或列號認定兩份作品相同。
      for (const [id, { kind, work }] of grantors) {
        if (!best.added.has(best.moved.get(id) || id)) continue;
        for (const candidate of before.library[kind]) {
          if (candidate.id === id || (candidate.mergeSourceId !== id && nameBase(candidate.name) !== nameBase(work.name))) continue;
          const pending = [[id, candidate]];
          const visited = new Set();
          const seed = new Map(best.moved);
          for (let index = 0; index < pending.length; index += 1) {
            const [sourceId, local] = pending[index];
            if (visited.has(sourceId)) continue;
            visited.add(sourceId);
            const sourceWork = grantors.get(sourceId);
            const localRows = mergeReferenceRows(sourceWork.kind, local);
            for (const [key, ref] of sourceWork.rows) {
              const target = localRows.get(key);
              if (!target || target.suffix !== ref.suffix) continue;
              seed.set(ref.owner, target.owner);
              const next = grantors.get(ref.owner);
              const localTarget = next && before.library[next.kind].find(item => item.id === target.owner);
              if (localTarget) pending.push([ref.owner, localTarget]);
            }
          }
          if (!applyReferences(seed)) continue;
          const trial = resolveReferences();
          if (!trial.fail && trial.added.size < best.added.size) best = trial;
          applyReferences(best.moved);
          if (!best.added.has(best.moved.get(id) || id)) break;
        }
      }
    }
    const report = { added: [], renamed: [], skipped: 0 };
    const outcome = mergeInto(before.library, source.library, report, limits, copyId);
    if (outcome?.fail) return { ok: false, ...outcome.fail };
    const { library, path } = inspectLibrary(outcome?.next);
    if (!library) return { ok: false, reason: "invalid", ...(path ? { path } : {}) };
    const capacity = checkLibrarySize(library, before.library);
    return capacity ? { ok: false, ...capacity } : { ok: true, library, ...report };
  }

  /** 先試試看 mergeLibrary 會不會成功（不寫入）：舊版檔案匯入前預檢，超過上限時在入口就說明（匯入要重新整理頁面才寫內容庫）。 */
  function checkMerge(incoming, { limits = "add" } = {}) {
    const current = readStoredLibrary();
    if (current.status !== "ok") return { ok: false, reason: current.status };
    const result = planMerge(current.library, incoming, { limits });
    return result.ok ? { ok: true } : result;
  }

  /**
   * 匯入確認視窗用：拿裝置上的內容庫和 incoming 比對（整塊取代時會怎樣）。
   * 回傳 { removed, changed }（各是 [{ kind, id, name }]）：removed 是本機有、檔案沒有的；changed 是同編號但內容不同、會變回檔案版本的。
   * 比對用整理過、鍵排序後的資料。內容庫或 incoming 讀不懂時回傳 null。
   */
  function compareLibrary(incoming) {
    const current = readStoredLibrary();
    return current.status === "ok" ? compareLibraries(current.library, incoming) : null;
  }

  function compareLibraries(current, incoming) {
    const before = inspectLibrarySnapshot(current).library;
    const after = inspectLibrarySnapshot(incoming).library;
    return before && after ? compareNormalizedLibraries(before, after) : null;
  }

  function compareNormalizedLibraries(current, source) {
    const removed = [];
    const changed = [];
    libraryKinds(current).forEach(kind => {
      const incomingList = source[kind] || [];
      current[kind].forEach(item => {
        const id = itemId(kind, item);
        const json = stableJson(item);
        const match = id ? incomingList.find(other => itemId(kind, other) === id) : incomingList.find(other => stableJson(other) === json);
        const entry = { kind, id, name: itemName(kind, item) };
        if (!match) removed.push(entry);
        else if (stableJson(match) !== json) changed.push(entry);
      });
    });
    return { removed, changed };
  }

  /** 開發中的本機資料：autosave 裡的舊 __userContent 在內容庫是空的時併入一次。 */
  function mergeLegacyState(value) {
    if (value === undefined || value === null) return { ok: false, reason: "none" };
    const current = readStoredLibrary();
    if (current.status !== "ok" || hasContent(current.library)) return { ok: false, reason: "skipped" };
    return mergeLibrary(value, { limits: "keep" });
  }

  /** 清除紀錄勾了「同時刪除自訂內容」：拿掉內容庫那一格（讀不懂時也可以，這是唯一的救法）。 */
  function clearLibrary() {
    if (writesLocked) return false;
    if (workspaceOptions) return afterLibraryWrite(writeLibrary(() => ({ next: emptyLibrary() })), result => result.ok);
    const storage = globalScope.dndStorage;
    try {
      if (storage?.removeItem(LIBRARY_KEY) !== true) return false;
    } catch (_error) { return false; }
    installGuideShownInPage = false;
    try { storage.removeItem(INSTALL_GUIDE_SEEN_KEY); } catch (_error) { /* 資料庫已清空。 */ }
    return true;
  }

  /**
   * JSON 匯出：整個內容庫（重讀那一格）；讀不懂時回傳 null（匯出不寫 __userContent，之後匯入是「只加入」）。
   * 本機搬家沒寫進去、只掛在記憶體的舊自訂背景（21.35 #25）也接在後面（放得下時），玩家照提示先匯出備份才有用。
   */
  function getExportState() {
    const current = readStoredLibrary();
    if (current.status !== "ok") {
      setStatus(current.status);
      return null;
    }
    const library = current.library;
    const pending = transientBackgrounds.filter(item => !library.backgrounds.some(other => other.id === item.id));
    if (pending.length && library.backgrounds.length + pending.length <= BACKGROUND_LIMITS.backgrounds) library.backgrounds = [...library.backgrounds, ...copyState(pending)];
    return library;
  }

  /** 各種類的筆數（{ feats: 3, … }，只列有作品的，含不認得的種類），清除紀錄與匯出太大的說明用。 */
  const countLibrary = (library = session.state) => Object.fromEntries(libraryKinds(library).filter(kind => library?.[kind]?.length).map(kind => [kind, library[kind].length]));
  /** 各種類在 JSON 匯出（含縮排）裡的大約位元組數，由大到小。 */
  function librarySizes(library) {
    const encoder = new TextEncoder();
    return libraryKinds(library).filter(kind => library?.[kind]?.length)
      .map(kind => ({ kind, label: kindLabel(kind), count: library[kind].length, bytes: encoder.encode(JSON.stringify(library[kind], null, 2)).byteLength }))
      .sort((a, b) => b.bytes - a.bytes);
  }

  function getStatus() {
    return { readable: libraryStatus === "ok", reason: libraryStatus === "ok" ? null : libraryStatus,
      message: libraryStatus === "ok" ? "" : statusMessage(libraryStatus) };
  }

  /** 一般模式監聽其他分頁改內容庫（分享模式不掛）：一律經 dndStorage 重讀、驗證，不直接用 event.newValue。 */
  function watchStorage() {
    if (watchingStorage || workspaceOptions || globalScope.SHARE_MODE === true) return;
    watchingStorage = true;
    globalScope.addEventListener("storage", event => {
      if (workspaceOptions || globalScope.SHARE_MODE === true || (event.key !== null && event.key !== LIBRARY_KEY)) return;
      const before = session.state;
      if (load() === "ok") refreshChangedLibrary(before);
    });
  }

  function refreshChangedLibrary(before) {
    // 生物改了（5c）：異獸夥伴區塊、提醒與開著的怪物資料視窗（找不到的夥伴保留原值並標示）。
    if (stableJson(session.state.creatures) !== stableJson(before.creatures)) {
      globalScope.syncBeastCompanionBlocks?.();
      globalScope.BestiaryViewer?.refresh?.();
    }
    // 種族改了（5a）：選單、體型、種族頁重算（角色選的被刪掉時選單換成停用的「找不到的自訂種族」，保留原值）。
    if (stableJson(session.state.races) !== stableJson(before.races)) refreshRaceSheet();
    // 背景改了（第 8 步）：選單、背景頁、專長列重算（角色選的被刪掉時選單換成停用的「找不到的自訂背景」，保留原值）。
    if (stableJson(session.state.backgrounds) !== stableJson(before.backgrounds)) refreshBackgroundSheet();
    const classChanged = stableJson(session.state.classes) !== stableJson(before.classes);
    if (stableJson(session.state.subclasses) !== stableJson(before.subclasses) || classChanged) {
      // 子職改了（4a 留下）：角色選的自訂子職被其他分頁刪掉時，選單立刻換成停用的「找不到的自訂子職」（保留原值，規則當成沒有子職），
      // 不必等重新套用角色；加回來時 syncSubclassOptions 會換回來。
      const select = typeof document === "undefined" ? null : document.getElementById("subclass");
      if (select && isUserSubclassId(select.value) && !subclassById(select.value)) {
        select.dataset.missingSubclass = select.value;
        select.dataset.missingClass = document.getElementById("class")?.value || "";
      }
      refreshSubclassSheet({ classChanged });
    } else refreshSheet();
    activeOverview?.refresh();
    activeEditor?.onExternalChange();
  }

  function applyWorkspaceSnapshot(snapshot, externally) {
    if (snapshot.revision === workspaceRevision && libraryStatus === "ok") return libraryStatus;
    const before = session.state;
    const result = inspectLibrarySnapshot(snapshot.value);
    workspaceRevision = snapshot.revision;
    workspaceLibrary = result.library;
    if (result.status === "ok") adopt(result.library);
    setStatus(result.status);
    if (externally && result.status === "ok") refreshChangedLibrary(before);
    return result.status;
  }

  async function refreshWorkspace({ externally = true } = {}) {
    if (!workspaceOptions || globalScope.SHARE_MODE === true) return libraryStatus;
    const request = ++workspaceReadRequest;
    let snapshot;
    try { snapshot = await globalScope.Twd20Data.readLibrary(); } catch (_error) {
      if (request === workspaceReadRequest) {
        workspaceLibrary = null;
        setStatus("invalid");
      }
      return libraryStatus;
    }
    return request === workspaceReadRequest ? applyWorkspaceSnapshot(snapshot, externally) : libraryStatus;
  }

  async function useWorkspace(options = {}) {
    if (globalScope.SHARE_MODE === true) return libraryStatus;
    if (!workspaceOptions) {
      globalScope.Twd20Data.subscribe?.(topic => {
        if (topic === "library") void refreshWorkspace();
      });
    }
    workspaceOptions = options;
    return refreshWorkspace({ externally: false });
  }

  async function getFreshEditorLibrary() {
    if (workspaceOptions) {
      try {
        const snapshot = await globalScope.Twd20Data.readLibrary();
        return { ...inspectLibrarySnapshot(snapshot.value), revision: snapshot.revision };
      } catch (_error) {
        return { status: "invalid", library: null };
      }
    }
    return readStoredLibrary();
  }

  /** 分享模式鎖定（share-readonly.js）：之後內容庫的寫入 API 一律拒絕。 */
  function lockWrites() {
    writesLocked = true;
  }

  // 目前的內容庫；沒有任何作品時回傳 null。
  function getState() {
    return hasContent(session.state) ? copyState(session.state) : null;
  }

  // ── 專長這個效果來源：自訂專長與內容檔專長目前生效的 grants（character-rules.js 的 getActiveEffectSources() 讀） ──
  // 讀取端一律經 getActiveEffectSources()／getActiveEffectSummary()／getActiveEffectAdvantages()，不直接讀這裡。
  // 同一個同步流程裡重複讀取時用快取；專長選擇、專長列的選項或自訂內容改變時由呼叫端 invalidateGrants()，下一個 microtask 也會清掉。
  let grantCache = null;
  let featStateGrantCache = null;
  let computingGrants = false;

  function invalidateGrants() {
    grantCache = null;
    featStateGrantCache = null;
    grantedSpellCache = null;
    subclassGrantCache = null;
    subclassStateGrantCache = null;
    raceGrantCache = null;
    raceStateGrantCache = null;
    classOptionCache = null;
    itemGrantCache = null;
    libraryStateCache = null;
  }

  // 內建專長（內容檔）的 grants：featRules 的 grants（目前只有 unarmedStrike、improvisedWeapons）。
  function getBuiltinFeatGrants(id) {
    const rules = globalScope.getFeatRules?.(id);
    return rules && rules.source !== "user" && rules.grants ? rules.grants : null;
  }
  const hasBuiltinFeatGrants = includeStates => Object.keys(globalScope.getAllFeatRules?.() || {}).some(id =>
    getBuiltinFeatGrants(id) || (includeStates && globalScope.getFeatRules?.(id)?.stateGrants?.length));

  /**
   * 專長這一種效果來源（只給 character-rules.js 的 getActiveEffectSources() 用）：
   * [{ source: { kind: "feat", id, label, builtin? }, effects（玩家選的豁免、抗性、優勢已換成選的值，見 resolveGrants）,
   *   picks（這一格選的值，{ saves|resistances|advantage: [值…] }，已去掉不在清單上的）, masteries, row }]。
   * 專長只算「選了而且可用」的那幾格（feat-ui.js 的 getFeatUsageEntries），每一格各算一次（可重複取得的專長拿兩次就有兩筆）。
   * 自訂專長的 picks／masteries 是那一格專長方框裡選的值（feat-ui.js 的 getUserFeatRowChoice）；內建專長（內容檔的 grants）標 builtin。
   * getFeatUsageEntries 判斷資格時會讀護甲訓練而繞回這裡：計算中重入時回傳空陣列（feat-ui.js 的 isFeatChoiceEligible 自己依順序加上）。
   */
  function getActiveFeatEffectSources({ includeStates = false } = {}) {
    if (computingGrants) return [];
    const cached = includeStates ? featStateGrantCache : grantCache;
    if (cached) return cached;
    if (!session.state.feats.some(feat => feat.grants || (includeStates && feat.stateGrants?.length)) && !hasBuiltinFeatGrants(includeStates)) return [];
    computingGrants = true;
    try {
      const byId = new Map(session.state.feats.map(feat => [feat.id, feat]));
      const seenStateGrants = new Set();
      const sources = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable).flatMap(entry => {
        const feat = byId.get(entry.value);
        const source = { kind: "feat", id: entry.value, label: feat?.name || entry.value, ...(!feat ? { builtin: true } : {}) };
        const result = [];
        // 固定給予不因同一專長重複取得而疊加。
        if (includeStates && !seenStateGrants.has(entry.value)) {
          const holder = feat || globalScope.getFeatRules?.(entry.value);
          result.push(...stateEffectSources(holder, source, { row: entry.row }));
          seenStateGrants.add(entry.value);
        }
        if (!feat) {
          const builtin = getBuiltinFeatGrants(entry.value);
          if (builtin) result.push({ source, effects: copyState(builtin), picks: {}, masteries: [], row: entry.row });
        } else if (feat.grants) {
          const picked = globalScope.getUserFeatRowChoice?.(entry.row) || { picks: {}, masteries: [] };
          const picks = cleanPicks(feat.grants, picked.picks);
          result.push({ source, effects: resolveGrants(feat.grants, picks), picks, masteries: picked.masteries, row: entry.row });
        }
        return result;
      });
      if (includeStates) featStateGrantCache = sources;
      else grantCache = sources;
      Promise.resolve().then(invalidateGrants);
      return sources;
    } finally {
      computingGrants = false;
    }
  }

  // 徒手打擊骰取最大（都是 1dN，比骰面）。
  const largerDie = (current, next) => !next ? current : !current || UNARMED_STRIKE_DICE.indexOf(next) > UNARMED_STRIKE_DICE.indexOf(current) ? next : current;

  /**
   * 合併多個效果來源（純函式，entries 是 getActiveEffectSources() 的形狀，只讀 effects；effects 是 resolveGrants 之後的）：護甲、武器類別、豁免、優勢、抗性取聯集（固定順序），名額相加；
   * skills／expertise 只算固定給的技能名稱（技能頁勾 N 項的由 proficiency-check.js 逐來源讀）；
   * expertiseSkills 是可以勾專精的技能（固定給的專精、「技能頁勾」專精的可選範圍、「已熟練改專精」的可選範圍）。
   * 武器：分類取聯集（weaponCategories，含 improvised、special）、指定武器取聯集（weaponItems）、有屬性的組合起來（weaponWithProperty）；
   * 護甲：訓練取聯集（armor，含 special）、指定護甲取聯集（armorItems）。
   * 臨時武器熟練任一來源有就有；徒手打擊骰兩種各取最大（unarmedStrike: { dice, freeHandsDice }，沒有時是 null；攻擊列另依來源逐一比較，見 index.html）。
   */
  function summarizeGrants(entries) {
    const fixed = (entry, key) => Array.isArray(entry.effects[key]) ? entry.effects[key] : [];
    const union = (key, universe) => universe.filter(id => entries.some(entry => key === "weapons"
      ? entry.effects.weapons?.categories?.includes(id) : fixed(entry, key).includes(id)));
    const total = key => entries.reduce((sum, entry) => sum + (Number.isInteger(entry.effects[key]) ? entry.effects[key] : 0), 0);
    const skills = skillNames();
    const sheetRange = value => isPlainObject(value) ? value.from || skills : [];
    const expertiseSkills = new Set(entries.flatMap(entry => [...fixed(entry, "expertise"), ...sheetRange(entry.effects.expertise),
      ...(entry.effects.skills?.expertiseIfProficient ? sheetRange(entry.effects.skills) : [])]));
    return {
      armor: union("armor", Object.keys(ARMOR_GRANTS)),
      armorItems: [...new Set(entries.flatMap(entry => Array.isArray(entry.effects.armorItems) ? entry.effects.armorItems : []))],
      weaponCategories: union("weapons", Object.keys(WEAPON_CATEGORIES)),
      weaponItems: [...new Set(entries.flatMap(entry => Array.isArray(entry.effects.weapons?.items) ? entry.effects.weapons.items : []))],
      weaponWithProperty: entries.flatMap(entry => Array.isArray(entry.effects.weapons?.withProperty) ? entry.effects.weapons.withProperty : []),
      saves: union("saves", abilityIds()),
      advantage: union("advantage", advantageTargets()),
      resistances: union("resistances", damageTypes()),
      skills: union("skills", skills),
      expertise: union("expertise", skills),
      expertiseSkills: skills.filter(skill => expertiseSkills.has(skill)),
      ...Object.fromEntries(Object.keys(COUNT_GRANTS).map(key => [key, total(key)])),
      improvisedWeapons: entries.some(entry => entry.effects.improvisedWeapons === true || entry.effects.weapons?.categories?.includes("improvised") === true),
      unarmedStrike: entries.reduce((best, entry) => {
        const strike = entry.effects.unarmedStrike;
        if (!strike) return best;
        return { dice: largerDie(best?.dice || "", strike.dice || ""), freeHandsDice: largerDie(best?.freeHandsDice || "", strike.freeHandsDice || "") };
      }, null)
    };
  }

  /** 自訂專長某一格（或這個專長每一格）選的值代入後的專長說明 HTML；不是自訂專長時回傳 null。 */
  function renderFeatDescription(featId, picksList = []) {
    const feat = session.state.feats.find(item => item.id === featId);
    return feat ? renderFeatHtml(feat, picksList) : null;
  }

  /**
   * 自訂專長的文字（跑團按鈕的名稱、說明）代入 {豁免}、{抗性}、{優勢}：用這個專長每一格選的值（可重複取得時合在一起）。
   * 不是自訂專長或沒有給予時照原文。
   */
  function fillFeatGrantText(featId, text) {
    const feat = session.state.feats.find(item => item.id === featId);
    if (!feat?.grants) return String(text ?? "");
    const picksList = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.value === featId)
      .map(entry => globalScope.getUserFeatRowChoice?.(entry.row)?.picks || {});
    return fillGrantNames(text, feat.grants, picksList);
  }

  // 每一種玩家選的給予最多幾格：那一種可能的值的總數（豁免 6、語言 16、抗性 13、優勢＝可選目標的總數）。
  // 「選 N 項」改少後多出來的格子仍保留在存檔裡，所以不照目前的 N 擋。
  // 給予法術的 spell<n>、spellAbility 各 1 格（5b）。
  const pickSlotLimit = key => isSpellPickKey(key) ? 1 : GRANT_ITEMS[key].universe().length;
  const PICK_CONTROL_PATTERN = /^derived-feat-.+-user-pick-(saves|languages|resistances|advantage|spell[1-9][0-9]{0,2}|spellAbility)-(\d+)$/u;

  /**
   * 匯入檢查：專長方框裡玩家選的值（自動那套的控制項 derived-feat-…-user-pick-<項目>-<N>，自行管理列的 __managedFeatRows[].userPicks）。
   * 值一律是字串、格號 1～上限；userPicks 是 { saves|languages|resistances|advantage: [不重複的字串…] }（空字串是中間沒選的格子）。
   * 不合格回傳 false（整份拒絕、不悄悄清理）。
   */
  function isValidPickState(data) {
    if (!isPlainObject(data)) return true;
    if (!isValidContentPicks(data.__userContentPicks) || !isValidClassOptionPicks(data.__userClassOptions)) return false;
    for (const [id, value] of Object.entries(data)) {
      const match = PICK_CONTROL_PATTERN.exec(id);
      if (!match) continue;
      const slot = Number(match[2]);
      if (typeof value !== "string" || !Number.isInteger(slot) || slot < 1 || slot > pickSlotLimit(match[1])) return false;
    }
    const rows = data.__managedFeatRows;
    if (!Array.isArray(rows)) return true;
    return rows.every(row => {
      if (!isPlainObject(row) || row.userPicks === undefined) return true;
      if (!isPlainObject(row.userPicks)) return false;
      return Object.entries(row.userPicks).every(([key, list]) => (PICK_KEYS.includes(key) || isSpellPickKey(key)) && Array.isArray(list) && list.length <= pickSlotLimit(key)
        && list.every(item => typeof item === "string") && new Set(list.filter(Boolean)).size === list.filter(Boolean).length);
    });
  }

  /** 角色資料 __userGrantedSaves（自訂內容自動勾上的豁免）：1～6 個不重複的屬性 ID；不合格回傳 null（匯入整份拒絕）。 */
  const normalizeTickedSaves = value => isAbilityList(value) ? sortedAbilities(value) : null;

  // 資料裡用到的自訂作品 ID：任何一個字串值剛好是作品 ID（專長選單、自行管理列、自訂背景的起源專長；法術選擇、卷軸）。
  // 只看值、不看鍵（免費次數的鍵是格子，不帶法術 ID）。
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

  const backupEquipmentFields = ["mainHand", "offHand", "armor", "main2WeaponItem", "main2ShieldItem"];
  const backupMasteryFields = classId => new Set((globalScope.getClassPicks?.(classId, 20, { kind: "weaponMastery" }) || [])
    .flatMap(({ pick }) => pick.fields));

  function mapBackupMasteryFields(values, classId, rename) {
    const fields = backupMasteryFields(classId);
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key,
      fields.has(key) || /^derived-feat-.+-user-mastery-[1-9]$/u.test(key) ? rename(value) : value]));
  }

  // 工作區合併的 ID 對照也可能指向上次加入的副本。用兩份資料庫取得實際目錄名稱，並只更新存裝備名稱的欄位。
  function planBackupEquipmentRemaps(source, library, remaps) {
    const itemIds = new Map(remaps.filter(move => move.kind === "items").map(({ sourceId, id }) => [sourceId, id]));
    const targetItems = new Map((library?.items || []).map(item => [item.id, item]));
    const names = new Map();
    const weapons = new Map();
    const bases = new Map();
    const basesByName = new Map();
    for (const item of source?.items || []) {
      const target = targetItems.get(itemIds.get(item.id) || item.id);
      if (!target || item.name === target.name) continue;
      const from = itemCatalogName(item);
      const to = itemCatalogName(target);
      names.set(from, to);
      if (item.kind === "weapon") weapons.set(from, to);
      const base = itemBaseItemId(item);
      const nextBase = itemBaseItemId(target);
      if (base && nextBase && base !== nextBase) {
        bases.set(item.id, { from: base, to: nextBase });
        basesByName.set(base, nextBase);
      }
    }
    if (!names.size) return null;
    const renameWeapon = name => weapons.get(name) ?? name;
    const renameEquipment = record => Object.fromEntries(backupEquipmentFields.filter(key => Object.hasOwn(record, key))
      .map(key => [key, names.get(record[key]) ?? record[key]]));
    return {
      character(state) {
        const next = { ...(weapons.size ? mapBackupMasteryFields(state, state.class, renameWeapon) : state), ...renameEquipment(state) };
        if (isPlainObject(state.droppedHands)) next.droppedHands = { ...state.droppedHands, ...renameEquipment(state.droppedHands) };
        if (Array.isArray(state.__inventory?.items) && bases.size) {
          const items = state.__inventory.items.map(item => {
            if (item.magic) {
              const base = bases.get(item.magic.id);
              return base && (!item.itemId || item.itemId === base.from) ? { ...item, itemId: base.to } : item;
            }
            const itemId = basesByName.get(item.itemId);
            return itemId && itemId !== item.itemId ? { ...item, itemId } : item;
          });
          next.__inventory = { ...state.__inventory, items };
        }
        if (!weapons.size) return next;
        if (Array.isArray(state.__multiclass?.classes)) next.__multiclass = { ...state.__multiclass, classes: state.__multiclass.classes.map(entry =>
          entry.options?.values ? { ...entry, options: { ...entry.options, values: mapBackupMasteryFields(entry.options.values, entry.classId, renameWeapon) } } : entry) };
        if (Array.isArray(state.__managedFeatRows)) next.__managedFeatRows = state.__managedFeatRows.map(entry =>
          Array.isArray(entry?.userMasteries) ? { ...entry, userMasteries: entry.userMasteries.map(renameWeapon) } : entry);
        if (isPlainObject(state.__userContentPicks)) next.__userContentPicks = Object.fromEntries(Object.entries(state.__userContentPicks)
          .map(([id, picks]) => [id, Array.isArray(picks?.mastery) ? { ...picks, mastery: picks.mastery.map(renameWeapon) } : picks]));
        return next;
      },
      classMemories(memory) {
        if (!weapons.size || !isPlainObject(memory?.classes)) return memory;
        return { ...memory, classes: Object.fromEntries(Object.entries(memory.classes).map(([id, entry]) => [id,
          isPlainObject(entry?.values) ? { ...entry, values: mapBackupMasteryFields(entry.values, id, renameWeapon) } : entry])) };
      }
    };
  }

  // 純角色備份帶上作品的完整定義。從存檔的值和衍生 ID 找直接參照，再沿作品參照找間接依賴。
  function getBackupDependencies(character, library = getExportState(), { includeAvailable = true, settings = {} } = {}) {
    if (!library) return null;
    const works = new Map(KINDS.flatMap(kind => (library[kind] || []).map(work => [itemId(kind, work), work])));
    const ruleReferenceIds = userRuleReferenceIds(library);
    const creaturesByName = new Map((library.creatures || []).map(work => [work.name, work.id]));
    const used = new Set();
    const queue = [];
    const attachments = new Set();
    const attachmentIds = new Set((library.optionLibraries || []).map(optionLibrary => optionLibrary.attach?.id));
    const spellIds = (library.spells || []).map(work => work.spellId);
    const add = id => {
      if (!works.has(id) || used.has(id)) return;
      used.add(id);
      queue.push(works.get(id));
    };
    const scan = value => {
      if (typeof value === "string") {
        if (value.startsWith("ws:")) {
          add(value.slice(3));
          return;
        }
        if (attachmentIds.has(value)) attachments.add(value);
        add(value);
        for (const match of value.matchAll(/(?:^|[^a-z0-9])(user-(?:cl|sc|feat|race|bg|co|ol|item|creature)-[a-z0-9]{8})(?=$|[^a-z0-9])/gu)) {
          add(match[1]);
        }
        if (value.includes("custom-spell-") && !works.has(value)) {
          spellIds.forEach(id => { if (value.endsWith(id)) add(id); });
        }
        if (value.includes("{")) {
          ruleReferenceIds(value).forEach(add);
          for (const match of value.matchAll(/\{([^{}\n]{1,17})\}/gu)) {
            const id = creaturesByName.get(match[1]);
            const catalogId = id && globalScope.BestiaryCatalog?.findByName?.(match[1]);
            if (id && (!catalogId || isUserCreatureId(catalogId))) add(id);
          }
        }
      } else if (Array.isArray(value)) value.forEach(scan);
      else if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
          if (key === "__userContent" || key === "mergeSourceId" || key === "nameEn") continue;
          scan(key);
          scan(child);
        }
      }
    };
    scan(character);
    for (const key of ["dnd.tabletopActionPreferences.v1", "dnd.spellManagementMemories.v1",
      "dnd.spellManagementBackup.v1", "dnd.classOptionMemories.v1"]) {
      if (!settings[key]) continue;
      try { scan(JSON.parse(settings[key])); } catch (_error) { /* 角色設定的驗證與還原由其模組處理。 */ }
    }
    // 舊存檔的穿戴名稱可能沒有綁定物品 UID。
    const equippedNames = new Set(backupEquipmentFields.flatMap(key => [character?.[key], character?.droppedHands?.[key]]).filter(Boolean));
    (library.items || []).forEach(item => {
      if (equippedNames.has(item.name) || equippedNames.has(itemCatalogName(item))) add(item.id);
    });
    const characterClasses = new Set([character?.class, ...(character?.__multiclass?.classes || []).map(entry => entry.classId)]);
    const usesCustomClass = id => characterClasses.has(id) && isUserClassId(id);
    if (includeAvailable) {
      (library.spells || []).forEach(spell => { if (spell.classes.some(usesCustomClass)) add(spell.spellId); });
    }
    for (let cursor = 0; cursor <= queue.length; cursor += 1) {
      if (includeAvailable) {
        (library.optionLibraries || []).forEach(optionLibrary => {
          if (attachments.has(optionLibrary.attach?.id) || used.has(optionLibrary.attach?.id)) add(optionLibrary.id);
        });
      }
      if (cursor < queue.length) scan(queue[cursor]);
    }
    return { version: VERSION, ...Object.fromEntries(KINDS.map(kind => [kind,
      copyState((library[kind] || []).filter(work => used.has(itemId(kind, work))))])) };
  }

  // 分享只帶主職能力目前生效的選項與能還原穿戴 UID 的護甲模式。JSON 和自動存檔保留所有選擇。
  function getShareContentPicks(data) {
    const picks = isPlainObject(data?.__userContentPicks) ? data.__userContentPicks : {};
    if (!Object.keys(picks).some(isClassPickSource)) return picks;
    const active = new Map(classChoiceSources(activeUserClassFeatures(globalScope.getCharacterClassEntries?.(data, { blank: 0 }) || []), picks)
      .map(entry => [entry.id, entry]));
    return Object.fromEntries(Object.entries(picks).flatMap(([id, stored]) => {
      if (USER_CLASS_OPTION_ID_PATTERN.test(id)) {
        const choice = active.get(id)?.feature;
        const keys = choice?.feat ? ["feat"] : choice?.spells ? ["spell1", "spell2"] : [];
        const selected = Object.fromEntries(keys.filter(key => stored[key]).map(key => [key, stored[key]]));
        return Object.keys(selected).length ? [[id, selected]] : [];
      }
      if (!USER_CLASS_FEATURE_ID_PATTERN.test(id)) return [[id, stored]];
      const { options, armorMode, ...other } = stored;
      const entry = active.get(id);
      if (!entry?.feature.feat) delete other.feat;
      if (entry && options) {
        const { record, feature, level } = entry;
        const effective = subclassOptionState(record, feature, id, level, options).effective;
        if (effective.length) other.options = effective;
      }
      if (entry && armorMode && data.__inventory?.equipped?.armor === armorMode.uid
        && data.__inventory.items?.some(item => item.uid === armorMode.uid)
        && eligibleArmorModeArmor(entry)?.uid === armorMode.uid && armorModeOption(entry, armorMode.optionId)) {
        other.armorMode = { ...armorMode };
      }
      return Object.keys(other).length ? [[id, other]] : [];
    }));
  }

  /**
   * 分享用：只帶分享資料（data，已去掉不分享的欄位）裡有用到的自訂作品；都沒用到時回傳 null。
   * 還沒實作、不認得的種類與頂層不認得的欄位不帶（這一版不知道角色用了哪些）。
   */
  function getShareState(data) {
    const contentPicks = isPlainObject(data?.__userContentPicks) ? data.__userContentPicks : {};
    const otherPicks = Object.fromEntries(Object.entries(contentPicks).filter(([id]) => !isClassPickSource(id)));
    const { userClassEntities, ...shareData } = data || {};
    const used = collectUsedIds({ ...shareData, __userContentPicks: otherPicks }, new Set([...session.state.feats.map(feat => feat.id), ...(session.state.subclasses || []).map(subclass => subclass.id), ...(session.state.races || []).map(race => race.id),
      ...(session.state.spells || []).map(spell => spell.spellId), ...(session.state.classOptions || []).map(option => option.id), ...(session.state.creatures || []).map(creature => creature.id),
      ...(session.state.items || []).map(item => item.id), ...shownBackgrounds().map(background => background.id)]));
    if (Array.isArray(userClassEntities)) userClassEntities.forEach(entry => {
      if (isUserCreatureId(entry?.templateId)) used.add(entry.templateId);
    });
    const otherClasses = data?.__multiclass?.enabled === true && Array.isArray(data.__multiclass.classes) ? data.__multiclass.classes : [];
    const characterClasses = new Set([data?.class, ...otherClasses.map(entry => entry.classId)]);
    const activeClassFeatures = classChoiceSources(activeUserClassFeatures(globalScope.getCharacterClassEntries?.(data, { blank: 0 }) || []), contentPicks);
    activeClassFeatures.forEach(({ record, feature, id, level }) => {
      if (feature.feat && contentPicks[id]?.feat?.[0]) used.add(contentPicks[id].feat[0]);
      if (isUserCreatureId(feature.deployable?.creatureId)) used.add(feature.deployable.creatureId);
      if (feature.crafting) {
        const savedOptions = contentPicks[id]?.options;
        const selected = subclassOptionState(record, feature, id, level, Array.isArray(savedOptions) ? savedOptions : []);
        effectiveSubclassOptions(selected).forEach(({ item }) => {
          if (item.template?.kind === "magic") used.add(item.template.id);
        });
      }
    });
    // 自訂背景（第 8 步）：角色的背景欄（#background）的值（含本機搬家還沒寫進內容庫的）；起源專長是自創專長時一起帶，分享頁才給得出背景專長。
    const backgrounds = shownBackgrounds().filter(background => used.has(background.id));
    backgrounds.forEach(background => used.add(background.feat.id));
    const feats = session.state.feats.filter(feat => used.has(feat.id));
    // 自訂子職：角色的子職欄（#subclass）的值。
    const subclasses = (session.state.subclasses || []).filter(subclass => used.has(subclass.id));
    const classes = session.state.classes.filter(record => characterClasses.has(record.id) || subclasses.some(subclass => subclass.class === record.id));
    classes.forEach(record => (record.equipment?.A.items || []).forEach(item => {
      if (item.kind === "magic") used.add(item.id);
    }));
    // 自訂種族：角色的種族欄（#race）的值。
    const races = (session.state.races || []).filter(race => used.has(race.id));
    // 自創法術：準備與法術書、能力自選欄位、物品欄的卷軸與儲法、舊資料的額外法術，都由 collectUsedIds 遞迴讀取。
    // 自訂職業選項：角色的 __userClassOptions（勾了的作品 ID）；先決條件指到的其他自訂祈喚也帶，分享頁才判斷得出條件。
    const usedOptions = new Set((session.state.classOptions || []).filter(option => used.has(option.id)).map(option => option.id));
    (session.state.classOptions || []).filter(option => usedOptions.has(option.id)).forEach(option => {
      if (isUserClassOptionId(option.prereq?.invocation) && classOptionById(option.prereq.invocation)) usedOptions.add(option.prereq.invocation);
    });
    const classOptions = (session.state.classOptions || []).filter(option => usedOptions.has(option.id));
    // 帶上的作品「指定」的自創法術（給予法術、祈喚的給予法術）也帶，分享頁才找得到（玩家選的自創法術是角色資料裡的值，上面已經算到）。
    [...feats, ...subclasses.flatMap(subclass => subclass.features), ...races.flatMap(race => race.traits)]
      .forEach(holder => (holder.spells || []).forEach(row => { if (row.spell) used.add(row.spell); }));
    classOptions.forEach(option => { if (option.spell?.id) used.add(option.spell.id); });
    // 選項庫（21.37）：掛在角色目前的職業、子職、專長、種族上的庫，只帶角色勾的選項（加上先決條件指到的）；
    // 掛的自訂子職、專長、種族本來就是角色用到的作品（上面已經算到）。
    const libraryPickLists = isPlainObject(data?.__userClassOptions?.libraries) ? data.__userClassOptions.libraries : {};
    activeClassFeatures.forEach(({ feature, id, level }) => {
      (feature.spells || []).filter(row => (row.level || 0) <= level).forEach(row => {
        const spell = row.spell || resolveGrantedRow(row, contentPicks[id]);
        if (spell) used.add(spell);
      });
    });
    const classEntries = globalScope.getCharacterClassEntries?.(data) || [];
    const optionLibraries = (session.state.optionLibraries || []).filter(library => libraryAppliesTo(library, classEntries)).map(library => {
      const picked = new Set((Array.isArray(libraryPickLists[library.id]) ? libraryPickLists[library.id] : []).map(pickId => parseLibraryPickId(pickId)?.n).filter(Boolean));
      for (let round = 0; round < 4; round += 1) {
        library.options.filter(option => picked.has(option.n) && option.prereq?.option !== undefined).forEach(option => picked.add(option.prereq.option));
      }
      return { ...library, options: library.options.filter(option => picked.has(option.n)) };
    });
    optionLibraries.forEach(library => library.options.forEach(option => (option.spells || []).forEach(row => { if (row.spell) used.add(row.spell); })));
    // 說明可連帶引用其他作品。先加入角色已有的物品、法術、生物，再沿引用查找，每件作品只掃一次。
    const referenceWorks = new Map([
      ...session.state.spells.map(spell => [spell.spellId, spell]),
      ...session.state.items.map(item => [item.id, item]),
      ...session.state.creatures.map(({ intro: _intro, ...rest }) => [rest.id, rest])
    ]);
    const ruleReferenceIds = userRuleReferenceIds(session.state);
    const queued = new Set([...referenceWorks.keys()].filter(id => used.has(id)));
    const queue = [feats, classes, subclasses, races, classOptions, optionLibraries, data?.__tabletopActionPreferences?.customActions || [],
      ...[...queued].map(id => referenceWorks.get(id))];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const texts = stringsOf(queue[cursor]);
      const itemSpells = isUserItemId(queue[cursor]?.id) ? (queue[cursor].spells || []).map(row => row.spell) : [];
      const references = [...itemSpells, ...texts.flatMap(ruleReferenceIds), ...referencedCreatureIds(texts)];
      for (const id of references) {
        if (queued.has(id) || !referenceWorks.has(id)) continue;
        used.add(id);
        queued.add(id);
        queue.push(referenceWorks.get(id));
      }
    }
    const spells = session.state.spells.filter(spell => used.has(spell.spellId));
    const creatures = session.state.creatures.filter(creature => used.has(creature.id));
    const items = session.state.items.filter(item => used.has(item.id));
    return feats.length || classes.length || subclasses.length || races.length || spells.length || classOptions.length || creatures.length || items.length || backgrounds.length || optionLibraries.length
      ? copyState({ version: VERSION, feats, ...(classes.length ? { classes } : {}), ...(subclasses.length ? { subclasses } : {}), ...(races.length ? { races } : {}), ...(spells.length ? { spells } : {}),
        ...(items.length ? { items } : {}), ...(backgrounds.length ? { backgrounds } : {}), ...(classOptions.length ? { classOptions } : {}),
        ...(creatures.length ? { creatures } : {}), ...(optionLibraries.length ? { optionLibraries } : {}) }) : null;
  }

  // ── 跑團：讀角色卡的數值、擲骰、顯示說明 ──

  // 屬性值（含魔法物品的有效值）；屬性未填時沒有值（null）。
  function abilityScore(id) {
    const raw = globalScope.getEffectiveAbilityValue?.(id) ?? document.getElementById(id)?.value;
    const score = Number.parseInt(String(raw ?? "").trim(), 10);
    return Number.isInteger(score) ? score : null;
  }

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

  /**
   * 數值填空用的角色數值：熟練加值、六項屬性調整值與屬性值、等級、法術命中加值與豁免難度（沒有時為 null）、各屬性的 8＋熟練＋調整值。
   * context（子職的名稱，subclassNameContext）：另外加上 {職業等級}、職業欄位與等級表的值。
   */
  function getUserTextValues(context = null) {
    // {等級} 是角色等級（總等級；沒選職業時照等級欄，等級未填時 1 級）。
    const level = Math.max(1, Number(globalScope.getCharacterTotalLevel?.(null, { withoutClass: true })) || 1);
    const proficiency = Number(globalScope.getProficiencyBonus?.() ?? globalScope.calculateProficiencyBonus?.(level) ?? 2);
    const values = { 熟練: Number.isFinite(proficiency) ? proficiency : 2, 等級: level,
      法術命中: readSignedField("spell-attack-bonus"), 法術DC: readSignedField("spell-save-dc") };
    ABILITIES.forEach(([id, label]) => {
      values[label] = abilityModifier(id);
      values[`${label}值`] = abilityScore(id);
      values[`${label}DC`] = 8 + values.熟練 + values[label];
    });
    return isPlainObject(context?.values) ? { ...values, ...context.values } : values;
  }

  // 跑團選項的名稱：自訂子職的按鈕（option.userFeature）用那個子職的名稱，其他沒有。
  // 自訂職業選項的按鈕與超魔法（option.userClassOption）用那個職業的名稱（{職業等級} 等）。
  const contextForOption = option => option?.userFeature ? userFeatureTextContext(option.userFeature)
    : option?.userClassOption ? classOptionNameContext(classOptionById(option.userClassOption)?.kind)
      : option?.userLibraryOption ? libraryContextForOptionId(option.userLibraryOption) : null;
  // 名稱的文字（「角色卡沒有…」「沒有…」用）。
  const nameWord = (name, context) => nameInfo(name, context)?.word || name;

  const diceRollerEnabled = () => globalScope.DiceRoller?.isEnabled?.() === true;
  const skippedCountText = item => `骰數是 ${item.count < 0 ? "−" : ""}${Math.abs(item.count)}（${item.name}）`;

  /**
   * 擲按鈕的骰式：按下時才讀角色卡的值，代入後交給 DiceRoller.rollExpression()。紀錄名稱「按鈕名稱 代入後骰式（代入來源；不擲的那組）」。
   * 擲不了時只用 toast 說明原因、不擲。回傳 DiceRoller 的結果或 null。
   */
  function rollUserDice(template, label, option = null) {
    const context = contextForOption(option);
    const parsed = parseDiceTemplate(String(template || "").trim(), context);
    if (!parsed.ok) return null;
    const notify = message => globalScope.AppDialog?.notify(message, { tone: "warning" });
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(context));
    if (!resolved.ok) {
      if (resolved.reason === "missing") notify(`角色卡沒有${nameWord(resolved.name, context)}，請手動擲 ${template}。`);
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

  /**
   * 「使用能力」確認視窗的骰式那一段（規劃 21.18 的精簡寫法，不列代入來源）：{ ok, text }。
   * 擲得了是「擲 1d8+3」；擲不了時寫出原因（次數仍會扣）：「沒有法術命中加值，不會擲骰」「骰數是 −1（力量），不會擲骰」
   * 「擲骰功能已關閉，請手動擲 1d8+3」「骰子太多，請手動擲」。沒有骰式時 null。
   */
  function describeActionDice(option) {
    const context = contextForOption(option);
    const parsed = parseDiceTemplate(String(option?.dice || "").trim(), context);
    if (!parsed.ok) return null;
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(context));
    if (resolved.ok) {
      if (!diceRollerEnabled()) return { ok: false, text: `擲骰功能已關閉，請手動擲 ${resolved.expression}` };
      if (!globalScope.DiceRoller?.canRollExpression?.(resolved.expression)) return { ok: false, text: "骰子太多，請手動擲" };
      return { ok: true, text: `擲 ${resolved.expression}` };
    }
    if (resolved.reason === "missing") return { ok: false, text: `沒有${nameWord(resolved.name, context)}，不會擲骰` };
    if (resolved.reason === "noDice") return { ok: false, text: `${resolved.skipped.map(skippedCountText).join("、")}，不會擲骰` };
    return { ok: false, text: "骰子太多，請手動擲" };
  }

  /**
   * 跑團說明區的自訂專長按鈕（action-panel.js 標 userContent 的選項）：說明的 {名稱} 代入目前數值，裡面的骰式照自訂動作可點；
   * 有骰式而且不用消耗時，下面多一個「擲骰：…」按鈕。
   */
  function renderUserActionDescription(target, option) {
    const context = contextForOption(option);
    const values = getUserTextValues(context);
    const text = substituteUserText(option.userText ?? option.description, values, context);
    if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(target, text, option.label);
    else target.textContent = text;
    // 有消耗設定的按鈕由「使用能力」先扣資源再擲（tabletop-actions.js）。
    if (!option.dice || option.resourceKey || option.spellSlotMinLevel) return;
    const parsed = parseDiceTemplate(option.dice, context);
    if (!parsed.ok) return;
    const resolved = resolveDiceTemplate(parsed.terms, values);
    const row = element("div", "tabletop-user-dice");
    const button = element("button", "tabletop-dice-expression tabletop-user-dice__roll", `擲骰：${resolved.ok ? resolved.expression : option.dice}`);
    button.type = "button";
    button.disabled = !diceRollerEnabled();
    button.setAttribute("aria-label", button.disabled ? `${button.textContent}；請先開啟擲骰系統`
      : `擲 ${option.label} ${resolved.ok ? resolved.expression : option.dice}${resolved.note ? `（${resolved.note}）` : ""}`);
    button.addEventListener("click", () => rollUserDice(option.dice, option.label, option));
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

  const featTypeShort = type => globalScope.getFeatTypeLabel?.(type)?.short || type;
  const selectionLocations = featId => globalScope.getFeatSelectionLocations?.(featId) || [];
  // 內容庫改動之後（本頁儲存、其他分頁改了）：重列專長選單、自訂背景頁（起源專長的名稱）與提醒。
  function refreshSheet() {
    if (typeof document === "undefined") return;
    globalScope.refreshFeatMenusForContentChange?.();
    if (isUserBackgroundId(document.getElementById("background")?.value || "")) globalScope.updateBackgroundFeature?.();
    // 依自訂內容的提醒（選項不在清單、精通、技能名額）立刻重算，不必重新整理。
    globalScope.updateClassFeatureChoiceReminder?.();
    // 自創法術：法術頁、準備視窗、跑團、商店與搜尋的清單重畫（SpellManagement 轉發 spellmanagementchange）。
    globalScope.SpellManagement?.notifyCatalogChange?.();
    // 自訂職業選項（4d）：職業頁魔能祈喚、超魔法清單最後的卡片與計數。
    globalScope.renderUserClassOptionViews?.();
  }

  /**
   * 編輯視窗：把一個專長寫進內容庫（新增，或取代同 ID 的那一筆；remove 時刪掉），先重讀那一格、只改這一筆。
   * 寫入成功後重列選單並立刻存角色（例如刪除時清掉的選擇）。回傳 writeLibrary 的結果。
   */
  async function commitFeat(feat, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.feats.some(work => work.id === feat.id
        && stableJson(work) !== stableJson(feat))) return { fail: { reason: "stale" } };
      const exists = current.feats.some(item => item.id === feat.id);
      const feats = remove ? current.feats.filter(item => item.id !== feat.id)
        : exists ? current.feats.map(item => item.id === feat.id ? feat : item) : [...current.feats, feat];
      if (!remove && !exists && feats.length > ADD_LIMITS.feats) return { fail: { reason: "limit", kind: "feats", limit: ADD_LIMITS.feats, over: feats.length - ADD_LIMITS.feats } };
      return { next: { ...current, feats } };
    }, { expectedRevision });
    if (result.ok) {
      refreshSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  /**
   * 自創法術的編輯視窗（tabletop-custom-spells.js）：把 values 寫進內容庫（spellId 省略是新增，給的話取代同編號那一筆）。
   * 名稱不能和內建法術或內容庫裡其他自創法術相同。回傳 { ok: true, spell } 或 { ok: false, reason }；
   * reason：duplicate（同名自創法術）、builtin（和內建法術同名）、not-found、invalid，與 writeLibrary 的原因。
   */
  // restore：另一個分頁剛刪了這一筆、玩家選「存回去」時，用原編號加回去。
  function saveSpell(values, spellId = "", { restore = false, expected } = {}) {
    if (writesLocked || globalScope.SHARE_MODE === true) return { ok: false, reason: "locked" };
    let saved = null;
    const result = writeLibrary(current => {
      const previous = current.spells.find(spell => spell.spellId === spellId) || null;
      const exists = Boolean(previous);
      if (expected !== undefined && stableJson(expected) !== stableJson(previous)) return { fail: { reason: "stale" } };
      if (spellId && !exists && !restore) return { fail: { reason: "not-found" } };
      if (!exists && current.spells.length >= ADD_LIMITS.spells) return { fail: { reason: "limit", kind: "spells", limit: ADD_LIMITS.spells, over: current.spells.length + 1 - ADD_LIMITS.spells } };
      const id = spellId || createSpellId(new Set(current.spells.map(spell => spell.spellId)));
      // 編輯時保留這一版不認得的欄位（之後的版本新增的）。
      const spell = normalizeSpell({ ...extrasOf(previous, SPELL_KEYS), resolution: previous?.resolution, ...values, spellId: id },
        { left: EXTRA_LIMIT }, new Map(current.classes.map(record => [record.id, record])));
      if (!spell) return { fail: { reason: "invalid" } };
      if (isBuiltInSpellName(spell.nameZh)) return { fail: { reason: "builtin" } };
      if (current.spells.some(item => item.spellId !== id && item.nameZh === spell.nameZh)) return { fail: { reason: "duplicate" } };
      saved = spell;
      return { next: { ...current, spells: exists ? current.spells.map(item => item.spellId === id ? spell : item) : [...current.spells, spell] } };
    });
    return afterLibraryWrite(result, written => {
      if (!written.ok) return written;
      refreshSheet();
      activeOverview?.refresh();
      return { ok: true, spell: copyState(saved) };
    });
  }

  /** 刪除自創法術（確認視窗與清掉目前角色的選擇在 tabletop-custom-spells.js）：只改內容庫那一筆。 */
  function removeSpell(spellId, { expected } = {}) {
    if (writesLocked || globalScope.SHARE_MODE === true) return { ok: false, reason: "locked" };
    const result = writeLibrary(current => {
      const previous = current.spells.find(spell => spell.spellId === spellId);
      if (!previous) return { fail: { reason: "not-found" } };
      if (expected && stableJson(expected) !== stableJson(previous)) return { fail: { reason: "stale" } };
      return { next: { ...current, spells: current.spells.filter(spell => spell.spellId !== spellId) } };
    });
    return afterLibraryWrite(result, saved => {
      if (saved.ok) {
        refreshSheet();
        activeOverview?.refresh();
      }
      return saved;
    });
  }

  // 寫入失敗時編輯視窗顯示的原因（視窗保持開著）。
  function writeFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創專長已達上限（${ADD_LIMITS.feats} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    if (result.reason === "bytes") return "自創房規資料庫已達容量上限。請先匯出備份，再刪除不需要的作品。";
    if (result.reason === "stale") return "自創房規資料庫已在其他分頁更新。已保留你的修改，請確認後再試。";
    if (result.reason === "storage") return "無法儲存：瀏覽器的儲存空間可能已滿，原設定已保留。請先匯出 JSON 備份，再刪除不需要的資料後重試。";
    return "無法儲存，原設定已保留，請重試。";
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
      if (truncated) setFieldMessage(input, `貼上的文字超過上限，已截斷為 ${input.maxLength} 字。`, "note");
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

  function appendEnglishName(container, nameEn) {
    if (!nameEn) return;
    const english = element("small", "user-work-name-en", nameEn);
    english.lang = "en";
    english.dataset.creatureLinks = "off";
    container.append(" ", english);
  }

  function englishNameField(fields, draft) {
    fields.nameEn = textInput(fields.name.id + "-en", draft.nameEn, LIMITS.nameEn);
    return labeled("英文名稱（選填）", fields.nameEn, counter(fields.nameEn, () => LIMITS.nameEn).output);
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

  // ── (i) 名稱提示（規劃 21.16、21.17；說明與骰式的名稱跑團時填上數字，這個功能叫「數值填空」）：能寫名稱的欄位標籤旁一個圓框 i，點開在標籤下方展開一塊，只列這個欄位能用的名稱；
  // 點名稱插在游標位置。再點一次、點外面或按 Esc 收起（Esc 只收提示，不關視窗：編輯視窗的 onEscape 先問 closeNameTips()）。
  // 面板只放一句說明、一個用目前數值算的例子、分組標題與名稱按鈕（按鈕上的灰字是目前的值）；角色卡與跑團各顯示什麼寫在 BEHAVIOR.md（21.17）。
  // kind：text（說明：屬性調整值、屬性值、熟練／等級／法術、屬性 DC、給予選的值）、dice（骰式）、label（按鈕名稱：只有給予選的值）。
  // grantKeys()：這個作品（或這項能力）目前加了哪些給予；給予選的值只列這幾項。自訂專長、子職、自創法術、跑團自訂按鈕共用，之後種族、物品沿用。
  let openNameTip = null;
  function closeNameTips() {
    if (!openNameTip) return false;
    openNameTip.close();
    return true;
  }
  const NAME_TIP_GRANT_NAMES = Object.freeze({ saves: "豁免", languages: "語言", resistances: "抗性", advantage: "優勢", disadvantage: "劣勢" });
  // 灰字：說明照跑團顯示的樣子（textNameInfo 的 signed），骰式照骰式說明（DICE_TEMPLATE_NAMES 的 signed）。
  // context（自訂子職，4b）：多兩組，「〔職業名〕」（{職業等級}＋這個職業的特性表欄位）與「等級表」（編輯中的欄名）；按鈕名稱沒有。
  function nameTipGroups(kind, grantKeys, values, context = null) {
    const shown = name => {
      const value = values[name];
      if (isDiceValue(value)) return diceValueText(value);
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
      const signed = kind === "dice" ? DICE_TEMPLATE_NAMES[name]?.signed : textNameInfo(name)?.signed;
      return signed ? signedNumber(Math.trunc(Number(value))) : plainNumber(Math.trunc(Number(value)));
    };
    const chips = names => names.map(name => ({ name, value: shown(name) }));
    const grants = Object.entries(NAME_TIP_GRANT_NAMES).filter(([key]) => grantKeys().includes(key)).map(([, name]) => ({ name }));
    const grantGroup = grants.length ? [{ title: "給予選的值", chips: grants }] : [];
    if (kind === "label") return grantGroup;
    const extraNames = group => Object.entries(context?.names || {}).filter(([, info]) => info.group === group).map(([name]) => name);
    const subclassGroups = [
      ...(extraNames("class").length ? [{ title: context.classTitle || "職業", chips: chips(extraNames("class")) }] : []),
      ...(extraNames("table").length ? [{ title: "等級表", chips: chips(extraNames("table")) }] : [])
    ];
    const abilityMods = { title: "屬性調整值", chips: chips(DICE_ABILITY_NAMES) };
    if (kind === "dice") return [abilityMods, { title: "熟練／等級／法術", chips: chips(["熟練", "等級", "法術命中"]) }, ...subclassGroups];
    return [
      abilityMods,
      { title: "屬性值", chips: chips(DICE_ABILITY_NAMES.map(name => `${name}值`)) },
      { title: "熟練／等級／法術", chips: chips(["熟練", "等級", "法術命中", "法術DC"]) },
      { title: "屬性 DC", chips: chips(DICE_ABILITY_NAMES.map(name => `${name}DC`)) },
      ...subclassGroups,
      ...grantGroup
    ];
  }
  // 開頭的例子：「例：{感知}d8 → 3d8」；感知調整值 0 以下時改用熟練加值，不寫出擲不了的 0d8。
  function nameTipExample(values) {
    const wisdom = Math.trunc(Number(values.感知));
    if (Number.isFinite(wisdom) && wisdom > 0) return `例：{感知}d8 → ${wisdom}d8`;
    return `例：{熟練}d6 → ${Math.trunc(Number(values.熟練)) || 2}d6`;
  }
  // context()：自訂子職的名稱（subclassNameContext；編輯中的等級表與職業），其他作品沒有。
  // 「生物名稱」一組（5c，21.28 第 9 項）：說明欄位（text）與自訂生物自己的文字（creature）最後一組；
  // 「從怪物資料挑…」打開怪物資料查詢視窗的挑選模式（插入），把 {名稱} 放進游標位置。
  function creatureNameGroup(insert) {
    const box = element("div", "user-name-tips__group user-name-tips__group--creature");
    box.dataset.creatureLinks = "off";
    const pick = element("button", "user-content-add user-name-tips__pick", "從怪物資料挑…");
    pick.type = "button";
    pick.addEventListener("click", async () => {
      const id = await globalScope.BestiaryViewer?.openPicker?.({ title: "插入生物名稱", trigger: pick, eligible: () => true, chooseLabel: "插入", cardChooseLabel: "插入這隻" });
      const row = typeof id === "string" && id ? globalScope.BestiaryCatalog?.list?.().find(item => item.id === id) : null;
      if (row) insert(row.name);
    });
    box.append(element("p", "user-name-tips__group-title", "生物名稱"),
      element("p", "user-name-tips__lead", "寫怪物資料或自創生物的名稱，例如 {狼}，會變成可點開資料卡的名稱。"), pick);
    return box;
  }

  // 在同一塊提示裡挑選，跑團自訂按鈕的編輯視窗也能保留草稿與游標。
  function showRuleReferencePicker(panel, insert, goBack) {
    const catalog = globalScope.RuleReferences;
    const controls = element("div", "user-reference-picker__controls");
    const kind = selectInput(`${panel.id}-kind`, Object.entries(catalog.labels), "spell");
    kind.setAttribute("aria-label", "資料類別");
    const search = element("input");
    search.type = "search";
    search.autocomplete = "off";
    search.placeholder = "搜尋中英文名稱";
    search.setAttribute("aria-label", "搜尋名稱");
    search.dataset.stateTransient = "true";
    const back = element("button", "user-content-add", "返回");
    back.type = "button";
    back.addEventListener("click", goBack);
    controls.append(kind, search, back);

    const summary = element("p", "user-name-tips__lead");
    summary.setAttribute("role", "status");
    const results = element("div", "user-reference-picker__results");
    let records = catalog.list(kind.value);
    const filter = () => {
      const query = search.value.trim().toLowerCase();
      const matches = records.filter(row => row.name.toLowerCase().includes(query) || row.nameEn?.toLowerCase().includes(query));
      const buttons = matches.map(row => {
        const button = element("button", "user-reference-picker__result", row.name);
        button.type = "button";
        button.setAttribute("aria-label", `插入${catalog.labels[kind.value]}「${row.name}」`);
        if (row.nameEn) button.appendChild(element("small", "", row.nameEn));
        button.addEventListener("click", () => insert(catalog.formatToken(kind.value, row.name)));
        return button;
      });
      results.replaceChildren(...buttons);
      summary.textContent = matches.length ? `${matches.length} 筆，點名稱插入。` : "找不到符合的名稱。";
    };
    kind.addEventListener("change", () => {
      records = catalog.list(kind.value);
      filter();
    });
    search.addEventListener("input", filter);
    search.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) event.preventDefault();
    });
    // 查詢文字與類別只屬於挑選介面，不觸發外層編輯器的草稿更新。
    for (const eventName of ["input", "change"]) controls.addEventListener(eventName, event => event.stopPropagation());
    panel.replaceChildren(controls, summary, results);
    panel.scrollTop = 0;
    filter();
    search.focus();
  }

  function attachNameTips(field, input, { kind = "text", grantKeys = () => [], label = "", context = () => null } = {}) {
    let head = field.querySelector(".user-content-field__head");
    const labelElement = head?.matches("label") ? head : head?.querySelector("label");
    if (!head || !labelElement) return null;
    if (head === labelElement) {
      head = element("div", "user-content-field__head");
      labelElement.replaceWith(head);
      labelElement.classList.remove("user-content-field__head");
      head.appendChild(labelElement);
    }
    const button = element("button", "user-name-tip-button");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", `${label || labelElement.textContent}${kind === "creature" ? "可以寫的生物名稱" : "可以用的名稱"}`);
    const icon = element("span", "info-icon", "i");
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    const labelWrap = element("span", "user-content-field__label");
    labelElement.replaceWith(labelWrap);
    labelWrap.append(labelElement, button);
    const panel = element("div", "user-name-tips");
    panel.id = `${input.id}-name-tips`;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", button.getAttribute("aria-label"));
    panel.hidden = true;
    button.setAttribute("aria-controls", panel.id);
    head.after(panel);
    const insert = (name, start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start) => {
      const token = `{${name}}`;
      if (input.maxLength >= 0 && input.value.length - (end - start) + token.length > input.maxLength) {
        globalScope.AppDialog.notify(`欄位上限為 ${input.maxLength} 字，請先縮短文字再插入。`, { tone: "warning" });
        return false;
      }
      input.setRangeText(token, start, end, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      return true;
    };
    const chipButton = ({ name, value }) => {
      const chip = element("button", "user-name-chip", `{${name}}`);
      chip.type = "button";
      chip.setAttribute("aria-label", `插入 {${name}}${value !== undefined ? `（目前 ${value}）` : ""}`);
      if (value !== undefined) chip.appendChild(element("small", "", value));
      chip.addEventListener("click", () => insert(name));
      return chip;
    };
    const render = () => {
      if (kind === "creature") {
        panel.replaceChildren(creatureNameGroup(insert));
        return;
      }
      const extra = (() => { try { return context(); } catch { return null; } })();
      const values = (() => { try { return getUserTextValues(extra); } catch { return {}; } })();
      panel.replaceChildren(element("p", "user-name-tips__lead", kind === "label" ? "點一下插入，會換成這裡選的值。" : "點一下插入，跑團時會變成灰色的數字。"));
      if (kind === "text") {
        const pick = element("button", "user-content-add user-reference-picker__open", "插入資料連結…");
        pick.type = "button";
        pick.addEventListener("click", () => {
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? start;
          showRuleReferencePicker(panel, name => {
            if (insert(name, start, end)) handle.close();
          }, () => {
            render();
            panel.querySelector(".user-reference-picker__open").focus();
          });
        });
        panel.prepend(pick);
      }
      if (kind !== "label") panel.appendChild(element("p", "user-name-tips__example", nameTipExample(values)));
      const groups = nameTipGroups(kind, grantKeys, values, extra);
      if (kind === "label" && !groups.length) panel.appendChild(element("p", "user-name-tips__lead", "目前還沒有設定「給予」，所以沒有可以插入按鈕名稱的名稱。"));
      groups.forEach(group => {
        const box = element("div", "user-name-tips__group");
        const list = element("div", "user-name-tips__chips");
        list.append(...group.chips.map(chipButton));
        box.append(element("p", "user-name-tips__group-title", group.title), list);
        panel.appendChild(box);
      });
      if (kind === "text") panel.appendChild(creatureNameGroup(insert));
    };
    const onOutside = event => {
      if (!panel.contains(event.target) && !button.contains(event.target)) handle.close();
    };
    const handle = {
      open() {
        if (openNameTip && openNameTip !== handle) openNameTip.close();
        render();
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        openNameTip = handle;
        document.addEventListener("pointerdown", onOutside, true);
      },
      close() {
        if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        if (openNameTip === handle) openNameTip = null;
        document.removeEventListener("pointerdown", onOutside, true);
      }
    };
    button.addEventListener("click", () => (panel.hidden ? handle.open() : handle.close()));
    return handle;
  }

  // ── (i) 規則說明（特殊武器、特殊護甲）：和名稱提示同一種按鈕與展開塊、同一套開關（同時只開一個；再點一次、點外面或按 Esc 收起，Esc 只收提示不關視窗）。
  // anchor 後面插入按鈕（不要放進勾選框的 <label>，點它才不會切換勾選；inside: true 時接在 anchor 裡面最後，例如那一行的欄名），說明塊插在 line（那一行）的下面、推開下面的內容。
  // 內容：粗體標題（title）、一段說明（lead）、清單（points：[開頭的粗體幾個字, 其餘文字]）；一律純文字、由 DOM 組成。
  const SPECIAL_GEAR_TIPS = Object.freeze({
    weapon: Object.freeze({ label: "特殊武器是什麼", title: "自創 SRD 沒有的武器",
      lead: "「特殊」分類用來做規則裡沒有的武器，例如網站內建的鏈條（武器）。",
      points: Object.freeze([
        ["需要熟練", "：職業的簡易、軍用武器熟練不包含特殊武器。"],
        ["取得熟練", "：在自創專長、子職、種族或魔能祈喚的「給予 → 武器」勾「特殊武器」，或指定這把。"],
        ["下拉選單", "：沒有熟練時，主手、副手選不到這把武器。"]
      ]) }),
    armor: Object.freeze({ label: "特殊護甲是什麼", title: "自創 SRD 沒有的護甲",
      lead: "「特殊」分類用來做輕甲、中甲、重甲以外的護甲，可以自己設定敏捷怎麼加進 AC。",
      points: Object.freeze([
        ["需要訓練", "：輕甲、中甲、重甲訓練不包含特殊護甲。"],
        ["取得訓練", "：在自創專長、子職、種族或魔能祈喚的「給予 → 護甲」勾「特殊護甲」，或指定這件。"],
        ["下拉選單", "：沒有訓練時，護甲欄選不到這件護甲。"]
      ]) })
  });
  function attachInfoTip(anchor, line, id, { label, title, lead, points }, { inside = false } = {}) {
    const button = element("button", "user-name-tip-button user-info-tip-button");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", label);
    const icon = element("span", "info-icon", "i");
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    if (inside) anchor.appendChild(button);
    else anchor.after(button);
    const panel = element("div", "user-name-tips user-info-tips");
    panel.id = id;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", label);
    panel.hidden = true;
    const list = element("ul", "user-info-tips__list");
    points.forEach(([strong, rest]) => {
      const item = element("li");
      item.append(element("strong", "", strong), document.createTextNode(rest));
      list.appendChild(item);
    });
    panel.append(element("p", "user-name-tips__group-title", title), element("p", "user-info-tips__text", lead), list);
    button.setAttribute("aria-controls", panel.id);
    line.after(panel);
    const onOutside = event => {
      if (!panel.contains(event.target) && !button.contains(event.target)) handle.close();
    };
    const handle = {
      open() {
        if (openNameTip && openNameTip !== handle) openNameTip.close();
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        openNameTip = handle;
        document.addEventListener("pointerdown", onOutside, true);
      },
      close() {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
        if (openNameTip === handle) openNameTip = null;
        document.removeEventListener("pointerdown", onOutside, true);
      }
    };
    button.addEventListener("click", () => (panel.hidden ? handle.open() : handle.close()));
    return handle;
  }

  function selectInput(id, options, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    options.forEach(([optionValue, text]) => select.appendChild(new Option(text, optionValue)));
    select.value = value;
    return select;
  }

  function createCombinedUsesEditor(prefix, uses = {}, getTable, useInlineTable = () => !getTable) {
    const box = element("div", "user-content-resource-fields");
    const ability = selectInput(prefix + "-ability", ABILITIES, uses.ability || "wis");
    const minimum = numberInput(prefix + "-minimum", uses.minimum ?? "", 0, 99);
    const bonus = numberInput(prefix + "-bonus", uses.bonus ?? 0, 0, 99);
    const bonusField = labeled("固定增加幾次", bonus);
    const tableField = element("div", "user-content-resource-fields");
    const levelHint = element("span", "user-content-note");
    tableField.appendChild(levelHint);
    const minimumField = labeled("次數上限至少為幾次（選填）", minimum);
    minimumField.appendChild(element("span", "user-content-note", "例如填 2，算出來只有 1 次時，上限仍是 2 次。"));
    box.append(labeled("屬性", ability), bonusField, tableField, minimumField);
    const column = getTable ? selectInput(prefix + "-column", [], "") : null;
    let serial = 0;
    const rows = [];
    const columnField = column && labeled("增加次數的等級表欄位", column);
    const inlineField = element("div", "user-content-resource-fields");
    if (columnField) tableField.appendChild(columnField);
    tableField.appendChild(inlineField);
    function buildStages() {
      const list = element("div", "user-content-resource-fields");
      const add = element("button", "user-content-add", "＋新增級距");
      add.type = "button";
      inlineField.append(list, add);
      const addStage = (level, value) => {
        const id = prefix + "-stage-" + ++serial;
        const row = element("div", "user-content-choice-row");
        const from = numberInput(id + "-level", level, 1, MAX_LEVEL);
        const amount = numberInput(id + "-value", value, 0, 99);
        const remove = element("button", "user-content-remove", "移除");
        remove.type = "button";
        const stage = { from, amount };
        rows.push(stage);
        remove.addEventListener("click", () => {
          rows.splice(rows.indexOf(stage), 1);
          row.remove();
          add.disabled = false;
        });
        row.append(labeled("從幾級開始", from), labeled("增加幾次", amount), remove);
        list.appendChild(row);
        add.disabled = rows.length >= MAX_LEVEL;
      };
      for (const stage of uses.stages || [{ level: 1, value: 0 }]) addStage(stage.level, stage.value);
      add.addEventListener("click", () => {
        const taken = new Set(rows.map(row => Number(row.from.value)));
        let level = 1;
        while (taken.has(level)) level++;
        addStage(level, 0);
      });
    }
    const syncColumns = () => {
      if (!column) return;
      const selected = column.value || String(uses.column || "");
      const numeric = getTable().filter(item => item.kind === "number");
      column.replaceChildren(...numeric.map(item => new Option(item.label, String(item.n))));
      if (selected && !numeric.some(item => String(item.n) === selected)) column.appendChild(new Option("原欄位已移除或改為骰式", selected));
      if (selected) column.value = selected;
    };
    return {
      box, syncColumns, columnReference: () => Number(column?.value) || null,
      sync(kind, useClassLevel = Boolean(getTable)) {
        box.hidden = !isCombinedUses(kind);
        tableField.hidden = kind !== "abilityTable";
        const level = useClassLevel ? "該職業等級" : "角色總等級";
        levelHint.textContent = `依${level}計算。例如 1 級起加 1 次、5 級起加 2 次，4 級時仍加 1 次。`;
        const inline = useInlineTable();
        if (inline && kind === "abilityTable" && !inlineField.childElementCount) buildStages();
        inlineField.hidden = !inline;
        if (columnField) columnField.hidden = inline;
        bonusField.hidden = kind !== "abilityFixed";
      },
      read(kind, flag) {
        const result = { kind, ability: ability.value };
        const integer = (input, min, max) => {
          const n = Number(input.value);
          if (!input.value || !Number.isInteger(n) || n < min || n > max) flag(`請填 ${min}～${max} 的整數。`, input);
          return n;
        };
        if (minimum.value || minimum.validity.badInput) result.minimum = integer(minimum, 0, 99);
        if (kind === "abilityFixed") result.bonus = integer(bonus, 0, 99);
        else if (column && !useInlineTable()) {
          result.column = Number(column.value);
          if (!getTable().some(item => item.kind === "number" && item.n === result.column)) flag("請選擇有效的等級表數字欄。", column);
        } else {
          const levels = new Set();
          result.stages = rows.map(({ from, amount }) => {
            const level = integer(from, 1, MAX_LEVEL);
            if (levels.has(level)) flag("級距的起始等級重複。", from);
            levels.add(level);
            return { level, value: integer(amount, 0, 99) };
          });
          if (!rows.length) flag("至少需要一個級距。", tableField.querySelector("button"));
        }
        return result;
      }
    };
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

  // 先決條件每一種的說明（編輯視窗條件列下方）；沒有說明的種類不顯示。
  const CONDITION_NOTES = Object.freeze({
    feat: "排在這一格前面、而且可用的專長才算；可重複的專長有一次就算。",
    martialWeapons: "要熟練「全部軍用武器」；只熟練部分軍用武器（例如盜賊、武僧）不算。"
  });
  const featReferenceExists = (id, exceptId) => session.state.feats.some(feat => feat.id === id && feat.id !== exceptId)
    || (globalScope.getFeatRules?.(id) && globalScope.getFeatRules(id).source !== "user");

  // 先決條件「已有某專長」的下拉：內建專長依類別分組（選單順序），自訂專長排最後；不列 exceptId（正在編輯的這個）。
  // value 找不到時（自訂專長已刪除）保留成第一項，存檔照留原本的 ID。
  function featReferenceSelect(id, exceptId, value) {
    const select = document.createElement("select");
    select.id = id;
    select.dataset.stateTransient = "true";
    select.setAttribute("aria-label", "需要哪一個專長");
    select.appendChild(new Option("請選擇專長", ""));
    if (value && !featReferenceExists(value, exceptId)) {
      select.appendChild(new Option(value.startsWith("user-") ? MISSING_FEAT_REFERENCE : `找不到的專長「${value}」`, value));
    }
    const builtin = Object.entries(globalScope.getAllFeatRules?.() || {}).filter(([, rules]) => rules.source !== "user");
    const groups = featTypes().map(type => [globalScope.getFeatTypeLabel?.(type)?.full || type,
      builtin.filter(([, rules]) => rules.type === type).map(([featId]) => [featId, globalScope.getFeatText?.(featId)?.label || featId])]);
    groups.push([globalScope.getUserContentGroupLabel?.("feat") || "自創專長", session.state.feats.filter(feat => feat.id !== exceptId)
      .map(feat => [feat.id, globalScope.getFeatText?.(feat.id)?.label || globalScope.formatContentSourceName?.(feat.name, "user", [featTypeShort(feat.type)]) || feat.name])]);
    groups.filter(([, options]) => options.length).forEach(([label, options]) => {
      const group = document.createElement("optgroup");
      group.label = label;
      options.forEach(([optionValue, text]) => group.appendChild(new Option(text, optionValue)));
      select.appendChild(group);
    });
    select.value = value || "";
    return select;
  }

  async function confirmDelete(feat, trigger) {
    const backgrounds = backgroundsUsingFeat(feat.id).map(background => `「${background.name}」`).join("、");
    if (backgrounds) {
      await globalScope.AppDialog.showMessage({
        title: "無法刪除自創專長", trigger, confirmLabel: "知道了",
        message: `自創背景${backgrounds}用「${feat.name}」當起源專長。請先在${backgrounds}換一個起源專長，再刪除這個專長。`
      });
      return false;
    }
    const locations = selectionLocations(feat.id);
    // 作品從這台裝置的內容庫拿掉，之後就選不到；選擇只清目前角色的。之前匯出的 JSON 檔還有它，可以從那裡加回來。
    const restore = DELETE_RESTORE_TEXT;
    // 其他自訂專長的先決條件「已有某專長」選了它：條件照留，刪除後變成找不到（角色卡當成不符合）。
    const dependents = session.state.feats.filter(other => other.id !== feat.id
      && (other.prerequisite?.conditions || []).some(condition => condition.kind === "feat" && condition.feat === feat.id)).map(other => other.name);
    const dependentText = dependents.length ? `有 ${dependents.length} 個自創專長把它當先決條件：${dependents.join("、")}。刪除後，這些作品的這項先決條件將無法符合。` : "";
    const message = locations.length
      ? `目前角色在${locations.join("、")}選用了「${feat.name}」。刪除後，這些位置會改回「請選擇」，角色卡也無法再選用這個作品。${dependentText}${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${dependentText}${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創專長「${feat.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // ── 給予與選擇：「＋新增給予」「＋新增選擇」逐項加，畫面只出現加過的項目；小型控制項（.user-content-compact），子職能力、種族特質沿用同一套 ──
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
  function stripText(text) {
    return String(text).replace(TEXT_CONTROL_CHARS_GLOBAL, "");
  }
  // 「＋新增…」下拉：第一項是提示，已經加過的項目停用（變灰）；選了就加一行，下拉回到提示。
  const addSelect = (id, placeholder, entries, onPick) => {
    const select = selectInput(id, [["", placeholder], ...entries], "");
    select.classList.add("user-content-add-select");
    select.addEventListener("change", () => {
      const value = select.value;
      select.value = "";
      if (value) onPick(value);
    });
    return select;
  };

  // 錯誤時把那一行展開（勾選清單收起時看不到錯誤欄位）：給予的一行 → 展開函式。
  const grantExpanders = new WeakMap();

  /**
   * 「給予」編輯區塊（自訂專長；子職能力、之後的種族特質共用）。
   * prefix：控制項 ID 的開頭（專長是 user-feat）；nextIndex：同一個視窗共用的流水號；grants0：既有的給予；
   * isRepeatable／abilityMax：專長才有的「可重複」提醒與屬性+1 上限。
   * fixedOnly：子職選項清單的選項（4c）只能給固定的值：豁免、語言、抗性、優勢不出「玩家選」，武器不出精通，也沒有「顯示給予那一行」的開關（跟著能力）；
   * keepGrantLine：只給固定值、但保留開關（自訂魔能祈喚，4d）。
   * itemEffects：自訂物品的數值效果使用固定數字。攻擊加值只加這件武器，豁免加值套用所有豁免，速度加值無額外條件，最大 HP 按等級增加。
   * itemKind() 回傳 weapon／armor／shield／wondrous（換種類時呼叫 syncAllowed()）。
   */
  function createGrantEditor({ prefix, nextIndex, grants0 = {}, hideGrantLine = false, isRepeatable = () => false, abilityMax = () => 20,
    grantLineText = "在角色卡列出給予摘要（僅影響顯示）",
    baseNote = "", pickNote = "角色在專長列下方選。", fixedOnly = false, keepGrantLine = false,
    allowGrant = key => !GRANT_ITEMS[key].druidSubclassOnly, subclassGrants = false, legend = "角色卡自動套用的給予（選填）", addLabel = "＋ 選擇要給予的項目",
    itemEffects = false, itemKind = () => "", stateGrants = false, strictFixedChoices = false, allowUserEquipment = true, perLevelHpNote = "" }) {
    // ── 給予 ──（自訂物品叫「效果」：legend、addLabel）
    const grantBox = element("fieldset", "user-content-box user-content-compact user-content-grants");
    grantBox.appendChild(element("legend", "", legend));
    const grantList = element("div", "user-content-grant-list");
    let grantRows = [];
    // 只給德魯伊子職的項目只放進自訂子職的選單（subclassGrants），其他編輯視窗的選單沒有這一項。
    const grantMenu = addSelect(`${prefix}-grant-add`, addLabel, [], key => addGrantRow(key, null, true));
    // 兩組：原本的項目（熟練與特性）與第 7 步的數值加值（B 層）。
    const menuEntries = Object.entries(GRANT_ITEMS).filter(([, item]) => (subclassGrants || !item.druidSubclassOnly) &&
      (itemEffects || !item.itemOnly) && (stateGrants || !item.stateOnly));
    [["熟練與特性", false], [stateGrants ? "數值加值" : "數值加值（會改角色卡上的數字）", true]].forEach(([label, bonus]) => {
      const group = document.createElement("optgroup");
      group.label = label;
      menuEntries.filter(([, item]) => Boolean(item.bonus) === bonus).forEach(([key, item]) => {
        group.appendChild(new Option(itemEffects && key === "attackBonus" ? `${item.label}（這件武器）` : item.menuLabel || item.label, key));
      });
      grantMenu.appendChild(group);
    });
    const syncGrantMenu = () => {
      Array.from(grantMenu.options).forEach(option => {
        if (!option.value) return;
        // 只給德魯伊子職的項目（荒野形態 CR 上限）、這種物品用不到的效果：不出現在選單（已經加了的那一行照樣留著，儲存時擋）。
        // iOS Safari 不一定認 <option hidden>：藏起來的同時停用，至少選不到。加過的項目也停用（變灰）。
        const allowed = allowGrant(option.value);
        option.hidden = !allowed;
        option.disabled = !allowed || grantRows.some(row => row.key === option.value);
      });
      // 一組的項目都不能加時，連組名一起藏起來並停用。
      Array.from(grantMenu.querySelectorAll("optgroup")).forEach(group => {
        group.hidden = Array.from(group.children).every(option => option.hidden);
        group.disabled = group.hidden;
      });
      grantRows.forEach(row => row.syncItemKind?.());
      if (typeof syncGrantNotes === "function") syncGrantNotes();
    };
    // 可以重複取得、又有固定給予的項目時提醒：固定的部分不會疊加（使用者決定）。
    const repeatNote = element("p", "user-content-note user-content-repeat-note", "重複取得時，固定給予不會疊加（玩家選的、屬性+1 與名額每次都算）。");
    repeatNote.hidden = true;
    const hasFixedGrant = row => {
      if (["armor", "unarmedStrike", "darkvision", "movement", "deathSaveMinimum", "wildShapeMaxCr", "abilityScore", ...BONUS_GRANT_KEYS].includes(row.key)) return true;
      if (row.key === "weapons") return row.extra.categories.some(check => check.checked) || row.extra.items.values.length > 0
        || row.extra.propertyGroups.length > 0;
      if (["abilityIncrease", "tools"].includes(row.key)) return false;
      const mode = row.mode?.value || GRANT_ITEMS[row.key].modes[0];
      return (mode === "fixed" || mode === "mixed") && row.checks.some(check => check.checked);
    };
    function syncRepeatNote() {
      repeatNote.hidden = !(isRepeatable() && grantRows.some(hasFixedGrant));
    }
    grantBox.addEventListener("change", syncRepeatNote);
    // 角色卡專長說明要不要顯示「給予：」那一行（預設顯示；不顯示時作品寫 hideGrantLine: true）。編輯視窗內的摘要不受影響。
    const showGrantLine = choice("checkbox", { id: `${prefix}-show-grant-line`, checked: hideGrantLine !== true, text: grantLineText });
    // 說明（規劃 21.18）：預設只有一句（子職「達到這項能力的等級才生效。」；專長沒有），其他依加了的項目出現在下面：
    // 有玩家選（或武器精通）、有技能熟練或專精、有工具熟練。{豁免} 這類名稱只放在 (i)。
    const notes = element("div", "user-content-grant-notes");
    const noteLine = (text, kind) => {
      const line = element("p", "user-content-note", text);
      line.dataset.grantNote = kind;
      return line;
    };
    const noteLines = { pick: noteLine(pickNote, "pick"), skills: noteLine("玩家在技能頁自行勾選，網站只會提醒是否漏勾。", "skills"), tools: noteLine("玩家自行填寫工具名稱，網站只會提醒是否漏填。", "tools") };
    if (baseNote) notes.appendChild(noteLine(baseNote, "base"));
    notes.append(noteLines.pick, noteLines.skills, noteLines.tools);
    function syncGrantNotes() {
      const values = grantRows.map(row => [row.key, readGrantRow(row)]);
      noteLines.pick.hidden = !values.some(([key, value]) => (PICK_KEYS.includes(key) && isPickGrant(value[key])) || (key === "weapons" && value.weaponMastery > 0));
      noteLines.skills.hidden = !values.some(([key]) => key === "skills" || key === "expertise");
      noteLines.tools.hidden = !values.some(([key]) => key === "tools");
      notes.hidden = Array.from(notes.children).every(line => line.hidden);
    }
    ["change", "input"].forEach(type => grantBox.addEventListener(type, () => syncGrantNotes()));
    grantBox.append(grantList, repeatNote, grantMenu, notes, showGrantLine.row);
    // 自訂魔能祈喚（4d）只給固定的值，但有自己的「顯示給予那一行」開關（keepGrantLine）。
    showGrantLine.row.hidden = stateGrants || (fixedOnly && !keepGrantLine);
    const MODE_LABELS = Object.freeze({ fixed: "固定", choose: "玩家選", sheet: "技能頁勾" });
    // 每一項勾選清單的選項：[[值, 文字]]。
    const grantOptions = key => key === "armor" ? Object.entries(ARMOR_GRANTS)
      : GRANT_ITEMS[key].universe ? GRANT_ITEMS[key].universe().map(value => [value, key === "advantage" ? value : grantValueLabel(key, value)]) : [];

    // 「指定武器／護甲」：已選的是小方塊（✕ 移除），「＋ 加入…」下拉加一項（已選的停用）；值另存在一個隱藏欄位，有沒有改過的比對讀它。
    // groups：[[分組名稱, [[值, 文字]…]]…]；沒有可選的時下拉停用並寫 emptyText。
    function itemPicker(id, placeholder, groups, values, emptyText, ariaLabel) {
      const list = element("span", "user-content-pick-list");
      const store = document.createElement("input");
      store.type = "hidden";
      store.id = id;
      store.dataset.stateTransient = "true";
      const select = document.createElement("select");
      select.id = `${id}-add`;
      select.dataset.stateTransient = "true";
      select.className = "user-content-add-select";
      select.setAttribute("aria-label", ariaLabel);
      const entries = groups.flatMap(([, options]) => options);
      select.appendChild(new Option(entries.length ? placeholder : emptyText, ""));
      groups.forEach(([label, options]) => {
        const group = document.createElement("optgroup");
        group.label = label;
        options.forEach(([optionValue, text]) => group.appendChild(new Option(text, optionValue)));
        select.appendChild(group);
      });
      select.disabled = !entries.length;
      const labelOf = item => entries.find(([optionValue]) => optionValue === item)?.[1] || equipmentItemLabel(item);
      let current = [...values];
      const render = () => {
        store.value = JSON.stringify(current);
        list.replaceChildren(...current.map(item => {
          const chip = element("span", "user-content-pick-chip", labelOf(item));
          const remove = element("button", "", "✕");
          remove.type = "button";
          remove.setAttribute("aria-label", `移除${labelOf(item)}`);
          remove.addEventListener("click", () => {
            current = current.filter(other => other !== item);
            render();
            select.focus();
          });
          chip.appendChild(remove);
          return chip;
        }));
        Array.from(select.options).forEach(option => { if (option.value) option.disabled = current.includes(option.value); });
      };
      select.addEventListener("change", () => {
        if (select.value && !current.includes(select.value) && current.length < EQUIPMENT_ITEM_MAX) current.push(select.value);
        select.value = "";
        render();
      });
      render();
      return { nodes: [list, select, store], select, get values() { return [...current]; } };
    }

    // 指定武器的選項：內建武器依分類與近戰／遠程分組（含特殊武器）；自訂武器第 6 步接上。
    const WEAPON_PICK_GROUPS = Object.freeze([["simple", "melee", "簡易近戰"], ["simple", "ranged", "簡易遠程"], ["martial", "melee", "軍用近戰"],
      ["martial", "ranged", "軍用遠程"], ["special", "melee", "特殊"], ["special", "ranged", "特殊（遠程）"]]);
    const weaponPickGroups = () => {
      const definitions = Array.isArray(globalScope.EQUIPMENT_WEAPON_DEFINITIONS) ? globalScope.EQUIPMENT_WEAPON_DEFINITIONS : [];
      // 自訂物品的新武器（6b）接在最後一組「自創武器」，值是作品 ID（改名不受影響）。
      const userWeapons = allowUserEquipment ? (session.state.items || []).filter(item => item.kind === "weapon").map(item => [item.id, item.name]) : [];
      return [...WEAPON_PICK_GROUPS.map(([category, kind, label]) => [label, definitions
        .filter(weapon => weapon.category === category && weapon.kind === kind).map(weapon => [weapon.name, weapon.name])]), ["自創武器", userWeapons]]
        .filter(([, options]) => options.length);
    };
    // 指定護甲的選項：只列特殊護甲（規劃 21.1；內建沒有，第 6 步的自訂特殊護甲接上）。
    const armorPickGroups = () => {
      const names = specialArmorNames() || [];
      // 自訂物品的特殊護甲（6b）：值是作品 ID。
      const userArmors = allowUserEquipment ? (session.state.items || []).filter(item => item.kind === "armor" && item.armor.category === "special").map(item => [item.id, item.name]) : [];
      return [...(names.length ? [["特殊護甲", names.map(name => [name, name])]] : []), ...(userArmors.length ? [["自創特殊護甲", userArmors]] : [])];
    };

    // 加值的下拉（B 層，21.33）：+1～+10（固定數字）、熟練加值與六種屬性調整值（隨角色成長）一個下拉；選了屬性調整值才出「至少 +1」。
    // numbersOnly 排除隨角色成長的選項。diceOptions 列出該欄可選的骰式。
    // allowNone：第一項「不加」（命中、傷害二選一的寫法）。read() 回傳加值，選「不加」時是 undefined。
    function bonusValueControl(id, value, ariaLabel, { numbersOnly = false, allowNone = false, diceOptions = [] } = {}) {
      const select = document.createElement("select");
      select.id = id;
      select.dataset.stateTransient = "true";
      select.setAttribute("aria-label", ariaLabel);
      if (allowNone) select.appendChild(new Option("不加", ""));
      const fixedGroup = document.createElement("optgroup");
      fixedGroup.label = "固定數字";
      for (let number = 1; number <= BONUS_VALUE_MAX; number += 1) fixedGroup.appendChild(new Option(`+${number}`, String(number)));
      select.appendChild(fixedGroup);
      if (diceOptions.length) {
        const diceGroup = document.createElement("optgroup");
        diceGroup.label = "骰式";
        diceOptions.forEach(dice => diceGroup.appendChild(new Option(`+${dice}`, dice)));
        select.appendChild(diceGroup);
      }
      if (!numbersOnly) {
        const growGroup = document.createElement("optgroup");
        growGroup.label = "隨角色成長";
        growGroup.appendChild(new Option("熟練加值", "proficiency"));
        ABILITIES.forEach(([ability, label]) => growGroup.appendChild(new Option(`${label}調整值`, `ability:${ability}`)));
        select.appendChild(growGroup);
      }
      select.value = Number.isInteger(value) || diceOptions.includes(value) ? String(value) : value === "proficiency" ? "proficiency"
        : isPlainObject(value) ? `ability:${value.ability}` : allowNone ? "" : "1";
      if (select.selectedIndex < 0) select.value = allowNone ? "" : "1";
      const atLeast = compactCheck(`${id}-minimum`, "1", isPlainObject(value) && value.minimum === 1, "至少 +1");
      const sync = () => { atLeast.label.hidden = !select.value.startsWith("ability:"); };
      select.addEventListener("change", sync);
      sync();
      return {
        nodes: [select, atLeast.label],
        select,
        read() {
          if (!select.value) return undefined;
          if (select.value === "proficiency" || diceOptions.includes(select.value)) return select.value;
          if (select.value.startsWith("ability:")) return { ability: select.value.slice(8), ...(atLeast.input.checked ? { minimum: 1 } : {}) };
          return Number(select.value);
        }
      };
    }
    // 單選鈕（豁免、檢定的「適用」）。
    const compactRadio = (id, name, value, checked, text) => {
      const label = element("label", "user-content-tick");
      const input = document.createElement("input");
      input.type = "radio";
      input.id = id;
      input.name = name;
      input.value = value;
      input.checked = checked;
      input.dataset.stateTransient = "true";
      label.append(input, document.createTextNode(text));
      return { label, input };
    };
    // 條件下拉：[[值, 文字]]，值 "" 是一律。
    const conditionSelect = (id, options, value) => {
      const select = selectInput(id, options, value || options[0][0]);
      select.setAttribute("aria-label", "條件");
      return select;
    };

    // value：既有的設定（grants 的那一項；武器是 { weapons, improvisedWeapons, weaponMastery }，護甲是 { armor, armorItems }）；null 為新加的。
    function addGrantRow(key, value = null, expanded = false) {
      const armorItems0 = key === "armor" && isPlainObject(value) ? value.armorItems || [] : [];
      if (key === "armor" && isPlainObject(value)) value = value.armor || [];
      const index = nextIndex();
      const item = GRANT_ITEMS[key];
      const element_ = element("div", "user-content-grant");
      element_.dataset.grant = key;
      const head = element("div", "user-content-grant__head");
      const title = element("span", "user-content-grant__title", item.label);
      const summary = element("span", "user-content-grant__summary");
      const edit = element("button", "user-content-icon-button", "✎");
      edit.type = "button";
      edit.setAttribute("aria-label", `編輯${item.label}`);
      const remove = element("button", "user-content-icon-button", "✕");
      remove.type = "button";
      remove.setAttribute("aria-label", `刪除${item.label}`);
      head.append(title, summary, edit, remove);
      const panel = element("div", "user-content-grant__panel");
      panel.id = `${prefix}-grant-panel-${index}`;
      edit.setAttribute("aria-controls", panel.id);
      const row = { key, element: element_, summary, panel, edit, mode: null, count: null, checks: [], extra: {},
        extras: isPlainObject(value) && !["weapons", "unarmedStrike", "movement", "abilityScore", ...BONUS_GRANT_KEYS].includes(key) ? extrasOf(value, ["choose", "from", "fixed", "expertiseIfProficient"]) : {} };
      const message = element("p", "user-content-field-message");
      message.id = `${prefix}-grant-${index}-message`;
      message.hidden = true;
      // 這一行在這裡不能用時（換了物品種類、職業）的錯誤寫在這一行下面，焦點放在 ✎。
      fieldMessages.set(edit, message);
      // 模式（只列這一項能用的）與「選［N］項」。
      const modes = strictFixedChoices && item.modes.includes("fixed") ? ["fixed"] : item.modes;
      const initialMode = Array.isArray(value) ? "fixed" : isPlainObject(value) && modes.includes("choose") ? "choose"
        : isPlainObject(value) && modes.includes("sheet") ? "sheet" : modes.includes("fixed") || !modes.length ? "fixed" : modes[0];
      if (modes.length > 1) {
        row.mode = selectInput(`${prefix}-grant-mode-${index}`, modes.map(mode => [mode, MODE_LABELS[mode]]), initialMode);
        row.mode.setAttribute("aria-label", `${item.label}的方式`);
      }
      // 豁免、抗性、優勢（mixed）：一行裡可以同時有「固定」與「玩家選 N 項」（0 是不選），玩家選的範圍不含固定已勾的。
      const mixed = modes.includes("mixed");
      const countValue = key === "tools" ? value || 1 : mixed ? (Array.isArray(value) ? 0 : value?.choose ?? 1) : isPlainObject(value) ? value.choose || 1 : 1;
      if (modes.some(mode => mode !== "fixed") || key === "tools") {
        row.count = numberInput(`${prefix}-grant-count-${index}`, countValue, mixed ? 0 : 1, 18);
        row.count.setAttribute("aria-label", key === "tools" ? "幾項工具" : mixed ? "玩家選幾項（0 是不選）" : "選幾項");
      }
      const countWrap = element("span", "user-content-group__count");
      if (row.count) {
        countWrap.append(element("span", "user-content-choice-text", key === "tools" ? "任選" : "擇"), row.count,
          element("span", "user-content-choice-text", mixed ? "項（0 是不選）" : "項"));
      }
      const modeLine = compactLine(mixed ? "玩家選" : "方式");
      if (row.mode) modeLine.body.append(row.mode);
      if (row.count) modeLine.body.append(countWrap);
      const options = grantOptions(key);
      if (mixed) {
        const fixed = fixedPart(value);
        const from = isPlainObject(value) && value.from ? value.from : null;
        const list = (part, isChecked) => {
          const wrap = element("div", "user-content-ticks");
          const inputs = options.map(([optionValue, text]) => {
            const check = compactCheck(`${prefix}-grant-${key}-${part}-${index}-${optionValue}`, optionValue, isChecked(optionValue), text);
            wrap.appendChild(check.label);
            return check.input;
          });
          return { wrap, inputs };
        };
        const fixedList = list("fixed", optionValue => fixed.includes(optionValue));
        const fromList = list("from", optionValue => !fixed.includes(optionValue) && (from ? from.includes(optionValue) : true));
        row.checks = fixedList.inputs;
        row.fromChecks = fromList.inputs;
        const fixedLine = compactLine("固定", fixedList.wrap);
        row.fromLine = compactLine("從", fromList.wrap);
        panel.append(fixedLine.line);
        // 語言：清單沒有的語言「自己寫」兩格（grants.languageNames，每個 ≤8 字），接在固定的語言後面；玩家選照舊只從清單選。
        if (key === "languages") {
          const initialNames = expanded ? [] : grants0.languageNames || [];
          row.extra.names = ["例：鴉語", "第 2 種"].map((placeholder, nameIndex) => {
            const input = textInput(`${prefix}-grant-language-name-${index}-${nameIndex + 1}`, initialNames[nameIndex] || "", LANGUAGE_NAME_LIMITS.length);
            input.placeholder = placeholder;
            input.className = "user-content-language-name";
            input.setAttribute("aria-label", `自己寫的語言 ${nameIndex + 1}`);
            return input;
          });
          const namesLine = compactLine("自己寫", ...row.extra.names);
          const namesNote = element("p", "user-content-note", "清單沒有的語言寫在這裡（最多 2 種、每種 8 字），和清單裡的語言同名時請直接勾清單。");
          const namesMessage = element("p", "user-content-field-message");
          namesMessage.id = `${prefix}-grant-${index}-names-message`;
          namesMessage.hidden = true;
          row.extra.names[0].setAttribute("aria-describedby", namesMessage.id);
          fieldMessages.set(row.extra.names[0], namesMessage);
          panel.append(namesLine.line, namesNote, namesMessage);
        }
        panel.append(modeLine.line, row.fromLine.line);
        if (fixedOnly) {
          row.count.value = "0";
          modeLine.line.hidden = true;
        }
        row.checks[0].setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.checks[0], message);
        const fromMessage = element("p", "user-content-field-message");
        fromMessage.id = `${prefix}-grant-${index}-from-message`;
        fromMessage.hidden = true;
        row.fromChecks[0].setAttribute("aria-describedby", fromMessage.id);
        fieldMessages.set(row.fromChecks[0], fromMessage);
        panel.append(fromMessage);
        // 固定已勾的值不能再給玩家選：那一格停用並取消勾選；取消固定時，因為被固定佔用才拿掉的放回可選範圍
        // （原本是「全部可選」的話就回到全部）。讀進來時固定的值，在可選範圍是「全部」時也算被佔用的。
        row.fromChecks.forEach((target, optionIndex) => {
          if (row.checks[optionIndex].checked && !from) target.dataset.heldByFixed = "true";
        });
        row.syncFixed = () => row.checks.forEach((check, optionIndex) => {
          const target = row.fromChecks[optionIndex];
          if (check.checked && !target.disabled) {
            if (target.checked) target.dataset.heldByFixed = "true";
            target.checked = false;
          } else if (!check.checked && target.disabled && target.dataset.heldByFixed === "true") {
            target.checked = true;
            delete target.dataset.heldByFixed;
          }
          target.disabled = check.checked;
        });
        row.checks.forEach(check => check.addEventListener("change", () => { row.syncFixed(); row.syncMode(); }));
        row.count.addEventListener("input", () => row.syncMode());
        row.syncFixed();
      } else if (row.mode || row.count) panel.append(modeLine.line);
      // 勾選清單：固定時是給的項目，玩家選／技能頁勾時是「從哪些」。
      if (options.length && !mixed) {
        const selected = Array.isArray(value) ? value : isPlainObject(value) ? value.from || options.map(([option]) => option) : null;
        const checksLine = compactLine("");
        row.checksHead = checksLine.head;
        const wrap = element("div", "user-content-ticks");
        row.checks = options.map(([optionValue, text]) => {
          const check = compactCheck(`${prefix}-grant-${key}-${index}-${optionValue}`, optionValue,
            selected ? selected.includes(optionValue) : initialMode !== "fixed", text);
          wrap.appendChild(check.label);
          return check.input;
        });
        checksLine.body.appendChild(wrap);
        panel.append(checksLine.line);
        row.checks[0].setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.checks[0], message);
        // 「特殊護甲」後面的 (i)：分類的用途與訓練規則。
        const special = key === "armor" ? row.checks.find(check => check.value === "special") : null;
        if (special) attachInfoTip(special.closest("label"), checksLine.line, `${prefix}-grant-armor-${index}-special-tip`, SPECIAL_GEAR_TIPS.armor);
      }
      if (key === "skills") {
        row.extra.either = compactCheck(`${prefix}-grant-either-${index}`, "either", value?.expertiseIfProficient === true, "已熟練改專精");
        panel.append(compactLine("", row.extra.either.label).line);
      }
      // 武器（規劃 20.2）：分類多選、指定武器、有某些屬性的某分類武器（可以加好幾組），三種寫法取聯集；精通 N 種。
      if (key === "weapons") {
        const weapons = value?.weapons || {};
        const categories = new Set([...(weapons.categories || []), ...(value?.improvisedWeapons ? ["improvised"] : [])]);
        const categoryLine = compactLine("分類");
        row.extra.categories = Object.entries(WEAPON_CATEGORIES).map(([id, text]) => {
          const check = compactCheck(id === "improvised" ? `${prefix}-grant-improvised-${index}` : `${prefix}-grant-weapon-${id}-${index}`, id, categories.has(id), text);
          categoryLine.body.appendChild(check.label);
          check.input.addEventListener("change", () => syncRepeatNote());
          return check.input;
        });
        row.extra.items = itemPicker(`${prefix}-grant-weapon-items-${index}`, "＋ 加入武器", weaponPickGroups(), weapons.items || [], "（沒有武器資料）", "加入指定武器");
        const itemLine = compactLine("指定武器", ...row.extra.items.nodes);
        // 有屬性的：每組「［簡易｜軍用｜簡易或軍用］武器中有［屬性…］（任一即可）✕」，「＋ 再加一組」最多 WITH_PROPERTY_MAX 組。
        const propertyLine = compactLine("有屬性的");
        const groupsWrap = element("div", "user-content-prop-groups");
        const addGroupButton = element("button", "user-content-add", "＋ 再加一組");
        addGroupButton.type = "button";
        row.extra.propertyGroups = [];
        const syncGroupButton = () => { addGroupButton.hidden = row.extra.propertyGroups.length >= WITH_PROPERTY_MAX; };
        const addPropertyGroup = (group = null) => {
          const n = nextIndex();
          const box = element("div", "user-content-prop-group");
          const categoryValue = group ? (group.categories.length > 1 ? "both" : group.categories[0]) : "martial";
          const category = selectInput(`${prefix}-grant-weapon-prop-category-${n}`, [["simple", "簡易"], ["martial", "軍用"], ["both", "簡易或軍用"]], categoryValue);
          category.setAttribute("aria-label", "武器分類");
          const checks = weaponProperties().map(([id, text]) => compactCheck(`${prefix}-grant-weapon-prop-${n}-${id}`, id, Boolean(group?.properties?.includes(id)), text));
          const removeGroup = element("button", "user-content-icon-button", "✕");
          removeGroup.type = "button";
          removeGroup.setAttribute("aria-label", "刪除這一組屬性");
          box.append(category, element("span", "user-content-choice-text", "武器中有"), ...checks.map(check => check.label),
            element("span", "user-content-choice-text", "（任一即可）"), removeGroup, attachFieldMessage(checks[0].input));
          const entry = { box, category, checks: checks.map(check => check.input), extras: extrasOf(group, ["categories", "properties"]) };
          removeGroup.addEventListener("click", () => {
            row.extra.propertyGroups = row.extra.propertyGroups.filter(other => other !== entry);
            box.remove();
            syncGroupButton();
            syncRepeatNote();
            row.refreshSummary();
            addGroupButton.focus();
          });
          groupsWrap.appendChild(box);
          row.extra.propertyGroups.push(entry);
          syncGroupButton();
          syncRepeatNote();
          return entry;
        };
        (weapons.withProperty || []).forEach(group => addPropertyGroup(group));
        addGroupButton.addEventListener("click", () => addPropertyGroup().category.focus());
        propertyLine.body.append(groupsWrap, addGroupButton);
        row.extra.mastery = numberInput(`${prefix}-grant-weaponMastery-${index}`, value?.weaponMastery || 0, 0, PROFICIENCY_GRANT_MAX);
        row.extra.mastery.setAttribute("aria-label", "精通幾種武器");
        const masteryLine = compactLine("精通");
        masteryLine.body.append(row.extra.mastery, element("span", "user-content-choice-text", "種（角色卡上選武器）"));
        if (fixedOnly) {
          row.extra.mastery.value = "0";
          masteryLine.line.hidden = true;
        }
        const note = element("p", "user-content-note", "以上三種方式可以同時使用，角色會得到全部的熟練。");
        panel.append(categoryLine.line, itemLine.line, propertyLine.line, masteryLine.line, fieldMessages.get(row.extra.mastery), note);
        // 「特殊武器」後面的 (i)：分類的用途與熟練規則。
        const special = row.extra.categories.find(check => check.value === "special");
        if (special) attachInfoTip(special.closest("label"), categoryLine.line, `${prefix}-grant-weapon-${index}-special-tip`, SPECIAL_GEAR_TIPS.weapon);
        row.extra.categories[0].setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.extra.categories[0], message);
      }
      // 護甲：勾選清單（含特殊護甲）之外，指定護甲只列特殊護甲（規劃 21.1）；內建沒有特殊護甲時下拉停用並說明。
      if (key === "armor") {
        const groups = armorPickGroups();
        row.extra.armorItems = itemPicker(`${prefix}-grant-armor-items-${index}`, "＋ 加入護甲", groups, armorItems0, "（還沒有特殊護甲）", "加入指定護甲");
        const line = compactLine("指定護甲", ...row.extra.armorItems.nodes);
        if (groups.length || allowUserEquipment) {
          if (!groups.length) line.body.append(element("span", "user-content-choice-text user-content-pick-note", "內建沒有特殊護甲。在「自創房規資料庫」建立特殊護甲後，就可以在這裡指定。"));
          panel.append(line.line);
        }
      }
      if (key === "unarmedStrike") {
        const options = [["", "無"], ...UNARMED_STRIKE_DICE.map(dice => [dice, dice])];
        const line = compactLine("傷害骰");
        row.extra.dice = selectInput(`${prefix}-grant-unarmed-dice-${index}`, options, value?.dice || (value ? "" : "1d4"));
        row.extra.dice.setAttribute("aria-label", "徒手打擊傷害骰");
        row.extra.freeHands = selectInput(`${prefix}-grant-unarmed-free-hands-${index}`, options, value?.freeHandsDice || "");
        row.extra.freeHands.setAttribute("aria-label", "雙手都空時的徒手打擊傷害骰");
        line.body.append(element("span", "user-content-choice-text", "一般"), row.extra.dice, element("span", "user-content-choice-text", "雙手都空"), row.extra.freeHands);
        row.extra.note = element("p", "user-content-note", "雙手都空時的骰沒有比一般的大，網站會用比較大的那顆。");
        // 傷害類型（沒改就是鈍擊）與攻擊用的屬性（規劃 20.6、21.7）。
        const typeLine = compactLine("類型");
        row.extra.type = selectInput(`${prefix}-grant-unarmed-type-${index}`, UNARMED_DAMAGE_TYPES.map(id => [id, UNARMED_DAMAGE_LABELS[id]]), value?.type || "bludgeoning");
        row.extra.type.setAttribute("aria-label", "徒手打擊傷害類型");
        typeLine.body.append(row.extra.type, element("span", "user-content-choice-text", "（沒改就是鈍擊）"));
        const abilityLine = compactLine("屬性");
        row.extra.ability = selectInput(`${prefix}-grant-unarmed-ability-${index}`, Object.entries(UNARMED_ABILITIES), value?.ability || "str");
        row.extra.ability.setAttribute("aria-label", "徒手打擊用的屬性");
        abilityLine.body.append(row.extra.ability);
        const howTo = element("p", "user-content-note", "角色卡用這個專長的名稱加骰子與類型顯示，例如「天生利爪（1d6 揮砍）」。骰子選「無」就是只改類型或屬性（傷害照舊 1＋屬性）。有兩種以上的徒手攻擊時，玩家在裝備頁選用哪一種。");
        panel.append(line.line, row.extra.note, typeLine.line, abilityLine.line, howTo);
        row.extra.dice.setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.extra.dice, message);
      }
      // 黑暗視覺：一個呎數（和其他來源取最大，不相加；「已有就再加 N 呎」第一版不支援，21.10）。
      if (key === "darkvision") {
        const line = compactLine("距離");
        row.extra.feet = numberInput(`${prefix}-grant-darkvision-${index}`, Number.isInteger(value) ? value : 60, FEET_MIN, FEET_MAX);
        row.extra.feet.step = "5";
        row.extra.feet.setAttribute("aria-label", "黑暗視覺幾呎");
        line.body.append(row.extra.feet, element("span", "user-content-choice-text", "呎（和種族、魔法物品等取最大，不相加）"));
        panel.append(line.line, fieldMessages.get(row.extra.feet));
      }
      // 死亡豁免：原骰低於 N 時算 N（同魔法物品的癒合護墜）。
      if (key === "deathSaveMinimum") {
        const line = compactLine("最低值");
        row.extra.minimum = numberInput(`${prefix}-grant-death-save-${index}`, Number.isInteger(value) ? value : 10, DEATH_SAVE_MINIMUM.min, DEATH_SAVE_MINIMUM.max);
        row.extra.minimum.setAttribute("aria-label", "死亡豁免原骰的最低值");
        line.body.append(element("span", "user-content-choice-text", "原骰低於"), row.extra.minimum, element("span", "user-content-choice-text", "時算這個數字"));
        panel.append(line.line, fieldMessages.get(row.extra.minimum));
      }
      if (key === "acFinal" || key === "hitDieHealingBonus") {
        const ac = key === "acFinal";
        row.extra.amount = numberInput(`${prefix}-grant-${key}-${index}`, value ?? (ac ? 10 : 1), ac ? 0 : 1, ac ? 99 : 999);
        panel.append(labeled(ac ? "固定 AC（0～99）" : "每顆額外恢復 HP（1～999）", row.extra.amount), fieldMessages.get(row.extra.amount));
        if (ac) {
          const note = element("p", "user-content-note", "生效時，護甲等級（AC）會直接改成這個數字，即使原本更高也一樣。多個效果同時固定 AC 時，取其中最高的數字。");
          note.id = row.extra.amount.id + "-note";
          row.extra.amount.setAttribute("aria-describedby", note.id);
          panel.appendChild(note);
          attachInfoTip(note, note, row.extra.amount.id + "-tip", {
            label: "固定 AC 的影響", title: "固定 AC 的影響", lead: "固定 AC 生效期間，裝備加值和手動輸入的 AC 暫時不採用。",
            points: [["自動計算", "時，效果結束後會恢復原本的計算方式。"], ["手動輸入", "時，效果結束後會恢復原本的手填值。"]]
          }, { inside: true });
        }
      }
      if (key === "hitDieMaximum") panel.append(element("p", "user-content-note", "短休恢復 HP 時，每顆生命骰以該骰的最大面數計算。"));
      if (key === "acMinimum") {
        row.extra.base = numberInput(`${prefix}-grant-ac-minimum-${index}`, value?.base ?? 13, AC_MINIMUM_BASE.min, AC_MINIMUM_BASE.max);
        row.extra.ability = selectInput(`${prefix}-grant-ac-minimum-ability-${index}`, [["", "不加"], ...ABILITIES], value ? value.ability || "" : "wis");
        row.extra.form = selectInput(`${prefix}-grant-ac-minimum-form-${index}`, [["", "不限"], ["wildShape", "荒野形態中"]], value?.wildShapeOnly ? "wildShape" : "");
        panel.append(labeled("基礎 AC 下限", row.extra.base), fieldMessages.get(row.extra.base),
          labeled("加上屬性調整值", row.extra.ability), labeled("生效形態", row.extra.form));
      }
      if (key === "wildShapeAc") {
        row.extra.base = numberInput(prefix + "-grant-wild-ac-" + index, value?.base ?? 13, 10, 20);
        row.extra.ability = selectInput(prefix + "-grant-wild-ac-ability-" + index, ABILITIES, value?.ability || "wis");
        panel.append(labeled("基礎 AC", row.extra.base), labeled("加上屬性調整值", row.extra.ability));
      }
      if (key === "wildShapeTempHp") {
        row.extra.multiplier = selectInput(prefix + "-grant-wild-hp-" + index,
          [2, 3, 4, 5].map(multiplier => [String(multiplier), "德魯伊等級 × " + multiplier]), String(value?.multiplier || 2));
        panel.append(labeled("獲得的臨時 HP", row.extra.multiplier));
      }
      if (key === "wildShapeCasting") panel.append(element("p", "user-content-note", "荒野形態中可以施法。"));
      // 荒野形態 CR 上限：德魯伊等級 ÷ 2／3／4（無條件捨去，至少幾）或固定 CR。
      if (key === "wildShapeMaxCr") {
        const current = isWildShapeCrValue(value) ? value : { divisor: 3, minimum: "1" };
        const kindLine = compactLine("算法");
        row.extra.kind = selectInput(`${prefix}-grant-wild-shape-kind-${index}`, [...WILD_SHAPE_DIVISORS.map(divisor => [String(divisor), `德魯伊等級 ÷ ${divisor}`]), ["fixed", "固定 CR"]],
          current.cr !== undefined ? "fixed" : String(current.divisor));
        row.extra.kind.setAttribute("aria-label", "荒野形態 CR 上限的算法");
        kindLine.body.append(row.extra.kind);
        const minimumLine = compactLine("至少");
        row.extra.minimum = selectInput(`${prefix}-grant-wild-shape-minimum-${index}`, [["", "不限"], ...WILD_SHAPE_CRS.map(cr => [cr, `CR ${cr}`])], current.minimum ?? "");
        row.extra.minimum.setAttribute("aria-label", "荒野形態 CR 上限至少多少");
        minimumLine.body.append(row.extra.minimum);
        const crLine = compactLine("CR");
        row.extra.cr = selectInput(`${prefix}-grant-wild-shape-cr-${index}`, WILD_SHAPE_CRS.map(cr => [cr, `CR ${cr}`]), current.cr ?? "2");
        row.extra.cr.setAttribute("aria-label", "荒野形態固定的 CR 上限");
        crLine.body.append(row.extra.cr);
        const syncKind = () => { minimumLine.line.hidden = row.extra.kind.value === "fixed"; crLine.line.hidden = row.extra.kind.value !== "fixed"; };
        row.extra.kind.addEventListener("change", syncKind);
        syncKind();
        panel.append(kindLine.line, minimumLine.line, crLine.line, element("p", "user-content-note", "計算結果無條件捨去，並和德魯伊本身的上限比較，取較高的一個。這裡只放寬 CR：集群仍不會列出，8 級前也一樣不能變成會飛的野獸。"));
      }
      // 移動：游泳、攀爬、飛行各選「無／等於步行速度／指定呎數」，飛行可勾懸停；步行至少幾呎（選填）。
      if (key === "movement") {
        const movement = isPlainObject(value) ? value : {};
        row.extra.modes = {};
        Object.entries(MOVEMENT_MODES).forEach(([mode, label]) => {
          const current = movement[mode];
          const kind = current === undefined ? "" : current === "speed" ? "speed" : "feet";
          const line = compactLine(label);
          const select = selectInput(`${prefix}-grant-movement-${mode}-${index}`, [["", "無"], ["speed", "等於步行速度"], ["feet", "指定呎數"]], kind);
          select.setAttribute("aria-label", `${label}速度`);
          const feet = numberInput(`${prefix}-grant-movement-${mode}-feet-${index}`, Number.isInteger(current) ? current : 30, FEET_MIN, FEET_MAX);
          feet.step = "5";
          feet.setAttribute("aria-label", `${label}速度幾呎`);
          const unit = element("span", "user-content-choice-text", "呎");
          line.body.append(select, feet, unit);
          const entry = { select, feet, unit };
          if (mode === "fly") {
            entry.hover = compactCheck(`${prefix}-grant-movement-hover-${index}`, "hover", movement.hover === true, "可以懸停");
            line.body.append(entry.hover.label);
          }
          panel.append(line.line, fieldMessages.get(feet));
          select.addEventListener("change", () => row.syncMode());
          row.extra.modes[mode] = entry;
        });
        const minimumLine = compactLine("步行至少");
        row.extra.walkMinimum = numberInput(`${prefix}-grant-movement-minimum-${index}`, Number.isInteger(movement.minimum) ? movement.minimum : "", FEET_MIN, FEET_MAX);
        row.extra.walkMinimum.step = "5";
        row.extra.walkMinimum.setAttribute("aria-label", "步行速度至少幾呎");
        minimumLine.body.append(row.extra.walkMinimum, element("span", "user-content-choice-text", "呎（選填；角色原本的步行速度較快時，以原本的為準）"));
        panel.append(minimumLine.line, fieldMessages.get(row.extra.walkMinimum));
        row.extra.modes.swim.select.setAttribute("aria-describedby", message.id);
        fieldMessages.set(row.extra.modes.swim.select, message);
      }
      // B 層固定加值（第 7 步）：加值與條件；無甲 AC 是算法與條件；敏捷上限沒有要填的。
      if (key === "acBonus") {
        row.extra.value = bonusValueControl(`${prefix}-grant-ac-value-${index}`, value?.value, "AC 加值", { numbersOnly: itemEffects });
        row.extra.condition = conditionSelect(`${prefix}-grant-ac-condition-${index}`, [["", "一律"],
          ...(itemEffects ? ["unarmored"] : BONUS_CONDITIONS.acBonus).map(id => [id, BONUS_CONDITION_LABELS[id]])], value?.condition);
        const conditionLine = compactLine("條件", row.extra.condition);
        const equipmentNote = element("p", "user-content-note");
        panel.append(compactLine("加值", ...row.extra.value.nodes).line, conditionLine.line, equipmentNote);
        row.syncItemKind = () => {
          const kind = itemEffects ? itemKind() : "";
          const canBeUnarmored = !itemEffects || !kind || itemAllowsEffect("acCondition", kind);
          row.extra.condition.options[1].disabled = !canBeUnarmored;
          conditionLine.line.hidden = !canBeUnarmored && !row.extra.condition.value;
          equipmentNote.textContent = ITEM_AC_EQUIPMENT_NOTES[kind] || "";
          equipmentNote.hidden = !equipmentNote.textContent;
        };
        row.extra.condition.addEventListener("change", row.syncItemKind);
        row.syncItemKind();
      }
      if (key === "unarmoredAc") {
        const current = isPlainObject(value) ? value : itemEffects ? { base: 13, condition: "noArmor" } : { ability: "con", condition: "noArmor" };
        row.extra.kind = selectInput(`${prefix}-grant-unarmored-kind-${index}`, [["ability", "10＋敏捷＋另一項屬性"], ["base", "固定數字＋敏捷"]],
          current.base !== undefined ? "base" : "ability");
        row.extra.kind.setAttribute("aria-label", "無甲 AC 的算法");
        row.extra.ability = selectInput(`${prefix}-grant-unarmored-ability-${index}`, ABILITIES.filter(([id]) => id !== "dex"), current.ability || "con");
        row.extra.ability.setAttribute("aria-label", "另一項屬性");
        row.extra.base = numberInput(`${prefix}-grant-unarmored-base-${index}`, Number.isInteger(current.base) ? current.base : 13, UNARMORED_AC_BASE.min, UNARMORED_AC_BASE.max);
        row.extra.base.setAttribute("aria-label", "固定數字");
        row.extra.baseUnit = element("span", "user-content-choice-text", "＋敏捷");
        row.extra.condition = conditionSelect(`${prefix}-grant-unarmored-condition-${index}`, [["noArmor", "沒穿護甲時（可以拿盾牌）"],
          ["unarmored", BONUS_CONDITION_LABELS.unarmored]], current.condition);
        const conditionLine = compactLine("條件", row.extra.condition);
        panel.append(compactLine("算法", row.extra.kind, row.extra.ability, row.extra.base, row.extra.baseUnit).line, fieldMessages.get(row.extra.base),
          conditionLine.line, element("p", "user-content-note", itemEffects ? "沒穿護甲時的基礎 AC（加敏捷調整值），和職業的無甲防禦比較，用最高的那一個。"
            : "和職業的無甲防禦、魔法物品的基礎 AC 比較，用最高的那一個。"));
        // 自訂物品照內建魔法物品（大法師法袍）：只有「固定數字＋敏捷」，沒穿護甲時算。
        if (itemEffects) {
          row.extra.kind.value = "base";
          row.extra.kind.hidden = true;
          row.extra.condition.value = "noArmor";
          conditionLine.line.hidden = true;
        }
        const syncKind = () => {
          const base = row.extra.kind.value === "base";
          row.extra.ability.hidden = base;
          row.extra.base.hidden = !base;
          row.extra.baseUnit.hidden = !base;
        };
        row.extra.kind.addEventListener("change", syncKind);
        syncKind();
      }
      if (key === "mediumArmorDexMax") panel.append(element("p", "user-content-note", "中甲的敏捷調整值最多加到 +3（原本 +2）。"));
      // 7b：豁免加值（全部豁免／指定豁免）、檢定加值（所有屬性檢定／指定技能）、先攻加值；範圍那一欄叫「適用」。
      if (key === "saveBonus" || key === "checkBonus") {
        const save = key === "saveBonus";
        const range = isPlainObject(value) && Array.isArray(value[save ? "saves" : "skills"]) ? value[save ? "saves" : "skills"] : null;
        // 自訂物品的豁免加值只有全部豁免（照內建魔法物品，例如防護戒指）。
        const name = `${prefix}-grant-${save ? "save" : "check"}-range-${index}`;
        row.extra.all = compactRadio(`${name}-all`, name, "all", !range, save ? "全部豁免" : "所有屬性檢定");
        row.extra.some = compactRadio(`${name}-some`, name, "some", Boolean(range), save ? "指定豁免" : "指定技能");
        const pickLine = compactLine("");
        if (save) {
          row.extra.saves = ABILITIES.map(([ability, text]) => compactCheck(`${prefix}-grant-save-${index}-${ability}`, ability, Boolean(range?.includes(ability)), text));
          const wrap = element("div", "user-content-ticks");
          row.extra.saves.forEach(check => wrap.appendChild(check.label));
          pickLine.body.appendChild(wrap);
          row.extra.rangeMessage = attachFieldMessage(row.extra.saves[0].input);
          row.extra.rangeTarget = row.extra.saves[0].input;
        } else {
          row.extra.skills = itemPicker(`${prefix}-grant-check-skills-${index}`, "＋ 加入技能", [["技能", skillNames().map(skill => [skill, skill])]], range || [], "（沒有技能資料）", "加入技能");
          pickLine.body.append(...row.extra.skills.nodes);
          row.extra.rangeMessage = attachFieldMessage(row.extra.skills.select);
          row.extra.rangeTarget = row.extra.skills.select;
        }
        row.extra.value = bonusValueControl(`${prefix}-grant-${save ? "save" : "check"}-value-${index}`, value?.value, save ? "豁免加值" : "檢定加值", { numbersOnly: itemEffects });
        const rangeLine = compactLine("適用", row.extra.all.label, row.extra.some.label);
        panel.append(rangeLine.line, pickLine.line, row.extra.rangeMessage, compactLine("加值", ...row.extra.value.nodes).line);
        if (itemEffects && save) {
          row.extra.all.input.checked = true;
          row.extra.some.input.checked = false;
          rangeLine.line.hidden = true;
        }
        const syncRange = () => { pickLine.line.hidden = !row.extra.some.input.checked; };
        [row.extra.all.input, row.extra.some.input].forEach(input => input.addEventListener("change", syncRange));
        syncRange();
        if (!save) panel.append(element("p", "user-content-note", "所有屬性檢定也加在先攻。"));
      }
      if (key === "initiativeBonus") {
        row.extra.value = bonusValueControl(`${prefix}-grant-initiative-value-${index}`, value?.value, "先攻加值", { numbersOnly: itemEffects });
        panel.append(compactLine("加值", ...row.extra.value.nodes).line);
      }
      // 屬性值（7c，只有自訂物品的奇物）：設為 N（11～30），或 +N（1～10）最高 M（11～30），照內建魔法物品（巨人之力腰帶、禦傷頭冠）。
      if (key === "abilityScore") {
        const current = isPlainObject(value) ? value : { ability: "str", set: 19 };
        row.extra.ability = selectInput(`${prefix}-grant-ability-score-${index}`, ABILITIES, current.ability || "str");
        row.extra.ability.setAttribute("aria-label", "哪一項屬性");
        row.extra.mode = selectInput(`${prefix}-grant-ability-mode-${index}`, [["set", "設為"], ["bonus", "增加"]], current.bonus !== undefined ? "bonus" : "set");
        row.extra.mode.setAttribute("aria-label", "設為或增加");
        row.extra.set = numberInput(`${prefix}-grant-ability-set-${index}`, Number.isInteger(current.set) ? current.set : 19, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
        row.extra.set.setAttribute("aria-label", "設為多少");
        row.extra.bonus = numberInput(`${prefix}-grant-ability-bonus-${index}`, Number.isInteger(current.bonus) ? current.bonus : 2, 1, BONUS_VALUE_MAX);
        row.extra.bonus.setAttribute("aria-label", "增加多少");
        row.extra.max = numberInput(`${prefix}-grant-ability-max-${index}`, Number.isInteger(current.max) ? current.max : 22, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
        row.extra.max.setAttribute("aria-label", "最高多少");
        const plus = element("span", "user-content-choice-text", "+");
        const maxText = element("span", "user-content-choice-text", "最高");
        panel.append(compactLine("屬性", row.extra.ability, row.extra.mode).line,
          compactLine("數值", row.extra.set, plus, row.extra.bonus, maxText, row.extra.max).line,
          fieldMessages.get(row.extra.set), fieldMessages.get(row.extra.bonus), fieldMessages.get(row.extra.max),
          element("p", "user-content-note", "設為：屬性值比這個低時改成這個數字。增加：加上這個數字，但不超過最高。"));
        const syncMode = () => {
          const set = row.extra.mode.value === "set";
          row.extra.set.hidden = !set;
          [plus, row.extra.bonus, maxText, row.extra.max].forEach(node => { node.hidden = set; });
        };
        row.extra.mode.addEventListener("change", syncMode);
        syncMode();
      }
      // 攻擊加值：適用（所有武器／近戰武器／遠程武器）、命中與傷害（都可以選「不加」，至少一個）。
      if (key === "attackBonus") {
        const fresh = !isPlainObject(value);
        const weaponTypes = Object.entries(ATTACK_BONUS_WEAPON_LABELS);
        if (stateGrants) weaponTypes.push(["meleeWeapon", "近戰武器（不含徒手）"]);
        row.extra.weapons = selectInput(`${prefix}-grant-attack-weapons-${index}`, weaponTypes, value?.weapons || "");
        row.extra.weapons.setAttribute("aria-label", "適用的武器");
        row.extra.attack = bonusValueControl(`${prefix}-grant-attack-hit-${index}`, fresh ? 1 : value.attack, "命中加值", { allowNone: true, numbersOnly: itemEffects });
        row.extra.damage = bonusValueControl(`${prefix}-grant-attack-damage-${index}`, fresh ? 1 : value.damage, "傷害加值", { allowNone: true, numbersOnly: itemEffects, diceOptions: itemEffects ? [] : ATTACK_DAMAGE_DICE });
        row.extra.partsMessage = attachFieldMessage(row.extra.attack.select);
        const weaponsLine = compactLine("適用", row.extra.weapons);
        panel.append(weaponsLine.line, compactLine("命中", ...row.extra.attack.nodes).line,
          compactLine(itemEffects ? "固定傷害加值" : "傷害", ...row.extra.damage.nodes).line, row.extra.partsMessage);
        if (stateGrants) {
          row.extra.attackAbility = selectInput(prefix + "-grant-attack-ability-" + index, [["", "不限"], ["str", "力量"], ["dex", "敏捷"]], value?.ability || "");
          row.extra.attackAbility.setAttribute("aria-label", "使用的攻擊屬性");
          panel.append(compactLine("攻擊屬性", row.extra.attackAbility).line);
        }
        // 自訂物品的攻擊加值只加在拿著這件武器的攻擊（照內建魔法武器）。
        if (itemEffects) {
          row.extra.weapons.value = "";
          weaponsLine.line.hidden = true;
          row.extra.extraDice = selectInput(`${prefix}-grant-extra-dice-${index}`, [["", "不加"], ...ATTACK_DAMAGE_DICE.map(dice => [dice, dice])], value?.extraDamage?.dice || "");
          row.extra.extraType = selectInput(`${prefix}-grant-extra-type-${index}`, [["weapon", "同武器"], ...damageTypes().map(id => [id, damageLabel(id)])], value?.extraDamage?.type || "weapon");
          row.extra.extraDice.setAttribute("aria-label", "額外傷害骰");
          row.extra.extraType.setAttribute("aria-label", "額外傷害類型");
          panel.append(compactLine("額外傷害骰", row.extra.extraDice).line, compactLine("額外傷害類型", row.extra.extraType).line);
          panel.append(element("p", "user-content-note", "只加在拿著這件武器的攻擊。"));
        }
      }
      // 法術各欄可選固定數字或「不加」，治療量另可選骰式。
      if (key === "spellBonus") {
        const fresh = !isPlainObject(value);
        for (const name of SPELL_BONUS_PARTS) {
          const label = SPELL_BONUS_LABELS[name];
          const initial = fresh && (name === "attack" || name === "dc") ? 1 : value?.[name];
          const control = bonusValueControl(`${prefix}-grant-spell-${name}-${index}`, initial, label + "加值", { numbersOnly: true, allowNone: true, diceOptions: name === "healing" ? HEALING_BONUS_DICE : [] });
          row.extra[name] = control;
          panel.append(compactLine(label, ...control.nodes).line);
        }
        row.extra.partsMessage = attachFieldMessage(row.extra.attack.select);
        panel.append(row.extra.partsMessage);
      }
      if (key === "speedBonus") {
        row.extra.feet = numberInput(`${prefix}-grant-speed-value-${index}`, Number.isInteger(value?.value) ? value.value : 10, SPEED_BONUS.min, SPEED_BONUS.max);
        row.extra.feet.step = "5";
        row.extra.feet.setAttribute("aria-label", "速度加幾呎");
        row.extra.condition = conditionSelect(`${prefix}-grant-speed-condition-${index}`, [["", "一律"],
          ...BONUS_CONDITIONS.speedBonus.map(id => [id, BONUS_CONDITION_LABELS[id]])], value?.condition);
        const conditionLine = compactLine("條件", row.extra.condition);
        panel.append(compactLine("加值", element("span", "user-content-choice-text", "+"), row.extra.feet, element("span", "user-content-choice-text", "呎")).line,
          fieldMessages.get(row.extra.feet), conditionLine.line);
        // 自訂物品的速度加值沒有條件（生效就算）。
        if (itemEffects) {
          row.extra.condition.value = "";
          conditionLine.line.hidden = true;
        }
      }
      if (key === "hitPoints") {
        const fixed = isPlainObject(value) && value.fixed !== undefined;
        row.extra.kind = selectInput(`${prefix}-grant-hp-kind-${index}`, [["perLevel", "每級"], ["fixed", "固定"]], fixed ? "fixed" : "perLevel");
        row.extra.kind.setAttribute("aria-label", "最大 HP 每級或固定");
        row.extra.amount = numberInput(`${prefix}-grant-hp-value-${index}`, fixed ? value.fixed : value?.perLevel || 1, 1, fixed ? HIT_POINT_BONUS.fixed : HIT_POINT_BONUS.perLevel);
        row.extra.amount.setAttribute("aria-label", "最大 HP 加多少");
        row.extra.kind.addEventListener("change", () => { row.extra.amount.max = String(HIT_POINT_BONUS[row.extra.kind.value]); });
        panel.append(compactLine("加值", row.extra.kind, element("span", "user-content-choice-text", "+"), row.extra.amount).line, fieldMessages.get(row.extra.amount),
          element("p", "user-content-note", perLevelHpNote || (itemEffects ? "每級依角色總等級計算，固定加值只加一次。" : "每級：專長、種族照角色等級，子職照職業等級。")));

      }
      if (row.count) panel.append(fieldMessages.get(row.count));
      panel.append(message);
      element_.append(head, panel);
      row.syncMode = () => {
        const mode = row.mode?.value || modes[0] || "";
        if (row.checksHead) row.checksHead.textContent = mode === "fixed" || !modes.length ? "項目" : "從";
        if (row.count && key !== "tools" && !mixed) countWrap.hidden = mode === "fixed";
        // 玩家選 0 項時，「從」那一行收起。
        if (row.fromLine) row.fromLine.line.hidden = Number(row.count.value || 0) === 0;
        syncRepeatNote();
        if (row.extra.either) row.extra.either.label.closest(".user-content-line").hidden = mode !== "sheet";
        // 移動：選「指定呎數」才出呎數框；飛行選了才能勾懸停。
        Object.entries(row.extra.modes || {}).forEach(([mode, entry]) => {
          entry.feet.hidden = entry.select.value !== "feet";
          entry.unit.hidden = entry.feet.hidden;
          if (entry.hover) {
            entry.hover.input.disabled = !entry.select.value;
            if (!entry.select.value) entry.hover.input.checked = false;
          }
        });
        if (row.extra.note) {
          const [dice, freeHands] = [row.extra.dice, row.extra.freeHands].map(select => UNARMED_STRIKE_DICE.indexOf(select.value));
          row.extra.note.hidden = !(dice >= 0 && freeHands >= 0 && freeHands <= dice);
        }
      };
      row.mode?.addEventListener("change", () => {
        // 換到玩家選／技能頁勾時，什麼都沒勾就先全部勾上（預設全部）；換回固定時全部勾著就清空。
        const checked = row.checks.filter(check => check.checked).length;
        if (row.mode.value !== "fixed" && !checked) row.checks.forEach(check => { check.checked = true; });
        else if (row.mode.value === "fixed" && checked === row.checks.length) row.checks.forEach(check => { check.checked = false; });
        row.syncMode();
      });
      [row.extra.dice, row.extra.freeHands].filter(Boolean).forEach(select => select.addEventListener("change", row.syncMode));
      // 摘要；還沒設定時寫「還沒設定」（不用全形括號，開頭才會和其他行的摘要對齊）。
      function refreshSummary() {
        const text = describeGrantRow(row);
        summary.hidden = !panel.hidden && !text;
        summary.textContent = text || "還沒設定";
        summary.classList.toggle("user-content-grant__summary--empty", !text);
      }
      panel.addEventListener("input", refreshSummary);
      panel.addEventListener("change", refreshSummary);
      const setExpanded = open => {
        panel.hidden = !open;
        edit.setAttribute("aria-expanded", String(open));
        element_.classList.toggle("is-open", open);
        refreshSummary();
      };
      edit.addEventListener("click", () => {
        setExpanded(panel.hidden);
        if (!panel.hidden) (row.mode || row.count || row.checks[0] || panel.querySelector("input, select"))?.focus();
      });
      grantExpanders.set(element_, () => setExpanded(true));
      row.refreshSummary = () => refreshSummary();
      remove.addEventListener("click", () => {
        grantRows = grantRows.filter(other => other !== row);
        element_.remove();
        syncGrantMenu();
        syncRepeatNote();
        grantMenu.focus();
      });
      // 依「新增給予」選單的順序排。
      const order = Object.keys(GRANT_ITEMS);
      const next = grantRows.find(other => order.indexOf(other.key) > order.indexOf(key));
      grantList.insertBefore(element_, next?.element || null);
      grantRows.push(row);
      row.syncMode();
      setExpanded(expanded);
      syncGrantMenu();
      if (expanded) (row.mode || row.count || row.checks[0] || panel.querySelector("input, select"))?.focus();
    }

    /**
     * 讀一行給予，回傳 grants 的那幾個鍵（{ saves: [...] }、{ weapons, improvisedWeapons, weaponMastery } 等）；
     * flag 有給時檢查並標出錯誤（儲存時），沒給時寬鬆讀（收起時的摘要）。
     */
    function readGrantRow(row, flag = null) {
      const key = row.key;
      const mode = row.mode?.value || GRANT_ITEMS[key].modes[0] || "fixed";
      const checked = row.checks.filter(check => check.checked).map(check => check.value);
      const count = row.count ? Number(row.count.value) : 0;
      if (key === "tools") {
        if (!Number.isInteger(count) || count < 1 || count > PROFICIENCY_GRANT_MAX) {
          flag?.(`請填 1～${PROFICIENCY_GRANT_MAX}。`, row.count);
          return {};
        }
        return { tools: count };
      }
      if (key === "weapons") {
        const mastery = Number(row.extra.mastery.value || 0);
        const result = {};
        const weapons = extrasOf(grants0.weapons, WEAPON_GRANT_KEYS);
        const categories = row.extra.categories.filter(check => check.checked).map(check => check.value);
        const items = row.extra.items.values;
        const groups = row.extra.propertyGroups.flatMap(entry => {
          const properties = entry.checks.filter(check => check.checked).map(check => check.value);
          if (!properties.length) {
            flag?.("每一組至少勾一種屬性（不要的那組按 ✕ 刪掉）。", entry.checks[0]);
            return [];
          }
          return [{ ...entry.extras, categories: entry.category.value === "both" ? ["simple", "martial"] : [entry.category.value], properties }];
        });
        if (categories.length) weapons.categories = categories;
        if (items.length) weapons.items = items;
        if (groups.length) weapons.withProperty = groups;
        if (WEAPON_GRANT_KEYS.some(name => weapons[name])) result.weapons = weapons;
        if (!Number.isInteger(mastery) || mastery < 0 || mastery > PROFICIENCY_GRANT_MAX) flag?.(`武器精通請填 0～${PROFICIENCY_GRANT_MAX}。`, row.extra.mastery);
        else if (mastery) result.weaponMastery = mastery;
        if (!Object.keys(result).length && !row.extra.propertyGroups.length) flag?.("請至少勾一項、指定武器或填精通幾種。", row.extra.categories[0]);
        return result;
      }
      if (key === "armor") {
        const items = row.extra.armorItems.values;
        if (!checked.length && !items.length) {
          flag?.(!allowUserEquipment && row.extra.armorItems.select.disabled ? "請至少勾一項。" : "請至少勾一項或指定一件護甲。", row.checks[0]);
          return {};
        }
        return { ...(checked.length ? { armor: checked } : {}), ...(items.length ? { armorItems: items } : {}) };
      }
      const feetValue = (input, required) => {
        const text = String(input.value).trim();
        if (!text && !required) return undefined;
        const feet = Number(text);
        if (!isFeet(feet)) {
          flag?.(`請填 ${FEET_MIN}～${FEET_MAX}，5 的倍數。`, input);
          return null;
        }
        return feet;
      };
      if (key === "darkvision") {
        const feet = feetValue(row.extra.feet, true);
        return Number.isInteger(feet) ? { darkvision: feet } : {};
      }
      if (key === "acFinal" || key === "hitDieHealingBonus") {
        const amount = Number(row.extra.amount.value);
        if (!row.extra.amount.value.trim() || normalizeBonusGrant(key, amount) === null) {
          flag?.(key === "acFinal" ? "請填 0～99。" : "請填 1～999。", row.extra.amount);
          return {};
        }
        return { [key]: amount };
      }
      if (key === "hitDieMaximum") return { hitDieMaximum: true };
      if (key === "acMinimum" || key === "wildShapeAc") {
        const base = Number(row.extra.base.value);
        const { min, max } = key === "acMinimum" ? AC_MINIMUM_BASE : { min: 10, max: 20 };
        if (!Number.isInteger(base) || base < min || base > max) {
          flag?.(`基礎 AC 請填 ${min}～${max}。`, row.extra.base);
          return {};
        }
        const ability = row.extra.ability.value;
        return { [key]: { ...extrasOf(grants0[key], ["base", "ability", "wildShapeOnly"]), base, ...(ability ? { ability } : {}),
          ...(row.extra.form?.value === "wildShape" ? { wildShapeOnly: true } : {}) } };
      }
      if (key === "wildShapeTempHp") return { wildShapeTempHp: { multiplier: Number(row.extra.multiplier.value) } };
      if (key === "wildShapeCasting") return { wildShapeCasting: true };
      if (key === "wildShapeMaxCr") {
        if (!allowGrant(key)) {
          flag?.("只有德魯伊的子職能用這一項，請刪掉這一行。", row.extra.kind);
          return {};
        }
        if (row.extra.kind.value === "fixed") return { wildShapeMaxCr: { cr: row.extra.cr.value } };
        return { wildShapeMaxCr: { divisor: Number(row.extra.kind.value), ...(row.extra.minimum.value ? { minimum: row.extra.minimum.value } : {}) } };
      }
      // B 層固定加值（第 7 步）。
      if (key === "acBonus") {
        const condition = row.extra.condition.value;
        if (condition && row.extra.condition.selectedOptions[0]?.disabled) {
          flag?.("這件物品裝備時會穿著護甲或拿著盾牌，請將條件改為「一律」。", row.extra.condition);
          return {};
        }
        return { acBonus: { ...extrasOf(grants0.acBonus, ["value", "condition"]), value: row.extra.value.read(), ...(condition ? { condition } : {}) } };
      }
      if (key === "unarmoredAc") {
        const extras = extrasOf(grants0.unarmoredAc, ["ability", "base", "condition"]);
        const condition = row.extra.condition.value;
        if (row.extra.kind.value === "ability") return { unarmoredAc: { ...extras, ability: row.extra.ability.value, condition } };
        const base = Number(row.extra.base.value);
        if (!Number.isInteger(base) || base < UNARMORED_AC_BASE.min || base > UNARMORED_AC_BASE.max) {
          flag?.(`請填 ${UNARMORED_AC_BASE.min}～${UNARMORED_AC_BASE.max}。`, row.extra.base);
          return {};
        }
        return { unarmoredAc: { ...extras, base, condition } };
      }
      if (key === "mediumArmorDexMax") return { mediumArmorDexMax: MEDIUM_ARMOR_DEX_MAX };
      if (key === "abilityScore") {
        const ability = row.extra.ability.value;
        const number = (input, min, max) => {
          const value = Number(input.value);
          if (Number.isInteger(value) && value >= min && value <= max) return value;
          flag?.(`請填 ${min}～${max}。`, input);
          return null;
        };
        if (row.extra.mode.value === "set") {
          const set = number(row.extra.set, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
          return set === null ? {} : { abilityScore: { ability, set } };
        }
        const bonus = number(row.extra.bonus, 1, BONUS_VALUE_MAX);
        const max = number(row.extra.max, ABILITY_SCORE_EFFECT.min, ABILITY_SCORE_EFFECT.max);
        return bonus === null || max === null ? {} : { abilityScore: { ability, bonus, max } };
      }
      if (key === "saveBonus" || key === "checkBonus") {
        const save = key === "saveBonus";
        const rangeKey = save ? "saves" : "skills";
        const result = { ...extrasOf(grants0[key], ["value", rangeKey]), value: row.extra.value.read() };
        if (!row.extra.some.input.checked) return { [key]: result };
        const range = save ? row.extra.saves.filter(check => check.input.checked).map(check => check.input.value) : row.extra.skills.values;
        if (!range.length) {
          flag?.(save ? "請至少勾一項豁免。" : "請至少加入一項技能。", row.extra.rangeTarget);
          return {};
        }
        return { [key]: { ...result, [rangeKey]: save ? range : skillNames().filter(skill => range.includes(skill)) } };
      }
      if (key === "initiativeBonus") return { initiativeBonus: { ...extrasOf(grants0.initiativeBonus, ["value"]), value: row.extra.value.read() } };
      if (key === "attackBonus" || key === "spellBonus") {
        const attackBonus = key === "attackBonus";
        const names = attackBonus ? ["attack", "damage"] : SPELL_BONUS_PARTS;
        const parts = Object.fromEntries(names.map(name => [name, row.extra[name].read()]).filter(([, part]) => part !== undefined));
        if (row.extra.extraDice?.value) parts.extraDamage = { dice: row.extra.extraDice.value, type: row.extra.extraType.value };
        if (!Object.keys(parts).length) {
          flag?.(attackBonus ? "命中或傷害至少要加一項。" : "請至少選一項法術加值。", row.extra.attack.select);
          return {};
        }
        const weapons = attackBonus ? row.extra.weapons.value : "";
        const ability = row.extra.attackAbility?.value;
        const fields = attackBonus ? [...names, ...(itemEffects ? ["extraDamage"] : []), "weapons", ...(stateGrants ? ["ability"] : [])] : names;
        return { [key]: { ...extrasOf(grants0[key], fields), ...parts, ...(weapons ? { weapons } : {}), ...(ability ? { ability } : {}) } };
      }
      if (key === "speedBonus") {
        const feet = Number(row.extra.feet.value);
        if (!Number.isInteger(feet) || feet < SPEED_BONUS.min || feet > SPEED_BONUS.max || feet % 5 !== 0) {
          flag?.(`請填 ${SPEED_BONUS.min}～${SPEED_BONUS.max}，5 的倍數。`, row.extra.feet);
          return {};
        }
        const condition = row.extra.condition.value;
        return { speedBonus: { ...extrasOf(grants0.speedBonus, ["value", "condition"]), value: feet, ...(condition ? { condition } : {}) } };
      }
      if (key === "hitPoints") {
        const kind = row.extra.kind.value;
        const amount = Number(row.extra.amount.value);
        if (!Number.isInteger(amount) || amount < 1 || amount > HIT_POINT_BONUS[kind]) {
          flag?.(`請填 1～${HIT_POINT_BONUS[kind]}。`, row.extra.amount);
          return {};
        }
        return { hitPoints: { ...extrasOf(grants0.hitPoints, ["perLevel", "fixed"]), [kind]: amount } };
      }
      if (key === "deathSaveMinimum") {
        const minimum = Number(row.extra.minimum.value);
        if (!Number.isInteger(minimum) || minimum < DEATH_SAVE_MINIMUM.min || minimum > DEATH_SAVE_MINIMUM.max) {
          flag?.(`請填 ${DEATH_SAVE_MINIMUM.min}～${DEATH_SAVE_MINIMUM.max}。`, row.extra.minimum);
          return {};
        }
        return { deathSaveMinimum: minimum };
      }
      if (key === "movement") {
        const movement = extrasOf(grants0.movement, MOVEMENT_KEYS);
        Object.entries(row.extra.modes).forEach(([mode, entry]) => {
          if (entry.select.value === "speed") movement[mode] = "speed";
          else if (entry.select.value === "feet") {
            const feet = feetValue(entry.feet, true);
            if (Number.isInteger(feet)) movement[mode] = feet;
          }
          if (entry.hover?.input.checked && movement[mode] !== undefined) movement.hover = true;
        });
        const minimum = feetValue(row.extra.walkMinimum, false);
        if (Number.isInteger(minimum)) movement.minimum = minimum;
        const set = Object.keys(movement).filter(name => MOVEMENT_KEYS.includes(name) && name !== "hover");
        if (!set.length) {
          if (Object.values(row.extra.modes).every(entry => !entry.select.value) && !String(row.extra.walkMinimum.value).trim()) {
            flag?.("請至少設定一種移動方式。", row.extra.modes.swim.select);
          }
          return {};
        }
        return { movement };
      }
      if (key === "unarmedStrike") {
        const [dice, freeHandsDice] = [row.extra.dice.value, row.extra.freeHands.value];
        const original = grants0.unarmedStrike;
        const type = row.extra.type.value === "bludgeoning" && original?.type !== "bludgeoning" ? "" : row.extra.type.value;
        const ability = row.extra.ability.value === "str" && original?.ability !== "str" ? "" : row.extra.ability.value;
        if (!dice && !freeHandsDice && !type && !ability) {
          flag?.("請選骰子，或改類型、屬性。", row.extra.dice);
          return {};
        }
        return { unarmedStrike: { ...extrasOf(grants0.unarmedStrike, ["dice", "freeHandsDice", "type", "ability"]), ...(dice ? { dice } : {}),
          ...(freeHandsDice ? { freeHandsDice } : {}), ...(type ? { type } : {}), ...(ability ? { ability } : {}) } };
      }
      if (mode === "mixed") {
        // 語言的「自己寫」：和清單語言同名、兩格同名時擋下；寫了就算這一項有填。
        const nameInputs = key === "languages" ? row.extra.names || [] : [];
        const languageNames = [];
        nameInputs.forEach(input => {
          const name = input.value.trim();
          if (!name) return;
          const listed = listLanguageForName(name);
          if (listed) flag?.(`請直接勾清單裡的${listed.label}。`, input);
          else if (languageNames.includes(name)) flag?.("兩格寫了同一種語言。", input);
          else if (CONTROL_CHARS.test(name)) flag?.("語言名稱不能有換行或控制字元。", input);
          else languageNames.push(name);
        });
        const withNames = result => (languageNames.length ? { ...result, languageNames } : result);
        const fromChecked = row.fromChecks.filter(check => check.checked && !check.disabled).map(check => check.value);
        if (languageNames.length && !count && !checked.length) return { languageNames };
        if (!Number.isInteger(count) || count < 0 || count > 18) {
          flag?.("請填 0～18。", row.count);
          return withNames(checked.length ? { [key]: checked } : {});
        }
        if (!count) {
          if (!checked.length) flag?.(fixedOnly ? "請至少勾一項。" : `固定${key === "languages" ? "、自己寫" : ""}或玩家選，至少要填一個。`, row.checks[0]);
          return withNames(checked.length ? { [key]: checked } : {});
        }
        if (!fromChecked.length) {
          flag?.("請至少勾一項給玩家選。", row.fromChecks[0]);
          return withNames(checked.length ? { [key]: checked } : {});
        }
        if (count > fromChecked.length) {
          flag?.(fromChecked.length > 1 ? `請填 0～${fromChecked.length}。` : "請填 0 或 1。", row.count);
          if (!flag) return withNames(checked.length ? { [key]: checked } : {});
        }
        const range = row.fromChecks.filter(check => !check.disabled).length;
        return withNames({ [key]: { ...extrasOf(row.extras, ["fixed"]), ...(checked.length ? { fixed: checked } : {}), choose: count,
          ...(fromChecked.length < range ? { from: fromChecked } : {}) } });
      }
      if (!checked.length) {
        flag?.("請至少勾一項。", row.checks[0]);
        return {};
      }
      if (mode === "fixed") return { [key]: checked };
      const size = checked.length;
      if (!Number.isInteger(count) || count < 1 || count > size) {
        flag?.(size > 1 ? `請填 1～${size}。` : "請填 1。", row.count);
        if (!flag) return {};
      }
      return { [key]: { ...row.extras, choose: count, ...(size < row.checks.length ? { from: checked } : {}),
        ...(mode === "sheet" && row.extra.either?.input.checked ? { expertiseIfProficient: true } : {}) } };
    }
    // 收起時的一行摘要（和角色卡「給予：」同一套文字）。
    const describeGrantRow = row => {
      const value = readGrantRow(row);
      // 左邊已經寫了項目名稱，摘要拿掉開頭的「豁免熟練：」這類字頭。
      return Object.keys(value).length ? grantItemText(row.key, value, [], { abilityMax: abilityMax(), stateGrants, item: itemEffects }).replace(/^[^：（]+：/u, "") : "";
    };

    // 既有的給予各一行（收起）。
    Object.keys(GRANT_ITEMS).forEach(key => {
      if (GRANT_ITEMS[key].stateOnly && !stateGrants) return;
      if (key === "weapons") {
        if (["weapons", "improvisedWeapons", "weaponMastery"].some(name => grants0[name] !== undefined)) {
          addGrantRow(key, { weapons: grants0.weapons, improvisedWeapons: grants0.improvisedWeapons, weaponMastery: grants0.weaponMastery });
        }
      } else if (key === "armor") {
        if (grants0.armor !== undefined || grants0.armorItems !== undefined) addGrantRow(key, { armor: grants0.armor || [], armorItems: grants0.armorItems || [] });
      } else if (key === "languages" && grants0.languages === undefined && grants0.languageNames !== undefined) addGrantRow(key, []);
      else if (grants0[key] !== undefined) addGrantRow(key, grants0[key]);
    });
    // 沒有既有的給予時也要先整理一次選單：一打開就只列這個視窗能加的項目（自訂物品沒有數值加值與熟練類）。
    syncGrantMenu();
    syncGrantNotes();
    return {
      box: grantBox,
      showGrantLine: showGrantLine.input,
      syncRepeatNote,
      // 換了允許的項目（自訂子職換職業）時重新整理「＋新增給予」選單。
      syncAllowed: () => syncGrantMenu(),
      refreshSummaries: () => grantRows.forEach(row => row.refreshSummary()),
      keys: () => grantRows.map(row => row.key),
      // 只讀畫面上有的那幾行；這一版不認得的鍵原樣留著（existing 是原本的 grants）。
      read(flag, existing) {
        const grants = extrasOf(existing, GRANT_KEYS);
        grantRows.forEach((row) => {
          // 這裡不能用的項目（換了物品種類、職業）：擋下並請玩家刪掉（荒野形態 CR 上限有自己的說法）。
          if (row.key !== "wildShapeMaxCr" && !allowGrant(row.key)) {
            flag?.(stateGrants ? "這項效果無法依狀態套用，請移除。"
              : itemEffects ? "這種物品不能有這個效果，請刪掉這一行。" : "這裡不能用這一項，請刪掉這一行。", row.edit);
            return;
          }
          Object.assign(grants, readGrantRow(row, flag));
        });
        return grants;
      }
    };
  }

  // 編輯（featId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openFeatEditor(featId = null, trigger = null, onSaved = null) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = featId ? session.state.feats.find(feat => feat.id === featId) || null : null;
    if (featId && !existing) return false;
    if (!existing && session.state.feats.length >= ADD_LIMITS.feats) return false;
    // 使用中：角色選了它，或內容庫的自訂背景用它當起源專長（換類別會讓背景的起源專長對不上，21.35 #8）。
    const usingBackgrounds = existing ? backgroundsUsingFeat(existing.id).map(background => `「${background.name}」`).join("、") : "";
    const inUse = existing ? selectionLocations(existing.id).length > 0 || Boolean(usingBackgrounds) : false;
    const draft = existing ? copyState(existing) : { name: "", type: "general", effects: [{ name: "", text: "" }], actions: [] };
    const draftId = existing?.id || createFeatId();
    // 開視窗時的那一筆：儲存時和內容庫裡的比對，看其他分頁是否在編輯期間改了或刪了它。
    const base = existing ? copyState(existing) : null;
    // 跑團按鈕的序號只增不減（刪掉的號碼不重用）。
    let actionSeq = Math.max(draft.actionSeq || 0, ...(draft.actions || []).map(action => action.n));
    let fieldSequence = 0;
    let effectRows = [];
    let actionRows = [];
    let result = false;
    let dialogControls = null;
    let deleteButton = null;
    // 其他分頁在編輯期間對這一筆做了什麼：changed（存過）、deleted（刪了）或 null。
    let externalChange = null;
    const fields = {};

    // 單項效果文字和整個專長的效果總字數分別限制。
    const featBudget = () => LIMITS.featText;
    const featTextUsed = () => effectRows.reduce((total, row) => total + row.text.value.length, 0);
    const budgetMessage = () => `說明合計已達 ${LIMITS.featText} 字`;

    function syncLimits() {
      const used = featTextUsed();
      const remaining = featBudget() - used;
      effectRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(LIMITS.effectText, remaining + row.text.value.length));
        row.textCounter.update();
        row.remove.disabled = effectRows.length <= 1;
        row.legend.textContent = `第 ${index + 1} 段規則`;
      });
      totals.textContent = `合計 ${used}／${featBudget()}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addEffect.disabled = effectRows.length >= LIMITS.effects || remaining <= 0;
      effectLimitNote.textContent = remaining <= 0 ? budgetMessage() : `最多 ${LIMITS.effects} 段規則文字`;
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
      const row = { fieldset, legend, name, text, remove: null, textCounter: null, extras: extrasOf(effect, ["name", "text", "summary", "hint"]) };
      row.textCounter = counter(text, () => text.maxLength);
      text.addEventListener("input", syncLimits);
      // 跑團提示（4a）：標題是這項效果的名稱；(i) 列出說明能用的名稱（給予選的值只列這個專長已加的給予）。
      const grantKeysOf = () => grantEditor.keys();
      row.hintEditor = createHintEditor({ prefix: "user-feat-effect-hint", nextIndex: () => ++fieldSequence, value: effect, tipsGrantKeys: grantKeysOf, stateChoices: featStateChoices });
      const remove = element("button", "user-content-item__remove", "刪除這段規則");
      remove.type = "button";
      remove.addEventListener("click", () => {
        effectRows = effectRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        (effectRows[0]?.name || addEffect).focus();
      });
      row.remove = remove;
      name.required = true;
      text.required = true;
      const textField = labeled("規則內文（必填）", text, row.textCounter.output);
      attachNameTips(textField, text, { kind: "text", grantKeys: grantKeysOf });
      fieldset.append(legend, labeled("小標題（必填）", name, nameCounter.output), textField, row.hintEditor.box, remove);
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
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${textNameInfo(resolved.name).word}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      };
      dice.addEventListener("input", updateDicePreview);
      updateDicePreview();
      const use = choice("checkbox", { id: `user-feat-action-use-${index}`, checked: value.useResource === true, text: "使用時扣 1 次次數資源" });
      const resolutionEditor = globalScope.TabletopResolutionEditor.create(value.resolution);
      const row = { n: value.n, fieldset, legend, mode, label, level, dice, useResource: use.input, resolutionEditor,
        extras: extrasOf(action, ["n", "mode", "label", "level", "dice", "useResource", "resolution"]) };
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      remove.addEventListener("click", () => {
        actionRows = actionRows.filter(item => item !== row);
        fieldset.remove();
        syncLimits();
        addAction.focus();
      });
      const grid = element("div", "user-content-action-grid");
      const labelField = labeled("按鈕名稱", label, labelCounter.output);
      // (i)：按鈕名稱只能用給予選的值；骰式列出骰式能用的名稱（點了插在游標位置，手機上不必打大括號）。
      attachNameTips(labelField, label, { kind: "label", grantKeys: () => grantEditor.keys() });
      grid.append(labeled("分頁", mode), labelField, labeled("幾級起出現", level));
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      attachNameTips(diceField, dice, { kind: "dice" });
      diceField.append(dicePreview, diceReminder);
      fieldset.append(legend, grid, use.row, diceField, resolutionEditor.element, remove);
      actionList.appendChild(fieldset);
      actionRows.push(row);
      syncResourceControls();
      syncLimits();
      if (focus) mode.focus();
    }

    const content = element("div", "user-content-form");
    // 視窗最上面的提示：內容庫讀不懂（黃框，儲存停用）、或其他分頁在編輯期間存了／刪了這一筆（灰框，儲存時再問）。
    const notice = element("div", "user-library-banner");
    notice.id = "user-feat-library-notice";
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.appendChild(notice);

    // 名稱（寬）與類別（窄）同一列，比例同數值頁的「職業｜等級」；「可以重複取得」在下一行。
    // 從 JSON 檔加入時同名加的編號「(2)」不算字數：既有名稱帶編號時輸入框放寬那幾個字。
    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-feat-name", draft.name, LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => LIMITS.name + nameAllowance);
    fields.type = selectInput("user-feat-type", featTypes().map(type => [type, featTypeShort(type)]), draft.type);
    // 換類別會讓已選的位置對不上（選單只列同類別），使用中的專長先鎖住。
    fields.type.disabled = inUse;
    const nameRow = element("div", "user-content-name-row");
    fields.name.required = true;
    nameRow.append(labeled("專長名稱（必填）", fields.name, nameCounter.output), labeled("類別", fields.type));
    content.append(nameRow, englishNameField(fields, draft));
    if (inUse) {
      const typeNote = element("p", "user-content-note", usingBackgrounds && !selectionLocations(existing.id).length
        ? `自創背景${usingBackgrounds}用它當起源專長，不能改類別。` : "使用中，不能改類別。");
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
        row.feat.hidden = kind !== "feat";
        row.note.textContent = CONDITION_NOTES[kind] || "";
        row.note.hidden = !CONDITION_NOTES[kind];
        // 選的專長找不到（自訂專長已刪除）：選單第一項是原本的 ID，下方說明；改選後就收起來。
        const missing = kind === "feat" && Boolean(row.missingFeat) && row.feat.value === row.missingFeat;
        row.missing.hidden = !missing;
        if (missing) row.feat.setAttribute("aria-invalid", "true");
        else row.feat.removeAttribute("aria-invalid");
      });
    }

    // condition：既有條件（含此版本不認得的，原樣保留、只能移除）；null 為新條件（預設屬性）。
    function addConditionRow(condition = null, focus = false) {
      const index = ++fieldSequence;
      const rowElement = element("div", "user-content-choice-row user-content-condition");
      const known = !condition || Object.hasOwn(PREREQUISITE_KINDS, condition.kind);
      const remove = element("button", "user-content-item__remove user-content-condition__remove", "移除");
      remove.type = "button";
      const row = { element: rowElement, kind: null, abilities: [], abilityGroup: null, armor: null, feat: null, note: null, missing: null, missingFeat: "", remove,
        raw: known ? null : condition, extras: condition && known ? extrasOf(condition, ["kind", "abilities", "armor", "feat"]) : {} };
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
        // 已有某專長：內建依類別分組、自訂排最後，不列正在編輯的這個專長；選的專長找不到時保留原本的 ID 當第一項。
        row.feat = featReferenceSelect(`user-feat-condition-${index}-feat`, featId, condition?.kind === "feat" ? condition.feat : "");
        row.missingFeat = condition?.kind === "feat" && !featReferenceExists(condition.feat, featId) ? condition.feat : "";
        attachFieldMessage(row.feat);
        row.note = element("p", "user-content-note user-content-condition__note");
        row.missing = element("p", "user-content-field-message user-content-condition__missing",
          "這個自創專長已經刪除。請改選或移除這個條件；不改也能儲存，角色卡會當成不符合。");
        row.kind.addEventListener("change", syncConditions);
        row.feat.addEventListener("change", syncConditions);
        // 種類、護甲或專長下拉與移除鈕在第一行，屬性勾選框、說明換到下一行（桌機也放不下一行）。
        rowElement.append(row.kind, row.armor, row.feat, remove, row.abilityGroup, row.note, row.missing,
          fieldMessages.get(row.kind), fieldMessages.get(row.feat));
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

    // ── 給予（共用元件 createGrantEditor）──
    const grantEditor = createGrantEditor({ prefix: "user-feat", nextIndex: () => ++fieldSequence, grants0: draft.grants || {}, hideGrantLine: draft.hideGrantLine === true,
      isRepeatable: () => fields.repeatable.checked, abilityMax: () => abilityMaxForType(fields.type.value) });
    const grantBox = grantEditor.box;
    fields.showGrantLine = grantEditor.showGrantLine;
    fields.repeatable.addEventListener("change", grantEditor.syncRepeatNote);
    // 換類別：屬性+1 的上限（傳奇恩惠 30）跟著變。
    fields.type.addEventListener("change", grantEditor.refreshSummaries);

    // ── 選擇（只存資料，角色卡先不顯示） ──
    const choiceBox = element("fieldset", "user-content-box user-content-compact user-content-choice-box");
    choiceBox.appendChild(element("legend", "", "選擇（選填）"));
    const groupList = element("div", "user-content-groups");
    let groupRows = [];
    const choiceMenu = addSelect("user-feat-choice-add", "＋ 新增選擇", Object.entries(CHOICE_KINDS), kind => addGroupRow(null, true, kind));
    const groupLimitNote = element("span", "user-content-note", `最多 ${CHOICE_GROUPS_MAX} 組`);
    const groupTools = element("div", "user-content-tools");
    groupTools.append(choiceMenu, groupLimitNote);
    choiceBox.append(groupList, groupTools, element("p", "user-content-note", "這裡的內容只做記錄，角色卡不會顯示，也不會計算。"));
    // 給予法術（5b）：放在「給予」下面；說明的「{專長名稱}」跟著名稱欄。
    const spellEditor = createSpellGrantEditor({ prefix: "user-feat", kind: "feat", value: draft, nextIndex: () => ++fieldSequence,
      getLocalResources: () => resourceEnabled.input.checked ? [{ value: "self", text: resourceLabel.value.trim() || "這個專長的資源" }] : [] });
    const spellNote = spellEditor.box.querySelector(":scope > .user-content-note");
    const syncSpellNote = () => {
      const featName = stripText(fields.name.value).trim() || "專長名稱";
      spellNote.textContent = `法術會列在法術頁，標示「${featName}（專長）」，不占準備名額。設成「玩家選」的法術和施法屬性，由角色在角色卡的專長欄位挑選，自創法術也能選。`;
    };
    fields.name.addEventListener("input", syncSpellNote);
    syncSpellNote();
    content.appendChild(choiceBox);
    const groupNumber = row => groupRows.indexOf(row) + 1;
    // 每種組的選項（編輯時的全集）：[[值, 文字]]。
    const kindOptions = kind => kind === "damage" ? damageTypes().map(id => [id, damageLabel(id)])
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

    // group：既有的組（含不認得的欄位，原樣保留）；null 為新的一組（kind 是「＋新增選擇」選的種類、選 1 項、全部）。
    function addGroupRow(group = null, focus = false, newKind = "damage") {
      const index = ++fieldSequence;
      const value = group || { id: createChoiceId(), label: "", kind: newKind, count: 1 };
      const element_ = element("div", "user-content-group");
      const title = element("span", "user-content-group__title");
      const label = textInput(`user-feat-group-label-${index}`, value.label, LIMITS.name);
      label.placeholder = "名稱";
      label.setAttribute("aria-label", "選擇的名稱");
      const kind = selectInput(`user-feat-group-kind-${index}`, Object.entries(CHOICE_KINDS), value.kind);
      kind.setAttribute("aria-label", "種類");
      const count = numberInput(`user-feat-group-count-${index}`, value.count, 1, CHOICE_ITEMS_MAX);
      count.setAttribute("aria-label", "選幾項");
      const remove = element("button", "user-content-icon-button user-content-group__remove", "✕");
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
      ["damage", "class"].forEach(kindId => {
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
      items.placeholder = "用頓號分隔，例如 迅捷、沉穩";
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
        (groupRows[0]?.label || choiceMenu).focus();
      });
      kind.addEventListener("change", syncGroups);
      groupList.appendChild(element_);
      groupRows.push(row);
      syncGroups();
      if (focus) label.focus();
    }

    // 組號、依種類顯示「從」的控制項；最多 3 組。
    function syncGroups() {
      choiceMenu.disabled = groupRows.length >= CHOICE_GROUPS_MAX;
      groupLimitNote.hidden = !choiceMenu.disabled;
      groupRows.forEach(row => {
        const number = groupNumber(row);
        row.title.textContent = `選擇${number}`;
        row.remove.setAttribute("aria-label", `移除選擇${number}`);
        const kind = row.kind.value;
        Object.entries(row.fromWraps).forEach(([kindId, wrap]) => { wrap.hidden = kindId !== kind; });
        row.count.max = String(countLimit(row));
      });
    }

    const effectSection = element("section", "user-content-section");
    const effectHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    const rulesTitle = element("h3", "user-content-section__title", "規則文字（顯示給玩家）");
    rulesTitle.id = "user-feat-rules-heading";
    effectSection.setAttribute("aria-labelledby", rulesTitle.id);
    effectHead.append(rulesTitle, totals);
    const formatHelp = element("details", "user-content-note");
    formatHelp.append(element("summary", "", "段落、清單與數值的寫法"),
      element("p", "", "空一行可分段，行首加「- 」可列出清單，用 ** 包住文字可顯示粗體。跑團時，{感知} 會顯示為角色的數值。可用名稱見內文旁的提示。"));
    effectSection.appendChild(effectHead);
    const effectList = element("div", "user-content-list");
    const addEffect = element("button", "user-content-add", "＋新增一段規則");
    addEffect.type = "button";
    addEffect.addEventListener("click", () => addEffectRow(undefined, true));
    const effectLimitNote = element("span", "user-content-note");
    const effectTools = element("div", "user-content-tools");
    effectTools.append(addEffect, effectLimitNote);
    effectSection.append(effectList, effectTools, formatHelp);
    const jumps = element("div", "user-content-tools");
    jumps.setAttribute("role", "group");
    jumps.setAttribute("aria-label", "前往專長編輯區塊");
    for (const [label, section] of [["編寫玩家閱讀的規則", effectSection], ["設定角色卡自動給予", grantBox]]) {
      const jump = element("button", "user-content-add", label);
      jump.type = "button";
      section.tabIndex = -1;
      jump.addEventListener("click", () => {
        section.focus({ preventScroll: true });
        section.scrollIntoView({ block: "start" });
      });
      jumps.appendChild(jump);
    }
    repeatable.row.after(jumps, effectSection);
    effectSection.after(grantBox, spellEditor.box);

    // 勾選次數資源後再設定上限及恢復。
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
      usesRadio("ability", "等於", [usesAbility, "調整值（至少 1）"]),
      ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label))
    ];
    const shortRecovery = selectInput("user-feat-resource-short", Object.entries(RESOURCE_SHORT_RECOVERY), String(draft.resource?.recover.short ?? 0));
    shortRecovery.setAttribute("aria-label", "短休");
    const recoveryRow = element("div", "user-content-choice-row");
    recoveryRow.append(shortRecovery, element("span", "user-content-choice-text", "長休全部恢復"));
    const resourceLabel = textInput("user-feat-resource-label", draft.resource?.label || "", LIMITS.name);
    const resourceLabelCounter = counter(resourceLabel, () => LIMITS.name);
    const combined = createCombinedUsesEditor("user-feat-resource-combined", draft.resource?.uses);
    resourceFields.append(...usesRows.map(item => item.row), combined.box, recoveryRow, labeled("資源名稱（選填，預設是專長名稱）", resourceLabel, resourceLabelCounter.output));
    resourceBox.append(resourceEnabled.row, resourceFields);
    const stateEditor = createFeatureStateEditor({ prefix: "user-feat-state", definition: draft.state, ownerLabel: "專長",
      getLevel: () => 1, getTargets: () => resourceEnabled.input.checked
        ? [{ value: "self", text: "這個專長的次數" }] : [],
      onStateChange() {
        stateGrantEditor.sync();
        effectRows.forEach(row => row.hintEditor.syncStates());
      }
    });
    const featStateChoices = () => [
      ["這個專長的狀態", stateEditor.enabled.checked ? [[draftId, (cleanToggleStateLabel(stateEditor.label.value) || "未命名狀態") + "中"]] : []],
      ...defaultStateChoices()
    ];
    const stateGrantEditor = createStateGrantEditor({ prefix: "user-feat", nextIndex: () => ++fieldSequence, value: draft.stateGrants, stateChoices: featStateChoices });
    content.append(resourceBox, stateEditor.box, stateGrantEditor.box);
    function syncResourceControls() {
      const enabled = resourceEnabled.input.checked;
      resourceFields.hidden = !enabled;
      const kind = resourceFields.querySelector("input[type=radio]:checked")?.value || "fixed";
      combined.sync(kind);
      usesCount.disabled = kind !== "fixed";
      usesAbility.disabled = kind !== "ability";
      stateEditor.syncUse();
      actionRows.forEach(row => {
        row.useResource.disabled = !enabled;
        if (!enabled) row.useResource.checked = false;
      });
    }
    resourceEnabled.input.addEventListener("change", syncResourceControls);
    usesRows.forEach(({ input }) => input.addEventListener("change", syncResourceControls));

    const actionSection = element("section", "user-content-section");
    actionSection.append(element("h3", "user-content-section__title", "跑團按鈕（選填）"),
      element("p", "user-content-note", "填寫骰式後，跑團說明會多一個擲骰按鈕。"));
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
      deleteButton = remove;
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
    // 既有的選擇各一組（既有的給予由 createGrantEditor 加好）。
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
      [target?.closest?.(".user-content-condition"), target?.closest?.(".user-content-abilities"), target?.closest?.(".user-content-group__from"), target?.closest?.(".user-content-grant__panel")]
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
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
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
        if (!cleanItemName(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
        // 同名只在這裡擋（存檔與匯入照常接受）。
        else if (isBuiltInFeatName(name)) flag("已有同名的內建專長，請換一個名稱。", fields.name);
        else if (session.state.feats.some(feat => feat.id !== existing?.id && feat.name === name)) flag("資料庫裡已有同名的自創專長，請換一個名稱。", fields.name);
      }
      const type = fields.type.value;
      const feat = { id: draftId, name, nameEn: fields.nameEn.value, type };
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
          else if (kind === "feat") {
            condition.feat = row.feat.value;
            if (!condition.feat) flag("請選一個專長。", row.feat);
          }
          const key = JSON.stringify([kind, condition.abilities || [], condition.armor || "", condition.feat || ""]);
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
          if (requireText(row.label, label, "請填名稱。")) {
            if (!isChoiceLabelAllowed(label)) flag("名稱不能用大括號，也不能和 {熟練}、{豁免} 這類名稱相同。", row.label);
            else if (labels.has(label)) flag(`和選擇${labels.get(label) + 1}同名。`, row.label);
            else labels.set(label, index);
          }
          const kind = row.kind.value;
          const choice = { ...row.extras, id: row.id, label, kind };
          let size = countLimit(row);
          if (kind === "damage" || kind === "class") {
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
      // 給予：只讀畫面上有的那幾行；這一版不認得的鍵原樣留著。
      const grants = grantEditor.read(flag, existing?.grants);
      if (Object.keys(grants).length) feat.grants = grants;
      const definition = stateEditor.read(flag);
      if (definition) feat.state = definition;
      const stateGrants = stateGrantEditor.read(flag);
      if (stateGrants.length) feat.stateGrants = stateGrants;
      if (!fields.showGrantLine.checked) feat.hideGrantLine = true;
      Object.assign(feat, spellEditor.read(flag));
      const effectNames = new Set();
      feat.effects = [];
      const budgetFull = featTextUsed() >= featBudget();
      for (const [index, row] of effectRows.entries()) {
        const effectName = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (requireText(row.name, effectName, "名稱不能只有空白。") && effectNames.has(effectName)) flag(`第 ${index + 1} 段的小標題和前面重複了，請換個名稱。`, row.name);
        // 合計已經用完時，空白的說明是合計的問題，不是這一項沒寫。
        if (!text && budgetFull) flag(`${budgetMessage()}，請縮短其他段落，或刪掉這一段。`, row.text);
        else requireText(row.text, text, "說明不能只有空白。");
        effectNames.add(effectName);
        feat.effects.push({ name: effectName, text, ...row.hintEditor.read(flag, stripControls), ...row.extras });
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
          uses: isCombinedUses(kind) ? combined.read(kind, flag)
            : kind === "fixed" ? { kind, count } : kind === "ability" ? { kind, ability: usesAbility.value } : { kind: "proficiency" },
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
          ...(diceText ? { dice: diceText } : {}), ...readResolutionField(row.resolutionEditor, flag), ...row.extras });
      }
      // 出錯的欄位在收起的給予裡：先展開那一行，錯誤才看得到、焦點才進得去。
      errors.forEach(error => { const row = error.input?.closest?.(".user-content-grant"); if (row) grantExpanders.get(row)?.(); });
      if (errors.length) return showErrors(errors);
      if (actions.length) feat.actions = actions;
      if (actionSeq > 0) feat.actionSeq = actionSeq;
      // 這一版不認得的欄位（之後的版本新增的）照原樣留著。
      const normalized = normalizeFeat({ ...extrasOf(existing, [...FEAT_KEYS]), ...feat });
      return normalized || fail("專長資料不正確，請檢查各欄位。");
    }

    // 內容庫裡的這一筆和開視窗時比：null（沒變）、changed、deleted。stored 省略時用記憶體裡的（剛重讀過）。
    const compareWithBase = (feats = session.state.feats) => {
      if (!base) return null;
      const stored = feats.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };

    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        // 黃框已經說明：還在的讀不懂提示收掉，不蓋住儲存與取消。
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個專長剛在其他分頁刪除了" : "這個專長剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存專長」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }

    // 儲存時發現其他分頁改了（或刪了）這一筆：放棄這裡的修改，或覆蓋（存回去）。✕ 回到編輯。
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個專長已在其他分頁刪除，要怎麼處理？" : "這個專長已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下這個專長。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }

    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創專長" : "新增自創專長",
        variant: "user-feat-editor", trigger, allowNested: true,
        onEscape: () => !closeNameTips(),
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
        async resolveConfirm() {
          // 寫入失敗時視窗保持開著（打好的內容不丟）；AppDialog 會把儲存鈕改回可按，讀不懂時再停用一次。
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(writeFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const feat = readDraft();
          if (!feat) return false;
          let expectedRevision;
          if (base) {
            // 先重讀那一格：其他分頁在編輯期間改了或刪了這一筆（就算沒收到 storage 事件）時先問。
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.feats);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          // 先重讀、只改這一筆、再寫回；其他作品與頂層不認得的欄位照留。
          const written = await commitFeat(feat, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(writeFailureMessage(written));
          onSaved?.(feat.id);
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      const removed = await commitFeat(existing, { remove: true });
      if (removed.ok) {
        globalScope.clearFeatSelection?.(existing.id);
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除自創專長「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(writeFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  // ── 自訂子職（subclasses，規劃第 19 節 4a）──
  // 職業頁的段落、跑團文字與 classRules 的子職由 attach() 掛上（attachSubclasses），選擇存在角色的 #subclass；
  // 子職能力「玩家選」的值存在角色的 __userContentPicks（subclassPicks，畫面上的下拉只是鏡像）。

  // 能力依等級排（同一等級照清單順序）。
  const sortedSubclassFeatures = subclass => subclass.features.map((feature, index) => ({ feature, index }))
    .sort((a, b) => a.feature.level - b.feature.level || a.index - b.index).map(item => item.feature);
  const subclassById = id => (session.state.subclasses || []).find(subclass => subclass.id === id) || null;

  /** 子職能力 ID → { subclass, feature }；找不到時 null。 */
  // 自訂種族的特質（<種族 ID>-t<n>，5a）也走同一套（玩家選、跑團文字）：回傳 { subclass: null, race, feature: 特質 }。
  function findSubclassFeature(featureId) {
    const match = SUBCLASS_FEATURE_ID_PATTERN.exec(String(featureId || ""));
    const subclass = match ? subclassById(match[1]) : null;
    const feature = subclass?.features.find(item => item.n === Number(match[2]));
    if (feature) return { subclass, feature };
    const raceMatch = RACE_TRAIT_ID_PATTERN.exec(String(featureId || ""));
    const race = raceMatch ? raceById(raceMatch[1]) : null;
    const trait = race?.traits.find(item => item.n === Number(raceMatch[2]));
    return trait ? { subclass: null, race, feature: trait } : null;
  }

  // ── 掛上與拿下：classRules[職業].subclasses、classFeatures[職業]、classTabletopText[職業] ──
  // 原本的值存在 appliedSubclassClasses，拿下時還原（私人內容包也改同一批物件：掛上時才保存，所以排在私人產物之後）。
  let appliedSubclassClasses = new Map();
  const appliedClassIds = new Set();

  function classStores() {
    return {
      rules: typeof classRules === "undefined" ? null : classRules,
      features: typeof classFeatures === "undefined" ? null : classFeatures,
      tabletop: typeof classTabletopText === "undefined" ? null : classTabletopText
    };
  }

  function customClassCastingRules(casting) {
    if (casting.progression === "none") return { spellcasting: "none", progression: {} };
    const source = builtinClassRules(CLASS_SPELL_SLOT_SOURCE[casting.progression])?.progression || {};
    const slots = Object.fromEntries(Object.entries(source).filter(([key]) => /^spellSlots[1-9]$/u.test(key))
      .map(([key, column]) => [key, { label: column.label, byLevel: { ...column.byLevel } }]));
    return {
      spellcasting: casting.progression, spellcastingAbility: casting.ability,
      spellcastingRules: { ...(casting.list ? { list: casting.list } : {}), spells: [...(casting.spells || [])] },
      progression: {
        ...(casting.cantrips.length ? { cantrips: { label: "戲法", byLevel: castingByLevel(casting.cantrips) } } : {}),
        preparedSpells: { label: "準備法術", byLevel: castingByLevel(casting.prepared) }, ...slots
      }
    };
  }

  function customClassRules(record) {
    const { id, name, shortName, hitDie, proficiencies, subclassLevels, skills } = record;
    const codes = new Map(ABILITIES.map(([code, label]) => [label, code]));
    const [[requirement, baseAbilities]] = Object.entries(record.primaryAbility);
    const multiclassProficiencies = record.multiclass.proficiencies || {};
    const weaponText = value => [
      ...(value.weapons?.categories || []).map(category => WEAPON_CATEGORIES[category]),
      ...(value.weapons?.martialWithProperty || []).map(property => `具${property}的軍用武器`)
    ].join("、");
    const armorText = value => (value.armor || []).map(category => ARMOR_TRAINING[category]).join("、");
    const toolText = ({ tools }) => {
      if (tools?.fixed) return [].concat(tools.fixed).join("、");
      if (!tools?.chooseFrom) return "";
      const groups = globalScope.ToolProficiencyCatalog?.groups || [];
      const labels = tools.chooseFrom.map(id => groups.find(group => group.id === id)?.label).filter(Boolean);
      return `${labels.join("、")}中選 ${tools.count} 項`;
    };
    const tools = proficiencies.tools;
    return {
      id, name, nameEn: record.nameEn, shortName, source: "user", maxLevel: MAX_LEVEL, hitDie,
      subclassLevels, subclassLevel: subclassLevels[0] ?? null, defaultSubclass: "", subclasses: [],
      saves: record.saves.map(label => codes.get(label)), skills, ...customClassCastingRules(record.spellcasting),
      proficiencies: { ...proficiencies, ...(tools ? { tools: { ...tools, field: `${id}-tool${typeof tools.fixed === "string" ? "" : "-"}` } } : {}) },
      profile: { weapons: weaponText(proficiencies), armor: armorText(proficiencies), tools: toolText(proficiencies) },
      multiclass: { ...record.multiclass, weapons: weaponText(multiclassProficiencies), armor: armorText(multiclassProficiencies),
        tools: toolText(multiclassProficiencies) },
      primaryAbility: { [requirement]: baseAbilities.map(label => codes.get(label)) },
      values: {}, cantripChoices: [], appendix: [],
      ...(record.equipment ? { equipment: {
        A: [{ id: "default", label: "", ...record.equipment.A }], B: record.equipment.B
      } } : {}),
      features: sortedSubclassFeatures(record).map(feature => {
        const featureId = subclassFeatureId(record, feature);
        const actions = (feature.actions || []).map(action => subclassActionRule(record, feature, action));
        if (feature.extraAttack) actions.push({ mode: "action", key: `${featureId}-extra-attack`, label: feature.name, level: feature.level, userFeature: featureId });
        return { id: featureId, name: feature.name, level: feature.level, ...(feature.hint ? { hint: feature.hint } : {}),
          ...(feature.feat ? { feat: feature.feat } : {}),
          ...(feature.attunementLimit ? { attunementLimit: feature.attunementLimit } : {}),
          ...(feature.extraAttack ? { extraAttack: feature.extraAttack } : {}), ...(actions.length ? { actions } : {}),
          ...(feature.resource ? { resource: subclassResourceRule(record, feature) } : {}),
          ...userFeatureOptionRules(feature, featureId) };
      })
    };
  }

  function customClassHtml(record, rule, context) {
    const root = document.createElement("div");
    const creation = element("section", "class-creation-content");
    creation.dataset.classFeaturePanel = "creation";
    if (record.intro) {
      const intro = element("div", "class-feature-tagline");
      record.intro.split("\n").forEach(line => intro.appendChild(element("p", "", line)));
      creation.appendChild(intro);
    }
    const core = element("section", "class-core-creation-info");
    const profile = element("table", "class-core-profile-table");
    profile.setAttribute("aria-label", `${record.name}核心創角資訊`);
    const [[requirement, abilities]] = Object.entries(record.primaryAbility);
    const skills = record.skills.from === "any" ? "任選" : record.skills.from.join("、");
    const rows = [["關鍵屬性", abilities.join(requirement === "all" ? "、" : "或")], ["生命骰", `D${record.hitDie}`],
      ["豁免熟練", record.saves.join("、")], ["技能熟練", `${skills}（選 ${record.skills.choose} 項）`],
      ["武器熟練", rule.profile.weapons], ["護甲訓練", rule.profile.armor], ["工具熟練", rule.profile.tools]];
    const profileBody = document.createElement("tbody");
    rows.forEach(([label, text]) => {
      const row = document.createElement("tr");
      row.append(element("td", "", label), element("td", "", text || "無"));
      profileBody.appendChild(row);
    });
    if (record.equipment) {
      const row = document.createElement("tr");
      const gear = document.createElement("td");
      const { A, B } = record.equipment;
      const names = A.items.map(item => `${getClassEquipmentItemLabel(item)}${item.quantity > 1 ? ` ×${item.quantity}` : ""}`);
      if (A.gold) names.push(`${A.gold} 金幣`);
      for (const [key, label, summary] of [["A", "裝備與金幣", names.join("、")], ["B", "金幣", `${B.gold} 金幣`]]) {
        const line = document.createElement("div");
        const take = element("button", "starting-equipment-take", `（${key}）`);
        take.type = "button";
        take.dataset.startingEquipment = key;
        take.dataset.startingClassId = record.id;
        take.setAttribute("aria-label", `取得（${key}）${label}`);
        line.append(take, " ", summary);
        gear.appendChild(line);
      }
      row.append(element("td", "", "起始裝備"), gear);
      profileBody.appendChild(row);
    }
    profile.appendChild(profileBody);
    core.append(element("h3", "", "核心創角資訊"), profile);
    creation.appendChild(core);
    const table = element("section", "class-feature-table-details");
    table.dataset.classFeatureTable = record.id;
    const wrapper = element("div", "class-feature-table-wrap");
    const grid = element("table", "class-feature-table");
    const head = document.createElement("thead");
    const header = document.createElement("tr");
    const columns = record.table || [];
    const castingColumns = Object.entries(rule.progression);
    ["等級", "熟練加值", "職業特性", ...columns.map(column => column.label), ...castingColumns.map(([, column]) => column.label)]
      .forEach(text => header.appendChild(element("th", "", text)));
    head.appendChild(header);
    const body = document.createElement("tbody");
    for (let level = 1; level <= MAX_LEVEL; level += 1) {
      const row = document.createElement("tr");
      const names = document.createElement("td");
      rule.features.filter(feature => feature.level === level).forEach(feature => {
        if (names.hasChildNodes()) names.append("、");
        const link = element("span", "class-feature-jump", feature.name);
        link.setAttribute("role", "link");
        link.tabIndex = 0;
        link.dataset.featureJump = feature.id;
        link.dataset.featureJumpLevel = String(level);
        names.appendChild(link);
      });
      if (record.subclassLevels.includes(level)) names.append(names.hasChildNodes() ? "、子職特性" : "子職特性");
      if (!names.hasChildNodes()) names.textContent = "—";
      row.append(element("td", "", String(level)), element("td", "", `+${globalScope.calculateProficiencyBonus(level)}`), names);
      columns.forEach(column => {
        const value = tableValueAt(column, level);
        row.appendChild(element("td", "", typeof value === "number" ? String(value) : value ? `${value.count}d${value.sides}` : "—"));
      });
      castingColumns.forEach(([key]) => {
        const value = globalScope.getClassProgressionValue(record.id, key, level);
        row.appendChild(element("td", "", value === null ? "—" : String(value)));
      });
      body.appendChild(row);
    }
    grid.append(head, body);
    wrapper.appendChild(grid);
    table.append(element("h3", "", `${record.name}特性表格`), wrapper);
    creation.appendChild(table);
    const classPanel = element("div", "class-feature-content");
    classPanel.dataset.classFeaturePanel = "class";
    sortedSubclassFeatures(record).forEach(feature => {
      const section = element("section", `${record.id}-feature class-feature-section`);
      section.dataset.featureLevel = String(feature.level);
      section.dataset.featureId = subclassFeatureId(record, feature);
      section.dataset.userFeature = section.dataset.featureId;
      section.appendChild(element("h3", "", `等級 ${feature.level}：${feature.name}`));
      appendSubclassFeatureBody(section, feature, null, context, record);
      classPanel.appendChild(section);
    });
    root.append(creation, classPanel);
    return root.innerHTML;
  }

  function attachClasses() {
    const { rules, features, tabletop } = classStores();
    if (!rules) return;
    session.state.classes.forEach(record => {
      if (Object.hasOwn(rules, record.id)) return;
      const rule = customClassRules(record);
      rules[record.id] = rule;
      appliedClassIds.add(record.id);
      if (typeof document === "undefined") return;
      const context = subclassNameContext(record.id, record.table, null);
      if (features) features[record.id] = customClassHtml(record, rule, context);
      if (tabletop) {
        const text = { tabletop: {}, summaries: {} };
        record.features.forEach(feature => {
          const id = subclassFeatureId(record, feature);
          text.tabletop[id] = tabletopBlockHtml(id, feature, feature.text, context);
          if (feature.summary) text.summaries[id] = tabletopBlockHtml(id, feature, feature.summary, context);
        });
        tabletop[record.id] = text;
      }
    });
  }

  function detachClasses() {
    const { rules, features, tabletop } = classStores();
    appliedClassIds.forEach(id => {
      if (rules) delete rules[id];
      if (features) delete features[id];
      if (tabletop) delete tabletop[id];
    });
    appliedClassIds.clear();
  }

  function findClassFeature(featureId) {
    const match = USER_CLASS_FEATURE_ID_PATTERN.exec(String(featureId || ""));
    const record = match ? classById(match[1]) : null;
    const feature = record?.features.find(item => item.n === Number(match[2]));
    return feature ? { record, feature } : null;
  }

  function userFeatureTextContext(featureId) {
    const primary = findClassFeature(featureId);
    return primary ? subclassNameContext(primary.record.id, primary.record.table) : contextForSubclass(findSubclassFeature(featureId)?.subclass);
  }

  // 說明文字 → 職業頁的段落（<p>、<ul class="class-rule-list">），由 DOM 組出，使用者的字不會變成 HTML。
  function appendClassText(parent, text) {
    let list = null;
    textBlocks(text).forEach(block => {
      if (block.kind === "spacer") {
        list = null;
        return;
      }
      if (block.kind === "item") {
        if (!list) {
          list = document.createElement("ul");
          list.className = "class-rule-list";
          parent.appendChild(list);
        }
        const item = document.createElement("li");
        appendInline(item, block.text);
        list.appendChild(item);
        return;
      }
      list = null;
      const paragraph = document.createElement("p");
      appendInline(paragraph, block.text);
      parent.appendChild(paragraph);
    });
  }

  // 一項能力的說明與「給予：」一行（picks：這項能力選的值；沒有時「［抗性］」）。名稱換成文字（角色卡顯示）。
  function appendSubclassFeatureBody(parent, feature, picks, context, owner, spellLabel = "給予法術") {
    const picksList = picks ? [picks] : [];
    appendClassText(parent, describeUserText(fillGrantNames(feature.text, feature.grants, picksList), context));
    const grantLine = feature.grants && !feature.hideGrantLine ? grantsText(feature.grants, picksList, { compact: true }) : "";
    // 給予法術（5b）：子職叫「子職法術」，種族特質叫「給予法術」。
    [["給予", grantLine], [spellLabel, feature.hideSpellLine ? "" : grantedSpellsText(feature, owner)]].filter(([, text]) => text).forEach(([label, text]) => {
      const line = element("p", "user-grant-line");
      const head = document.createElement("strong");
      head.textContent = label;
      line.append(head, document.createTextNode(`：${text}`));
      parent.appendChild(line);
    });
  }

  // 職業頁的一段（標題「等級 3：鏽紋刻印（鏽紋子職）」＋「自訂」小標；補充段落沒有標題）。
  function subclassSectionElement(classId, subclass, feature) {
    const section = document.createElement("section");
    section.className = `${classId}-feature class-feature-section user-subclass-section`;
    section.dataset.featureLevel = String(feature.level);
    section.dataset.subclass = subclass.id;
    if (feature.name) {
      const id = subclassFeatureId(subclass, feature);
      section.dataset.featureId = id;
      section.dataset.userFeature = id;
      const title = document.createElement("h3");
      title.append(document.createTextNode(`等級 ${feature.level}：${feature.name}（${subclass.shortName}子職）`),
        element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
      section.appendChild(title);
    }
    appendSubclassFeatureBody(section, feature, null, contextForSubclass(subclass, null), subclass, "子職法術");
    return section;
  }

  // 把自訂子職的段落插進職業頁 HTML：該等級有「選擇子職」段落時接在它（與後面內建子職的段落）之後，
  // 沒有時接在該等級最後；排序和 getClassFeatureRules 一致。
  function insertSubclassSections(raw, classId, subclasses) {
    const template = document.createElement("template");
    template.innerHTML = raw;
    const container = template.content.querySelector('[data-class-feature-panel="class"]') || template.content;
    const entryId = globalScope.getClassRules?.(classId)?.features.find(feature => feature.type === "subclass")?.id || "";
    subclasses.forEach(subclass => {
      sortedSubclassFeatures(subclass).forEach(feature => insertSubclassSection(container, classId, subclass, feature, entryId));
      if (subclass.intro || subclass.nameEn) insertSubclassIntro(container, classId, subclass);
    });
    return template.innerHTML;
  }

  // 子職介紹（4c）：一段斜體小字，放在這個子職第一項能力的上方（同一個等級，跟著能力的等級顯示）；每一行一段，純文字、不做數值填空。
  function insertSubclassIntro(container, classId, subclass) {
    const first = container.querySelector(`section[data-subclass="${CSS.escape(subclass.id)}"]`);
    if (!first) return;
    const intro = document.createElement("section");
    intro.className = `${classId}-feature class-feature-section user-subclass-intro`;
    intro.dataset.featureLevel = first.dataset.featureLevel;
    intro.dataset.subclass = subclass.id;
    intro.dataset.userSubclassIntro = subclass.id;
    if (subclass.nameEn) {
      const title = element("strong", "", subclass.name);
      appendEnglishName(title, subclass.nameEn);
      intro.appendChild(title);
    }
    (subclass.intro || "").split("\n").map(line => line.trim()).filter(Boolean).forEach(line => intro.appendChild(element("p", "", line)));
    first.before(intro);
  }

  // 一項能力的段落插進職業頁：該等級有「選擇子職」段落時接在它（與後面內建子職的段落）之後，沒有時接在該等級最後。
  function insertSubclassSection(container, classId, subclass, feature, entryId) {
    const section = subclassSectionElement(classId, subclass, feature);
    const sections = Array.from(container.querySelectorAll("section[data-feature-level]"));
    const sameLevel = sections.filter(item => Number(item.dataset.featureLevel) === feature.level);
    let anchor = sameLevel.find(item => item.dataset.featureId === entryId) || null;
    if (anchor) {
      while (anchor.nextElementSibling?.matches("section[data-subclass]") && Number(anchor.nextElementSibling.dataset.featureLevel) === feature.level) {
        anchor = anchor.nextElementSibling;
      }
    } else if (sameLevel.length) anchor = sameLevel[sameLevel.length - 1];
    if (anchor) anchor.after(section);
    else {
      const later = sections.find(item => Number(item.dataset.featureLevel) > feature.level);
      if (later) later.before(section);
      else container.appendChild(section);
    }
  }

  // 跑團用的段落（classTabletopText）：data-user-text 存原文（名稱、給予選的值在跑團顯示時才代入，action-panel.js 經
  // renderUserFeatureTabletopText 讀），內容是角色卡的文字版（沒載入跑團代入時的備用）。
  function tabletopBlockHtml(featureId, feature, text, context = null) {
    const block = document.createElement("div");
    block.dataset.userText = text;
    block.dataset.userFeature = featureId;
    appendClassText(block, describeUserText(fillGrantNames(text, feature.grants, []), context));
    return block.outerHTML;
  }

  // 次數資源 → 職業內容檔的資源形狀（character-rules.js 的 getCharacterResourceSpecs 照職業資源畫資源列、休息恢復）：
  // key 是 <能力 ID>-r（兼職預備：用能力自己的編號）；點數池是 kind: points；短休不恢復＝沒有 short；隨等級改的恢復方式是 recoverByLevel。
  // 掛載時展開引用的等級欄。跑團依所屬職業等級和角色當下屬性讀 userUses。
  function subclassResourceRule(subclass, feature) {
    const resource = feature.resource;
    const recovery = short => short === 0 ? {} : { short };
    const { column, ...uses } = resource.uses;
    if (column !== undefined) {
      const values = subclass.table?.find(item => item.n === column)?.values || [];
      uses.byLevel = Object.fromEntries(values.map(entry => [String(entry.level), entry.value]));
    }
    return {
      key: `${subclassFeatureId(subclass, feature)}-r`, label: resource.label || feature.name, ...(resource.pool ? { kind: "points" } : {}),
      userUses: uses, recover: recovery(resource.recover.short),
      ...(resource.recover.byLevel ? { recoverByLevel: Object.fromEntries(resource.recover.byLevel.map(stage => [String(stage.level), recovery(stage.short)])) } : {})
    };
  }

  // 跑團按鈕 → 職業內容檔的按鈕形狀（action-panel.js 的 getClassActionRules 照內建子職按鈕的流程）：key 是 <能力 ID>-a<n>；
  // 扣的資源 resource（＋名稱 resourceLabel、點數 resourceCost），骰式 dice，userFeature 讓跑團知道要用這個子職的名稱填數字。
  function subclassActionRule(subclass, feature, action) {
    const target = subclassActionTarget(subclass, feature, action.use);
    return {
      mode: action.mode, key: `${subclassFeatureId(subclass, feature)}-a${action.n}`, label: action.label, level: action.level,
      userFeature: subclassFeatureId(subclass, feature), ...(action.dice ? { dice: action.dice } : {}), ...(action.while ? { while: action.while } : {}),
      ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
      ...(action.use?.from === "spellSlot" ? { spellSlotMinLevel: action.use.minLevel } : {}),
      ...(target ? { resource: target.key, resourceLabel: target.label, ...(target.points ? { resourceCost: action.use.cost || 1 } : {}) } : {})
    };
  }

  // classRules 的子職形狀：補充段落（沒有名稱）只在職業頁顯示，不是能力（同內建子職的補充段落）。
  // 每級數字的陣列 → 內容檔的 { 等級: 數量 }（classRules 的 spellcastingRules，character-rules.js 的 getSubclassSpellcastingRules() 讀）。
  const castingByLevel = rows => Object.fromEntries(rows.map(row => [row.level, row.value]));

  function toSubclassRules(subclass) {
    const casting = subclass.spellcasting;
    return {
      id: subclass.id, name: subclass.name, nameEn: subclass.nameEn, shortName: subclass.shortName, source: "user",
      // 成為施法者（B2）：形狀同內容檔子職（tools/class-content/rules-data.js）。
      ...(casting ? { spellcasting: casting.progression, spellcastingRules: { list: casting.list, ability: casting.ability,
        cantrips: castingByLevel(casting.cantrips), prepared: castingByLevel(casting.prepared) } } : {}),
      features: sortedSubclassFeatures(subclass).filter(feature => feature.name).map(feature => ({
        id: subclassFeatureId(subclass, feature), level: feature.level, name: feature.name,
        ...(feature.hint ? { hint: { panels: [...feature.hint.panels], ...(feature.hint.group ? { group: feature.hint.group } : {}), ...(feature.hint.while ? { while: feature.hint.while } : {}) } } : {}),
        ...(feature.resource ? { resource: subclassResourceRule(subclass, feature) } : {}),
        ...(feature.actions?.length ? { actions: feature.actions.map(action => subclassActionRule(subclass, feature, action)) } : {}),
        // 選項清單（4c）：PDF 職業特性欄照內建規則，只有「選了就固定」的單選組把選的選項接在標題後（pdf-field-map.js）。
        ...userFeatureOptionRules(feature, subclassFeatureId(subclass, feature))
      }))
    };
  }

  function detachSubclasses() {
    const { rules, features, tabletop } = classStores();
    appliedSubclassClasses.forEach((original, classId) => {
      if (rules?.[classId]) rules[classId].subclasses = original.subclasses;
      if (features && Object.hasOwn(features, classId)) features[classId] = original.features;
      const text = tabletop?.[classId];
      original.textIds.forEach(id => {
        if (text?.tabletop) delete text.tabletop[id];
        if (text?.summaries) delete text.summaries[id];
      });
    });
    appliedSubclassClasses = new Map();
  }

  function attachSubclasses() {
    const { rules, features, tabletop } = classStores();
    if (!rules) return;
    const canRender = typeof document !== "undefined";
    const byClass = new Map();
    (session.state.subclasses || []).forEach(subclass => {
      if (!rules[subclass.class]) return;
      byClass.set(subclass.class, [...(byClass.get(subclass.class) || []), subclass]);
    });
    byClass.forEach((list, classId) => {
      const classRule = rules[classId];
      const original = { subclasses: classRule.subclasses, features: features?.[classId], textIds: [] };
      classRule.subclasses = [...classRule.subclasses, ...list.map(toSubclassRules)];
      if (canRender && features && typeof original.features === "string") features[classId] = insertSubclassSections(original.features, classId, list);
      if (canRender && tabletop) {
        if (!tabletop[classId]) tabletop[classId] = { tabletop: {}, summaries: {} };
        const text = tabletop[classId];
        if (!text.tabletop) text.tabletop = {};
        if (!text.summaries) text.summaries = {};
        list.forEach(subclass => subclass.features.filter(feature => feature.name).forEach(feature => {
          const id = subclassFeatureId(subclass, feature);
          const context = contextForSubclass(subclass, null);
          text.tabletop[id] = tabletopBlockHtml(id, feature, feature.text, context);
          if (feature.summary) text.summaries[id] = tabletopBlockHtml(id, feature, feature.summary, context);
          original.textIds.push(id);
        }));
      }
      appliedSubclassClasses.set(classId, original);
    });
  }

  /**
   * 跑團顯示子職能力的說明或摘要（action-panel.js 讀 classTabletopText 時遇到 data-user-text）：
   * 給予選的值填入這項能力選的值，{感知} 這類名稱數值填空（角色目前的數值）；回傳純文字（清單項目以 ActionPanel.LIST_BULLET 開頭，段落換行）。
   */
  // 選項清單（4c）：說明後面接生效的選項。總覽（overview: true，一句話提醒）：單選組接選項說明（標題由 getSubclassFeatureLabel 接選項名稱），
  // 從清單選 N 項只接名稱；按鈕說明：「已選：」清單列出每個選項的名稱與說明。
  function renderUserFeatureTabletopText(featureId, text, { overview = false } = {}) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    const picks = subclassPicks[featureId] || {};
    const context = userFeatureTextContext(featureId);
    const values = getUserTextValues(context);
    const filled = substituteUserText(fillGrantNames(String(text ?? ""), found?.feature.grants, [picks]), values, context);
    const bullet = globalScope.ActionPanel.LIST_BULLET;
    const lines = textBlocks(filled).filter(block => block.kind !== "spacer").map(block => `${block.kind === "item" ? bullet : ""}${plainInline(block.text)}`);
    const chosen = getEffectiveFeatureOptions(found, featureId);
    if (chosen.length) {
      if (overview && found.feature.optionSet.mode === "single") lines.push(plainTextOf(optionFillText(chosen[0].item, values, context)));
      else if (overview) lines.push(`已選：${chosen.map(entry => entry.item.name).join("、")}。`);
      else lines.push("", "已選：", ...chosen.map(entry => `${bullet}${entry.item.name}：${plainTextOf(optionFillText(entry.item, values, context))}`));
    }
    return lines.join("\n");
  }

  /** 跑團提示的標題：自創主職或自訂子職能力的單選組選了選項時，將選項名稱接在能力名稱後。 */
  function getSubclassFeatureLabel(featureId) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (found?.feature.optionSet?.mode !== "single") return null;
    const [chosen] = getEffectiveFeatureOptions(found, featureId);
    return chosen ? `${found.feature.name}（${chosen.item.name}）` : null;
  }

  /**
   * 休息視窗的選項（tabletop-rest.js 的 getRestOptionGroups 讀）：已取得、可以換的單選組，「短休或長休後」兩種休息都列（when: either），
   * 「長休後」只在長休列；說明填目前的數值。[{ key: 能力 ID, when, type: "userOptions", label, choices: [{ id, checked, label, detail }] }]
   */
  function getRestOptionGroups() {
    if (typeof document === "undefined") return [];
    return [...activeUserClassFeatures(), ...activeSubclassFeatures()].flatMap(({ record, subclass, feature, id, classId, level }) => {
      const set = feature.optionSet;
      if (feature.armorMode || set?.mode !== "single" || set.changeOn === "never") return [];
      const owner = record || subclass;
      const optionState = subclassOptionState(owner, feature, id, level);
      const context = subclassNameContext(classId, owner.table, level);
      const values = getUserTextValues(context);
      return [{ key: id, when: set.changeOn === "longRest" ? "longRest" : "either", type: "userOptions",
        label: `等級 ${feature.level}：${feature.name}（${record?.name || subclass.shortName + "子職"}）`,
        choices: optionState.items.map(({ item, id: optionId }) => ({ id: optionId, checked: optionState.effective.includes(optionId), label: item.name,
          detail: plainTextOf(optionFillText(item, values, context)) })) }];
    });
  }

  /** 休息時換選項（tabletop-rest.js 的 commitRest 檢查過後呼叫）：ids 是這項能力要勾的選項（0～1 個）。 */
  function setRestOptionChoice(featureId, ids) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (!found?.feature.optionSet || found.feature.armorMode) return false;
    const picks = { ...(subclassPicks[featureId] || {}) };
    if (ids.length) picks.options = [...ids];
    else delete picks.options;
    if (Object.keys(picks).length) subclassPicks[featureId] = picks;
    else delete subclassPicks[featureId];
    afterSubclassChoiceChange(null, found.feature);
    return true;
  }

  // ── 子職能力的玩家選（角色資料 __userContentPicks：{ 能力 ID: { saves|languages|resistances|advantage|mastery: [值…], options: [選項 ID…] } }） ──
  // 存的是每一格選的值（空字串是那一格還沒選），作品改了或刪了照樣保留（作品回來就恢復；14.7 多出來的值保留並標示）。
  // options（4c）是選項清單勾的選項 ID（<能力 ID>-o<n>，照勾選先後，沒有空字串）。
  let subclassPicks = {};
  // 選項庫的每一次（21.37）也存在這裡：鍵是選取 ID（<庫 ID>-o<n>，第 2 次起接 @k），值有給予法術的 spell<n>、spellAbility 與備註 note（≤20 字）。
  const CONTENT_PICK_KEYS = Object.freeze([...PICK_KEYS, "mastery", "options", "note", "feat"]);
  const CONTENT_PICKS_MAX = 300;
  const CONTENT_PICK_ID_PATTERN = /^(?:user-cl-[a-z0-9]{8}-f[1-9][0-9]{0,2}|user-(?:sc|race)-[a-z0-9]{8}-[ft][1-9][0-9]{0,2}|user-ol-[a-z0-9]{8}-o[1-9][0-9]{0,2}(?:@(?:[2-9]|[1-2][0-9]|30))?)$/u;
  const contentPickSlotLimit = key => isSpellPickKey(key) || key === "note" || key === "feat" ? 1
    : key === "mastery" ? PROFICIENCY_GRANT_MAX : key === "options" ? SUBCLASS_LIMITS.learnOptions[1] : pickSlotLimit(key);
  // 存檔認得的鍵：豁免等給予、武器精通、選項清單，加上給予法術的 spell<n> 與 spellAbility（5b）。
  const isContentPickKey = key => CONTENT_PICK_KEYS.includes(key) || isSpellPickKey(key);
  // 選項 ID 要是這項能力的（能力 ID 只有小寫英數與 -，已由 CONTENT_PICK_ID_PATTERN 檢查）。
  const isOptionIdOf = (featureId, value) => typeof value === "string" && value.startsWith(`${featureId}-o`)
    && /^[1-9][0-9]{0,2}$/u.test(value.slice(featureId.length + 2));
  // UID 與物品欄存檔格式一致；匯入時只檢查形狀，作品、選項或物品暫缺時仍保留。
  const isArmorModePick = (id, pick) => typeof id === "string" && USER_CLASS_FEATURE_ID_PATTERN.test(id) && onlyKeys(pick, ["uid", "optionId"])
    && typeof pick.uid === "string" && /^[A-Za-z0-9_-]{1,24}$/u.test(pick.uid) && isOptionIdOf(id, pick.optionId);

  /** 存檔用（autosave、JSON、分享）：只寫有選值的。 */
  function getContentPicksState() {
    const result = {};
    Object.entries(subclassPicks).forEach(([id, picks]) => {
      const entry = {};
      Object.keys(picks || {}).filter(isContentPickKey).forEach(key => {
        const list = Array.isArray(picks?.[key]) ? [...picks[key]] : [];
        while (list.length && !list[list.length - 1]) list.pop();
        if (list.some(Boolean)) entry[key] = list;
      });
      if (isArmorModePick(id, picks?.armorMode)) entry.armorMode = { ...picks.armorMode };
      if (Object.keys(entry).length) result[id] = entry;
    });
    return copyState(result);
  }

  /** 套用角色資料（applyStateObject）：沒有這個欄位時清空。格式已由 isValidPickState 檢查過。 */
  function setContentPicksState(value) {
    subclassPicks = isPlainObject(value) ? copyState(value) : {};
    invalidateGrants();
  }

  /** 匯入檢查：__userContentPicks 的形狀（能力 ID、項目、格數、字串、不重複）；不合格整份拒絕。 */
  function isValidContentPicks(value) {
    if (value === undefined) return true;
    if (!isPlainObject(value)) return false;
    const entries = Object.entries(value);
    if (entries.length > CONTENT_PICKS_MAX) return false;
    return entries.every(([id, picks]) => isPlainObject(picks)
      && (USER_CLASS_OPTION_ID_PATTERN.test(id) ? onlyKeys(picks, ["feat", "spell1", "spell2"])
        && (!picks.spell1?.[0] || picks.spell1[0] !== picks.spell2?.[0]) : CONTENT_PICK_ID_PATTERN.test(id))
      && Object.entries(picks).every(([key, list]) => key === "armorMode" ? isArmorModePick(id, list)
        : isContentPickKey(key) && Array.isArray(list) && list.length <= contentPickSlotLimit(key)
        && list.every(item => typeof item === "string" && item.length <= 80) && new Set(list.filter(Boolean)).size === list.filter(Boolean).length
        && (key !== "feat" || (isClassPickSource(id) && list.every(item => !TEXT_CONTROL_CHARS.test(item))))
        && (key !== "options" || list.every(item => isOptionIdOf(id, item)))
        && (key !== "note" || list.every(item => item.length <= OPTION_LIBRARY_LIMITS.note && !TEXT_CONTROL_CHARS.test(item)))));
  }

  // 一項能力的玩家選：[{ key, label, count, options: [{ value, label }] }]（豁免、語言、抗性、優勢；武器精通另外算）。
  function subclassPickGroups(feature) {
    return PICK_KEYS.filter(key => isPickGrant(feature.grants?.[key])).map(key => ({
      key, label: PICK_LABELS[key], count: feature.grants[key].choose,
      options: pickOptions(feature.grants, key).map(value => ({ value, label: grantValueLabel(key, value) }))
    }));
  }
  const masteryWeaponOptions = () => (globalScope.getUserFeatMasteryWeapons?.() || []).map(weapon => ({ value: weapon.名稱, label: `${globalScope.formatEquipmentName?.(weapon.名稱) ?? weapon.名稱}（${weapon.精通}）` }));

  // 目前職業、等級已取得的自訂子職能力（兼職預備：經 getCharacterClassEntries，看職業等級）：[{ subclass, feature, id, classId, level（職業等級） }]。
  function activeSubclassFeatures() {
    return (globalScope.getCharacterClassEntries?.() || []).flatMap(entry => {
      const subclass = subclassById(entry.subclassId);
      if (!subclass || subclass.class !== entry.classId) return [];
      return sortedSubclassFeatures(subclass).filter(feature => feature.name && feature.level <= entry.level)
        .map(feature => ({ subclass, feature, id: subclassFeatureId(subclass, feature), classId: entry.classId, level: entry.level }));
    });
  }

  // 主職能力看其擁有者的職業等級，與是否起始職、其他職業等級及子職選擇無關。
  function activeUserClassFeatures(classEntries = globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || []) {
    return classEntries.flatMap(({ classId, level, missing }) => {
      const record = !missing && classById(classId);
      return record ? sortedSubclassFeatures(record).filter(feature => feature.level <= level)
        .map(feature => ({ record, feature, id: subclassFeatureId(record, feature), classId, level })) : [];
    });
  }

  function getActiveClassSpellbooks(state) {
    return activeUserClassFeatures(globalScope.getCharacterCasterEntries?.(state, { blank: 0 }) || [])
      .filter(({ feature }) => feature.spellbook)
      .map(({ feature, id, classId, level }) => ({ id, classId, level, ...feature.spellbook }));
  }

  // 單選組的後續選擇沿用專長格與給予法術，依選項永久 ID 保存，切換時只啟用目前的分支。
  function classOptionChoiceSource({ record, feature, id, level }, picks = subclassPicks) {
    if (feature.optionSet?.mode !== "single" || feature.armorMode || level < feature.level) return null;
    const selected = subclassOptionState(record, feature, id, level, picks[id]?.options || []);
    const option = effectiveSubclassOptions(selected)[0];
    const choice = option?.item.playerChoice;
    if (!choice) return null;
    const grant = choice.kind === "style" ? { feat: "style" } : {
      spells: [1, 2].map(n => ({ n, pick: { ring: 0, classes: [choice.list] }, use: "prepared" }))
    };
    return { id: option.id, feature: { name: option.item.name, level: feature.level, ...grant } };
  }

  function classChoiceSources(entries, picks = subclassPicks) {
    return entries.flatMap(entry => {
      const choice = classOptionChoiceSource(entry, picks);
      return choice ? [entry, { ...entry, ...choice }] : [entry];
    });
  }

  function getClassFeatSlots(classId, level) {
    return classChoiceSources(activeUserClassFeatures([{ classId, level }])).filter(({ feature }) => feature.feat)
      .map(({ feature, id }) => ({ key: id, label: feature.name, type: feature.feat, level: feature.level }));
  }

  function getClassFeatSelection(featureId) {
    return isClassPickSource(featureId) ? subclassPicks[featureId]?.feat?.[0] || "" : "";
  }

  function setClassFeatSelection(featureId, featId) {
    if (globalScope.SHARE_MODE === true || typeof featId !== "string") return false;
    const entry = classChoiceSources(activeUserClassFeatures()).find(item => item.id === featureId && item.feature.feat);
    if (!entry || (featId && globalScope.getFeatRules?.(featId)?.type !== entry.feature.feat)) return false;
    const picks = { ...subclassPicks[featureId] };
    if (featId) picks.feat = [featId];
    else delete picks.feat;
    if (Object.keys(picks).length) subclassPicks[featureId] = picks;
    else delete subclassPicks[featureId];
    invalidateGrants();
    return true;
  }

  // 作品定義與啟用角色分開。對手的法術或生物也能給予角色狀態。
  let workStateCache;
  function workStates() {
    if (workStateCache?.library === session.state) return workStateCache.entries;
    const entries = new Map();
    for (const kind of KINDS) {
      for (const work of session.state[kind] || []) {
        if (!work.workState) continue;
        const workId = itemId(kind, work);
        const id = `ws:${workId}`;
        const name = itemName(kind, work);
        const definition = toToggleStateDefinition(id, work.workState, { kind: "user-work", workId, name }, {}, name);
        definition.hideWhenInactive = true;
        entries.set(id, { definition, effects: work.workState.grants || {}, source: { id: workId, kind: "work", label: name } });
      }
    }
    workStateCache = { library: session.state, entries };
    return entries;
  }

  function getWorkStateEffectSources(ids) {
    const entries = workStates();
    return ids.flatMap(id => {
      const entry = entries.get(id);
      return entry ? [{ source: entry.source, effects: entry.effects, state: id, picks: {}, masteries: [] }] : [];
    });
  }

  function getToggleStateLabel(id) {
    if (typeof id === "string" && id.startsWith("ws:")) return workStates().get(id)?.definition.activeLabel || "狀態中";
    if (Object.hasOwn(BUILTIN_TOGGLE_STATES, id)) return BUILTIN_TOGGLE_STATES[id].label;
    const match = RACE_TRAIT_ID_PATTERN.exec(String(id));
    const definition = (findClassFeature(id) || findSubclassFeature(id))?.feature.state || session.state.feats.find(feat => feat.id === id)?.state
      || (match && raceById(match[1])?.traits.find(trait => trait.n === Number(match[2]))?.state);
    return definition ? `${definition.label}中` : "狀態中";
  }

  function toToggleStateDefinition(id, definition, owner, start, summary) {
    return { id, label: definition.label, activeLabel: `${definition.label}中`, owner, start, endsOn: definition.endsOn || [],
      keepOnLongRest: definition.keepOnLongRest === true, blocksCasting: definition.blocksCasting === true, endsConcentration: definition.blocksCasting === true, summary };
  }

  function getStateDefinitions() {
    const active = [...activeSubclassFeatures(), ...activeUserClassFeatures()].filter(({ feature }) => feature.state);
    const definitions = active.map(({ subclass, record, feature, id, classId, level }) => {
      const work = record || subclass;
      const definition = feature.state;
      const use = definition.start?.use;
      const target = subclassActionTarget(work, feature, use);
      const start = target ? { resource: target.key, resourceLabel: target.label, cost: use.cost || 1 } : {};
      const hp = definition.temporaryHp;
      if (hp) start.temporaryHp = hp.kind === "fixed" ? hp.value
        : (hp.kind === "classLevel" ? level : globalScope.getCharacterTotalLevel?.() || level) * (hp.multiplier || 1);
      const context = subclassNameContext(classId, work.table, level);
      const text = fillGrantNames(feature.summary || feature.text, feature.grants, [subclassPicks[id] || {}]);
      const summary = textBlocks(substituteUserText(text, getUserTextValues(context), context))
        .filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");
      return toToggleStateDefinition(id, definition, { kind: record ? "user-class" : "user-subclass", classId, featureId: id }, start, summary);
    });
    for (const { race, trait, id } of activeRaceTraits()) {
      if (!trait.state) continue;
      const definition = trait.state;
      const start = definition.start ? { resource: `${id}-r`, resourceLabel: trait.resource.label || trait.name, cost: 1 } : {};
      const values = getUserTextValues();
      const hp = definition.temporaryHp;
      if (hp) start.temporaryHp = hp.kind === "fixed" ? hp.value : values.等級 * (hp.multiplier || 1);
      const text = substituteUserText(fillGrantNames(trait.summary || trait.text, trait.grants, [subclassPicks[id] || {}]), values);
      const summary = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");
      definitions.push(toToggleStateDefinition(id, definition, { kind: "user-race", raceId: race.id, featureId: id }, start, summary));
    }
    const feats = session.state.feats.filter(feat => feat.state);
    const usage = (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable);
    for (const feat of feats) {
      const entries = usage.filter(entry => entry.value === feat.id);
      if (!entries.length) continue;
      const picks = entries.map(entry => globalScope.getUserFeatRowChoice?.(entry.row)?.picks || {});
      const definition = feat.state;
      const start = definition.start ? { resource: `${feat.id}-r`, resourceLabel: feat.resource.label || feat.name, cost: 1 } : {};
      const values = getUserTextValues();
      const hp = definition.temporaryHp;
      if (hp) start.temporaryHp = hp.kind === "fixed" ? hp.value : values.等級 * (hp.multiplier || 1);
      const summary = feat.effects.map(effect => effectPlain({
        text: substituteUserText(fillFeatGrants(feat, effect.summary || effect.text, picks), values)
      })).join("\n");
      definitions.push(toToggleStateDefinition(feat.id, definition, { kind: "user-feat", featId: feat.id }, start, summary));
    }
    return [...definitions, ...Array.from(workStates().values(), entry => entry.definition)];
  }

  const matchingStateHint = (hint, panel) => hint?.panels.includes(panel)
    && (!hint.while || globalScope.TabletopMode?.isStateActive?.(hint.while));

  // ── 子職能力的選項清單（4c，規劃 21.19）：角色勾的選項 ID 存在 __userContentPicks[能力 ID].options（照勾選先後） ──
  const subclassOptionId = (featureId, item) => `${featureId}-o${item.n}`;
  function userFeatureOptionRules(feature, featureId) {
    const set = feature.optionSet;
    return set && !feature.armorMode ? { userOptionSet: { mode: set.mode, ...(set.changeOn ? { changeOn: set.changeOn } : {}),
      items: set.items.map(item => ({ id: subclassOptionId(featureId, item), name: item.name })) } } : {};
  }
  /**
   * 一項能力的選項狀態（level 是職業等級）：count 能選幾項；stored 存檔裡的值（照勾選先後）；valid 還在清單上的；
   * effective 生效的（valid 的前 count 個）；over 超過數量的；missing 找不到的（選項被刪、整份清單被拿掉）。
   */
  function subclassOptionState(owner, feature, featureId, level, stored = subclassPicks[featureId]?.options || []) {
    const set = feature.armorMode ? null : feature.optionSet || null;
    const items = set ? set.items.map(item => ({ item, id: subclassOptionId(featureId, item) })) : [];
    const known = new Set(items.map(entry => entry.id));
    const count = set ? optionSetCount(set, owner.table, Math.max(level || 0, feature.level)) : 0;
    const valid = stored.filter(id => known.has(id));
    return { set, items, stored, count, valid, effective: valid.slice(0, count), over: valid.slice(count), missing: stored.filter(id => !known.has(id)) };
  }
  // 生效的選項（照清單順序）：[{ item, id }]。
  const effectiveSubclassOptions = optionState => optionState.items.filter(entry => optionState.effective.includes(entry.id));
  function getEffectiveFeatureOptions(found, id) {
    if (!found?.feature.optionSet) return [];
    const { record, subclass, feature } = found;
    const classId = record?.id || subclass.class;
    const entry = (globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || [])
      .find(item => !item.missing && item.classId === classId && (!subclass || item.subclassId === subclass.id));
    return entry && entry.level >= feature.level
      ? effectiveSubclassOptions(subclassOptionState(record || subclass, feature, id, entry.level)) : [];
  }

  function getCraftingFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.crafting).map(({ record, feature, id, classId, level }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.crafting,
      ...(feature.alchemy ? { alchemy: { ...feature.alchemy } } : {}),
      options: effectiveSubclassOptions(subclassOptionState(record, feature, id, level))
        .filter(({ item }) => item.template)
        .map(({ item, id: optionId }) => {
          const template = { ...item.template };
          const available = template.kind === "gear" ? isFixedCraftingGear(globalScope.Inventory?.getCatalogItem?.(template.id))
            : classEquipmentRuleIsFixed(globalScope.MagicItemCatalog?.get?.(template.id));
          return { optionId, name: item.name, template, templateName: getClassEquipmentItemLabel(template), available };
        })
    }));
  }

  function getChargeConversionFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.chargeConversion).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.chargeConversion
    }));
  }

  function getSpellStorageFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.spellStorage).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.spellStorage
    }));
  }

  function getDyingRescueFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.dyingRescue).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...feature.dyingRescue
    }));
  }

  function getClassEntityFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.deployable).map(({ record, feature, id, classId }) => ({
      classId, className: record.name, featureId: id, featureName: feature.name, ...copyState(feature.deployable)
    }));
  }

  function getTransformationFeatures() {
    return [...activeUserClassFeatures(), ...activeSubclassFeatures()].flatMap(({ feature, id }) =>
      feature.transformation ? [{ featureId: id, name: feature.name, ...copyState(feature.transformation) }] : []);
  }

  function getTransformationTargets() {
    return [...(session.state.classes || []), ...(session.state.subclasses || [])].flatMap(record => record.features
      .filter(feature => feature.transformation)
      .map(feature => [subclassFeatureId(record, feature), `${record.name}・${feature.name}`]));
  }

  function getArmorModeFeatures() {
    return activeUserClassFeatures().filter(({ feature }) => feature.armorMode).map(({ record, feature, id, classId, level }) => {
      const context = subclassNameContext(classId, record.table, level);
      const values = typeof document === "undefined" ? null : getUserTextValues(context);
      return { classId, className: record.name, featureId: id, featureName: feature.name, target: feature.armorMode.target,
        changeOn: feature.optionSet.changeOn, modes: feature.optionSet.items.map(item => ({
          id: subclassOptionId(id, item), name: item.name, detail: plainTextOf(optionFillText(item, values, context)),
          effects: item.grants ? [grantsText(item.grants, [], { compact: true })].filter(Boolean) : []
        })) };
    });
  }

  function getArmorModeChoice(featureId) {
    const pick = subclassPicks[featureId]?.armorMode;
    return isArmorModePick(featureId, pick) ? { ...pick } : null;
  }

  function isArmorModeBoundUid(uid) {
    return typeof uid === "string" && Object.keys(subclassPicks).some(id => getArmorModeChoice(id)?.uid === uid);
  }

  const eligibleArmorModeArmor = ({ classId, feature }) => feature.armorMode
    ? globalScope.Inventory?.getArmorModeTarget?.(feature.armorMode.target, classId) || null : null;
  const armorModeOption = ({ id, feature }, optionId) => feature.armorMode
    ? feature.optionSet.items.find(item => subclassOptionId(id, item) === optionId) : undefined;
  const armorModeWearing = (wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.()) => !wildShape || wildShape.armor === true;

  function setArmorModeChoice(featureId, uid, optionId, { restKind = "" } = {}) {
    if (writesLocked || globalScope.SHARE_MODE === true || !isArmorModePick(featureId, { uid, optionId })
      || !["", "shortRest", "longRest"].includes(restKind) || !armorModeWearing()) return false;
    const entry = activeUserClassFeatures().find(item => item.id === featureId);
    if (!entry || !armorModeOption(entry, optionId) || eligibleArmorModeArmor(entry)?.uid !== uid) return false;
    const current = getArmorModeChoice(featureId);
    if (current?.uid === uid && current.optionId === optionId) return true;
    const when = entry.feature.optionSet.changeOn;
    if (current && (when === "never" || !restKind || (when === "longRest" && restKind !== "longRest"))) return false;
    subclassPicks[featureId] = { ...subclassPicks[featureId], armorMode: { uid, optionId } };
    invalidateGrants();
    return true;
  }

  function getActiveArmorModeEffectSources({ wildShape } = {}) {
    if (!armorModeWearing(wildShape)) return [];
    return activeUserClassFeatures().flatMap(entry => {
      const { id, classId, feature } = entry;
      if (!feature.armorMode) return [];
      const pick = getArmorModeChoice(id);
      if (!pick || eligibleArmorModeArmor(entry)?.uid !== pick.uid) return [];
      const item = armorModeOption(entry, pick.optionId);
      if (!item?.grants) return [];
      return [{ source: { kind: "option", classId, id: pick.optionId, label: feature.name + "・" + item.name },
        effects: resolveGrants(item.grants), picks: {}, masteries: [] }];
    });
  }

  function optionEffectSources(owner, feature, id, level, kind, classId) {
    return effectiveSubclassOptions(subclassOptionState(owner, feature, id, level)).filter(entry => entry.item.grants).map(({ item, id: optionId }) => ({
      source: { kind, id: optionId, label: feature.name + "・" + item.name, ...(classId ? { classId } : {}) },
      effects: resolveGrants(item.grants, {}), picks: {}, masteries: []
    }));
  }

  // 職業頁那行灰字：「選 1 項・短休或長休後可以換」「選 4 項（已選 3／4）・升級時可以換」。回傳 [前段, 粗體, 後段]。
  function optionLeadParts(optionState) {
    const { set, count, valid } = optionState;
    if (set.mode === "learn") return [`選 ${count} 項（已選 ${valid.length}／${count}）・`, "升級時", "可以換"];
    if (set.changeOn === "never") return ["選 1 項・", "選了就固定", ""];
    return ["選 1 項・", set.changeOn === "longRest" ? "長休後" : "短休或長休後", "可以換"];
  }
  // 選項說明的數值填空（跑團填數字；context 省略時是角色卡的文字版）。
  const optionFillText = (item, values, context) => values
    ? substituteUserText(fillGrantNames(item.text, item.grants, []), values, context)
    : describeUserText(fillGrantNames(item.text, item.grants, []), context);
  const plainTextOf = text => textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");

  let subclassGrantCache = null;
  let subclassStateGrantCache = null;

  function featureGrantSource(grants, source) {
    const stored = subclassPicks[source.id] || {};
    const picks = cleanPicks(grants, stored);
    const masteries = (Array.isArray(stored.mastery) ? stored.mastery : []).slice(0, grants.weaponMastery || 0).filter(Boolean);
    return { source, effects: resolveGrants(grants, picks), picks, masteries };
  }

  /**
   * 自訂子職與自創主職能力的給予，由 character-rules.js 的 getActiveEffectSources() 彙總。
   * 給予與選項依各自的職業等級生效；主職能力是 class，主職選項是 option，子職兩者皆為 subclass。
   */
  function getActiveSubclassEffectSources({ includeStates = false } = {}) {
    const cached = includeStates ? subclassStateGrantCache : subclassGrantCache;
    if (cached) return cached;
    if (!(session.state.subclasses || []).length && !session.state.classes.length) return [];
    // 能力自己的給予，接著是生效選項的給予（4c：選了才生效；來源 id 是選項 ID，名稱「能力名稱・選項名稱」）。
    const entries = activeSubclassFeatures().flatMap(({ subclass, feature, id, level }) => {
      const sources = includeStates ? stateEffectSources(feature, { kind: "subclass", id, label: feature.name, classId: subclass.class }) : [];
      if (feature.grants) sources.push(featureGrantSource(feature.grants, { kind: "subclass", id, label: feature.name }));
      if (feature.optionSet) sources.push(...optionEffectSources(subclass, feature, id, level, "subclass"));
      return sources;
    });
    activeUserClassFeatures().forEach(({ record, feature, id, level, classId }) => {
      const source = { kind: "class", id, label: feature.name, classId };
      if (includeStates) entries.push(...stateEffectSources(feature, source));
      if (feature.grants) entries.push(featureGrantSource(feature.grants, source));
      if (feature.optionSet) entries.push(...optionEffectSources(record, feature, id, level, "option", classId));
    });
    if (includeStates) subclassStateGrantCache = entries;
    else subclassGrantCache = entries;
    Promise.resolve().then(() => {
      subclassGrantCache = null;
      subclassStateGrantCache = null;
    });
    return entries;
  }

  /**
   * 自訂專長每項效果的跑團提示（tabletop-mode.js、tabletop-actions.js 讀）：選了而且可用的自訂專長，效果的 hint 含這一頁時一筆
   * { label: 效果名稱, detail, group? }；文字是摘要（沒有時整段說明），給予選的值與 {感知} 這類名稱數值填空（目前的值）。
   * 同一個專長拿兩次只列一次（給予選的值合在一起）。
   */
  function getUserFeatHintEntries(panel) {
    if (typeof document === "undefined") return [];
    // 自訂魔能祈喚的跑團提示（4d）接在自訂專長後面，自訂物品（6a）再接在後面。
    return [...featHintEntries(panel), ...getClassOptionHintEntries(panel), ...getUserItemHintEntries(panel)];
  }
  function featHintEntries(panel) {
    if (!session.state.feats.some(feat => feat.effects.some(effect => effect.hint))) return [];
    const byId = new Map(session.state.feats.map(feat => [feat.id, feat]));
    const picksByFeat = new Map();
    (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable && byId.has(entry.value)).forEach(entry => {
      const picked = globalScope.getUserFeatRowChoice?.(entry.row) || { picks: {} };
      picksByFeat.set(entry.value, [...(picksByFeat.get(entry.value) || []), picked.picks || {}]);
    });
    const values = getUserTextValues();
    return [...picksByFeat.entries()].flatMap(([featId, picksList]) => {
      const feat = byId.get(featId);
      return feat.effects.filter(effect => matchingStateHint(effect.hint, panel)).map(effect => {
        const text = substituteUserText(fillGrantNames(effect.summary || effect.text, feat.grants, picksList), values);
        const detail = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");
        return { label: effect.name, detail, ...(effect.hint.group ? { group: effect.hint.group } : {}) };
      });
    });
  }

  // 一格下拉的值不在清單上時補一個標示的選項（同專長方框）。
  function setPickSelectOptions(select, options, value, staleSuffix) {
    select.replaceChildren(new Option("請選擇", ""), ...options.map(option => new Option(option.label, option.value)));
    if (value && !options.some(option => option.value === value)) {
      const known = options.find(option => option.value === value);
      const label = known?.label || ABILITY_LABELS[value] || globalScope.getDamageTypeLabel?.(value)
        || languageOptions().find(option => option.value === value)?.label || (CLASS_OPTION_SPELL_ID_PATTERN.test(value) && globalScope.SpellCatalog?.getSpell?.(value) ? grantedSpellName(value) : "")
        || (isUserSpellId(value) ? "找不到的自創法術" : value);
      const stale = new Option(`${label}${staleSuffix}`, value);
      stale.dataset.restoredUnknown = "true";
      stale.dataset.keepLabel = "true";
      select.add(stale);
    }
    select.value = value || "";
  }

  // 改了某一格：存回 subclassPicks，重畫這段的說明，重算給予（豁免自動勾、精通、提醒）並存檔。
  function onSubclassPickChange(section, featureId, key, index, value) {
    const picks = subclassPicks[featureId] = { ...(subclassPicks[featureId] || {}) };
    const list = Array.isArray(picks[key]) ? [...picks[key]] : [];
    while (list.length <= index) list.push("");
    list[index] = value;
    while (list.length && !list[list.length - 1]) list.pop();
    if (list.length) picks[key] = list;
    else delete picks[key];
    if (!Object.keys(picks).length) delete subclassPicks[featureId];
    afterSubclassChoiceChange(section);
  }

  // 勾了或取消一個選項（4c）：單選組只留這一個；從清單選 N 項照勾選先後加在後面（勾滿時其他沒勾的已停用）。
  function onSubclassOptionChange(section, featureId, optionId, checked, single) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (found?.feature.armorMode) return;
    const picks = { ...(subclassPicks[featureId] || {}) };
    let list = Array.isArray(picks.options) ? picks.options.filter(id => id !== optionId) : [];
    if (checked) list = single ? [optionId] : [...list, optionId];
    // 找不到的選項太多時（作品刪了很多項），先拿掉最早的那些，存檔照樣在上限內。
    const known = new Set((found?.feature.optionSet?.items || []).map(item => subclassOptionId(featureId, item)));
    while (list.length > SUBCLASS_LIMITS.learnOptions[1] && list.some(id => !known.has(id))) list.splice(list.findIndex(id => !known.has(id)), 1);
    if (list.length) picks.options = list;
    else delete picks.options;
    if (Object.keys(picks).length) subclassPicks[featureId] = picks;
    else delete subclassPicks[featureId];
    afterSubclassChoiceChange(section, found?.feature);
  }

  // 玩家選或選項改了：重畫這段（section 是 null 時重畫職業頁所有自訂子職段落），重算給予（豁免自動勾、精通、提醒）並存檔。
  function afterSubclassChoiceChange(section, changedFeature) {
    invalidateGrants();
    if (section) renderUserFeatureSection(section);
    else if (typeof document !== "undefined") document.querySelectorAll("#classFeatures section[data-user-feature], .class-features-extra section[data-user-feature], #raceFeatures section[data-user-feature]").forEach(renderUserFeatureSection);
    if (changedFeature?.optionSet?.items.some(item => item.playerChoice?.kind === "style")) globalScope.syncDerivedFeatRows?.();
    else globalScope.refreshFeatDerivedEffects?.();
    globalScope.updateWeaponMasteryBadges?.();
    globalScope.syncClassPickChoices?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.scheduleSaveAllFields?.();
    // 勾選框與下拉標 data-state-transient，跑團不會因為它們的 change 事件重畫：跑團開著時直接重畫（提示標題、抗性跟著換）。
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
  }

  // 職業頁上一段自訂子職能力：說明與「給予：」照目前選的值重畫，說明下方是玩家選的下拉（小型原生 select，同專長方框）。
  // 下拉標 data-state-transient（不進存檔，存檔讀 subclassPicks）；同一項的各格不能選重複的值。
  function renderUserFeatureSection(section) {
    const featureId = section.dataset.userFeature;
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (!found) return;
    const { feature } = found;
    const picks = subclassPicks[featureId] || {};
    const focusedId = section.contains(document.activeElement) ? document.activeElement.id : "";
    Array.from(section.children).filter(child => child.tagName !== "H3").forEach(child => child.remove());
    const context = found.record ? subclassNameContext(found.record.id, found.record.table, null) : contextForSubclass(found.subclass, null);
    appendSubclassFeatureBody(section, feature, picks, context, found.record || found.subclass || found.race, found.subclass ? "子職法術" : "給予法術");
    if (feature.transformation) globalScope.Transformation?.appendFeatureControls(section, featureId);
    globalScope.BestiaryViewer?.linkCreatureNames?.(section);
    if (found.record || found.subclass) appendSubclassOptions(section, found.record || found.subclass, feature, featureId, context);
    const spellLevel = found.record ? characterClassLevel(found.record.id) || 0 : undefined;
    const spellGroups = spellPickGroups(feature, picks, spellLevel)
      .filter(group => !group.hidden && (spellLevel === undefined || (group.minLevel || feature.level) <= spellLevel));
    const groups = [...subclassPickGroups(feature), ...spellGroups]
      .map(group => ({ ...group, staleSuffix: USER_PICK_STALE_SUFFIX.pick }));
    const masteryCount = feature.grants?.weaponMastery || 0;
    if (masteryCount || (picks.mastery || []).some(Boolean)) {
      groups.push({ key: "mastery", label: "武器精通", count: masteryCount, options: masteryWeaponOptions(), staleSuffix: USER_PICK_STALE_SUFFIX.mastery });
    }
    // 整項拿掉、但存檔裡還有選的值：照樣列出那一行（多出來的格），提醒改回。
    PICK_KEYS.filter(key => !groups.some(group => group.key === key) && (picks[key] || []).some(Boolean)).forEach(key => {
      groups.push({ key, label: PICK_LABELS[key], count: 0, options: [], staleSuffix: USER_PICK_STALE_SUFFIX.pick });
    });
    appendFeaturePickGroups(section, featureId, feature, groups, picks);
    const option = found.record && classOptionChoiceSource({ ...found, id: featureId, level: spellLevel });
    if (option?.feature.spells) {
      const selected = subclassPicks[option.id] || {};
      const choices = spellPickGroups(option.feature, selected).map(group => ({
        ...group, staleSuffix: USER_PICK_STALE_SUFFIX.pick,
        options: group.options.filter(item => item.value !== selected[group.key === "spell1" ? "spell2" : "spell1"]?.[0])
      }));
      appendFeaturePickGroups(section, option.id, option.feature, choices, selected);
    }
    if (focusedId) document.getElementById(focusedId)?.focus();
  }

  function appendFeaturePickGroups(section, featureId, feature, groups, picks) {
    if (!groups.length) return;
    const controls = element("div", "user-feat-controls user-subclass-picks");
    groups.forEach(group => {
      const stored = Array.isArray(picks[group.key]) ? picks[group.key] : [];
      const slots = Math.max(group.count, stored.length);
      if (!slots) return;
      const line = element("div", "user-feat-line");
      line.dataset.userFeatLine = group.key;
      const body = element("span", "user-feat-line__body");
      line.append(element("span", "user-feat-line__label", `${group.label}：`), body);
      const selects = [];
      for (let index = 0; index < slots; index += 1) {
        const value = stored[index] || "";
        const extra = index >= group.count;
        if (extra && !value) continue;
        const select = document.createElement("select");
        select.id = `${featureId}-pick-${group.key}-${index + 1}`;
        select.dataset.stateTransient = "true";
        select.dataset.userPickGroup = group.key;
        if (extra) {
          select.classList.add("user-feat-select--extra");
          select.dataset.userFeatExtra = "true";
        }
        select.setAttribute("aria-label", extra ? `${feature.name}的${group.label} 第 ${index + 1} 格（不再生效）`
          : group.count > 1 ? `${feature.name}的${group.label} ${index + 1}` : `${feature.name}的${group.label}`);
        setPickSelectOptions(select, group.options, value, group.staleSuffix);
        select.addEventListener("change", () => onSubclassPickChange(section, featureId, group.key, index, select.value));
        selects.push(select);
        body.appendChild(select);
        // 給予法術（5b）玩家選的法術：右邊一個「查看」（同專長列）。
        if (SPELL_PICK_GROUP_PATTERN.test(group.key)) {
          const view = element("button", "feat-choice-view", "查看");
          view.type = "button";
          const spell = globalScope.SpellCatalog?.getSpell?.(value);
          view.disabled = !spell;
          view.setAttribute("aria-label", spell ? `查看${grantedSpellName(value)}的法術詳情` : "請先選擇法術");
          view.addEventListener("click", () => { if (spell) globalScope.quickBuild?.openSpellDetail?.(spell, view); });
          body.appendChild(view);
        }
      }
      // 同一項的各格互斥：別格選了的值停用。
      selects.forEach(select => Array.from(select.options).forEach(option => {
        if (option.value) option.disabled = option.value !== select.value && selects.some(other => other !== select && other.value === option.value);
      }));
      if (selects.length) controls.appendChild(line);
    });
    if (!controls.childElementCount) return;
    section.appendChild(controls);
  }

  const MISSING_OPTION_TEXT = "這個選項已從子職刪除，不會生效。請改選其他選項，或取消勾選。";
  /**
   * 職業頁上這項能力的選項清單（4c；勾選框是 __userContentPicks 的鏡像，標 data-state-transient）：一行灰字（選幾項、什麼時候可以換），
   * 每個選項「☐ 名稱：說明」（有給予時下面一行「給予：…」，跟著能力的開關）。超過數量的標「超過數量・不生效」、
   * 找不到的保留勾著並說明；從清單選 N 項勾滿時其他沒勾的停用。
   */
  function appendSubclassOptions(section, owner, feature, featureId, context) {
    if (feature.armorMode) return;
    const isMain = isUserClassId(owner.id);
    const optionState = subclassOptionState(owner, feature, featureId, characterClassLevel(isMain ? owner.id : owner.class));
    const { set } = optionState;
    if (!set && !optionState.missing.length) return;
    const box = element("div", "user-subclass-options");
    if (set) {
      const [before, strong, after] = optionLeadParts(optionState);
      const lead = element("p", "user-subclass-options__lead", before);
      lead.append(element("strong", "", strong), document.createTextNode(after));
      box.appendChild(lead);
    }
    const list = element("ul", "class-rule-list user-subclass-options__list");
    const single = set?.mode === "single";
    const full = set?.mode === "learn" && optionState.valid.length >= optionState.count;
    const checkbox = (id, checked, labelText) => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = id;
      input.checked = checked;
      input.dataset.stateTransient = "true";
      input.dataset.userOption = featureId;
      input.setAttribute("aria-label", `${feature.name}：${labelText}`);
      input.addEventListener("change", () => onSubclassOptionChange(section, featureId, id, input.checked, single));
      return input;
    };
    optionState.missing.forEach(id => {
      const item = element("li", "user-subclass-option user-subclass-option--missing");
      const label = document.createElement("label");
      label.append(checkbox(id, true, "找不到的選項"), document.createTextNode(" 找不到的選項"));
      const missingText = isMain ? MISSING_OPTION_TEXT.replace("子職", "職業") : MISSING_OPTION_TEXT;
      item.append(label, document.createTextNode(`：${missingText}`));
      list.appendChild(item);
    });
    optionState.items.forEach(({ item: option, id }) => {
      const checked = optionState.valid.includes(id);
      const item = element("li", "user-subclass-option");
      const input = checkbox(id, checked, option.name);
      input.disabled = full && !checked;
      const label = document.createElement("label");
      label.append(input, document.createTextNode(` ${option.name}`));
      item.appendChild(label);
      if (optionState.over.includes(id)) item.appendChild(element("span", "user-subclass-option__tag", "超過數量・不生效"));
      item.appendChild(document.createTextNode("："));
      const blocks = textBlocks(optionFillText(option, null, context)).filter(block => block.kind !== "spacer");
      blocks.forEach((block, index) => {
        if (index) item.appendChild(document.createElement("br"));
        appendInline(item, `${block.kind === "item" ? "·" : ""}${block.text}`);
      });
      const grantLine = option.grants && !feature.hideGrantLine ? grantsText(option.grants, [], { compact: true }) : "";
      if (grantLine) item.appendChild(element("span", "user-subclass-option__grant", `給予：${grantLine}`));
      list.appendChild(item);
    });
    box.appendChild(list);
    if (optionState.over.length) {
      const names = optionState.items.filter(entry => optionState.over.includes(entry.id)).map(entry => `「${entry.item.name}」`).join("");
      box.appendChild(element("p", "user-subclass-options__warning",
        `⚠ 目前可選 ${optionState.count} 項，但已勾選 ${optionState.valid.length} 項。最後勾選的${names}不會生效，請取消其中 ${optionState.over.length} 項。`));
    }
    section.appendChild(box);
  }

  const MISSING_SUBCLASS_TEXT = "這台裝置的資料庫裡找不到這個角色選的自創子職。角色卡會保留這個選擇，但在找回之前不會生效（計算時當作沒有子職）。";

  /**
   * 職業頁畫好之後（class-features-ui.js 的 updateClassFeature）：自訂子職能力的段落換成目前選的值並加上玩家選的下拉；
   * 角色選的自訂子職找不到時，在「選擇子職」段落後面加一句說明。
   */
  // owner：兼職職業的容器（C3-a）傳 { classId, level, subclassId（存檔裡的子職原值） }；省略時是起始職業（#class、#level、#subclass）。
  function decorateSubclassFeatures(container, owner = null) {
    if (!container || typeof document === "undefined") return;
    container.querySelectorAll("section[data-user-feature]").forEach(renderUserFeatureSection);
    container.querySelectorAll(".user-subclass-missing-section").forEach(item => item.remove());
    const subclassId = owner ? owner.subclassId || "" : document.getElementById("subclass")?.value || "";
    const classId = owner ? owner.classId : document.getElementById("class")?.value || "";
    const rules = globalScope.getClassRules?.(classId);
    if (!rules || !isUserSubclassId(subclassId) || rules.subclasses.some(item => item.id === subclassId)) return;
    const level = owner ? owner.level : Number.parseInt(document.getElementById("level")?.value || "", 10) || 0;
    const entry = rules.features.find(feature => feature.type === "subclass");
    if (!entry || entry.level > level) return;
    const anchor = container.querySelector(`section[data-feature-id="${CSS.escape(entry.id)}"]`);
    if (!anchor) return;
    const note = document.createElement("section");
    note.className = `${classId}-feature class-feature-section user-subclass-missing-section`;
    note.dataset.featureLevel = String(entry.level);
    note.appendChild(element("p", "user-subclass-missing", `${MISSING_SUBCLASS_TEXT}如需找回，請在「自創房規資料庫」用「從 JSON 檔加入」，加入當初匯出的備份檔。`));
    anchor.after(note);
  }

  /**
   * 缺項提醒：目前已取得的自訂子職能力，玩家選的值還沒選完、不在清單、或多出來的那格還有值；武器精通沒選完。
   * 提醒寫「能力名稱（簡稱子職）：…」，前往職業頁那個下拉。
   */
  function featureOptionIssue(owner, feature, id, level, lead) {
    if (feature.armorMode) return null;
    const optionState = subclassOptionState(owner, feature, id, level);
    const optionTarget = optionId => ({ tab: "basic", selector: `#${CSS.escape(optionId)}`, focusSelector: `#${CSS.escape(optionId)}` });
    if (optionState.missing.length) return { ...optionTarget(optionState.missing[0]), message: `${lead}選的選項已不在清單，請重選。` };
    if (optionState.over.length) {
      return { ...optionTarget(optionState.over[optionState.over.length - 1]),
        message: `${lead}已勾選 ${optionState.valid.length} 項，超過目前可選的 ${optionState.count} 項，請取消 ${optionState.over.length} 項。` };
    }
    if (optionState.set && optionState.valid.length < optionState.count) {
      const next = optionState.items.find(entry => !optionState.valid.includes(entry.id));
      return { ...optionTarget(next.id), message: optionState.count > 1
        ? `${lead}選項尚未選完（${optionState.valid.length}/${optionState.count}）。` : `${lead}選項尚未選擇。` };
    }
    return null;
  }

  function featureGrantPickIssues(feature, id, lead) {
    if (!feature.grants) return [];
    const issues = [];
    const picks = subclassPicks[id] || {};
    const target = index => ({ tab: "basic", selector: `#${CSS.escape(`${id}-pick-${index}`)}`, focusSelector: `#${CSS.escape(`${id}-pick-${index}`)}` });
    const check = (key, label, count, options) => {
      const stored = Array.isArray(picks[key]) ? picks[key] : [];
      const values = stored.slice(0, count);
      const missingIndex = Array.from({ length: count }, (_, index) => index).find(index => !values[index]);
      const staleIndex = values.findIndex(value => value && !options.includes(value));
      if (staleIndex >= 0) issues.push({ ...target(`${key}-${staleIndex + 1}`), message: `${lead}選的${label}已不在清單，請重選。` });
      else if (missingIndex !== undefined) {
        const done = values.filter(Boolean).length;
        issues.push({ ...target(`${key}-${missingIndex + 1}`), message: count > 1 ? `${lead}${label}尚未選完（${done}/${count}）。` : `${lead}${label}尚未選擇。` });
      }
      stored.slice(count).forEach((value, offset) => {
        if (value) issues.push({ ...target(`${key}-${count + offset + 1}`), message: `${lead}${label}只選 ${count} 項，第 ${count + offset + 1} 格不再生效，請改回「請選擇」。` });
      });
    };
    subclassPickGroups(feature).forEach(group => check(group.key, group.label, group.count, group.options.map(option => option.value)));
    const masteryCount = feature.grants.weaponMastery || 0;
    if (masteryCount) check("mastery", "武器精通", masteryCount, masteryWeaponOptions().map(option => option.value));
    return issues;
  }

  function getSubclassPickIssues() {
    if (typeof document === "undefined") return [];
    return [...classChoiceSources(activeUserClassFeatures()), ...activeSubclassFeatures()].flatMap(({ record, subclass, feature, id, level }) => {
      const lead = `${feature.name}（${record?.name || subclass.shortName + "子職"}）：`;
      const optionIssue = featureOptionIssue(record || subclass, feature, id, level, lead);
      return [...(optionIssue ? [optionIssue] : []), ...spellPickIssues(id, feature, lead, level, record ? level : undefined),
        ...featureGrantPickIssues(feature, id, lead)];
    });
  }

  // ── 自訂子職的編輯視窗（「自創房規資料庫」總覽的子職組進來；入口只在總覽，21.6） ──

  const userSubclassClassIds = () => Object.keys(classStores().rules || {}).filter(id => subclassFeatureLevels(id).length);
  const subclassCountForClass = (classId, exceptId = "") => (session.state.subclasses || []).filter(subclass => subclass.class === classId && subclass.id !== exceptId).length;
  const subclassTextLength = subclass => subclass.features.reduce((total, feature) => total + feature.text.length, 0);

  async function commitSubclass(subclass, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.subclasses.some(work => work.id === subclass.id
        && stableJson(work) !== stableJson(subclass))) return { fail: { reason: "stale" } };
      const list = current.subclasses || [];
      const exists = list.some(item => item.id === subclass.id);
      const subclasses = remove ? list.filter(item => item.id !== subclass.id)
        : exists ? list.map(item => item.id === subclass.id ? subclass : item) : [...list, subclass];
      if (!remove && !exists && subclasses.length > ADD_LIMITS.subclasses) return { fail: { reason: "limit", kind: "subclasses", limit: ADD_LIMITS.subclasses, over: subclasses.length - ADD_LIMITS.subclasses } };
      if (!remove && !exists && subclasses.filter(item => item.class === subclass.class).length > SUBCLASS_LIMITS.perClass) {
        return { fail: { reason: "limit", kind: "subclasses", limit: SUBCLASS_LIMITS.perClass, perClass: true } };
      }
      return { next: { ...current, subclasses } };
    }, { expectedRevision });
    if (result.ok) {
      refreshSubclassSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 子職改了（新增、編輯、刪除、其他分頁）：子職選單、職業頁、規則與提醒重算。
  function refreshSubclassSheet({ classChanged = false } = {}) {
    if (typeof document === "undefined") return;
    if (classChanged) {
      globalScope.updateHitDieLabel?.();
      globalScope.syncHitDiceCountToLevel?.({ preserveCurrent: true });
      globalScope.syncClassSaveProficiencies?.();
      globalScope.syncClassToolRows?.();
      globalScope.refreshWeaponSelections?.();
      globalScope.MulticlassUI?.render?.();
    }
    globalScope.applySubclassChange?.();
    refreshSheet();
    globalScope.TabletopMode?.refresh?.();
  }

  const subclassInUse = subclassId => document.getElementById("subclass")?.value === subclassId;

  async function confirmSubclassDelete(subclass, trigger) {
    const restore = DELETE_RESTORE_TEXT;
    // 刪除後子職選單改回這個職業的預設子職（class-features-ui.js 的 syncSubclassOptions()）。
    const classRules = globalScope.getClassRules?.(subclass.class);
    const fallbackName = classRules?.subclasses?.find(item => item.id === classRules.defaultSubclass && item.id !== subclass.id)?.name;
    const message = subclassInUse(subclass.id)
      ? `目前角色正在使用「${subclass.name}」。刪除後，角色的子職會改回${fallbackName ? `「${fallbackName}」` : "未選擇"}，角色卡也無法再選用這個作品。${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創子職「${subclass.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function subclassWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return result.perClass ? `無法儲存：這個職業的自創子職已達上限（${SUBCLASS_LIMITS.perClass} 個），可能是在其他分頁新增的。`
      : `無法儲存：自創子職已達上限（${ADD_LIMITS.subclasses} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 「跑團提示」區塊（自訂專長的每項效果、子職的每項能力共用）：一句話摘要、顯示在哪幾頁、分組（只有總覽或技能才有分組）。
  /**
   * 指定法術的欄位（21.27 第 23 項）：顯示選的法術「迷蹤步　二環　［更換］」，按鈕開「選擇法術」視窗（spellbook.js 的 openSpellChooser：搜尋、環階篩選）。
   * 值放在隱藏的 input（.value 與 change 事件照下拉的用法）；allowEmpty 時多一個「不給法術」。錯誤訊息掛在按鈕上（button 有 attachFieldMessage）。
   */
  function spellChooserField(id, value, { allowEmpty = false, label = "法術", spells = null } = {}) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.id = id;
    input.value = value || "";
    input.dataset.stateTransient = "true";
    const root = element("span", "user-content-spell-picked");
    const name = element("span", "user-content-spell-picked__name");
    const ring = element("small", "user-content-spell-picked__ring");
    const button = element("button", "user-content-spell-picked__change");
    button.type = "button";
    button.id = `${id}-choose`;
    attachFieldMessage(button);
    const clear = allowEmpty ? element("button", "user-content-spell-picked__change user-content-spell-picked__clear", "不給法術") : null;
    if (clear) clear.type = "button";
    const render = () => {
      const spellId = input.value;
      const spell = spellId ? globalScope.SpellCatalog?.getSpell?.(spellId) : null;
      name.textContent = spellId ? grantedSpellName(spellId) : allowEmpty ? "不給法術" : "還沒選法術";
      ring.textContent = spell ? SPELL_LEVEL_LABELS[spell.level] || "" : "";
      button.textContent = spellId ? "更換" : "選擇法術";
      button.setAttribute("aria-label", spellId ? `更換${label}（目前：${name.textContent}）` : `選擇${label}`);
      if (clear) clear.hidden = !spellId;
      root.classList.toggle("is-empty", !spellId);
    };
    const set = spellId => {
      if (spellId === input.value) return;
      input.value = spellId;
      render();
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    button.addEventListener("click", async () => {
      const picked = await globalScope.Spellbook?.openSpellChooser?.({ title: `選擇${label}`, value: input.value, trigger: button,
        ...(typeof spells === "function" ? { spells: spells() } : {}) });
      if (picked) set(picked);
    });
    clear?.addEventListener("click", () => { set(""); button.focus(); });
    root.append(input, name, ring, button, ...(clear ? [clear] : []));
    render();
    return { root, input, button, message: fieldMessages.get(button), render };
  }

  /**
   * 「給予法術（選填）」區塊（5b；自訂專長、子職能力、種族特質共用）：施法屬性一行、每列一個法術（取得、法術［指定／玩家選］、玩家選的篩選、施放）、＋新增法術。
   * kind：feat｜subclass｜race（決定標題、預設、上限與說明）；value 是那一處現在的 spells／spellSeq／spellAbility；
   * minLevel() 是列的取得等級下限（子職能力、種族特質目前的等級）。read(flag) 回傳 { spells?, spellSeq?, spellAbility? }。
   */
  // poolBlocked：外面另有合計上限時（選項庫整個庫的給予法術 20 列）回傳停用的原因（空字串＝可以新增）；onRowsChange：列數改了時通知。
  function spellResourceChoices(localResources = []) {
    const choices = new Map();
    for (const target of localResources) choices.set(target.value.replace(/^c:/u, ""), { text: target.text, label: target.label || target.text, unit: target.points ? "點" : "次" });
    const put = (key, owner, label, points) => choices.set(key, { text: owner && owner !== label ? `${owner}・${label}` : label,
      label, unit: points ? "點" : "次" });
    const add = (record, owner) => {
      const resource = record?.resource;
      if (resource?.key && resource.kind !== "inspiration") put(resource.key, owner, resource.label || record.name || owner, resource.kind === "points");
    };
    for (const rules of Object.values(classStores().rules || {})) {
      rules.features.forEach(feature => add(feature, rules.name));
      rules.subclasses.forEach(subclass => subclass.features.forEach(feature => add(feature, subclass.name)));
    }
    for (const race of Object.values(globalScope.getAllRaceRules?.() || {})) race.traits.forEach(trait => add(trait, race.name));
    for (const [id, feat] of Object.entries(globalScope.getAllFeatRules?.() || {})) add(feat, globalScope.getFeatName?.(id) || id);
    for (const library of session.state.optionLibraries || []) if (library.resource) put(`${library.id}-r`, library.name, library.resource.label, library.resource.pool);
    for (const resource of globalScope.TabletopMode?.getCustomResources?.() || []) put(`personal:${resource.id}`, "角色自訂", resource.label);
    return choices;
  }

  const missingSpellResource = "找不到原本指定的資源。請確認來源作品是否已匯入，或重新選擇資源。";
  function spellResourceUnavailableMessage(key) {
    const label = spellResourceChoices().get(key)?.label;
    return label ? `角色目前沒有「${label}」，無法用這個方式施放。請確認是否已取得對應能力。` : missingSpellResource;
  }

  function spellPaymentText(row, holder, owner) {
    const key = row.resourceKey;
    // 專長說明在職業、種族掛上前就會產生，跨作品引用直接查本次載入的作品。
    const source = key.startsWith("user-") && key.endsWith("-r") ? key.slice(0, -2) : "";
    const local = key === "self" ? (owner?.options ? owner : holder)
      : key.startsWith("f:") ? owner?.features?.find(item => item.n === Number(key.slice(2)))
      : key.startsWith("t:") ? owner?.traits?.find(item => item.n === Number(key.slice(2)))
      : source && (findClassFeature(source)?.feature || findSubclassFeature(source)?.feature || session.state.feats.find(feat => feat.id === source));
    const target = local?.resource ? { label: local.resource.label || local.name, unit: local.resource.pool ? "點" : "次" }
      : spellResourceChoices().get(key);
    return target ? `每次消耗 ${row.resourceCost} ${target.unit}${target.label}` : "找不到原本指定的資源";
  }

  function spellPaymentFields(id, row, slots, getLocalResources = () => []) {
    const resource = selectInput(`${id}-resource`, row?.resourceKey ? [[row.resourceKey, "讀取資源中"]] : [], row?.resourceKey || "");
    resource.setAttribute("aria-label", "消耗哪種資源");
    attachFieldMessage(resource);
    const cost = numberInput(`${id}-resource-cost`, row?.resourceCost || 1, 1, 999);
    cost.setAttribute("aria-label", "每次消耗");
    attachFieldMessage(cost);
    const summary = element("p", "user-content-note user-spell-payment__summary");
    summary.setAttribute("aria-live", "polite");
    const { line } = compactLine("消耗哪種資源", resource, fieldMessages.get(resource),
      element("span", "user-content-choice-text", "每次消耗"), cost, fieldMessages.get(cost), summary);
    line.classList.add("user-spell-payment");
    let options;
    const describe = () => {
      const selected = options?.get(resource.value);
      const amount = Number(cost.value);
      summary.textContent = !resource.value ? "" : !selected ? missingSpellResource : !cost.value || !cost.validity.valid ? ""
        : `每次消耗 ${amount} ${selected.unit}${selected.label}${!slots.label.hidden && slots.input.checked ? "，或改用法術位。兩者擇一。" : "。"}`;
      summary.hidden = !summary.textContent;
    };
    const refresh = () => {
      const selected = resource.value;
      options = spellResourceChoices(getLocalResources());
      resource.replaceChildren(new Option("請選擇資源", ""), ...[...options].map(([key, choice]) => new Option(choice.text, key)));
      if (selected && !options.has(selected)) resource.appendChild(new Option("找不到原本指定的資源", selected));
      resource.value = selected;
      describe();
    };
    resource.addEventListener("focus", refresh);
    resource.addEventListener("change", describe);
    cost.addEventListener("input", describe);
    slots.input.addEventListener("change", describe);
    return { line, show(visible, useContainer) {
      line.hidden = !visible;
      if (visible) {
        summary.before(slots.label);
        Promise.resolve().then(refresh);
      } else useContainer.appendChild(slots.label);
    }, read(flag) {
      const amount = Number(cost.value);
      if (!resource.value) flag("請選擇要消耗的資源。", resource);
      if (!Number.isInteger(amount) || amount < 1 || amount > 999) flag("每次消耗量須為 1 至 999 的整數。", cost);
      return { resourceKey: resource.value, resourceCost: amount };
    } };
  }

  function createSpellGrantEditor({ prefix, kind, value = {}, nextIndex, minLevel = () => 1, noteText = "", poolBlocked = () => "", onRowsChange = null,
    getLocalResources = () => [],
    spellLineText = "在角色卡顯示「給予法術」那一行" }) {
    const subclass = kind === "subclass";
    const classFeature = kind === "class" || subclass;
    const max = GRANTED_SPELL_MAX[kind];
    const box = element("fieldset", "user-content-box user-content-compact user-content-spell-grants");
    box.appendChild(element("legend", "", subclass ? "子職法術（選填）" : "給予法術（選填）"));
    let seq = Math.max(value.spellSeq || 0, ...(value.spells || []).map(row => row.n));
    const rows = [];
    const levelUnit = classFeature ? "職業" : kind === "option" ? "" : "角色";

    // 施法屬性：角色卡的／讓玩家選（勾 2～6 個）／固定。預設：專長、種族讓玩家選智感魅；子職用角色卡的。
    const ability0 = value.spellAbility || (classFeature ? { kind: "sheet" } : { kind: "choose", from: [...SPELL_ABILITY_DEFAULT_CHOICES] });
    const abilityName = `${prefix}-spell-ability`;
    const sheetChoice = choice("radio", { name: abilityName, id: `${abilityName}-sheet`, value: "sheet", checked: ability0.kind === "sheet",
      text: classFeature ? "角色卡的施法屬性（職業）" : "角色卡的施法屬性" });
    const chooseChecks = element("span", "user-content-abilities user-content-spell-grants__abilities");
    const chooseInputs = ABILITIES.map(([id, label]) => {
      const check = choice("checkbox", { id: `${abilityName}-from-${id}`, value: id, checked: ability0.kind === "choose" ? ability0.from.includes(id) : SPELL_ABILITY_DEFAULT_CHOICES.includes(id), text: label });
      chooseChecks.appendChild(check.row);
      return check.input;
    });
    const chooseChoice = choice("radio", { name: abilityName, id: `${abilityName}-choose`, value: "choose", checked: ability0.kind === "choose", text: "讓玩家選：", extra: [chooseChecks] });
    const fixedSelect = selectInput(`${abilityName}-fixed-ability`, ABILITIES, ability0.kind === "fixed" ? ability0.ability : "cha");
    fixedSelect.setAttribute("aria-label", "固定的施法屬性");
    const fixedChoice = choice("radio", { name: abilityName, id: `${abilityName}-fixed`, value: "fixed", checked: ability0.kind === "fixed", text: "固定：", extra: [fixedSelect] });
    attachFieldMessage(chooseChoice.input);
    const abilityTicks = element("div", "user-content-ticks user-content-ticks--stack");
    abilityTicks.append(sheetChoice.row, chooseChoice.row, fixedChoice.row);
    const abilityLine = compactLine("施法屬性", abilityTicks, fieldMessages.get(chooseChoice.input));
    const abilityKind = () => [sheetChoice, chooseChoice, fixedChoice].find(item => item.input.checked)?.input.value || "sheet";
    const syncAbility = () => {
      chooseInputs.forEach(input => { input.disabled = abilityKind() !== "choose"; });
      fixedSelect.disabled = abilityKind() !== "fixed";
    };
    [sheetChoice, chooseChoice, fixedChoice].forEach(item => item.input.addEventListener("change", syncAbility));
    box.appendChild(abilityLine.line);

    const list = element("div", "user-content-spell-grants__rows");
    box.appendChild(list);
    const add = element("button", "user-content-add user-content-spell-grants__add");
    add.type = "button";
    const note = element("p", "user-content-note", noteText);
    // 角色卡要不要顯示「給予法術：」那一行（預設顯示；不顯示時作品寫 hideSpellLine: true，同「給予」那一格）。
    const showSpellLine = choice("checkbox", { id: `${prefix}-show-spell-line`, checked: value.hideSpellLine !== true, text: spellLineText });
    box.append(add, note, showSpellLine.row);

    // 取得等級的選項：取得時（不寫）＋ 2～20 級。
    const levelOptions = () => [["", kind === "feat" ? "專長取得時" : classFeature ? "取得這項能力時" : kind === "option" ? "選這個選項時" : "取得這項特質時"],
      ...Array.from({ length: MAX_LEVEL - 1 }, (_, index) => [String(index + 2), `${levelUnit} ${index + 2} 級起`.trim()])];
    const ringOptions = SPELL_LEVEL_LABELS.map((label, ring) => [String(ring), ring === 0 ? "戲法" : label]);
    const schoolEntries = Object.entries(SPELL_SCHOOL_IDS);

    // 「任何／不限」和個別項目互斥：勾了個別項目就取消「任何」，全部取消時回到「任何」。
    function chipGroup(idPrefix, anyLabel, entries, selected) {
      const wrap = element("span", "user-content-abilities user-content-spell-grants__chips");
      const any = choice("checkbox", { id: `${idPrefix}-any`, value: "", checked: !selected?.length, text: anyLabel });
      wrap.appendChild(any.row);
      const inputs = entries.map(([id, label]) => {
        const check = choice("checkbox", { id: `${idPrefix}-${id}`, value: id, checked: Boolean(selected?.includes(id)), text: label });
        wrap.appendChild(check.row);
        return check.input;
      });
      any.input.addEventListener("change", () => {
        if (any.input.checked) inputs.forEach(input => { input.checked = false; });
        else if (!inputs.some(input => input.checked)) any.input.checked = true;
      });
      inputs.forEach(input => input.addEventListener("change", () => { any.input.checked = !inputs.some(item => item.checked); }));
      return { wrap, any: any.input, inputs, read: () => inputs.filter(input => input.checked).map(input => input.value) };
    }

    function addRow(row = null, focus = false) {
      const index = nextIndex();
      const n = row?.n || ++seq;
      const id = `${prefix}-spell-${index}`;
      const wrap = element("div", "user-content-spell-row");
      const level = selectInput(`${id}-level`, levelOptions(), row?.level ? String(row.level) : "");
      level.setAttribute("aria-label", "取得等級");
      attachFieldMessage(level);
      const remove = element("button", "user-content-item__remove user-content-spell-row__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個法術");
      const headLine = compactLine("取得", level, remove, fieldMessages.get(level));
      headLine.line.classList.add("user-content-spell-row__head");
      const modeName = `${id}-mode`;
      const chooser = spellChooserField(`${id}-spell`, row?.spell || "");
      const fixedMode = choice("radio", { name: modeName, id: `${modeName}-fixed`, value: "fixed", checked: !row?.pick, text: "指定", extra: [chooser.root] });
      const pickMode = choice("radio", { name: modeName, id: `${modeName}-pick`, value: "pick", checked: Boolean(row?.pick), text: "玩家選" });
      const modeTicks = element("div", "user-content-ticks user-content-ticks--stack");
      modeTicks.append(fixedMode.row, pickMode.row);
      const spellLine = compactLine("法術", modeTicks, chooser.message);
      const ring = selectInput(`${id}-ring`, ringOptions, String(row?.pick?.ring ?? 1));
      ring.setAttribute("aria-label", "玩家選的環階");
      const ringLine = compactLine("環階", ring);
      const classes = chipGroup(`${id}-classes`, "任何", SPELL_CLASS_IDS.map(classId => [classId, SPELL_CLASS_LABELS[classId]]), row?.pick?.classes);
      const classLine = compactLine("法表", classes.wrap);
      const schools = chipGroup(`${id}-schools`, "不限", schoolEntries.map(([label, schoolId]) => [schoolId, label]), row?.pick?.schools);
      const schoolLine = compactLine("學派", schools.wrap);
      const ritual = choice("checkbox", { id: `${id}-ritual`, checked: row?.pick?.ritual === true, text: "只能選儀式法術" });
      const ritualLine = compactLine("儀式", ritual.row);
      const use = selectInput(`${id}-use`, Object.entries(GRANTED_SPELL_USES).map(([key, text]) => [key, text.replace("（也能用法術位）", "")]),
        row?.use || (classFeature ? "prepared" : "longRest"));
      use.setAttribute("aria-label", "施放方式");
      const slots = compactCheck(`${id}-allow-slots`, "slots", row?.allowSlots ?? grantUsesSlotsByDefault(use.value), "也可以改用法術位施放");
      const payment = spellPaymentFields(id, row, slots, getLocalResources);
      const useNote = kind === "class" ? element("p", "user-content-note user-class-spell-use-note") : null;
      const useLine = compactLine("施放", use, slots.label, ...(useNote ? [useNote] : []));
      const isCantrip = () => pickMode.input.checked ? ring.value === "0" : globalScope.SpellCatalog?.getSpell?.(chooser.input.value)?.level === 0;
      const syncUse = () => {
        slots.label.hidden = use.value === "prepared" || isCantrip();
        payment.show(use.value === "resource", useLine.body);
        if (useNote) useNote.textContent = use.selectedOptions[0]?.textContent || "";
      };
      use.addEventListener("change", () => {
        slots.input.checked = grantUsesSlotsByDefault(use.value);
        syncUse();
      });
      syncUse();
      const pickLines = [ringLine, classLine, schoolLine, ritualLine];
      const sync = () => {
        const picking = pickMode.input.checked;
        pickLines.forEach(item => { item.line.hidden = !picking; });
        chooser.button.disabled = picking;
        if (chooser.root.querySelector(".user-content-spell-picked__clear")) chooser.root.querySelector(".user-content-spell-picked__clear").disabled = picking;
        ritualLine.line.hidden = !picking || ring.value === "0";
        const cantrip = isCantrip();
        for (const option of use.options) {
          option.disabled = cantrip && !["prepared", "resource"].includes(option.value);
          if (option.value === "prepared") option.textContent = cantrip ? "一般戲法" : GRANTED_SPELL_USES.prepared;
        }
        if (use.selectedOptions[0]?.disabled) use.value = "prepared";
        syncUse();
      };
      [fixedMode.input, pickMode.input, ring].forEach(input => input.addEventListener("change", sync));
      chooser.input.addEventListener("change", sync);
      const entry = { n, wrap, level, chooser, originalSpell: row?.spell, fixedMode: fixedMode.input, pickMode: pickMode.input, ring, classes, schools, ritual: ritual.input, use, isCantrip,
        payment, slots: slots.input, extras: extrasOf(row, GRANTED_SPELL_ROW_KEYS), pickExtras: extrasOf(row?.pick, SPELL_PICK_KEYS) };
      remove.addEventListener("click", () => {
        rows.splice(rows.indexOf(entry), 1);
        wrap.remove();
        syncRows();
        (rows[0]?.level || add).focus();
      });
      wrap.append(headLine.line, spellLine.line, ...pickLines.map(item => item.line), useLine.line, payment.line);
      list.appendChild(wrap);
      rows.push(entry);
      sync();
      syncRows();
      if (focus) level.focus();
      return entry;
    }

    const poolNote = element("p", "user-content-note user-content-spell-grants__pool");
    poolNote.hidden = true;
    add.after(poolNote);
    let syncing = false;
    function syncRows() {
      const reason = rows.length < max ? poolBlocked() : "";
      add.textContent = `＋新增法術（${rows.length}／${max}）`;
      add.disabled = rows.length >= max || Boolean(reason);
      poolNote.textContent = reason;
      poolNote.hidden = !reason;
      abilityLine.line.hidden = !rows.length;
      showSpellLine.row.hidden = !rows.length;
      if (onRowsChange && !syncing) {
        syncing = true;
        try { onRowsChange(); } finally { syncing = false; }
      }
    }
    add.addEventListener("click", () => { if (rows.length < max && !poolBlocked()) addRow(null, true); });
    (value.spells || []).forEach(row => addRow(row));
    syncRows();
    syncAbility();

    function read(flag = () => {}) {
      const result = {};
      const floor = minLevel();
      const spells = rows.map(row => {
        const entry = { ...row.extras, n: row.n };
        const levelValue = Number(row.level.value);
        if (row.level.value) {
          if (levelValue < floor) flag(`取得等級不能早於這一項的等級（${floor} 級）。`, row.level);
          else entry.level = levelValue;
        }
        if (row.pickMode.checked) {
          const pick = { ...row.pickExtras, ring: Number(row.ring.value) };
          const classes = row.classes.read();
          const schools = row.schools.read();
          if (classes.length) pick.classes = classes;
          if (schools.length) pick.schools = schools;
          if (row.ritual.checked && pick.ring > 0) pick.ritual = true;
          entry.pick = pick;
        } else {
          const spellId = row.chooser.input.value;
          if (!spellId) flag("請選一個法術，或改成「玩家選」。", row.chooser.button);
          else if (!globalScope.SpellCatalog?.getSpell?.(spellId) && !(kind === "class" && row.originalSpell === spellId && isUserSpellId(spellId))) {
            flag("這個法術已不在法術目錄，請改選。", row.chooser.button);
          }
          entry.spell = spellId;
        }
        entry.use = row.use.value;
        if (entry.use === "resource") Object.assign(entry, row.payment.read(flag));
        if (!row.isCantrip() && entry.use !== "prepared" && row.slots.checked !== grantUsesSlotsByDefault(entry.use)) entry.allowSlots = row.slots.checked;
        return entry;
      });
      if (spells.length) {
        result.spells = spells;
        const kindValue = abilityKind();
        const extras = extrasOf(value.spellAbility, ["kind", "ability", "from"]);
        if (kindValue === "choose") {
          const from = chooseInputs.filter(input => input.checked).map(input => input.value);
          if (from.length < 2) flag("讓玩家選時請至少勾 2 個屬性。", chooseChoice.input);
          result.spellAbility = { ...extras, kind: "choose", from };
        } else if (kindValue === "fixed") result.spellAbility = { ...extras, kind: "fixed", ability: fixedSelect.value };
        else result.spellAbility = { ...extras, kind: "sheet" };
        if (!showSpellLine.input.checked) result.hideSpellLine = true;
      }
      if (seq > 0) result.spellSeq = seq;
      return result;
    }
    return { box, read, count: () => rows.length, showSpellLine: showSpellLine.input, refresh: () => { syncing = true; try { syncRows(); } finally { syncing = false; } } };
  }

  function createClassFeatureGrantEditor({ prefix, value }) {
    let fieldIndex = 0;
    const editor = createGrantEditor({ prefix, nextIndex: () => ++fieldIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
      grantLineText: "在職業頁列出給予摘要（僅影響顯示）", baseNote: "達到這項能力的職業等級才生效。", pickNote: "角色在職業頁這項能力下方選。",
      allowGrant: classFeatureAllowsGrant, allowUserEquipment: false, perLevelHpNote: "每級加值依這個職業的等級計算。" });
    return withGrantFieldValidation({ ...editor, read: flag => editor.read(flag, value.grants) }, { revealGrant: true });
  }

  function createClassFeatureStateEditors({ prefix, value, getTargets, getLevel, stateChoices, onStateChange }) {
    const stateEditor = createFeatureStateEditor({ prefix: prefix + "-state", definition: value.state, ownerLabel: "職業",
      getTargets, getLevel, onStateChange });
    let index = 0;
    const stateGrants = createStateGrantEditor({ prefix, nextIndex: () => ++index, value: value.stateGrants, stateChoices });
    return {
      stateEditor: withGrantFieldValidation(stateEditor),
      stateGrants: withGrantFieldValidation(stateGrants, { revealGrant: true }),
      getLabel: () => cleanToggleStateLabel(stateEditor.label.value) || "未命名狀態",
      sync(stateCount) {
        stateEditor.setLimit(stateCount >= CUSTOM_WORK_STATE_MAX);
        stateEditor.syncUse();
        stateGrants.sync();
      }
    };
  }

  function createClassFeatureAuthorEditors({ prefix, value, classId, getClassName, level, name, textField, getTargets, editorTable, stateChoices, grantKeys, onUseChange }) {
    const editorContext = () => subclassNameContext(classId, editorTable(), undefined, getClassName());
    if (textField) attachNameTips(textField.wrapper, textField.control, { grantKeys, context: editorContext });
    let stageIndex = 0;
    const resourceFields = { count: "uses", source: "uses-source", column: "uses-column", short: "recover" };
    const resourceEditor = createFeatureResourceEditor({
      resource: value.resource, mainClass: true, nextIndex: () => ++stageIndex,
      fieldId: (field, stage) => prefix + "-" + (resourceFields[field] || "resource-" + field) + (stage === undefined ? "" : "-" + stage),
      getLevel: () => Number(level.value), getClassLevel: () => characterClassLevel(classId), editorTable, onUseChange
    });
    const hintEditor = createHintEditor({ prefix: prefix + "-hint", nextIndex: () => 1, value, stateChoices,
      tipsGrantKeys: grantKeys, tipsContext: editorContext, titleName: "能力名稱" });
    const actionsEditor = createFeatureActionsEditor({ row: { level, name }, value, editorContext, getTargets, stateChoices, mainClass: true,
      fieldId: (field, n) => prefix + "-action-" + (n === undefined ? "" : n + "-") + field });
    return {
      resourceEditor: withGrantFieldValidation(resourceEditor),
      hintEditor: withGrantFieldValidation({ ...hintEditor, read: flag => hintEditor.read(flag || (() => {}), text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "")) }),
      actionsEditor: withGrantFieldValidation(actionsEditor)
    };
  }

  function createClassSpellGrantEditor({ prefix, value, minLevel, getLocalResources }) {
    let fieldIndex = 0;
    const editor = createSpellGrantEditor({ prefix, kind: "class", value, minLevel, getLocalResources, nextIndex: () => ++fieldIndex,
      noteText: "達到這項能力的職業等級才生效。", spellLineText: "在職業頁顯示「給予法術」那一行" });
    return withGrantFieldValidation(editor);
  }

  function withGrantFieldValidation(editor, { revealGrant = false } = {}) {
    const invalid = new Set();
    function clear(field) {
      field.removeAttribute("aria-invalid");
      setFieldMessage(field, "");
      invalid.delete(field);
    }
    function refreshValidation() {
      if (!invalid.size) return;
      const stillInvalid = new Set();
      editor.read((message, field) => {
        if (!invalid.has(field)) return;
        setFieldMessage(field, message);
        stillInvalid.add(field);
      });
      invalid.forEach(field => { if (!stillInvalid.has(field)) clear(field); });
    }
    editor.box.addEventListener("change", refreshValidation);
    return {
      ...editor, refreshValidation,
      read(flag) {
        if (!flag) return editor.read();
        invalid.forEach(clear);
        return editor.read((message, field) => {
          if (revealGrant) grantExpanders.get(field.closest(".user-content-grant"))?.();
          if (!fieldMessages.has(field)) field.after(attachFieldMessage(field));
          field.setAttribute("aria-invalid", "true");
          setFieldMessage(field, message);
          invalid.add(field);
          flag(field, fieldMessages.get(field));
        });
      }
    };
  }

  function createClassAlchemyEditor(prefix, index, value) {
    const box = element("div", "user-content-box user-content-compact");
    const toggle = choice("checkbox", { id: `${prefix}-alchemy-enabled-${index}`, checked: Boolean(value), text: "調製藥劑" });
    const templateError = "請至少為一個方案選擇成品模板。";
    const message = attachFieldMessage(toggle.input);
    const missingHint = element("p", "user-content-note", "也可取消勾選「調製藥劑」。");
    const bank = selectInput(`${prefix}-alchemy-bank-${index}`, Object.entries(CLASS_ALCHEMY_BANKS), value?.bank || "none");
    const minLevel = selectInput(`${prefix}-alchemy-min-level-${index}`, [["", "請選擇"],
      ...Array.from({ length: SPELL_LEVEL_MAX }, (_, index) => [String(index + 1), `${index + 1} 環`])], String(value?.minLevel ?? ""));
    attachFieldMessage(bank);
    attachFieldMessage(minLevel);
    const selected = labeled("最低法術環階", minLevel);
    const settings = element("div", "user-content-list");
    settings.append(element("p", "user-content-note", "至少要有一個設定成品模板的方案。角色須先學會方案，才能調製。"),
      labeled("可用的法術位", bank), selected);
    box.append(toggle.row, message, missingHint, settings);
    let hasOptionSet = false;
    let hasTemplate = false;
    function sync() {
      box.hidden = !hasOptionSet && !toggle.input.checked;
      settings.hidden = !toggle.input.checked;
      selected.hidden = bank.value === "none";
      const missing = toggle.input.checked && !hasTemplate;
      setFieldMessage(toggle.input, missing ? templateError : "");
      missingHint.hidden = !missing;
      if (missing) toggle.input.setAttribute("aria-invalid", "true");
      else toggle.input.removeAttribute("aria-invalid");
    }
    toggle.input.addEventListener("change", sync);
    bank.addEventListener("change", sync);
    return {
      box,
      syncCrafting(enabled, available) {
        hasOptionSet = enabled;
        hasTemplate = available;
        sync();
      },
      read(flag, crafting) {
        if (!toggle.input.checked) return null;
        if (!crafting) flag(templateError, toggle.input);
        if (!Object.hasOwn(CLASS_ALCHEMY_BANKS, bank.value)) flag("請選擇可用的法術位。", bank);
        if (bank.value === "none") return { bank: "none" };
        if (!isInt(Number(minLevel.value), 1, SPELL_LEVEL_MAX)) flag(`請選擇 1～${SPELL_LEVEL_MAX} 環。`, minLevel);
        return { bank: bank.value, minLevel: Number(minLevel.value) };
      }
    };
  }

  function createFeatureOptionEditor({ prefix, index, nextIndex, value, level, editorTable, editorContext, optionTextUsed, syncOptionCounts,
    strictFixedChoices = false, createTemplateEditor, armorModes = false, classChoices = false }) {
    const set0 = value.optionSet || null;
    let itemSeq = Math.max(set0?.itemSeq || value.optionSetSeq || 0, ...(set0?.items || []).map(item => item.n));
    let items = [];
    let enabled = Boolean(set0);
    const wrap = element("div", "user-subclass-optionset-wrap");
    const addSet = element("button", "user-content-add user-subclass-optionset__add", "＋ 加上選項清單，讓玩家挑選");
    addSet.type = "button";
    const box = element("fieldset", "user-content-box user-content-compact user-subclass-optionset");
    box.appendChild(element("legend", "", "選項清單"));
    const radio = (mode, text) => {
      const label = element("label", "user-content-tick");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = `${prefix}-optionset-mode-${index}`;
      input.id = `${prefix}-optionset-mode-${index}-${mode}`;
      input.value = mode;
      input.checked = (set0?.mode || "single") === mode;
      input.dataset.stateTransient = "true";
      label.append(input, document.createTextNode(text));
      return { label, input };
    };
    const singleRadio = radio("single", "只選 1 項");
    const learnRadio = radio("learn", "自訂項數");
    const ticks = element("div", "user-content-ticks");
    ticks.append(singleRadio.label, learnRadio.label);
    const kindLine = compactLine("玩家能選幾項？", ticks);
    kindLine.line.setAttribute("role", "radiogroup");
    kindLine.line.setAttribute("aria-label", "玩家能選幾項？");
    kindLine.line.classList.add("user-subclass-optionset__kind");
    const armorToggle = armorModes ? choice("checkbox", { id: `${prefix}-armor-mode-${index}`, checked: Boolean(value.armorMode), text: "把選項設為護甲模式" }) : null;
    const armorTarget = armorModes && selectInput(`${prefix}-armor-mode-target-${index}`,
      [["", "請選擇"], ...Object.entries(CLASS_ARMOR_MODE_TARGETS)], value.armorMode?.target || "");
    if (armorTarget) attachFieldMessage(armorTarget);
    const armorTargetField = armorTarget && labeled("可用護甲", armorTarget);
    const changeOn = selectInput(`${prefix}-optionset-change-${index}`, Object.entries(OPTION_CHANGE_LABELS), set0?.changeOn || "rest");
    changeOn.setAttribute("aria-label", "改選時機");
    const changeLine = compactLine("改選時機", changeOn);
    const blankChangeOn = armorModes && new Option("請選擇", "");
    if (armorModes) {
      attachFieldMessage(changeOn);
      changeLine.line.appendChild(fieldMessages.get(changeOn));
    }
    const countKind = selectInput(`${prefix}-optionset-count-kind-${index}`, [["fixed", "固定項數"], ["table", "依等級表調整"]],
      isPlainObject(set0?.count) ? "table" : "fixed");
    countKind.setAttribute("aria-label", "項數設定");
    const countNumber = numberInput(`${prefix}-optionset-count-${index}`, Number.isInteger(set0?.count) ? set0.count : 1, 1, SUBCLASS_LIMITS.learnOptions[1]);
    countNumber.setAttribute("aria-label", "選幾項");
    const countColumn = selectInput(`${prefix}-optionset-column-${index}`, [], "");
    countColumn.setAttribute("aria-label", "決定可選項數的等級表欄位");
    attachFieldMessage(countColumn);
    const countUnit = element("span", "user-content-choice-text", "項");
    const countNote = element("span", "user-content-note user-subclass-optionset__levels");
    const countLine = compactLine("項數設定", countKind, countNumber, countUnit, countColumn, countNote);
    [countNumber, countColumn].forEach(input => countLine.line.appendChild(fieldMessages.get(input)));
    const modeNote = element("div", "user-subclass-optionset__guide");
    const craftingSettings = element("div", "user-content-name-row");
    const craftingLimit = createTemplateEditor && numberInput(`${prefix}-crafting-limit-${index}`, value.crafting?.limit ?? 1, 1, CLASS_CRAFTING_MAX);
    const craftingExpiry = createTemplateEditor && selectInput(`${prefix}-crafting-expiry-${index}`,
      Object.entries(CLASS_CRAFTING_EXPIRY), value.crafting?.expiry ?? "nextLongRest");
    const alchemy = createTemplateEditor ? createClassAlchemyEditor(prefix, index, value.alchemy) : null;
    if (createTemplateEditor) craftingSettings.append(labeled("最多同時保有", craftingLimit), labeled("期限", craftingExpiry));
    const listHead = element("div", "user-content-section__head");
    const listCount = element("span", "user-content-counter");
    const textTotal = element("div", "user-content-note");
    const listTitle = element("span", "user-subclass-optionset__title", "填寫選項");
    listHead.append(listTitle, listCount);
    const list = element("div", "user-content-list user-subclass-optionset__items");
    const addItem = element("button", "user-content-add", "＋ 新增選項");
    addItem.id = `${prefix}-optionset-add-${index}`;
    addItem.type = "button";
    const removeSet = element("button", "user-content-item__remove", "移除整份清單");
    removeSet.type = "button";
    const tools = element("div", "user-content-tools");
    tools.append(addItem, removeSet);
    box.append(kindLine.line, changeLine.line, countLine.line);
    if (armorModes) box.append(armorToggle.row, armorTargetField);
    box.appendChild(modeNote);
    if (createTemplateEditor) box.appendChild(craftingSettings);
    box.append(listHead, list, tools, textTotal);
    wrap.append(addSet, box);
    if (alchemy) wrap.appendChild(alchemy.box);
    const mode = () => learnRadio.input.checked ? "learn" : "single";
    const usingArmorMode = () => mode() === "single" && armorToggle?.input.checked === true;
    const optionGrantNote = () => usingArmorMode() ? "穿著指定的護甲並啟用這個模式時，角色卡會自動套用這些效果。"
      : "玩家選這項後，角色卡會自動套用你指定的效果，例如獲得火焰抗性。";
    const limits = () => mode() === "learn" ? SUBCLASS_LIMITS.learnOptions : SUBCLASS_LIMITS.singleOptions;
    // 依等級表調整時，只列出數量有變化的等級。
    function syncColumnOptions() {
      const previous = countColumn.value || (isPlainObject(set0?.count) ? String(set0.count.column) : "");
      const numberColumns = editorTable().filter(column => column.kind === "number");
      countColumn.replaceChildren(...(numberColumns.length ? numberColumns.map(column => new Option(column.label, String(column.n)))
        : [new Option("等級表沒有數字欄", "")]));
      if (previous && !numberColumns.some(column => String(column.n) === previous)) countColumn.appendChild(new Option("（這一欄已不在或不是數字）", previous));
      countColumn.value = previous && Array.from(countColumn.options).some(option => option.value === previous) ? previous : countColumn.options[0]?.value || "";
      const column = numberColumns.find(item => String(item.n) === countColumn.value);
      countNote.textContent = column && countKind.value === "table" ? column.values.map(entry => `${entry.level} 級 ${entry.value} 項`).join("、") : "";
    }
    function syncCrafting() {
      const canCraft = enabled && !usingArmorMode();
      const hasTemplate = canCraft && items.some(item => item.templateEditor?.read());
      craftingSettings.hidden = !hasTemplate;
      alchemy?.syncCrafting(canCraft, hasTemplate);
    }

    function syncGuide() {
      if (!enabled) return;
      const hasChoice = classChoices && items.some(item => item.playerChoice.value);
      const [min, max] = limits();
      if (items.length < min || items.length > max) {
        modeNote.textContent = `請列出 ${min}～${max} 個${usingArmorMode() ? "護甲模式" : "選項"}，讓玩家挑選。`;
      } else if (usingArmorMode()) {
        modeNote.textContent = "玩家選擇模式時，會把它綁定在當時穿的護甲上。換下那件護甲，效果就會暫停。";
      } else if (countKind.value === "table" && mode() === "learn") {
        modeNote.textContent = "玩家能選幾項，取決於該職業等級在這一欄的數字。升級時可換掉 1 項，名額增加時會提醒補選。";
      } else if (mode() === "learn") {
        const count = Number(countNumber.value);
        if (isInt(count, 1, items.length)) {
          modeNote.replaceChildren(element("strong", "", `玩家從 ${items.length} 項中選 ${count} 項`),
            "升級時可以換掉 1 項。想提供更多選擇，請在清單底部新增選項。");
        } else modeNote.textContent = `目前有 ${items.length} 個選項。請填入 1～${items.length}，或先新增選項。`;
      } else if (hasChoice) {
        const heading = element("strong", "", `玩家從 ${items.length} 項中選 1 項`);
        modeNote.replaceChildren(heading, ...items.map(({ name, playerChoice }, position) => {
          const label = name.value.trim() || `選項 ${position + 1}`;
          return element("div", "", `${label} → ${playerChoice.selectedOptions[0].textContent}`);
        }));
      } else if (classChoices && items.length === 2 && items.some(item => !item.name.value.trim())) {
        modeNote.replaceChildren(element("strong", "", "二選一範例"),
          "填好名稱和說明就能二選一。若要再選專長或戲法，請用下拉選單。",
          element("div", "", "戰鬥訓練 → 選 1 個戰鬥風格專長"),
          element("div", "", "自然之聲 → 選 2 種德魯伊戲法"));
      } else {
        modeNote.textContent = `玩家在職業頁從 ${items.length} 項中選 1 項，角色卡只會套用該項的效果。`;
      }
      if (hasChoice && (usingArmorMode() || mode() === "learn")) {
        modeNote.appendChild(element("strong", "", "儲存後會移除各選項的專長與戲法設定。要保留設定，請選「只選 1 項」並取消護甲模式。"));
      }
    }

    function syncCounts() {
      const [, max] = limits();
      if (createTemplateEditor) syncCrafting();
      syncGuide();
      listCount.textContent = `已列 ${items.length} 項，最多 ${max} 項`;
      const used = optionTextUsed();
      textTotal.textContent = `所有能力的選項說明合計 ${used}／${SUBCLASS_LIMITS.optionTextTotal} 字`;
      textTotal.classList.toggle("user-content-counter--full", used >= SUBCLASS_LIMITS.optionTextTotal);
      addItem.disabled = items.length >= max || itemSeq >= SUBCLASS_LIMITS.itemSeq;
      const outOfIds = !items.length && itemSeq > SUBCLASS_LIMITS.itemSeq - 2;
      addSet.disabled = outOfIds;
      addSet.title = outOfIds ? "這項能力的選項已達序號上限。" : "";
      items.forEach((item, itemIndex) => {
        item.up.disabled = itemIndex === 0;
        item.down.disabled = itemIndex === items.length - 1;
        item.syncTitle(itemIndex);
      });
    }
    function syncMode() {
      const learnMode = mode() === "learn";
      const armorMode = usingArmorMode();
      if (armorModes) {
        armorToggle.row.hidden = learnMode;
        armorTargetField.hidden = !armorMode;
        if (armorMode && !blankChangeOn.parentNode) changeOn.prepend(blankChangeOn);
        if (!armorMode && blankChangeOn.parentNode) {
          if (!changeOn.value) changeOn.value = "rest";
          blankChangeOn.remove();
        }
        listTitle.textContent = armorMode ? "填寫護甲模式" : "填寫選項";
        addItem.textContent = armorMode ? "＋ 新增護甲模式" : "＋ 新增選項";
        items.forEach(item => {
          item.nameLabel.textContent = armorMode ? "模式名稱（必填）" : "選項名稱（必填）";
          if (item.choiceField) item.choiceField.hidden = armorMode || learnMode;
          if (item.templateEditor) item.templateEditor.box.hidden = armorMode;
          const note = item.grants()?.box.querySelector('[data-grant-note="base"]');
          if (note) note.textContent = optionGrantNote();
        });
      }
      changeLine.line.hidden = learnMode;
      countLine.line.hidden = !learnMode;
      const table = countKind.value === "table";
      countNumber.hidden = table;
      countUnit.hidden = table;
      countColumn.hidden = !table;
      syncColumnOptions();
      syncCounts();
    }
    function setEnabled(on, focus = false) {
      enabled = on;
      box.hidden = !on;
      addSet.hidden = on;
      if (on && !items.length) {
        addOptionItem(null);
        addOptionItem(null);
      }
      syncOptionCounts();
      if (focus) (on ? singleRadio.input : addSet).focus();
    }
    function addOptionItem(item = null, focus = false) {
      const itemIndex = nextIndex();
      const current = item || { n: ++itemSeq, name: "", text: "" };
      const fieldset = element("fieldset", "user-content-item user-subclass-option-item");
      const legend = element("span", "user-content-item__legend");
      legend.id = `${prefix}-option-title-${itemIndex}`;
      fieldset.setAttribute("aria-labelledby", legend.id);
      const head = element("div", "user-subclass-option-item__tools");
      const iconButton = (text, label) => {
        const button = element("button", "user-content-icon-button", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        return button;
      };
      const up = iconButton("↑", "上移這個選項");
      const down = iconButton("↓", "下移這個選項");
      const remove = element("button", "user-content-item__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個選項");
      head.append(legend, up, down, remove);
      const name = textInput(`${prefix}-option-name-${itemIndex}`, current.name, LIMITS.name);
      const nameCounter = counter(name, () => LIMITS.name);
      const nameField = labeled(usingArmorMode() ? "模式名稱（必填）" : "選項名稱（必填）", name, nameCounter.output);
      const text = textInput(`${prefix}-option-text-${itemIndex}`, current.text, SUBCLASS_LIMITS.optionText, { multiline: true });
      text.rows = 2;
      const textCounter = counter(text, () => SUBCLASS_LIMITS.optionText);
      const textField = labeled("給玩家的說明（必填）", text, textCounter.output);
      text.placeholder = "說明選這項會獲得什麼，以及怎麼使用。";
      const playerChoice = classChoices && selectInput(`${prefix}-option-choice-${itemIndex}`, [
        ["", "不用再選"], ["style", "選 1 個戰鬥風格專長"],
        ...SPELL_CLASS_IDS.filter(spellListHasCantrips).map(id => [id, `選 2 種${SPELL_CLASS_LABELS[id]}戲法`])
      ], current.playerChoice?.list || current.playerChoice?.kind || "");
      const choiceField = playerChoice && labeled("選這項後，玩家還要選什麼？", playerChoice);
      if (choiceField) {
        choiceField.hidden = usingArmorMode() || mode() !== "single";
        playerChoice.addEventListener("change", syncGuide);
      }
      let grantEditor = null;
      const grantBox = element("div", "user-subclass-option-item__grants");
      const addGrant = element("button", "user-content-add", "＋ 設定角色卡自動套用的效果");
      addGrant.type = "button";
      const showGrants = () => {
        if (!grantEditor) {
          grantEditor = createGrantEditor({ prefix: `${prefix}-o${itemIndex}`, nextIndex, grants0: current.grants || {}, fixedOnly: true, strictFixedChoices,
            ...(strictFixedChoices ? { allowGrant: classOptionAllowsGrant } : {}),
            legend: "角色卡自動套用的效果", addLabel: "＋ 選擇效果",
            baseNote: optionGrantNote() });
          grantBox.appendChild(grantEditor.box);
        }
        addGrant.hidden = true;
      };
      grantBox.appendChild(addGrant);
      addGrant.addEventListener("click", () => { showGrants(); grantEditor.box.querySelector("select")?.focus(); });
      attachNameTips(textField, text, { kind: "text", grantKeys: () => grantEditor?.keys() || [], context: editorContext });
      const templateEditor = createTemplateEditor?.({ index: itemIndex, value: item?.template, onChange: syncCrafting });
      if (templateEditor && usingArmorMode()) templateEditor.box.hidden = true;
      const entry = { n: current.n, fieldset, up, down, name, nameLabel: nameField.querySelector("label"), text, templateEditor,
        playerChoice, choiceField,
        extras: extrasOf(item, ["n", "name", "text", "grants", ...(createTemplateEditor ? ["template"] : []), ...(classChoices ? ["playerChoice"] : [])]),
        grants: () => grantEditor, original: item,
        syncTitle(position) {
          legend.textContent = `${usingArmorMode() ? "模式" : "選項"} ${position + 1}`;
        } };
      if (current.grants) showGrants();
      name.addEventListener("input", () => syncCounts());
      text.addEventListener("input", syncOptionCounts);
      const move = offset => {
        const position = items.indexOf(entry);
        const target = position + offset;
        if (target < 0 || target >= items.length) return;
        items.splice(position, 1);
        items.splice(target, 0, entry);
        if (offset < 0) list.insertBefore(fieldset, items[target + 1].fieldset);
        else list.insertBefore(fieldset, items[target - 1].fieldset.nextSibling);
        syncCounts();
        (offset < 0 ? up : down).focus();
      };
      up.addEventListener("click", () => move(-1));
      down.addEventListener("click", () => move(1));
      remove.addEventListener("click", () => {
        items = items.filter(other => other !== entry);
        fieldset.remove();
        syncOptionCounts();
        addItem.focus();
      });
      fieldset.append(head, nameField, textField);
      if (choiceField) fieldset.appendChild(choiceField);
      fieldset.appendChild(grantBox);
      if (templateEditor) fieldset.appendChild(templateEditor.box);
      list.appendChild(fieldset);
      items.push(entry);
      syncOptionCounts();
      if (focus) name.focus();
    }
    addSet.addEventListener("click", () => setEnabled(true, true));
    removeSet.addEventListener("click", () => setEnabled(false, true));
    [singleRadio.input, learnRadio.input].forEach(input => input.addEventListener("change", syncMode));
    armorToggle?.input.addEventListener("change", syncMode);
    countKind.addEventListener("change", syncMode);
    countNumber.addEventListener("input", syncGuide);
    countColumn.addEventListener("change", syncColumnOptions);
    addItem.addEventListener("click", () => addOptionItem(null, true));
    (set0?.items || []).forEach(item => addOptionItem(item));
    box.hidden = !enabled;
    addSet.hidden = enabled;
    syncMode();
    return {
      box: wrap,
      textLength: () => enabled ? items.reduce((total, item) => total + item.text.value.length, 0) : 0,
      syncCounts,
      issuedSequence: () => itemSeq,
      columnReference: () => enabled && mode() === "learn" && countKind.value === "table" ? Number(countColumn.value) || null : null,
      onTableChange: syncMode,
      readAlchemy: (flag, crafting) => alchemy?.read(flag, crafting) || null,
      readCrafting(flag, optionSet) {
        if (!createTemplateEditor || !optionSet?.items.some(item => item.template)) return null;
        const limit = Number(craftingLimit.value);
        if (!isInt(limit, 1, CLASS_CRAFTING_MAX)) flag(`請填寫 1～${CLASS_CRAFTING_MAX} 的整數。`, craftingLimit);
        return { limit, expiry: craftingExpiry.value };
      },
      readArmorMode(flag) {
        if (!enabled || !usingArmorMode()) return null;
        if (!Object.hasOwn(CLASS_ARMOR_MODE_TARGETS, armorTarget.value)) flag("請選擇可用護甲。", armorTarget);
        return { target: armorTarget.value };
      },
      read(flag, table) {
        if (!enabled) return null;
        const featureLevel = Number(level.value) || 1;
        const armorMode = usingArmorMode();
        const [min, max] = limits();
        if (armorMode && !Object.hasOwn(OPTION_CHANGE_LABELS, changeOn.value)) flag("請選擇改選時機。", changeOn);
        const armorCountError = "請設定 2～4 個護甲模式。";
        if (items.length < min) flag(armorMode ? armorCountError : `請新增選項，讓玩家至少有 ${min} 項可以挑選。`, addItem);
        else if (items.length > max) flag(armorMode ? armorCountError : `這份清單最多能有 ${max} 個選項，請刪除多出的選項。`, items[max].name);
        const result = { mode: mode() };
        if (mode() === "single") result.changeOn = changeOn.value;
        else if (countKind.value === "fixed") {
          const count = Number(countNumber.value);
          if (!Number.isInteger(count) || count < 1 || count > Math.max(1, items.length)) flag(`請填 1～${Math.max(1, items.length)}（不能比選項多）。`, countNumber);
          result.count = count;
        } else {
          const column = table.find(item => item.kind === "number" && String(item.n) === countColumn.value);
          if (!column) flag("請在等級表新增數字欄，或將項數設定改為「固定項數」。", countColumn);
          else if (!(tableValueAt(column, featureLevel) >= 1)) flag(`「${column.label}」在 ${featureLevel} 級還沒有值（至少要 1）。`, countColumn);
          else if (tableColumnMax(column) > items.length) flag(`「${column.label}」最多是 ${tableColumnMax(column)}，選項只有 ${items.length} 個。`, countColumn);
          result.count = { column: Number(countColumn.value) };
        }
        result.itemSeq = itemSeq;
        result.items = items.map(item => {
          const name = item.name.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!name) flag(armorMode ? "請填寫模式名稱。" : strictFixedChoices && !item.name.value.length ? "請填寫選項名稱。" : "名稱不能只有空白。", item.name, !item.name.value.length);
          const text = item.text.value.replace(/\r\n?/gu, "\n").replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!text) flag(strictFixedChoices && !item.text.value.length ? "請填寫說明。" : "說明不能只有空白。", item.text, !item.text.value.length);
          const grants = item.grants()?.read(flag, item.original?.grants) || extrasOf(item.original?.grants, GRANT_KEYS);
          const template = armorMode ? null : item.templateEditor?.read();
          const choice = !armorMode && mode() === "single" && item.playerChoice?.value;
          const playerChoice = choice === "style" ? { kind: "style" } : choice ? { kind: "cantrips", list: choice } : null;
          return { n: item.n, name, text, ...(playerChoice ? { playerChoice } : {}),
            ...(Object.keys(grants).length ? { grants } : {}), ...(template ? { template } : {}), ...item.extras };
        });
        return { ...result, ...extrasOf(set0, ["mode", "changeOn", "count", "itemSeq", "items"]) };
      },
      setDisabled(on) { wrap.hidden = on; }
    };
  }

  // 主職與子職共用欄位格式、逐級沿用與欄號。
  function createFeatureTableEditor({ prefix, draft, nextIndex, onChange, collapsible = false }) {
    let tableSeq = Math.max(draft.tableSeq || 0, ...(draft.table || []).map(column => column.n));
    let tableColumns = [];
    const tableSection = element(collapsible ? "details" : "section", "user-content-section user-subclass-table");
    const allColumns = new Map();
    let ready = false;
    let columnCache = null;
    const notify = () => {
      columnCache = null;
      if (ready) onChange();
    };
    const tableHead = element("div", "user-content-section__head");
    const heading = element("summary", "", "等級表（選填）");
    const tableCount = element("span", "user-content-counter");
    tableHead.append(element("h3", "user-content-section__title", "等級表（選填）"), tableCount);
    const tableColumnList = element("div", "user-subclass-table__columns");
    const addColumn = element("button", "user-content-add", "＋新增一欄");
    addColumn.type = "button";
    const columnLimitNote = element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.tableColumns} 欄`);
    const tableTools = element("div", "user-content-tools");
    tableTools.append(addColumn, columnLimitNote);
    const tableGrid = element("table", "user-subclass-table__grid");
    tableGrid.hidden = true;
    const empty = element("p", "user-content-note", "還沒有等級表欄位。");
    const referenceMessage = element("p", "user-content-field-message");
    referenceMessage.tabIndex = -1;
    referenceMessage.dataset.kind = "error";
    referenceMessage.hidden = true;
    const gridWrap = element("div", "option-library-table-wrap");
    gridWrap.setAttribute("role", "region");
    gridWrap.setAttribute("aria-label", "等級表欄值");
    gridWrap.tabIndex = 0;
    gridWrap.append(tableGrid);
    if (collapsible) {
      tableSection.append(heading,
        element("p", "user-content-note", "只填數值改變的等級；之後各級會沿用。第一個值之前沒有數值。"),
        element("p", "user-content-note", "例如 3、d6、2d6。數字與骰子請分欄。整數欄可用於次數或能力選項數。"),
        referenceMessage, empty, tableColumnList, tableTools, gridWrap);
    } else {
      tableSection.append(tableHead, element("p", "user-content-note", "像職業特性表：每一欄是一個會隨等級變化的數值，只在數值改變的那一級填，之後的等級會自動沿用（灰字）。"),
        element("p", "user-content-note", "例如野蠻人的「狂暴次數」1 級填 2、3 級填 3；吟遊詩人的「激勵骰」1 級填 d6、5 級填 d8；盜賊的「偷襲」1 級填 1d6、3 級填 2d6。"),
        tableColumnList, tableTools, tableGrid);
    }

    // 一欄目前填的格：[{ level, input, raw（存的值）或 null（看不懂）}]（空格不列）。
    const columnCells = column => column.cells.map((input, index) => ({ level: index + 1, input, raw: tableCellFromInput(input.value) }))
      .filter(cell => cell.raw !== "");
    // 寬鬆讀一欄（編輯中的名稱、(i)、次數資源的下拉用）：欄名、種類都對才算；不合格回傳 null。
    function readRows(column, cells) {
      return cells.map(cell => ({ level: cell.level, value: cell.raw,
        ...extrasOf(column.storedRows.get(cell.level), ["level", "value"]) }));
    }
    function lenientColumn(column) {
      const label = column.label.value.trim();
      const cells = columnCells(column);
      if (tableLabelProblem(label) || !cells.length || cells.some(cell => cell.raw === null)) return null;
      const parsed = cells.map(cell => parseTableCell(cell.raw));
      const kind = parsed.every(Boolean) ? tableColumnKind(parsed) : null;
      return kind ? { n: column.n, label, kind, values: readRows(column, cells) } : null;
    }
    const editorTable = () => {
      if (!columnCache) {
        const labels = new Set();
        columnCache = tableColumns.map(lenientColumn).filter(column => column && !labels.has(column.label) && labels.add(column.label));
      }
      return columnCache;
    };

    function renderTableGrid() {
      tableGrid.hidden = !tableColumns.length;
      gridWrap.hidden = tableGrid.hidden;
      empty.hidden = Boolean(tableColumns.length);
      const head = document.createElement("thead");
      const headRow = document.createElement("tr");
      headRow.appendChild(element("th", "", "等級"));
      tableColumns.forEach(column => headRow.appendChild(element("th", "", column.label.value.trim() || `欄 ${tableColumns.indexOf(column) + 1}`)));
      head.appendChild(headRow);
      const body = document.createElement("tbody");
      for (let level = 1; level <= MAX_LEVEL; level += 1) {
        const row = document.createElement("tr");
        row.appendChild(element("th", "", String(level)));
        tableColumns.forEach(column => {
          const cell = document.createElement("td");
          cell.appendChild(column.cells[level - 1]);
          row.appendChild(cell);
        });
        body.appendChild(row);
      }
      tableGrid.replaceChildren(head, body);
    }
    // 空格的灰字：沿用的值（前面都沒填是「—」）；欄名旁的種類。
    function syncTableColumn(column) {
      let carried = "";
      column.cells.forEach(input => {
        const raw = tableCellFromInput(input.value);
        if (raw !== "" && raw !== null) carried = String(raw);
        input.placeholder = input.value.trim() ? "" : carried || "—";
      });
      const cells = columnCells(column).map(cell => cell.raw === null ? null : parseTableCell(cell.raw));
      const kind = cells.length && cells.every(Boolean) ? tableColumnKind(cells) : null;
      column.kindNote.textContent = kind === "number" ? "（數字）" : kind ? "（骰子）" : "";
      column.cells.forEach((input, index) => input.setAttribute("aria-label", `${column.label.value.trim() || `欄 ${tableColumns.indexOf(column) + 1}`} ${index + 1} 級`));
    }
    function syncTable() {
      tableColumns.forEach((column, index) => {
        column.legend.textContent = `欄 ${index + 1}`;
        syncTableColumn(column);
      });
      tableCount.textContent = `${tableColumns.length}／${SUBCLASS_LIMITS.tableColumns} 欄`;
      addColumn.disabled = tableColumns.length >= SUBCLASS_LIMITS.tableColumns || tableSeq >= SUBCLASS_LIMITS.tableSeq;
      columnLimitNote.hidden = !collapsible && !addColumn.disabled;
      columnLimitNote.textContent = tableSeq >= SUBCLASS_LIMITS.tableSeq ? "已達欄位序號上限" : "最多 " + SUBCLASS_LIMITS.tableColumns + " 欄";
      renderTableGrid();
      // 等級表改了：次數資源的「等於等級表」下拉、骰式預覽跟著換。
      notify();
    }
    function addTableColumn(column = null, focus = false) {
      const index = nextIndex();
      const value = column || { n: ++tableSeq, label: "", values: [] };
      const wrap = element("div", "user-subclass-table__column");
      const legend = element("span", "user-subclass-table__legend");
      const label = textInput(`${prefix}-table-label-${index}`, value.label, SUBCLASS_LIMITS.tableLabel);
      label.setAttribute("aria-label", "欄名");
      label.placeholder = collapsible ? "欄名，例如 潮紋次數" : "欄名，例如 鏽紋骰";
      const kindNote = element("span", "user-subclass-table__kind");
      const remove = element("button", "user-content-item__remove", "刪除這欄");
      remove.type = "button";
      const storedRows = new Map((value.values || []).map(row => [row.level, row]));
      const cells = Array.from({ length: MAX_LEVEL }, (_, levelIndex) => {
        const stored = storedRows.get(levelIndex + 1);
        const input = textInput(`${prefix}-table-${index}-${levelIndex + 1}`, stored ? String(stored.value) : "", 6, { truncate: false });
        input.spellcheck = false;
        input.classList.add("user-subclass-table__cell");
        return input;
      });
      const entry = { n: value.n, label, legend, kindNote, cells, wrap, storedRows, extras: extrasOf(column, ["n", "label", "kind", "values"]) };
      wrap.append(legend, label, kindNote, remove);
      // 欄名與這一欄各格的錯誤訊息接在這一欄下面（格子在下面的表裡，訊息放這裡才看得到是哪一欄）。
      [label, ...cells].forEach(input => { const message = fieldMessages.get(input); if (message) wrap.appendChild(message); });
      label.addEventListener("input", syncTable);
      cells.forEach(input => input.addEventListener("input", () => {
        syncTableColumn(entry);
        notify();
      }));
      remove.addEventListener("click", () => {
        tableColumns = tableColumns.filter(item => item !== entry);
        wrap.remove();
        syncTable();
        addColumn.focus();
      });
      tableColumnList.appendChild(wrap);
      tableColumns.push(entry);
      allColumns.set(entry.n, entry);
      syncTable();
      if (focus) label.focus();
    }
    addColumn.addEventListener("click", () => addTableColumn(null, true));
    (draft.table || []).forEach(column => addTableColumn(column));
    syncTable();

    ready = true;
    return {
      box: tableSection,
      current: editorTable,
      hasColumn: n => tableColumns.some(column => column.n === n),
      columnLabel: n => allColumns.get(n)?.label.value.trim() || ("欄 " + n),
      sequence: () => tableSeq ? { tableSeq } : {},
      setReferenceMessage(text) {
        referenceMessage.textContent = text;
        referenceMessage.hidden = !text;
      },
      showReferences() {
        tableSection.open = true;
        referenceMessage.focus();
        referenceMessage.scrollIntoView({ block: "center" });
      },
      read(flag = () => {}) {
        // 等級表：欄名規則、同一欄要同一種、至少填一格；看不懂的格點名。
        const table = [];
        const tableLabels = new Map();
        tableColumns.forEach((column, columnIndex) => {
          const label = column.label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          const problem = tableLabelProblem(label);
          if (problem) flag(problem, column.label, !column.label.value.length);
          else if (tableLabels.has(label)) flag(`和欄 ${tableLabels.get(label) + 1} 同名。`, column.label);
          tableLabels.set(label, columnIndex);
          const cells = columnCells(column);
          const unreadable = cells.find(cell => cell.raw === null);
          if (unreadable) flag("請寫數字（3）、一顆骰（d8）或幾顆骰（2d6）。", unreadable.input);
          const parsed = cells.map(cell => cell.raw === null ? null : parseTableCell(cell.raw));
          const badIndex = parsed.findIndex((cell, index) => !cell && cells[index].raw !== null);
          if (badIndex >= 0) flag(`數字請填 0～${SUBCLASS_LIMITS.tableNumber}；骰子最多 ${SUBCLASS_LIMITS.tableDiceCount} 顆、骰面 d3～d100。`, cells[badIndex].input);
          if (!cells.length) flag(`「${label || `欄 ${columnIndex + 1}`}」這一欄還沒填任何值；不要的話按「刪除這欄」。`, column.cells[0]);
          const kind = parsed.length && parsed.every(Boolean) ? tableColumnKind(parsed) : null;
          if (parsed.length && parsed.every(Boolean) && !kind) {
            const firstIsNumber = parsed[0].kind === "number";
            const firstMismatch = parsed.findIndex(cell => (cell.kind === "number") !== firstIsNumber);
            const field = cells[collapsible ? firstMismatch : 0].input;
            flag(`「${label || `欄 ${columnIndex + 1}`}」這一欄有數字也有骰子，請統一寫法。`, field);
          }
          if (kind) table.push({ n: column.n, label, kind, values: readRows(column, cells), ...column.extras });
        });
        return table;
      }
    };
  }

  function createClassFeatureTableEditor({ draft, onChange }) {
    let index = 0;
    const editor = createFeatureTableEditor({ prefix: "user-cl", draft, nextIndex: () => ++index, collapsible: true, onChange });
    return withGrantFieldValidation(editor);
  }

  function createClassFeatureOptionEditor({ index, nextIndex, value, level, classId, editorTable, optionTextUsed, syncOptionCounts, createTemplateEditor }) {
    const editor = createFeatureOptionEditor({ prefix: "user-cl", index, nextIndex, value, level, editorTable,
      editorContext: () => subclassNameContext(classId, editorTable()), optionTextUsed, syncOptionCounts, strictFixedChoices: true, createTemplateEditor, armorModes: true, classChoices: true });
    return withGrantFieldValidation({
      ...editor,
      read(flag = () => {}) {
        const armorMode = editor.readArmorMode(flag);
        const optionSet = editor.read(flag, editorTable());
        const crafting = editor.readCrafting(flag, optionSet);
        return { optionSet, crafting, alchemy: editor.readAlchemy(flag, crafting), armorMode };
      }
    });
  }

  const builtinStateChoices = (classId = "", restrict = false) => Object.entries(BUILTIN_TOGGLE_STATES)
    .filter(([, definition]) => !restrict || definition.classId === classId)
    .sort(([, first], [, second]) => Number(second.classId === classId) - Number(first.classId === classId))
    .map(([id, definition]) => [id, definition.label]);

  function createToggleStatePicker(id, value, getChoices, emptyLabel = "不限") {
    const select = selectInput(id, [], "");
    attachFieldMessage(select);
    let selected = value || "";
    select.addEventListener("change", () => { selected = select.value; });
    function sync() {
      const groups = getChoices();
      select.replaceChildren(new Option(emptyLabel, ""));
      groups.forEach(([label, choices]) => {
        if (!choices.length) return;
        const group = document.createElement("optgroup");
        group.label = label;
        choices.forEach(([id, name]) => group.appendChild(new Option(name, id)));
        select.appendChild(group);
      });
      if (selected && !isValid()) select.appendChild(new Option("（找不到原狀態，請改選）", selected));
      select.value = selected;
    }
    function isValid() {
      return getChoices().some(([, choices]) => choices.some(([id]) => id === selected));
    }
    sync();
    return { select, sync, isValid };
  }

  const defaultStateChoices = () => [["內建狀態", builtinStateChoices()]];

  // 開啟狀態與使用按鈕共用同一組資源選項與等級檢查。
  function createFeatureUseEditor(getTargets, fieldId, existingUse, label,
    { onChange, missingMessage = "這項資源已不在，請改選。", allowSpellSlot = false } = {}) {
    const targetsForUse = () => [...getTargets(), ...(allowSpellSlot ? [{ value: "spellSlot", text: "法術位" }] : [])];
    const initialUse = existingUse ? existingUse.from === "self" ? "self"
      : existingUse.from === "feature" ? "f:" + existingUse.n
        : existingUse.from === "spellSlot" ? "spellSlot" : "c:" + existingUse.key : "";
    const select = selectInput(fieldId("use"), [["", "不消耗"]], "");
    select.setAttribute("aria-label", label);
    const message = attachFieldMessage(select);
    const cost = selectInput(fieldId("cost"), Array.from({ length: SUBCLASS_LIMITS.poolCost }, (_, offset) => [String(offset + 1), String(offset + 1)]),
      String(existingUse?.cost || 1));
    cost.setAttribute("aria-label", "消耗點數");
    const unit = element("span", "user-content-choice-text");
    const box = element("div", "user-content-choice-row user-subclass-action-use");
    const minLevel = allowSpellSlot ? selectInput(fieldId("slot-min-level"), Array.from({ length: 9 }, (_, index) => {
      const level = String(index + 1);
      return [level, level + " 環"];
    }), String(existingUse?.minLevel || 1)) : null;
    const minLevelField = minLevel && labeled("最低環位", minLevel);
    box.append(element("span", "user-content-choice-text", label), select, cost, unit);
    if (minLevelField) box.appendChild(minLevelField);
    if (message) box.appendChild(message);
    let selected = initialUse;
    select.addEventListener("change", () => { selected = select.value; sync(); onChange?.(); });
    function sync() {
      const targets = targetsForUse();
      select.replaceChildren(new Option("不消耗", ""), ...targets.map(target => new Option(target.text, target.value)));
      if (selected && !targets.some(target => target.value === selected)) select.appendChild(new Option("（這項資源已不在，請改選）", selected));
      select.value = selected;
      const target = targets.find(item => item.value === selected);
      cost.hidden = !target?.points;
      if (minLevelField) minLevelField.hidden = selected !== "spellSlot";
      unit.textContent = !selected ? "" : selected === "spellSlot" ? "1 個" : target?.points ? "點" : "1 次";
    }
    return {
      box, sync,
      read(flag, level, levelMessage, levelField = select) {
        if (!selected) return null;
        if (selected === "spellSlot") return { from: "spellSlot", minLevel: Number(minLevel.value) };
        const target = targetsForUse().find(item => item.value === selected);
        if (!target) flag(missingMessage, select);
        else if (target.level > level) flag(levelMessage(target.level), levelField);
        const use = selected === "self" ? { from: "self" } : selected.startsWith("f:")
          ? { from: "feature", n: Number(selected.slice(2)) } : { from: "class", key: selected.slice(2) };
        const points = Number(cost.value);
        if (target?.points && (points !== 1 || !existingUse || selected !== initialUse || existingUse.cost !== undefined)) use.cost = points;
        return { ...use, ...extrasOf(existingUse, ["from", "n", "key", "cost", ...(existingUse?.from === "spellSlot" ? ["minLevel"] : [])]) };
      }
    };
  }

  function createFeatureStateEditor({ prefix, definition, getTargets, getLevel, onStateChange, ownerLabel }) {
    const box = element("fieldset", "user-content-box user-content-compact user-subclass-state");
    box.appendChild(element("legend", "", `${ownerLabel === "種族" ? "種族特質" : ownerLabel}狀態（選填）`));
    const enabled = choice("checkbox", { id: prefix + "-enabled", checked: Boolean(definition), text: "在跑團模式中手動啟用或結束" });
    const limitNote = ["專長", "種族"].includes(ownerLabel) ? null : element("p", "user-content-note", `每個${ownerLabel}最多 ${CUSTOM_WORK_STATE_MAX} 個狀態。`);
    const fieldsBox = element("div", "user-content-list");
    const label = textInput(prefix + "-label", definition?.label || "", 6, { truncate: false });
    const preview = element("p", "user-content-note");
    const resource = createFeatureUseEditor(getTargets, name => prefix + "-" + name, definition?.start?.use, "啟用時消耗",
      { missingMessage: ownerLabel === "職業" ? "請重新選擇要消耗的資源，或改為不消耗。" : undefined });
    const endsOn = Object.entries(CUSTOM_STATE_ENDS_ON).map(([key, text]) =>
      compactCheck(prefix + "-" + key, key, definition?.endsOn?.includes(key) === true, text));
    const endings = element("div", "user-content-ticks");
    endings.append(...endsOn.map(check => check.label));
    const endConditions = ownerLabel === "子職" ? compactLine("自動結束條件", endings).line : element("div", "user-content-field");
    if (ownerLabel !== "子職") {
      const title = element("span", "user-content-field__head", "自動結束條件");
      title.id = prefix + "-end-conditions";
      endConditions.setAttribute("role", "group");
      endConditions.setAttribute("aria-labelledby", title.id);
      endConditions.append(title, endings);
    }
    const keep = choice("checkbox", { id: prefix + "-keep", checked: definition?.keepOnLongRest === true, text: "長休後保留狀態" });
    const casting = choice("checkbox", { id: prefix + "-casting", checked: definition?.blocksCasting === true, text: "啟用時結束專注，生效期間無法施法" });
    const hp = definition?.temporaryHp;
    const hpOptions = [["", "不獲得"], ...(["專長", "種族"].includes(ownerLabel) ? [] : [["classLevel", "職業等級 × N"]]),
      ["level", "角色等級 × N"], ["fixed", "固定 N"]];
    const hpChoice = selectInput(prefix + "-hp-kind", hpOptions, hp?.kind || "");
    const multiplier = numberInput(prefix + "-hp-multiplier", hp?.multiplier || 1, 1, 5);
    const fixed = numberInput(prefix + "-hp-value", hp?.value || 1, 1, 50);
    const multiplierField = labeled("乘以幾倍（1～5）", multiplier);
    const fixedField = labeled("臨時 HP（1～50）", fixed);
    const refresh = () => {
      fieldsBox.hidden = !enabled.input.checked;
      const value = cleanToggleStateLabel(label.value);
      preview.textContent = value ? "跑團顯示「" + value + "中」。" : "最多 6 字。";
      multiplierField.hidden = !["classLevel", "level"].includes(hpChoice.value);
      fixedField.hidden = hpChoice.value !== "fixed";
    };
    enabled.input.addEventListener("change", () => { refresh(); onStateChange(); });
    label.addEventListener("input", () => { refresh(); onStateChange(); });
    hpChoice.addEventListener("change", refresh);
    fieldsBox.append(labeled("狀態名稱", label), preview, resource.box, endConditions,
      keep.row, element("p", "user-content-note", "請在能力說明填寫時限，跑團時自行計時。"),
      casting.row, labeled("啟用時獲得臨時 HP", hpChoice), multiplierField, fixedField);
    box.append(enabled.row, ...(limitNote ? [limitNote] : []), fieldsBox);
    refresh();
    return {
      box, enabled: enabled.input, label, syncUse: resource.sync,
      setLimit(full) {
        enabled.input.disabled = full && !enabled.input.checked;
        if (limitNote) limitNote.hidden = !enabled.input.disabled;
      },
      read(flag = () => {}) {
        if (!enabled.input.checked) return null;
        const name = cleanToggleStateLabel(label.value);
        if (!name) flag(ownerLabel === "子職" ? "請填寫 1～6 字的狀態名稱。"
          : label.value.trim() ? "狀態名稱請填 1～6 字。" : "請填寫狀態名稱。", label);
        const result = { ...extrasOf(definition, ["label", "start", "endsOn", "blocksCasting", "temporaryHp", "keepOnLongRest"]), label: name };
        if (keep.input.checked) result.keepOnLongRest = true;
        const use = resource.read(flag, getLevel(), level => "這項資源要到 " + level + " 級才有，請改選。");
        if (use) result.start = { use };
        const selected = endsOn.filter(check => check.input.checked).map(check => check.input.value);
        if (selected.length) result.endsOn = selected;
        if (casting.input.checked) result.blocksCasting = true;
        if (hpChoice.value) {
          const isFixed = hpChoice.value === "fixed";
          const input = isFixed ? fixed : multiplier;
          const limit = isFixed ? 50 : 5;
          const amount = Number(input.value);
          if (!Number.isInteger(amount) || amount < 1 || amount > limit) flag("請填 1～" + limit + "。", input);
          result.temporaryHp = { kind: hpChoice.value, [isFixed ? "value" : "multiplier"]: amount };
        }
        return result;
      }
    };
  }

  // ── 能力的次數資源與跑團按鈕（4b，規劃 21.18）──
  const SHORT_RECOVERY_OPTIONS = Object.entries(RESOURCE_SHORT_RECOVERY);
  const shortValue = text => text === "all" ? "all" : Number(text);
  const shortText = (value, unit) => value === 1 ? "短休恢復 1 " + unit : RESOURCE_SHORT_RECOVERY[String(value)];
  // 恢復方式的摘要：「3～5 級短休不恢復；6 級起短休恢復 1 次。長休全部恢復。」（沒有分段時「短休不恢復，長休全部恢復。」）
  function recoverySummary(featureLevel, short, stages, unit) {
    if (!stages.length) return `${shortText(short, unit)}，長休全部恢復。`;
    const parts = [];
    let from = featureLevel;
    let current = short;
    stages.forEach(stage => {
      parts.push(`${from === stage.level - 1 ? `${from} 級` : `${from}～${stage.level - 1} 級`}${shortText(current, unit)}`);
      from = stage.level;
      current = stage.short;
    });
    parts.push(`${from} 級起${shortText(current, unit)}`);
    return `${parts.join("；")}。長休全部恢復。`;
  }

  function createFeatureResourceEditor({ resource, fieldId, nextIndex, getLevel, getClassLevel, editorTable, onUseChange, mainClass = false }) {
    const box = element("fieldset", "user-content-box user-content-resource user-subclass-resource");
    box.appendChild(element("legend", "", "次數資源（選填）"));
    const enabled = mainClass ? null : choice("checkbox", { id: fieldId("enabled"), checked: Boolean(resource), text: "這項能力有使用次數" });
    const fieldsBox = element("div", "user-content-resource-fields");
    const usesKind = resource?.uses.kind || "fixed";
    const count = numberInput(fieldId("count"), resource?.uses.count ?? (mainClass ? "" : 1), 1, RESOURCE_MAX_USES);
    count.setAttribute("aria-label", "固定次數");
    const ability = selectInput(fieldId("ability"), ABILITIES, resource?.uses.ability || "wis");
    ability.setAttribute("aria-label", "等於哪一項屬性的調整值");
    const tableColumn = selectInput(fieldId("column"), [], "");
    tableColumn.setAttribute("aria-label", mainClass ? "等級表數字欄" : "等於等級表的哪一欄");
    attachFieldMessage(tableColumn);
    const usesRadio = (kind, text, extra) => choice("radio", { name: fieldId("uses"), id: fieldId("uses-" + kind),
      value: kind, checked: kind === usesKind, text, extra });
    const tableNote = element("span", "user-content-choice-text");
    const usesRows = mainClass ? [] : [
      usesRadio("fixed", "固定", [count, "次"]),
      usesRadio("proficiency", "等於熟練加值"),
      usesRadio("ability", "等於", [ability, "調整值（至少 1）"]),
      usesRadio("table", "等於等級表", [tableColumn, tableNote]),
      ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label))
    ];
    const tableRadio = usesRows[3]?.input;
    const source = mainClass ? selectInput(fieldId("source"), [["fixed", "固定次數"], ["proficiency", "等於熟練加值"],
      ["ability", "等於屬性調整值（至少 1）"], ["table", "等於等級表"], ...combinedUsesKinds], usesKind) : null;
    const combined = createCombinedUsesEditor(fieldId("combined"), resource?.uses, editorTable);
    const kindValue = () => source?.value || usesRows.find(({ input }) => input.checked)?.input.value || "fixed";
    const isEnabled = () => enabled ? enabled.input.checked : kindValue() !== "fixed" || Boolean(count.value);
    const customCount = mainClass ? labeled("最多可用次數（選填）", count) : null;
    const customAbility = mainClass ? labeled("屬性調整值（至少 1）", ability) : null;
    const customColumn = mainClass ? labeled("等級表數字欄", tableColumn) : null;
    const short = selectInput(fieldId("short"), SHORT_RECOVERY_OPTIONS, String(resource?.recover.short ?? 0));
    short.setAttribute("aria-label", mainClass ? "短休恢復" : "短休");
    const recoveryRow = element("div", "user-content-choice-row");
    recoveryRow.append(short, element("span", "user-content-choice-text", "長休全部恢復"));
    const stageList = element("div", "user-subclass-stage-list");
    const addStage = element("button", "user-content-add", "＋之後的等級改恢復方式");
    addStage.type = "button";
    if (mainClass) addStage.id = fieldId("add-stage");
    const stageLimit = element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.recoverStages} 段`);
    const stageTools = element("div", "user-content-tools");
    stageTools.append(addStage, stageLimit);
    const summaryLine = element("p", "user-content-note user-subclass-recovery-summary");
    summaryLine.setAttribute("aria-live", "polite");
    const pool = choice("checkbox", { id: fieldId("pool"), checked: resource?.pool === true, text: "改成點數池：跑團時顯示剩餘點數，每次使用可以扣 1～5 點。" });
    const shownUnit = () => mainClass && pool.input.checked ? "點" : "次";
    const share = mainClass ? choice("checkbox", { id: fieldId("share"), checked: resource?.shareWithSubclass === true,
      text: "允許子職和選項庫使用這個資源" }) : null;
    const label = textInput(fieldId("label"), resource?.label || "", LIMITS.name);
    const labelCounter = counter(label, () => LIMITS.name);
    const details = element("div", "user-content-resource-fields");
    details.append(recoveryRow, stageList, stageTools, summaryLine, pool.row,
      labeled("資源名稱（選填，預設是能力名稱）", label, labelCounter.output));
    let countUnit;
    if (mainClass) {
      const amount = element("div", "user-content-choice-row");
      countUnit = element("span", "user-content-choice-text");
      count.replaceWith(amount);
      amount.append(count, countUnit);
      fieldsBox.append(labeled("次數來源", source), customCount, customAbility, customColumn, tableNote, combined.box, details);
      details.append(share.row, element("p", "user-content-note", "子職或選項庫仍須在各自的「使用」設定中選擇這個資源。"));
      box.appendChild(fieldsBox);
    } else {
      fieldsBox.append(...usesRows.map(item => item.row), combined.box, ...details.children);
      box.append(enabled.row, fieldsBox);
    }
    let stages = [];
    const stageLevelOptions = () => {
      const from = getLevel() || 1;
      return Array.from({ length: MAX_LEVEL - from }, (_, offset) => String(from + offset + 1));
    };
    function syncSummary() {
      const featureLevel = getLevel() || 1;
      const list = stages.map(stage => ({ level: Number(stage.level.value), short: shortValue(stage.short.value) }))
        .filter(stage => Number.isInteger(stage.level)).sort((a, b) => a.level - b.level);
      const unit = shownUnit();
      summaryLine.textContent = recoverySummary(featureLevel, shortValue(short.value), list, unit);
      if (mainClass) {
        countUnit.textContent = unit;
        customCount.querySelector("label").textContent = "最多可用" + unit + "數（選填）";
        count.setAttribute("aria-label", "固定" + unit + "數");
        source.options[0].text = "固定" + unit + "數";
        [short, ...stages.map(stage => stage.short)].forEach(select => {
          select.options[1].text = shortText(1, unit);
        });
      }
    }
    function addStageRow(stage = null, focus = false) {
      const stageIndex = nextIndex();
      const options = stageLevelOptions();
      if (!options.length) return;
      const used = new Set(stages.map(item => item.level.value));
      const initialLevel = stage ? String(stage.level) : options.find(option => !used.has(option)) || options[0];
      const line = element("div", "user-content-choice-row user-subclass-stage");
      const levelSelect = selectInput(fieldId("stage-level", stageIndex), options.map(option => [option, option]), initialLevel);
      if (stage && !options.includes(initialLevel)) {
        levelSelect.appendChild(new Option(initialLevel, initialLevel));
        levelSelect.value = initialLevel;
      }
      levelSelect.setAttribute("aria-label", "從幾級起");
      const shortSelect = selectInput(fieldId("stage-short", stageIndex), SHORT_RECOVERY_OPTIONS,
        String(stage ? stage.short : (shortValue(short.value) === 0 ? 1 : "all")));
      shortSelect.setAttribute("aria-label", "那一級起的短休");
      const shortMessage = attachFieldMessage(shortSelect);
      const removeStage = element("button", "user-content-item__remove", "移除");
      removeStage.type = "button";
      const entry = { level: levelSelect, short: shortSelect, line, original: stage };
      line.append(element("span", "user-content-choice-text", "從"), levelSelect, element("span", "user-content-choice-text", "級起"), shortSelect, removeStage);
      const message = attachFieldMessage(levelSelect);
      line.append(message, shortMessage);
      [levelSelect, shortSelect].forEach(select => select.addEventListener("change", syncSummary));
      removeStage.addEventListener("click", () => {
        stages = stages.filter(item => item !== entry);
        line.remove();
        syncControls();
        addStage.focus();
      });
      stageList.appendChild(line);
      stages.push(entry);
      syncControls();
      if (focus) levelSelect.focus();
    }
    addStage.addEventListener("click", () => addStageRow(null, true));
    (resource?.recover.byLevel || []).forEach(stage => addStageRow(stage));
    // 「等於等級表」的下拉：等級表的數字欄（欄名照編輯中的；存的是欄的 n）。
    function syncTableOptions() {
      combined.syncColumns();
      const previous = tableColumn.value || (resource?.uses.kind === "table" ? String(resource.uses.column) : "");
      const numberColumns = editorTable().filter(column => column.kind === "number");
      tableColumn.replaceChildren(...(numberColumns.length ? numberColumns.map(column => new Option(column.label, String(column.n)))
        : [new Option("等級表沒有數字欄", "")]));
      if (previous && !numberColumns.some(column => String(column.n) === previous)) {
        const stale = new Option("（這一欄已不在或不是數字）", previous);
        tableColumn.appendChild(stale);
      }
      tableColumn.value = previous && Array.from(tableColumn.options).some(option => option.value === previous) ? previous : tableColumn.options[0]?.value || "";
      const column = numberColumns.find(item => String(item.n) === tableColumn.value);
      const level = getClassLevel();
      const current = column && level ? tableValueAt(column, level) : null;
      tableNote.textContent = column ? (Number.isInteger(current) ? `（目前 ${current} ${shownUnit()}）` : "（那一級還沒有值時不出現）") : "";
      if (tableRadio) tableRadio.disabled = !numberColumns.length && !(resource?.uses.kind === "table");
    }
    function syncControls() {
      const on = isEnabled();
      const kind = kindValue();
      combined.sync(kind);
      fieldsBox.hidden = !mainClass && !on;
      if (mainClass) {
        details.hidden = !on;
        customCount.hidden = kind !== "fixed";
        customAbility.hidden = kind !== "ability";
        customColumn.hidden = kind !== "table";
        tableNote.hidden = kind !== "table";
      }
      count.disabled = kind !== "fixed";
      ability.disabled = kind !== "ability";
      tableColumn.disabled = kind !== "table";
      addStage.disabled = stages.length >= SUBCLASS_LIMITS.recoverStages || !stageLevelOptions().length;
      stageLimit.hidden = stages.length < SUBCLASS_LIMITS.recoverStages;
      syncSummary();
      onUseChange();
    }
    enabled?.input.addEventListener("change", syncControls);
    source?.addEventListener("change", syncControls);
    if (mainClass) count.addEventListener("input", syncControls);
    usesRows.forEach(({ input }) => input.addEventListener("change", syncControls));
    short.addEventListener("change", syncSummary);
    pool.input.addEventListener("change", () => {
      if (mainClass) {
        syncSummary();
        syncTableOptions();
      }
      onUseChange();
    });
    label.addEventListener("input", onUseChange);
    syncTableOptions();
    syncControls();
    return {
      box,
      enabled: enabled?.input, isEnabled,
      columnReference: () => kindValue() === "abilityTable" ? combined.columnReference() : kindValue() === "table" ? Number(tableColumn.value) || null : null,
      isPool: () => isEnabled() && pool.input.checked,
      label: () => label.value.trim(),
      // 能力等級改了：分段的等級只能比能力等級高。
      onLevelChange() {
        const options = stageLevelOptions();
        stages.forEach(stage => {
          const previous = stage.level.value;
          stage.level.replaceChildren(...options.map(option => new Option(option, option)));
          if (options.includes(previous)) stage.level.value = previous;
          else {
            stage.level.appendChild(new Option(previous, previous));
            stage.level.value = previous;
          }
        });
        syncControls();
      },
      onTableChange: syncTableOptions,
      sync: syncControls,
      read(flag = () => {}) {
        if (!isEnabled()) return null;
        const kind = kindValue();
        const fixed = Number(count.value);
        if (kind === "fixed" && (!Number.isInteger(fixed) || fixed < 1 || fixed > RESOURCE_MAX_USES)) flag(`固定次數請填 1～${RESOURCE_MAX_USES}。`, count);
        if (kind === "table" && !editorTable().some(column => column.kind === "number" && String(column.n) === tableColumn.value)) {
          flag("請在等級表加一個數字欄，或改用其他次數。", tableColumn);
        }
        const featureLevel = getLevel() || 1;
        const byLevel = [];
        let previous = shortValue(short.value);
        stages.map(stage => ({ stage, level: Number(stage.level.value), short: shortValue(stage.short.value) })).sort((a, b) => a.level - b.level)
          .forEach(({ stage, level, short: stageShort }) => {
            if (!Number.isInteger(level) || level <= featureLevel) flag(`要比這項能力的等級（${featureLevel}）高。`, stage.level);
            else if (byLevel.some(item => item.level === level)) flag(`${level} 級寫了兩次。`, stage.level);
            else if (stageShort === previous) flag("和前一段的恢復方式一樣，不用另外寫。", stage.short);
            byLevel.push({ ...extrasOf(stage.original, ["level", "short"]), level, short: stageShort });
            previous = stageShort;
          });
        const resourceName = label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
        if (!resourceName && label.value.length) flag("資源名稱不能只有空白；不填就用能力名稱。", label);
        return {
          uses: isCombinedUses(kind) ? combined.read(kind, flag) : kind === "fixed" ? { kind, count: fixed } : kind === "ability" ? { kind, ability: ability.value }
            : kind === "table" ? { kind, column: Number(tableColumn.value) } : { kind: "proficiency" },
          recover: { short: shortValue(short.value), ...(byLevel.length ? { byLevel } : {}) },
          ...(resourceName ? { label: resourceName } : {}),
          ...(pool.input.checked ? { pool: true } : {}),
          ...(share?.input.checked ? { shareWithSubclass: true } : {}),
          ...extrasOf(resource, ["uses", "recover", "label", "pool", ...(share ? ["shareWithSubclass"] : [])])
        };
      }
    };
  }

  function createFeatureActionsEditor({ row, value, fieldId, nextIndex, getTargets, stateChoices, editorContext,
    mainClass = false, onActionsChange = () => {} }) {
    let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
    row.actionRows = [];
    const section = element("section", "user-content-section user-subclass-actions");
    section.append(element("h3", "user-content-section__title", "跑團按鈕（選填）"),
      element("p", "user-content-note", `每項能力最多 ${SUBCLASS_LIMITS.actionsPerFeature} 個按鈕，會出現在跑團「行動」頁對應的分頁。`
        + (mainClass ? "有設定消耗時，確認後會扣除；有填骰式時才會擲骰。"
          : "填寫骰式後，跑團說明會多一個擲骰按鈕；設定扣資源時，按鈕會改成「使用能力」，按下後先扣資源再擲骰。")));
    const list = element("div", "user-content-list");
    const addAction = element("button", "user-content-add", "＋新增跑團按鈕");
    addAction.type = "button";
    if (mainClass) addAction.id = fieldId("add");
    const actionLimitNote = element("span", "user-content-note");
    const actionTools = element("div", "user-content-tools");
    actionTools.append(addAction, actionLimitNote);
    section.append(list, actionTools);

    function syncLimits(workFull = false) {
      row.actionRows.forEach((action, position) => { action.legend.textContent = "跑團按鈕 " + (position + 1); });
      const full = row.actionRows.length >= SUBCLASS_LIMITS.actionsPerFeature;
      const sequenceFull = actionSeq >= SUBCLASS_LIMITS.actionSeq;
      addAction.disabled = full || sequenceFull || workFull;
      actionLimitNote.hidden = !addAction.disabled;
      actionLimitNote.textContent = full ? "最多 " + SUBCLASS_LIMITS.actionsPerFeature + " 個按鈕"
        : sequenceFull ? "這項能力的按鈕已達序號上限。" : "一個子職最多 " + SUBCLASS_LIMITS.actionsPerSubclass + " 個跑團按鈕";
    }
    function actionListChanged() {
      syncLimits();
      onActionsChange();
    }

    function addActionRow(action = null, focus = false) {
      if (!action && addAction.disabled) return;
      const featureLevel = Number(row.level.value) || 1;
      const current = action || { n: ++actionSeq, mode: "action", label: row.name.value.trim().slice(0, LIMITS.name), level: featureLevel };
      const index = mainClass ? current.n : nextIndex();
      const fieldset = element("fieldset", "user-content-item user-content-item--action");
      const legend = element("legend", "user-content-item__legend");
      const mode = selectInput(fieldId("mode", index), Object.entries(ACTION_MODES), current.mode);
      const label = textInput(fieldId("label", index), current.label, LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      const level = numberInput(fieldId("level", index), current.level, 1, MAX_LEVEL);
      const grid = element("div", "user-content-action-grid");
      const levelField = labeled("幾級起出現", level);
      const levelNote = mainClass ? element("p", "user-content-note", "出現等級不能早於這項能力的取得等級。") : null;
      if (levelNote) levelField.append(levelNote);
      label.required = true;
      grid.append(labeled("動作類型", mode), labeled("按鈕名稱（必填）", label, labelCounter.output), levelField);
      const resource = createFeatureUseEditor(getTargets, name => fieldId(name, index), current.use, "使用時消耗", {
        allowSpellSlot: true, onChange: updateDicePreview,
        missingMessage: mainClass ? "請重新選擇要消耗的資源，或改為不消耗。" : undefined
      });
      const statePicker = createToggleStatePicker(fieldId("while", index), current.while, stateChoices);
      const syncUse = () => { resource.sync(); updateDicePreview(); };
      // 骰式：照自訂專長（不截斷、即時預覽、(i)），另外認得這個子職的名稱（編輯中的等級表與職業）。
      const dice = textInput(fieldId("dice", index), current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      dice.spellcheck = false;
      dice.placeholder = "例如 1d8+{感知}";
      const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.id = fieldId("dice-preview", index);
      dicePreview.setAttribute("aria-live", "polite");
      const fieldDescription = dice.getAttribute("aria-describedby");
      const previewDescription = `${dicePreview.id} ${fieldDescription}`;
      dice.setAttribute("aria-describedby", previewDescription);
      const diceReminder = element("p", "user-content-note", "屬性調整值可能是 0 或負數，那時這組骰子不會擲。");
      const syncDiceNotice = invalid => {
        if (!mainClass) return;
        dicePreview.hidden = invalid && dice.hasAttribute("aria-invalid");
        dice.setAttribute("aria-describedby", dicePreview.hidden ? fieldDescription : previewDescription);
      };
      function updateDicePreview() {
        const template = dice.value.trim();
        const context = editorContext();
        const parsed = template ? parseDiceTemplate(template, context) : null;
        syncDiceNotice(Boolean(parsed && !parsed.ok));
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
        const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(context));
        const skipped = describeSkippedDice(resolved.skipped);
        dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
          : resolved.reason === "missing" ? `目前會擲：角色卡沒有${nameWord(resolved.name, context)}，按下時不擲骰。`
            : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
      }
      dice.addEventListener("input", updateDicePreview);
      const diceField = labeled("骰式（選填）", dice, diceCounter.output);
      attachNameTips(diceField, dice, { kind: "dice", context: editorContext });
      diceField.append(dicePreview, diceReminder);
      const remove = element("button", "user-content-item__remove", "移除這個按鈕");
      remove.type = "button";
      const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
      const entry = { n: current.n, fieldset, legend, mode, label, level, levelNote, resource, statePicker, dice, syncUse, updateDicePreview, syncDiceNotice,
        resolutionEditor, extras: extrasOf(action, ["n", "mode", "label", "level", "dice", "use", "while", "resolution"]) };
      remove.addEventListener("click", () => {
        row.actionRows = row.actionRows.filter(item => item !== entry);
        fieldset.remove();
        actionListChanged();
        addAction.focus();
      });
      fieldset.append(legend, grid, resource.box, labeled("只在指定狀態下顯示", statePicker.select), diceField, resolutionEditor.element, remove);
      list.appendChild(fieldset);
      row.actionRows.push(entry);
      syncUse();
      actionListChanged();
      if (focus) mode.focus();
    }
    addAction.addEventListener("click", () => addActionRow(null, true));
    (value.actions || []).forEach(action => addActionRow(action));
    syncLimits();
    return {
      box: section, syncLimits,
      syncUse: () => row.actionRows.forEach(entry => entry.syncUse()),
      syncStates: () => row.actionRows.forEach(entry => entry.statePicker.sync()),
      nextSeq: () => actionSeq,
      read(flag = () => {}, context = editorContext()) {
        const featureLevel = Number(row.level.value) || 1;
        return row.actionRows.map(entry => {
          const label = entry.label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!label) flag("按鈕名稱不能只有空白。", entry.label, !entry.label.value.length);
          const level = Number(entry.level.value);
          const invalidLevel = !Number.isInteger(level) || level < featureLevel || level > MAX_LEVEL;
          if (invalidLevel) {
            flag(mainClass ? "出現等級不能早於這項能力的取得等級，且須為 1～20 的整數。"
              : "請填 " + featureLevel + "～" + MAX_LEVEL + " 級（不能比這項能力早出現）。", entry.level);
          }
          if (entry.levelNote) entry.levelNote.hidden = invalidLevel && entry.level.hasAttribute("aria-invalid");
          const diceText = entry.dice.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          const parsed = diceText ? parseDiceTemplate(diceText, context) : null;
          if (parsed && !parsed.ok) flag(parsed.error, entry.dice);
          entry.syncDiceNotice(Boolean(parsed && !parsed.ok));
          const use = entry.resource.read(flag, level, min => "這項資源要到 " + min + " 級才有，按鈕要從 " + min + " 級起出現。", entry.level);
          const whileState = entry.statePicker.select.value;
          if (whileState && !entry.statePicker.isValid()) flag("請重新選擇狀態，或改為不限。", entry.statePicker.select);
          return { n: entry.n, mode: entry.mode.value, label, level, ...(diceText ? { dice: diceText } : {}),
            ...(use ? { use } : {}), ...(whileState ? { while: whileState } : {}), ...readResolutionField(entry.resolutionEditor, flag), ...entry.extras };
        });
      }
    };
  }

  function createStateGrantEditor({ prefix, nextIndex, value = [], stateChoices = defaultStateChoices }) {
    const box = element("fieldset", "user-content-box user-content-compact user-content-state-grants");
    const list = element("div", "user-content-grant-list");
    const add = element("button", "user-content-add", "＋ 新增一組效果");
    add.type = "button";
    const limit = element("p", "user-content-note", "已達 2 組上限。刪除一組後即可新增。");
    const note = element("p", "user-content-note", "指定的狀態在跑團模式生效時，才會套用效果。");
    let rows = [];
    function updateLimit() {
      add.disabled = rows.length >= STATE_GRANT_MAX;
      limit.hidden = rows.length < STATE_GRANT_MAX;
    }
    function addRow(entry = {}, focus = false) {
      const rowPrefix = prefix + "-state-grant-" + nextIndex();
      const group = element("div", "user-content-item");
      const picker = createToggleStatePicker(rowPrefix + "-state", entry.state, stateChoices, "請選擇");
      const remove = element("button", "user-content-item__remove", "刪除這組效果");
      remove.type = "button";
      const editor = createGrantEditor({ prefix: rowPrefix, nextIndex, grants0: entry.grants || {}, fixedOnly: true, strictFixedChoices: true, stateGrants: true,
        legend: "狀態生效時自動給予", allowGrant: key => STATE_GRANT_KEYS.has(key) || (picker.select.value === "druid-wild-shape" && WILD_SHAPE_STATE_GRANT_KEYS.has(key)) });
      const row = { picker, editor, group };
      picker.select.addEventListener("change", editor.syncAllowed);
      remove.addEventListener("click", () => {
        rows = rows.filter(item => item !== row);
        group.remove();
        updateLimit();
        add.focus();
      });
      group.append(labeled("狀態", picker.select), editor.box, remove);
      list.appendChild(group);
      rows.push(row);
      updateLimit();
      if (focus) picker.select.focus();
    }
    add.addEventListener("click", () => addRow({}, true));
    value.forEach(entry => addRow(entry));
    updateLimit();
    box.append(element("legend", "", "依狀態套用的效果（選填）"), note, list, add, limit);
    return {
      box,
      sync() {
        rows.forEach(({ picker, editor }) => { picker.sync(); editor.syncAllowed(); });
      },
      read(flag = () => {}) {
        if (rows.length > STATE_GRANT_MAX) flag(limit.textContent, rows[STATE_GRANT_MAX].picker.select);
        return rows.map(({ picker, editor }) => {
          const state = picker.select.value;
          if (!picker.isValid()) flag("請選擇狀態。", picker.select);
          if (!editor.keys().length) flag("請至少設定一項效果，或刪除這組效果。", picker.select);
          return { state, grants: editor.read(flag) };
        });
      }
    };
  }

  function createHintEditor({ prefix, nextIndex, value = {}, tipsGrantKeys = () => [], tipsContext = () => null, titleName = "此項目的名稱", stateChoices = null }) {
    const index = nextIndex();
    const box = element("fieldset", "user-content-box user-content-compact user-content-hint");
    box.appendChild(element("legend", "", "跑團提示（選填）"));
    const summary = textInput(`${prefix}-summary-${index}`, value.summary || "", SUBCLASS_LIMITS.summary);
    const summaryCounter = counter(summary, () => SUBCLASS_LIMITS.summary);
    const summaryField = labeled("摘要", summary, summaryCounter.output);
    attachNameTips(summaryField, summary, { kind: "text", grantKeys: tipsGrantKeys, context: tipsContext });
    summaryField.appendChild(element("p", "user-content-note", "留空時顯示完整說明。"));
    const panels = Object.entries(HINT_PANELS).map(([panel, text]) => compactCheck(`${prefix}-panel-${index}-${panel}`, panel, Boolean(value.hint?.panels.includes(panel)), text));
    const panelWrap = element("div", "user-content-ticks");
    panelWrap.append(...panels.map(check => check.label));
    const panelLine = compactLine("顯示在", panelWrap);
    // 「顯示在」與四個勾選框同一個小間距，放不下才換行（規劃 21.18）。
    panelLine.line.classList.add("user-content-line--inline");
    const group = selectInput(`${prefix}-group-${index}`, [["ability", "能力提醒"], ["defense", "防禦"]], value.hint?.group === "defense" ? "defense" : "ability");
    group.classList.add("user-content-hint-group");
    group.setAttribute("aria-label", "跑團提示的分組");
    const groupLine = compactLine("分組", group, element("span", "user-content-note", "只影響總覽與技能頁"));
    const picker = stateChoices ? createToggleStatePicker(prefix + "-while-" + index, value.hint?.while, stateChoices) : null;
    const stateField = picker && labeled("只在指定狀態下顯示", picker.select);
    const syncGroup = () => {
      if (stateField) stateField.hidden = !panels.some(check => check.input.checked);
      groupLine.line.hidden = !panels.some(check => ["overview", "skills"].includes(check.input.value) && check.input.checked);
    };
    panels.forEach(check => check.input.addEventListener("change", syncGroup));
    syncGroup();
    box.append(summaryField, panelLine.line, groupLine.line);
    if (stateField) box.appendChild(stateField);
    box.append(element("p", "user-content-note", `至少勾選一頁才會在跑團顯示，標題使用${titleName}。`));
    return {
      box,
      syncStates: () => picker?.sync(),
      read(flag, stripControls) {
        const result = {};
        const text = stripControls(summary.value).trim();
        if (text) result.summary = text;
        else if (summary.value.length) flag("摘要不能只有空白；不填就用整段說明。", summary);
        const checked = panels.filter(check => check.input.checked).map(check => check.input.value);
        if (checked.length) {
          const whileState = picker?.select.value;
          if (whileState && !picker.isValid()) flag("請重新選擇狀態，或改為不限。", picker.select);
          result.hint = { ...extrasOf(value.hint, ["panels", "group", ...(picker ? ["while"] : [])]), panels: checked,
            ...(group.value === "defense" ? { group: "defense" } : {}), ...(whileState ? { while: whileState } : {}) };
        }
        return result;
      },
      setDisabled(disabled) {
        box.hidden = disabled;
      }
    };
  }

  // 編輯（subclassId 省略為新增，classId 是新增時預設的職業）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openSubclassEditor(subclassId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = subclassId ? subclassById(subclassId) : null;
    if (subclassId && !existing) return false;
    if (existing && isUserClassId(existing.class) && !classById(existing.class)) {
      const remove = await globalScope.AppDialog.requestDecision({
        title: existing.name, trigger,
        message: "找不到這個子職所屬的自創職業。從 JSON 檔加入原職業後，就可以繼續編輯這個子職。",
        actions: [{ label: "關閉", value: false }, { label: "刪除子職", value: true }]
      });
      if (remove !== true || !await confirmSubclassDelete(existing, trigger)) return false;
      const result = await commitSubclass(existing, { remove: true });
      if (result.ok) return "deleted";
      if (result.reason !== "cancel") globalScope.AppDialog?.notify(subclassWriteFailureMessage(result), { tone: "warning" });
      return false;
    }
    const classIds = userSubclassClassIds();
    if (!existing && ((session.state.subclasses || []).length >= ADD_LIMITS.subclasses || !classIds.some(id => subclassCountForClass(id) < SUBCLASS_LIMITS.perClass))) return false;
    const currentClass = document.getElementById("class")?.value || "";
    const defaultClass = existing?.class || (classIds.includes(currentClass) && subclassCountForClass(currentClass) < SUBCLASS_LIMITS.perClass ? currentClass
      : classIds.find(id => subclassCountForClass(id) < SUBCLASS_LIMITS.perClass));
    const draft = existing ? copyState(existing) : { class: defaultClass, name: "", shortName: "", features: [] };
    const base = existing ? copyState(existing) : null;
    const draftId = existing?.id || createSubclassId();
    let featureSeq = Math.max(draft.featureSeq || 0, ...draft.features.map(feature => feature.n));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let featureRows = [];
    let result = false;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    const fields = {};

    const content = element("div", "user-content-form user-subclass-form");
    const notice = element("div", "user-library-banner");
    notice.id = "user-sc-library-notice";
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "說明文字僅供閱讀，網站不會自動計算。需要角色卡自動套用的效果，請在「給予」或「給予法術」中設定。"));

    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-sc-name", draft.name, SUBCLASS_LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => SUBCLASS_LIMITS.name + nameAllowance);
    fields.shortName = textInput("user-sc-short-name", draft.shortName, SUBCLASS_LIMITS.shortName);
    const shortCounter = counter(fields.shortName, () => SUBCLASS_LIMITS.shortName);
    const nameRow = element("div", "user-content-name-row");
    nameRow.append(labeled("子職名稱", fields.name, nameCounter.output), labeled("簡稱", fields.shortName, shortCounter.output));
    const shortNote = element("p", "user-content-note", "");
    const syncShortNote = () => {
      const short = fields.shortName.value.trim() || "簡稱";
      shortNote.textContent = `簡稱顯示在能力標題後面：「等級 3：能力名稱（${short}子職）」。`;
    };
    fields.shortName.addEventListener("input", syncShortNote);
    syncShortNote();
    // 子職介紹（4c，規劃 21.19）：選填、純文字、可以換行；不做數值填空、沒有 (i)，不算進 4000 字。
    fields.intro = textInput("user-sc-intro", draft.intro || "", SUBCLASS_LIMITS.intro, { multiline: true });
    const introCounter = counter(fields.intro, () => SUBCLASS_LIMITS.intro);
    const introField = labeled("子職介紹（選填）", fields.intro, introCounter.output);
    introField.appendChild(element("p", "user-content-note", "顯示在職業頁這個子職最前面，總覽只顯示第一行。可以換行，不算進 4000 字；{感知} 這類名稱不會換成數字。"));
    fields.class = selectInput("user-sc-class", classIds.map(id => {
      const full = !existing && subclassCountForClass(id) >= SUBCLASS_LIMITS.perClass;
      return [id, `${classLabel(id)}${full ? `（已滿 ${SUBCLASS_LIMITS.perClass} 個）` : ""}`];
    }), draft.class);
    Array.from(fields.class.options).forEach(option => { option.disabled = !existing && subclassCountForClass(option.value) >= SUBCLASS_LIMITS.perClass; });
    fields.class.disabled = Boolean(existing);
    const classNote = element("p", "user-content-note");
    classNote.id = "user-sc-class-note";
    fields.class.setAttribute("aria-describedby", classNote.id);
    const syncClassNote = () => {
      classNote.textContent = `${existing ? "建立後無法變更職業。" : "儲存後無法變更。"}能力等級只能選${classLabel(fields.class.value)}的子職能力等級：${subclassFeatureLevels(fields.class.value).join("、")}。`;
    };
    content.append(nameRow, shortNote, englishNameField(fields, draft), introField, labeled("所屬職業", fields.class), classNote);

    // ── 施法能力（兼職 B2，成為施法者；規劃稿 MULTICLASS-PLAN 決定 22、B1 定案）：只有本身不會施法的職業。
    // 勾了才展開：法術清單、施法屬性、戲法與準備法術的每級數字（只填有變的等級，灰字沿用），右邊是唯讀的法術位預覽。
    // 職業頁不自動產生施法說明（A2②）：提示框請建立者自己寫，按鈕插一次可以改的範本（Q2）。
    const casting0 = draft.spellcasting || null;
    const castingBox = element("fieldset", "user-content-box user-content-compact user-subclass-casting");
    castingBox.appendChild(element("legend", "", "施法能力（選填）"));
    const castingOn = choice("checkbox", { id: "user-sc-casting-on", checked: Boolean(casting0), text: "這個子職會施法" });
    const castingIntro = element("p", "user-content-note");
    const castingOffNote = element("p", "user-content-note", "取消勾選並儲存後，這個區塊的設定會一併移除。");
    const castingWarning = element("p", "user-subclass-options__warning user-subclass-casting__warning");
    castingWarning.setAttribute("role", "status");
    const castingBody = element("div", "user-subclass-casting__body");
    castingBody.id = "user-sc-casting-body";
    castingOn.input.setAttribute("aria-controls", castingBody.id);
    // A2 的提示框：粗體標題＋一段灰字＋插入範本的按鈕。
    const castingTip = element("div", "user-subclass-casting__tip");
    const castingTipText = element("p", "user-subclass-casting__tip-text");
    const castingTemplateButton = element("button", "user-content-add user-subclass-casting__template");
    castingTemplateButton.type = "button";
    // 停用時說原因（3 級已經有「施法」能力）。
    const castingTemplateNote = element("p", "user-subclass-casting__tip-text user-subclass-casting__template-note");
    castingTemplateNote.id = "user-sc-casting-template-note";
    castingTip.append(element("p", "user-subclass-casting__tip-title", "職業頁不會自動加上施法說明"), castingTipText, castingTemplateButton, castingTemplateNote);
    const castingListSelect = selectInput("user-sc-casting-list", [["", "請選擇"], ...castingClassIds().map(id => [id, classLabel(id)])], casting0?.list || "");
    castingListSelect.setAttribute("aria-label", "法術清單");
    castingListSelect.classList.add("user-subclass-casting__list");
    attachFieldMessage(castingListSelect);
    const castingListLine = compactLine("法術清單", castingListSelect, fieldMessages.get(castingListSelect),
      element("p", "user-content-note", "角色從這個職業的法術清單準備法術。你在資料庫建立的自創法術，只要職業清單勾了這個職業，也會一起列出。"));
    const castingAbilityChoices = SUBCLASS_CASTING_ABILITIES.map(ability => choice("radio", { name: "user-sc-casting-ability", id: `user-sc-casting-ability-${ability}`,
      value: ability, checked: casting0?.ability === ability, text: ABILITY_LABELS[ability] }));
    const castingAbilityTicks = element("div", "user-content-ticks");
    castingAbilityTicks.setAttribute("role", "radiogroup");
    castingAbilityTicks.setAttribute("aria-label", "施法屬性");
    castingAbilityTicks.append(...castingAbilityChoices.map(item => item.row));
    const castingAbilityMessage = element("p", "user-content-field-message");
    castingAbilityMessage.id = "user-sc-casting-ability-message";
    castingAbilityMessage.hidden = true;
    fieldMessages.set(castingAbilityChoices[0].input, castingAbilityMessage);
    castingAbilityChoices[0].input.setAttribute("aria-describedby", castingAbilityMessage.id);
    const castingAbilityLine = compactLine("施法屬性", castingAbilityTicks, castingAbilityMessage,
      element("p", "user-content-note", "這個屬性會寫在準備法術視窗，提醒玩家該選哪一項。角色的豁免難度與命中加值，仍以玩家在法術頁選的施法屬性計算。"));
    const castingNoCantrips = element("p", "user-content-note user-subclass-casting__no-cantrips");
    const castingTableWrap = element("div", "option-library-table-wrap user-subclass-casting__table-wrap");
    const castingTable = element("table", "option-library-table user-subclass-casting__table");
    castingTableWrap.appendChild(castingTable);
    const castingMessages = element("div", "user-subclass-casting__messages");
    castingMessages.setAttribute("aria-live", "polite");
    castingBody.append(castingTip, castingListLine.line, castingAbilityLine.line,
      element("p", "user-subclass-casting__subtitle", "戲法與準備法術"),
      element("p", "user-content-note", "和職業特性表一樣，只要在數量改變的等級填寫，之後的等級會沿用（以灰字顯示）。3 級必須填寫準備法術的數量。右側的法術位由網站自動計算，撰寫能力說明時可以對照。"),
      castingNoCantrips, castingTableWrap, castingMessages,
      element("p", "user-content-note", `戲法可填 0～${SUBCLASS_CASTING_LIMITS.cantrips} 個、準備法術可填 1～${SUBCLASS_CASTING_LIMITS.prepared} 個，每一級都不能少於前面的等級。`));
    castingBox.append(castingOn.row, castingIntro, castingOffNote, castingWarning, castingBody);
    content.appendChild(castingBox);
    const CASTING_SLOT_RINGS = ["一環", "二環", "三環", "四環"];
    let castingRows = [];
    const castingCell = (id, label, value) => {
      const input = document.createElement("input");
      input.type = "text";
      input.id = id;
      input.inputMode = "numeric";
      input.autocomplete = "off";
      input.maxLength = 2;
      input.dataset.stateTransient = "true";
      input.dataset.castingCell = "true";
      input.className = "user-subclass-casting__cell";
      input.setAttribute("aria-label", label);
      input.value = value === undefined || value === null ? "" : String(value);
      return input;
    };
    const castingSubclassLevel = () => globalScope.getClassRules?.(fields.class.value)?.subclassLevel || 3;
    // 表格：從子職取得的等級列到 20 級；換職業（新增時）重畫，已填的數字照等級帶過去。
    function renderCastingTable() {
      const typed = new Map(castingRows.map(row => [row.level, { cantrips: row.cantrips.value, prepared: row.prepared.value }]));
      const valueAt = (rows, level) => rows?.find(row => row.level === level)?.value;
      castingRows = [];
      const headCell = (text, { className = "", rowSpan = 0, colSpan = 0, scope = "col" } = {}) => {
        const cell = element("th", className, text);
        if (rowSpan) cell.rowSpan = rowSpan;
        if (colSpan) cell.colSpan = colSpan;
        cell.scope = scope;
        return cell;
      };
      const head = document.createElement("thead");
      const top = document.createElement("tr");
      top.append(headCell("等級", { rowSpan: 2, className: "option-library-table__sticky" }), headCell("戲法", { rowSpan: 2 }), headCell("準備法術", { rowSpan: 2 }),
        headCell("法術位", { colSpan: CASTING_SLOT_RINGS.length, scope: "colgroup" }));
      const rings = document.createElement("tr");
      CASTING_SLOT_RINGS.forEach(text => rings.appendChild(headCell(text)));
      head.append(top, rings);
      const body = document.createElement("tbody");
      for (let level = castingSubclassLevel(); level <= MAX_LEVEL; level += 1) {
        const earlier = typed.get(level);
        const row = { level,
          cantrips: castingCell(`user-sc-casting-cantrips-${level}`, `${level} 級的戲法數量`, earlier ? earlier.cantrips : valueAt(casting0?.cantrips, level)),
          prepared: castingCell(`user-sc-casting-prepared-${level}`, `${level} 級的準備法術數量`, earlier ? earlier.prepared : valueAt(casting0?.prepared, level)) };
        const tr = document.createElement("tr");
        const levelCell = element("th", "option-library-table__sticky", String(level));
        levelCell.scope = "row";
        tr.appendChild(levelCell);
        [row.cantrips, row.prepared].forEach(input => {
          const cell = document.createElement("td");
          cell.appendChild(input);
          tr.appendChild(cell);
        });
        const slots = globalScope.getThirdCasterSpellSlots?.(level) || [];
        CASTING_SLOT_RINGS.forEach((_, ring) => tr.appendChild(element("td", "user-subclass-casting__slot", slots[ring] ? String(slots[ring]) : "—")));
        body.appendChild(tr);
        castingRows.push(row);
      }
      castingTable.replaceChildren(head, body);
      syncCastingCarry();
    }
    const castingListHasCantrips = () => !castingListSelect.value || spellListHasCantrips(castingListSelect.value);
    // 空格的灰字：沿用的值（前面都沒填時戲法「0」、準備法術「—」）；清單沒有戲法時戲法欄停用、不顯示灰字。
    function syncCastingCarry() {
      const cantripsOn = castingListHasCantrips();
      let cantrips = "0";
      let prepared = "—";
      castingRows.forEach(row => {
        const cantripValue = row.cantrips.value.trim();
        const preparedValue = row.prepared.value.trim();
        if (/^\d+$/u.test(cantripValue)) cantrips = String(Number(cantripValue));
        if (/^\d+$/u.test(preparedValue)) prepared = String(Number(preparedValue));
        row.cantrips.disabled = !cantripsOn;
        row.cantrips.placeholder = cantripsOn && !cantripValue ? cantrips : "";
        row.prepared.placeholder = preparedValue ? "" : prepared;
      });
    }
    const castingAbilityValue = () => castingAbilityChoices.find(item => item.input.checked)?.input.value || "";
    // 3 級已有名稱是「施法」的能力時，插入範本的按鈕停用。
    const hasCastingFeature = () => featureRows.some(row => !row.supplement.checked && row.name.value.trim() === "施法" && Number(row.level.value) === castingSubclassLevel());
    function syncCastingTemplate() {
      const disabled = hasCastingFeature();
      castingTemplateButton.disabled = disabled;
      castingTemplateNote.textContent = disabled ? `${castingSubclassLevel()} 級已經有「施法」能力。數字改了的話，請直接編輯那項能力的說明。` : "";
      castingTemplateNote.hidden = !disabled;
      if (disabled) castingTemplateButton.setAttribute("aria-describedby", castingTemplateNote.id);
      else castingTemplateButton.removeAttribute("aria-describedby");
    }
    function syncCasting() {
      const available = Boolean(globalScope.getClassRules?.(fields.class.value)) && !classCastsSpells(fields.class.value);
      castingBox.hidden = !available;
      const on = castingOn.input.checked;
      castingBody.hidden = !on;
      castingOn.input.setAttribute("aria-expanded", String(on));
      const startLevel = castingSubclassLevel();
      castingIntro.textContent = `${classLabel(fields.class.value)}本身不會施法。勾選後，選擇這個子職的角色從 ${startLevel} 級起可以施法，從指定職業的法術清單準備法術；法術位由網站依等級自動計算，數量約為全施法職業的三分之一。`;
      castingOffNote.hidden = on || !casting0;
      // 目前角色正在用這個子職、而且取消勾選時才提醒（M1）。
      const warn = !on && Boolean(casting0) && Boolean(existing) && subclassInUse(existing.id);
      castingWarning.textContent = warn ? "⚠ 目前的角色正在使用這個子職。取消勾選並儲存後，角色將無法施法；已準備的法術會保留，重新勾選並儲存即可恢復。" : "";
      castingWarning.hidden = !warn;
      castingTipText.textContent = `請在 ${startLevel} 級新增一項能力（例如「施法」），向玩家說明法術清單、施法屬性，以及戲法與準備法術的數量。角色卡的計算以這個區塊的設定為準，能力說明僅供閱讀。`;
      castingTemplateButton.textContent = `＋在 ${startLevel} 級新增「施法」能力`;
      syncCastingTemplate();
      const listName = castingListSelect.value ? classLabel(castingListSelect.value) : "";
      castingNoCantrips.textContent = listName && !castingListHasCantrips() ? `${listName}的法術清單沒有戲法，因此戲法欄不會儲存。` : "";
      castingNoCantrips.hidden = !castingNoCantrips.textContent;
      syncCastingCarry();
    }
    // 每級數字（寬鬆讀，範本用）：[{ level, value }]，只收整數。
    const castingTyped = key => castingRows.map(row => ({ level: row.level, raw: row[key].value.trim() }))
      .filter(cell => /^\d+$/u.test(cell.raw)).map(cell => ({ level: cell.level, value: Number(cell.raw) }));
    // 範本（Q2）：照目前填的內容寫一段，插入後由建立者自己改；網站不會再動它。
    function castingTemplateText() {
      const list = castingListSelect.value ? `${classLabel(castingListSelect.value)}的法術清單` : "（法術清單）";
      const ability = ABILITY_LABELS[castingAbilityValue()] || "（施法屬性）";
      const listed = rows => rows.map(row => `${row.level} 級 ${row.value} 個`).join("、");
      const cantrips = castingListHasCantrips() ? castingTyped("cantrips") : [];
      const prepared = castingTyped("prepared");
      return [`你學會施展法術。你從${list}準備法術，你的施法屬性是${ability}。`, "",
        ...(cantrips.length ? [`- **戲法：**${listed(cantrips)}。`] : []),
        ...(prepared.length ? [`- **準備法術：**${listed(prepared)}。`] : []),
        `- **法術位：**數量依你的${classLabel(fields.class.value)}等級計算，顯示在法術頁。完成長休後，你恢復所有用掉的法術位。`].join("\n");
    }
    castingTemplateButton.addEventListener("click", () => {
      if (hasCastingFeature()) return;
      const row = addFeatureRow({ n: ++featureSeq, level: castingSubclassLevel(), name: "施法", text: castingTemplateText() }, true);
      row?.text.dispatchEvent(new Event("input", { bubbles: true }));
      row?.details.scrollIntoView?.({ block: "nearest" });
      syncCasting();
    });
    castingOn.input.addEventListener("change", () => {
      // 取消勾選：這一塊收起、不會儲存，裡面的錯誤一起清掉，底部摘要重算（再勾回來時等按儲存才重新檢查）。
      if (!castingOn.input.checked) {
        castingBox.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
        castingMessages.replaceChildren();
        refreshErrorSummary();
      }
      syncCasting();
    });
    castingListSelect.addEventListener("change", syncCasting);
    castingTable.addEventListener("input", syncCastingCarry);
    // 能力的名稱、等級、補充段落改了或刪掉一項時，範本按鈕重新判斷（刪除在 click 裡處理完才看）。
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      if (event.target?.closest?.(".user-subclass-feature")) syncCastingTemplate();
    }));
    content.addEventListener("click", event => {
      if (event.target?.closest?.(".user-subclass-feature .user-content-item__remove")) setTimeout(syncCastingTemplate);
    });

    // 存檔前讀施法區塊（readDraft 呼叫）：沒勾或職業會施法時 null；錯誤照 flag（表格的錯誤列在表格正下方，M4）。
    function readCasting(flag) {
      if (castingBox.hidden || !castingOn.input.checked) return null;
      const list = castingListSelect.value;
      if (!list) flag("請選擇要使用哪個職業的法術清單。", castingListSelect);
      const ability = castingAbilityValue();
      if (!ability) flag("請選擇施法屬性。", castingAbilityChoices[0].input);
      const cantripsOn = castingListHasCantrips();
      const first = castingRows[0];
      if (first && !first.prepared.value.trim()) flag(`請填寫 ${first.level} 級的準備法術數量（至少 1 個）。`, first.prepared);
      const readColumn = (key, min, max, word) => {
        const result = [];
        castingRows.forEach(row => {
          const input = row[key];
          const raw = input.value.trim();
          if (!raw || input.disabled) return;
          const value = /^\d+$/u.test(raw) ? Number(raw) : NaN;
          if (!Number.isInteger(value) || value < min || value > max) {
            flag(`${row.level} 級的${word}數量請填 ${min}～${max} 的整數。`, input);
            return;
          }
          const previous = result[result.length - 1];
          if (previous && value < previous.value) {
            flag(`${row.level} 級的${word}數量少於前面等級的 ${previous.value} 個，請填 ${previous.value} 以上的數字。`, input);
            return;
          }
          result.push({ level: row.level, value });
        });
        return result;
      };
      const cantrips = cantripsOn ? readColumn("cantrips", 0, SUBCLASS_CASTING_LIMITS.cantrips, "戲法") : [];
      const prepared = readColumn("prepared", 1, SUBCLASS_CASTING_LIMITS.prepared, "準備法術");
      // 原本的設定裡不認得的欄位照留（之後的版本加的）。
      return { ...extrasOf(casting0, ["progression", "list", "ability", "cantrips", "prepared"]), progression: "third", list, ability, cantrips, prepared };
    }

    // ── 等級表（4b，規劃 21.16、21.18）：最多 3 欄；1～20 級只填數值改變的那一級，之後沿用（空格的灰字是沿用的值）。
    // 欄名可以寫進說明與骰式（{鏽紋骰}），數字欄可以當次數資源；種類由填的值判斷，欄名旁寫「（骰子）」「（數字）」。
    const featureTable = createFeatureTableEditor({ prefix: "user-sc", draft, nextIndex,
      onChange: () => featureRows.forEach(row => row.onTableChange?.()) });
    content.append(featureTable.box);
    const editorTable = featureTable.current;
    // 編輯中的子職名稱（(i)、骰式預覽與檢查用）。
    const editorContext = () => subclassNameContext(fields.class.value, editorTable());

    // 能力清單：每項一個 <details>（新加的展開、其他收合），標題即時顯示「等級 N：名稱」；↑↓ 排序、不拖曳。
    const featureSection = element("section", "user-content-section");
    const sectionHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    sectionHead.append(element("h3", "user-content-section__title", "能力"), totals);
    const featureList = element("div", "user-content-list");
    const addFeature = element("button", "user-content-add", "＋新增能力");
    addFeature.type = "button";
    const featureLimitNote = element("span", "user-content-note", `最多 ${SUBCLASS_LIMITS.features} 項能力`);
    const featureTools = element("div", "user-content-tools");
    featureTools.append(addFeature, featureLimitNote);
    featureSection.append(sectionHead, element("p", "user-content-note", "空一行可以分段；行首加「- 」會變成清單；用兩個星號包住的字（**粗體**）會變粗體；{感知} 這類名稱在跑團時會換成數值，可用的名稱請點說明旁的 i 查看。"),
      featureList, featureTools);
    content.appendChild(featureSection);

    const textUsed = () => featureRows.reduce((total, row) => total + row.text.value.length, 0);
    function syncLimits() {
      const used = textUsed();
      const remaining = SUBCLASS_LIMITS.subclassText - used;
      featureRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(SUBCLASS_LIMITS.featureText, remaining + row.text.value.length));
        row.textCounter.update();
        row.up.disabled = index === 0;
        row.down.disabled = index === featureRows.length - 1;
        row.remove.disabled = featureRows.length <= 1;
        row.syncTitle();
      });
      totals.textContent = `合計 ${used}／${SUBCLASS_LIMITS.subclassText}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addFeature.disabled = featureRows.length >= SUBCLASS_LIMITS.features || remaining <= 0;
      featureLimitNote.textContent = remaining <= 0 ? `說明合計已達 ${SUBCLASS_LIMITS.subclassText} 字` : `最多 ${SUBCLASS_LIMITS.features} 項能力`;
      featureLimitNote.hidden = !addFeature.disabled;
    }

    // 「使用時消耗」的選項（全部能力的按鈕一起重列：能力的資源開關、名稱、點數池改了都要換）。值：""（不扣）、self、f:<能力 n>、c:<職業資源 key>。
    function useTargets(row) {
      const targets = [];
      if (row.resourceEditor?.enabled.checked && !row.supplement.checked) {
        const label = row.resourceEditor.label() || row.name.value.trim() || "這項能力";
        const points = row.resourceEditor.isPool();
        targets.push({ value: "self", label, text: `這項能力的${points ? "點數" : "次數"}（${label}）`, points });
      }
      featureRows.forEach(other => {
        if (other === row || other.supplement.checked || !other.resourceEditor?.enabled.checked) return;
        const otherName = other.resourceEditor.label() || other.name.value.trim() || `等級 ${other.level.value} 的能力`;
        const points = other.resourceEditor.isPool();
        targets.push({ value: `f:${other.n}`, label: otherName, text: `「${otherName}」的${points ? "點數" : "次數"}`, points, level: Number(other.level.value) });
      });
      classSubclassResources(fields.class.value).forEach(target => targets.push({ value: `c:${target.key}`, label: target.label, text: `職業資源：${target.label}`, points: target.points, level: target.level }));
      return targets;
    }
    function syncUseOptions() {
      featureRows.forEach(row => {
        row.stateEditor?.syncUse();
        (row.actionRows || []).forEach(action => action.syncUse());
      });
    }
    const subclassStateChoices = () => [
      ["這個作品的狀態", featureRows.flatMap(row => {
        if (row.supplement.checked || !row.stateEditor?.enabled.checked) return [];
        const label = cleanToggleStateLabel(row.stateEditor.label.value) || "未命名狀態";
        return [[subclassFeatureId({ id: draftId }, row), label + "中"]];
      })],
      ["內建狀態", builtinStateChoices(fields.class.value, true)]
    ];
    function syncToggleOptions() {
      const count = featureRows.filter(row => !row.supplement.checked && row.stateEditor?.enabled.checked).length;
      featureRows.forEach(row => {
        row.stateEditor?.setLimit(count >= CUSTOM_WORK_STATE_MAX);
        row.hintEditor.syncStates();
        row.stateGrantEditor.sync();
        row.actionRows.forEach(action => action.statePicker.sync());
      });
    }

    const actionTotal = () => featureRows.reduce((total, row) => total + (row.supplement.checked ? 0 : (row.actionRows || []).length), 0);
    function syncActionLimits() {
      const full = actionTotal() >= SUBCLASS_LIMITS.actionsPerSubclass;
      featureRows.forEach(row => row.actionsEditor?.syncLimits(full));
    }

    // ── 能力的選項清單（4c，規劃 21.19）：單選組（2～4 選 1，三種換法）或從清單選 N 項（固定數量或等級表數字欄）。
    // 能力說明與整個子職的選項說明分開計算。
    const optionTextUsed = () => featureRows.reduce((total, row) => total + (row.supplement.checked ? 0 : row.optionEditor?.textLength() || 0), 0);
    const syncOptionCounts = () => featureRows.forEach(row => row.optionEditor?.syncCounts());

    const levelOptions = () => subclassFeatureLevels(fields.class.value).map(level => [String(level), String(level)]);
    function addFeatureRow(feature = null, open = false) {
      const index = nextIndex();
      const value = feature || { n: ++featureSeq, level: subclassFeatureLevels(fields.class.value)[0], name: "", text: "" };
      const details = element("details", "user-subclass-feature");
      details.open = open;
      const summary = element("summary");
      const title = element("span", "user-subclass-feature__title");
      const tools = element("span", "user-subclass-feature__tools");
      const iconButton = (text, label) => {
        const button = element("button", "user-content-icon-button", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        return button;
      };
      const up = iconButton("↑", "上移這項能力");
      const down = iconButton("↓", "下移這項能力");
      const remove = element("button", "user-content-item__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這項能力");
      tools.append(up, down, remove);
      summary.append(title, tools);
      const body = element("div", "user-subclass-feature__body");
      const level = selectInput(`user-sc-feature-level-${index}`, levelOptions(), String(value.level));
      const name = textInput(`user-sc-feature-name-${index}`, value.name || "", LIMITS.name);
      const nameCounterOut = counter(name, () => LIMITS.name);
      const levelRow = element("div", "user-subclass-level-row");
      levelRow.append(labeled("等級", level), labeled("能力名稱", name, nameCounterOut.output));
      const supplement = choice("checkbox", { id: `user-sc-feature-supplement-${index}`, checked: Boolean(feature) && !value.name,
        text: "這是補充段落（不寫名稱，接在同等級後面；沒有跑團提示與給予）" });
      const text = textInput(`user-sc-feature-text-${index}`, value.text || "", SUBCLASS_LIMITS.featureText, { multiline: true });
      const textField = labeled("規則文字（供玩家閱讀）", text, null);
      const row = { n: value.n, details, title, up, down, remove, level, name, supplement: supplement.input, text, textCounter: null,
        extras: extrasOf(value, SUBCLASS_FEATURE_KEYS) };
      row.transformation = globalScope.Transformation.editor(value.transformation);
      row.textCounter = counter(text, () => text.maxLength);
      textField.querySelector(".user-content-field__head").appendChild(row.textCounter.output);
      const grantKeysOf = () => row.grantEditor?.keys() || [];
      attachNameTips(textField, text, { kind: "text", grantKeys: grantKeysOf, context: editorContext });
      row.hintEditor = createHintEditor({ prefix: "user-sc-feature-hint", nextIndex, value, tipsGrantKeys: grantKeysOf, tipsContext: editorContext, stateChoices: subclassStateChoices });
      row.grantEditor = createGrantEditor({ prefix: `user-sc-f${index}`, nextIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
        grantLineText: "在職業頁列出給予摘要（僅影響顯示）",
        baseNote: "達到這項能力的等級才生效。", pickNote: "角色在職業頁這項能力下方選。",
        allowGrant: key => !GRANT_ITEMS[key].druidSubclassOnly || fields.class.value === "druid", subclassGrants: true });
      row.stateGrantEditor = createStateGrantEditor({ prefix: "user-sc-f" + index, nextIndex, value: value.stateGrants, stateChoices: subclassStateChoices });
      // 子職法術（5b）：預設「角色卡的施法屬性（職業）」「始終準備」。
      row.spellEditor = createSpellGrantEditor({ prefix: `user-sc-f${index}`, kind: "subclass", value, nextIndex, minLevel: () => Number(level.value) || 1,
        getLocalResources: () => useTargets(row),
        spellLineText: "在職業頁顯示「子職法術」那一行",
        noteText: "「始終準備」不占準備名額，用這個職業的法術位施放。角色到了每一列的取得等級才出現；設成「玩家選」的法術和施法屬性，由角色在職業頁這項能力下方挑選。" });
      row.optionEditor = createFeatureOptionEditor({ prefix: "user-sc", index, nextIndex, value, level,
        editorTable, editorContext, optionTextUsed, syncOptionCounts });
      row.resourceEditor = createFeatureResourceEditor({ resource: value.resource, fieldId: (field, suffix = index) => "user-sc-resource-" + field + "-" + suffix,
        nextIndex, getLevel: () => Number(level.value), getClassLevel: () => characterClassLevel(fields.class.value), editorTable, onUseChange: syncUseOptions });
      row.stateEditor = createFeatureStateEditor({ prefix: "user-sc-state-" + index, definition: value.state, ownerLabel: "子職",
        getTargets: () => useTargets(row), getLevel: () => Number(row.level.value), onStateChange: syncToggleOptions });
      row.actionsEditor = createFeatureActionsEditor({ row, value, fieldId: (field, suffix) => "user-sc-action-" + field + "-" + suffix,
        nextIndex, getTargets: () => useTargets(row), stateChoices: subclassStateChoices, editorContext, onActionsChange: syncActionLimits });
      row.onTableChange = () => {
        row.optionEditor.onTableChange();
        row.resourceEditor.onTableChange();
        row.actionRows.forEach(action => action.updateDicePreview());
      };
      row.syncTitle = () => {
        const supplementOn = row.supplement.checked;
        const nameText = name.value.trim();
        title.replaceChildren(document.createTextNode(`等級 ${level.value}：`));
        if (supplementOn) title.appendChild(element("small", "", "（補充段落）"));
        else if (nameText) title.appendChild(document.createTextNode(nameText));
        else title.appendChild(element("small", "", "（還沒取名）"));
      };
      const syncSupplement = () => {
        const on = row.supplement.checked;
        name.disabled = on;
        row.hintEditor.setDisabled(on);
        row.grantEditor.box.hidden = on;
        row.stateGrantEditor.box.hidden = on;
        row.stateEditor.box.hidden = on;
        row.spellEditor.box.hidden = on;
        // 補充段落沒有選項清單、次數資源與跑團按鈕。
        row.optionEditor.setDisabled(on);
        syncOptionCounts();
        row.resourceEditor.box.hidden = on;
        row.actionsEditor.box.hidden = on;
        row.syncTitle();
        syncUseOptions();
        syncToggleOptions();
        syncActionLimits();
      };
      row.supplement.addEventListener("change", syncSupplement);
      [level, name].forEach(control => control.addEventListener("input", row.syncTitle));
      level.addEventListener("change", row.syncTitle);
      level.addEventListener("change", () => row.resourceEditor.onLevelChange());
      name.addEventListener("input", syncUseOptions);
      text.addEventListener("input", syncLimits);
      up.addEventListener("click", event => {
        event.preventDefault();
        const position = featureRows.indexOf(row);
        if (position <= 0) return;
        featureRows.splice(position, 1);
        featureRows.splice(position - 1, 0, row);
        featureList.insertBefore(details, featureRows[position].details);
        syncLimits();
        up.focus();
      });
      down.addEventListener("click", event => {
        event.preventDefault();
        const position = featureRows.indexOf(row);
        if (position < 0 || position >= featureRows.length - 1) return;
        featureRows.splice(position, 1);
        featureRows.splice(position + 1, 0, row);
        featureList.insertBefore(details, featureRows[position].details.nextSibling);
        syncLimits();
        down.focus();
      });
      remove.addEventListener("click", event => {
        event.preventDefault();
        featureRows = featureRows.filter(item => item !== row);
        details.remove();
        syncLimits();
        syncOptionCounts();
        syncUseOptions();
        syncToggleOptions();
        syncActionLimits();
        (featureRows[0]?.details.querySelector("summary") || addFeature).focus();
      });
      body.append(levelRow, supplement.row, textField, row.optionEditor.box, row.hintEditor.box, row.grantEditor.box, row.spellEditor.box,
        row.resourceEditor.box, row.stateEditor.box, row.stateGrantEditor.box, row.actionsEditor.box, row.transformation.box);
      details.append(summary, body);
      featureList.appendChild(details);
      featureRows.push(row);
      row.resourceEditor.sync();
      syncSupplement();
      syncLimits();
      if (open) name.focus();
      return row;
    }
    addFeature.addEventListener("click", () => addFeatureRow(null, true));
    // 新增時換職業：各能力的等級選單換成新職業的子職能力等級（原本的等級不在裡面時改成第一個）。
    fields.class.addEventListener("change", () => {
      renderCastingTable();
      syncCasting();
      featureRows.forEach(row => row.grantEditor?.syncAllowed?.());
      featureRows.forEach(row => {
        const previous = row.level.value;
        const options = levelOptions();
        row.level.replaceChildren(...options.map(([optionValue, text]) => new Option(text, optionValue)));
        row.level.value = options.some(([optionValue]) => optionValue === previous) ? previous : options[0]?.[0] || "";
      });
      syncClassNote();
      syncLimits();
      featureRows.forEach(row => row.onTableChange?.());
      syncUseOptions();
      syncToggleOptions();
    });
    syncClassNote();

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個子職");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmSubclassDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.id = "user-sc-error";
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    if (draft.features.length) draft.features.forEach(feature => addFeatureRow(feature, false));
    else addFeatureRow(null, false);
    if (!existing) featureRows[0].details.open = true;
    renderCastingTable();
    syncCasting();

    const snapshot = () => JSON.stringify([featureRows.map(row => row.n),
      Array.from(content.querySelectorAll("input, select, textarea"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照自訂專長的編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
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
      castingMessages.replaceChildren();
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      content.querySelectorAll(".user-subclass-feature[data-invalid]").forEach(item => item.removeAttribute("data-invalid"));
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const details = input.closest(".user-subclass-feature");
        if (details) {
          details.open = true;
          details.dataset.invalid = "true";
        }
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        // 施法區塊的每級數字：格子只標紅框，訊息（開頭帶等級）列在表格正下方（M4）。
        if (input.dataset.castingCell) {
          const line = element("p", "user-content-field-message", message);
          line.dataset.kind = "error";
          castingMessages.appendChild(line);
          return;
        }
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);
    // 部分欄位的錯誤被清掉後（施法區塊取消勾選）重算底部摘要：還有標錯的欄位時更新數量、點了捲到第一個，沒有時清掉。
    function refreshErrorSummary() {
      if (!summaryLine.querySelector(".user-content-error-summary__link")) return;
      const remaining = Array.from(content.querySelectorAll('[aria-invalid="true"]'));
      summaryLine.replaceChildren();
      if (!remaining.length) return;
      const link = element("button", "user-content-error-summary__link", `有 ${remaining.length} 個欄位要修正`);
      link.type = "button";
      link.addEventListener("click", () => {
        remaining[0].scrollIntoView?.({ block: "center" });
        remaining[0].focus();
      });
      summaryLine.appendChild(link);
    }

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const requireText = (input, value, blankMessage) => {
        if (value) return true;
        flag(blankMessage, input, !input.value.length);
        return false;
      };
      const classId = fields.class.value;
      const name = stripControls(fields.name.value).trim();
      if (requireText(fields.name, name, "名稱不能只有空白。")) {
        const rules = globalScope.getClassRules?.(classId);
        if (!cleanItemName(name)) flag(`名稱請填 1～${SUBCLASS_LIMITS.name} 字。`, fields.name);
        else if ((rules?.subclasses || []).some(item => item.id !== existing?.id && item.name === name)) {
          const user = (rules?.subclasses || []).some(item => item.id !== existing?.id && item.name === name && item.source === "user");
          flag(user ? "資料庫裡這個職業已有同名的自創子職，請換一個名稱。" : "這個職業已有同名的內建子職，請換一個名稱。", fields.name);
        }
      }
      const shortName = stripControls(fields.shortName.value).trim();
      if (requireText(fields.shortName, shortName, "簡稱不能只有空白。") && !cleanShortName(shortName)) flag(`簡稱請填 1～${SUBCLASS_LIMITS.shortName} 字。`, fields.shortName);
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      if (intro.length > SUBCLASS_LIMITS.intro) flag(`介紹最多 ${SUBCLASS_LIMITS.intro} 字。`, fields.intro);
      if (!existing && subclassCountForClass(classId) >= SUBCLASS_LIMITS.perClass) flag(`這個職業的自創子職已達上限（${SUBCLASS_LIMITS.perClass} 個），請改選其他職業，或先刪除這個職業的其他自創子職。`, fields.class);
      const table = featureTable.read(flag);
      const nameContext = subclassNameContext(classId, table);
      const used = textUsed();
      const full = used >= SUBCLASS_LIMITS.subclassText;
      const features = featureRows.map(row => {
        const supplementOn = row.supplement.checked;
        const featureName = supplementOn ? "" : stripControls(row.name.value).trim();
        if (!supplementOn) requireText(row.name, featureName, "名稱不能只有空白。");
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!text && full) flag(`說明合計已達 ${SUBCLASS_LIMITS.subclassText} 字，請縮短其他能力的說明，或刪掉這一項。`, row.text);
        else requireText(row.text, text, "說明不能只有空白。");
        const feature = { n: row.n, level: Number(row.level.value), name: featureName, text, ...row.extras };
        if (!supplementOn) {
          Object.assign(feature, row.hintEditor.read(flag, stripControls));
          const grants = row.grantEditor.read(flag, base?.features.find(item => item.n === row.n)?.grants);
          if (Object.keys(grants).length) feature.grants = grants;
          const stateGrants = row.stateGrantEditor.read(flag);
          if (stateGrants.length) feature.stateGrants = stateGrants;
          const definition = row.stateEditor.read(flag);
          if (definition) feature.state = definition;
          if (!row.grantEditor.showGrantLine.checked) feature.hideGrantLine = true;
          Object.assign(feature, row.spellEditor.read(flag));
          const resource = row.resourceEditor.read(flag);
          if (resource) feature.resource = resource;
          const transformation = row.transformation.read(flag, resource, row.name);
          if (transformation) feature.transformation = transformation;
          const actions = row.actionsEditor.read(flag, nameContext);
          if (actions.length) feature.actions = actions;
          if (row.actionsEditor.nextSeq() > 0) feature.actionSeq = row.actionsEditor.nextSeq();
          const optionSet = row.optionEditor.read(flag, table);
          if (optionSet) feature.optionSet = optionSet;
        }
        return feature;
      });
      const optionUsed = optionTextUsed();
      if (optionUsed > SUBCLASS_LIMITS.optionTextTotal) {
        const firstText = featureRows.map(row => row.details.querySelector(".user-subclass-option-item textarea")).find(Boolean);
        if (firstText) flag(`選項的說明合計最多 ${SUBCLASS_LIMITS.optionTextTotal} 字（目前 ${optionUsed} 字），請縮短。`, firstText);
      }
      if (actionTotal() > SUBCLASS_LIMITS.actionsPerSubclass) flag(`一個子職最多 ${SUBCLASS_LIMITS.actionsPerSubclass} 個跑團按鈕。`, featureRows.find(row => row.actionRows.length)?.actionRows[0].label);
      if (used > SUBCLASS_LIMITS.subclassText && featureRows[0]) flag(`說明合計已達 ${SUBCLASS_LIMITS.subclassText} 字（目前 ${used} 字），請縮短說明。`, featureRows[0].text);
      const spellcasting = readCasting(flag);
      if (errors.length) return showErrors(errors);
      const subclass = normalizeSubclass({ ...extrasOf(existing, SUBCLASS_KEYS), id: draftId, class: classId, name, nameEn: fields.nameEn.value, shortName,
        ...(intro ? { intro } : {}), featureSeq, features, ...(table.length ? { table } : {}), ...featureTable.sequence(),
        ...(spellcasting ? { spellcasting } : {}) });
      return subclass || fail("子職資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (subclasses = session.state.subclasses || []) => {
      if (!base) return null;
      const stored = subclasses.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個子職剛在其他分頁刪除了" : "這個子職剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存子職」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個子職已在其他分頁刪除，要怎麼處理？" : "這個子職已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下這個子職。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? `編輯自創子職（${classLabel(existing.class)}）` : "新增自創子職",
        variant: "user-subclass-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存子職",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(subclassWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const subclass = readDraft();
          if (!subclass) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.subclasses);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshSubclassSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitSubclass(subclass, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(subclassWriteFailureMessage(written));
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時清掉目前角色的選擇（改回預設子職）；這項能力選的值留在存檔裡（作品加回來就恢復）。
      const select = document.getElementById("subclass");
      const removed = await commitSubclass(existing, { remove: true });
      if (removed.ok) {
        if (select?.value === existing.id) {
          delete select.dataset.missingSubclass;
          select.value = globalScope.getClassRules?.(existing.class)?.defaultSubclass || "";
          globalScope.applySubclassChange?.();
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創子職「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(subclassWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  // ── 自訂種族：掛上與拿下（raceRules[作品 ID]、raceText[作品 ID]，規劃 12.2 的 overlay）、種族頁、效果來源與玩家選 ──
  // getRaceRules／getAllRaceRules／getRaceText 不用改：速度、體型、黑暗視覺、資源與休息、跑團按鈕與提示、PDF 都照內建種族的路讀。
  // 抗性、優勢等由特質的給予經 getActiveEffectSources()（kind: race）讀，不寫進 raceRules 的 resistances。
  const raceById = id => (session.state.races || []).find(race => race.id === id) || null;
  const raceTraitId = (race, trait) => `${race.id}-t${trait.n}`;
  let appliedRaceIds = [];
  const raceStores = () => ({ rules: typeof raceRules === "undefined" ? null : raceRules, text: typeof raceText === "undefined" ? null : raceText });
  // 角色等級（種族特質跟著角色等級，同內建種族；沒填當 1 級）。
  const characterLevelForRace = () => Math.max(Number(globalScope.getCharacterTotalLevel?.(null, { withoutClass: true, blank: 0 })) || 0, 1);
  const raceLevelText = trait => trait.level > 1 ? `（${trait.level} 級）` : "";

  // 次數資源 → 種族內容檔的資源形狀（getCharacterResourceSpecs 照內建種族畫資源列、休息恢復）。
  function raceResourceRule(race, trait) {
    const resource = trait.resource;
    return { key: `${raceTraitId(race, trait)}-r`, label: resource.label || trait.name,
      ...(isCombinedUses(resource.uses.kind) ? { userUses: { ...resource.uses } }
        : { uses: resource.uses.kind === "fixed" ? resource.uses.count : "proficiencyBonus" }),
      ...(resource.recover.short === "all" ? { recover: { short: "all" } } : {}) };
  }

  function toRaceRules(race) {
    return {
      name: race.name, nameEn: race.nameEn, source: "user", creatureType: race.creatureType, sizes: [...race.sizes], speed: race.speed,
      ...(race.darkvision ? { darkvision: race.darkvision } : {}), resistances: [], spellcasting: false, spells: [],
      ...(race.originFeatChoice ? { originFeat: { key: `${race.id}-origin`, label: `${race.name}：起源專長` } } : {}),
      traits: race.traits.map(trait => ({ id: raceTraitId(race, trait), name: trait.name, level: trait.level,
        ...(trait.hint ? { hint: { panels: [...trait.hint.panels], ...(trait.hint.group ? { group: trait.hint.group } : {}), ...(trait.hint.while ? { while: trait.hint.while } : {}) } } : {}),
        ...(trait.resource ? { resource: raceResourceRule(race, trait) } : {}) })),
      // 按鈕跟著特質的取得等級；userFeature 讓跑團用自訂內容的方式顯示（數值填空、骰式可點、「使用能力」先扣再擲）。
      actions: race.traits.flatMap(trait => (trait.actions || []).map(action => {
        const target = raceActionTarget(race, trait, action.use);
        const key = `${raceTraitId(race, trait)}-a${action.n}`;
        return { id: key, key, mode: action.mode, label: action.label, level: trait.level, trait: raceTraitId(race, trait), userFeature: raceTraitId(race, trait),
          ...(action.dice ? { dice: action.dice } : {}), ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
          ...(target ? { resource: target.key, resourceLabel: target.label } : {}) };
      }))
    };
  }

  // 種族頁的一段特質（標題「名稱（3 級）」；說明、「給予：」一行，玩家選的下拉由 decorateRaceFeatures 接在下面）。
  function raceTraitSection(race, trait, picks = null) {
    const section = document.createElement("section");
    section.className = "class-feature-section user-race-trait";
    section.dataset.userFeature = raceTraitId(race, trait);
    section.appendChild(element("h3", "", `${trait.name}${raceLevelText(trait)}`));
    appendSubclassFeatureBody(section, trait, picks, null, race);
    return section;
  }

  // 種族頁 HTML（和建置產物同樣的結構）：類型、體型、速度三行 → 介紹 → 黑暗視覺 → 各特質。
  function raceHtml(race) {
    const root = document.createElement("div");
    root.append(element("div", "race-feature-line", `生物類型：${race.creatureType}`),
      element("div", "race-feature-line", `體型：${race.sizes.join("或")}${race.sizes.length > 1 ? "（自選）" : ""}`),
      element("div", "race-feature-line", `速度：${race.speed} 呎`));
    if (race.intro) {
      const intro = element("div", "class-feature-tagline user-race-intro");
      race.intro.split("\n").map(line => line.trim()).filter(Boolean).forEach((line, index) => {
        if (index) intro.appendChild(document.createElement("br"));
        intro.appendChild(document.createTextNode(line));
      });
      root.appendChild(intro);
    }
    const content = element("div", "class-feature-content");
    if (race.darkvision) {
      const section = element("section", "class-feature-section");
      section.append(element("h3", "", "黑暗視覺"), element("p", "", `你擁有 ${race.darkvision} 呎黑暗視覺。`));
      content.appendChild(section);
    }
    race.traits.forEach(trait => content.appendChild(raceTraitSection(race, trait)));
    root.appendChild(content);
    return root.innerHTML;
  }

  // PDF 種族特質欄（12.5、21.24）：黑暗視覺 → 固定的傷害抗性 → 每項特質一行名稱（有次數的下一行「限用N次」）；3、5 級的照角色等級出現。
  function racePdfLines(race) {
    const gated = (trait, lines) => trait.level > 1 ? [{ minLevel: trait.level, lines }] : lines;
    const lines = race.darkvision ? [`黑暗視覺${race.darkvision}呎`] : [];
    race.traits.forEach(trait => {
      const resistances = fixedPart(trait.grants?.resistances).map(type => `${damageLabel(type)}抗性`);
      if (resistances.length) lines.push(...gated(trait, resistances));
    });
    race.traits.forEach(trait => {
      const rule = trait.resource?.uses;
      const uses = !rule ? [] : rule.kind === "fixed" ? [`限用${rule.count}次`] : rule.kind === "proficiency" ? ["限用{proficiency}次"]
        : [`次數：${ABILITY_LABELS[rule.ability]}調整值＋${rule.kind === "abilityFixed" ? rule.bonus : "等級表數字"}${rule.minimum ? `（至少 ${rule.minimum}）` : ""}`];
      lines.push(...gated(trait, [trait.name, ...uses]));
    });
    return lines;
  }

  // 跑團用的特質文字：給予選的值換成這項特質選的值（{名稱} 留著，跑團顯示時才填數字）。
  function raceTraitTemplate(traitId, text) {
    const found = findSubclassFeature(traitId);
    return fillGrantNames(String(text ?? ""), found?.feature.grants, [subclassPicks[traitId] || {}]);
  }

  // raceText 的形狀：種族頁 html、特質的純文字、按鈕說明（getter：跑團顯示時才代入選的值）、跑團提示（getter：填目前的數值）、PDF 行。
  function toRaceText(race) {
    const traits = {};
    const actions = {};
    const hints = {};
    race.traits.forEach(trait => {
      const id = raceTraitId(race, trait);
      traits[id] = textBlocks(describeUserText(fillGrantNames(trait.text, trait.grants, []))).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");
      (trait.actions || []).forEach(action => {
        Object.defineProperty(actions, `${id}-a${action.n}`, { enumerable: true, get: () => ({ text: raceTraitTemplate(id, trait.text) }) });
      });
      if (trait.hint) {
        Object.defineProperty(hints, id, { enumerable: true, get: () => renderUserFeatureTabletopText(id, trait.summary || trait.text, { overview: true }) });
      }
    });
    return { html: raceHtml(race), traits, actions, hints, pdf: { lines: racePdfLines(race) } };
  }

  function detachRaces() {
    const { rules, text } = raceStores();
    appliedRaceIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedRaceIds = [];
  }

  // 接在內建種族之後（getAllRaceRules 的順序）；種族選單最後一組「自創種族」由 index.html 的 syncUserRaceOptions 依這裡重畫。
  function attachRaces() {
    const { rules, text } = raceStores();
    if (!rules || !text || typeof document === "undefined") return;
    (session.state.races || []).forEach(race => {
      rules[race.id] = toRaceRules(race);
      text[race.id] = toRaceText(race);
      appliedRaceIds.push(race.id);
    });
  }

  // 角色選的自訂種族（找得到的）與已取得的特質（特質等級 ≤ 角色等級）：[{ race, trait, id }]。
  function activeRaceTraits() {
    if (typeof document === "undefined") return [];
    const race = raceById(document.getElementById("race")?.value || "");
    if (!race) return [];
    const level = characterLevelForRace();
    return race.traits.filter(trait => trait.level <= level).map(trait => ({ race, trait, id: raceTraitId(race, trait) }));
  }

  let raceGrantCache = null;
  let raceStateGrantCache = null;
  /**
   * 種族這一種效果來源（character-rules.js 的 getActiveEffectSources() 讀）：已取得的自訂種族特質的給予，
   * [{ source: { kind: "race", id: 特質 ID, label: 特質名稱 }, effects, picks, masteries }]。
   */
  function getActiveRaceEffectSources({ includeStates = false } = {}) {
    const cached = includeStates ? raceStateGrantCache : raceGrantCache;
    if (cached) return cached;
    if (!(session.state.races || []).length) return [];
    const entries = activeRaceTraits().flatMap(({ trait, id }) => {
      const source = { kind: "race", id, label: trait.name };
      const sources = includeStates ? stateEffectSources(trait, source) : [];
      if (trait.grants) {
        const stored = subclassPicks[id] || {};
        const picks = cleanPicks(trait.grants, stored);
        const masteries = (Array.isArray(stored.mastery) ? stored.mastery : []).slice(0, trait.grants.weaponMastery || 0).filter(Boolean);
        sources.push({ source, effects: resolveGrants(trait.grants, picks), picks, masteries });
      }
      return sources;
    });
    if (includeStates) raceStateGrantCache = entries;
    else raceGrantCache = entries;
    Promise.resolve().then(() => {
      raceGrantCache = null;
      raceStateGrantCache = null;
    });
    return entries;
  }

  // 一項特質或子職能力的玩家選缺項（還沒選完、不在清單、多出來的那格還有值；武器精通）。lead 是提醒開頭（「銳眼（鴉人）：」）。
  function grantPickIssues(id, feature, lead) {
    const issues = [];
    if (!feature.grants) return issues;
    const picks = subclassPicks[id] || {};
    const target = index => ({ tab: "basic", selector: `#${CSS.escape(`${id}-pick-${index}`)}`, focusSelector: `#${CSS.escape(`${id}-pick-${index}`)}` });
    const check = (key, label, count, options) => {
      const stored = Array.isArray(picks[key]) ? picks[key] : [];
      const values = stored.slice(0, count);
      const missingIndex = Array.from({ length: count }, (_, index) => index).find(index => !values[index]);
      const staleIndex = values.findIndex(value => value && !options.includes(value));
      if (staleIndex >= 0) issues.push({ ...target(`${key}-${staleIndex + 1}`), message: `${lead}選的${label}已不在清單，請重選。` });
      else if (missingIndex !== undefined) {
        const done = values.filter(Boolean).length;
        issues.push({ ...target(`${key}-${missingIndex + 1}`), message: count > 1 ? `${lead}${label}尚未選完（${done}/${count}）。` : `${lead}${label}尚未選擇。` });
      }
      stored.slice(count).forEach((value, offset) => {
        if (value) issues.push({ ...target(`${key}-${count + offset + 1}`), message: `${lead}${label}只選 ${count} 項，第 ${count + offset + 1} 格不再生效，請改回「請選擇」。` });
      });
    };
    subclassPickGroups(feature).forEach(group => check(group.key, group.label, group.count, group.options.map(option => option.value)));
    const masteryCount = feature.grants.weaponMastery || 0;
    if (masteryCount) check("mastery", "武器精通", masteryCount, masteryWeaponOptions().map(option => option.value));
    return issues;
  }

  /** 缺項提醒：已取得的自訂種族特質，玩家選的值還沒選完、不在清單或多出來；前往角色能力的種族頁那個下拉。 */
  function getRacePickIssues() {
    const level = characterLevelForRace();
    return activeRaceTraits().flatMap(({ race, trait, id }) => {
      const lead = `${trait.name}（${race.name}）：`;
      return [...grantPickIssues(id, trait, lead), ...spellPickIssues(id, trait, lead, level)];
    }).map(issue => ({ ...issue, characterFeaturesTab: "race" }));
  }

  // ── 給予法術（5b）：玩家選的清單、下拉的組、說明的一行、目前生效的法術（spell-sources.js 讀） ──

  const spellRingLabel = ring => ring === 0 ? "戲法" : `${SPELL_LEVEL_LABELS[ring]}法術`;
  const spellAbilityOf = holder => holder?.spellAbility || { kind: "sheet" };
  // 法術名稱（中文名，說明文字與標籤用）；作品不在內容庫的自創法術、目錄沒有的法術照「找不到」標示。
  const grantedSpellName = spellId => globalScope.SpellCatalog?.getSpell?.(spellId)?.nameZh
    || (isUserSpellId(spellId) ? "找不到的自創法術" : `找不到的法術「${spellId}」`);

  /** 玩家選那一列可以選的法術（法術目錄，含自創法術、排在同一環最後）：環階、法表、學派、儀式都要符合。 */
  function spellPickCandidates(pick) {
    const catalog = globalScope.SpellCatalog;
    if (!catalog || !pick) return [];
    return catalog.getAllSpells().filter(spell => spell.level === pick.ring
      && (!pick.classes || catalog.getClassIds(spell.spellId).some(id => pick.classes.includes(id)))
      && (!pick.schools || pick.schools.includes(catalog.getSchool(spell.spellId)))
      && (!pick.ritual || catalog.isRitual(spell)));
  }

  // 篩選的文字：「德魯伊、法師法表；惑控、預言；儀式」。
  function spellPickFilterText(pick) {
    const schoolLabels = Object.fromEntries(Object.entries(SPELL_SCHOOL_IDS).map(([label, id]) => [id, label]));
    return [pick.classes ? `${pick.classes.map(id => SPELL_CLASS_LABELS[id]).join("、")}法表` : "",
      pick.schools ? pick.schools.map(id => schoolLabels[id]).join("、") : "", pick.ritual ? "儀式" : ""].filter(Boolean).join("；");
  }

  /**
   * 說明裡的一行（專長方框、職業頁、種族頁）：「迷蹤步（每長休免費 1 次，也能用法術位）；一環法術 1 個（德魯伊、法師法表；惑控）。施法屬性：智力、感知、魅力選一」。
   * 取得等級較高的列寫「5 級起」；戲法不寫施放方式；施法屬性是角色卡的時不寫。沒有法術時回傳空字串。
   */
  function grantedSpellsText(holder, owner) {
    const spells = holder?.spells || [];
    if (!spells.length) return "";
    const rows = spells.map(row => {
      const cantrip = row.pick ? row.pick.ring === 0 : globalScope.SpellCatalog?.getSpell?.(row.spell)?.level === 0;
      let use = row.use === "resource" ? spellPaymentText(row, holder, owner) : cantrip ? "" : GRANTED_SPELL_USE_SHORT[row.use] || "";
      if (row.allowSlots === false) use = use.replace("，也能用法術位", "");
      if (row.allowSlots === true && !cantrip && !grantUsesSlotsByDefault(row.use)) use += "，或改用法術位";
      const notes = [row.level ? `${row.level} 級起` : "", row.pick ? spellPickFilterText(row.pick) : "", use].filter(Boolean);
      const name = row.pick ? `${spellRingLabel(row.pick.ring)} 1 個` : grantedSpellName(row.spell);
      return notes.length ? `${name}（${notes.join("；")}）` : name;
    }).join("；");
    const ability = spellAbilityOf(holder);
    const abilityText = ability.kind === "fixed" ? ABILITY_LABELS[ability.ability]
      : ability.kind === "choose" ? `${ability.from.map(id => ABILITY_LABELS[id]).join("、")}選一` : "";
    return abilityText ? `${rows}。施法屬性：${abilityText}` : rows;
  }

  // 法術用不用得到施法屬性的數字（豁免 DC、法術攻擊、加施法調整值）：內建法術看法術目錄（SpellCatalog.usesCastingNumbers），
  // 自創法術看敘述有沒有 {法術DC}／{法術命中}（含舊名稱 {法術攻擊}）。
  const CASTING_NUMBER_NAMES = /\{(法術DC|法術命中|法術攻擊)\}/u;
  function spellUsesCastingNumbers(spellId) {
    if (isUserSpellId(spellId)) {
      const spell = session.state.spells.find(spell => spell.spellId === spellId);
      return CASTING_NUMBER_NAMES.test(spell?.description || "") || Boolean(spell?.resolution?.some(({ check, effect }) =>
        check?.attack === "spell" || check?.ability === "spellcasting" || check?.dc?.source === "spell" || effect?.add?.source === "spellcasting"));
    }
    return globalScope.SpellCatalog?.usesCastingNumbers?.(spellId) === true;
  }

  /**
   * 這一處要不要問施法屬性（21.27 補充）：給的法術（指定的，加上玩家已經選、還在清單上的）至少有一個用得到數字時才要。
   * 不要時施法屬性的下拉不出現、不提醒、跑團不另算數字；已經存的值照留。
   */
  function holderNeedsCastingAbility(holder, picks, level) {
    return (holder?.spells || []).some(row => {
      if (level !== undefined && (row.level || 0) > level) return false;
      const spellId = row.spell || resolveGrantedRow(row, picks);
      return Boolean(spellId) && spellUsesCastingNumbers(spellId);
    });
  }

  /**
   * 一處的玩家選下拉（專長列、職業頁、種族頁共用）：[{ key, label, count: 1, options, minLevel?, hidden? }]，施法屬性在前，接著每一列玩家選的法術。
   * 標籤：「施法屬性」（只有一列、而且是指定的法術時「施法屬性（動物交談）」）、「一環法術」（同環有兩列時加序號；取得等級較高時接「（5 級起）」）。
   * picks 是那一處目前選的值：給的法術都用不到數字時，施法屬性那一組標 hidden（專長列留著下拉、只是不顯示，值照存；其他地方直接略過）。
   */
  function spellPickGroups(holder, picks = {}, level) {
    const spells = holder?.spells || [];
    if (!spells.length) return [];
    const groups = [];
    const ability = spellAbilityOf(holder);
    if (ability.kind === "choose") {
      const only = spells.length === 1 && spells[0].spell ? grantedSpellName(spells[0].spell) : "";
      groups.push({ key: SPELL_ABILITY_PICK_KEY, label: only ? `施法屬性（${only}）` : "施法屬性", count: 1,
        options: ability.from.map(id => ({ value: id, label: ABILITY_LABELS[id] })), ...(holderNeedsCastingAbility(holder, picks, level) ? {} : { hidden: true }) });
    }
    const rows = spells.filter(row => row.pick);
    const labels = rows.map(row => spellRingLabel(row.pick.ring));
    rows.forEach((row, index) => {
      const sameRing = labels.filter(label => label === labels[index]).length > 1;
      const number = sameRing ? ` ${labels.slice(0, index + 1).filter(label => label === labels[index]).length}` : "";
      groups.push({ key: `spell${row.n}`, label: `${labels[index]}${number}${row.level ? `（${row.level} 級起）` : ""}`, count: 1, minLevel: row.level || 0,
        // 下拉選項照其他法術選單的寫法（「人型魅惑術 Charm Person」，自創法術只寫名稱）。
        options: spellPickCandidates(row.pick).map(spell => ({ value: spell.spellId, label: globalScope.SpellCatalog.getDisplayName(spell.spellId) || spell.nameZh })) });
    });
    return groups;
  }

  // 專長的給予法術：自訂專長是作品本身，內容檔專長是 featRules 的 spells／spellAbility（建置照同一個形狀）。沒有時 null。
  function featSpellHolder(featId) {
    const feat = session.state.feats.find(item => item.id === featId);
    if (feat) return feat.spells?.length ? feat : null;
    const rules = globalScope.getFeatRules?.(featId);
    return rules && rules.source !== "user" && rules.spells?.length ? { id: featId, name: featId, spells: rules.spells, ...(rules.spellAbility ? { spellAbility: rules.spellAbility } : {}) } : null;
  }

  /** 專長列下面給予法術的玩家選下拉（feat-ui.js 的 syncUserFeatControls、缺項提醒讀；picks 是那一格選的值）；沒有時是空陣列。 */
  const getFeatSpellPickGroups = (featId, picks = {}) => spellPickGroups(featSpellHolder(featId), picks);

  // 一列的法術：指定的（目錄找不到時不給）或玩家選的（還在清單上才給）。picks 是那一處選的值（{ spell<n>: [ID], spellAbility: [屬性] }）。
  const selectedGrantedSpellId = (row, picks) => row.spell || picks?.[`spell${row.n}`]?.[0] || "";
  function resolveGrantedRow(row, picks) {
    if (row.spell) return globalScope.SpellCatalog?.getSpell?.(row.spell) ? row.spell : "";
    const value = selectedGrantedSpellId(row, picks);
    return value && spellPickCandidates(row.pick).some(spell => spell.spellId === value) ? value : "";
  }

  // 施法屬性：固定的、玩家選的（還沒選或不在清單時是空字串＝用角色卡的施法屬性）。
  function resolveSpellAbility(holder, picks) {
    const ability = spellAbilityOf(holder);
    if (ability.kind === "fixed") return ability.ability;
    if (ability.kind !== "choose") return "";
    const value = Array.isArray(picks?.[SPELL_ABILITY_PICK_KEY]) ? picks[SPELL_ABILITY_PICK_KEY][0] : "";
    return ability.from.includes(value) ? value : "";
  }

  let grantedSpellCache = null;
  let computingGrantedSpells = false;
  const hasFeatSpellHolders = () => session.state.feats.some(feat => feat.spells?.length)
    || Object.values(globalScope.getAllFeatRules?.() || {}).some(rules => rules?.source !== "user" && rules?.spells?.length);

  /**
   * 目前生效的給予法術：{ entries: [{ key, spellId, use, ability（空字串＝角色卡的施法屬性）, kind: feat|subclass|race, name, owner?, classId? }], sources }。
   * sources 是有給予法術、而且已取得的地方數（玩家還沒選法術也算，給「有施法來源」判斷）。
   * 專長算選了而且可用的每一格（同一個專長第 2 格起來源識別碼接 @2、@3）；子職能力跟著職業等級、種族特質跟著角色等級，列的 level 另外擋。
   * getFeatUsageEntries 判斷專長資格時會讀「有施法來源」而繞回這裡：計算中重入時回傳空的。
   */
  function getActiveGrantedSpellState() {
    if (computingGrantedSpells) return { entries: [], missing: [], sources: 0 };
    if (grantedSpellCache) return grantedSpellCache;
    computingGrantedSpells = true;
    try {
      const entries = [];
      const missing = [];
      let sources = 0;
      const collect = (holder, base, picks, level, suffix, info) => {
        const rows = (holder.spells || []).filter(row => (row.level || 0) <= level);
        if (rows.length) sources += 1;
        // 給的法術都用不到數字時不另算施法屬性（跑團不多寫那一行）。
        const ability = holderNeedsCastingAbility(holder, picks, info.kind === "class" ? level : undefined) ? resolveSpellAbility(holder, picks) : "";
        rows.forEach(row => {
          const spellId = resolveGrantedRow(row, picks);
          const key = `${base}-s${row.n}${suffix}`;
          const resource = row.allowSlots === undefined ? {} : { allowSlots: row.allowSlots };
          if (row.use === "resource") {
            const owner = base.replace(/-[fto][1-9][0-9]*$/u, "");
            resource.resourceKey = row.resourceKey === "self" ? `${info.kind === "option" ? owner : base}-r`
              : /^[ft]:/u.test(row.resourceKey) ? `${owner}-${row.resourceKey.replace(":", "")}-r` : row.resourceKey;
            resource.resourceCost = row.resourceCost;
            resource.allowSlots = Boolean(row.allowSlots);
          }
          if (spellId) {
            entries.push({ key, spellId, use: row.use, ability, ...resource, ...info });
          } else {
            const retained = selectedGrantedSpellId(row, picks);
            if (isUserSpellId(retained) && !globalScope.SpellCatalog?.getSpell?.(retained)) {
              missing.push({ key, spellId: retained, use: row.use, ability, ...info, missing: true });
            }
          }
        });
      };
      if (typeof document !== "undefined" && hasFeatSpellHolders()) {
        const level = Math.max(Number(globalScope.getCharacterTotalLevel?.()) || 0, 1);
        const counts = new Map();
        (globalScope.getFeatUsageEntries?.() || []).filter(entry => entry.usable).forEach(entry => {
          const holder = featSpellHolder(entry.value);
          if (!holder) return;
          const count = (counts.get(holder.id) || 0) + 1;
          counts.set(holder.id, count);
          collect(holder, holder.id, globalScope.getUserFeatRowChoice?.(entry.row)?.picks || {}, level, count > 1 ? `@${count}` : "", { kind: "feat", name: holder.name });
        });
      }
      activeSubclassFeatures().filter(({ feature }) => feature.spells?.length).forEach(({ subclass, feature, id, level, classId }) => {
        collect(feature, id, subclassPicks[id], level, "", { kind: "subclass", name: feature.name, owner: subclass.name, classId });
      });
      classChoiceSources(activeUserClassFeatures()).filter(({ feature }) => feature.spells?.length).forEach(({ record, feature, id, level, classId }) => {
        collect(feature, id, subclassPicks[id], level, "", { kind: "class", name: feature.name, owner: record.name, classId });
      });
      const raceLevel = typeof document === "undefined" ? 0 : characterLevelForRace();
      activeRaceTraits().filter(({ trait }) => trait.spells?.length).forEach(({ race, trait, id }) => {
        collect(trait, id, subclassPicks[id], raceLevel, "", { kind: "race", name: trait.name, owner: race.name });
      });
      // 選項庫（21.37）：生效的每一次；玩家選的法術每一次各自給，指定的法術只在第一次給（重複選不重複給）。
      effectiveLibraryOptions().filter(({ option }) => option.spells?.length).forEach(({ library, option, entries, level, classId }) => {
        entries.forEach((entry, index) => {
          const holder = index === 0 ? option : { ...option, spells: option.spells.filter(row => row.pick) };
          collect(holder, libraryOptionId(library, option), subclassPicks[entry.pickId], level, entry.k > 1 ? `@${entry.k}` : "",
            { kind: "option", name: option.name, owner: library.name, ...(classId ? { classId } : {}) });
        });
      });
      grantedSpellCache = { entries, missing, sources };
      Promise.resolve().then(() => { grantedSpellCache = null; });
      return grantedSpellCache;
    } finally {
      computingGrantedSpells = false;
    }
  }
  function getActiveGrantedSpells({ includeMissing = false } = {}) {
    const { entries, missing } = getActiveGrantedSpellState();
    return copyState(includeMissing ? entries.concat(missing) : entries);
  }
  /** 有沒有已取得的給予法術來源（character-rules.js 的「有施法來源」判斷讀；玩家還沒選法術也算）。 */
  const hasActiveGrantedSpellSource = () => getActiveGrantedSpellState().sources > 0;

  /**
   * 子職能力、種族特質給予法術的缺項：施法屬性、法術還沒選或已不在清單（列的取得等級還沒到不提醒）。level 是那一處的等級（職業或角色等級）。
   */
  function spellPickIssues(id, holder, lead, level, abilityLevel) {
    const picks = subclassPicks[id] || {};
    return spellPickGroups(holder, picks, abilityLevel).filter(group => !group.hidden && (group.minLevel || 0) <= level).flatMap(group => {
      const value = Array.isArray(picks[group.key]) ? picks[group.key][0] || "" : "";
      const selector = `#${CSS.escape(`${id}-pick-${group.key}-1`)}`;
      if (!value) return [{ tab: "basic", selector, focusSelector: selector, message: `${lead}${group.label}尚未選擇。` }];
      if (!group.options.some(option => option.value === value)) return [{ tab: "basic", selector, focusSelector: selector, message: `${lead}選的${group.label}已不在清單，請重選。` }];
      return [];
    });
  }

  const MISSING_RACE_TEXT = "這台裝置的資料庫裡找不到這個角色選的自創種族。角色卡會保留這個選擇，但在找回之前不會生效（計算時當作沒有種族）。";
  /**
   * 角色能力視窗的種族頁（sheet-features.js 的 updateRaceFeature 畫完後呼叫）：自訂種族的特質照目前選的值重畫，下面接玩家選的下拉；
   * 角色選的自訂種族找不到時寫一段說明與找回來的方法。
   */
  function decorateRaceFeatures(container) {
    if (!container || typeof document === "undefined") return;
    container.querySelectorAll("section[data-user-feature]").forEach(renderUserFeatureSection);
    const value = document.getElementById("race")?.value || "";
    if (!isUserRaceId(value) || raceById(value)) return;
    container.replaceChildren(element("p", "user-subclass-missing user-race-missing", `${MISSING_RACE_TEXT}如需找回，請在「自創房規資料庫」用「從 JSON 檔加入」，加入當初匯出的備份檔。`));
  }

  /** 種族選單最後一組「自創種族」的選項（index.html 的 syncUserRaceOptions 讀）：[{ value, label, user: true }]；名稱在分享頁加「(自創)」。 */
  function getRaceSelectOptions() {
    return (session.state.races || []).map(race => ({ value: race.id, label: globalScope.formatUserContentName?.(race.name) || race.name, user: true }));
  }

  // ── 自訂種族的編輯視窗（「自創房規資料庫」總覽的種族組進來；入口只在總覽，21.6）：variant user-race-editor ──

  const builtinRaceNameList = () => Object.values(globalScope.getAllRaceRules?.() || {}).filter(rules => rules.source !== "user").map(rules => rules.name);
  const raceInUse = raceId => typeof document !== "undefined" && document.getElementById("race")?.value === raceId;

  async function commitRace(race, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.races.some(work => work.id === race.id
        && stableJson(work) !== stableJson(race))) return { fail: { reason: "stale" } };
      const list = current.races || [];
      const exists = list.some(item => item.id === race.id);
      const races = remove ? list.filter(item => item.id !== race.id) : exists ? list.map(item => item.id === race.id ? race : item) : [...list, race];
      if (!remove && !exists && races.length > ADD_LIMITS.races) return { fail: { reason: "limit", kind: "races", limit: ADD_LIMITS.races, over: races.length - ADD_LIMITS.races } };
      return { next: { ...current, races } };
    }, { expectedRevision });
    if (result.ok) {
      refreshRaceSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 種族改了（新增、編輯、刪除、其他分頁）：種族選單、種族頁、速度、體型、資源與提醒重算（index.html 的 applyUserRaceChange）。
  function refreshRaceSheet() {
    if (typeof document === "undefined") return;
    globalScope.applyUserRaceChange?.();
    refreshSheet();
  }

  async function confirmRaceDelete(race, trigger) {
    const restore = DELETE_RESTORE_TEXT;
    const message = raceInUse(race.id)
      ? `目前角色正在使用「${race.name}」。刪除後，角色的種族會改回「待選」、體型也會清空，角色卡也無法再選用這個作品。${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創種族「${race.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function raceWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創種族已達上限（${ADD_LIMITS.races} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 編輯（raceId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
  async function openRaceEditor(raceId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = raceId ? raceById(raceId) : null;
    if (raceId && !existing) return false;
    if (!existing && (session.state.races || []).length >= ADD_LIMITS.races) return false;
    const draft = existing ? copyState(existing)
      : { name: "", creatureType: "人型生物", sizes: ["中型"], speed: 30, traits: [] };
    const base = existing ? copyState(existing) : null;
    const draftId = existing?.id || createRaceId();
    let traitSeq = Math.max(draft.traitSeq || 0, ...draft.traits.map(trait => trait.n));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let traitRows = [];
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};

    const content = element("div", "user-content-form user-subclass-form user-race-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "說明文字僅供閱讀，網站不會自動計算。角色卡只會套用速度、體型、黑暗視覺，以及各特質的「給予」與「給予法術」。"));

    const nameAllowance = Array.from(draft.name).length - Array.from(nameBase(draft.name)).length;
    fields.name = textInput("ur-name", draft.name, RACE_LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => RACE_LIMITS.name + nameAllowance);
    fields.creatureType = textInput("ur-type", draft.creatureType, RACE_LIMITS.creatureType);
    const typeCounter = counter(fields.creatureType, () => RACE_LIMITS.creatureType);
    const nameRow = element("div", "user-content-name-row");
    nameRow.append(labeled("種族名稱", fields.name, nameCounter.output), labeled("生物類型", fields.creatureType, typeCounter.output));
    fields.intro = textInput("ur-intro", draft.intro || "", RACE_LIMITS.intro, { multiline: true });
    const introCounter = counter(fields.intro, () => RACE_LIMITS.intro);
    const introField = labeled("種族介紹（選填）", fields.intro, introCounter.output);
    introField.appendChild(element("p", "user-content-note", "顯示在種族頁的類型、體型、速度下面，總覽只顯示第一行。可以換行；{感知} 這類名稱不會換成數字。"));
    // 體型、速度、黑暗視覺：網站本來就會讀的種族欄位。
    const basics = element("fieldset", "user-content-box user-content-compact user-race-basics");
    basics.appendChild(element("legend", "", "基本數值"));
    fields.sizes = RACE_SIZES.map(size => compactCheck(`ur-size-${size === "中型" ? "medium" : "small"}`, size, draft.sizes.includes(size), size));
    const sizeTicks = element("div", "user-content-ticks");
    sizeTicks.append(...fields.sizes.map(check => check.label), element("span", "user-content-note", "兩種都勾選時，角色卡會多一個體型選單，讓玩家自行選擇。"));
    attachFieldMessage(fields.sizes[0].input);
    const sizeLine = compactLine("體型", sizeTicks);
    sizeLine.line.appendChild(fieldMessages.get(fields.sizes[0].input));
    fields.speed = selectInput("ur-speed", RACE_SPEEDS.map(speed => [String(speed), String(speed)]), String(draft.speed));
    fields.speed.setAttribute("aria-label", "速度（呎）");
    fields.darkvision = selectInput("ur-darkvision", RACE_DARKVISION.map(feet => [String(feet), feet ? String(feet) : "沒有"]), String(draft.darkvision || 0));
    fields.darkvision.setAttribute("aria-label", "黑暗視覺（呎）");
    fields.originFeatChoice = compactCheck("ur-origin-feat", "origin", draft.originFeatChoice === true, "讓玩家在角色卡上選 1 個起源專長");
    basics.append(sizeLine.line, compactLine("速度", fields.speed, element("span", "user-content-choice-text", "呎")).line,
      compactLine("黑暗視覺", fields.darkvision, element("span", "user-content-choice-text", "呎")).line,
      element("p", "user-content-note", "專長、子職給的黑暗視覺和種族取最大。"));
    basics.appendChild(fields.originFeatChoice.label);
    content.append(nameRow, englishNameField(fields, draft), introField, basics);

    // 特質清單：每項一個 <details>（新加的展開），標題即時顯示「名稱（3 級）」；↑↓ 排序。
    const traitSection = element("section", "user-content-section");
    const sectionHead = element("div", "user-content-section__head");
    const totals = element("span", "user-content-counter user-content-totals");
    sectionHead.append(element("h3", "user-content-section__title", "特質"), totals);
    const traitList = element("div", "user-content-list");
    const addTrait = element("button", "user-content-add", "＋新增特質");
    addTrait.type = "button";
    const traitLimitNote = element("span", "user-content-note", `最多 ${RACE_LIMITS.traits} 項特質`);
    const traitTools = element("div", "user-content-tools");
    traitTools.append(addTrait, traitLimitNote);
    traitSection.append(sectionHead, element("p", "user-content-note", "空一行可以分段；行首加「- 」會變成清單；用兩個星號包住的字（**粗體**）會變粗體；{感知} 這類名稱在跑團時會換成數值，可用的名稱請點說明旁的 i 查看。特質的取得等級以角色等級計算。"),
      traitList, traitTools);
    content.appendChild(traitSection);

    const textUsed = () => traitRows.reduce((total, row) => total + row.text.value.length, 0);
    function syncLimits() {
      const used = textUsed();
      const remaining = RACE_LIMITS.raceText - used;
      traitRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(RACE_LIMITS.traitText, remaining + row.text.value.length));
        row.textCounter.update();
        row.up.disabled = index === 0;
        row.down.disabled = index === traitRows.length - 1;
        row.syncTitle();
      });
      totals.textContent = `合計 ${used}／${RACE_LIMITS.raceText}`;
      totals.classList.toggle("user-content-counter--full", remaining <= 0);
      addTrait.disabled = traitRows.length >= RACE_LIMITS.traits || remaining <= 0;
      traitLimitNote.textContent = remaining <= 0 ? `說明合計已達 ${RACE_LIMITS.raceText} 字` : `最多 ${RACE_LIMITS.traits} 項特質`;
      traitLimitNote.hidden = !addTrait.disabled;
    }

    // 種族特質的次數資源，長休全部恢復。
    function createRaceResourceEditor(row, value, index) {
      const resource = value.resource || null;
      const box = element("fieldset", "user-content-box user-content-resource user-subclass-resource");
      box.appendChild(element("legend", "", "次數資源（選填）"));
      const enabled = choice("checkbox", { id: `ur-resource-enabled-${index}`, checked: Boolean(resource), text: "這項特質有使用次數" });
      const fieldsBox = element("div", "user-content-resource-fields");
      const count = numberInput(`ur-resource-count-${index}`, resource?.uses.count || 1, 1, RESOURCE_MAX_USES);
      count.setAttribute("aria-label", "固定次數");
      const usesRadio = (kind, text, extra) => choice("radio", { name: `ur-resource-uses-${index}`, id: `ur-resource-uses-${kind}-${index}`,
        value: kind, checked: kind === (resource?.uses.kind || "fixed"), text, extra });
      const usesRows = [usesRadio("fixed", "固定", [count, "次"]), usesRadio("proficiency", "等於熟練加值"),
        ...combinedUsesKinds.map(([kind, label]) => usesRadio(kind, label))];
      const combined = createCombinedUsesEditor(`ur-resource-combined-${index}`, resource?.uses);
      const short = selectInput(`ur-resource-short-${index}`, Object.entries(RACE_SHORT_RECOVERY), String(resource?.recover.short ?? 0));
      short.setAttribute("aria-label", "短休");
      const recoveryRow = element("div", "user-content-choice-row");
      recoveryRow.append(short, element("span", "user-content-choice-text", "長休全部恢復"));
      const label = textInput(`ur-resource-label-${index}`, resource?.label || "", LIMITS.name);
      const labelCounter = counter(label, () => LIMITS.name);
      fieldsBox.append(...usesRows.map(item => item.row), combined.box, recoveryRow, labeled("資源名稱（選填，預設是特質名稱）", label, labelCounter.output));
      box.append(enabled.row, fieldsBox);
      const kindOf = () => fieldsBox.querySelector(`input[name="ur-resource-uses-${index}"]:checked`)?.value || "fixed";
      function sync() {
        fieldsBox.hidden = !enabled.input.checked;
        combined.sync(kindOf());
        count.disabled = kindOf() !== "fixed";
        syncUseOptions();
      }
      enabled.input.addEventListener("change", sync);
      usesRows.forEach(({ input }) => input.addEventListener("change", sync));
      label.addEventListener("input", syncUseOptions);
      return {
        box, sync,
        enabled: enabled.input,
        label: () => label.value.trim(),
        read(flag) {
          if (!enabled.input.checked) return null;
          const kind = kindOf();
          const fixed = Number(count.value);
          if (kind === "fixed" && (!Number.isInteger(fixed) || fixed < 1 || fixed > RESOURCE_MAX_USES)) flag(`固定次數請填 1～${RESOURCE_MAX_USES}。`, count);
          const resourceName = label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
          if (!resourceName && label.value.length) flag("資源名稱不能只有空白；不填就用特質名稱。", label);
          return { uses: isCombinedUses(kind) ? combined.read(kind, flag) : kind === "fixed" ? { kind, count: fixed } : { kind: "proficiency" }, recover: { short: short.value === "all" ? "all" : 0 },
            ...(resourceName ? { label: resourceName } : {}), ...extrasOf(resource, ["uses", "recover", "label"]) };
        }
      };
    }

    // 「使用時扣」的選項：不扣／這項特質的次數／同種族另一項特質的次數（值 self、t:<特質 n>）。
    function useTargets(row) {
      const targets = [];
      if (row.resourceEditor?.enabled.checked) {
        const label = row.resourceEditor.label() || row.name.value.trim() || "這項特質";
        targets.push({ value: "self", label, text: `這項特質的次數（${label}）`, level: Number(row.level.value) });
      }
      traitRows.forEach(other => {
        if (other === row || !other.resourceEditor?.enabled.checked) return;
        const label = other.resourceEditor.label() || other.name.value.trim() || "另一項特質";
        targets.push({ value: `t:${other.n}`, label, text: `「${label}」的次數`, level: Number(other.level.value) });
      });
      return targets;
    }
    const syncUseOptions = () => traitRows.forEach(row => { (row.actionRows || []).forEach(action => action.syncUse()); row.stateEditor?.syncUse(); });

    function createRaceActionsEditor(row, value) {
      let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
      row.actionRows = [];
      const section = element("section", "user-content-section user-subclass-actions");
      section.append(element("h3", "user-content-section__title", "跑團按鈕（選填）"),
        element("p", "user-content-note", `每項特質最多 ${RACE_LIMITS.actionsPerTrait} 個按鈕，達到特質的取得等級後會出現在跑團「行動」頁對應的分頁。填寫骰式後，跑團說明會多一個擲骰按鈕；設定扣次數時，按鈕會改成「使用能力」，按下後先扣次數再擲骰。`));
      const list = element("div", "user-content-list");
      const addAction = element("button", "user-content-add", "＋新增跑團按鈕");
      addAction.type = "button";
      const limitNote = element("span", "user-content-note", `最多 ${RACE_LIMITS.actionsPerTrait} 個按鈕`);
      const tools = element("div", "user-content-tools");
      tools.append(addAction, limitNote);
      section.append(list, tools);
      const syncActionLimits = () => {
        row.actionRows.forEach((action, actionIndex) => { action.legend.textContent = `跑團按鈕 ${actionIndex + 1}`; });
        addAction.disabled = row.actionRows.length >= RACE_LIMITS.actionsPerTrait;
        limitNote.hidden = !addAction.disabled;
      };
      function addActionRow(action = null, focus = false) {
        const index = nextIndex();
        const current = action || { n: ++actionSeq, mode: "action", label: row.name.value.trim().slice(0, LIMITS.name) };
        const fieldset = element("fieldset", "user-content-item user-content-item--action");
        const legend = element("legend", "user-content-item__legend");
        const mode = selectInput(`ur-action-mode-${index}`, Object.entries(ACTION_MODES), current.mode);
        const label = textInput(`ur-action-label-${index}`, current.label, LIMITS.name);
        const labelCounter = counter(label, () => LIMITS.name);
        const grid = element("div", "user-content-action-grid");
        grid.append(labeled("分頁", mode), labeled("按鈕名稱", label, labelCounter.output));
        const use = selectInput(`ur-action-use-${index}`, [["", "不扣"]], "");
        use.setAttribute("aria-label", "使用時扣");
        attachFieldMessage(use);
        const unit = element("span", "user-content-choice-text");
        const useRow = element("div", "user-content-choice-row user-subclass-action-use");
        useRow.append(element("span", "user-content-choice-text", "使用時扣"), use, unit, fieldMessages.get(use));
        let chosen = current.use ? (current.use.from === "self" ? "self" : `t:${current.use.n}`) : "";
        use.addEventListener("change", () => { chosen = use.value; syncUse(); });
        function syncUse() {
          const targets = useTargets(row);
          use.replaceChildren(new Option("不扣", ""), ...targets.map(target => new Option(target.text, target.value)));
          if (chosen && !targets.some(target => target.value === chosen)) use.appendChild(new Option("（這項次數已不在，請改選）", chosen));
          use.value = chosen;
          unit.textContent = chosen ? "1 次" : "";
        }
        const dice = textInput(`ur-action-dice-${index}`, current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
        dice.spellcheck = false;
        dice.placeholder = "例如 1d8+{感知}";
        const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
        const dicePreview = element("p", "user-content-note user-content-dice-preview");
        dicePreview.id = `ur-action-dice-preview-${index}`;
        dicePreview.setAttribute("aria-live", "polite");
        dice.setAttribute("aria-describedby", `${dicePreview.id} ${dice.getAttribute("aria-describedby") || ""}`.trim());
        function updateDicePreview() {
          const template = dice.value.trim();
          const parsed = template ? parseDiceTemplate(template, null) : null;
          dicePreview.classList.toggle("user-content-dice-preview--error", Boolean(parsed && !parsed.ok));
          if (!parsed) dicePreview.textContent = "不擲骰。";
          else if (!parsed.ok) dicePreview.textContent = parsed.error;
          else {
            const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(null));
            const skipped = describeSkippedDice(resolved.skipped);
            dicePreview.textContent = resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
              : resolved.reason === "missing" ? `目前會擲：角色卡沒有${nameWord(resolved.name, null)}，按下時不擲骰。`
                : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
          }
        }
        dice.addEventListener("input", updateDicePreview);
        const diceField = labeled("骰式（選填）", dice, diceCounter.output);
        attachNameTips(diceField, dice, { kind: "dice" });
        diceField.appendChild(dicePreview);
        const remove = element("button", "user-content-item__remove", "移除這個按鈕");
        remove.type = "button";
        const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
        const entry = { n: current.n, legend, mode, label, use, dice, syncUse, chosen: () => chosen,
          resolutionEditor, extras: extrasOf(action, ["n", "mode", "label", "dice", "use", "resolution"]), useExtras: extrasOf(action?.use, ["from", "n"]) };
        remove.addEventListener("click", () => {
          row.actionRows = row.actionRows.filter(item => item !== entry);
          fieldset.remove();
          syncActionLimits();
          addAction.focus();
        });
        fieldset.append(legend, grid, useRow, diceField, resolutionEditor.element, remove);
        list.appendChild(fieldset);
        row.actionRows.push(entry);
        syncUse();
        updateDicePreview();
        syncActionLimits();
        if (focus) mode.focus();
      }
      addAction.addEventListener("click", () => addActionRow(null, true));
      (value.actions || []).forEach(action => addActionRow(action));
      syncActionLimits();
      return {
        box: section,
        nextSeq: () => actionSeq,
        read(flag) {
          const level = Number(row.level.value);
          return row.actionRows.map(entry => {
            const label = entry.label.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
            if (!label) flag("按鈕名稱不能只有空白。", entry.label, !entry.label.value.length);
            const diceText = entry.dice.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim();
            if (diceText) {
              const parsed = parseDiceTemplate(diceText, null);
              if (!parsed.ok) flag(parsed.error, entry.dice);
            }
            const chosen = entry.chosen();
            const target = chosen ? useTargets(row).find(item => item.value === chosen) : null;
            if (chosen && !target) flag("這項次數已不在，請改選。", entry.use);
            else if (target && target.level > level) flag(`這項次數要到 ${target.level} 級才有，比這項特質（${level} 級）晚。`, entry.use);
            const use = !chosen ? null : chosen === "self" ? { from: "self" } : { from: "trait", n: Number(chosen.slice(2)) };
            return { n: entry.n, mode: entry.mode.value, label, ...(diceText ? { dice: diceText } : {}), ...(use ? { use: { ...use, ...entry.useExtras } } : {}),
              ...readResolutionField(entry.resolutionEditor, flag), ...entry.extras };
          });
        }
      };
    }

    function addTraitRow(trait = null, open = false) {
      const index = nextIndex();
      const value = trait || { n: ++traitSeq, level: 1, name: "", text: "" };
      const details = element("details", "user-subclass-feature user-race-trait-row");
      details.open = open;
      const summary = element("summary");
      const title = element("span", "user-subclass-feature__title");
      const tools = element("span", "user-subclass-feature__tools");
      const iconButton = (text, label) => {
        const button = element("button", "user-content-icon-button", text);
        button.type = "button";
        button.setAttribute("aria-label", label);
        return button;
      };
      const up = iconButton("↑", "上移這項特質");
      const down = iconButton("↓", "下移這項特質");
      const remove = element("button", "user-content-item__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這項特質");
      tools.append(up, down, remove);
      summary.append(title, tools);
      const body = element("div", "user-subclass-feature__body");
      const level = selectInput(`ur-trait-level-${index}`, RACE_TRAIT_LEVELS.map(item => [String(item), `${item} 級`]), String(value.level));
      const name = textInput(`ur-trait-name-${index}`, value.name || "", LIMITS.name);
      const nameCounterOut = counter(name, () => LIMITS.name);
      const levelRow = element("div", "user-subclass-level-row");
      levelRow.append(labeled("取得等級", level), labeled("特質名稱", name, nameCounterOut.output));
      const text = textInput(`ur-trait-text-${index}`, value.text || "", RACE_LIMITS.traitText, { multiline: true });
      const textField = labeled("規則文字（供玩家閱讀）", text, null);
      const row = { n: value.n, details, title, up, down, remove, level, name, text, textCounter: null, extras: extrasOf(value, RACE_TRAIT_KEYS) };
      row.textCounter = counter(text, () => text.maxLength);
      textField.querySelector(".user-content-field__head").appendChild(row.textCounter.output);
      const grantKeysOf = () => row.grantEditor?.keys() || [];
      attachNameTips(textField, text, { kind: "text", grantKeys: grantKeysOf });
      const stateChoices = () => [["這項特質的狀態", row.stateEditor?.enabled.checked
        ? [[`${draftId}-t${row.n}`, (cleanToggleStateLabel(row.stateEditor.label.value) || "未命名狀態") + "中"]] : []], ...defaultStateChoices()];
      row.hintEditor = createHintEditor({ prefix: "ur-trait-hint", nextIndex, value, tipsGrantKeys: grantKeysOf, stateChoices });
      row.grantEditor = createGrantEditor({ prefix: `ur-t${index}`, nextIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
        grantLineText: "在種族頁列出給予摘要（僅影響顯示）",
        baseNote: "角色等級達到這項特質的取得等級才生效。", pickNote: "角色在角色能力的種族頁這項特質下方選。" });
      row.stateGrantEditor = createStateGrantEditor({ prefix: "ur-t" + index, nextIndex, value: value.stateGrants, stateChoices });
      row.spellEditor = createSpellGrantEditor({ prefix: `ur-t${index}`, kind: "race", value, nextIndex, minLevel: () => Number(level.value) || 1,
        getLocalResources: () => useTargets(row),
        spellLineText: "在種族頁顯示「給予法術」那一行",
        noteText: "法術會列在法術頁，標示「特質名稱（種族名稱）」，不占準備名額。設成「玩家選」的法術和施法屬性，由角色在角色能力的種族頁這項特質下方挑選，自創法術也能選。" });
      row.resourceEditor = createRaceResourceEditor(row, value, index);
      row.stateEditor = createFeatureStateEditor({ prefix: `ur-state-${index}`, definition: value.state, ownerLabel: "種族",
        getLevel: () => Number(level.value), getTargets: () => row.resourceEditor.enabled.checked ? [{ value: "self", text: "這項特質的次數" }] : [],
        onStateChange() { row.stateGrantEditor.sync(); row.hintEditor.syncStates(); } });
      row.stateGrantEditor.sync();
      row.hintEditor.syncStates();
      row.actionsEditor = createRaceActionsEditor(row, value);
      row.syncTitle = () => {
        const nameText = name.value.trim();
        title.replaceChildren(nameText ? document.createTextNode(nameText) : element("small", "", "（還沒取名）"));
        if (Number(level.value) > 1) title.appendChild(element("small", "", `（${level.value} 級）`));
      };
      level.addEventListener("change", () => { row.syncTitle(); syncUseOptions(); });
      name.addEventListener("input", () => { row.syncTitle(); syncUseOptions(); });
      text.addEventListener("input", syncLimits);
      const move = offset => event => {
        event.preventDefault();
        const position = traitRows.indexOf(row);
        const target = position + offset;
        if (position < 0 || target < 0 || target >= traitRows.length) return;
        traitRows.splice(position, 1);
        traitRows.splice(target, 0, row);
        traitList.insertBefore(details, offset < 0 ? traitRows[target + 1].details : traitRows[target - 1].details.nextSibling);
        syncLimits();
        (offset < 0 ? up : down).focus();
      };
      up.addEventListener("click", move(-1));
      down.addEventListener("click", move(1));
      remove.addEventListener("click", event => {
        event.preventDefault();
        traitRows = traitRows.filter(item => item !== row);
        details.remove();
        syncLimits();
        syncUseOptions();
        (traitRows[0]?.details.querySelector("summary") || addTrait).focus();
      });
      body.append(levelRow, textField, row.hintEditor.box, row.grantEditor.box, row.spellEditor.box, row.resourceEditor.box, row.stateEditor.box, row.stateGrantEditor.box, row.actionsEditor.box);
      details.append(summary, body);
      traitList.appendChild(details);
      traitRows.push(row);
      row.resourceEditor.sync();
      syncLimits();
      if (open) name.focus();
      return row;
    }
    addTrait.addEventListener("click", () => addTraitRow(null, true));

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個種族");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmRaceDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);
    draft.traits.forEach(trait => addTraitRow(trait, false));
    if (!draft.traits.length) addTraitRow(null, false).details.open = true;
    syncUseOptions();

    const snapshot = () => JSON.stringify([traitRows.map(row => row.n),
      Array.from(content.querySelectorAll("input, select, textarea"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照自訂子職的編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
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
      content.querySelectorAll(".user-subclass-feature[data-invalid]").forEach(item => item.removeAttribute("data-invalid"));
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const details = input.closest(".user-subclass-feature");
        if (details) {
          details.open = true;
          details.dataset.invalid = "true";
        }
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const requireText = (input, value, blankMessage) => {
        if (value) return true;
        flag(blankMessage, input, !input.value.length);
        return false;
      };
      const name = stripControls(fields.name.value).trim();
      if (requireText(fields.name, name, "名稱不能只有空白。")) {
        if (!cleanRaceName(name)) flag(`名稱請填 1～${RACE_LIMITS.name} 字。`, fields.name);
        else if (builtinRaceNameList().includes(name)) flag("和內建種族同名，請換一個名稱。", fields.name);
        else if ((session.state.races || []).some(item => item.id !== existing?.id && item.name === name)) flag("資料庫裡已有同名的自創種族，請換一個名稱。", fields.name);
      }
      const creatureType = stripControls(fields.creatureType.value).trim();
      requireText(fields.creatureType, creatureType, "生物類型不能只有空白。");
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      if (intro.length > RACE_LIMITS.intro) flag(`介紹最多 ${RACE_LIMITS.intro} 字。`, fields.intro);
      const sizes = fields.sizes.filter(check => check.input.checked).map(check => check.input.value);
      if (!sizes.length) flag("請至少勾選一種體型。", fields.sizes[0].input);
      const used = textUsed();
      if (used > RACE_LIMITS.raceText && traitRows[0]) flag(`說明合計已達 ${RACE_LIMITS.raceText} 字（目前 ${used} 字），請縮短說明。`, traitRows[0].text);
      const traits = traitRows.map(row => {
        const traitName = stripControls(row.name.value).trim();
        requireText(row.name, traitName, "名稱不能只有空白。");
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        requireText(row.text, text, "說明不能只有空白。");
        const trait = { n: row.n, level: Number(row.level.value), name: traitName, text, ...row.extras, ...row.hintEditor.read(flag, stripControls) };
        const grants = row.grantEditor.read(flag, base?.traits.find(item => item.n === row.n)?.grants);
        if (Object.keys(grants).length) trait.grants = grants;
        const stateGrants = row.stateGrantEditor.read(flag);
        if (stateGrants.length) trait.stateGrants = stateGrants;
        if (!row.grantEditor.showGrantLine.checked) trait.hideGrantLine = true;
        Object.assign(trait, row.spellEditor.read(flag));
        const resource = row.resourceEditor.read(flag);
        if (resource) trait.resource = resource;
        const definition = row.stateEditor.read(flag);
        if (definition) trait.state = definition;
        const actions = row.actionsEditor.read(flag);
        if (actions.length) trait.actions = actions;
        if (row.actionsEditor.nextSeq() > 0) trait.actionSeq = row.actionsEditor.nextSeq();
        return trait;
      });
      if (errors.length) return showErrors(errors);
      const race = normalizeRace({ ...extrasOf(existing, RACE_KEYS), id: draftId, name, nameEn: fields.nameEn.value, creatureType, sizes: RACE_SIZES.filter(size => sizes.includes(size)),
        speed: Number(fields.speed.value), ...(Number(fields.darkvision.value) ? { darkvision: Number(fields.darkvision.value) } : {}),
        ...(fields.originFeatChoice.input.checked ? { originFeatChoice: true } : {}),
        ...(intro ? { intro } : {}), ...(traitSeq > 0 ? { traitSeq } : {}), traits });
      return race || fail("種族資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (races = session.state.races || []) => {
      if (!base) return null;
      const stored = races.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個種族剛在其他分頁刪除了" : "這個種族剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存種族」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個種族已在其他分頁刪除，要怎麼處理？" : "這個種族已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下這個種族。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創種族" : "新增自創種族",
        variant: "user-race-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存種族",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(raceWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const race = readDraft();
          if (!race) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.races);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshRaceSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitRace(race, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(raceWriteFailureMessage(written));
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時目前角色的種族改回「待選」、體型清掉（21.24）；特質選的值留在存檔裡（作品加回來就恢復）。
      const removed = await commitRace(existing, { remove: true });
      if (removed.ok) {
        const select = document.getElementById("race");
        if (select?.value === existing.id) {
          select.value = "";
          globalScope.setCharacterSize?.("");
          select.dispatchEvent(new Event("change", { bubbles: true }));
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創種族「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(raceWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  // ── 自訂背景（backgrounds，第 8 步、21.35）：掛成內建背景的形狀、背景頁、選單、編輯視窗 ──
  // getBackgroundRules／getBackgroundText／getBackgroundSource 不用改：屬性加值、專長列、技能自動勾選、工具列、魔法學徒的預設列表、
  // 購點、背景選擇記憶、技能提醒與 PDF 都照內建背景的路讀。背景頁的內建路是 innerHTML 拼字串，自創背景改走這裡的 DOM（renderBackgroundFeature）。
  let appliedBackgroundIds = [];
  // 本機搬家寫不進內容庫時（21.35 #25），這次開頁只掛在記憶體的舊自訂背景：不寫內容庫、不在總覽、不分享；index.html 同時暫停自動存檔。
  let transientBackgrounds = [];
  const backgroundById = id => (session.state.backgrounds || []).find(background => background.id === id)
    || transientBackgrounds.find(background => background.id === id) || null;
  const shownBackgrounds = () => [...(session.state.backgrounds || []), ...transientBackgrounds.filter(item => !(session.state.backgrounds || []).some(other => other.id === item.id))];
  const backgroundStores = () => ({ rules: typeof backgroundRules === "undefined" ? null : backgroundRules,
    text: typeof backgroundText === "undefined" ? null : backgroundText });
  const builtinBackgroundRules = () => {
    const { rules } = backgroundStores();
    return rules ? Object.entries(rules).filter(([, item]) => item.source !== "user") : [];
  };
  const builtinBackgroundNameList = () => builtinBackgroundRules().map(([, rules]) => rules.name);
  const MAGIC_INITIATE_ID = () => (typeof MAGIC_INITIATE_FEAT_NAME === "undefined" ? "魔法學徒" : MAGIC_INITIATE_FEAT_NAME);
  const escapeBackgroundHtml = text => String(text).replace(/[&<>"']/gu, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]);
  const toolGroupOf = id => (globalScope.ToolProficiencyCatalog?.groups || []).find(group => group.id === id) || null;

  // 起源專長的名稱（背景頁、總覽）：魔法學徒帶預設法術列表「魔法學徒（牧師）」（同內建侍僧）；找不到時照「找不到」寫。
  function backgroundFeatText(background) {
    const id = background.feat.id;
    if (!globalScope.getFeatRules?.(id)) return FEAT_ID_PATTERN.test(id) ? "找不到的自創專長" : `找不到的專長「${id}」`;
    const name = globalScope.getFeatName?.(id) || id;
    return background.feat.spellList ? `${name}（${BACKGROUND_SPELL_LISTS[background.feat.spellList]}）` : name;
  }
  // 工具：固定的寫名稱；從一類選一種寫「擇一賭具：骰子、龍棋…」（同內建士兵）。
  function backgroundToolText(background) {
    if (background.tool.fixed) return background.tool.fixed;
    const group = toolGroupOf(background.tool.chooseFrom);
    return group ? `擇一${group.label}：${group.options.join("、")}` : "";
  }

  function toBackgroundRules(background) {
    return {
      name: background.name, nameEn: background.nameEn, source: "user", abilities: [...background.abilities],
      feat: { id: background.feat.id, ...(background.feat.spellList ? { spellList: background.feat.spellList } : {}) },
      skills: [...background.skills], tool: background.tool.fixed ? { fixed: background.tool.fixed } : { chooseFrom: background.tool.chooseFrom },
      // 裝備 (A) 是自由文字（玩家自己加進物品欄），只有 (B) 能點；A 留空的形狀給起始裝備視窗讀。
      equipment: { A: { items: [], gold: 0 }, B: { gold: BACKGROUND_GOLD_B } }
    };
  }

  // backgroundText 的形狀（給讀取 API；背景頁不走這裡）：玩家的文字一律跳脫，接到 innerHTML 也不會變成標籤。
  function toBackgroundText(background) {
    const group = background.tool.chooseFrom ? toolGroupOf(background.tool.chooseFrom) : null;
    return {
      abilities: background.abilities.map(id => ABILITY_LABELS[id]).join("、"),
      feat: escapeBackgroundHtml(backgroundFeatText(background)),
      skills: background.skills.map(skill => `<span class="skill-tip" data-skill="${escapeBackgroundHtml(skill)}">${escapeBackgroundHtml(skill)}</span>`).join("、"),
      tool: escapeBackgroundHtml(backgroundToolText(background)),
      ...(group ? { toolGroup: group.label } : {}),
      equipmentAItems: [],
      equipmentA: escapeBackgroundHtml(background.equipmentA),
      equipmentB: `${BACKGROUND_GOLD_B} 金幣`,
      description: escapeBackgroundHtml(background.intro || "").replace(/\n/gu, "<br>")
    };
  }

  function detachBackgrounds() {
    const { rules, text } = backgroundStores();
    appliedBackgroundIds.forEach(id => {
      if (rules) delete rules[id];
      if (text) delete text[id];
    });
    appliedBackgroundIds = [];
  }

  // 接在內建背景之後；背景選單最後一組「自創背景」由 index.html 的 syncUserBackgroundOptions 依這裡重畫。
  function attachBackgrounds() {
    const { rules, text } = backgroundStores();
    if (!rules || !text) return;
    shownBackgrounds().forEach(background => {
      rules[background.id] = toBackgroundRules(background);
      text[background.id] = toBackgroundText(background);
      appliedBackgroundIds.push(background.id);
    });
  }

  /** 本機搬家寫不進內容庫時（index.html，21.35 #25）：這些舊自訂背景只掛在這一頁的記憶體。傳空陣列拿掉。 */
  function setTransientBackgrounds(list) {
    transientBackgrounds = (Array.isArray(list) ? list : []).map(item => normalizeBackground(item)).filter(Boolean);
    detachBackgrounds();
    attachBackgrounds();
    globalScope.syncUserBackgroundOptions?.();
  }

  /** 背景選單最後一組「自創背景」的選項（index.html 的 syncUserBackgroundOptions 讀）：[{ value, label, user: true }]；名稱在分享頁加「(自創)」。 */
  function getBackgroundSelectOptions() {
    return shownBackgrounds().map(background => ({ value: background.id, label: globalScope.formatUserContentName?.(background.name) || background.name, user: true }));
  }

  const MISSING_BACKGROUND_TEXT = "這台裝置的資料庫裡找不到這個角色選的自創背景。角色卡會保留這個選擇，但在找回之前不會生效（計算時當作沒有背景）。";
  const BACKGROUND_EDIT_HINT = "要修改這個背景：選單「角色資料」→「自創房規資料庫」。";
  const appendLines = (parent, text) => String(text).split("\n").forEach((line, index) => {
    if (index) parent.appendChild(document.createElement("br"));
    parent.appendChild(document.createTextNode(line));
  });
  const labeledRow = (label, ...nodes) => {
    const row = document.createElement("div");
    row.append(element("strong", "", `${label}：`), ...nodes);
    return row;
  };

  /**
   * 角色能力視窗的背景頁（index.html 的 updateBackgroundFeature 遇到 user-bg- 時呼叫）：照內建背景頁的排法，用 DOM 組；
   * (A) 不能點、(B) 可以點拿 50 金幣；介紹在最下面；一般頁面最後一行寫去哪裡改。找不到作品時寫說明與找回來的方法。
   */
  function renderBackgroundFeature(container, value) {
    if (!container || typeof document === "undefined") return;
    const background = backgroundById(value);
    if (!background) {
      container.replaceChildren(element("p", "user-subclass-missing user-background-missing", `${MISSING_BACKGROUND_TEXT}如需找回，請在「自創房規資料庫」用「從 JSON 檔加入」，加入當初匯出的備份檔。`));
      return;
    }
    const guide = element("div", "background-guide-block user-background-page");
    guide.id = "background-ability-guide-target";
    const nameRow = labeledRow("背景", document.createTextNode(globalScope.formatUserContentName?.(background.name) || background.name));
    nameRow.hidden = true;
    const skills = [];
    background.skills.forEach((skill, index) => {
      if (index) skills.push(document.createTextNode("、"));
      const tip = element("span", "skill-tip", skill);
      tip.dataset.skill = skill;
      skills.push(tip);
    });
    guide.append(nameRow, labeledRow("屬性", document.createTextNode(background.abilities.map(id => ABILITY_LABELS[id]).join("、"))),
      labeledRow("專長", document.createTextNode(backgroundFeatText(background))), labeledRow("技能熟練", ...skills),
      labeledRow("工具熟練", document.createTextNode(backgroundToolText(background))));
    const equipment = element("div", "background-guide-block background-guide-section user-background-page");
    const rowA = document.createElement("div");
    rowA.append(element("strong", "", "(A) "));
    appendLines(rowA, background.equipmentA || "尚未填寫");
    const rowB = document.createElement("div");
    const strongB = document.createElement("strong");
    const takeB = element("button", "starting-equipment-take", "(B)");
    takeB.type = "button";
    takeB.dataset.startingEquipment = "B";
    strongB.append(takeB, document.createTextNode(" "));
    rowB.append(strongB, document.createTextNode(`${BACKGROUND_GOLD_B} 金幣`));
    equipment.append(labeledRow("裝備", document.createTextNode("A、B 二擇一")), rowA, rowB,
      element("div", "starting-equipment-hint", "＊點按 (B) 取得 50 金幣；裝備 (A) 請自己加進物品欄"));
    const nodes = [guide, equipment];
    if (background.intro) {
      const description = element("div", "background-guide-description user-background-intro");
      appendLines(description, background.intro);
      nodes.push(description);
    }
    if (globalScope.SHARE_MODE !== true && (session.state.backgrounds || []).some(item => item.id === background.id)) {
      nodes.push(element("p", "user-content-note user-background-edit-hint", BACKGROUND_EDIT_HINT));
    }
    container.replaceChildren(...nodes);
  }

  /** 缺項提醒：角色選的自訂背景，起源專長找不到（背景專長先不給）。前往數值頁的背景選單。 */
  function getBackgroundIssues() {
    if (typeof document === "undefined") return [];
    const background = backgroundById(document.getElementById("background")?.value || "");
    if (!background || globalScope.getFeatRules?.(background.feat.id)) return [];
    return [{ message: `自創背景「${background.name}」的起源專長已不在資料庫，暫時不會給予專長。請到「自創房規資料庫」為這個背景改選起源專長。` }];
  }

  // 內容庫裡把這個專長當起源專長的自訂背景（刪除專長、改類別時擋下）。
  const backgroundsUsingFeat = featId => (session.state.backgrounds || []).filter(background => background.feat.id === featId);
  const backgroundInUse = backgroundId => typeof document !== "undefined" && document.getElementById("background")?.value === backgroundId;
  // 角色目前的背景（找得到的自訂背景）用這個專長當起源專長：總覽的「這個角色：使用中」。
  const featUsedBySelectedBackground = featId => {
    if (typeof document === "undefined") return false;
    const background = backgroundById(document.getElementById("background")?.value || "");
    return Boolean(background && background.feat.id === featId);
  };

  async function commitBackground(background, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.backgrounds.some(work => work.id === background.id
        && stableJson(work) !== stableJson(background))) return { fail: { reason: "stale" } };
      const list = current.backgrounds || [];
      const exists = list.some(item => item.id === background.id);
      const backgrounds = remove ? list.filter(item => item.id !== background.id) : exists ? list.map(item => item.id === background.id ? background : item) : [...list, background];
      if (!remove && !exists && backgrounds.length > ADD_LIMITS.backgrounds) {
        return { fail: { reason: "limit", kind: "backgrounds", limit: ADD_LIMITS.backgrounds, over: backgrounds.length - ADD_LIMITS.backgrounds } };
      }
      return { next: { ...current, backgrounds } };
    }, { expectedRevision });
    if (result.ok) {
      // 寫進內容庫之後，同 ID 的暫時背景（本機搬家沒寫進去的）就不需要了。
      if (transientBackgrounds.some(item => item.id === background.id)) setTransientBackgrounds(transientBackgrounds.filter(item => item.id !== background.id));
      refreshBackgroundSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 背景改了（新增、編輯、刪除、其他分頁）：背景選單、背景頁、專長列、工具列與提醒重算（index.html 的 applyUserBackgroundChange）。
  function refreshBackgroundSheet() {
    if (typeof document === "undefined") return;
    globalScope.applyUserBackgroundChange?.();
    refreshSheet();
  }

  async function confirmBackgroundDelete(background, trigger) {
    const restore = DELETE_RESTORE_TEXT;
    const message = backgroundInUse(background.id)
      ? `目前角色正在使用「${background.name}」。刪除後，角色的背景會改回「待選」，角色卡也無法再選用這個作品。${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創背景「${background.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function backgroundWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創背景已達上限（${ADD_LIMITS.backgrounds} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 起源專長的選項：內建在前，自創專長收進最後一組「自創專長」（選單文字照全站的專長標籤）。
  function originFeatOptions() {
    return Object.entries(globalScope.getAllFeatRules?.() || {}).filter(([, rules]) => rules.type === "origin")
      .map(([id, rules]) => ({ value: id, label: globalScope.getFeatText?.(id)?.label || id, user: rules.source === "user" }));
  }

  // 編輯（backgroundId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。入口只在「自創房規資料庫」總覽（21.6）。
  async function openBackgroundEditor(backgroundId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = backgroundId ? (session.state.backgrounds || []).find(background => background.id === backgroundId) || null : null;
    if (backgroundId && !existing) return false;
    if (!existing && (session.state.backgrounds || []).length >= ADD_LIMITS.backgrounds) return false;
    const draft = existing ? copyState(existing) : { name: "", abilities: [], feat: { id: "" }, skills: ["", ""], tool: { fixed: "" }, equipmentA: "" };
    const base = existing ? copyState(existing) : null;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};

    const content = element("div", "user-content-form user-subclass-form user-background-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.appendChild(notice);

    // 名稱、介紹：舊資料的介紹與裝備 (A) 可能超過現在的上限，輸入框放寬到原本的長度（儲存時才要改短）。
    const nameAllowance = Array.from(draft.name).length - Array.from(nameBase(draft.name)).length;
    fields.name = textInput("ub-name", draft.name, BACKGROUND_LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => BACKGROUND_LIMITS.name + nameAllowance);
    const nameRow = element("div", "user-content-name-row");
    nameRow.appendChild(labeled("背景名稱", fields.name, nameCounter.output));
    const introLimit = Math.max(BACKGROUND_LIMITS.intro, (draft.intro || "").length);
    fields.intro = textInput("ub-intro", draft.intro || "", introLimit, { multiline: true });
    const introCounter = counter(fields.intro, () => BACKGROUND_LIMITS.intro);
    const introField = labeled("背景介紹（選填）", fields.intro, introCounter.output);
    introField.appendChild(element("p", "user-content-note", "顯示在背景頁最下方，可以換行。"));
    content.append(nameRow, englishNameField(fields, draft), introField);

    // 屬性：勾 3 項。
    const abilityBox = element("fieldset", "user-content-box user-content-compact user-background-abilities");
    abilityBox.appendChild(element("legend", "", "屬性（選 3 項）"));
    fields.abilities = ABILITIES.map(([id, label]) => compactCheck(`ub-ability-${id}`, id, draft.abilities.includes(id), label));
    const abilityTicks = element("div", "user-content-ticks");
    abilityTicks.append(...fields.abilities.map(check => check.label));
    attachFieldMessage(fields.abilities[0].input);
    abilityBox.append(abilityTicks, fieldMessages.get(fields.abilities[0].input), element("p", "user-content-note", "角色可以把 +2／+1 或 +1／+1／+1 分配在這三項。"));
    content.appendChild(abilityBox);

    // 熟練：技能兩格；工具一個下拉（最上面「讓玩家選一種」，下面照工具分類列出各種工具）。
    const proficiencyBox = element("fieldset", "user-content-box user-content-compact user-background-proficiencies");
    proficiencyBox.appendChild(element("legend", "", "熟練"));
    const skillOptions = [["", "請選擇"], ...Object.keys(globalScope.CharacterSkillAbilities || {}).map(skill => [skill, skill])];
    fields.skills = [0, 1].map(index => {
      const select = selectInput(`ub-skill-${index + 1}`, skillOptions, draft.skills[index] || "");
      select.setAttribute("aria-label", `技能熟練 ${index + 1}`);
      attachFieldMessage(select);
      return select;
    });
    const skillLine = compactLine("技能", ...fields.skills);
    fields.skills.forEach(select => skillLine.line.appendChild(fieldMessages.get(select)));
    fields.tool = selectInput("ub-tool", [["", "請選擇"]], "");
    fields.tool.setAttribute("aria-label", "工具熟練");
    const chooseGroup = document.createElement("optgroup");
    chooseGroup.label = "讓玩家選一種";
    BACKGROUND_TOOL_GROUPS.forEach(id => {
      const group = toolGroupOf(id);
      if (group) chooseGroup.appendChild(new Option(`任選一種${group.label}`, `choose:${id}`));
    });
    fields.tool.appendChild(chooseGroup);
    (globalScope.ToolProficiencyCatalog?.groups || []).forEach(group => {
      const optgroup = document.createElement("optgroup");
      optgroup.label = group.label;
      group.options.forEach(tool => optgroup.appendChild(new Option(tool, tool)));
      fields.tool.appendChild(optgroup);
    });
    fields.tool.value = draft.tool.chooseFrom ? `choose:${draft.tool.chooseFrom}` : draft.tool.fixed || "";
    attachFieldMessage(fields.tool);
    const toolLine = compactLine("工具", fields.tool);
    toolLine.line.appendChild(fieldMessages.get(fields.tool));
    const toolNote = element("p", "user-content-note", "玩家在技能頁的工具列自行選擇。");
    const syncToolNote = () => { toolNote.hidden = !fields.tool.value.startsWith("choose:"); };
    fields.tool.addEventListener("change", syncToolNote);
    syncToolNote();
    proficiencyBox.append(skillLine.line, toolLine.line, toolNote);
    content.appendChild(proficiencyBox);

    // 起源專長：只列起源專長；魔法學徒多一行預設法術列表。原本的專長找不到時列一個停用的「找不到」並選著（儲存時要改選）。
    const featBox = element("fieldset", "user-content-box user-content-compact user-background-feat");
    featBox.appendChild(element("legend", "", "起源專長"));
    fields.feat = selectInput("ub-feat", [["", "請選擇"]], "");
    fields.feat.setAttribute("aria-label", "起源專長");
    globalScope.appendUserGroupedOptions?.(fields.feat, originFeatOptions(), "feat");
    if (draft.feat.id && !Array.from(fields.feat.options).some(option => option.value === draft.feat.id)) {
      const missing = new Option(FEAT_ID_PATTERN.test(draft.feat.id) ? "找不到的自創專長" : `找不到的專長「${draft.feat.id}」`, draft.feat.id);
      missing.disabled = true;
      fields.feat.appendChild(missing);
    }
    fields.feat.value = draft.feat.id || "";
    attachFieldMessage(fields.feat);
    const featLine = compactLine("專長", fields.feat);
    featLine.line.appendChild(fieldMessages.get(fields.feat));
    fields.spellList = selectInput("ub-spell-list", [["", "不指定（玩家選）"], ...Object.entries(BACKGROUND_SPELL_LISTS)], draft.feat.spellList || "");
    fields.spellList.setAttribute("aria-label", "預設法術列表");
    const spellLine = compactLine("預設法術列表", fields.spellList);
    spellLine.line.classList.add("user-content-line--inline");
    const spellNote = element("p", "user-content-note", "玩家可以在專長列改選，戲法與法術也在那裡選。");
    const featNote = element("p", "user-content-note", "專長裡要玩家選的項目（法術、技能…），角色在數值頁的專長列選。");
    const syncFeatLines = () => {
      const magic = fields.feat.value === MAGIC_INITIATE_ID();
      spellLine.line.hidden = !magic;
      spellNote.hidden = !magic;
      featNote.hidden = magic;
    };
    fields.feat.addEventListener("change", syncFeatLines);
    syncFeatLines();
    featBox.append(featLine.line, spellLine.line, spellNote, featNote);
    content.appendChild(featBox);

    // 起始裝備：(A) 文字；(B) 固定 50 金幣（和 (A) 同樣排法）。
    const equipmentBox = element("fieldset", "user-content-box user-background-equipment");
    equipmentBox.appendChild(element("legend", "", "起始裝備（A、B 二擇一）"));
    const equipmentLimit = Math.max(BACKGROUND_LIMITS.equipmentA, draft.equipmentA.length);
    fields.equipmentA = textInput("ub-equipment-a", draft.equipmentA, equipmentLimit, { multiline: true });
    const equipmentCounter = counter(fields.equipmentA, () => BACKGROUND_LIMITS.equipmentA);
    const goldField = element("div", "user-content-field user-background-gold");
    const goldHead = element("div", "user-content-field__head");
    goldHead.appendChild(element("span", "", `(B) ${BACKGROUND_GOLD_B} 金幣`));
    goldField.appendChild(goldHead);
    equipmentBox.append(labeled("(A) 裝備與金幣", fields.equipmentA, equipmentCounter.output), goldField,
      element("p", "user-content-note", "(A) 的物品總價不超過 50 金幣，剩下的寫成金幣；不能有軍用武器和護甲。"),
      element("p", "user-content-note", "角色選 (A) 時，物品要自己加進物品欄。"));
    content.appendChild(equipmentBox);

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個背景");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmBackgroundDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify(Array.from(content.querySelectorAll("input, select, textarea"),
      control => [control.id, control.type === "checkbox" ? control.checked : control.value]));
    const initialSnapshot = snapshot();

    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
    }
    function clearErrors() {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      if (target?.closest?.(".user-background-abilities")) clearFieldError(fields.abilities[0].input);
    }));
    function showErrors(errors) {
      clearErrors();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input }) => {
        input.setAttribute("aria-invalid", "true");
        setFieldMessage(input, message, "error");
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("請填背景名稱。", fields.name);
      else if (!cleanBackgroundName(name)) flag(`名稱請填 1～${BACKGROUND_LIMITS.name} 字。`, fields.name);
      else if (builtinBackgroundNameList().includes(name)) flag("和內建背景同名，請換一個名稱。", fields.name);
      else if ((session.state.backgrounds || []).some(item => item.id !== existing?.id && item.name === name)) flag("資料庫裡已有同名的自創背景，請換一個名稱。", fields.name);
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      if (intro.length > BACKGROUND_LIMITS.intro) flag(`介紹最多 ${BACKGROUND_LIMITS.intro} 字。`, fields.intro);
      const abilities = fields.abilities.filter(check => check.input.checked).map(check => check.input.value);
      if (abilities.length !== 3) flag(`請剛好勾選 3 項屬性（目前勾選了 ${abilities.length} 項）。`, fields.abilities[0].input);
      const skills = fields.skills.map(select => select.value);
      fields.skills.forEach((select, index) => {
        if (!select.value) flag("請選擇技能。", select);
        else if (index === 1 && skills[0] === skills[1]) flag("兩項技能不能相同。", select);
      });
      const toolValue = fields.tool.value;
      if (!toolValue) flag("請選擇工具。", fields.tool);
      const featId = fields.feat.value;
      if (!featId) flag("請選擇起源專長。", fields.feat);
      else if (globalScope.getFeatRules?.(featId)?.type !== "origin") flag("原本的起源專長找不到了，請改選一個。", fields.feat);
      const equipmentA = stripControls(fields.equipmentA.value.replace(/\r\n?/gu, "\n")).trim();
      if (!equipmentA) flag("請填裝備 (A) 的內容。", fields.equipmentA);
      else if (equipmentA.length > BACKGROUND_LIMITS.equipmentA) flag(`裝備 (A) 最多 ${BACKGROUND_LIMITS.equipmentA} 字。`, fields.equipmentA);
      if (errors.length) return showErrors(errors);
      const spellList = featId === MAGIC_INITIATE_ID() ? fields.spellList.value : "";
      const feat = { ...extrasOf(existing?.feat, ["id", "spellList"]), id: featId, ...(spellList ? { spellList } : {}) };
      const tool = toolValue.startsWith("choose:") ? { chooseFrom: toolValue.slice("choose:".length) } : { fixed: toolValue };
      const background = normalizeBackground({ ...extrasOf(existing, BACKGROUND_KEYS), id: existing?.id || createBackgroundId(), name, nameEn: fields.nameEn.value, ...(intro ? { intro } : {}),
        abilities: ABILITIES.map(([id]) => id).filter(id => abilities.includes(id)), feat, skills, tool, equipmentA });
      return background || fail("背景資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (backgrounds = session.state.backgrounds || []) => {
      if (!base) return null;
      const stored = backgrounds.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個背景剛在其他分頁刪除了" : "這個背景剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存背景」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個背景已在其他分頁刪除，要怎麼處理？" : "這個背景已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下這個背景。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let saved = null;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創背景" : "新增自創背景",
        variant: "user-background-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
          syncNotice();
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存背景",
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(backgroundWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const background = readDraft();
          if (!background) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.backgrounds);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshBackgroundSheet();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitBackground(background, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(backgroundWriteFailureMessage(written));
          saved = background;
          return true;
        }
      });
    } finally {
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true) {
      result = "saved";
      // 目前角色用的背景原地改了：比照玩家重選一次（技能自動勾選照新的技能換，背景選擇記憶不動）。
      const select = typeof document === "undefined" ? null : document.getElementById("background");
      if (saved && select?.value === saved.id) {
        const change = new Event("change", { bubbles: true });
        change.dndCharacterSelectionCommitted = true;
        select.dispatchEvent(change);
      }
    } else if (outcome === "delete" && existing) {
      // 刪除時目前角色的背景改回「待選」（21.35 #17）；背景帶來的專長列跟著拿掉。
      const removed = await commitBackground(existing, { remove: true });
      if (removed.ok) {
        const select = document.getElementById("background");
        if (select?.value === existing.id) {
          select.value = "";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創背景「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(backgroundWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }
  // ── 自訂職業選項（classOptions，規劃第 19 節 4d、21.20）：魔能祈喚、超魔法，掛在內建清單最後 ──
  // 角色勾的存在 __userClassOptions（classOptionPicks）：{ invocations: [作品 ID…], metamagic: [作品 ID…] }（照勾選先後）；
  // 職業頁的勾選框只是鏡像（data-state-transient）。和內建一起算數量上限：內建排在前面，超過時先標示的是自訂的（保留值、不生效）。
  // 作品找不到時照 15.5：值保留，清單最後列「找不到的自訂…（已刪除）」，不生效、不算數量；作品回來就恢復。
  const classOptionById = id => (session.state.classOptions || []).find(option => option.id === id) || null;
  const classOptionsOfKind = kind => (session.state.classOptions || []).filter(option => option.kind === kind);

  // 內建的名稱（職業內容檔附錄 kind: invocations／metamagic 的小節名稱，讀 classRules，不讀畫面）。
  function builtinClassOptionParts(kind) {
    const definition = CLASS_OPTION_KINDS[kind];
    if (!definition) return [];
    const appendix = (globalScope.getClassRules?.(definition.classId)?.appendix || []).find(item => item.kind === definition.list);
    return appendix?.parts || [];
  }
  function builtinClassOptionNames(kind) {
    return builtinClassOptionParts(kind).map(part => part.name);
  }
  // 先決條件存的是內建祈喚的名稱（內容庫格式）；判斷時換成小節 ID。找不到時空字串。
  function builtinInvocationIdByName(name) {
    return builtinClassOptionParts("invocation").find(part => part.name === name)?.id || "";
  }

  /** 存檔用（autosave、JSON、分享）：只寫有勾的清單；都沒有時空物件（index.html 就不寫這個欄位）。 */
  function getClassOptionPicksState() {
    const result = copyState(Object.fromEntries(Object.keys(CLASS_OPTION_LISTS).filter(key => classOptionPicks[key]?.length).map(key => [key, classOptionPicks[key]])));
    // 選項庫的勾選（21.37）：{ 庫 ID: [選取 ID…] }，沒有時不寫。
    const libraries = getLibraryPicksState();
    if (Object.keys(libraries).length) result.libraries = libraries;
    return result;
  }

  /** 套用角色資料（applyStateObject）：沒有這個欄位時清空。格式已由 isValidPickState 檢查過。 */
  function setClassOptionPicksState(value) {
    classOptionPicks = { invocations: [], metamagic: [] };
    if (isPlainObject(value)) Object.keys(CLASS_OPTION_LISTS).forEach(key => {
      if (Array.isArray(value[key])) classOptionPicks[key] = value[key].filter(isUserClassOptionId);
    });
    setLibraryPicksState(isPlainObject(value) ? value.libraries : null);
    classOptionCache = null;
  }

  /** 匯入檢查：__userClassOptions 的形狀（清單名、作品 ID、不重複、數量）；不合格整份拒絕。 */
  function isValidClassOptionPicks(value) {
    if (value === undefined) return true;
    if (!isPlainObject(value)) return false;
    return Object.entries(value).every(([key, list]) => key === "libraries" ? isValidLibraryPicks(list) : Object.hasOwn(CLASS_OPTION_LISTS, key) && Array.isArray(list)
      && list.length <= CLASS_OPTION_LIMITS.options && list.every(isUserClassOptionId) && new Set(list).size === list.length);
  }

  // 內建勾了幾格（魔能祈喚含可重複的每一格；只算可以用的）：讀職業頁的內建勾選框（存檔契約，canonical）。
  function builtinClassOptionCount(listKey) {
    if (typeof document === "undefined") return 0;
    // 內建祈喚只算生效的（先決條件不符的保留、不算數量；class-features-ui.js）。
    if (listKey === "invocations" && typeof globalScope.getEffectiveWarlockInvocationInputs === "function") return globalScope.getEffectiveWarlockInvocationInputs().length;
    const selector = listKey === "invocations" ? "#eldritch-invocations-output input[data-invocation-name]:checked:not(:disabled)"
      : "#metamagicOptions input[data-metamagic-name]:checked:not(:disabled)";
    return document.querySelectorAll(selector).length;
  }
  // 這個職業等級的數量上限（character-rules.js 的內建算法）。
  function classOptionLimit(listKey, level) {
    if (!level) return 0;
    if (listKey === "invocations") return globalScope.calculateWarlockInvocationSelectionLimit?.("warlock", String(level)) || 0;
    return level >= CLASS_OPTION_KINDS.metamagic.minLevel ? globalScope.getMetamagicSelectionLimit?.(level) || 0 : 0;
  }

  // 先決條件的等級：不夠時不能勾（需要的祈喚沒勾可以先勾，勾了不生效；2026-11-28 修訂）。
  function classOptionLevelMet(option, level) {
    return !option.prereq?.level || (level || 0) >= option.prereq.level;
  }
  // 先決條件：契術師等級、需要另一個祈喚（內建看職業頁的勾選；自訂看是否勾著而且它自己的條件也成立，最多往下看 4 層）。
  function classOptionPrereqMet(option, level, picked, depth = 0) {
    const prereq = option.prereq;
    if (!prereq) return true;
    if (!classOptionLevelMet(option, level)) return false;
    if (!prereq.invocation) return true;
    if (isUserClassOptionId(prereq.invocation)) {
      const other = classOptionById(prereq.invocation);
      return Boolean(other) && other.kind === "invocation" && depth < 4 && picked.has(other.id)
        && classOptionPrereqMet(other, level, picked, depth + 1);
    }
    const builtinId = builtinInvocationIdByName(prereq.invocation);
    return Boolean(builtinId) && globalScope.hasWarlockInvocation?.(builtinId) === true;
  }
  // 先決條件的文字：「5 級以上契術師、「刃之魔契」祈喚」；沒有時空字串。
  function classOptionPrereqText(option) {
    const parts = [];
    if (option.prereq?.level) parts.push(`${option.prereq.level} 級以上契術師`);
    const reference = option.prereq?.invocation;
    if (reference) {
      const name = isUserClassOptionId(reference) ? classOptionById(reference)?.name || "找不到的自創魔能祈喚" : reference;
      parts.push(`「${name}」祈喚`);
    }
    return parts.join("、");
  }

  /**
   * 一份清單的狀態（兼職預備：職業等級經 getCharacterClassEntries）：
   * { listKey, kind, level, limit, builtin, entries: [{ id, option, status }], effective: [option…], counted }；
   * status：ok 生效、over 超過數量、prereq 先決條件不符、level 職業或等級不到（術士 2 級前、不是那個職業）、missing 找不到。
   */
  function classOptionListState(listKey, picks = classOptionPicks[listKey] || []) {
    const kind = CLASS_OPTION_LISTS[listKey];
    const definition = CLASS_OPTION_KINDS[kind];
    const level = characterClassLevel(definition.classId) || 0;
    const limit = classOptionLimit(listKey, level);
    const builtin = builtinClassOptionCount(listKey);
    const room = Math.max(0, limit - builtin);
    const picked = new Set(picks);
    const entries = picks.map(id => {
      const option = classOptionById(id);
      if (!option || option.kind !== kind) return { id, option: null, status: "missing" };
      if (level < definition.minLevel) return { id, option, status: "level" };
      if (!classOptionPrereqMet(option, level, picked)) return { id, option, status: "prereq" };
      return { id, option, status: "" };
    });
    const active = new Set();
    const isReady = ({ option }) => {
      const prerequisite = option.prereq?.invocation;
      return !isUserClassOptionId(prerequisite) || active.has(prerequisite);
    };
    // 一次取勾選順序中最早且前置已生效的祈喚。超額的前置不會讓後置生效。
    while (active.size < room) {
      const next = entries.find(entry => !entry.status && isReady(entry));
      if (!next) break;
      next.status = "ok";
      active.add(next.id);
    }
    for (const entry of entries) {
      if (!entry.status) entry.status = isReady(entry) ? "over" : "prereq";
    }
    const effective = entries.filter(entry => entry.status === "ok").map(entry => entry.option);
    const counted = entries.filter(entry => entry.status === "ok" || entry.status === "over").length;
    return { listKey, kind, level, limit, builtin, entries, effective, counted };
  }
  // 生效的作品（快取到這一輪事件結束；內建的勾選改了也會在下一輪重算）。
  function activeClassOptions(listKey) {
    if (!classOptionCache) {
      classOptionCache = Object.fromEntries(Object.keys(CLASS_OPTION_LISTS).map(key => [key, classOptionListState(key).effective]));
      Promise.resolve().then(() => { classOptionCache = null; });
    }
    return classOptionCache[listKey] || [];
  }

  /** 職業頁的計數「已選 N／M」：N 是內建＋自訂（生效與超過數量的），M 是上限。 */
  function getClassOptionCount(listKey) {
    const listState = classOptionListState(listKey);
    return { selected: listState.builtin + listState.counted, limit: listState.limit, user: listState.counted, effective: listState.effective.length };
  }

  // 勾選或取消一個自訂選項（職業頁的勾選框）；勾的時候檢查職業等級、先決條件的等級與數量（內建＋自訂）。
  // 需要的祈喚沒勾時可以勾（不生效、不算數量，所以不檢查上限）。回傳是否接受。
  function setClassOptionChecked(listKey, id, checked, { notify = true } = {}) {
    const list = classOptionPicks[listKey] || [];
    if (!checked) {
      classOptionPicks[listKey] = list.filter(item => item !== id);
      afterClassOptionChange();
      return true;
    }
    if (list.includes(id)) return true;
    const option = classOptionById(id);
    const kind = CLASS_OPTION_LISTS[listKey];
    const next = [...list, id];
    const listState = classOptionListState(listKey, next);
    if (!option || option.kind !== kind || listState.level < CLASS_OPTION_KINDS[kind].minLevel || !classOptionLevelMet(option, listState.level)) return false;
    if (listState.entries[list.length].status === "over") {
      if (notify) globalScope.AppDialog?.notify(`目前等級的${listKey === "invocations" ? "魔能祈喚" : "超魔法"}已達可選數量（${listState.limit} 個）。如需更換，請先取消一個。`, { tone: "info" });
      return false;
    }
    classOptionPicks[listKey] = next;
    afterClassOptionChange();
    return true;
  }

  // 勾選改了：給予、法術、職業頁的卡片與計數、提醒、存檔、跑團。
  function afterClassOptionChange() {
    classOptionCache = null;
    invalidateGrants();
    globalScope.renderUserClassOptionViews?.();
    globalScope.refreshFeatDerivedEffects?.();
    globalScope.syncOriginAndSubclassDerivedSpellRows?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.scheduleSaveAllFields?.();
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
  }

  // 卡片的說明（名稱換成文字）、先決條件或消耗、給予與給予法術的一行。
  function appendClassOptionBody(body, option, { summary = false } = {}) {
    const meta = option.kind === "invocation" ? classOptionPrereqText(option) : "";
    if (meta) {
      const line = element("div", "feature-choice-card__meta");
      line.appendChild(element("span", "invocation-prereq", `先決條件：${meta}`));
      body.appendChild(line);
    } else if (summary && option.kind === "metamagic") {
      body.appendChild(element("div", "feature-choice-card__meta", `－消耗：${option.cost} 術法點`));
    }
    appendClassText(body, describeUserText(option.text, classOptionNameContext(option.kind)));
    const extra = [];
    const grantLine = option.grants && !option.hideGrantLine ? grantsText(option.grants, [], { compact: true }) : "";
    if (grantLine) extra.push(`給予：${grantLine}`);
    if (option.spell && !option.hideSpellLine) {
      const spellName = globalScope.SpellCatalog?.getSpell?.(option.spell.id)?.nameZh || (isUserSpellId(option.spell.id) ? "找不到的自創法術" : option.spell.id);
      const usage = option.spell.use === "resource" ? spellPaymentText(option.spell) : CLASS_OPTION_SPELL_USES[option.spell.use];
      extra.push(`法術：${spellName}（${usage}${option.spell.allowSlots ? "，或改用法術位" : ""}）`);
    }
    if (extra.length) body.appendChild(element("p", "user-grant-line user-class-option__grants", extra.join("。")));
  }

  const CLASS_OPTION_STATUS_TAGS = Object.freeze({ over: "超過數量・不生效", prereq: "先決條件不符・不生效" });

  /**
   * 職業頁「魔能祈喚選項」「超魔法選項」清單最後的自訂卡片（class-features-ui.js 重畫內建清單後呼叫）：先拿掉上一次畫的，
   * 再畫勾著的（含找不到的）與其他可以勾的作品；使用者文字一律用文字節點。回傳這份清單的狀態。
   */
  function renderClassOptionCards(listKey, output) {
    if (!output || typeof document === "undefined") return null;
    const focusedId = document.activeElement?.dataset?.userClassOption || "";
    output.querySelectorAll("[data-user-class-option-card]").forEach(item => item.remove());
    if (output.textContent.trim() === "無資料" && !output.querySelector("article")) output.textContent = "";
    const listState = classOptionListState(listKey);
    const kind = listState.kind;
    const label = CLASS_OPTION_KINDS[kind].label;
    const stored = new Map(listState.entries.map(entry => [entry.id, entry]));
    const checkbox = (id, checked, text) => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = checked;
      input.dataset.stateTransient = "true";
      input.dataset.userClassOption = id;
      input.dataset.userClassOptionList = listKey;
      input.setAttribute("aria-label", text);
      input.addEventListener("change", () => {
        if (!setClassOptionChecked(listKey, id, input.checked)) input.checked = !input.checked;
      });
      return input;
    };
    const card = (entry, option) => {
      const article = element("article", `feature-choice-card feature-choice-card--${kind === "invocation" ? "invocation" : "metamagic"} user-class-option-card`);
      article.dataset.userClassOptionCard = entry?.id || option.id;
      const checked = Boolean(entry);
      const available = option ? listState.level >= CLASS_OPTION_KINDS[kind].minLevel && classOptionLevelMet(option, listState.level) : true;
      const input = checkbox(entry?.id || option.id, checked, option ? `選擇 ${option.name}` : `找不到的自創${label}`);
      // 勾著的不停用（可以取消）；沒勾的在職業等級或先決條件的等級不夠時停用（需要的祈喚沒勾可以先勾；數量滿了照內建：勾的時候擋）。
      input.disabled = !checked && !available;
      if (!checked && !available) {
        article.classList.add("is-unavailable");
        article.setAttribute("aria-disabled", "true");
      }
      const heading = element(kind === "invocation" ? "div" : "label", "feature-choice-card__heading");
      const name = element("strong", "", option ? option.name : `找不到的自創${label}`);
      if (kind === "invocation") {
        const checks = element("span", "feature-choice-card__checks");
        const pick = element("span", "feature-choice-card__invocation-pick");
        const holder = element("label", "inline-check-label");
        holder.appendChild(input);
        pick.appendChild(holder);
        checks.appendChild(pick);
        heading.append(checks, name);
      } else {
        heading.append(input, name);
      }
      appendEnglishName(name, option?.nameEn);
      if (option) heading.appendChild(element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
      if (entry && CLASS_OPTION_STATUS_TAGS[entry.status]) heading.appendChild(element("span", "user-subclass-option__tag", CLASS_OPTION_STATUS_TAGS[entry.status]));
      if (option && kind === "metamagic") heading.appendChild(element("span", "feature-choice-card__meta", `－消耗：${option.cost} 術法點`));
      const body = element("div", "feature-choice-card__body");
      if (option) appendClassOptionBody(body, option);
      else body.appendChild(element("p", "", `這個${label}已從資料庫刪除，不會生效，也不計入數量。取消勾選即可移除；之後用「從 JSON 檔加入」加回來，就會自動恢復。`));
      article.append(heading, body);
      return article;
    };
    const fragment = document.createDocumentFragment();
    classOptionsOfKind(kind).forEach(option => fragment.appendChild(card(stored.get(option.id) || null, option)));
    listState.entries.filter(entry => entry.status === "missing").forEach(entry => fragment.appendChild(card(entry, null)));
    const over = listState.entries.filter(entry => entry.status === "over");
    if (over.length) {
      const warning = element("p", "user-subclass-options__warning user-class-option__warning",
        `⚠ 目前可選 ${listState.limit} 項，但已勾選 ${listState.builtin + listState.counted} 項。最後勾選的${over.map(entry => `「${entry.option.name}」`).join("")}不會生效，請取消其中 ${over.length} 項。`);
      warning.dataset.userClassOptionCard = "warning";
      fragment.appendChild(warning);
    }
    output.appendChild(fragment);
    output.querySelectorAll("[data-user-class-option-card]").forEach(item => globalScope.BestiaryViewer?.linkCreatureNames?.(item));
    if (focusedId) output.querySelector(`input[data-user-class-option="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
    return listState;
  }

  /** 角色能力視窗上方「已選」摘要：接在內建的後面（標「自訂」，下面一行灰字列給予與法術）。只列生效的。 */
  function appendClassOptionSummary(listKey, summaryEl) {
    if (!summaryEl || typeof document === "undefined") return;
    const options = classOptionListState(listKey).effective;
    if (!options.length) return;
    let list = summaryEl.querySelector(".selection-summary-list");
    if (!list) {
      summaryEl.replaceChildren();
      list = element("div", "selection-summary-list");
      summaryEl.appendChild(list);
    }
    options.forEach(option => {
      const article = element("article", "selection-summary-card user-class-option-summary");
      const head = element("div", "selection-summary-head");
      head.append(element("strong", "selection-summary-title", option.name), element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
      appendEnglishName(head.firstChild, option.nameEn);
      const body = element("div", "selection-summary-body");
      appendClassOptionBody(body, option, { summary: true });
      article.append(head, body);
      list.appendChild(article);
    });
  }

  /** 缺項與多勾的提醒（class-features-ui.js 的 updateClassFeatureChoiceReminder 讀）：找不到的作品、超過數量。 */
  function getClassOptionIssues() {
    // 角色有這個職業才提醒（兼職預備：經 character-rules.js 的 hasCharacterClass）。
    const hasClass = classId => typeof document !== "undefined" && Boolean(globalScope.hasCharacterClass?.(classId));
    return Object.keys(CLASS_OPTION_LISTS).flatMap(listKey => {
      const kind = CLASS_OPTION_LISTS[listKey];
      if (!hasClass(CLASS_OPTION_KINDS[kind].classId)) return [];
      const listState = classOptionListState(listKey);
      const label = CLASS_OPTION_KINDS[kind].label;
      const issues = [];
      const missing = listState.entries.filter(entry => entry.status === "missing").length;
      if (missing) issues.push({ listKey, message: `有 ${missing} 個已勾選的自創${label}已從資料庫刪除，請取消勾選。` });
      const over = listState.entries.filter(entry => entry.status === "over").length;
      if (over) issues.push({ listKey, message: `${label}：已勾選 ${listState.builtin + listState.counted} 項，超過目前可選的 ${listState.limit} 項，請取消 ${over} 項。` });
      return issues;
    });
  }

  /** 效果來源（character-rules.js 的 getActiveEffectSources() 讀）：生效的自訂魔能祈喚的給予，kind: invocation。 */
  function getActiveClassOptionEffectSources({ includeStates = false } = {}) {
    return activeClassOptions("invocations").flatMap(option => {
      const source = { kind: "invocation", id: option.id, label: option.name };
      const sources = includeStates ? stateEffectSources(option, source) : [];
      if (option.grants) sources.push({ source, effects: resolveGrants(option.grants, {}), picks: {}, masteries: [] });
      return sources;
    });
  }

  /** 給予法術（spell-sources.js 讀）：[{ id, name, spellId, use }]，只有生效的。 */
  function getActiveClassOptionSpells() {
    return activeClassOptions("invocations").filter(option => option.spell)
      .map(({ id, name, spell }) => ({ id, name, key: `invocation-${id}-${spell.id}`, spellId: spell.id, use: spell.use,
        ...(spell.resourceKey ? { resourceKey: spell.resourceKey, resourceCost: spell.resourceCost } : {}),
        ...(spell.allowSlots !== undefined ? { allowSlots: spell.allowSlots } : {}) }));
  }

  /** PDF 與其他顯示：生效的作品名稱（照勾選先後）。 */
  function getActiveClassOptionNames(listKey) {
    return activeClassOptions(listKey).map(option => option.name);
  }

  /** 跑團「超魔法」區（tabletop-actions.js）：生效的自訂超魔法 { id, name, cost, dice, text }。 */
  function getActiveMetamagicOptions() {
    return activeClassOptions("metamagic").map(option => ({ id: option.id, name: option.name, cost: option.cost, dice: option.dice || "", text: option.text,
      ...(option.resolution ? { resolution: copyState(option.resolution) } : {}) }));
  }

  /** 自訂超魔法的說明（跑團）：數值填空成目前的數字、骰式可點。 */
  function renderClassOptionTabletopText(target, optionId) {
    const option = classOptionById(optionId);
    if (!option || !target) return;
    const context = classOptionNameContext(option.kind);
    const text = substituteUserText(option.text, getUserTextValues(context), context);
    if (globalScope.TabletopMode?.appendCustomDiceText) globalScope.TabletopMode.appendCustomDiceText(target, text, option.name);
    else target.textContent = text;
  }

  /**
   * 跑團按鈕（action-panel.js 的 getSelectedInvocationEntries 接在內建祈喚後面）：生效的自訂魔能祈喚的 actions，key 是 <作品 ID>-a<n>。
   * 說明是祈喚說明（跑團顯示時數值填空），有骰式時說明區多一個擲骰按鈕；不扣資源（同內建祈喚）。
   */
  function getClassOptionActionEntries(mode, sourceLabel = "魔能祈喚") {
    return activeClassOptions("invocations").flatMap(option => (option.actions || []).filter(action => action.mode === mode).map(action => ({
      key: `${option.id}-a${action.n}`, label: action.label, source: sourceLabel,
      description: effectPlain(option, { describe: true }), userContent: true, userText: option.text, dice: action.dice || "",
      ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
      userClassOption: option.id, dynamic: true
    })));
  }

  /** 跑團提示（自訂魔能祈喚的 hint，接在自訂專長後面）：{ label, detail, group? }。 */
  function getClassOptionHintEntries(panel) {
    return activeClassOptions("invocations").filter(option => matchingStateHint(option.hint, panel)).map(option => {
      const context = classOptionNameContext(option.kind);
      const text = substituteUserText(option.summary || option.text, getUserTextValues(context), context);
      const detail = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");
      return { label: option.name, detail, ...(option.hint.group ? { group: option.hint.group } : {}) };
    });
  }

  // 換職業時的記憶（class-features-ui.js 的職業選項記憶）：這個職業的清單；還原時只收作品 ID。
  function getClassOptionPicksFor(classId) {
    const listKey = Object.keys(CLASS_OPTION_LISTS).find(key => CLASS_OPTION_KINDS[CLASS_OPTION_LISTS[key]].classId === classId);
    return listKey ? [...(classOptionPicks[listKey] || [])] : [];
  }
  function setClassOptionPicksFor(classId, ids) {
    const listKey = Object.keys(CLASS_OPTION_LISTS).find(key => CLASS_OPTION_KINDS[CLASS_OPTION_LISTS[key]].classId === classId);
    if (!listKey) return;
    classOptionPicks[listKey] = [...new Set((Array.isArray(ids) ? ids : []).filter(isUserClassOptionId))];
    classOptionCache = null;
    invalidateGrants();
  }

  // 骰式欄位下方的預覽（自訂職業選項；照自訂子職按鈕的寫法）。
  function dicePreviewText(template, context) {
    if (!template) return "不擲骰。";
    const parsed = parseDiceTemplate(template, context);
    if (!parsed.ok) return parsed.error;
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(context));
    const skipped = describeSkippedDice(resolved.skipped);
    return resolved.ok ? `目前會擲：${resolved.expression}${resolved.note ? `（${resolved.note}）` : ""}${skipped ? `；${skipped}` : ""}`
      : resolved.reason === "missing" ? `目前會擲：角色卡沒有${nameWord(resolved.name, context)}，按下時不擲骰。`
        : resolved.reason === "noDice" ? `目前會擲：沒有骰子（${skipped}）。` : DICE_MESSAGES.tooMany;
  }

  // ── 自訂職業選項的編輯視窗（「自創房規資料庫」總覽的職業選項組進來；入口只在總覽，21.6） ──

  async function commitClassOption(option, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.classOptions.some(work => work.id === option.id
        && stableJson(work) !== stableJson(option))) return { fail: { reason: "stale" } };
      const list = current.classOptions || [];
      const exists = list.some(item => item.id === option.id);
      const classOptions = remove ? list.filter(item => item.id !== option.id)
        : exists ? list.map(item => item.id === option.id ? option : item) : [...list, option];
      const sameKind = classOptions.filter(item => item.kind === option.kind).length;
      if (!remove && !exists && sameKind > CLASS_OPTION_ADD_LIMITS[option.kind]) {
        return { fail: { reason: "limit", kind: "classOptions", optionKind: option.kind, limit: CLASS_OPTION_ADD_LIMITS[option.kind], over: sameKind - CLASS_OPTION_ADD_LIMITS[option.kind] } };
      }
      return { next: { ...current, classOptions } };
    }, { expectedRevision });
    if (result.ok) {
      afterClassOptionChange();
      refreshSheet();
    }
    return result;
  }

  const classOptionInUse = optionId => Object.values(classOptionPicks).some(list => list.includes(optionId));

  async function confirmClassOptionDelete(option, trigger) {
    const label = CLASS_OPTION_KINDS[option.kind].label;
    const restore = DELETE_RESTORE_TEXT;
    const dependents = classOptionsOfKind("invocation").filter(other => other.id !== option.id && other.prereq?.invocation === option.id).map(other => other.name);
    const dependentText = dependents.length ? `有 ${dependents.length} 個自創魔能祈喚把它當先決條件：${dependents.join("、")}。刪除後，這些作品的這項先決條件將無法符合。` : "";
    const message = classOptionInUse(option.id)
      ? `目前角色已勾選「${option.name}」。刪除後會取消勾選，角色卡也無法再選用這個作品。${dependentText}${restore}`
      : `刪除後，角色卡就無法再選用這個作品。${dependentText}${restore}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創${label}「${option.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  function classOptionWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") {
      const label = CLASS_OPTION_KINDS[result.optionKind]?.label || "選項";
      return `無法儲存：自創${label}已達上限（${CLASS_OPTION_ADD_LIMITS[result.optionKind] || ADD_LIMITS.classOptions} 個），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    }
    return writeFailureMessage(result);
  }

  /**
   * 編輯（optionId 省略為新增，kind 是新增時的種類 invocation／metamagic）；回傳 "saved"、"deleted" 或 false（取消）。
   * 魔能祈喚：名稱、先決條件、說明、給予法術、跑團提示、給予（固定值）、跑團按鈕；超魔法：名稱、消耗、說明、骰式。
   */
  async function openClassOptionEditor(optionId = null, kind = "invocation", trigger = null) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = optionId ? classOptionById(optionId) : null;
    if (optionId && !existing) return false;
    const optionKind = existing?.kind || (Object.hasOwn(CLASS_OPTION_KINDS, kind) ? kind : "invocation");
    // 新增的上限照種類（魔能祈喚 10、超魔法 5；21.37）。
    if (!existing && classOptionsOfKind(optionKind).length >= CLASS_OPTION_ADD_LIMITS[optionKind]) return false;
    const definition = CLASS_OPTION_KINDS[optionKind];
    const invocation = optionKind === "invocation";
    const draft = existing ? copyState(existing) : { kind: optionKind, name: "", text: "", ...(invocation ? {} : { cost: 1 }) };
    const base = existing ? copyState(existing) : null;
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};
    const editorContext = () => classOptionNameContext(optionKind);

    const content = element("div", "user-content-form user-class-option-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    // 若草稿的說明超過目前上限，完整顯示以便編輯。
    const overText = Math.max(0, (draft.text || "").length - CLASS_OPTION_LIMITS.editText);
    if (overText) {
      const over = element("div", "user-library-banner user-library-banner--warning option-library-over");
      over.setAttribute("role", "status");
      over.append(element("strong", "", "說明超過字數上限"),
        element("span", "", `這個${definition.label}的說明有 ${draft.text.length} 字，目前上限為 ${CLASS_OPTION_LIMITS.editText} 字。現有內容可以照常使用；若要儲存修改，請先刪減 ${overText} 字。`));
      content.appendChild(over);
    }
    content.append(notice, element("p", "user-content-intro", invocation
      ? "說明文字僅供閱讀，網站不會自動計算。需要角色卡自動套用的效果，請在「給予」或「給予法術」中設定。"
      : "說明文字僅供閱讀，網站不會自動計算。「消耗」的術法點會在跑團使用時扣除。"));
    content.appendChild(element("p", "user-content-note", `這個${definition.label}會加在官方清單的最後，供${classLabel(definition.classId)}選用。`));

    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-co-name", draft.name, LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => LIMITS.name + nameAllowance);
    const nameField = labeled("名稱", fields.name, nameCounter.output);
    nameField.appendChild(element("p", "user-content-note", `不能和官方或其他自創的${definition.label}同名。`));
    content.append(nameField, englishNameField(fields, draft));

    if (invocation) {
      // 先決條件：契術師等級、需要的祈喚（內建或其他自訂）。
      const box = element("fieldset", "user-content-box user-content-compact user-class-option-prereq");
      box.appendChild(element("legend", "", "先決條件（選填）"));
      fields.prereqLevel = selectInput("user-co-prereq-level", [["", "不限"], ...Array.from({ length: MAX_LEVEL }, (_, index) => [String(index + 1), `${index + 1} 級以上`])],
        draft.prereq?.level ? String(draft.prereq.level) : "");
      fields.prereqLevel.setAttribute("aria-label", "契術師等級");
      const reference = draft.prereq?.invocation || "";
      // 其他自創祈喚收進最後一組「自創魔能祈喚」（規劃 21.24）；找不到的接在內建後面。
      const references = [["", "（不需要）"], ...builtinClassOptionNames("invocation").map(name => [name, name])];
      const userReferences = classOptionsOfKind("invocation").filter(other => other.id !== existing?.id).map(other => ({ value: other.id, label: other.name, user: true }));
      if (reference && !references.some(([value]) => value === reference) && !userReferences.some(option => option.value === reference)) {
        references.push([reference, isUserClassOptionId(reference) ? "找不到的自創魔能祈喚" : `找不到的祈喚「${reference}」`]);
      }
      fields.prereqInvocation = selectInput("user-co-prereq-invocation", references, reference);
      globalScope.appendUserGroupedOptions(fields.prereqInvocation, userReferences, "invocation");
      fields.prereqInvocation.value = reference;
      fields.prereqInvocation.setAttribute("aria-label", "需要的祈喚");
      box.append(compactLine("契術師等級", fields.prereqLevel).line, compactLine("需要的祈喚", fields.prereqInvocation).line,
        element("p", "user-content-note", "不符合條件時無法勾選；已勾選的會保留，但標示為「不生效」。其他條件（例如「一個傷害戲法」）請寫在說明中。"));
      content.appendChild(box);
    } else {
      fields.cost = selectInput("user-co-cost", Array.from({ length: CLASS_OPTION_LIMITS.cost }, (_, index) => [String(index + 1), String(index + 1)]), String(draft.cost || 1));
      fields.cost.setAttribute("aria-label", "消耗幾點術法點");
      // 小型下拉（.user-content-compact），「消耗［2］點術法點」同一行。
      const costRow = element("div", "user-content-compact user-class-option-cost");
      costRow.appendChild(compactLine("消耗", fields.cost, element("span", "user-content-choice-text", `點術法點（1～${CLASS_OPTION_LIMITS.cost}）`)).line);
      content.appendChild(costRow);
    }

    // 儲存時檢查說明上限，讓使用者可以先看完原有文字。
    fields.text = textInput("user-co-text", draft.text, Math.max(CLASS_OPTION_LIMITS.editText, (draft.text || "").length), { multiline: true });
    const textCounter = counter(fields.text, () => CLASS_OPTION_LIMITS.editText);
    const syncTextOver = () => textCounter.output.classList.toggle("user-content-counter--invalid", fields.text.value.length > CLASS_OPTION_LIMITS.editText);
    fields.text.addEventListener("input", syncTextOver);
    syncTextOver();
    const textField = labeled("規則文字（供玩家閱讀）", fields.text, textCounter.output);
    let grantEditor = null;
    let stateGrantEditor = null;
    attachNameTips(textField, fields.text, { kind: "text", grantKeys: () => grantEditor?.keys() || [], context: editorContext });
    content.appendChild(textField);

    let hintEditor = null;
    const actionRows = [];
    let useResolutionEditor = null;
    let actionSeq = Math.max(draft.actionSeq || 0, ...(draft.actions || []).map(action => action.n));
    let addAction = null;
    let actionLimitNote = null;
    if (invocation) {
      const spellBox = element("fieldset", "user-content-box user-content-compact user-class-option-spell");
      spellBox.appendChild(element("legend", "", "給予法術（選填）"));
      // 選法術：「選擇法術」視窗（搜尋、環階篩選；21.27 第 23 項），值存在隱藏的 input。
      const spellField = spellChooserField("user-co-spell", draft.spell?.id || "", { allowEmpty: true, label: "給予的法術" });
      fields.spell = spellField.input;
      fields.spellButton = spellField.button;
      const useName = "user-co-spell-use";
      const useAtWill = choice("radio", { name: useName, id: `${useName}-at-will`, value: "at-will", checked: !draft.spell || draft.spell.use === "at-will", text: "隨意施放" });
      const useOnce = choice("radio", { name: useName, id: `${useName}-once`, value: "once", checked: draft.spell?.use === "once", text: "每長休免費 1 次" });
      const useResource = choice("radio", { name: useName, id: `${useName}-resource`, value: "resource", checked: draft.spell?.use === "resource", text: "消耗指定資源" });
      fields.spellUse = [useAtWill.input, useOnce.input, useResource.input];
      const slots = compactCheck("user-co-spell-slots", "slots", draft.spell?.allowSlots ?? draft.spell?.use === "once", "也可以改用法術位施放");
      fields.payment = spellPaymentFields("user-co-spell", draft.spell, slots);
      fields.spellSlots = slots.input;
      const useWrap = element("div", "user-content-ticks");
      useWrap.append(useAtWill.row, useOnce.row, useResource.row, slots.label);
      const useLine = compactLine("施放方式", useWrap);
      // 職業頁要不要顯示「法術：」那一段（預設顯示；不顯示時作品寫 hideSpellLine: true，同「給予」那一格）。
      const showSpellLine = choice("checkbox", { id: "user-co-show-spell-line", checked: draft.hideSpellLine !== true, text: "在職業頁顯示「法術」那一行" });
      fields.showSpellLine = showSpellLine.input;
      const syncSpell = () => {
        useLine.line.hidden = !fields.spell.value;
        fields.payment.show(Boolean(fields.spell.value) && useResource.input.checked, useWrap);
        slots.label.hidden = globalScope.SpellCatalog?.getSpell?.(fields.spell.value)?.level === 0;
        showSpellLine.row.hidden = !fields.spell.value;
      };
      fields.spellUse.forEach(input => input.addEventListener("change", () => {
        slots.input.checked = useOnce.input.checked;
        syncSpell();
      }));
      fields.spell.addEventListener("change", syncSpell);
      syncSpell();
      spellBox.append(compactLine("法術", spellField.root, spellField.message).line, useLine.line, fields.payment.line,
        element("p", "user-content-note", "一個祈喚最多一個法術，可以選內建或自創法術。出現在法術頁，來源寫「魔能祈喚（名稱）」，不占準備名額。"), showSpellLine.row);
      content.appendChild(spellBox);

      hintEditor = createHintEditor({ prefix: "user-co-hint", nextIndex, value: draft, tipsGrantKeys: () => grantEditor?.keys() || [], tipsContext: editorContext, stateChoices: defaultStateChoices });
      content.appendChild(hintEditor.box);
      grantEditor = createGrantEditor({ prefix: "user-co", nextIndex, grants0: draft.grants || {}, hideGrantLine: draft.hideGrantLine === true,
        fixedOnly: true, keepGrantLine: true, grantLineText: "在職業頁列出給予摘要（僅影響顯示）",
        baseNote: "勾了這個祈喚、而且符合先決條件才生效。只能給固定的值（不能讓玩家選）。" });
      stateGrantEditor = createStateGrantEditor({ prefix: "user-co", nextIndex, value: draft.stateGrants });
      content.append(grantEditor.box, stateGrantEditor.box);

      // 跑團按鈕：分頁、名稱、骰式（不扣資源、沒有等級）。
      const section = element("section", "user-content-section user-class-option-actions");
      section.append(element("h3", "user-content-section__title", "跑團按鈕（選填）"),
        element("p", "user-content-note", `最多 ${CLASS_OPTION_LIMITS.actions} 個按鈕，會出現在跑團「行動」頁對應的分頁，說明使用這個祈喚的說明。填寫骰式後，跑團說明會多一個擲骰按鈕。魔能祈喚的按鈕不扣資源，和內建祈喚相同。`));
      const list = element("div", "user-content-list");
      addAction = element("button", "user-content-add", "＋新增跑團按鈕");
      addAction.type = "button";
      actionLimitNote = element("span", "user-content-note", `最多 ${CLASS_OPTION_LIMITS.actions} 個按鈕`);
      const tools = element("div", "user-content-tools");
      tools.append(addAction, actionLimitNote);
      section.append(list, tools);
      const syncActionLimits = () => {
        actionRows.forEach((row, index) => { row.legend.textContent = `跑團按鈕 ${index + 1}`; });
        addAction.disabled = actionRows.length >= CLASS_OPTION_LIMITS.actions;
        actionLimitNote.hidden = !addAction.disabled;
      };
      const addActionRow = (action = null, focus = false) => {
        const index = nextIndex();
        const current = action || { n: ++actionSeq, mode: "action", label: fields.name.value.trim().slice(0, LIMITS.name) };
        const fieldset = element("fieldset", "user-content-item user-content-item--action");
        const legend = element("legend", "user-content-item__legend");
        const mode = selectInput(`user-co-action-mode-${index}`, Object.entries(ACTION_MODES), current.mode);
        const label = textInput(`user-co-action-label-${index}`, current.label, LIMITS.name);
        const labelCounter = counter(label, () => LIMITS.name);
        const grid = element("div", "user-content-action-grid");
        grid.append(labeled("分頁", mode), labeled("按鈕名稱", label, labelCounter.output));
        const dice = textInput(`user-co-action-dice-${index}`, current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
        dice.spellcheck = false;
        dice.placeholder = "例如 1d8+{魅力}";
        const diceCounter = counter(dice, () => DICE_TEMPLATE_MAX_LENGTH);
        const preview = element("p", "user-content-note user-content-dice-preview");
        preview.setAttribute("aria-live", "polite");
        const updatePreview = () => { preview.textContent = dicePreviewText(dice.value.trim(), editorContext()); };
        dice.addEventListener("input", updatePreview);
        updatePreview();
        const diceField = labeled("骰式（選填）", dice, diceCounter.output);
        attachNameTips(diceField, dice, { kind: "dice", context: editorContext });
        diceField.appendChild(preview);
        const remove = element("button", "user-content-item__remove", "移除這個按鈕");
        remove.type = "button";
        const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
        const row = { n: current.n, legend, mode, label, dice, resolutionEditor,
          extras: extrasOf(action, ["n", "mode", "label", "dice", "resolution"]) };
        remove.addEventListener("click", () => {
          actionRows.splice(actionRows.indexOf(row), 1);
          fieldset.remove();
          syncActionLimits();
          addAction.focus();
        });
        fieldset.append(legend, grid, diceField, resolutionEditor.element, remove);
        list.appendChild(fieldset);
        actionRows.push(row);
        syncActionLimits();
        if (focus) mode.focus();
      };
      addAction.addEventListener("click", () => addActionRow(null, true));
      (draft.actions || []).forEach(action => addActionRow(action));
      syncActionLimits();
      content.appendChild(section);
    } else {
      fields.dice = textInput("user-co-dice", draft.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      fields.dice.spellcheck = false;
      fields.dice.placeholder = "例如 1d6+{魅力}";
      const diceCounter = counter(fields.dice, () => DICE_TEMPLATE_MAX_LENGTH);
      const preview = element("p", "user-content-note user-content-dice-preview");
      preview.setAttribute("aria-live", "polite");
      const updatePreview = () => {
        const template = fields.dice.value.trim();
        preview.textContent = template ? dicePreviewText(template, editorContext()) : "沒填時只扣點、不擲骰。";
      };
      fields.dice.addEventListener("input", updatePreview);
      updatePreview();
      const diceField = labeled("骰式（選填）", fields.dice, diceCounter.output);
      attachNameTips(diceField, fields.dice, { kind: "dice", context: editorContext });
      diceField.appendChild(preview);
      useResolutionEditor = globalScope.TabletopResolutionEditor.create(draft.resolution);
      content.append(diceField, useResolutionEditor.element,
        element("p", "user-content-note", "跑團「超魔法」區的這張卡片會多一個「使用」按鈕，按下後先扣術法點。職業頁會和內建超魔法一樣顯示「－消耗：N 術法點」。"));
    }

    if (existing) {
      const removeButton = element("button", "user-content-delete", `刪除這個${definition.label}`);
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmClassOptionDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.id = "user-co-error";
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify([actionRows.map(row => row.n),
      Array.from(content.querySelectorAll("input, select, textarea"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照子職編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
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
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("名稱不能只有空白。", fields.name, !fields.name.value.length);
      else if (!cleanItemName(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
      else if (builtinClassOptionNames(optionKind).includes(name)) flag(`已有同名的內建${definition.label}，請換一個名稱。`, fields.name);
      else if (classOptionsOfKind(optionKind).some(other => other.id !== existing?.id && other.name === name)) flag(`資料庫裡已有同名的自創${definition.label}，請換一個名稱。`, fields.name);
      const text = stripControls(fields.text.value.replace(/\r\n?/gu, "\n")).trim();
      if (!text) flag("說明不能只有空白。", fields.text, !fields.text.value.length);
      else if (text.length > CLASS_OPTION_LIMITS.editText) flag(`已超過 ${text.length - CLASS_OPTION_LIMITS.editText} 字，請刪減後再儲存。`, fields.text);
      const context = editorContext();
      const option = { ...extrasOf(existing, CLASS_OPTION_KEYS), id: existing?.id || createClassOptionId(), kind: optionKind, name, nameEn: fields.nameEn.value, text };
      if (invocation) {
        const prereq = { ...extrasOf(existing?.prereq, ["level", "invocation"]) };
        if (fields.prereqLevel.value) prereq.level = Number(fields.prereqLevel.value);
        if (fields.prereqInvocation.value) prereq.invocation = fields.prereqInvocation.value;
        if (prereq.level || prereq.invocation) option.prereq = prereq;
        if (fields.spell.value) {
          const use = fields.spellUse.find(input => input.checked)?.value || "at-will";
          option.spell = { ...extrasOf(existing?.spell, ["id", "use", "resourceKey", "resourceCost", "allowSlots"]), id: fields.spell.value, use };
          if (use === "resource") Object.assign(option.spell, fields.payment.read(flag));
          if (globalScope.SpellCatalog?.getSpell?.(fields.spell.value)?.level > 0 && fields.spellSlots.checked !== grantUsesSlotsByDefault(use)) {
            option.spell.allowSlots = fields.spellSlots.checked;
          }
          if (!fields.showSpellLine.checked) option.hideSpellLine = true;
          if (!globalScope.SpellCatalog?.getSpell?.(fields.spell.value)) flag("這個法術已不在法術目錄，請改選。", fields.spellButton);
        }
        Object.assign(option, hintEditor.read(flag, stripControls));
        const grants = grantEditor.read(flag, base?.grants);
        if (Object.keys(grants).length) option.grants = grants;
        const stateGrants = stateGrantEditor.read(flag);
        if (stateGrants.length) option.stateGrants = stateGrants;
        if (!grantEditor.showGrantLine.checked) option.hideGrantLine = true;
        const actions = actionRows.map(row => {
          const label = stripControls(row.label.value).trim();
          if (!label) flag("按鈕名稱不能只有空白。", row.label, !row.label.value.length);
          const diceText = stripControls(row.dice.value).trim();
          if (diceText) {
            const parsed = parseDiceTemplate(diceText, context);
            if (!parsed.ok) flag(parsed.error, row.dice);
          }
          return { n: row.n, mode: row.mode.value, label, ...(diceText ? { dice: diceText } : {}), ...readResolutionField(row.resolutionEditor, flag), ...row.extras };
        });
        if (actions.length) option.actions = actions;
        if (actionSeq > 0) option.actionSeq = actionSeq;
      } else {
        option.cost = Number(fields.cost.value);
        Object.assign(option, readResolutionField(useResolutionEditor, flag));
        const diceText = stripControls(fields.dice.value).trim();
        if (diceText) {
          const parsed = parseDiceTemplate(diceText, context);
          if (!parsed.ok) flag(parsed.error, fields.dice);
          else option.dice = diceText;
        }
      }
      if (errors.length) return showErrors(errors);
      return normalizeClassOption(option) || fail(`${definition.label}資料不正確，請檢查各欄位。`);
    }

    const compareWithBase = (options = session.state.classOptions || []) => {
      if (!base) return null;
      const stored = options.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? `這個${definition.label}剛在其他分頁刪除了` : `這個${definition.label}剛在其他分頁儲存過`}`),
          element("span", "", `你可以繼續編輯；按「儲存${definition.label}」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(conflict) {
      const deleted = conflict === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? `這個${definition.label}已在其他分頁刪除，要怎麼處理？` : `這個${definition.label}已在其他分頁修改過，要怎麼處理？`,
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下它。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? `編輯${definition.label}` : `新增${definition.label}`,
        variant: "user-class-option-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: `儲存${definition.label}`,
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(classOptionWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const option = readDraft();
          if (!option) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.classOptions);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") afterClassOptionChange();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitClassOption(option, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(classOptionWriteFailureMessage(written));
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時照自訂專長、子職：清掉目前角色的勾選（其他角色的存檔不受影響，找不到時照 15.5 保留）。
      const removed = await commitClassOption(existing, { remove: true });
      if (removed.ok) {
        Object.keys(CLASS_OPTION_LISTS).forEach(key => { classOptionPicks[key] = classOptionPicks[key].filter(id => id !== existing.id); });
        afterClassOptionChange();
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除自創${definition.label}「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(classOptionWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  // ── 選項庫（optionLibraries，21.37）：角色卡上的勾選、生效、說明與畫面 ──
  // 角色勾的存在 libraryPicks（__userClassOptions.libraries）：{ 庫 ID: [選取 ID…] }（照勾選先後；可以重複選的第 2 次起是 <選項 ID>@<k>）。
  // 每一次的玩家選（給予法術、備註 note）存在 subclassPicks[選取 ID]（和子職、種族同一個 __userContentPicks）。
  // 庫掛的位置不符合角色時不出現、不生效；掛的位置找不到、這台裝置沒有這個庫時勾選照留（15.5）。
  const optionLibraryById = id => (session.state.optionLibraries || []).find(library => library.id === id) || null;
  const libraryOptionId = (library, option) => `${library.id}-o${option.n}`;
  function parseLibraryPickId(pickId) {
    const match = LIBRARY_PICK_ID_PATTERN.exec(String(pickId || ""));
    return match ? { libraryId: match[1], n: Number(match[2]), k: match[3] ? Number(match[3]) : 1, optionId: `${match[1]}-o${match[2]}` } : null;
  }
  const libraryPickIdOf = (optionId, k) => k > 1 ? `${optionId}@${k}` : optionId;
  // 十二個職業（照職業內容檔的順序；選單、找子職用）。
  const libraryClassIds = () => Object.keys(classStores().rules || {});

  // 掛的位置：{ status: ok|missing|unsupported, kind, classId?, name（對象名稱）, label（「契術師」「子職「鏽紋劍士」」）, user? }。
  function libraryAttachInfo(library) {
    const attach = library?.attach || {};
    if (!OPTION_LIBRARY_ATTACH_KINDS.includes(attach.kind) || attach.kind === "multiclass") return { status: "unsupported", kind: attach.kind };
    if (attach.kind === "class") {
      const rules = globalScope.getClassRules?.(attach.id);
      return rules ? { status: "ok", kind: "class", classId: attach.id, name: rules.name, label: rules.name, user: isUserClassId(attach.id) }
        : { status: "missing", kind: "class", name: attach.id };
    }
    if (attach.kind === "subclass") {
      for (const classId of libraryClassIds()) {
        const found = (globalScope.getClassRules?.(classId)?.subclasses || []).find(item => item.id === attach.id);
        if (found) return { status: "ok", kind: "subclass", classId, name: found.name, label: `子職「${found.name}」`, user: isUserSubclassId(attach.id) };
      }
      return { status: "missing", kind: "subclass", name: attach.id };
    }
    if (attach.kind === "feat") {
      const custom = session.state.feats.find(feat => feat.id === attach.id);
      if (!globalScope.getFeatRules?.(attach.id)) return { status: "missing", kind: "feat", name: attach.id };
      const name = custom?.name || attach.id;
      return { status: "ok", kind: "feat", name, label: `專長「${name}」`, user: Boolean(custom) };
    }
    const race = globalScope.getRaceRules?.(attach.id);
    return race ? { status: "ok", kind: "race", name: race.name, label: `種族「${race.name}」`, user: isUserRaceId(attach.id) }
      : { status: "missing", kind: "race", name: attach.id };
  }
  // 找不到時的對象說明（總覽）：「（自訂種族）」。
  function libraryMissingTargetText(library) {
    const attach = library.attach || {};
    const kindText = { subclass: "子職", feat: "專長", race: "種族", class: "職業" }[attach.kind] || "";
    return `（${/^user-/u.test(attach.id || "") ? "自創" : ""}${kindText}）`;
  }

  // 角色符不符合掛的位置：{ level（數量照這個等級）, classId? }；不符合時 null。兼職預備：職業與等級一律經 getCharacterClassEntries。
  function libraryAppliesTo(library, classEntries) {
    const attach = library.attach || {};
    if (attach.kind === "class" || attach.kind === "subclass") {
      const entries = classEntries || globalScope.getCharacterClassEntries?.() || [];
      const entry = entries.find(item => {
        if (item.missing) return false;
        if (attach.kind === "class") return item.classId === attach.id;
        const rules = item.subclassId && item.subclassId === attach.id ? globalScope.getClassRules?.(item.classId) : null;
        return rules && item.level >= rules.subclassLevel;
      });
      return entry ? { level: entry.level, classId: entry.classId } : null;
    }
    if (typeof document === "undefined") return null;
    if (attach.kind === "feat") {
      const has = (globalScope.getFeatUsageEntries?.() || []).some(entry => entry.usable && entry.value === attach.id);
      return has ? { level: Math.max(Number(globalScope.getCharacterTotalLevel?.()) || 0, 1) } : null;
    }
    if (attach.kind === "race") {
      return attach.id && document.getElementById("race")?.value === attach.id && globalScope.getRaceRules?.(attach.id) ? { level: characterLevelForRace() } : null;
    }
    return null;
  }
  // 這一級能選幾個（掛專長是固定的）。
  function libraryPickLimit(library, level) {
    if (Number.isInteger(library.picks)) return library.picks;
    let value = 0;
    (library.picks || []).forEach(row => { if (row.level <= level) value = row.value; });
    return value;
  }
  // 第一個能選的等級（「3 級起可以選擇」）；沒有時 0。
  const libraryFirstLevel = library => Array.isArray(library.picks) ? (library.picks.find(row => row.value > 0)?.level || 0) : 1;

  // 數值填空的名稱：掛職業、子職照那個職業（{職業等級}、特性表欄位），加上掛的自訂子職的等級表與庫自己的等級欄；掛專長、種族只有庫的等級欄（照角色等級）。
  // level 省略時讀角色目前的等級（不符合掛的位置時各名稱沒有值）；draftTable 是編輯視窗正在改的等級欄。
  function libraryNameContext(library, level, draftTable = null, draftAttach = null) {
    const source = draftAttach ? { ...library, attach: draftAttach } : library;
    const ownTable = draftTable || source.table || [];
    const info = libraryAttachInfo(source);
    const subclassTable = source.attach?.kind === "subclass" ? subclassById(source.attach.id)?.table || [] : [];
    const table = [...subclassTable, ...ownTable];
    const atLevel = level === undefined ? (libraryAppliesTo(source)?.level ?? null) : level;
    if (info.classId) return subclassNameContext(info.classId, table, atLevel);
    const names = {};
    const values = {};
    table.forEach(column => {
      if (!column?.label || !Array.isArray(column.values) || !column.values.length || !column.kind) return;
      names[column.label] = { word: column.label, kind: column.kind === "number" ? "number" : "dice", max: tableColumnMax(column), group: "table" };
      values[column.label] = atLevel ? tableValueAt(column, atLevel) : null;
    });
    return { names, values, classTitle: "" };
  }

  // 先決條件：等級（照掛的位置的等級）與同庫的另一個選項（勾著而且它自己的條件也成立，最多往下看 4 層）。
  function libraryPrereqMet(library, option, level, picks, depth = 0) {
    if (!option.prereq) return true;
    if (option.prereq.level && level < option.prereq.level) return false;
    if (option.prereq.option === undefined) return true;
    const other = library.options.find(item => item.n === option.prereq.option);
    return Boolean(other) && depth < 4 && picks.some(pickId => parseLibraryPickId(pickId)?.n === other.n) && libraryPrereqMet(library, other, level, picks, depth + 1);
  }
  const libraryLevelMet = (option, level) => !option.prereq?.level || level >= option.prereq.level;

  /**
   * 一個庫在角色身上的狀態：{ library, applies, level, limit, entries: [{ pickId, n, k, option, status, ordinal }], counted, effective }；
   * status：ok 生效、over 超過數量、prereq 先決條件不符、norepeat 不能重複選（第 2 次起）、missing 選項找不到。ordinal 是這個選項的第幾次（照先後）。
   */
  function libraryState(library) {
    const applies = libraryAppliesTo(library);
    const level = applies?.level || 0;
    const limit = applies ? libraryPickLimit(library, level) : 0;
    const picks = libraryPicks[library.id] || [];
    const seen = new Map();
    let room = limit;
    const entries = picks.map(pickId => {
      const parsed = parseLibraryPickId(pickId);
      const option = parsed ? library.options.find(item => item.n === parsed.n) || null : null;
      const ordinal = (seen.get(parsed?.n) || 0) + 1;
      seen.set(parsed?.n, ordinal);
      const base = { pickId, n: parsed?.n || 0, k: parsed?.k || 1, option, ordinal };
      if (!option) return { ...base, status: "missing" };
      if (ordinal > 1 && !option.repeatable) return { ...base, status: "norepeat" };
      if (!applies || !libraryPrereqMet(library, option, level, picks)) return { ...base, status: "prereq" };
      if (room > 0) {
        room -= 1;
        return { ...base, status: "ok" };
      }
      return { ...base, status: "over" };
    });
    const effective = entries.filter(entry => entry.status === "ok");
    return { library, applies, level, limit, entries, effective, counted: entries.filter(entry => entry.status === "ok" || entry.status === "over").length };
  }
  // 角色身上有作用的庫（符合掛的位置）的狀態，快取到這一輪事件結束。
  function activeLibraryStates() {
    if (!libraryStateCache) {
      libraryStateCache = (session.state.optionLibraries || []).map(libraryState).filter(item => item.applies);
      Promise.resolve().then(() => { libraryStateCache = null; });
    }
    return libraryStateCache;
  }
  // 生效的選項（同一個選項重複選只算一次），給效果與跑團提示：[{ library, option, entries, level, classId }]。
  function effectiveLibraryOptions() {
    return activeLibraryStates().flatMap(item => {
      const byOption = new Map();
      item.effective.forEach(entry => {
        if (!byOption.has(entry.n)) byOption.set(entry.n, { library: item.library, option: entry.option, entries: [], level: item.level, classId: item.applies.classId });
        byOption.get(entry.n).entries.push(entry);
      });
      return [...byOption.values()];
    });
  }

  /** 存檔用：libraries（只寫有勾的庫）。 */
  const getLibraryPicksState = () => copyState(Object.fromEntries(Object.entries(libraryPicks).filter(([, list]) => list.length)));
  function setLibraryPicksState(value) {
    libraryPicks = {};
    if (isPlainObject(value)) Object.entries(value).forEach(([libraryId, list]) => {
      if (isOptionLibraryId(libraryId) && Array.isArray(list)) libraryPicks[libraryId] = list.filter(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId);
    });
    libraryStateCache = null;
  }
  const LIBRARY_PICKS_MAX_LIBRARIES = 20;
  // 匯入檢查：{ 庫 ID: [選取 ID…] }，選取 ID 屬於那個庫、不重複、每庫最多 30 個。
  function isValidLibraryPicks(value) {
    if (!isPlainObject(value) || Object.keys(value).length > LIBRARY_PICKS_MAX_LIBRARIES) return false;
    return Object.entries(value).every(([libraryId, list]) => isOptionLibraryId(libraryId) && Array.isArray(list) && list.length <= OPTION_LIBRARY_LIMITS.picksMax
      && list.every(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId) && new Set(list).size === list.length);
  }

  // 勾選改了：給予、法術、職業頁與種族頁、專長方框、提醒、存檔、跑團。
  function afterLibraryChange() {
    libraryStateCache = null;
    invalidateGrants();
    globalScope.renderOptionLibraryViews?.();
    globalScope.refreshFeatDerivedEffects?.();
    globalScope.syncOriginAndSubclassDerivedSpellRows?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.scheduleSaveAllFields?.();
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
  }

  // 新的一次的編號：第 1 次是選項 ID；已經有時用最小沒用過的 k（2～30）。
  function nextLibraryPickId(library, option) {
    const optionId = libraryOptionId(library, option);
    const used = new Set((libraryPicks[library.id] || []).map(parseLibraryPickId).filter(parsed => parsed?.n === option.n).map(parsed => parsed.k));
    for (let k = 1; k <= OPTION_LIBRARY_LIMITS.picksMax; k += 1) if (!used.has(k)) return libraryPickIdOf(optionId, k);
    return null;
  }
  /** 勾一個選項（或可以重複選的「再選一次」）；回傳是否接受。等級不夠不能勾；到上限時提示、不勾（先決選項沒勾時可以先勾：不生效、不算數量）。 */
  function addLibraryPick(libraryId, n, { notify = true } = {}) {
    const library = optionLibraryById(libraryId);
    const option = library?.options.find(item => item.n === n);
    if (!library || !option || globalScope.SHARE_MODE === true) return false;
    const current = libraryState(library);
    if (!current.applies || !libraryLevelMet(option, current.level)) return false;
    const list = libraryPicks[library.id] || [];
    const has = list.some(pickId => parseLibraryPickId(pickId)?.n === n);
    if (has && !option.repeatable) return true;
    if (libraryPrereqMet(library, option, current.level, list) && current.effective.length >= current.limit) {
      if (notify) {
        globalScope.AppDialog?.notify(current.limit ? `已達可選數量（${current.limit} 個）。如需更換，請先取消一個選項。` : `${libraryFirstLevel(library)} 級起才能選擇。`, { tone: "info" });
      }
      return false;
    }
    const pickId = nextLibraryPickId(library, option);
    if (!pickId) return false;
    libraryPicks[library.id] = [...list, pickId];
    afterLibraryChange();
    return true;
  }
  /** 取消一次（連同那一次的玩家選）。 */
  function removeLibraryPick(libraryId, pickId) {
    const list = libraryPicks[libraryId] || [];
    if (!list.includes(pickId) || globalScope.SHARE_MODE === true) return false;
    libraryPicks[libraryId] = list.filter(item => item !== pickId);
    if (!libraryPicks[libraryId].length) delete libraryPicks[libraryId];
    delete subclassPicks[pickId];
    afterLibraryChange();
    return true;
  }
  /** 取消這個選項的每一次。 */
  function removeLibraryOption(libraryId, n) {
    const list = libraryPicks[libraryId] || [];
    const removed = list.filter(pickId => parseLibraryPickId(pickId)?.n === n);
    if (!removed.length || globalScope.SHARE_MODE === true) return false;
    libraryPicks[libraryId] = list.filter(pickId => !removed.includes(pickId));
    if (!libraryPicks[libraryId].length) delete libraryPicks[libraryId];
    removed.forEach(pickId => { delete subclassPicks[pickId]; });
    afterLibraryChange();
    return true;
  }
  // 每一次的玩家選（備註、給予法術）：存進 subclassPicks[選取 ID]。
  function setLibraryPickValue(pickId, key, value) {
    if (globalScope.SHARE_MODE === true) return;
    const picks = { ...(subclassPicks[pickId] || {}) };
    if (value) picks[key] = [value];
    else delete picks[key];
    if (Object.keys(picks).length) subclassPicks[pickId] = picks;
    else delete subclassPicks[pickId];
    afterLibraryChange();
  }

  // 「使用」扣的資源：{ key, label, points } 或 null（找不到）。資源 key：庫 <庫 ID>-r、職業資源 key、子職能力 <子職 ID>-f<n>-r。
  function librarySpendTarget(library) {
    const spend = library.spend;
    if (!spend) return null;
    if (spend.from === "library") return library.resource ? { key: `${library.id}-r`, label: library.resource.label, points: library.resource.pool === true } : null;
    const info = libraryAttachInfo(library);
    if (spend.from === "class") return info.classId ? classSubclassResource(info.classId, spend.key) : null;
    if (spend.from === "feature" && library.attach?.kind === "subclass") {
      const subclass = subclassById(library.attach.id);
      const feature = subclass?.features.find(item => item.n === spend.n);
      return feature?.name && feature.resource ? { key: `${subclass.id}-f${feature.n}-r`, label: feature.resource.label || feature.name, points: feature.resource.pool === true } : null;
    }
    return null;
  }
  const RESOURCE_RECOVER_TEXT = Object.freeze({ all: "短休或長休後全部恢復", one: "短休恢復 1 次，長休後全部恢復", long: "長休後全部恢復", none: "不會自動恢復" });
  function libraryRecoverKey(resource) {
    if (resource.recover.long === 0) return "none";
    return resource.recover.short === "all" ? "all" : resource.recover.short === 1 ? "one" : "long";
  }
  // 資源的次數（character-rules.js 的 getCharacterResourceSpecs 也經 getOptionLibraryResourceSpecs 照這個算）。
  function libraryResourceMax(library, level, proficiency, abilityModifierOf) {
    const uses = library.resource?.uses;
    if (!uses) return 0;
    const column = (library.table || []).find(item => item.n === uses.column);
    return globalScope.getUserResourceMaximum(uses, level, proficiency, abilityModifierOf, column ? tableValueAt(column, level) : undefined);
  }
  /**
   * 次數資源（character-rules.js 的 getCharacterResourceSpecs 讀）：角色身上有作用的庫的資源
   * [{ key, label, maximum, points, shortRest, longRest, note }]；次數 0 的不列（等級表還沒有值）。
   */
  function getOptionLibraryResourceSpecs({ proficiency = 2, abilityModifierOf = () => 0 } = {}) {
    return activeLibraryStates().filter(item => item.library.resource).flatMap(item => {
      const resource = item.library.resource;
      const maximum = libraryResourceMax(item.library, item.level, proficiency, abilityModifierOf);
      if (!(maximum >= 1)) return [];
      const recover = libraryRecoverKey(resource);
      return [{ key: `${item.library.id}-r`, label: resource.label, maximum, points: resource.pool === true,
        shortRest: resource.recover.short === 0 ? null : resource.recover.short, longRest: recover === "none" ? 0 : "all", note: `${RESOURCE_RECOVER_TEXT[recover]}。` }];
    });
  }

  // 說明下面的幾行：給予、法術、使用。
  function libraryOptionExtraLines(library, option, context) {
    const lines = [];
    const grantLine = option.grants && !option.hideGrantLine ? grantsText(option.grants, [], { compact: true }) : "";
    if (grantLine) lines.push(["給予", grantLine]);
    const spellLine = option.hideSpellLine ? "" : grantedSpellsText(option, library);
    if (spellLine) lines.push(["法術", spellLine]);
    const use = libraryUseText(library, option.use, context);
    if (use) lines.push(["使用", use]);
    return lines;
  }
  // 「扣 1 次印記之力・擲 1d6」；沒有時空字串。
  function libraryUseText(library, use, context = null) {
    if (!use) return "";
    const target = librarySpendTarget(library);
    const parts = [];
    if (use.cost) parts.push(target ? `扣 ${use.cost} ${target.points ? "點" : "次"}${target.label}` : "找不到要扣的資源");
    if (use.dice) parts.push(`擲 ${resolveLibraryDice(library, use.dice, context) || use.dice}`);
    return parts.join("・");
  }
  // 骰式在目前等級的寫法（1d6）；名稱沒有值時空字串。
  function resolveLibraryDice(library, template, context = null) {
    const ctx = context || libraryNameContext(library);
    const parsed = parseDiceTemplate(template, ctx);
    if (!parsed.ok) return "";
    const resolved = resolveDiceTemplate(parsed.terms, getUserTextValues(ctx));
    return resolved.ok ? resolved.expression : "";
  }
  // 先決條件的文字：「11 級・灼熱烙印」。
  function libraryPrereqText(library, option) {
    const parts = [];
    if (option.prereq?.level) parts.push(`${option.prereq.level} 級`);
    if (option.prereq?.option !== undefined) parts.push(library.options.find(item => item.n === option.prereq.option)?.name || "找不到的選項");
    return parts.join("・");
  }
  const libraryNoteOf = pickId => Array.isArray(subclassPicks[pickId]?.note) ? subclassPicks[pickId].note[0] || "" : "";
  // 已選的名稱（照勾選先後）：有備註「灼熱烙印（火焰箭）」；沒有備註的同一個選項合成「灼熱烙印 ×2」。
  function libraryPickNames(effective) {
    const names = [];
    const merged = new Map();
    effective.forEach(entry => {
      const note = libraryNoteOf(entry.pickId);
      if (note) {
        names.push(`${entry.option.name}（${note}）`);
        return;
      }
      if (merged.has(entry.n)) {
        const slot = merged.get(entry.n);
        slot.count += 1;
        names[slot.index] = `${entry.option.name} ×${slot.count}`;
        return;
      }
      merged.set(entry.n, { index: names.length, count: 1 });
      names.push(entry.option.name);
    });
    return names;
  }

  const LIBRARY_STATUS_TAGS = Object.freeze({ over: "超過數量・不生效", prereq: "先決條件不符・不生效", norepeat: "不能重複選・不生效" });
  const libraryTag = (text, tone = "warn") => element("span", `option-library-tag option-library-tag--${tone}`, text);
  const libraryCountText = current => current.limit ? `已選 ${current.counted}／${current.limit}`
    : current.applies ? `${libraryFirstLevel(current.library)} 級起可以選擇` : "";

  /**
   * 角色卡上的一個庫（職業頁籤、子職分頁、種族頁、專長方框共用）：介紹、已選摘要、資源、清單標題「庫名選項 已選 N／M」與每個選項的卡片。
   * compact（專長方框）：選項收合成名稱一行，點名稱展開；heading 是區塊標題的標籤（種族頁、專長方框），沒有時用可收合的清單（頁籤）。
   * 使用者文字一律用文字節點。
   */
  function renderOptionLibraryBlock(container, libraryId, { compact = false, heading = "", ownerTitle = false } = {}) {
    if (!container || typeof document === "undefined") return null;
    const library = optionLibraryById(libraryId);
    container.replaceChildren();
    if (!library) return null;
    const current = libraryState(library);
    const share = globalScope.SHARE_MODE === true;
    const context = libraryNameContext(library);
    const root = element("div", `option-library${compact ? " option-library--compact" : ""}`);
    root.dataset.optionLibrary = library.id;
    // 掛子職的庫（「特性」下排分頁）：標題是庫名，右邊灰字所屬子職（不放職業大標題）。
    if (ownerTitle) {
      const title = element("h3", "option-library__title option-library__title--owner");
      title.append(element("span", "option-library__name", library.name), element("span", "option-library__owner", `（${libraryAttachInfo(library).name || ""}）`));
      appendEnglishName(title.firstChild, library.nameEn);
      root.appendChild(title);
    }
    const countClass = current.counted > current.limit ? "feature-choice-count option-library__count option-library__count--over" : "feature-choice-count option-library__count";
    if (heading) {
      const title = element(heading, "option-library__title");
      title.append(element("span", "option-library__name", library.name), element("span", countClass, libraryCountText(current)));
      appendEnglishName(title.firstChild, library.nameEn);
      root.appendChild(title);
    }
    if (library.intro) root.appendChild(element("p", "option-library__intro", library.intro));
    if (!compact && !heading) {
      const names = libraryPickNames(current.effective);
      const summary = element("div", "selection-summary option-library__summary");
      if (names.length) summary.append(element("strong", "", "已選："), document.createTextNode(names.join("、")));
      else summary.textContent = `尚未勾選${library.name}`;
      root.appendChild(summary);
    }
    if (library.resource && current.applies) {
      // 熟練加值看總等級（兼職預備；單職業時等於這個職業的等級）。
      const proficiency = Number(globalScope.calculateProficiencyBonus?.(Math.max(Number(globalScope.getCharacterTotalLevel?.()) || 0, 1))) || 2;
      const maximum = libraryResourceMax(library, current.level, proficiency, ability => abilityModifier(ability) ?? 0);
      const line = element("p", "option-library__resource");
      line.append(element("strong", "", library.resource.label), document.createTextNode(` ${maximum} ${library.resource.pool ? "點" : "次"}（${RESOURCE_RECOVER_TEXT[libraryRecoverKey(library.resource)]}）`));
      root.appendChild(line);
    }
    let listParent = root;
    if (!heading) {
      const disclosure = element("details", "feature-choice-disclosure option-library__disclosure");
      disclosure.open = true;
      const summary = element("summary", "", `${library.name}選項`);
      if (!ownerTitle) appendEnglishName(summary, library.nameEn);
      summary.tabIndex = 0;
      summary.appendChild(element("span", countClass, libraryCountText(current)));
      disclosure.appendChild(summary);
      root.appendChild(disclosure);
      listParent = disclosure;
    }
    const list = element("div", "option-library__options");
    if (share) list.appendChild(element("p", "user-content-note option-library__share-note", "這裡只顯示這個角色已勾選的選項。"));
    const byOption = new Map();
    current.entries.forEach(entry => {
      if (!byOption.has(entry.n)) byOption.set(entry.n, []);
      byOption.get(entry.n).push(entry);
    });
    const limitReached = current.effective.length >= current.limit;
    library.options.forEach(option => {
      const entries = byOption.get(option.n) || [];
      if (share && !entries.length) return;
      list.appendChild(libraryOptionCard(library, option, entries, current, { compact, context, limitReached }));
    });
    // 找不到的選項：合成一張卡，每一次一列。
    const missing = current.entries.filter(entry => entry.status === "missing");
    if (missing.length) {
      const article = element("article", "feature-choice-card option-library-card option-library-card--missing is-checked");
      const head = element("div", "feature-choice-card__heading option-library-card__heading");
      head.appendChild(element("strong", "option-library-card__name", "找不到的選項"));
      article.append(head, element("p", "option-library-card__note", "這個選項已從選項庫刪除，不會生效，也不計入數量。取消勾選即可移除。"));
      missing.forEach((entry, index) => {
        const row = element("label", "option-library-instance option-library-instance__check");
        const input = libraryCheckbox(true, "找不到的選項");
        input.disabled = share;
        input.addEventListener("change", () => { if (!input.checked) removeLibraryPick(library.id, entry.pickId); });
        row.append(input, element("span", "", missing.length > 1 ? `第 ${index + 1} 筆` : "已勾選"));
        article.appendChild(row);
      });
      list.appendChild(article);
    }
    const over = current.entries.filter(entry => entry.status === "over");
    if (over.length) {
      list.appendChild(element("p", "option-library__warning",
        `⚠ 目前可選 ${current.limit} 項，但已勾選 ${current.counted} 項。最後勾選的${[...new Set(over.map(entry => `「${entry.option.name}」`))].join("")}不會生效，請取消其中 ${over.length} 項。`));
    }
    listParent.appendChild(list);
    container.appendChild(root);
    globalScope.BestiaryViewer?.linkCreatureNames?.(root);
    return current;
  }
  function libraryCheckbox(checked, label) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.stateTransient = "true";
    input.setAttribute("aria-label", label);
    return input;
  }
  // 一個選項的卡片：標題列（勾選框、名稱、小標、先決條件）、說明與給予、每一次的列（可以重複選，或有每一次的玩家選時）、「＋再選一次」。
  function libraryOptionCard(library, option, entries, current, { compact, context, limitReached }) {
    const share = globalScope.SHARE_MODE === true;
    const article = element("article", `feature-choice-card option-library-card${entries.length ? " is-checked" : ""}`);
    article.dataset.libraryOption = libraryOptionId(library, option);
    const levelOk = Boolean(current.applies) && libraryLevelMet(option, current.level);
    const head = element("div", "feature-choice-card__heading option-library-card__heading");
    const input = libraryCheckbox(entries.length > 0, `選擇 ${option.name}`);
    input.dataset.libraryOptionCheck = libraryOptionId(library, option);
    input.disabled = share || (!entries.length && !levelOk);
    if (!entries.length && !levelOk) {
      article.classList.add("is-unavailable");
      article.setAttribute("aria-disabled", "true");
    }
    input.addEventListener("change", async () => {
      if (input.checked) {
        if (!addLibraryPick(library.id, option.n)) input.checked = false;
        return;
      }
      if (entries.length > 1) {
        const decision = await globalScope.AppDialog.requestDecision({
          title: `取消全部 ${entries.length} 次「${option.name}」？`, message: "每一次選擇的內容也會一併刪除。",
          actions: [{ label: "取消", value: false }, { label: "全部取消", intent: "danger", value: true }]
        });
        if (decision !== true) {
          input.checked = true;
          return;
        }
      }
      removeLibraryOption(library.id, option.n);
    });
    const check = element("label", "inline-check-label option-library-card__check");
    check.appendChild(input);
    const name = element(compact ? "button" : "strong", compact ? "option-library-card__toggle" : "option-library-card__name", option.name);
    head.append(check, name);
    if (option.repeatable) head.appendChild(libraryTag("可重複", "plain"));
    if (share) head.appendChild(element("span", "content-user-tag", globalScope.getContentSourceLabel?.("user") || "自創"));
    // 整張卡的狀態：先決條件（每一次一起）；只能選一次的選項，狀態也標在卡上。
    const cardStatus = entries.some(entry => entry.status === "prereq") ? "prereq"
      : !option.repeatable && entries[0] && LIBRARY_STATUS_TAGS[entries[0].status] ? entries[0].status : "";
    if (cardStatus) head.appendChild(libraryTag(LIBRARY_STATUS_TAGS[cardStatus]));
    if (option.repeatable && entries.length) head.appendChild(element("span", "option-library-card__times", compact ? `×${entries.length}` : `已選 ${entries.length} 次`));
    const prereqText = libraryPrereqText(library, option);
    if (prereqText) head.appendChild(element("span", "option-library-card__prereq", prereqText));
    article.appendChild(head);
    const body = element("div", "feature-choice-card__body option-library-card__body");
    // 角色卡也換成這一級的值（和跑團同一個替換：{星芒骰} → 1d6）；沒有值的名稱寫「—」。
    appendClassText(body, substituteUserText(option.text, getUserTextValues(context), context));
    libraryOptionExtraLines(library, option, context).forEach(([label, text]) => {
      const line = element("p", "user-grant-line option-library-card__line");
      line.append(element("strong", "", `${label}：`), document.createTextNode(text));
      body.appendChild(line);
    });
    article.appendChild(body);
    // 每一次的列：可以重複選的一律列；只能選一次的、有玩家選（給予法術）時也列（不寫「第 1 次」）。
    const hasPicks = spellPickGroups(option, {}).some(group => !group.hidden);
    let rows = null;
    if (entries.length && (option.repeatable || hasPicks)) {
      rows = element("div", "option-library-instances");
      entries.forEach(entry => rows.appendChild(libraryInstanceRow(library, option, entry)));
      article.appendChild(rows);
    }
    let tools = null;
    if (option.repeatable && entries.length && !share) {
      tools = element("div", "option-library-card__again");
      const again = element("button", "option-library-add option-library-add--small", "＋再選一次");
      again.type = "button";
      const reason = !levelOk ? `${option.prereq?.level || 0} 級起才能選擇` : limitReached ? `已達可選數量（${current.limit} 個）` : "";
      again.disabled = Boolean(reason);
      again.addEventListener("click", () => addLibraryPick(library.id, option.n));
      tools.appendChild(again);
      if (reason) tools.appendChild(element("span", "user-content-note", reason));
      article.appendChild(tools);
    }
    if (compact) {
      const parts = [body, rows, tools].filter(Boolean);
      parts.forEach(part => { part.hidden = true; });
      name.type = "button";
      name.setAttribute("aria-expanded", "false");
      const caret = element("span", "option-library-card__caret", "▸");
      caret.setAttribute("aria-hidden", "true");
      name.appendChild(caret);
      const toggle = () => {
        const open = body.hidden;
        parts.forEach(part => { part.hidden = !open; });
        name.setAttribute("aria-expanded", String(open));
        caret.textContent = open ? "▾" : "▸";
      };
      name.addEventListener("click", toggle);
      // 整列可以點（勾選框除外）。
      head.addEventListener("click", event => { if (!event.target.closest("input, button, label")) toggle(); });
    }
    return article;
  }
  // 一次的列：勾選框（取消就拿掉這一次）、「第 N 次」、狀態小標、備註格、給予法術的玩家選下拉。
  function libraryInstanceRow(library, option, entry) {
    const share = globalScope.SHARE_MODE === true;
    const row = element("div", "option-library-instance");
    row.dataset.libraryPick = entry.pickId;
    if (option.repeatable) {
      const holder = element("label", "inline-check-label option-library-instance__check");
      const input = libraryCheckbox(true, `第 ${entry.ordinal} 次「${option.name}」`);
      input.disabled = share;
      input.addEventListener("change", () => { if (!input.checked) removeLibraryPick(library.id, entry.pickId); });
      holder.append(input, element("span", "option-library-instance__ordinal", `第 ${entry.ordinal} 次`));
      row.appendChild(holder);
      if (LIBRARY_STATUS_TAGS[entry.status] && entry.status !== "prereq") row.appendChild(libraryTag(LIBRARY_STATUS_TAGS[entry.status]));
    }
    const picks = subclassPicks[entry.pickId] || {};
    if (option.repeatNote) {
      const id = `${entry.pickId}-note`;
      const field = element("label", "option-library-instance__note");
      field.htmlFor = id;
      const input = document.createElement("input");
      input.type = "text";
      input.id = id;
      input.maxLength = OPTION_LIBRARY_LIMITS.note;
      input.value = libraryNoteOf(entry.pickId);
      input.dataset.stateTransient = "true";
      input.autocomplete = "off";
      input.readOnly = share;
      const noteValue = () => input.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim().slice(0, OPTION_LIBRARY_LIMITS.note);
      // 打字時就存（照全站文字欄位）：只改值與排定自動存檔，不重畫（焦點不跳）；離開欄位時再重畫摘要、跑團與 PDF。
      input.addEventListener("input", () => {
        if (globalScope.SHARE_MODE === true) return;
        const picks = { ...(subclassPicks[entry.pickId] || {}) };
        if (noteValue()) picks.note = [noteValue()];
        else delete picks.note;
        if (Object.keys(picks).length) subclassPicks[entry.pickId] = picks;
        else delete subclassPicks[entry.pickId];
        globalScope.scheduleSaveAllFields?.();
      });
      input.addEventListener("change", () => setLibraryPickValue(entry.pickId, "note", noteValue()));
      field.append(element("span", "option-library-instance__label", option.repeatNote.label), input);
      row.appendChild(field);
    }
    spellPickGroups(option, picks).filter(group => !group.hidden).forEach(group => {
      const id = `${entry.pickId}-pick-${group.key}-1`;
      const field = element("label", "option-library-instance__pick");
      field.htmlFor = id;
      field.appendChild(element("span", "option-library-instance__label", `${group.label}：`));
      const select = document.createElement("select");
      select.id = id;
      select.dataset.stateTransient = "true";
      select.disabled = share;
      const value = Array.isArray(picks[group.key]) ? picks[group.key][0] || "" : "";
      select.appendChild(new Option("（請選擇）", ""));
      group.options.forEach(item => select.appendChild(new Option(item.label, item.value)));
      if (value && !group.options.some(item => item.value === value)) {
        select.appendChild(new Option(`${ABILITY_LABELS[value] || grantedSpellName(value) || value}${USER_PICK_STALE_SUFFIX.pick}`, value));
      }
      select.value = value;
      select.addEventListener("change", () => setLibraryPickValue(entry.pickId, group.key, select.value));
      field.appendChild(select);
      row.appendChild(field);
    });
    return row;
  }

  /** 角色能力視窗：角色身上掛職業、掛子職的庫（class-features-ui.js 建頁籤用）：[{ id, shortName, name, kind: class|subclass, classId }]，照建立先後。 */
  function getCharacterOptionLibraryTabs() {
    return activeLibraryStates().filter(item => ["class", "subclass"].includes(item.library.attach.kind))
      .map(item => ({ id: item.library.id, shortName: item.library.shortName, name: item.library.name, kind: item.library.attach.kind, classId: item.applies.classId }));
  }
  /** 種族頁、專長方框：掛在這個種族／專長上、角色符合的庫 ID。 */
  const getAttachedLibraryIds = (kind, id) => activeLibraryStates().filter(item => item.library.attach.kind === kind && item.library.attach.id === id).map(item => item.library.id);

  /** 種族頁（decorateRaceFeatures、index.html）與專長方框（feat-ui.js）接在後面的庫區塊；沒有時拿掉上一次畫的。 */
  function appendAttachedLibraries(container, kind, id, { compact = false } = {}) {
    if (!container || typeof document === "undefined") return;
    container.querySelectorAll(":scope > .option-library-attached").forEach(item => item.remove());
    getAttachedLibraryIds(kind, id).forEach(libraryId => {
      const block = element("div", "option-library-attached");
      renderOptionLibraryBlock(block, libraryId, { compact, heading: compact ? "h4" : "h3" });
      container.appendChild(block);
    });
  }

  /** 角色卡的提醒（class-features-ui.js 的 updateClassFeatureChoiceReminder 讀）：[{ libraryId, kind, message }]。 */
  function getOptionLibraryIssues() {
    const issues = [];
    activeLibraryStates().forEach(item => {
      const { library } = item;
      const base = { libraryId: library.id, kind: library.attach.kind };
      const missing = item.entries.filter(entry => entry.status === "missing").length;
      if (missing) issues.push({ ...base, message: `${library.name}：有 ${missing} 個已勾選的選項已從選項庫刪除，請取消勾選。` });
      if (item.entries.some(entry => entry.status === "over")) issues.push({ ...base, message: `${library.name}：已勾選 ${item.counted} 項，超過目前可選的 ${item.limit} 項，請取消 ${item.counted - item.limit} 項。` });
      [...new Set(item.entries.filter(entry => entry.status === "norepeat").map(entry => entry.option.name))]
        .forEach(name => issues.push({ ...base, message: `${library.name}：「${name}」已改為不可重複，第 2 次起的選擇不會生效，請取消。` }));
      const room = item.limit - item.counted;
      // 還有等級夠、沒勾過（或可以重複選）的選項才提醒「還可以再選」。
      const selectable = library.options.some(option => libraryLevelMet(option, item.level) && (option.repeatable || !item.entries.some(entry => entry.n === option.n)));
      if (room > 0 && selectable) issues.push({ ...base, message: `${library.name}：還可以再選 ${room} 項。` });
    });
    const unknown = Object.keys(libraryPicks).filter(libraryId => libraryPicks[libraryId].length && !optionLibraryById(libraryId)).length;
    if (unknown) issues.push({ libraryId: "", kind: "", message: `這個角色使用了 ${unknown} 組這台裝置上沒有的選項庫，相關選項在找回之前不會生效。如需找回，請在「自創房規資料庫」用「從 JSON 檔加入」，加入當初匯出的備份檔。` });
    return issues;
  }

  /** 效果來源（character-rules.js 的 getActiveEffectSources() 讀）：生效的選項的給予（同一個選項重複選只算一次），kind: option。 */
  function getActiveOptionLibraryEffectSources({ includeStates = false } = {}) {
    return effectiveLibraryOptions().flatMap(({ library, option, classId }) => {
      const source = { kind: "option", id: libraryOptionId(library, option), label: option.name, ...(classId ? { classId } : {}) };
      const sources = includeStates ? stateEffectSources(option, source) : [];
      if (option.grants) sources.push({ source, effects: resolveGrants(option.grants, {}), picks: {}, masteries: [] });
      return sources;
    });
  }

  /** PDF：生效的選項，每個庫一行 [{ name, picks: ["灼熱烙印（火焰箭）", "堅守 ×2"] }]。 */
  function getActiveOptionLibraryLines() {
    return activeLibraryStates().filter(item => item.effective.length).map(item => ({ name: item.library.name, picks: libraryPickNames(item.effective) }));
  }

  /** 跑團提示（接在自訂魔能祈喚後面）：{ label, detail, group? }。 */
  function getOptionLibraryHintEntries(panel) {
    return effectiveLibraryOptions().filter(({ option }) => matchingStateHint(option.hint, panel)).map(({ library, option }) => {
      const context = libraryNameContext(library);
      const text = substituteUserText(option.summary || option.text, getUserTextValues(context), context);
      const detail = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");
      return { label: option.name, detail, ...(option.hint.group ? { group: option.hint.group } : {}) };
    });
  }

  /**
   * 動作分頁的按鈕（action-panel.js 接在自訂魔能祈喚後面）：生效的選項的 actions（重複選只出現一次），key 是 <選項 ID>-a<n>；
   * 扣資源的帶 resourceKey／resourceCost（照「使用能力」的確認視窗）。
   */
  function getOptionLibraryActionEntries(mode) {
    return effectiveLibraryOptions().flatMap(({ library, option }) => (option.actions || []).filter(action => action.mode === mode).map(action => {
      const target = action.cost ? librarySpendTarget(library) : null;
      return { key: `${libraryOptionId(library, option)}-a${action.n}`, label: action.label, source: library.name,
        description: libraryPlainText(library, option), userContent: true, userText: option.text, dice: action.dice || "",
        ...(action.resolution ? { resolution: copyState(action.resolution) } : {}),
        userLibraryOption: libraryOptionId(library, option), dynamic: true,
        ...(target ? { resourceKey: target.key, resourceCost: action.cost } : {}) };
    }));
  }
  // 說明的純文字（名稱換成文字）。
  const libraryPlainText = (library, option) => textBlocks(describeUserText(option.text, libraryNameContext(library)))
    .filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("\n");

  // 選項 ID（<庫 ID>-o<n>）的數值填空名稱（跑團按鈕的說明與骰式）；找不到時 null。
  function libraryContextForOptionId(optionId) {
    const match = LIBRARY_OPTION_ID_PATTERN.exec(String(optionId || ""));
    const library = match ? optionLibraryById(match[1]) : null;
    return library ? libraryNameContext(library) : null;
  }
  /** 選項說明在跑團的數值填空（tabletop-actions.js 畫按鈕說明時用）：選項 ID → { text, context }。 */
  function getLibraryOptionTabletopText(optionId) {
    const match = LIBRARY_OPTION_ID_PATTERN.exec(String(optionId || ""));
    const library = match ? optionLibraryById(match[1]) : null;
    const option = library?.options.find(item => item.n === Number(match[2]));
    if (!option) return null;
    const context = libraryNameContext(library);
    return { name: option.name, text: substituteUserText(option.text, getUserTextValues(context), context), context };
  }

  /**
   * 跑團的庫區塊（tabletop-actions.js 讀；panel 是 actions 或 spells）：[{ id, name, resource: { key, label } | null,
   *   cards: [{ pickId, optionId, name, note, text（數值填好）, cost, dice（目前的骰式）, diceTemplate, missingTarget, resourceKey, resourceLabel, points }] }]。
   */
  function getOptionLibraryTabletopBlocks(panel = "actions") {
    return activeLibraryStates().filter(item => panel === "actions" || item.library.panels?.includes("spells")).map(item => {
      const { library } = item;
      const context = libraryNameContext(library);
      const values = getUserTextValues(context);
      const target = librarySpendTarget(library);
      const own = library.resource ? { key: `${library.id}-r`, label: library.resource.label } : null;
      const shown = target || own;
      return { id: library.id, name: library.name, resource: shown ? { key: shown.key, label: shown.label } : null,
        cards: item.effective.map(entry => {
          const option = entry.option;
          const sameOption = item.effective.filter(other => other.n === entry.n);
          const note = libraryNoteOf(entry.pickId) || (sameOption.length > 1 ? `第 ${sameOption.indexOf(entry) + 1} 次` : "");
          return { pickId: entry.pickId, optionId: libraryOptionId(library, option), name: option.name, note,
            text: substituteUserText(option.summary || option.text, values, context),
            cost: option.use?.cost && target ? option.use.cost : 0, dice: option.use?.dice ? resolveLibraryDice(library, option.use.dice, context) : "",
            diceTemplate: option.use?.dice || "", missingTarget: Boolean(option.use?.cost && !target),
            ...(option.use?.resolution ? { resolution: copyState(option.use.resolution) } : {}),
            resourceKey: target?.key || "", resourceLabel: target?.label || "", points: target?.points === true };
        }) };
    });
  }

  // 換職業時的記憶（class-features-ui.js 的職業選項記憶）：掛這個職業或它的子職的庫的勾選 { 庫 ID: [選取 ID…] }。
  function getClassLibraryPicksFor(classId) {
    const libraries = {};
    (session.state.optionLibraries || []).filter(library => ["class", "subclass"].includes(library.attach.kind) && libraryAttachInfo(library).classId === classId)
      .forEach(library => { if (libraryPicks[library.id]?.length) libraries[library.id] = [...libraryPicks[library.id]]; });
    return libraries;
  }
  function setClassLibraryPicksFor(classId, value) {
    (session.state.optionLibraries || []).filter(library => ["class", "subclass"].includes(library.attach.kind) && libraryAttachInfo(library).classId === classId)
      .forEach(library => { delete libraryPicks[library.id]; });
    if (isPlainObject(value)) Object.entries(value).forEach(([libraryId, list]) => {
      const library = optionLibraryById(libraryId);
      if (!library || libraryAttachInfo(library).classId !== classId || !Array.isArray(list)) return;
      libraryPicks[libraryId] = [...new Set(list.filter(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId))].slice(0, OPTION_LIBRARY_LIMITS.picksMax);
    });
    libraryStateCache = null;
    invalidateGrants();
  }

  // ── 選項庫：編輯視窗（「自創房規資料庫」總覽的選項庫組進來；入口只在總覽，21.6） ──

  // 角色能力視窗現有的頁籤與分頁名稱（簡稱不能重複）。
  const RESERVED_LIBRARY_TAB_NAMES = Object.freeze(["職業", "特性", "魔祈", "超魔", "背景", "種族", "子職"]);
  const libraryPickCount = library => (libraryPicks[library.id] || []).length;

  async function commitOptionLibrary(library, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.optionLibraries.some(work => work.id === library.id
        && stableJson(work) !== stableJson(library))) return { fail: { reason: "stale" } };
      const list = current.optionLibraries || [];
      const exists = list.some(item => item.id === library.id);
      const optionLibraries = remove ? list.filter(item => item.id !== library.id)
        : exists ? list.map(item => item.id === library.id ? library : item) : [...list, library];
      if (!remove && !exists && optionLibraries.length > ADD_LIMITS.optionLibraries) {
        return { fail: { reason: "limit", kind: "optionLibraries", limit: ADD_LIMITS.optionLibraries, over: optionLibraries.length - ADD_LIMITS.optionLibraries } };
      }
      return { next: { ...current, optionLibraries } };
    }, { expectedRevision });
    if (result.ok) {
      afterLibraryChange();
      refreshSheet();
    }
    return result;
  }
  function optionLibraryWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創選項庫已達上限（${ADD_LIMITS.optionLibraries} 組），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }
  async function confirmOptionLibraryDelete(library, trigger) {
    const count = libraryPickCount(library);
    const message = [count ? `目前角色已勾選 ${count} 個「${library.name}」的選項，刪除後會一併取消勾選。` : "",
      DELETE_RESTORE_TEXT].filter(Boolean).join("\n\n");
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除選項庫「${library.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 掛在哪裡的對象：[{ value, label, user? }]（自創的收在最後一組）。
  function libraryAttachTargets(kind) {
    if (kind === "class") return libraryClassIds().map(id => ({ value: id, label: classLabel(id), user: isUserClassId(id) }));
    if (kind === "subclass") {
      return libraryClassIds().flatMap(classId => (globalScope.getClassRules?.(classId)?.subclasses || [])
        .map(item => ({ value: item.id, label: `${item.name}（${classLabel(classId)}）`, user: isUserSubclassId(item.id) })));
    }
    if (kind === "feat") {
      const builtin = Object.entries(globalScope.getAllFeatRules?.() || {}).filter(([, rules]) => rules?.source !== "user").map(([id]) => ({ value: id, label: id }));
      return [...builtin, ...session.state.feats.map(feat => ({ value: feat.id, label: feat.name, user: true }))];
    }
    const races = Object.entries(globalScope.getAllRaceRules?.() || {}).filter(([, rules]) => rules?.source !== "user").map(([id, rules]) => ({ value: id, label: rules.name }));
    return [...races, ...(session.state.races || []).map(race => ({ value: race.id, label: race.name, user: true }))];
  }
  const LIBRARY_ATTACH_GROUPS = Object.freeze({ class: "class", subclass: "subclass", feat: "feat", race: "race" });
  // 「掛在哪裡」下面的說明（換種類時換字）。
  function libraryAttachNote(kind, targetLabel, shortName) {
    const tab = shortName || "簡稱";
    if (kind === "class") return `角色是${targetLabel || "這個職業"}時，「角色能力」視窗會多一個「${tab}」頁籤。可選數量依${targetLabel || "該職業"}等級而定。`;
    if (kind === "subclass") return `角色選擇這個子職時，「角色能力」視窗的「特性」頁會多一個「${tab}」分頁。可選數量依所屬職業的等級而定。`;
    if (kind === "feat") return "角色擁有這個專長時，數值頁的專長欄位中會新增這個選項庫的區塊。可選數量是固定的。";
    return "角色是這個種族時，「種族」頁的特質下面會新增這個選項庫的區塊。可選數量依角色等級而定。";
  }

  /**
   * 選項庫的編輯視窗（libraryId 省略為新增）；回傳 "saved"、"deleted" 或 false（取消）。
   * 由上到下：基本（名稱、簡稱、介紹）、掛在哪裡、能選幾個（等級表）、次數資源、使用與跑團、選項清單。
   */
  async function openOptionLibraryEditor(libraryId = null, trigger = null) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = libraryId ? optionLibraryById(libraryId) : null;
    if (libraryId && !existing) return false;
    if (!existing && (session.state.optionLibraries || []).length >= ADD_LIMITS.optionLibraries) return false;
    const draft = existing ? copyState(existing) : { name: "", shortName: "", attach: { kind: "class", id: "warlock" }, picks: [{ level: 1, value: 1 }], optionSeq: 0, options: [] };
    const base = existing ? copyState(existing) : null;
    const libraryKey = existing?.id || createWorkId("user-ol-", new Set((session.state.optionLibraries || []).map(item => item.id)));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    const fields = {};

    const content = element("div", "user-content-form option-library-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "說明文字僅供閱讀，網站不會自動計算。需要角色卡自動套用的效果，請在各選項的「給予」或「給予法術」中設定。"));

    // ── 基本 ──
    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-ol-name", draft.name, OPTION_LIBRARY_LIMITS.name + nameAllowance);
    const nameField = labeled("名稱", fields.name, counter(fields.name, () => OPTION_LIBRARY_LIMITS.name + nameAllowance).output);
    nameField.appendChild(element("p", "user-content-note", "名稱不能與其他選項庫或「魔能祈喚」「超魔法」相同。"));
    fields.shortName = textInput("user-ol-short", draft.shortName, OPTION_LIBRARY_LIMITS.shortName);
    fields.shortName.classList.add("option-library-form__short");
    const shortField = labeled("簡稱", fields.shortName, counter(fields.shortName, () => OPTION_LIBRARY_LIMITS.shortName).output);
    const tabPreview = element("span", "option-library-tab-preview");
    const shortNote = element("p", "user-content-note option-library-form__tab-note");
    shortNote.append(document.createTextNode("頁籤 "), tabPreview);
    shortField.appendChild(shortNote);
    fields.intro = textInput("user-ol-intro", draft.intro || "", OPTION_LIBRARY_LIMITS.intro, { multiline: true });
    const introField = labeled("介紹（選填）", fields.intro, counter(fields.intro, () => OPTION_LIBRARY_LIMITS.intro).output);
    introField.appendChild(element("p", "user-content-note", "可以換行。網站無法自動檢查的規則（例如「每回合限用一次」），請寫在這裡。"));
    // 名稱與簡稱同一列（名稱撐滿、簡稱窄欄）。
    const nameRow = element("div", "option-library-form__name-row");
    nameRow.append(nameField, shortField);
    content.append(nameRow, englishNameField(fields, draft), introField);

    // ── 掛在哪裡 ──
    const attachBox = element("fieldset", "user-content-box user-content-compact option-library-form__attach");
    attachBox.appendChild(element("legend", "", "掛在哪裡"));
    const knownAttach = ["class", "subclass", "feat", "race"].includes(draft.attach.kind);
    let attachKind = knownAttach ? draft.attach.kind : "class";
    const segment = element("div", "option-library-segment");
    segment.setAttribute("role", "group");
    segment.setAttribute("aria-label", "掛的種類");
    const attachButtons = Object.entries(OPTION_LIBRARY_ATTACH_LABELS).map(([kind, text]) => {
      const button = element("button", "option-library-segment__button", text);
      button.type = "button";
      button.dataset.attachKind = kind;
      segment.appendChild(button);
      return button;
    });
    const targetLabel = element("label", "user-content-line__label");
    fields.target = document.createElement("select");
    fields.target.id = "user-ol-target";
    fields.target.dataset.stateTransient = "true";
    targetLabel.htmlFor = fields.target.id;
    attachFieldMessage(fields.target);
    const targetLine = element("div", "user-content-line");
    const targetBody = element("div", "user-content-line__body");
    targetBody.appendChild(fields.target);
    if (fieldMessages.get(fields.target)) targetBody.appendChild(fieldMessages.get(fields.target));
    targetLine.append(targetLabel, targetBody);
    const attachNote = element("p", "user-content-note");
    attachBox.appendChild(segment);
    if (existing && knownAttach) {
      attachButtons.forEach(button => { button.disabled = button.dataset.attachKind !== attachKind; });
      attachBox.appendChild(element("p", "user-content-note option-library-form__locked", "🔒 選項庫建立後無法更改種類，但可以改掛到其他對象。"));
    }
    attachBox.append(targetLine, attachNote, element("p", "user-content-note", "選項庫無法掛在背景上。"));
    content.appendChild(attachBox);
    function fillTargets(kind, value) {
      fields.target.replaceChildren();
      const entries = libraryAttachTargets(kind);
      entries.filter(entry => !entry.user).forEach(entry => fields.target.appendChild(new Option(entry.label, entry.value)));
      const users = entries.filter(entry => entry.user);
      if (users.length) globalScope.appendUserGroupedOptions?.(fields.target, users, LIBRARY_ATTACH_GROUPS[kind]);
      if (value && !entries.some(entry => entry.value === value)) {
        const missing = new Option(`找不到的${OPTION_LIBRARY_ATTACH_LABELS[kind]}`, value);
        missing.dataset.missingTarget = "true";
        fields.target.appendChild(missing);
      }
      fields.target.value = value && Array.from(fields.target.options).some(option => option.value === value) ? value : fields.target.options[0]?.value || "";
    }
    const currentAttach = () => ({ kind: attachKind, id: fields.target.value });
    const libraryStateChoices = () => [["內建狀態", builtinStateChoices(libraryAttachInfo({ attach: currentAttach() }).classId)]];
    // 等級的說法：掛職業、子職是「契術師等級」，掛專長、種族是「角色等級」。
    const levelWord = () => {
      if (attachKind !== "class" && attachKind !== "subclass") return "角色等級";
      const classId = libraryAttachInfo({ attach: currentAttach() }).classId;
      return classId ? `${classLabel(classId)}等級` : "職業等級";
    };
    function syncAttach() {
      attachButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.attachKind === attachKind)));
      targetLabel.textContent = OPTION_LIBRARY_ATTACH_LABELS[attachKind];
      attachNote.textContent = libraryAttachNote(attachKind, fields.target.selectedOptions[0]?.text || "", fields.shortName.value.trim());
      tabPreview.textContent = fields.shortName.value.trim() || "—";
      syncPicksMode();
      syncResource();
      syncSpend();
      optionRows.forEach(row => {
        row.onContextChange();
        row.hintEditor.syncStates();
        row.stateGrantEditor.sync();
      });
    }
    attachButtons.forEach(button => button.addEventListener("click", () => {
      if (button.disabled || button.dataset.attachKind === attachKind) return;
      attachKind = button.dataset.attachKind;
      fillTargets(attachKind, "");
      syncAttach();
    }));
    fields.target.addEventListener("change", syncAttach);
    fields.shortName.addEventListener("input", syncAttach);

    // ── 能選幾個（等級表）──
    const picksBox = element("fieldset", "user-content-box user-content-compact option-library-form__picks");
    picksBox.appendChild(element("legend", "", "能選幾個"));
    const fixedPicks = numberInput("user-ol-picks-fixed", Number.isInteger(draft.picks) ? draft.picks : 1, 1, OPTION_LIBRARY_LIMITS.picksMax);
    const fixedLine = element("p", "option-library-form__fixed");
    fixedLine.append(document.createTextNode("角色能選 "), fixedPicks, document.createTextNode(` 個（1～${OPTION_LIBRARY_LIMITS.picksMax}）`));
    const tableHelp = element("p", "user-content-note", "只需填寫數量有變化的等級，其他等級會沿用上一列。角色等級低於第一列時無法選擇。");
    const tableWrap = element("div", "option-library-table-wrap");
    const tableGrid = element("table", "option-library-table");
    tableWrap.appendChild(tableGrid);
    const tableTools = element("div", "option-library-form__table-tools");
    const addRowButton = element("button", "option-library-add", "＋新增一列");
    addRowButton.type = "button";
    const addColumnButton = element("button", "option-library-add", "＋新增一欄");
    addColumnButton.type = "button";
    const columnCount = element("small", "", "");
    addColumnButton.appendChild(columnCount);
    tableTools.append(addRowButton, addColumnButton);
    const columnList = element("div", "option-library-columns");
    const carryNote = element("p", "user-content-note", "空白格會沿用上一列的值（以灰字顯示）。");
    picksBox.append(fixedLine, tableHelp, tableWrap, carryNote, tableTools, columnList);
    content.appendChild(picksBox);
    let tableSeq = Math.max(draft.tableSeq || 0, ...(draft.table || []).map(column => column.n));
    let tableColumns = [];
    let tableRows = [];
    const levelOptions = Array.from({ length: MAX_LEVEL }, (_, index) => [String(index + 1), `${index + 1} 級`]);
    // 一欄的格子在第幾列：列物件上的 cells（Map 欄號 → input）。
    function makeCell(row, column, value = "") {
      const input = textInput(`user-ol-cell-${nextIndex()}`, value, 6, { truncate: false });
      input.spellcheck = false;
      input.classList.add("option-library-table__cell");
      input.addEventListener("input", () => { syncTableCarry(); syncColumnHints(); });
      row.cells.set(column.n, input);
      return input;
    }
    function addTableRow(level = "", picks = "", values = {}, focus = false) {
      const row = { level: selectInput(`user-ol-row-level-${nextIndex()}`, levelOptions, String(level || "")), picks: numberInput(`user-ol-row-picks-${nextIndex()}`, picks, 0, OPTION_LIBRARY_LIMITS.picksMax), cells: new Map() };
      if (!level) row.level.value = String(Math.min(MAX_LEVEL, (Math.max(0, ...tableRows.map(item => Number(item.level.value))) || 0) + 1));
      row.picks.value = picks === "" ? "" : String(picks);
      row.picks.classList.add("option-library-table__picks");
      row.level.setAttribute("aria-label", "等級");
      row.picks.setAttribute("aria-label", "能選幾個");
      tableColumns.forEach(column => makeCell(row, column, values[column.n] ?? ""));
      row.remove = element("button", "user-content-icon-button option-library-table__remove", "✕");
      row.remove.type = "button";
      row.remove.setAttribute("aria-label", "刪除這一列");
      row.remove.addEventListener("click", () => {
        tableRows = tableRows.filter(item => item !== row);
        renderTable();
        addRowButton.focus();
      });
      [row.level, row.picks].forEach(input => input.addEventListener("input", syncTableCarry));
      row.level.addEventListener("change", () => { sortRows(); renderTable(); });
      tableRows.push(row);
      sortRows();
      renderTable();
      if (focus) row.picks.focus();
      return row;
    }
    const sortRows = () => { tableRows.sort((a, b) => Number(a.level.value) - Number(b.level.value)); };
    function addTableColumn(column = null, focus = false) {
      const value = column || { n: ++tableSeq, label: "", values: [] };
      const entry = { n: value.n, extras: extrasOf(column, ["n", "label", "kind", "values"]) };
      entry.label = textInput(`user-ol-column-${nextIndex()}`, value.label, SUBCLASS_LIMITS.tableLabel);
      entry.label.placeholder = "欄名，例如 星芒骰";
      entry.labelCounter = counter(entry.label, () => SUBCLASS_LIMITS.tableLabel);
      entry.kindText = element("span", "user-content-note option-library-columns__kind");
      entry.remove = element("button", "user-content-delete option-library-columns__remove", "刪除這欄");
      entry.remove.type = "button";
      entry.wrap = element("div", "option-library-columns__item");
      const field = labeled("欄名", entry.label, entry.labelCounter.output);
      entry.hint = element("p", "user-content-note", "");
      entry.wrap.append(field, entry.kindText, entry.hint, entry.remove);
      entry.label.addEventListener("input", () => { renderTableHead(); syncColumnHints(); optionRows.forEach(row => row.onContextChange()); syncSpend(); });
      entry.remove.addEventListener("click", () => {
        tableColumns = tableColumns.filter(item => item !== entry);
        tableRows.forEach(row => row.cells.delete(entry.n));
        entry.wrap.remove();
        renderTable();
        addColumnButton.focus();
      });
      tableColumns.push(entry);
      tableRows.forEach(row => makeCell(row, entry, (value.values || []).find(item => item.level === Number(row.level.value))?.value ?? ""));
      columnList.appendChild(entry.wrap);
      renderTable();
      if (focus) entry.label.focus();
    }
    function renderTableHead() {
      const head = document.createElement("thead");
      const row = document.createElement("tr");
      row.append(element("th", "option-library-table__sticky", levelWord()),
        element("th", "", "能選幾個"));
      tableColumns.forEach((column, index) => row.appendChild(element("th", "", column.label.value.trim() || `欄 ${index + 1}`)));
      row.appendChild(element("th", "", ""));
      head.appendChild(row);
      tableGrid.querySelector("thead")?.remove();
      tableGrid.prepend(head);
    }
    function renderTable() {
      tableGrid.replaceChildren();
      renderTableHead();
      const body = document.createElement("tbody");
      tableRows.forEach(row => {
        const tr = document.createElement("tr");
        const levelCell = element("td", "option-library-table__sticky");
        levelCell.appendChild(row.level);
        const picksCell = document.createElement("td");
        picksCell.appendChild(row.picks);
        tr.append(levelCell, picksCell);
        tableColumns.forEach(column => {
          const td = document.createElement("td");
          td.appendChild(row.cells.get(column.n) || makeCell(row, column));
          tr.appendChild(td);
        });
        const removeCell = document.createElement("td");
        removeCell.appendChild(row.remove);
        row.remove.disabled = tableRows.length <= 1;
        tr.appendChild(removeCell);
        body.appendChild(tr);
      });
      tableGrid.appendChild(body);
      columnCount.textContent = ` ${tableColumns.length}／${SUBCLASS_LIMITS.tableColumns}`;
      addColumnButton.disabled = tableColumns.length >= SUBCLASS_LIMITS.tableColumns;
      addRowButton.disabled = tableRows.length >= OPTION_LIBRARY_LIMITS.picksRows;
      syncTableCarry();
      syncColumnHints();
      syncSpend();
      optionRows.forEach(row => row.onContextChange());
    }
    // 空格的灰字：沿用的值（前面都沒填是「—」）。
    function syncTableCarry() {
      let carried = "";
      tableRows.forEach(row => {
        if (row.picks.value.trim()) carried = row.picks.value.trim();
        row.picks.placeholder = row.picks.value.trim() ? "" : carried || "—";
      });
      tableColumns.forEach(column => {
        let previous = "";
        tableRows.forEach(row => {
          const input = row.cells.get(column.n);
          if (!input) return;
          const raw = tableCellFromInput(input.value);
          if (raw !== "" && raw !== null) previous = String(raw);
          input.placeholder = input.value.trim() ? "" : previous || "—";
          input.setAttribute("aria-label", `${column.label.value.trim() || "欄"} ${row.level.value} 級`);
        });
      });
    }
    // 欄的種類（照填的值判斷）與用法提示。
    function syncColumnHints() {
      syncResource();
      tableColumns.forEach(column => {
        const cells = tableRows.map(row => tableCellFromInput(row.cells.get(column.n)?.value || "")).filter(raw => raw !== "");
        const parsed = cells.map(raw => raw === null ? null : parseTableCell(raw));
        const kind = parsed.length && parsed.every(Boolean) ? tableColumnKind(parsed) : null;
        const mixed = parsed.length > 1 && parsed.every(Boolean) && !kind;
        column.kindText.textContent = mixed ? "這一欄同時有數字和骰子，請統一格式。"
          : `種類：${kind === "number" ? "數字" : kind === "die" ? "骰子" : kind === "dice" ? "多顆骰" : "數字、骰子或多顆骰"}（依填寫的值自動判斷）`;
        column.kindText.classList.toggle("option-library-columns__kind--error", mixed);
        const label = column.label.value.trim();
        column.hint.textContent = label ? `在說明或骰式中輸入 {${label}}，會自動換成這一欄的值。` : "在說明或骰式中輸入 {欄名}，會自動換成這一欄的值。";
      });
    }
    // 寬鬆讀等級欄（名稱提示、骰式預覽、資源的下拉用）：欄名與種類都對的欄。
    function editorTable() {
      const labels = new Set();
      return tableColumns.map(column => {
        const label = column.label.value.trim();
        const values = tableRows.map(row => ({ level: Number(row.level.value), raw: tableCellFromInput(row.cells.get(column.n)?.value || "") })).filter(cell => cell.raw !== "");
        if (tableLabelProblem(label) || !values.length || values.some(cell => cell.raw === null) || labels.has(label)) return null;
        const parsed = values.map(cell => parseTableCell(cell.raw));
        const kind = parsed.every(Boolean) ? tableColumnKind(parsed) : null;
        labels.add(label);
        return kind ? { n: column.n, label, kind, values: values.map(cell => ({ level: cell.level, value: cell.raw })) } : null;
      }).filter(Boolean);
    }
    function syncPicksMode() {
      const feat = attachKind === "feat";
      fixedLine.hidden = !feat;
      [tableHelp, tableWrap, carryNote, tableTools, columnList].forEach(node => { node.hidden = feat; });
      if (!feat) renderTableHead();
    }
    addRowButton.addEventListener("click", () => addTableRow("", "", {}, true));
    addColumnButton.addEventListener("click", () => addTableColumn(null, true));

    // ── 次數資源 ──
    const resourceBox = element("fieldset", "user-content-box user-content-compact option-library-form__resource");
    resourceBox.appendChild(element("legend", "", "次數資源（選填）"));
    const resource0 = draft.resource || null;
    const hasResource = choice("checkbox", { id: "user-ol-resource-on", checked: Boolean(resource0), text: "這個庫有次數資源" });
    fields.resourceLabel = textInput("user-ol-resource-label", resource0?.label || "", OPTION_LIBRARY_LIMITS.resourceLabel);
    const resourceLabelField = labeled("名稱", fields.resourceLabel, counter(fields.resourceLabel, () => OPTION_LIBRARY_LIMITS.resourceLabel).output);
    const usesName = "user-ol-resource-uses";
    const uses0 = resource0?.uses || { kind: "fixed", count: 2 };
    const fixedCount = numberInput("user-ol-resource-count", uses0.kind === "fixed" ? uses0.count : 2, 1, RESOURCE_MAX_USES);
    fixedCount.setAttribute("aria-label", "固定次數");
    const abilitySelect = selectInput("user-ol-resource-ability", ABILITIES, uses0.kind === "ability" ? uses0.ability : "cha");
    abilitySelect.setAttribute("aria-label", "屬性");
    const columnSelect = selectInput("user-ol-resource-column", [], "");
    columnSelect.setAttribute("aria-label", "等級表的數字欄");
    const usesChoices = [
      choice("radio", { name: usesName, id: `${usesName}-fixed`, value: "fixed", checked: uses0.kind === "fixed", text: "固定", extra: [fixedCount, "次"] }),
      choice("radio", { name: usesName, id: `${usesName}-proficiency`, value: "proficiency", checked: uses0.kind === "proficiency", text: "熟練加值" }),
      choice("radio", { name: usesName, id: `${usesName}-ability`, value: "ability", checked: uses0.kind === "ability", text: "屬性調整值", extra: [abilitySelect, "（至少 1）"] }),
      choice("radio", { name: usesName, id: `${usesName}-table`, value: "table", checked: uses0.kind === "table", text: "照等級表", extra: [columnSelect] }),
      ...combinedUsesKinds.map(([kind, label]) => choice("radio", { name: usesName, id: `${usesName}-${kind}`, value: kind, checked: uses0.kind === kind, text: label }))
    ];
    const usesWrap = element("div", "user-content-ticks user-content-ticks--stack");
    usesChoices.forEach(item => usesWrap.appendChild(item.row));
    attachFieldMessage(usesChoices[3].input);
    const usesLine = compactLine("次數", usesWrap, fieldMessages.get(usesChoices[3].input));
    const recoverKey0 = resource0 ? libraryRecoverKey(resource0) : "all";
    fields.shortRest = selectInput("user-ol-resource-short", [["all", "全部恢復"], ["1", "恢復 1 次"], ["0", "不恢復"]],
      resource0 ? String(resource0.recover.short) : "all");
    fields.longRest = selectInput("user-ol-resource-long", [["all", "全部恢復"], ["none", "不恢復"]], recoverKey0 === "none" ? "none" : "all");
    fields.shortRest.setAttribute("aria-label", "短休");
    fields.longRest.setAttribute("aria-label", "長休");
    const recoverLine = compactLine("短休", fields.shortRest, element("span", "user-content-line__label option-library-form__long-label", "長休"), fields.longRest);
    const pool = choice("checkbox", { id: "user-ol-resource-pool", checked: resource0?.pool === true, text: "改成點數池：跑團時顯示剩餘點數，每次使用可以扣 1～5 點。" });
    const resourceFields = element("div", "user-content-resource-fields");
    const combined = createCombinedUsesEditor("user-ol-resource-combined", uses0, editorTable, () => attachKind === "feat");
    resourceFields.append(resourceLabelField, usesLine.line, combined.box, recoverLine.line, pool.row);
    resourceBox.append(hasResource.row, resourceFields);
    content.appendChild(resourceBox);
    function syncResource() {
      resourceFields.hidden = !hasResource.input.checked;
      combined.sync(usesChoices.find(choice => choice.input.checked)?.input.value, attachKind === "class" || attachKind === "subclass");
      combined.syncColumns();
      const numberColumns = editorTable().filter(column => column.kind === "number");
      const selected = columnSelect.value || (uses0.kind === "table" ? String(uses0.column) : "");
      columnSelect.replaceChildren(...(numberColumns.length ? numberColumns.map(column => new Option(column.label, String(column.n))) : [new Option("（沒有數字欄）", "")]));
      columnSelect.value = numberColumns.some(column => String(column.n) === selected) ? selected : columnSelect.options[0]?.value || "";
      usesChoices[3].input.disabled = !numberColumns.length;
      if (fields.longRest.value === "none") {
        fields.shortRest.value = "0";
        fields.shortRest.disabled = true;
      } else fields.shortRest.disabled = false;
    }
    [hasResource.input, fields.longRest, ...usesChoices.map(choice => choice.input)].forEach(input => input.addEventListener("change", () => { syncResource(); syncSpend(); }));
    fields.resourceLabel.addEventListener("input", syncSpend);

    // ── 使用與跑團 ──
    const useBox = element("fieldset", "user-content-box user-content-compact option-library-form__use");
    useBox.appendChild(element("legend", "", "使用與跑團"));
    const spendName = "user-ol-spend";
    const spend0 = draft.spend || null;
    const classResourceSelect = selectInput("user-ol-spend-class", [], spend0?.from === "class" ? spend0.key : "");
    classResourceSelect.setAttribute("aria-label", "職業資源");
    const featureResourceSelect = selectInput("user-ol-spend-feature", [], spend0?.from === "feature" ? String(spend0.n) : "");
    featureResourceSelect.setAttribute("aria-label", "子職能力");
    const spendChoices = {
      none: choice("radio", { name: spendName, id: `${spendName}-none`, value: "none", checked: !spend0, text: "不扣" }),
      library: choice("radio", { name: spendName, id: `${spendName}-library`, value: "library", checked: spend0?.from === "library", text: "這個庫的次數資源" }),
      class: choice("radio", { name: spendName, id: `${spendName}-class`, value: "class", checked: spend0?.from === "class", text: "職業資源", extra: [classResourceSelect] }),
      feature: choice("radio", { name: spendName, id: `${spendName}-feature`, value: "feature", checked: spend0?.from === "feature", text: "子職能力的資源", extra: [featureResourceSelect] })
    };
    const spendReasons = {};
    const spendWrap = element("div", "user-content-ticks user-content-ticks--stack");
    Object.entries(spendChoices).forEach(([key, item]) => {
      spendReasons[key] = element("span", "user-content-note option-library-form__why");
      item.row.appendChild(spendReasons[key]);
      spendWrap.appendChild(item.row);
    });
    attachFieldMessage(spendChoices.library.input);
    const spendTitle = element("p", "option-library-form__subtitle", "「使用」扣哪個資源");
    const spendMessage = fieldMessages.get(spendChoices.library.input);
    const spendNote = element("p", "user-content-note", "每個選項要扣幾點，請在各選項的「使用」中設定。");
    const panelsTitle = element("p", "option-library-form__subtitle", "跑團");
    const panelsNote = element("p", "user-content-note");
    const alsoSpells = choice("checkbox", { id: "user-ol-panels-spells", checked: Boolean(draft.panels?.includes("spells")), text: "也放在法術頁（像超魔法區）" });
    useBox.append(spendTitle, spendWrap, ...(spendMessage ? [spendMessage] : []), spendNote, panelsTitle, panelsNote, alsoSpells.row);
    content.appendChild(useBox);
    const spendValue = () => Object.entries(spendChoices).find(([, item]) => item.input.checked)?.[0] || "none";
    function syncSpend() {
      const classId = libraryAttachInfo({ attach: currentAttach() }).classId || "";
      const classResources = classId ? classSubclassResources(classId) : [];
      const keepClass = classResourceSelect.value || (spend0?.from === "class" ? spend0.key : "");
      classResourceSelect.replaceChildren(...(classResources.length ? classResources.map(item => new Option(item.label, item.key)) : [new Option("（沒有）", "")]));
      classResourceSelect.value = classResources.some(item => item.key === keepClass) ? keepClass : classResourceSelect.options[0]?.value || "";
      const subclass = attachKind === "subclass" ? subclassById(fields.target.value) : null;
      const features = (subclass?.features || []).filter(feature => feature.name && feature.resource);
      const keepFeature = featureResourceSelect.value || (spend0?.from === "feature" ? String(spend0.n) : "");
      featureResourceSelect.replaceChildren(...(features.length ? features.map(feature => new Option(feature.resource.label || feature.name, String(feature.n))) : [new Option("（沒有）", "")]));
      featureResourceSelect.value = features.some(feature => String(feature.n) === keepFeature) ? keepFeature : featureResourceSelect.options[0]?.value || "";
      const label = fields.resourceLabel.value.trim();
      const reasons = {
        none: "",
        library: hasResource.input.checked ? "" : "這個庫還沒有次數資源。",
        class: classResources.length ? "" : classId ? `${classLabel(classId)}沒有可扣除的職業資源。` : "只有掛在職業或子職時才能選擇。",
        feature: features.length ? "" : attachKind === "subclass" && isUserSubclassId(fields.target.value) ? "這個子職的能力沒有次數資源。" : "只有掛在自創子職時才能選擇。"
      };
      spendChoices.library.row.querySelector("label").lastChild.textContent = label ? `這個庫的次數資源（${label}）` : "這個庫的次數資源";
      Object.entries(reasons).forEach(([key, reason]) => {
        spendChoices[key].input.disabled = Boolean(reason);
        spendReasons[key].textContent = reason;
        spendReasons[key].hidden = !reason;
      });
      if (spendChoices[spendValue()].input.disabled) spendChoices.none.input.checked = true;
      classResourceSelect.disabled = !spendChoices.class.input.checked;
      featureResourceSelect.disabled = !spendChoices.feature.input.checked;
      panelsNote.textContent = `跑團模式的行動頁會新增「${fields.name.value.trim() || "這個選項庫"}」區塊。`;
      optionRows.forEach(row => row.onSpendChange());
    }
    Object.values(spendChoices).forEach(item => item.input.addEventListener("change", syncSpend));
    [classResourceSelect, featureResourceSelect, pool.input].forEach(input => input.addEventListener("change", syncSpend));
    fields.name.addEventListener("input", syncSpend);
    // 扣的資源是不是點數池（點數池一次可以扣 1～5 點；次數類一次扣 1 次）。
    function spendIsPoints() {
      const value = spendValue();
      if (value === "library") return pool.input.checked;
      if (value === "class") {
        const classId = libraryAttachInfo({ attach: currentAttach() }).classId || "";
        return classSubclassResources(classId).find(item => item.key === classResourceSelect.value)?.points === true;
      }
      if (value === "feature") {
        const feature = (subclassById(fields.target.value)?.features || []).find(item => String(item.n) === featureResourceSelect.value);
        return feature?.resource?.pool === true;
      }
      return false;
    }
    // 扣幾點的下拉：點數池 1～5 點，次數類只有 1 次。
    function syncCostSelect(select) {
      const points = spendIsPoints();
      const current = Number(select.value) || 0;
      const max = points ? OPTION_LIBRARY_LIMITS.cost : 1;
      select.replaceChildren(new Option("不扣", "0"), ...Array.from({ length: max }, (_, index) => new Option(`扣 ${index + 1} ${points ? "點" : "次"}`, String(index + 1))));
      select.value = String(Math.min(current, max));
    }
    // 「使用」扣的資源名稱（選項的「扣 [N] 點○○」）；不扣時空字串。
    function spendLabel() {
      const value = spendValue();
      if (value === "library") return fields.resourceLabel.value.trim() || "次數資源";
      if (value === "class") return classResourceSelect.selectedOptions[0]?.text || "";
      if (value === "feature") return featureResourceSelect.selectedOptions[0]?.text || "";
      return "";
    }

    // ── 選項清單 ──
    const optionSection = element("section", "user-content-section option-library-form__options");
    const optionHead = element("div", "user-content-section__head");
    const optionTotals = element("span", "user-content-counter user-content-totals");
    optionHead.append(element("h3", "user-content-section__title", "選項"), optionTotals);
    const optionList = element("div", "user-content-list option-library-form__option-list");
    const addOption = element("button", "option-library-add", "＋新增選項");
    addOption.type = "button";
    const addOptionCount = element("small", "", "");
    addOption.appendChild(addOptionCount);
    const poolTotals = element("p", "user-content-note option-library-form__pool-totals");
    optionSection.append(optionHead, poolTotals, optionList, addOption);
    content.appendChild(optionSection);
    let optionSeq = Math.max(draft.optionSeq || 0, ...(draft.options || []).map(option => option.n));
    const optionRows = [];
    const editorContext = () => libraryNameContext({ ...draft, attach: currentAttach() }, undefined, editorTable(), currentAttach());
    const textUsed = () => optionRows.reduce((total, row) => total + row.text.value.length, 0);
    // 整個庫的跑團按鈕與給予法術列數（方案 E）：到上限時新增停用；開視窗時已經超過的（舊資料）可以照存，但不能再多。
    const actionsUsed = () => optionRows.reduce((total, row) => total + (row.actionRows?.length || 0), 0);
    const spellRowsUsed = () => optionRows.reduce((total, row) => total + (row.spellEditor?.count() || 0), 0);
    const initialActions = (draft.options || []).reduce((total, option) => total + (option.actions?.length || 0), 0);
    const initialSpellRows = (draft.options || []).reduce((total, option) => total + (option.spells?.length || 0), 0);
    const actionLimit = () => Math.max(OPTION_LIBRARY_LIMITS.libraryActions, initialActions);
    const spellRowLimit = () => Math.max(OPTION_LIBRARY_LIMITS.librarySpellRows, initialSpellRows);
    const actionsFullText = () => actionsUsed() >= OPTION_LIBRARY_LIMITS.libraryActions
      ? `這個選項庫的跑團按鈕已達上限（${OPTION_LIBRARY_LIMITS.libraryActions} 個）。如需新增，請先刪除其他選項的按鈕。` : "";
    const spellsFullText = () => spellRowsUsed() >= OPTION_LIBRARY_LIMITS.librarySpellRows
      ? `這個選項庫的給予法術已達上限（${OPTION_LIBRARY_LIMITS.librarySpellRows} 列）。如需新增，請先刪除其他選項的法術。` : "";
    let syncingPools = false;
    function syncPools() {
      if (syncingPools) return;
      syncingPools = true;
      try {
        optionRows.forEach(row => { row.syncActionPool?.(); row.spellEditor?.refresh?.(); });
        optionTotals.title = `跑團按鈕已用 ${actionsUsed()}／${OPTION_LIBRARY_LIMITS.libraryActions}・給予法術已用 ${spellRowsUsed()}／${OPTION_LIBRARY_LIMITS.librarySpellRows}`;
        poolTotals.textContent = `跑團按鈕已用 ${actionsUsed()}／${OPTION_LIBRARY_LIMITS.libraryActions}・給予法術已用 ${spellRowsUsed()}／${OPTION_LIBRARY_LIMITS.librarySpellRows} 列`;
      } finally {
        syncingPools = false;
      }
    }
    function syncOptions() {
      const used = textUsed();
      const remaining = OPTION_LIBRARY_LIMITS.textTotal - used;
      optionRows.forEach((row, index) => {
        row.text.maxLength = Math.max(row.text.value.length, Math.min(OPTION_LIBRARY_LIMITS.text, remaining + row.text.value.length));
        row.textCounter.update();
        row.up.disabled = index === 0;
        row.down.disabled = index === optionRows.length - 1;
        row.syncTitle();
        row.syncPrereqOptions();
      });
      optionTotals.textContent = `${optionRows.length}／${OPTION_LIBRARY_LIMITS.options} 個・說明合計 ${used}／${OPTION_LIBRARY_LIMITS.textTotal} 字`;
      optionTotals.classList.toggle("user-content-counter--invalid", used > OPTION_LIBRARY_LIMITS.textTotal);
      addOption.disabled = optionRows.length >= OPTION_LIBRARY_LIMITS.options || remaining <= 0;
      addOptionCount.textContent = ` ${optionRows.length}／${OPTION_LIBRARY_LIMITS.options}`;
      syncPools();
    }
    function moveOption(row, delta) {
      const index = optionRows.indexOf(row);
      const target = index + delta;
      if (target < 0 || target >= optionRows.length) return;
      optionRows.splice(index, 1);
      optionRows.splice(target, 0, row);
      optionRows.forEach(item => optionList.appendChild(item.box));
      syncOptions();
    }
    function addOptionRow(option = null, focus = false) {
      const index = nextIndex();
      const value = option || { n: ++optionSeq, name: "", text: "" };
      const row = { n: value.n, extras: extrasOf(option, LIBRARY_OPTION_KEYS), original: option ? copyState(option) : null };
      const box = element("details", "user-subclass-feature option-library-option");
      box.open = !option;
      const summary = element("summary", "option-library-option__summary");
      const title = element("span", "option-library-option__title");
      const titleName = element("strong", "", "");
      const titleTags = element("span", "option-library-option__tags");
      const titleMeta = element("span", "option-library-option__meta");
      title.append(titleName, titleTags, titleMeta);
      row.up = element("button", "user-content-icon-button", "↑");
      row.up.type = "button";
      row.up.setAttribute("aria-label", "往上移");
      row.down = element("button", "user-content-icon-button", "↓");
      row.down.type = "button";
      row.down.setAttribute("aria-label", "往下移");
      const tools = element("span", "option-library-option__tools");
      tools.append(row.up, row.down);
      summary.append(title, tools);
      [[row.up, -1], [row.down, 1]].forEach(([button, delta]) => button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        moveOption(row, delta);
        button.focus();
      }));
      const body = element("div", "user-subclass-feature__body option-library-option__body");
      row.name = textInput(`user-ol-o${index}-name`, value.name, OPTION_LIBRARY_LIMITS.name);
      const nameFieldRow = labeled("名稱", row.name, counter(row.name, () => OPTION_LIBRARY_LIMITS.name).output);
      nameFieldRow.appendChild(element("p", "user-content-note", "同一個選項庫內不能有相同名稱。"));
      row.text = textInput(`user-ol-o${index}-text`, value.text, OPTION_LIBRARY_LIMITS.text, { multiline: true });
      row.textCounter = counter(row.text, () => OPTION_LIBRARY_LIMITS.text);
      const textField = labeled("規則文字（供玩家閱讀）", row.text, row.textCounter.output);
      attachNameTips(textField, row.text, { kind: "text", grantKeys: () => row.grantEditor?.keys() || [], context: editorContext });
      row.text.addEventListener("input", syncOptions);
      row.name.addEventListener("input", () => { row.syncTitle(); optionRows.forEach(item => item.syncPrereqOptions()); });
      // 先決條件。
      const prereqBox = element("fieldset", "user-content-box user-content-compact");
      prereqBox.appendChild(element("legend", "", "先決條件（選填）"));
      row.prereqLevel = selectInput(`user-ol-o${index}-prereq-level`, [["", "不限"], ...Array.from({ length: MAX_LEVEL }, (_, levelIndex) => [String(levelIndex + 1), `${levelIndex + 1} 級以上`])],
        value.prereq?.level ? String(value.prereq.level) : "");
      row.prereqOption = selectInput(`user-ol-o${index}-prereq-option`, [["", "（不需要）"]], "");
      attachFieldMessage(row.prereqOption);
      const prereqLevelLabel = element("span", "user-content-line__label");
      const prereqLevelLine = element("div", "user-content-line");
      const prereqLevelBody = element("div", "user-content-line__body");
      prereqLevelBody.appendChild(row.prereqLevel);
      prereqLevelLine.append(prereqLevelLabel, prereqLevelBody);
      row.prereqLevel.setAttribute("aria-label", "等級");
      row.prereqOption.setAttribute("aria-label", "需要的選項");
      prereqBox.append(prereqLevelLine, compactLine("需要的選項", row.prereqOption, fieldMessages.get(row.prereqOption)).line,
        element("p", "user-content-note", "不符合條件時無法勾選；已勾選的會保留，但標示為「不生效」。其他條件請寫在說明中。"));
      let prereqTarget = value.prereq?.option;
      row.syncPrereqOptions = () => {
        const current = row.prereqOption.value ? Number(row.prereqOption.value) : prereqTarget;
        row.prereqOption.replaceChildren(new Option("（不需要）", ""), ...optionRows.filter(other => other !== row)
          .map(other => new Option(other.name.value.trim() || "（還沒取名）", String(other.n))));
        if (current && !optionRows.some(other => other !== row && other.n === current)) {
          row.prereqOption.appendChild(new Option(current === row.n ? row.name.value.trim() || "（這個選項）" : "找不到的選項", String(current)));
        }
        row.prereqOption.value = current ? String(current) : "";
        prereqTarget = current || undefined;
        prereqLevelLabel.textContent = levelWord();
      };
      row.prereqOption.addEventListener("change", () => { prereqTarget = row.prereqOption.value ? Number(row.prereqOption.value) : undefined; row.syncTitle(); });
      row.prereqLevel.addEventListener("change", row.syncTitle);
      // 可以重複選。
      const repeatBox = element("div", "option-library-option__repeat");
      row.repeatable = choice("checkbox", { id: `user-ol-o${index}-repeat`, checked: value.repeatable === true, text: "可以重複選", extra: ["（每選一次算一個名額）"] });
      row.noteLabel = textInput(`user-ol-o${index}-note-label`, value.repeatNote?.label || "", OPTION_LIBRARY_LIMITS.noteLabel);
      const noteField = labeled("每一次記一句（選填）：標籤", row.noteLabel, counter(row.noteLabel, () => OPTION_LIBRARY_LIMITS.noteLabel).output);
      const repeatDetails = element("div", "option-library-option__repeat-details");
      repeatDetails.append(noteField, element("p", "user-content-note", `玩家每選一次，就會多一欄記錄這次的選擇（${OPTION_LIBRARY_LIMITS.note} 字以內）。`),
        element("p", "user-content-note", "「給予法術」中由玩家選擇的法術，每次可以各自選擇；固定的給予與法術不會重複計算。"));
      repeatBox.append(row.repeatable.row, repeatDetails);
      const syncRepeat = () => { repeatDetails.hidden = !row.repeatable.input.checked; row.syncTitle(); };
      row.repeatable.input.addEventListener("change", syncRepeat);
      // 使用（扣幾點、骰式）。
      const useFieldBox = element("fieldset", "user-content-box user-content-compact");
      useFieldBox.appendChild(element("legend", "", "使用（選填）"));
      row.cost = selectInput(`user-ol-o${index}-cost`, [["0", "不扣"], ...Array.from({ length: OPTION_LIBRARY_LIMITS.cost }, (_, costIndex) => [String(costIndex + 1), `扣 ${costIndex + 1} 點`])],
        String(value.use?.cost || 0));
      row.cost.setAttribute("aria-label", "扣幾點");
      attachFieldMessage(row.cost);
      const costUnit = element("span", "user-content-choice-text", "");
      row.dice = textInput(`user-ol-o${index}-dice`, value.use?.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
      row.dice.spellcheck = false;
      row.dice.placeholder = "例如 {星芒骰}";
      const dicePreview = element("p", "user-content-note user-content-dice-preview");
      dicePreview.setAttribute("aria-live", "polite");
      const updateDice = () => {
        const template = row.dice.value.trim();
        dicePreview.textContent = template ? dicePreviewText(template, editorContext()) : "不擲骰。";
      };
      row.dice.addEventListener("input", updateDice);
      const diceField = labeled("骰式", row.dice, counter(row.dice, () => DICE_TEMPLATE_MAX_LENGTH).output);
      attachNameTips(diceField, row.dice, { kind: "dice", context: editorContext });
      diceField.appendChild(dicePreview);
      const costNote = element("p", "user-content-note", "");
      row.useResolutionEditor = globalScope.TabletopResolutionEditor.create(value.use?.resolution);
      useFieldBox.append(compactLine("扣", row.cost, costUnit, fieldMessages.get(row.cost)).line, costNote, diceField, row.useResolutionEditor.element);
      row.onSpendChange = () => {
        const label = spendLabel();
        syncCostSelect(row.cost);
        row.actionRows?.forEach(item => syncCostSelect(item.cost));
        row.cost.disabled = !label;
        costUnit.textContent = label;
        costNote.textContent = label ? "" : "要扣點數，請先在「使用與跑團」選擇扣哪個資源。";
        costNote.hidden = Boolean(label);
        row.syncTitle();
      };
      row.cost.addEventListener("change", row.syncTitle);
      // 跑團提示、給予、給予法術（共用元件）。
      row.hintEditor = createHintEditor({ prefix: `user-ol-o${index}-hint`, nextIndex, value, tipsGrantKeys: () => row.grantEditor?.keys() || [], tipsContext: editorContext, titleName: "這個選項的名稱", stateChoices: libraryStateChoices });
      row.grantEditor = createGrantEditor({ prefix: `user-ol-o${index}`, nextIndex, grants0: value.grants || {}, hideGrantLine: value.hideGrantLine === true,
        fixedOnly: true, keepGrantLine: true, grantLineText: "在角色卡列出給予摘要（僅影響顯示）", baseNote: "勾選且符合先決條件時才會生效，只能設定固定值。" });
      row.stateGrantEditor = createStateGrantEditor({ prefix: "user-ol-o" + index, nextIndex, value: value.stateGrants, stateChoices: libraryStateChoices });
      row.spellEditor = createSpellGrantEditor({ prefix: `user-ol-o${index}`, kind: "option", value, nextIndex, poolBlocked: spellsFullText, onRowsChange: syncPools,
        getLocalResources: () => hasResource.input.checked ? [{ value: "self", text: fields.resourceLabel.value.trim() || "這個選項庫的資源", points: pool.input.checked }] : [],
        spellLineText: "在角色卡顯示「法術」那一行" });
      // 跑團按鈕。
      const actionSection = element("fieldset", "user-content-box user-content-compact option-library-option__actions");
      actionSection.appendChild(element("legend", "", `跑團按鈕（選填，最多 ${OPTION_LIBRARY_LIMITS.actions} 個）`));
      const actionList = element("div", "user-content-list");
      const addActionButton = element("button", "option-library-add option-library-add--small", "＋新增按鈕");
      addActionButton.type = "button";
      const actionCount = element("small", "", "");
      addActionButton.appendChild(actionCount);
      actionSection.append(element("p", "user-content-note", `每個選項最多 ${OPTION_LIBRARY_LIMITS.actions} 個按鈕，會出現在跑團「行動」頁對應的分頁，說明使用這個選項的說明。填寫骰式後，跑團說明會多一個擲骰按鈕；設定扣點數時，按下後會先扣資源再擲骰。`), actionList, addActionButton);
      let actionSeq = Math.max(value.actionSeq || 0, ...(value.actions || []).map(action => action.n));
      row.actionRows = [];
      const actionPoolNote = element("p", "user-content-note option-library-option__pool");
      actionPoolNote.hidden = true;
      addActionButton.after(actionPoolNote);
      row.syncActionPool = () => {
        const reason = row.actionRows.length < OPTION_LIBRARY_LIMITS.actions ? actionsFullText() : "";
        addActionButton.disabled = row.actionRows.length >= OPTION_LIBRARY_LIMITS.actions || Boolean(reason);
        actionPoolNote.textContent = reason;
        actionPoolNote.hidden = !reason;
      };
      const syncActions = () => {
        row.syncActionPool();
        syncPools();
        actionCount.textContent = ` ${row.actionRows.length}／${OPTION_LIBRARY_LIMITS.actions}`;
        row.actionRows.forEach(item => {
          item.cost.disabled = !spendLabel();
          item.legend.textContent = `按鈕 ${row.actionRows.indexOf(item) + 1}`;
        });
      };
      const addAction = (action = null, focus = false) => {
        const actionIndex = nextIndex();
        const current = action || { n: ++actionSeq, mode: "action", label: row.name.value.trim().slice(0, OPTION_LIBRARY_LIMITS.name) };
        const fieldset = element("fieldset", "user-content-item user-content-item--action");
        const legend = element("legend", "user-content-item__legend");
        const mode = selectInput(`user-ol-o${index}-a${actionIndex}-mode`, Object.entries(ACTION_MODES), current.mode);
        const label = textInput(`user-ol-o${index}-a${actionIndex}-label`, current.label, OPTION_LIBRARY_LIMITS.name);
        const dice = textInput(`user-ol-o${index}-a${actionIndex}-dice`, current.dice || "", DICE_TEMPLATE_MAX_LENGTH, { truncate: false });
        dice.spellcheck = false;
        const cost = selectInput(`user-ol-o${index}-a${actionIndex}-cost`, [["0", "不扣"], ...Array.from({ length: OPTION_LIBRARY_LIMITS.cost }, (_, costIndex) => [String(costIndex + 1), `扣 ${costIndex + 1} 點`])],
          String(current.cost || 0));
        const grid = element("div", "user-content-action-grid option-library-option__action-grid");
        grid.append(labeled("分頁", mode), labeled("名稱", label, counter(label, () => OPTION_LIBRARY_LIMITS.name).output), labeled("骰式（選填）", dice), labeled("扣資源", cost));
        const remove = element("button", "user-content-item__remove", "移除這個按鈕");
        remove.type = "button";
        const resolutionEditor = globalScope.TabletopResolutionEditor.create(current.resolution);
        const item = { n: current.n, legend, mode, label, dice, cost, resolutionEditor,
          extras: extrasOf(action, ["n", "mode", "label", "dice", "cost", "resolution"]) };
        remove.addEventListener("click", () => {
          row.actionRows.splice(row.actionRows.indexOf(item), 1);
          fieldset.remove();
          syncActions();
          addActionButton.focus();
        });
        fieldset.append(legend, grid, resolutionEditor.element, remove);
        actionList.appendChild(fieldset);
        row.actionRows.push(item);
        syncCostSelect(cost);
        syncActions();
        if (focus) mode.focus();
      };
      addActionButton.addEventListener("click", () => { if (!actionsFullText()) addAction(null, true); });
      (value.actions || []).forEach(action => addAction(action));
      row.actionSeq = () => actionSeq;
      const removeOption = element("button", "user-content-delete option-library-option__delete", "刪除這個選項");
      removeOption.type = "button";
      removeOption.addEventListener("click", async () => {
        const name = row.name.value.trim() || "這個選項";
        const picked = existing && (libraryPicks[existing.id] || []).some(pickId => parseLibraryPickId(pickId)?.n === row.n);
        if (picked) {
          const decision = await globalScope.AppDialog.requestDecision({
            title: `刪除「${name}」？`, message: `目前角色已勾選「${name}」。刪除後，角色卡上會顯示為「找不到的選項」，取消勾選即可移除。`,
            actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
          });
          if (decision !== true) return;
        }
        optionRows.splice(optionRows.indexOf(row), 1);
        box.remove();
        syncOptions();
        addOption.focus();
      });
      body.append(nameFieldRow, textField, prereqBox, repeatBox, useFieldBox, row.hintEditor.box, row.grantEditor.box, row.spellEditor.box, row.stateGrantEditor.box, actionSection, removeOption);
      box.append(summary, body);
      row.box = box;
      row.syncTitle = () => {
        titleName.textContent = row.name.value.trim() || "（還沒取名）";
        titleTags.replaceChildren(...(row.repeatable.input.checked ? [libraryTag("可重複", "plain")] : []));
        const parts = [];
        const prereqName = row.prereqOption.value ? optionRows.find(other => String(other.n) === row.prereqOption.value)?.name.value.trim() : "";
        const prereq = [row.prereqLevel.value ? `${row.prereqLevel.value} 級` : "", prereqName].filter(Boolean).join("、");
        if (prereq) parts.push(`先決：${prereq}`);
        if (Number(row.cost.value) && !row.cost.disabled) parts.push(`使用：扣 ${row.cost.value}`);
        titleMeta.textContent = parts.join("・");
      };
      row.onContextChange = updateDice;
      optionList.appendChild(box);
      optionRows.push(row);
      syncRepeat();
      updateDice();
      row.onSpendChange();
      syncOptions();
      if (focus) {
        box.open = true;
        row.name.focus();
      }
    }
    addOption.addEventListener("click", () => addOptionRow(null, true));

    // 初始值。
    fillTargets(attachKind, knownAttach ? draft.attach.id : "");
    if (Array.isArray(draft.picks)) {
      const levels = [...new Set([...draft.picks.map(row => row.level), ...(draft.table || []).flatMap(column => column.values.map(entry => entry.level))])].sort((a, b) => a - b);
      levels.forEach(level => addTableRow(level, draft.picks.find(row => row.level === level)?.value ?? "", {}));
    } else {
      addTableRow(1, 1, {});
    }
    (draft.table || []).forEach(column => addTableColumn(column));
    (draft.options || []).forEach(option => addOptionRow(option));
    syncAttach();
    syncOptions();

    if (existing) {
      deleteButton = element("button", "user-content-delete", "刪除選項庫");
      deleteButton.type = "button";
      deleteButton.addEventListener("click", async () => {
        if (await confirmOptionLibraryDelete(existing, deleteButton)) dialogControls?.close("delete");
      });
      content.appendChild(deleteButton);
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify([attachKind, tableRows.length, tableColumns.map(column => column.n), optionRows.map(row => [row.n, row.actionRows.map(item => item.n)]),
      Array.from(content.querySelectorAll("input, select, textarea"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    // 錯誤：照其他編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；出錯的選項框展開；摘要「有 N 個欄位需要修正」，可以點過去）。
    const describedBy = new WeakMap();
    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
      input.closest(".option-library-option")?.removeAttribute("data-invalid");
      if (describedBy.has(input)) {
        const original = describedBy.get(input);
        if (original) input.setAttribute("aria-describedby", original);
        else input.removeAttribute("aria-describedby");
        describedBy.delete(input);
      }
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        const optionBox = input.closest(".option-library-option");
        if (optionBox) {
          optionBox.open = true;
          optionBox.dataset.invalid = "true";
        }
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else {
          setFieldMessage(input, message, "error");
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        summaryLine.appendChild(document.createTextNode(`有 ${fieldErrors.length} 個欄位需要修正：`));
        fieldErrors.slice(0, 5).forEach(error => {
          const link = element("button", "user-content-error-summary__link", error.short || error.message);
          link.type = "button";
          link.addEventListener("click", () => {
            error.input.scrollIntoView?.({ block: "center" });
            error.input.focus();
          });
          summaryLine.appendChild(link);
        });
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false, short = "") => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent, short });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("請填寫名稱。", fields.name, !fields.name.value.length, "名稱");
      else if (!cleanItemName(name)) flag(`名稱請填 1～${OPTION_LIBRARY_LIMITS.name} 字。`, fields.name, false, "名稱");
      else if (OFFICIAL_LIBRARY_NAMES.includes(name) || (session.state.optionLibraries || []).some(other => other.id !== libraryKey && other.name === name)) {
        flag(`已經有叫「${name}」的選項庫，請換一個名稱。`, fields.name, false, "名稱重複");
      }
      const shortName = stripControls(fields.shortName.value).trim();
      if (!shortName) flag("請填寫簡稱（1～2 字）。", fields.shortName, !fields.shortName.value.length, "簡稱");
      else if (RESERVED_LIBRARY_TAB_NAMES.includes(shortName) || (session.state.optionLibraries || []).some(other => other.id !== libraryKey && other.shortName === shortName)) {
        flag(`簡稱「${shortName}」與現有頁籤重複，請換一個。`, fields.shortName, false, "簡稱和現有頁籤重複");
      }
      const intro = stripControls(fields.intro.value.replace(/\r\n?/gu, "\n")).trim();
      const library = { ...extrasOf(existing, OPTION_LIBRARY_KEYS), id: libraryKey, name, nameEn: fields.nameEn.value, shortName };
      if (intro) library.intro = intro;
      const attach = { ...extrasOf(existing?.attach, ["kind", "id"]), kind: attachKind, id: fields.target.value };
      if (!attach.id) flag(`請選擇要掛在哪個${OPTION_LIBRARY_ATTACH_LABELS[attachKind]}。`, fields.target, false, "掛在哪裡");
      // 編輯舊庫、這一版不認得的掛法：原樣保留（編輯視窗只能改其他欄位）。
      library.attach = existing && !knownAttach ? copyState(existing.attach) : attach;
      const context = editorContext();
      if (attachKind === "feat") {
        const count = Number(fixedPicks.value);
        if (!Number.isInteger(count) || count < 1 || count > OPTION_LIBRARY_LIMITS.picksMax) flag(`能選幾個請填 1～${OPTION_LIBRARY_LIMITS.picksMax}。`, fixedPicks, false, "能選幾個");
        library.picks = count;
      } else {
        const seen = new Set();
        const picks = [];
        tableRows.forEach(row => {
          const level = Number(row.level.value);
          if (seen.has(level)) flag("同一個等級寫了兩列，請合併成一列。", row.level, false, "等級重複");
          seen.add(level);
          const text = row.picks.value.trim();
          if (!text) return;
          const value = Number(text);
          if (!Number.isInteger(value) || value < 0 || value > OPTION_LIBRARY_LIMITS.picksMax) flag(`能選幾個請填 0～${OPTION_LIBRARY_LIMITS.picksMax}。`, row.picks, false, "能選幾個");
          else picks.push({ level, value });
        });
        if (!picks.length) flag("至少要有一列：從幾級開始能選幾個。", tableRows[0]?.picks || addRowButton, false, "能選幾個");
        library.picks = picks;
        const labels = new Set();
        const reservedNames = new Set([...Object.keys(context?.names || {}).filter(key => !tableColumns.some(column => column.label.value.trim() === key))]);
        const table = tableColumns.map(column => {
          const label = column.label.value.trim();
          const problem = tableLabelProblem(label) || (labels.has(label) || reservedNames.has(label) ? "欄名重複，請換一個。" : "");
          if (problem) flag(problem, column.label, !label, "欄名");
          labels.add(label);
          const values = [];
          tableRows.forEach(row => {
            const input = row.cells.get(column.n);
            const raw = tableCellFromInput(input?.value || "");
            if (raw === "") return;
            if (raw === null || !parseTableCell(raw)) flag("請填 0～99 的數字、一顆骰（d8）或幾顆骰（2d6）。", input, false, "等級表的格子");
            else values.push({ level: Number(row.level.value), value: raw });
          });
          if (!values.length) flag("這一欄至少要填一格，或刪除這一欄。", column.label, false, "等級表的欄");
          const kind = values.length ? tableColumnKind(values.map(entry => parseTableCell(entry.value))) : null;
          if (values.length && !kind) flag("這一欄同時有數字和骰子，請統一格式。", column.label, false, "等級表的欄");
          return { ...column.extras, n: column.n, label, kind: kind || "number", values };
        });
        if (table.length) library.table = table;
        if (tableSeq > 0) library.tableSeq = tableSeq;
      }
      if (hasResource.input.checked) {
        const label = stripControls(fields.resourceLabel.value).trim();
        if (!label) flag("請填寫次數資源的名稱。", fields.resourceLabel, !fields.resourceLabel.value.length, "次數資源的名稱");
        const usesKind = usesChoices.find(item => item.input.checked)?.input.value || "fixed";
        let uses = { kind: "fixed", count: Number(fixedCount.value) };
        if (usesKind === "fixed" && (!Number.isInteger(uses.count) || uses.count < 1 || uses.count > RESOURCE_MAX_USES)) flag(`次數請填 1～${RESOURCE_MAX_USES}。`, fixedCount, false, "次數");
        if (isCombinedUses(usesKind)) uses = combined.read(usesKind, flag);
        if (usesKind === "proficiency") uses = { kind: "proficiency" };
        if (usesKind === "ability") uses = { kind: "ability", ability: abilitySelect.value };
        if (usesKind === "table") {
          if (!columnSelect.value) flag("等級表沒有數字欄，請改用其他算法。", usesChoices[3].input, false, "次數");
          uses = { kind: "table", column: Number(columnSelect.value) };
        }
        const longNone = fields.longRest.value === "none";
        library.resource = { ...extrasOf(existing?.resource, ["uses", "recover", "label", "pool"]), uses,
          recover: { short: longNone ? 0 : fields.shortRest.value === "all" ? "all" : Number(fields.shortRest.value), ...(longNone ? { long: 0 } : {}) }, label,
          ...(pool.input.checked ? { pool: true } : {}) };
      }
      const spendKind = spendValue();
      if (spendKind === "library") library.spend = { from: "library" };
      if (spendKind === "class" && classResourceSelect.value) library.spend = { from: "class", key: classResourceSelect.value };
      if (spendKind === "feature" && featureResourceSelect.value) library.spend = { from: "feature", n: Number(featureResourceSelect.value) };
      if (alsoSpells.input.checked) library.panels = ["spells"];
      const total = textUsed();
      if (total > OPTION_LIBRARY_LIMITS.textTotal) {
        flag(`所有選項的說明合計超過 ${OPTION_LIBRARY_LIMITS.textTotal} 字，請刪減 ${total - OPTION_LIBRARY_LIMITS.textTotal} 字。`, optionRows[optionRows.length - 1]?.text || addOption, false, `說明合計超過 ${OPTION_LIBRARY_LIMITS.textTotal} 字`);
      }
      if (actionsUsed() > actionLimit()) flag(`這個選項庫的跑團按鈕合計超過 ${OPTION_LIBRARY_LIMITS.libraryActions} 個，請刪除 ${actionsUsed() - actionLimit()} 個。`, addOption, false, "跑團按鈕太多");
      if (spellRowsUsed() > spellRowLimit()) flag(`這個選項庫的給予法術合計超過 ${OPTION_LIBRARY_LIMITS.librarySpellRows} 列，請刪除 ${spellRowsUsed() - spellRowLimit()} 列。`, addOption, false, "給予法術太多");
      const optionNames = new Set();
      library.options = optionRows.map(row => {
        const optionName = stripControls(row.name.value).trim();
        if (!optionName) flag("請填寫選項名稱。", row.name, !row.name.value.length, "選項名稱");
        else if (optionNames.has(optionName)) flag("同一個選項庫內不能有相同名稱。", row.name, false, "選項名稱重複");
        optionNames.add(optionName);
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!text) flag("請填寫說明。", row.text, !row.text.value.length, "說明");
        else if (text.length > OPTION_LIBRARY_LIMITS.text) flag(`說明最多 ${OPTION_LIBRARY_LIMITS.text} 字。`, row.text, false, "說明太長");
        const option = { ...row.extras, n: row.n, name: optionName, text };
        const prereq = { ...extrasOf(row.original?.prereq, ["level", "option"]) };
        if (row.prereqLevel.value) prereq.level = Number(row.prereqLevel.value);
        if (row.prereqOption.value) {
          const target = Number(row.prereqOption.value);
          if (target === row.n) flag("不能把這個選項本身設為先決條件。", row.prereqOption, false, `選項「${optionName || "（還沒取名）"}」需要的選項是自己`);
          else if (!optionRows.some(other => other.n === target)) flag("需要的選項已被刪除，請重新選擇。", row.prereqOption, false, "需要的選項");
          prereq.option = target;
        }
        if (prereq.level || prereq.option) option.prereq = prereq;
        if (row.repeatable.input.checked) {
          option.repeatable = true;
          const noteLabel = stripControls(row.noteLabel.value).trim();
          if (noteLabel) option.repeatNote = { ...extrasOf(row.original?.repeatNote, ["label"]), label: noteLabel };
        }
        const cost = row.cost.disabled ? 0 : Number(row.cost.value);
        const diceText = stripControls(row.dice.value).trim();
        if (diceText) {
          const parsed = parseDiceTemplate(diceText, context);
          if (!parsed.ok) flag(parsed.error, row.dice, false, "骰式");
        }
        const resolution = readResolutionField(row.useResolutionEditor, flag);
        if (cost || diceText || resolution.resolution?.length) {
          option.use = { ...extrasOf(row.original?.use, ["cost", "dice", "resolution"]), ...(cost ? { cost } : {}),
            ...(diceText ? { dice: diceText } : {}), ...resolution };
        }
        Object.assign(option, row.hintEditor.read(flag, stripControls));
        const grants = row.grantEditor.read(flag, row.original?.grants);
        if (Object.keys(grants).length) option.grants = grants;
        const stateGrants = row.stateGrantEditor.read(flag);
        if (stateGrants.length) option.stateGrants = stateGrants;
        if (!row.grantEditor.showGrantLine.checked) option.hideGrantLine = true;
        Object.assign(option, row.spellEditor.read(flag));
        const actions = row.actionRows.map(item => {
          const label = stripControls(item.label.value).trim();
          if (!label) flag("請填寫按鈕名稱。", item.label, !item.label.value.length, "按鈕名稱");
          const actionDice = stripControls(item.dice.value).trim();
          if (actionDice) {
            const parsed = parseDiceTemplate(actionDice, context);
            if (!parsed.ok) flag(parsed.error, item.dice, false, "按鈕骰式");
          }
          const actionCost = item.cost.disabled ? 0 : Number(item.cost.value);
          return { ...item.extras, n: item.n, mode: item.mode.value, label, ...(actionDice ? { dice: actionDice } : {}),
            ...(actionCost ? { cost: actionCost } : {}), ...readResolutionField(item.resolutionEditor, flag) };
        });
        if (actions.length) option.actions = actions;
        if (row.actionSeq() > 0) option.actionSeq = row.actionSeq();
        return option;
      });
      library.optionSeq = Math.max(1, optionSeq);
      if (errors.length) return showErrors(errors);
      return normalizeOptionLibrary(library) || fail("選項庫的資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (libraries = session.state.optionLibraries || []) => {
      if (!base) return null;
      const stored = libraries.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個選項庫剛在其他分頁刪除了" : "這個選項庫剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存選項庫」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(conflict) {
      const deleted = conflict === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個選項庫已在其他分頁刪除，要怎麼處理？" : "這個選項庫已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下它。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    // 關掉「可以重複選」而角色已經選了好幾次：先問。
    async function confirmRepeatOff(library) {
      if (!existing) return true;
      for (const option of library.options) {
        const before = existing.options.find(item => item.n === option.n);
        const times = (libraryPicks[existing.id] || []).filter(pickId => parseLibraryPickId(pickId)?.n === option.n).length;
        if (before?.repeatable && !option.repeatable && times > 1) {
          const decision = await globalScope.AppDialog.requestDecision({
            title: "改為不可重複選擇？",
            message: `目前角色已選擇「${option.name}」${times} 次。改為不可重複後，第 2 次起的選擇會標示為「不生效」，可以在角色卡上取消。`,
            actions: [{ label: "取消", value: false }, { label: "儲存", intent: "primary", value: true }]
          });
          if (decision !== true) return false;
        }
      }
      return true;
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯選項庫" : "新增選項庫",
        variant: "user-option-library-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存選項庫",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "尚未儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(optionLibraryWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const library = readDraft();
          if (!library) return false;
          if (!(await confirmRepeatOff(library))) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.optionLibraries || []);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") afterLibraryChange();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitOptionLibrary(library, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(optionLibraryWriteFailureMessage(written));
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      const removed = await commitOptionLibrary(existing, { remove: true });
      if (removed.ok) {
        // 刪除時照自訂子職、祈喚：清掉目前角色在這個庫的勾選（每一次的玩家選一起清）。
        (libraryPicks[existing.id] || []).forEach(pickId => { delete subclassPicks[pickId]; });
        delete libraryPicks[existing.id];
        afterLibraryChange();
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除選項庫「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(optionLibraryWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  /** 官方選項（唯讀）：魔能祈喚或超魔法的內建小節，每列一個可展開的名稱（右邊灰字是先決條件或消耗）。 */
  function openOfficialOptionsViewer(kind, trigger = null) {
    const definition = CLASS_OPTION_KINDS[kind];
    if (!definition) return Promise.resolve(false);
    const parts = builtinClassOptionParts(kind);
    let content;
    let rulePopups;
    const closed = globalScope.AppDialog.showContent({
      title: `${definition.label}（官方）`, variant: "user-official-options", trigger, allowNested: true, initialFocus: "content",
      renderContent(body) {
        content = body;
        const lead = element("p", "user-content-note", `共 ${parts.length} 個。官方選項僅供查看，無法修改。如需調整，請新增一個自創選項。`);
        const list = element("div", "option-library-official");
        parts.forEach(part => {
          const item = element("details", "option-library-official__item");
          const summary = element("summary");
          summary.appendChild(element("strong", "", part.name));
          const meta = kind === "metamagic" ? (part.cost ? `消耗 ${part.cost} 點術法點` : "") : part.prerequisite || "不需要先決條件";
          if (meta) summary.appendChild(element("span", "option-library-official__meta", meta));
          const text = element("div", "option-library-official__text");
          // 沿用職業內容建置產生的小節 HTML，只有官方選項走這個入口。
          text.innerHTML = part.html || "";
          text.querySelectorAll("span.beast-tip, span.skill-tip").forEach(tip => {
            const control = element("button", `${tip.className} feature-rule-tip`, tip.textContent);
            control.type = "button";
            Object.assign(control.dataset, tip.dataset);
            control.setAttribute("aria-controls", tip.dataset.beast ? "beastPopup" : "skillPopup");
            tip.replaceWith(control);
          });
          item.append(summary, text);
          list.appendChild(item);
        });
        body.append(lead, list);
      },
      onEscape(event) {
        if (!rulePopups?.dismiss()) return true;
        event.stopPropagation();
        return false;
      },
      onClose() { rulePopups?.restore(); },
      confirmLabel: "關閉"
    });
    rulePopups = globalScope.mountRulePopups(content.closest(".app-dialog__surface"));
    return closed;
  }

  // 總覽「選項庫」組：官方庫兩個小框（自創選項的列、＋新增、查看官方選項），接著玩家建的庫。
  function renderLibraryOverviewGroup(inner, { unreadable, close }) {
    Object.entries(CLASS_OPTION_KINDS).forEach(([kind, definition]) => {
      const box = element("div", "option-library-official-box");
      box.dataset.officialLibrary = kind;
      const head = element("div", "option-library-official-box__head");
      const view = element("button", "option-library-link", "查看官方選項 ›");
      view.type = "button";
      view.addEventListener("click", () => close({ viewOfficial: kind }));
      const items = classOptionsOfKind(kind);
      const limit = CLASS_OPTION_ADD_LIMITS[kind];
      head.append(element("strong", "option-library-official-box__name", definition.label), element("span", "option-library-badge", `官方・${classLabel(definition.classId)}`), view);
      box.append(head, element("p", "option-library-official-box__meta", `官方 ${builtinClassOptionParts(kind).length} 個・自創 ${items.length} 個（上限 ${limit}）`));
      if (items.length) {
        const list = element("ul", "user-library-items");
        items.forEach(item => list.appendChild(overviewItem("classOptions", item, { unreadable, close })));
        box.appendChild(list);
      } else {
        box.appendChild(element("p", "user-library-empty", unreadable ? "這部分的資料無法讀取，暫時不列出。" : `目前沒有自創的${definition.label}。`));
      }
      const add = element("button", "option-library-add", `＋新增${definition.label}`);
      add.type = "button";
      add.appendChild(element("small", "", ` ${items.length}／${limit}`));
      add.disabled = unreadable || items.length >= limit;
      add.addEventListener("click", () => close({ newClassOption: kind }));
      box.appendChild(add);
      if (!unreadable && items.length >= limit) {
        box.appendChild(element("p", "user-content-note", items.length > limit
          ? `自創${definition.label}已超過上限（${limit} 個）。現有的作品可以照常使用，但需刪除到少於 ${limit} 個才能新增。`
          : `自創${definition.label}已達上限（${limit} 個）。如需新增，請先刪除不需要的作品。`));
      }
      inner.appendChild(box);
    });
    const libraries = session.state.optionLibraries || [];
    const own = element("div", "option-library-own");
    own.append(element("strong", "option-library-own__title", "自創選項庫"), element("span", "user-content-note", "自行建立的選項清單，可以指定掛在哪裡、能選幾個。"));
    inner.appendChild(own);
    if (libraries.length) {
      const list = element("ul", "user-library-items");
      libraries.forEach(library => list.appendChild(overviewItem("optionLibraries", library, { unreadable, close })));
      inner.appendChild(list);
    } else {
      inner.appendChild(element("p", "user-library-empty", unreadable ? "這部分的資料無法讀取，暫時不列出。" : "目前沒有自創的選項庫。"));
    }
    const limit = ADD_LIMITS.optionLibraries;
    const add = element("button", "option-library-add", "＋新增選項庫");
    add.type = "button";
    add.appendChild(element("small", "", ` ${libraries.length}／${limit}`));
    add.disabled = unreadable || libraries.length >= limit;
    add.addEventListener("click", () => close("newOptionLibrary"));
    inner.appendChild(add);
    if (!unreadable && libraries.length >= limit) {
      inner.appendChild(element("p", "user-content-note", libraries.length > limit
        ? `自創選項庫已超過上限（${limit} 組）。現有的作品可以照常使用，但需刪除到少於 ${limit} 組才能新增。`
        : `自創選項庫已達上限（${limit} 組）。如需新增，請先刪除不需要的作品。`));
    }
  }

  const creatureById = id => (session.state.creatures || []).find(creature => creature.id === id) || null;

  // 內容庫的形狀 → 怪物資料（bestiary.js）的形狀：只帶認得的欄位；技能轉回 { 技能: 加值 }（照玩家排的順序）、HP 加上平均。
  function toCreatureCard(creature) {
    const pickEntry = entry => Object.fromEntries(CREATURE_ENTRY_KEYS.filter(key => entry[key] !== undefined).map(key => [key, copyState(entry[key])]));
    const card = Object.fromEntries(CREATURE_KEYS.filter(key => key !== "entrySeq" && creature[key] !== undefined).map(key => [key, copyState(creature[key])]));
    const average = creatureDiceAverage(creature.hp?.dice);
    card.hp = { average: Number.isFinite(average) ? average : 1, dice: CREATURE_DICE_PATTERN.test(creature.hp?.dice) ? creature.hp.dice : "1d4" };
    if (Array.isArray(creature.skills)) card.skills = Object.fromEntries(creature.skills.map(item => [item.skill, item.bonus]));
    ["traits", "actions", "bonusActions", "reactions"].forEach(section => { if (card[section]) card[section] = creature[section].map(pickEntry); });
    if (creature.legendary) card.legendary = { ...card.legendary, actions: creature.legendary.actions.map(pickEntry) };
    card.self = creature.self || creature.name;
    card.user = true;
    return card;
  }

  // 生物的一行說明：「CR 1/2・中型野獸」。
  function creatureMetaText(creature) {
    const labels = creatureLabels();
    return `CR ${creature.cr}・${labels.SIZE?.[creature.size] || creature.size}${labels.TYPE?.[creature.type] || creature.type}`;
  }

  // ── {生物名稱}（21.28 第 9 項）：說明裡寫怪物資料或自創生物的名稱，角色卡與跑團變成可點開資料卡的名稱（BestiaryViewer.linkCreatureNames）。
  // 名稱指的是誰：怪物資料優先（BestiaryCatalog.findByName）。改名不會自動改其他作品的文字；編輯視窗列出這台裝置上寫到舊名稱的地方。
  const CREATURE_REFERENCE_KINDS = Object.freeze({ feats: "專長", classes: "職業", subclasses: "子職", races: "種族", spells: "法術", creatures: "生物" });
  function stringsOf(value, out = []) {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(item => stringsOf(item, out));
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (key !== "nameEn") stringsOf(item, out);
      }
    }
    return out;
  }

  function userRuleReferenceIds(library) {
    // 舊庫可能有同名法術，保留所有同名作品，讓分享與備份還原後仍照法術目錄的順序解析。
    const spellsByName = new Map();
    for (const spell of library.spells || []) {
      const ids = spellsByName.get(spell.nameZh) || [];
      ids.push(spell.spellId);
      spellsByName.set(spell.nameZh, ids);
    }
    const byName = {
      userSpell: spellsByName,
      userItem: new Map((library.items || []).map(item => [item.name, [item.id]]))
    };
    return text => (globalScope.RuleReferences?.userTokens?.(text) || [])
      .flatMap(({ kind, name }) => byName[kind].get(name) || []);
  }
  // 寫到 {name} 的作品與跑團自訂按鈕：[「專長「霧中契約」」…]（library 預設是記憶體裡的內容庫；exceptId 略過那一隻生物自己）。
  function creatureNameReferences(name, { exceptId = "", library = session.state } = {}) {
    const token = `{${name}}`;
    const mentions = value => stringsOf(value).some(text => text.includes(token));
    const found = [];
    Object.entries(CREATURE_REFERENCE_KINDS).forEach(([kind, label]) => {
      (library[kind] || []).forEach(item => {
        if (kind === "creatures" && item.id === exceptId) return;
        const { id: _id, spellId: _spellId, name: _name, nameZh: _nameZh, ...rest } = item;
        if (kind === "creatures") delete rest.intro;
        if (mentions(rest)) found.push(`${label}「${kind === "spells" ? item.nameZh : item.name}」`);
      });
    });
    (library.classOptions || []).forEach(option => {
      if (mentions([option.text, option.summary])) found.push(`${CLASS_OPTION_KINDS[option.kind]?.label || "職業選項"}「${option.name}」`);
    });
    let actions = [];
    try { actions = globalScope.TabletopMode?.getTabletopActionPreferences?.()?.customActions || []; } catch (_error) { actions = []; }
    actions.forEach(action => { if (String(action.description || "").includes(token)) found.push(`跑團自訂按鈕「${action.label}」`); });
    return found;
  }

  // 分享：作品、跑團自訂按鈕說明裡寫到的 {名稱} 指到的自創生物（怪物資料同名時不算）。
  function referencedCreatureIds(values) {
    const ids = new Set();
    const pattern = /\{([^{}\n]{1,17})\}/gu;
    stringsOf(values).forEach(text => {
      for (const match of text.matchAll(pattern)) {
        const id = globalScope.BestiaryCatalog?.findByName?.(match[1]);
        if (isUserCreatureId(id)) ids.add(id);
      }
    });
    return ids;
  }

  const companionInput = () => typeof document === "undefined" ? null : document.getElementById("beastCompanion");
  const creatureInUse = id => companionInput()?.value === id;
  // 德魯伊的已知形態與目前形態（5e）：{ known, current }。
  const creatureDruidUse = id => {
    const druid = globalScope.TabletopMode?.getDruidContext?.()?.druid;
    return { known: Boolean(druid?.knownForms.includes(id)), current: druid?.formKey === id };
  };
  const creatureUsageText = id => [creatureInUse(id) ? "異獸夥伴" : "", creatureDruidUse(id).known || creatureDruidUse(id).current ? "已知形態" : ""].filter(Boolean).join("、");

  // 生物改了（新增、編輯、刪除、其他分頁）：專長說明（{生物名稱} 的連結）、異獸夥伴區塊與提醒、開著的怪物資料視窗。
  function refreshCreatureViews() {
    if (typeof document === "undefined") return;
    refreshSheet();
    globalScope.syncBeastCompanionBlocks?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.BestiaryViewer?.refresh?.();
    // 德魯伊荒野形態（5e）：自創野獸改了、刪了，清單與目前形態跟著換。
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
    globalScope.TabletopDruid?.render?.();
  }

  async function commitCreature(creature, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.creatures.some(work => work.id === creature.id
        && stableJson(work) !== stableJson(creature))) return { fail: { reason: "stale" } };
      const list = current.creatures || [];
      const exists = list.some(item => item.id === creature.id);
      const creatures = remove ? list.filter(item => item.id !== creature.id) : exists ? list.map(item => item.id === creature.id ? creature : item) : [...list, creature];
      if (!remove && !exists && creatures.length > ADD_LIMITS.creatures) return { fail: { reason: "limit", kind: "creatures", limit: ADD_LIMITS.creatures, over: creatures.length - ADD_LIMITS.creatures } };
      return { next: { ...current, creatures } };
    }, { expectedRevision });
    if (result.ok) {
      refreshCreatureViews();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  function creatureWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創生物已達上限（${ADD_LIMITS.creatures} 隻），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  // 刪除確認：這個角色的使用處（異獸夥伴會清掉）、寫到它的說明（之後照原文顯示）、書籤。
  async function confirmCreatureDelete(creature, trigger) {
    const decision = await globalScope.AppDialog.showContent({
      title: `刪除自創生物「${creature.name}」？`, variant: "user-creature-delete", trigger, allowNested: true,
      renderContent(body) {
        const wrap = element("div", "user-creature-delete");
        wrap.dataset.creatureLinks = "off";
        const companion = creatureInUse(creature.id);
        if (companion) wrap.appendChild(element("p", "", `目前角色的異獸夥伴是「${creature.name}」。刪除後會解除這個夥伴，之後可以再選一隻。`));
        const druidUse = creatureDruidUse(creature.id);
        if (druidUse.known || druidUse.current) {
          wrap.appendChild(element("p", "", `目前角色的荒野形態已知形態有「${creature.name}」。刪除後，已知形態會移除這隻生物${druidUse.current ? "；角色目前正變成它，也會一併解除（已用的次數不會退回）" : ""}。`));
        }
        if (!companion && !druidUse.known && !druidUse.current) wrap.appendChild(element("p", "", "刪除後，角色卡就無法再選用這個作品。"));
        const references = creatureNameReferences(creature.name, { exceptId: creature.id });
        if (references.length) {
          wrap.appendChild(element("p", "", `以下說明寫了 {${creature.name}}，刪除後會照原文顯示：`));
          const list = element("ul", "user-library-list");
          references.forEach(text => list.appendChild(element("li", "", text)));
          wrap.appendChild(list);
        }
        wrap.appendChild(element("p", "", "怪物資料裡這隻生物的書籤會保留，但不會顯示。"));
        wrap.appendChild(element("p", "user-content-note", DELETE_RESTORE_TEXT));
        body.appendChild(wrap);
      },
      cancelLabel: "取消", confirmLabel: "刪除", intent: "danger"
    });
    return decision === true;
  }

  // ── 自訂生物的編輯視窗：桌機左邊欄位、右邊即時預覽（固定、自己捲動，點開條目時捲到那一段）；手機上方「編輯｜預覽」切換 ──
  const CREATURE_USES = Object.freeze([["", "不限"], ["recharge-5", "充能 5–6"], ["recharge-6", "充能 6"], ["day-1", "每天 1 次"], ["day-2", "每天 2 次"],
    ["day-3", "每天 3 次"], ["rest-short", "短休或長休後"], ["rest-long", "長休後"]]);
  const CREATURE_DEFAULT_KIND = Object.freeze({ traits: "text", actions: "attack", bonusActions: "text", reactions: "trigger", legendary: "text" });
  const usesValue = uses => !uses ? "" : uses.recharge ? `recharge-${uses.recharge}` : uses.perDay ? `day-${uses.perDay}` : uses.rest ? `rest-${uses.rest}` : "";
  const usesFromValue = value => {
    const [kind, amount] = String(value || "").split("-");
    return kind === "recharge" ? { recharge: Number(amount) } : kind === "day" ? { perDay: Number(amount) } : kind === "rest" ? { rest: amount } : null;
  };
  const creatureEntryKind = entry => entry.attack !== undefined ? "attack" : entry.save !== undefined ? "save" : entry.multiattack !== undefined ? "multi"
    : entry.std !== undefined ? "common" : entry.trigger !== undefined || entry.response !== undefined ? "trigger" : "text";
  const allCreatureEntries = creature => [...["traits", "actions", "bonusActions", "reactions"].flatMap(section => creature[section] || []), ...(creature.legendary?.actions || [])];
  const abilityMod = score => Math.floor((score - 10) / 2);
  const crNumber = cr => String(cr).includes("/") ? String(cr).split("/").reduce((a, b) => Number(a) / Number(b)) : Number(cr);
  const signedText = value => `${value < 0 ? "−" : "+"}${Math.abs(value)}`;
  const creatureCollator = (() => { try { return new Intl.Collator("zh-Hant-TW-u-co-stroke"); } catch (_error) { return new Intl.Collator("zh-Hant"); } })();

  // 常見能力的選項：怪物資料的共用句（集群、吸血鬼弱點除外），名稱取怪物資料裡用到它的條目最常見的名稱；資料還沒載入時是空的。
  let commonAbilityCache = null;
  function commonAbilityOptions() {
    const data = globalScope.bestiaryData;
    if (!data?.shared?.sentences) return [];
    if (commonAbilityCache) return commonAbilityCache;
    const names = new Map();
    // 野獸跟著索引同步載入（bestiaryBeasts），其他怪物在延遲載入的 bestiaryData。
    [...Object.values(globalScope.bestiaryBeasts?.creatures || {}), ...Object.values(data.creatures || {})].forEach(creature => allCreatureEntries(creature).forEach(entry => {
      if (!entry.std) return;
      const counts = names.get(entry.std) || new Map();
      counts.set(entry.name, (counts.get(entry.name) || 0) + 1);
      names.set(entry.std, counts);
    }));
    commonAbilityCache = Object.entries(data.shared.sentences).filter(([id]) => !CREATURE_COMMON_EXCLUDED.includes(id))
      .map(([id, sentence]) => ({ id, name: [...(names.get(id) || new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || id, attack: sentence.params?.attack === "attack" }))
      .sort((a, b) => creatureCollator.compare(a.name, b.name));
    return commonAbilityCache;
  }
  const commonAbility = id => commonAbilityOptions().find(option => option.id === id) || null;

  function defaultCreatureDraft() {
    return { name: "", size: "medium", type: "beast", alignment: "unaligned", cr: "1/4", ac: 12, initiative: 0, hp: { dice: "2d8" }, speed: { walk: 30 },
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, passivePerception: 10, actions: [] };
  }

  // 從怪物資料複製（21.29 第 12 項）：開放範圍內的欄位照搬；範圍外的條目換成「文字」（用畫好的句子），範圍外的頭部欄位捨棄；notes 列出改了什麼。
  function creatureDraftFromSrd(srd) {
    const catalog = globalScope.BestiaryCatalog;
    const notes = [];
    const note = text => { if (!notes.includes(text)) notes.push(text); };
    const plainText = html => {
      const box = document.createElement("div");
      box.innerHTML = html || "";
      box.querySelector("p > strong")?.remove();
      return box.textContent.replace(/\s+/gu, " ").trim();
    };
    const sizes = [].concat(srd.size);
    if (sizes.length > 1) note(`體型只留第一種（${creatureLabels().SIZE?.[sizes[0]] || sizes[0]}）`);
    if (srd.swarm) note("集群");
    if (srd.tags?.length) note("類型標籤");
    if (srd.forms) note("形態");
    if (srd.gear?.length) note("裝備");
    if (srd.xpLair) note("巢穴中的 XP");
    if (srd.defenseNotes || srd.senseNotes) note("防禦與感官的備註");
    const draft = { name: `${srd.name}（複製）`, size: sizes[0], type: srd.type, alignment: srd.alignment, cr: String(srd.cr), ac: Math.min(30, Math.max(1, srd.ac)),
      initiative: Math.min(20, Math.max(-10, srd.initiative)), hp: { dice: srd.hp?.dice }, abilities: { ...srd.abilities }, passivePerception: Math.min(40, srd.passivePerception) };
    if (srd.self && srd.self !== srd.name && srd.self.length <= CREATURE_LIMITS.self) draft.self = srd.self;
    if (srd.intro) {
      const intro = cleanText(srd.intro, CREATURE_LIMITS.intro);
      if (intro) draft.intro = intro;
      else note("怪物介紹");
    }
    if (!CREATURE_DICE_PATTERN.test(String(draft.hp.dice))) draft.hp.dice = "1d8";
    draft.speed = { walk: srd.speed?.walk ?? 0 };
    CREATURE_SPEEDS.filter(mode => mode !== "walk" && srd.speed?.[mode] !== undefined).forEach(mode => { draft.speed[mode] = srd.speed[mode]; });
    if (srd.speed?.hover && draft.speed.fly) draft.speed.hover = true;
    if (srd.speed?.forms || srd.speed?.oneOf) note("由形態或 GM 決定的速度");
    if (srd.saves) draft.saves = { ...srd.saves };
    const skills = Object.entries(srd.skills || {}).filter(([skill]) => Object.hasOwn(globalScope.CharacterSkillAbilities || {}, skill)).map(([skill, bonus]) => ({ skill, bonus }));
    if (skills.length > CREATURE_LIMITS.skills) note(`技能只留前 ${CREATURE_LIMITS.skills} 項`);
    if (skills.length) draft.skills = skills.slice(0, CREATURE_LIMITS.skills);
    Object.keys(CREATURE_DEFENSES).forEach(key => { if (srd[key]?.length) draft[key] = [...srd[key]]; });
    if (srd.senses) draft.senses = Object.fromEntries(CREATURE_SENSES.filter(sense => srd.senses[sense] !== undefined).map(sense => [sense, srd.senses[sense]]));
    const languages = srd.languages || {};
    if (languages.all || languages.plusAny || languages.note) note("語言的「所有語言」「另外 N 種」與備註");
    const known = bestiaryNames().language;
    const pickLanguages = list => (list || []).filter(code => Object.hasOwn(known, code)).slice(0, CREATURE_LIMITS.languages);
    const speaks = pickLanguages(languages.speaks);
    const understands = pickLanguages(languages.understands);
    if (speaks.length || understands.length || languages.telepathy) {
      draft.languages = { ...(speaks.length ? { speaks } : {}), ...(understands.length ? { understands } : {}), ...(languages.telepathy ? { telepathy: languages.telepathy } : {}) };
    }
    // 條目：換成新的編號 e1、e2…；能照結構搬的照搬，其他換成文字。
    let seq = 0;
    const ids = new Map();
    const sections = ["traits", "actions", "bonusActions", "reactions"];
    [...sections.flatMap(section => srd[section] || []), ...(srd.legendary?.actions || [])].forEach(entry => ids.set(entry.id, `e${++seq}`));
    const tokenFree = text => text === undefined || !/[{}_*]/u.test(String(text));
    // 使用次數：「每天各 N 次」「在巢穴中為…」只留每天 N 次；充能 4–6 這類開放範圍外的不帶。
    const convertUses = uses => {
      if (!uses) return null;
      if (normalizeCreatureUses(uses)) return normalizeCreatureUses(uses);
      if (uses.perDay && !uses.each && normalizeCreatureUses({ perDay: uses.perDay })) return { perDay: uses.perDay };
      return null;
    };
    const supportedUses = uses => !uses || convertUses(uses) !== null;
    const isAttackLike = entry => entry.attack && supportedUses(entry.uses) && !entry.hitAlt && !entry.hitText && !entry.miss && !entry.hitOrMiss && !entry.lead
      && !entry.save && !entry.forms && !entry.requires && !entry.attack.advantage && (entry.hit || entry.onHit)
      && (entry.hit || []).every(item => item.dice !== undefined) && (entry.hit || []).length <= CREATURE_LIMITS.damageParts && (entry.onHit || []).length <= 1
      && tokenFree(entry.text) && (!entry.text || String(entry.text).length <= CREATURE_LIMITS.note) && (entry.onHit || []).every(effect => tokenFree(effect.until) && String(effect.until || "").length <= CREATURE_LIMITS.until);
    const attackIds = new Set([...sections.flatMap(section => srd[section] || []), ...(srd.legendary?.actions || [])].filter(isAttackLike).map(entry => entry.id));
    const actionAttackIds = new Set((srd.actions || []).filter(isAttackLike).map(entry => entry.id));
    const convert = (entry, section) => {
      const base = { id: ids.get(entry.id), name: String(entry.name).slice(0, CREATURE_LIMITS.entryName) };
      if (section !== "legendary" && entry.uses) {
        const uses = convertUses(entry.uses);
        if (uses) base.uses = uses;
        if (!uses || entry.uses.lair || entry.uses.each) note(uses ? `「${entry.name}」在巢穴中或「各」的次數` : `「${entry.name}」的使用次數`);
      }
      const kinds = CREATURE_SECTIONS[section].kinds;
      if (kinds.includes("attack") && attackIds.has(entry.id)) {
        return { ...base, attack: { ...entry.attack }, ...(entry.hit ? { hit: entry.hit.map(item => ({ dice: item.dice, type: item.type })) } : {}),
          ...(entry.onHit ? { onHit: entry.onHit.map(effect => ({ ...effect })) } : {}), ...(entry.text ? { text: entry.text } : {}) };
      }
      if (kinds.includes("multi") && entry.multiattack && !entry.lead && !entry.text && entry.multiattack.length <= CREATURE_LIMITS.multiParts
        && entry.multiattack.every(item => !item.any && actionAttackIds.has(item.ref) && item.count <= CREATURE_LIMITS.multiCount)) {
        return { ...base, multiattack: entry.multiattack.map(item => ({ ref: ids.get(item.ref), count: item.count })) };
      }
      if (kinds.includes("common") && entry.std && !CREATURE_COMMON_EXCLUDED.includes(entry.std) && !entry.forms && !entry.requires && !entry.lead && !entry.text
        && (!entry.params || (Object.keys(entry.params).length === 1 && attackIds.has(entry.params.attack)))) {
        return { ...base, std: entry.std, ...(entry.params ? { params: { attack: ids.get(entry.params.attack) } } : {}) };
      }
      let text = plainText(catalog?.renderEntry?.(srd, entry.id));
      if (entry.spellcasting || entry.cast) note("施法（改成文字，法術名不連結）");
      if (text.length > CREATURE_LIMITS.text) {
        text = text.slice(0, CREATURE_LIMITS.text);
        note(`「${entry.name}」的說明超過 ${CREATURE_LIMITS.text} 字，後面截掉了`);
      }
      if (section === "reactions" && !kinds.includes("text")) return null;
      note(`「${entry.name}」改成文字`);
      return { ...base, text: text || entry.name };
    };
    sections.forEach(section => {
      const list = (srd[section] || []).map(entry => convert(entry, section)).filter(Boolean).slice(0, CREATURE_SECTIONS[section].max);
      if ((srd[section] || []).length > CREATURE_SECTIONS[section].max) note(`${CREATURE_SECTIONS[section].label}只留前 ${CREATURE_SECTIONS[section].max} 項`);
      if (list.length) draft[section] = list;
    });
    if (srd.legendary) {
      const actions = srd.legendary.actions.map(entry => convert(entry, "legendary")).filter(Boolean).slice(0, CREATURE_SECTIONS.legendary.max);
      if (actions.length) draft.legendary = { uses: Math.min(CREATURE_LIMITS.legendaryUses, srd.legendary.uses), ...(srd.legendary.lair ? { lair: Math.min(CREATURE_LIMITS.legendaryLair, srd.legendary.lair) } : {}), actions };
    }
    draft.entrySeq = seq;
    return { draft, notes };
  }

  // 「選擇…」的小視窗：勾選清單，回傳選的鍵（取消時 null）。
  async function pickCreatureKeys({ title, entries, selected, max, trigger }) {
    let boxes = [];
    const chosen = await globalScope.AppDialog.showContent({
      title, variant: "user-creature-pick", trigger, allowNested: true,
      renderContent(body) {
        const grid = element("div", "user-creature-pick");
        boxes = entries.map(([key, text], index) => {
          const id = `uc-pick-${index}`;
          const label = element("label", "user-creature-pick__item");
          const input = document.createElement("input");
          input.type = "checkbox";
          input.id = id;
          input.value = key;
          input.checked = selected.includes(key);
          input.dataset.stateTransient = "true";
          label.append(input, document.createTextNode(text));
          grid.appendChild(label);
          return input;
        });
        const limitNote = element("p", "user-content-note", max ? `最多 ${max} 項。` : "");
        limitNote.hidden = !max;
        const sync = () => {
          if (!max) return;
          const count = boxes.filter(box => box.checked).length;
          boxes.forEach(box => { box.disabled = !box.checked && count >= max; });
        };
        grid.addEventListener("change", sync);
        sync();
        body.append(grid, limitNote);
      },
      cancelLabel: "取消", confirmLabel: "確定",
      resolveConfirm: () => boxes.filter(box => box.checked).map(box => box.value)
    });
    return Array.isArray(chosen) ? chosen : null;
  }

  // 編輯（creatureId 省略為新增）；template：從怪物資料複製來的欄位（copyNotes 是改了什麼）。回傳 "saved"、"deleted" 或 false（取消）。
  async function openCreatureEditor(creatureId = null, trigger = null, { template = null, copyNotes = null, copiedFrom = "" } = {}) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok" || !globalScope.BestiaryCatalog || typeof document === "undefined") return false;
    const existing = creatureId ? creatureById(creatureId) : null;
    if (creatureId && !existing) return false;
    if (!existing && (session.state.creatures || []).length >= ADD_LIMITS.creatures) return false;
    const catalog = globalScope.BestiaryCatalog;
    // 常見能力的句子與名稱在延遲載入的怪物資料裡；載入失敗時照樣能編輯（常見能力的選單是空的）。
    let dataReady = true;
    try { await catalog.load(); } catch (_error) { dataReady = false; }
    const draft = template ? copyState(template) : existing ? copyState(existing) : defaultCreatureDraft();
    const base = existing ? copyState(existing) : null;
    let entrySeq = Math.max(draft.entrySeq || 0, ...allCreatureEntries(draft).map(entry => Number(CREATURE_ENTRY_ID_PATTERN.exec(entry.id)?.[1] || 0)));
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    let result = false;
    let previewTimer = 0;
    const fields = {};
    const sections = {};

    const wrap = element("div", "user-creature-editor");
    wrap.dataset.tab = "edit";
    const tabs = element("div", "user-creature-editor__tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "編輯或預覽");
    const tabButtons = [["edit", "編輯"], ["preview", "預覽"]].map(([value, text]) => {
      const button = element("button", "", text);
      button.type = "button";
      button.dataset.tab = value;
      button.setAttribute("aria-pressed", String(value === "edit"));
      button.addEventListener("click", () => {
        wrap.dataset.tab = value;
        tabButtons.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
        if (value === "preview") renderPreview();
      });
      tabs.appendChild(button);
      return button;
    });
    const content = element("div", "user-content-form user-subclass-form user-creature-form");
    const preview = element("aside", "user-creature-preview");
    preview.setAttribute("aria-label", "資料卡預覽");
    const previewHead = element("div", "user-creature-preview__head");
    const previewTitle = element("p", "user-creature-preview__title");
    previewHead.append(previewTitle, element("small", "", "預覽・儲存後才會出現在怪物資料"));
    const previewCard = element("div", "spell-version__srd-body bestiary-card user-creature-preview__card");
    preview.append(previewHead, previewCard);
    wrap.append(tabs, content, preview);

    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.append(notice, element("p", "user-content-intro", "填好欄位後，網站會排成和怪物資料相同的資料卡。自行輸入的說明會照原樣顯示，不會自動計算數字。"));
    if (copyNotes) {
      const copied = element("div", "user-library-banner user-library-banner--info user-creature-copied");
      copied.dataset.creatureLinks = "off";
      copied.append(element("strong", "", `ⓘ 已從「${copiedFrom}」複製`),
        element("span", "", copyNotes.length ? `這些地方改成文字或沒有帶過來：${copyNotes.join("、")}。` : "全部欄位都帶過來了。"),
        element("span", "", "儲存前，請先把名稱改成你想要的名稱。"));
      content.appendChild(copied);
    }
    const copyRow = element("div", "user-content-tools user-creature-copy");
    const copyButton = element("button", "user-content-add", "從怪物資料複製…");
    copyButton.type = "button";
    copyButton.disabled = !dataReady;
    copyRow.append(copyButton, element("span", "user-content-note", "選一隻怪物當範本，欄位會自動填好，再依需要修改。"));
    content.appendChild(copyRow);

    // 文字欄位（算進合計）：data-creature-text。
    const creatureTextInput = (id, value, limit, options = {}) => {
      const input = textInput(id, value, limit, options);
      input.dataset.creatureText = "true";
      if (options.multiline) input.rows = 2;
      return input;
    };
    const field = (labelText, input, limit, { note = "", tips = false } = {}) => {
      const out = limit ? counter(input, () => limit) : null;
      const wrapField = labeled(labelText, input, out?.output || null);
      if (note) wrapField.appendChild(element("p", "user-content-note", note));
      if (tips) attachNameTips(wrapField, input, { kind: "creature" });
      return wrapField;
    };
    const grid = (className, ...children) => {
      const node = element("div", `user-creature-grid ${className}`);
      node.append(...children);
      return node;
    };
    const box = (legend, ...children) => {
      const node = element("fieldset", "user-content-box user-creature-box");
      node.appendChild(element("legend", "", legend));
      node.append(...children);
      return node;
    };
    const subhead = text => element("p", "user-creature-subhead", text);
    const optionList = table => Object.entries(table || {});
    const smallButton = (className, text, label = "") => {
      const button = element("button", className, text);
      button.type = "button";
      if (label) button.setAttribute("aria-label", label);
      return button;
    };
    const intValue = (input, fallback) => {
      const value = Number(input.value);
      return input.value.trim() !== "" && Number.isInteger(value) ? value : fallback;
    };

    // 基本
    const nameAllowance = Array.from(draft.name || "").length - Array.from(nameBase(draft.name || "")).length;
    fields.name = textInput("uc-name", draft.name || "", CREATURE_LIMITS.name + nameAllowance);
    const nameField = field("名稱", fields.name, CREATURE_LIMITS.name + nameAllowance);
    const renameWarning = element("p", "user-creature-warn");
    renameWarning.dataset.creatureLinks = "off";
    renameWarning.hidden = true;
    nameField.appendChild(renameWarning);
    fields.self = textInput("uc-self", draft.self || "", CREATURE_LIMITS.self);
    fields.nameEn = textInput("uc-name-en", draft.nameEn || "", CREATURE_LIMITS.nameEn);
    fields.intro = textInput("uc-intro", draft.intro || "", CREATURE_LIMITS.intro, { multiline: true, truncate: false });
    const labels = creatureLabels();
    fields.size = selectInput("uc-size", optionList(labels.SIZE), draft.size);
    fields.type = selectInput("uc-type", optionList(labels.TYPE), draft.type);
    fields.alignment = selectInput("uc-alignment", optionList(labels.ALIGNMENT), draft.alignment);
    fields.cr = selectInput("uc-cr", Object.keys(labels.XP_BY_CR || {}).sort((a, b) => crNumber(a) - crNumber(b)).map(cr => [cr, cr]), String(draft.cr));
    content.appendChild(box("基本",
      grid("user-creature-grid--names", nameField,
        field("簡稱", fields.self, CREATURE_LIMITS.self, { note: "資料卡句子裡的稱呼，例如「狼咬住目標」；不填就用名稱" }),
        field("英文名稱（選填）", fields.nameEn, CREATURE_LIMITS.nameEn)),
      field("怪物介紹（選填）", fields.intro, CREATURE_LIMITS.intro),
      grid("user-creature-grid--4", labeled("體型", fields.size), labeled("類型", fields.type), labeled("陣營", fields.alignment), labeled("CR", fields.cr))));

    // 數值與速度
    fields.ac = numberInput("uc-ac", draft.ac, 1, 30);
    fields.initiative = numberInput("uc-initiative", draft.initiative, -10, 20);
    let initiativeEdited = Boolean(existing || template) && draft.initiative !== abilityMod(draft.abilities.dex);
    fields.initiative.addEventListener("input", () => { initiativeEdited = true; });
    fields.hp = textInput("uc-hp", draft.hp?.dice || "", 12, { truncate: false });
    fields.hp.inputMode = "text";
    const hpNote = element("p", "user-content-note");
    const hpField = labeled("HP 骰式", fields.hp);
    hpField.appendChild(hpNote);
    const xpOut = element("output", "user-creature-out");
    xpOut.id = "uc-xp";
    const xpField = element("div", "user-content-field");
    const xpHead = element("div", "user-content-field__head");
    xpHead.appendChild(element("span", "user-creature-label", "經驗值／熟練加值"));
    xpField.append(xpHead, xpOut, element("p", "user-content-note", "照 CR 自動算"));
    const initiativeField = labeled("先攻", fields.initiative);
    initiativeField.appendChild(element("p", "user-content-note", "預設是敏捷調整值"));
    fields.speed = {};
    const speedFields = CREATURE_SPEEDS.map(mode => {
      fields.speed[mode] = numberInput(`uc-speed-${mode}`, draft.speed?.[mode] ?? "", mode === "walk" ? 0 : 5, 300);
      fields.speed[mode].step = "5";
      const wrapField = labeled(creatureLabels().SPEED?.[mode] || mode, fields.speed[mode]);
      if (mode === "fly") {
        fields.hover = choice("checkbox", { id: "uc-speed-hover", checked: draft.speed?.hover === true, text: "可懸浮" });
        fields.hover.row.classList.add("user-creature-hover");
        wrapField.appendChild(fields.hover.row);
      }
      return wrapField;
    });
    const syncHover = () => {
      const flying = fields.speed.fly.value.trim() !== "" && Number(fields.speed.fly.value) > 0;
      fields.hover.input.disabled = !flying;
      fields.hover.row.classList.toggle("is-disabled", !flying);
    };
    fields.speed.fly.addEventListener("input", syncHover);
    content.appendChild(box("數值與速度", grid("user-creature-grid--4", labeled("AC", fields.ac), initiativeField, hpField, xpField),
      subhead("速度（呎）"), grid("user-creature-grid--speed", ...speedFields)));

    // 屬性與技能
    fields.abilities = {};
    fields.saves = {};
    const abilityBoxes = ABILITIES.map(([id, label]) => {
      const cell = element("div", "user-creature-ability");
      const input = numberInput(`uc-ability-${id}`, draft.abilities?.[id] ?? 10, 1, 30);
      input.setAttribute("aria-label", label);
      const modOut = element("small", "user-creature-ability__mod");
      const save = choice("checkbox", { id: `uc-save-${id}`, checked: draft.saves?.[id] !== undefined, text: "豁免熟練" });
      const saveValue = numberInput(`uc-save-value-${id}`, draft.saves?.[id] ?? "", -10, 30);
      saveValue.setAttribute("aria-label", `${label}豁免`);
      saveValue.classList.add("user-creature-ability__save");
      const head = element("label", "user-creature-ability__label", label);
      head.htmlFor = input.id;
      cell.append(head, input, modOut, save.row, saveValue);
      fields.abilities[id] = input;
      fields.saves[id] = { check: save.input, value: saveValue, mod: modOut };
      return cell;
    });
    const skillRows = [];
    const skillList = element("div", "user-creature-rows");
    const addSkill = smallButton("user-content-add", "＋技能");
    const skillNote = element("span", "user-content-note", `最多 ${CREATURE_LIMITS.skills} 項；選技能時先填「調整值＋熟練加值」，可以改`);
    const skillOptions = () => Object.keys(globalScope.CharacterSkillAbilities || {}).map(skill => [skill, skill]);
    const proficiency = () => catalog.proficiencyBonus(fields.cr.value);
    const skillDefault = skill => abilityMod(intValue(fields.abilities[globalScope.CharacterSkillAbilities?.[skill]] || fields.abilities.wis, 10)) + proficiency();
    function addSkillRow(item = null) {
      const index = nextIndex();
      const used = new Set(skillRows.map(row => row.skill.value));
      const firstFree = skillOptions().map(([skill]) => skill).find(skill => !used.has(skill)) || "察覺";
      const row = element("div", "user-creature-row");
      const skill = selectInput(`uc-skill-${index}`, skillOptions(), item?.skill || firstFree);
      skill.setAttribute("aria-label", "技能");
      const bonus = numberInput(`uc-skill-bonus-${index}`, item?.bonus ?? skillDefault(skill.value), -10, 30);
      bonus.setAttribute("aria-label", "加值");
      const remove = smallButton("user-content-item__remove", "刪除", "刪除這項技能");
      row.append(skill, bonus, remove);
      const entry = { row, skill, bonus };
      skill.addEventListener("change", () => { bonus.value = String(skillDefault(skill.value)); schedulePreview(); syncPassive(); });
      remove.addEventListener("click", () => {
        skillRows.splice(skillRows.indexOf(entry), 1);
        row.remove();
        syncSkillTools();
        syncPassive();
        schedulePreview();
        addSkill.focus();
      });
      skillRows.push(entry);
      skillList.appendChild(row);
      syncSkillTools();
      return entry;
    }
    const syncSkillTools = () => { addSkill.disabled = skillRows.length >= CREATURE_LIMITS.skills; };
    addSkill.addEventListener("click", () => { addSkillRow().skill.focus(); syncPassive(); schedulePreview(); });
    const skillTools = element("div", "user-content-tools");
    skillTools.append(addSkill, skillNote);
    content.appendChild(box("屬性與技能", grid("user-creature-grid--abilities", ...abilityBoxes), subhead("技能"), skillList, skillTools));

    // 防禦、感官與語言
    const chipLines = {};
    function chipLine(key, labelText, table, values, max) {
      let selected = [...(values || [])];
      const line = element("div", "user-content-line user-creature-chipline");
      const body = element("div", "user-content-line__body user-creature-chips");
      const labelNode = element("span", "user-content-line__label", labelText);
      line.append(labelNode, body);
      const render = () => {
        body.replaceChildren();
        selected.forEach(value => {
          const chip = element("span", "user-creature-chip", table[value] || value);
          const remove = smallButton("user-creature-chip__remove", "×", `移除${table[value] || value}`);
          remove.addEventListener("click", () => { selected = selected.filter(item => item !== value); render(); schedulePreview(); });
          chip.appendChild(remove);
          body.appendChild(chip);
        });
        const pick = smallButton("user-content-add user-creature-chips__pick", "選擇…", `選擇${labelText}`);
        pick.addEventListener("click", async () => {
          const chosen = await pickCreatureKeys({ title: `選擇${labelText}`, entries: Object.entries(table), selected, max, trigger: pick });
          if (chosen) {
            selected = Object.keys(table).filter(item => chosen.includes(item));
            render();
            schedulePreview();
          }
        });
        body.appendChild(pick);
      };
      render();
      chipLines[key] = { line, get: () => [...selected] };
      return line;
    }
    const damageTable = bestiaryNames().damage;
    const conditionTable = bestiaryNames().condition;
    const languageTable = bestiaryNames().language;
    const senseRows = [];
    const senseList = element("div", "user-creature-rows");
    const addSense = smallButton("user-content-add", "＋感官");
    function addSenseRow(sense = null, feet = 60) {
      const index = nextIndex();
      const used = new Set(senseRows.map(row => row.sense.value));
      const row = element("div", "user-creature-row");
      const select = selectInput(`uc-sense-${index}`, CREATURE_SENSES.map(key => [key, creatureLabels().SENSE?.[key] || key]),
        sense || CREATURE_SENSES.find(key => !used.has(key)) || "darkvision");
      select.setAttribute("aria-label", "感官");
      const distance = numberInput(`uc-sense-feet-${index}`, feet, 5, 300);
      distance.step = "5";
      distance.setAttribute("aria-label", "距離（呎）");
      const remove = smallButton("user-content-item__remove", "刪除", "刪除這種感官");
      row.append(select, distance, element("span", "user-content-choice-text", "呎"), remove);
      const entry = { row, sense: select, feet: distance };
      remove.addEventListener("click", () => {
        senseRows.splice(senseRows.indexOf(entry), 1);
        row.remove();
        addSense.disabled = senseRows.length >= CREATURE_LIMITS.senses;
        schedulePreview();
        addSense.focus();
      });
      senseRows.push(entry);
      senseList.appendChild(row);
      addSense.disabled = senseRows.length >= CREATURE_LIMITS.senses;
      return entry;
    }
    addSense.addEventListener("click", () => { addSenseRow().sense.focus(); schedulePreview(); });
    const senseTools = element("div", "user-content-tools");
    senseTools.append(addSense, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.senses} 種`));
    fields.passive = numberInput("uc-passive", draft.passivePerception ?? 10, 0, 40);
    const passiveDefault = () => {
      const perception = skillRows.find(row => row.skill.value === "察覺");
      return 10 + (perception ? intValue(perception.bonus, 0) : abilityMod(intValue(fields.abilities.wis, 10)));
    };
    let passiveEdited = Boolean(existing || template) && draft.passivePerception !== (() => {
      const perception = (draft.skills || []).find(item => item.skill === "察覺");
      return 10 + (perception ? perception.bonus : abilityMod(draft.abilities.wis));
    })();
    fields.passive.addEventListener("input", () => { passiveEdited = true; });
    const syncPassive = () => { if (!passiveEdited) fields.passive.value = String(Math.min(40, Math.max(0, passiveDefault()))); };
    const passiveField = labeled("被動察覺", fields.passive);
    passiveField.appendChild(element("p", "user-content-note", "預設 10＋察覺（沒有察覺時用感知調整值）"));
    fields.telepathy = numberInput("uc-telepathy", draft.languages?.telepathy ?? "", 5, 1000);
    fields.telepathy.step = "5";
    content.appendChild(box("防禦、感官與語言",
      subhead("防禦"),
      ...Object.entries(CREATURE_DEFENSES).map(([key, label]) => chipLine(key, label, key === "conditionImmunities" ? conditionTable : damageTable, draft[key], 0)),
      subhead("感官（呎）"), senseList, senseTools,
      grid("user-creature-grid--2", passiveField, element("div")),
      subhead("語言"),
      chipLine("speaks", "會說", languageTable, draft.languages?.speaks, CREATURE_LIMITS.languages),
      chipLine("understands", "聽得懂但不會說", languageTable, draft.languages?.understands, CREATURE_LIMITS.languages),
      grid("user-creature-grid--2", labeled("心靈感應（呎）", fields.telepathy), element("div")),
      element("p", "user-content-note", "語言都沒填時，資料卡寫「語言 無」。")));

    // ── 條目 ──
    const attackRowsOf = ({ actionsOnly = false } = {}) => Object.entries(sections).flatMap(([key, section]) => actionsOnly && key !== "actions" ? [] : section.rows)
      .filter(row => row.kind === "attack").map(row => ({ id: row.id, name: row.name.value.trim() || "（還沒取名的攻擊）" }));
    const syncReferences = () => Object.values(sections).forEach(section => section.rows.forEach(row => row.refreshReferences()));

    function damageEditor(prefix, list) {
      const holder = element("div", "user-creature-damage");
      const rowsBox = element("div", "user-creature-rows");
      const add = smallButton("user-content-add", "＋再加一段傷害");
      const tools = element("div", "user-content-tools");
      tools.append(add, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.damageParts} 段`));
      holder.append(rowsBox, tools);
      const rows = [];
      const sync = () => {
        add.hidden = rows.length >= CREATURE_LIMITS.damageParts;
        tools.hidden = add.hidden;
        rows.forEach(row => { row.remove.hidden = rows.length <= 1; });
      };
      function addRow(item = null) {
        const index = nextIndex();
        const row = element("div", "user-creature-row user-creature-damage__row");
        const dice = textInput(`${prefix}-dice-${index}`, item?.dice || "1d6", 12, { truncate: false });
        dice.setAttribute("aria-label", "傷害骰式");
        const type = selectInput(`${prefix}-type-${index}`, Object.entries(damageTable), item?.type || Object.keys(damageTable)[0]);
        type.setAttribute("aria-label", "傷害類型");
        const average = element("span", "user-creature-damage__avg");
        const remove = smallButton("user-content-item__remove", "刪除", "刪除這段傷害");
        row.append(dice, type, average, remove);
        const entry = { row, dice, type, remove, average };
        const syncAverage = () => {
          const value = creatureDiceAverage(dice.value.trim());
          average.textContent = Number.isFinite(value) ? `平均 ${value}` : "格式像 1d8+3";
        };
        dice.addEventListener("input", syncAverage);
        syncAverage();
        remove.addEventListener("click", () => {
          rows.splice(rows.indexOf(entry), 1);
          row.remove();
          sync();
          schedulePreview();
          add.focus();
        });
        rows.push(entry);
        rowsBox.appendChild(row);
        sync();
        return entry;
      }
      add.addEventListener("click", () => { addRow().dice.focus(); schedulePreview(); });
      (list?.length ? list : [null]).forEach(item => addRow(item));
      return {
        box: holder,
        read(flag) {
          return rows.map(row => {
            const dice = row.dice.value.replace(/\s+/gu, "");
            if (!CREATURE_DICE_PATTERN.test(dice)) flag("骰式的寫法像 1d8+3（骰子用 d4、d6、d8、d10、d12、d20）。", row.dice);
            return { dice, type: row.type.value };
          });
        }
      };
    }

    function conditionOptions(withNone = true) {
      return [...(withNone ? [["", "無"]] : []), ...Object.entries(conditionTable)];
    }
    const sizeLimitOptions = () => [["", "不限"], ...optionList(creatureLabels().SIZE).map(([key, label]) => [key, `${label}或更小`])];

    // 各種類的欄位；read(flag) 回傳條目的那一部分（不含 id、name、uses）。
    const kindEditors = {
      attack(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const attack = value?.attack || { kind: "melee", bonus: 4, reach: 5 };
        const kind = selectInput(`uc-atk-kind-${index}`, optionList(creatureLabels().ATTACK), attack.kind);
        const bonus = numberInput(`uc-atk-bonus-${index}`, attack.bonus, -10, 30);
        const reach = numberInput(`uc-atk-reach-${index}`, attack.reach ?? 5, 5, 100);
        reach.step = "5";
        const near = numberInput(`uc-atk-range-near-${index}`, attack.range?.[0] ?? 30, 5, 1000);
        const far = numberInput(`uc-atk-range-far-${index}`, attack.range ? attack.range[1] ?? "" : 120, 5, 1000);
        near.setAttribute("aria-label", "射程（近，呎）");
        far.setAttribute("aria-label", "射程（遠，呎；選填）");
        const reachField = labeled("觸及（呎）", reach);
        const rangeField = element("div", "user-content-field");
        const rangeHead = element("div", "user-content-field__head");
        rangeHead.appendChild(element("span", "user-creature-label", "射程（呎）"));
        const rangeBody = element("div", "user-creature-row user-creature-range");
        rangeBody.append(near, element("span", "user-content-choice-text", "／"), far);
        rangeField.append(rangeHead, rangeBody);
        const syncKind = () => {
          reachField.hidden = kind.value === "ranged";
          rangeField.hidden = kind.value === "melee";
        };
        kind.addEventListener("change", syncKind);
        syncKind();
        const damage = damageEditor(`uc-atk-${index}`, value?.hit);
        const onHit = value?.onHit?.[0] || {};
        const condition = selectInput(`uc-atk-cond-${index}`, conditionOptions(), onHit.condition || "");
        const maxSize = selectInput(`uc-atk-size-${index}`, sizeLimitOptions(), onHit.maxSize || "");
        const escape = numberInput(`uc-atk-escape-${index}`, onHit.escapeDc ?? "", 5, 30);
        const until = creatureTextInput(`uc-atk-until-${index}`, onHit.until || "", CREATURE_LIMITS.until);
        const escapeField = labeled("掙脫 DC（選填）", escape);
        const untilField = field("持續到（選填）", until, CREATURE_LIMITS.until, { tips: true });
        const conditionExtra = grid("user-creature-grid--2", escapeField, untilField);
        const syncCondition = () => {
          maxSize.disabled = !condition.value;
          conditionExtra.hidden = !condition.value;
          escapeField.hidden = condition.value !== "grappled";
        };
        condition.addEventListener("change", syncCondition);
        syncCondition();
        const text = creatureTextInput(`uc-atk-text-${index}`, value?.text || "", CREATURE_LIMITS.note, { multiline: true });
        panel.append(grid("user-creature-grid--attack", labeled("攻擊種類", kind), labeled("命中加值", bonus), reachField, rangeField),
          element("span", "user-creature-label", "傷害"), damage.box,
          grid("user-creature-grid--2", labeled("命中後狀態", condition), labeled("體型上限", maxSize)), conditionExtra,
          field("補充說明（選填）", text, CREATURE_LIMITS.note, { tips: true }));
        return {
          panel,
          read(flag) {
            const attackValue = { kind: kind.value, bonus: intValue(bonus, NaN) };
            if (!isInt(attackValue.bonus, -10, 30)) flag("命中加值請填 −10～30 的整數。", bonus);
            if (kind.value !== "ranged") {
              attackValue.reach = intValue(reach, NaN);
              if (!isCreatureFeet(attackValue.reach, 5, 100)) flag("觸及請填 5～100 呎（5 的倍數）。", reach);
            }
            if (kind.value !== "melee") {
              // 遠的不填就是一個射程（「射程60呎」）。
              attackValue.range = far.value.trim() === "" ? [intValue(near, NaN)] : [intValue(near, NaN), intValue(far, NaN)];
              if (!attackValue.range.every(feet => isCreatureFeet(feet, 5, 1000)) || (attackValue.range.length === 2 && attackValue.range[0] >= attackValue.range[1])) {
                flag("射程請填 5～1000 呎（5 的倍數）；有遠射程時要比近的大，沒有就留空。", near);
              }
            }
            const result = { attack: attackValue, hit: damage.read(flag) };
            if (condition.value) {
              const effect = { condition: condition.value, ...(maxSize.value ? { maxSize: maxSize.value } : {}) };
              if (condition.value === "grappled" && escape.value.trim()) {
                effect.escapeDc = intValue(escape, NaN);
                if (!isInt(effect.escapeDc, 5, 30)) flag("掙脫 DC 請填 5～30。", escape);
              }
              const untilText = until.value.trim();
              if (untilText) effect.until = untilText;
              result.onHit = [effect];
            }
            const note = text.value.replace(/\r\n?/gu, "\n").trim();
            if (note) result.text = note;
            return result;
          }
        };
      },
      save(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const save = value?.save || { ability: "dex", dc: 12, targetText: "" };
        const ability = selectInput(`uc-save-ability-${index}`, ABILITIES, save.ability);
        const dc = numberInput(`uc-save-dc-${index}`, save.dc, 5, 30);
        const target = creatureTextInput(`uc-save-target-${index}`, save.targetText || "", CREATURE_LIMITS.target);
        const failureKind = selectInput(`uc-save-fail-${index}`, [["", "無"], ["damage", "受到傷害"], ["condition", "陷入狀態"]],
          save.failure ? "damage" : save.onFail ? "condition" : "");
        const damage = damageEditor(`uc-save-${index}`, save.failure);
        const condition = selectInput(`uc-save-cond-${index}`, conditionOptions(false), save.onFail?.[0]?.condition || Object.keys(conditionTable)[0]);
        const until = creatureTextInput(`uc-save-until-${index}`, save.onFail?.[0]?.until || "", CREATURE_LIMITS.until);
        const conditionBox = grid("user-creature-grid--2", labeled("狀態", condition), field("持續到（選填）", until, CREATURE_LIMITS.until, { tips: true }));
        const success = selectInput(`uc-save-success-${index}`, [["", "沒有效果"], ["half", "傷害減半"]], save.success || "");
        const successField = labeled("成功時", success);
        const syncFailure = () => {
          damage.box.hidden = failureKind.value !== "damage";
          conditionBox.hidden = failureKind.value !== "condition";
          successField.hidden = failureKind.value !== "damage";
        };
        failureKind.addEventListener("change", syncFailure);
        syncFailure();
        const text = creatureTextInput(`uc-save-text-${index}`, value?.text || "", CREATURE_LIMITS.note, { multiline: true });
        panel.append(grid("user-creature-grid--2", labeled("豁免屬性", ability), labeled("豁免 DC", dc)),
          field("目標", target, CREATURE_LIMITS.target, { tips: true, note: "例如「20呎內的每個生物」「一個看得見的生物」" }),
          labeled("失敗時", failureKind), damage.box, conditionBox, successField,
          field("補充說明（選填）", text, CREATURE_LIMITS.note, { tips: true }));
        return {
          panel,
          read(flag) {
            const result = { save: { ability: ability.value, dc: intValue(dc, NaN), targetText: target.value.trim() } };
            if (!isInt(result.save.dc, 5, 30)) flag("豁免 DC 請填 5～30。", dc);
            if (!result.save.targetText) flag("請寫目標（例如「20呎內的每個生物」）。", target, !target.value.length);
            if (failureKind.value === "damage") {
              result.save.failure = damage.read(flag);
              if (success.value === "half") result.save.success = "half";
            } else if (failureKind.value === "condition") {
              result.save.onFail = [{ condition: condition.value, ...(until.value.trim() ? { until: until.value.trim() } : {}) }];
            }
            const note = text.value.replace(/\r\n?/gu, "\n").trim();
            if (note) result.text = note;
            return result;
          }
        };
      },
      multi(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const parts = [];
        const list = element("div", "user-creature-rows");
        const add = smallButton("user-content-add", "＋再加一種攻擊");
        const tools = element("div", "user-content-tools");
        tools.append(add, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.multiParts} 種；只能選這隻「動作」裡的攻擊條目`));
        const empty = element("p", "user-content-note", "「動作」裡還沒有攻擊條目：先加一個「攻擊」條目，再回來選。");
        panel.append(element("span", "user-creature-label", "進行哪些攻擊"), empty, list, tools);
        function addPart(item = null) {
          const partIndex = nextIndex();
          const partRow = element("div", "user-creature-row");
          const ref = selectInput(`uc-multi-ref-${partIndex}`, [], "");
          ref.setAttribute("aria-label", "攻擊");
          ref.dataset.wanted = item?.ref || "";
          const count = selectInput(`uc-multi-count-${partIndex}`, Array.from({ length: CREATURE_LIMITS.multiCount }, (_, i) => [String(i + 1), `${i + 1} 次`]), String(item?.count || 2));
          count.setAttribute("aria-label", "次數");
          const remove = smallButton("user-content-item__remove", "刪除", "刪除這種攻擊");
          partRow.append(ref, count, remove);
          const part = { row: partRow, ref, count, remove };
          remove.addEventListener("click", () => { parts.splice(parts.indexOf(part), 1); partRow.remove(); sync(); schedulePreview(); add.focus(); });
          ref.addEventListener("change", () => { ref.dataset.wanted = ref.value; });
          parts.push(part);
          list.appendChild(partRow);
          refresh();
          return part;
        }
        function refresh() {
          const attacks = attackRowsOf({ actionsOnly: true });
          parts.forEach(part => {
            const wanted = part.ref.dataset.wanted || part.ref.value;
            part.ref.replaceChildren(...attacks.map(item => new Option(item.name, item.id)));
            if (wanted && !attacks.some(item => item.id === wanted)) part.ref.appendChild(new Option("（找不到的攻擊）", wanted));
            part.ref.value = wanted || attacks[0]?.id || "";
          });
          empty.hidden = attacks.length > 0;
          sync();
        }
        const sync = () => {
          add.disabled = parts.length >= CREATURE_LIMITS.multiParts;
          parts.forEach(part => { part.remove.hidden = parts.length <= 1; });
        };
        add.addEventListener("click", () => { addPart().ref.focus(); schedulePreview(); });
        (value?.multiattack?.length ? value.multiattack : [null]).forEach(item => addPart(item));
        return {
          panel, refresh,
          read(flag) {
            const attacks = new Set(attackRowsOf({ actionsOnly: true }).map(item => item.id));
            const multiattack = parts.map(part => ({ ref: part.ref.value, count: Number(part.count.value) }));
            multiattack.forEach((item, partIndex) => { if (!attacks.has(item.ref)) flag("請選「動作」裡的攻擊條目。", parts[partIndex].ref); });
            if (new Set(multiattack.map(item => item.ref)).size !== multiattack.length) flag("同一種攻擊只能列一次，如需攻擊多次請修改次數。", parts[parts.length - 1].ref);
            return { multiattack };
          }
        };
      },
      common(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const options = commonAbilityOptions();
        const select = selectInput(`uc-common-${index}`, options.map(option => [option.id, option.name]), value?.std || options[0]?.id || "");
        if (value?.std && !options.some(option => option.id === value.std)) select.appendChild(new Option(value.std, value.std));
        select.value = value?.std || options[0]?.id || "";
        const attack = selectInput(`uc-common-attack-${index}`, [], "");
        attack.dataset.wanted = value?.params?.attack || "";
        const attackField = labeled("用哪個攻擊", attack);
        const emptyAttack = element("p", "user-content-note", "這項能力要指一個攻擊條目：先加一個「攻擊」條目。");
        attackField.appendChild(emptyAttack);
        panel.append(labeled("能力", select), attackField,
          element("p", "user-content-note", options.length ? "句子照怪物資料的寫法，主詞換成簡稱。撲擊、甩尾、祕法潛行還要選用哪一個攻擊。" : "怪物資料還沒載入，暫時不能選常見能力。"));
        const needsAttack = () => commonAbility(select.value)?.attack === true;
        function refresh() {
          const attacks = attackRowsOf();
          const wanted = attack.dataset.wanted || attack.value;
          attack.replaceChildren(...attacks.map(item => new Option(item.name, item.id)));
          if (wanted && !attacks.some(item => item.id === wanted)) attack.appendChild(new Option("（找不到的攻擊）", wanted));
          attack.value = wanted || attacks[0]?.id || "";
          attackField.hidden = !needsAttack();
          emptyAttack.hidden = attacks.length > 0;
        }
        select.addEventListener("change", () => { refresh(); row.syncTitle(); });
        attack.addEventListener("change", () => { attack.dataset.wanted = attack.value; });
        return {
          panel, refresh,
          read(flag) {
            if (!select.value) flag("請選一項能力。", select);
            const result = { std: select.value };
            if (needsAttack()) {
              if (!attackRowsOf().some(item => item.id === attack.value)) flag("請選這隻的攻擊條目。", attack);
              result.params = { attack: attack.value };
            }
            return result;
          },
          defaultName: () => commonAbility(select.value)?.name || ""
        };
      },
      text(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const text = creatureTextInput(`uc-text-${index}`, value?.text || "", CREATURE_LIMITS.text, { multiline: true });
        text.rows = 3;
        panel.appendChild(field("說明", text, CREATURE_LIMITS.text, { tips: true }));
        return {
          panel,
          read(flag) {
            const body = text.value.replace(/\r\n?/gu, "\n").trim();
            if (!body) flag("說明不能只有空白。", text, !text.value.length);
            return { text: body };
          }
        };
      },
      trigger(row, value, index) {
        const panel = element("div", "user-creature-kind-panel");
        const trigger = creatureTextInput(`uc-trigger-${index}`, value?.trigger || "", CREATURE_LIMITS.trigger);
        const response = creatureTextInput(`uc-response-${index}`, value?.response || "", CREATURE_LIMITS.response, { multiline: true });
        panel.append(field("觸發", trigger, CREATURE_LIMITS.trigger, { tips: true }), field("回應", response, CREATURE_LIMITS.response, { tips: true }));
        return {
          panel,
          read(flag) {
            const result = { trigger: trigger.value.trim(), response: response.value.replace(/\r\n?/gu, "\n").trim() };
            if (!result.trigger) flag("觸發不能只有空白。", trigger, !trigger.value.length);
            if (!result.response) flag("回應不能只有空白。", response, !response.value.length);
            return result;
          }
        };
      }
    };

    function createEntrySection(key, list) {
      const definition = CREATURE_SECTIONS[key];
      const node = element("section", "user-content-section user-creature-section");
      node.dataset.creatureSection = key;
      const head = element("div", "user-content-section__head");
      const count = element("span", "user-content-counter");
      head.append(element(key === "legendary" ? "h4" : "h3", "user-content-section__title", definition.label), count);
      const listNode = element("div", "user-content-list");
      const add = smallButton("user-content-add", `＋${definition.label}`);
      const tools = element("div", "user-content-tools");
      tools.append(add, element("span", "user-content-note", `最多 ${definition.max} 項`));
      node.append(head, listNode, tools);
      const section = { key, node, list: listNode, rows: [], add, count };
      sections[key] = section;
      section.sync = () => {
        add.disabled = section.rows.length >= definition.max;
        count.textContent = section.rows.length ? `${section.rows.length}／${definition.max}` : "";
        section.rows.forEach((row, rowIndex) => {
          row.up.disabled = rowIndex === 0;
          row.down.disabled = rowIndex === section.rows.length - 1;
        });
      };
      add.addEventListener("click", () => {
        const row = createEntryRow(section, null, true);
        row.name.focus();
        syncReferences();
        schedulePreview();
      });
      (list || []).forEach(entry => createEntryRow(section, entry, false));
      section.sync();
      return section;
    }

    function createEntryRow(section, value, open) {
      const index = nextIndex();
      const id = value?.id || `e${++entrySeq}`;
      const kinds = CREATURE_SECTIONS[section.key].kinds;
      const startKind = value ? creatureEntryKind(value) : CREATURE_DEFAULT_KIND[section.key];
      const details = element("details", "user-subclass-feature user-creature-entry");
      details.open = open;
      details.dataset.entryId = id;
      const summary = element("summary");
      const sum = element("div", "user-creature-entry__sum");
      const title = element("span", "user-subclass-feature__title");
      const tools = element("span", "user-subclass-feature__tools");
      const up = smallButton("user-content-icon-button", "↑", "上移這一項");
      const down = smallButton("user-content-icon-button", "↓", "下移這一項");
      const remove = smallButton("user-content-item__remove", "刪除", "刪除這一項");
      tools.append(up, down, remove);
      const line = element("p", "user-creature-entry__line");
      sum.append(title, tools, line);
      summary.appendChild(sum);
      const body = element("div", "user-subclass-feature__body");
      const name = textInput(`uc-entry-name-${index}`, value?.name || "", CREATURE_LIMITS.entryName);
      const uses = section.key === "legendary" ? null : selectInput(`uc-entry-uses-${index}`, CREATURE_USES, usesValue(value?.uses));
      const headGrid = grid("user-creature-grid--2", field("名稱", name, CREATURE_LIMITS.entryName), ...(uses ? [labeled("使用次數", uses)] : []));
      const kindSwitch = element("div", "user-creature-kinds");
      kindSwitch.setAttribute("role", "group");
      kindSwitch.setAttribute("aria-label", "種類");
      const row = { id, details, title, line, up, down, remove, name, uses, kind: startKind, editors: {}, extras: extrasOf(value, CREATURE_ENTRY_KEYS) };
      const kindButtons = kinds.map(kind => {
        const button = smallButton("", CREATURE_ENTRY_KINDS[kind]);
        button.dataset.kind = kind;
        button.addEventListener("click", () => setKind(kind));
        kindSwitch.appendChild(button);
        return button;
      });
      body.append(headGrid, ...(kinds.length > 1 ? [kindSwitch] : []));
      kinds.forEach(kind => {
        const editor = kindEditors[kind](row, kind === startKind ? value : null, index);
        row.editors[kind] = editor;
        body.appendChild(editor.panel);
      });
      function setKind(kind) {
        row.kind = kind;
        kindButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.kind === kind)));
        Object.entries(row.editors).forEach(([key, editor]) => { editor.panel.hidden = key !== kind; });
        row.syncTitle();
        syncReferences();
        schedulePreview();
      }
      row.refreshReferences = () => Object.values(row.editors).forEach(editor => editor.refresh?.());
      row.syncTitle = () => {
        const text = name.value.trim() || row.editors[row.kind]?.defaultName?.() || "";
        title.replaceChildren(text ? document.createTextNode(text) : element("small", "", "（還沒取名）"));
        const usesLabel = uses?.value ? CREATURE_USES.find(([key]) => key === uses.value)?.[1] : "";
        title.appendChild(element("small", "", ` ${CREATURE_ENTRY_KINDS[row.kind]}${usesLabel ? `・${usesLabel}` : ""}`));
      };
      row.read = (flag, strict) => {
        const entryName = name.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "").trim() || row.editors[row.kind]?.defaultName?.() || "";
        if (!entryName) {
          if (strict) flag("名稱不能只有空白。", name, !name.value.length);
        }
        const entry = { id, name: entryName || "（還沒取名）", ...row.extras };
        const usesData = usesFromValue(uses?.value);
        if (usesData) entry.uses = usesData;
        Object.assign(entry, row.editors[row.kind].read(strict ? flag : () => {}));
        return entry;
      };
      name.addEventListener("input", () => { row.syncTitle(); syncReferences(); });
      uses?.addEventListener("change", row.syncTitle);
      const move = offset => event => {
        event.preventDefault();
        const position = section.rows.indexOf(row);
        const target = position + offset;
        if (position < 0 || target < 0 || target >= section.rows.length) return;
        section.rows.splice(position, 1);
        section.rows.splice(target, 0, row);
        section.list.insertBefore(details, offset < 0 ? section.rows[target + 1].details : section.rows[target - 1].details.nextSibling);
        section.sync();
        schedulePreview();
        (offset < 0 ? up : down).focus();
      };
      up.addEventListener("click", move(-1));
      down.addEventListener("click", move(1));
      remove.addEventListener("click", event => {
        event.preventDefault();
        section.rows = section.rows.filter(item => item !== row);
        details.remove();
        section.sync();
        syncReferences();
        schedulePreview();
        (section.rows[0]?.details.querySelector("summary") || section.add).focus();
      });
      // 點開條目：預覽捲到那一段並框一下。
      details.addEventListener("toggle", () => { if (details.open) focusPreviewEntry(id); });
      details.append(summary, body);
      section.list.appendChild(details);
      section.rows.push(row);
      setKind(startKind);
      section.sync();
      return row;
    }

    ["traits", "actions", "bonusActions", "reactions"].forEach(key => content.appendChild(createEntrySection(key, draft[key]).node));

    // 傳奇動作、巢穴（選填）
    const legend = element("details", "user-content-box user-creature-legend");
    legend.open = Boolean(draft.legendary || draft.lair);
    legend.appendChild(element("summary", "", "傳奇動作、巢穴（選填）"));
    fields.legendUses = selectInput("uc-legend-uses", Array.from({ length: CREATURE_LIMITS.legendaryUses }, (_, i) => [String(i + 1), String(i + 1)]), String(draft.legendary?.uses || 3));
    fields.legendLair = selectInput("uc-legend-lair", [["", "一樣"], ...Array.from({ length: CREATURE_LIMITS.legendaryLair }, (_, i) => [String(i + 1), String(i + 1)])], String(draft.legendary?.lair || ""));
    const legendSection = createEntrySection("legendary", draft.legendary?.actions);
    fields.lairText = creatureTextInput("uc-lair-text", draft.lair?.text || "", CREATURE_LIMITS.lairText, { multiline: true });
    const lairLists = {};
    function lairList(key, labelText, items) {
      const holder = element("div", "user-creature-lair");
      const listNode = element("div", "user-creature-rows");
      const add = smallButton("user-content-add", `＋${labelText}`);
      const tools = element("div", "user-content-tools");
      tools.append(add, element("span", "user-content-note", `最多 ${CREATURE_LIMITS.lairItems} 項`));
      holder.append(element("span", "user-creature-label", labelText), listNode, tools);
      const rows = [];
      const sync = () => { add.disabled = rows.length >= CREATURE_LIMITS.lairItems; };
      function addItem(item = null) {
        const index = nextIndex();
        const itemBox = element("div", "user-creature-lair__item");
        const name = textInput(`uc-lair-${key}-name-${index}`, item?.name || "", CREATURE_LIMITS.entryName);
        const text = creatureTextInput(`uc-lair-${key}-text-${index}`, item?.text || "", CREATURE_LIMITS.lairItemText, { multiline: true });
        const remove = smallButton("user-content-item__remove", "刪除", `刪除這項${labelText}`);
        itemBox.append(field("名稱", name, CREATURE_LIMITS.entryName), field("說明", text, CREATURE_LIMITS.lairItemText, { tips: true }), remove);
        const entry = { itemBox, name, text };
        remove.addEventListener("click", () => { rows.splice(rows.indexOf(entry), 1); itemBox.remove(); sync(); schedulePreview(); add.focus(); });
        rows.push(entry);
        listNode.appendChild(itemBox);
        sync();
        return entry;
      }
      add.addEventListener("click", () => { addItem().name.focus(); schedulePreview(); });
      (items || []).forEach(item => addItem(item));
      lairLists[key] = {
        read(flag, strict) {
          return rows.map(row => {
            const itemName = row.name.value.trim();
            const itemText = row.text.value.replace(/\r\n?/gu, "\n").trim();
            if (strict && !itemName) flag("名稱不能只有空白。", row.name, !row.name.value.length);
            if (strict && !itemText) flag("說明不能只有空白。", row.text, !row.text.value.length);
            return { name: itemName || "（還沒取名）", text: itemText };
          });
        }
      };
      return holder;
    }
    legend.append(subhead("傳奇動作"),
      grid("user-creature-grid--2", labeled("每輪次數", fields.legendUses), labeled("在巢穴中的次數", fields.legendLair)),
      element("p", "user-content-note", "開頭那段說明（在另一個生物的回合結束後……）由網站產生；沒有傳奇動作條目時這兩個次數不用填。"),
      legendSection.node,
      subhead("巢穴"),
      field("巢穴描述", fields.lairText, CREATURE_LIMITS.lairText, { tips: true }),
      lairList("actions", "巢穴動作", draft.lair?.actions?.list),
      lairList("effects", "區域效應", draft.lair?.effects?.list));
    content.appendChild(legend);

    const totals = element("p", "user-content-counter user-content-totals user-creature-totals");
    content.appendChild(totals);
    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個生物");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmCreatureDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    // 初值
    (draft.skills || []).forEach(item => addSkillRow(item));
    Object.entries(draft.senses || {}).forEach(([sense, feet]) => addSenseRow(sense, feet));
    syncHover();
    syncReferences();

    // ── 自動算的數字、合計、改名提醒 ──
    function syncAuto() {
      const dex = intValue(fields.abilities.dex, 10);
      if (!initiativeEdited) fields.initiative.value = String(Math.min(20, Math.max(-10, abilityMod(dex))));
      const average = creatureDiceAverage(fields.hp.value.replace(/\s+/gu, ""));
      hpNote.textContent = Number.isFinite(average) && average >= 1 ? `平均 ${average}（自動算）` : "寫法像 4d8+4";
      const xp = creatureLabels().XP_BY_CR?.[fields.cr.value];
      xpOut.textContent = `${xp === undefined ? "—" : String(xp).replace(/\B(?=(\d{3})+(?!\d))/gu, ",")}／+${proficiency()}`;
      ABILITIES.forEach(([id]) => {
        const score = intValue(fields.abilities[id], 10);
        const save = fields.saves[id];
        save.mod.textContent = `調整值 ${signedText(abilityMod(score))}`;
        save.value.hidden = !save.check.checked;
      });
      syncPassive();
      const used = Array.from(content.querySelectorAll("[data-creature-text]"), input => input.value.trim().length).reduce((a, b) => a + b, 0);
      totals.textContent = `文字合計 ${used}／${CREATURE_LIMITS.total}`;
      totals.classList.toggle("user-content-counter--full", used > CREATURE_LIMITS.total);
      const newName = fields.name.value.trim();
      const references = base && newName !== base.name ? creatureNameReferences(base.name, { exceptId: base.id }) : [];
      renameWarning.hidden = !references.length;
      renameWarning.textContent = references.length ? `⚠ 改名後，${references.join("、")}說明裡的 {${base.name}} 會失效，變成普通文字。` : "";
    }
    ABILITIES.forEach(([id]) => {
      fields.saves[id].check.addEventListener("change", () => {
        const save = fields.saves[id];
        if (save.check.checked && save.value.value.trim() === "") save.value.value = String(abilityMod(intValue(fields.abilities[id], 10)) + proficiency());
        syncAuto();
      });
    });

    // ── 讀表單：strict 時檢查並標錯誤，回傳內容庫形狀的生物（或 false）；不 strict 時盡量畫得出來（預覽用） ──
    function readCreature(strict, flag = () => {}) {
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      const creature = { id: existing?.id || "user-creature-preview0", name: name || "（還沒取名）", ...extrasOf(existing, CREATURE_KEYS) };
      if (strict) {
        if (!name) flag("名稱不能只有空白。", fields.name, !fields.name.value.length);
        else {
          const problem = creatureNameProblem(name, existing?.id || "");
          if (problem) flag(problem, fields.name);
        }
      }
      const self = stripControls(fields.self.value).trim();
      if (self) {
        if (strict && /[{}]/u.test(self)) flag("簡稱不能有大括號。", fields.self);
        creature.self = self;
      }
      const nameEn = stripControls(fields.nameEn.value).trim();
      if (nameEn) creature.nameEn = nameEn;
      const intro = stripControls(fields.intro.value).trim();
      if (strict && fields.intro.value.length > CREATURE_LIMITS.intro) flag(`怪物介紹不可超過 ${CREATURE_LIMITS.intro} 字。`, fields.intro);
      if (intro) creature.intro = intro;
      Object.assign(creature, { size: fields.size.value, type: fields.type.value, alignment: fields.alignment.value, cr: fields.cr.value });
      creature.ac = intValue(fields.ac, strict ? NaN : 10);
      if (strict && !isInt(creature.ac, 1, 30)) flag("AC 請填 1～30。", fields.ac);
      creature.initiative = intValue(fields.initiative, strict ? NaN : 0);
      if (strict && !isInt(creature.initiative, -10, 20)) flag("先攻請填 −10～+20。", fields.initiative);
      const dice = fields.hp.value.replace(/\s+/gu, "");
      if (strict && !(CREATURE_DICE_PATTERN.test(dice) && creatureDiceAverage(dice) >= 1)) flag("HP 骰式的寫法像 4d8+4（平均至少 1）。", fields.hp);
      creature.hp = { dice: CREATURE_DICE_PATTERN.test(dice) || strict ? dice : "1d8" };
      creature.speed = {};
      CREATURE_SPEEDS.forEach(mode => {
        const input = fields.speed[mode];
        if (input.value.trim() === "" && mode !== "walk") return;
        const feet = input.value.trim() === "" ? 0 : intValue(input, NaN);
        if (strict && !isCreatureFeet(feet, mode === "walk" ? 0 : 5)) flag(`${creatureLabels().SPEED?.[mode] || mode}速度請填 ${mode === "walk" ? 0 : 5}～300 呎（5 的倍數）。`, input);
        if (Number.isFinite(feet) && (mode === "walk" || feet > 0)) creature.speed[mode] = feet;
      });
      if (creature.speed.fly && fields.hover.input.checked) creature.speed.hover = true;
      creature.abilities = Object.fromEntries(ABILITIES.map(([id, label]) => {
        const score = intValue(fields.abilities[id], strict ? NaN : 10);
        if (strict && !isInt(score, 1, 30)) flag(`${label}請填 1～30。`, fields.abilities[id]);
        return [id, score];
      }));
      const saves = {};
      ABILITIES.forEach(([id, label]) => {
        const save = fields.saves[id];
        if (!save.check.checked) return;
        const bonus = intValue(save.value, strict ? NaN : 0);
        if (strict && !isInt(bonus, -10, 30)) flag(`${label}豁免請填 −10～30。`, save.value);
        saves[id] = bonus;
      });
      if (Object.keys(saves).length) creature.saves = saves;
      if (skillRows.length) {
        creature.skills = skillRows.map(row => {
          const bonus = intValue(row.bonus, strict ? NaN : 0);
          if (strict && !isInt(bonus, -10, 30)) flag("技能加值請填 −10～30。", row.bonus);
          return { skill: row.skill.value, bonus };
        });
        if (strict && new Set(creature.skills.map(item => item.skill)).size !== creature.skills.length) flag("同一個技能只能列一次。", skillRows[skillRows.length - 1].skill);
      }
      Object.keys(CREATURE_DEFENSES).forEach(key => { const list = chipLines[key].get(); if (list.length) creature[key] = list; });
      if (senseRows.length) {
        creature.senses = {};
        senseRows.forEach(row => {
          const feet = intValue(row.feet, strict ? NaN : 60);
          if (strict && !isCreatureFeet(feet)) flag("感官距離請填 5～300 呎（5 的倍數）。", row.feet);
          if (strict && creature.senses[row.sense.value] !== undefined) flag("同一種感官只能列一次。", row.sense);
          creature.senses[row.sense.value] = feet;
        });
      }
      creature.passivePerception = intValue(fields.passive, strict ? NaN : 10);
      if (strict && !isInt(creature.passivePerception, 0, 40)) flag("被動察覺請填 0～40。", fields.passive);
      const speaks = chipLines.speaks.get();
      const understands = chipLines.understands.get();
      const telepathy = fields.telepathy.value.trim() === "" ? null : intValue(fields.telepathy, NaN);
      if (strict && telepathy !== null && !isCreatureFeet(telepathy, 5, 1000)) flag("心靈感應請填 5～1000 呎（5 的倍數）。", fields.telepathy);
      if (speaks.length || understands.length || telepathy) {
        creature.languages = { ...(speaks.length ? { speaks } : {}), ...(understands.length ? { understands } : {}), ...(Number.isFinite(telepathy) && telepathy ? { telepathy } : {}) };
      }
      ["traits", "actions", "bonusActions", "reactions"].forEach(key => {
        if (sections[key].rows.length) creature[key] = sections[key].rows.map(row => row.read(flag, strict));
      });
      if (legendSection.rows.length) {
        creature.legendary = { uses: Number(fields.legendUses.value), ...(fields.legendLair.value ? { lair: Number(fields.legendLair.value) } : {}),
          actions: legendSection.rows.map(row => row.read(flag, strict)) };
      }
      const lairText = fields.lairText.value.replace(/\r\n?/gu, "\n").trim();
      const lairActions = lairLists.actions.read(flag, strict);
      const lairEffects = lairLists.effects.read(flag, strict);
      if (lairText || lairActions.length || lairEffects.length) {
        creature.lair = { ...(lairText ? { text: lairText } : {}), ...(lairActions.length ? { actions: { list: lairActions } } : {}), ...(lairEffects.length ? { effects: { list: lairEffects } } : {}) };
      }
      if (entrySeq > 0) creature.entrySeq = entrySeq;
      if (strict) {
        const used = creatureTextTotal(creature);
        const first = content.querySelector("[data-creature-text]");
        if (used > CREATURE_LIMITS.total && first) flag(`文字合計已達 ${CREATURE_LIMITS.total} 字（目前 ${used} 字），請縮短說明。`, first);
      }
      return creature;
    }

    // ── 預覽 ──
    const previewVisible = () => getComputedStyle(preview).display !== "none";
    function renderPreview() {
      globalScope.clearTimeout(previewTimer);
      previewTimer = 0;
      syncAuto();
      let card = null;
      try { card = toCreatureCard(readCreature(false)); } catch (_error) { card = null; }
      previewTitle.textContent = fields.name.value.trim() || "（還沒取名）";
      const html = card ? catalog.renderCard(card) : null;
      // 資料卡由 bestiary.js 從結構產生（玩家的文字已跳脫）。
      if (html) previewCard.innerHTML = html;
      else previewCard.textContent = "資料卡無法預覽，請先修正有標示的欄位。";
      Object.values(sections).forEach(section => section.rows.forEach(row => {
        const entryHtml = card ? catalog.renderEntry(card, row.id) : null;
        const holder = document.createElement("div");
        holder.innerHTML = entryHtml || "";
        holder.querySelector("p > strong")?.remove();
        row.line.textContent = holder.textContent.trim();
      }));
    }
    function schedulePreview() {
      if (previewTimer) return;
      previewTimer = globalScope.setTimeout(renderPreview, 120);
    }
    function focusPreviewEntry(entryId) {
      if (previewTimer) renderPreview();
      if (!previewVisible()) return;
      const paragraph = previewCard.querySelector(`[data-bestiary-entry="${CSS.escape(entryId)}"]`);
      if (!paragraph) return;
      preview.scrollTop += paragraph.getBoundingClientRect().top - preview.getBoundingClientRect().top - 40;
      previewCard.querySelectorAll(".user-creature-preview__focus").forEach(item => item.classList.remove("user-creature-preview__focus"));
      paragraph.classList.add("user-creature-preview__focus");
    }
    ["input", "change"].forEach(type => content.addEventListener(type, schedulePreview));

    // 從怪物資料複製：挑一隻（只列怪物資料），轉成欄位後換一個新的編輯視窗（編號照舊）。
    copyButton.addEventListener("click", async () => {
      if (snapshot() !== initialSnapshot || existing) {
        const decision = await globalScope.AppDialog.requestDecision({
          title: "換掉目前填的內容？", message: "複製會用那隻怪物的欄位換掉這裡現在的內容。", trigger: copyButton,
          actions: [{ label: "取消", value: false }, { label: "換掉", intent: "danger", value: true }]
        });
        if (decision !== true) return;
      }
      const chosen = await globalScope.BestiaryViewer?.openPicker?.({ title: "從怪物資料複製", trigger: copyButton, eligible: row => !row.user,
        chooseLabel: "複製", cardChooseLabel: "複製這隻" });
      if (typeof chosen !== "string" || !chosen) return;
      try { await catalog.load(); } catch (_error) { return; }
      const srd = catalog.get(chosen);
      if (!srd) return;
      const { draft: copied, notes } = creatureDraftFromSrd(srd);
      dialogControls?.close({ copy: copied, notes, from: srd.name });
    });

    const snapshot = () => JSON.stringify([Object.values(sections).map(section => section.rows.map(row => [row.id, row.kind])),
      Object.fromEntries(Object.entries(chipLines).map(([key, line]) => [key, line.get()])),
      Array.from(content.querySelectorAll("input, select, textarea"), control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = template ? "" : snapshot();

    // 錯誤：照其他編輯視窗（紅框、欄位下方一行；空白的必填只標紅框與計數；摘要「有 N 個欄位要修正」）。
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
      content.querySelectorAll(".user-subclass-feature[data-invalid]").forEach(item => item.removeAttribute("data-invalid"));
      summaryLine.replaceChildren();
    }
    ["input", "change"].forEach(type => content.addEventListener(type, event => {
      if (event.target?.getAttribute?.("aria-invalid") === "true") clearFieldError(event.target);
    }));
    function showErrors(errors) {
      clearErrors();
      const actions = wrap.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      if (wrap.dataset.tab !== "edit") tabButtons[0].click();
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        input.setAttribute("aria-invalid", "true");
        input.closest(".user-creature-legend")?.setAttribute("open", "");
        const details = input.closest(".user-subclass-feature");
        if (details) {
          details.open = true;
          details.dataset.invalid = "true";
        }
        const counterOutput = counters.get(input);
        if (silent && counterOutput) {
          counterOutput.classList.add("user-content-counter--invalid");
          describedBy.set(input, input.getAttribute("aria-describedby"));
          input.setAttribute("aria-describedby", [counterOutput.id, input.getAttribute("aria-describedby")].filter(Boolean).join(" "));
        } else if (fieldMessages.has(input)) {
          setFieldMessage(input, message, "error");
        } else {
          input.title = message;
        }
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const creature = readCreature(true, flag);
      if (errors.length) return showErrors(errors);
      if (!existing) creature.id = createCreatureId();
      return normalizeCreature(creature) || fail("生物資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (creatures = session.state.creatures || []) => {
      if (!base) return null;
      const stored = creatures.find(item => item.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個生物剛在其他分頁刪除了" : "這個生物剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存生物」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
      copyButton.disabled = unreadable || !dataReady;
    }
    function askConflict(kind) {
      const deleted = kind === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個生物已在其他分頁刪除，要怎麼處理？" : "這個生物已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下這個生物。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    renderPreview();
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創生物" : "新增自創生物",
        variant: "user-creature-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(wrap);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存生物",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(creatureWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const creature = readDraft();
          if (!creature) return false;
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            const conflict = compareWithBase(stored.library.creatures);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                if (load() === "ok") refreshCreatureViews();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          const written = await commitCreature(creature, { expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(creatureWriteFailureMessage(written));
          return true;
        }
      });
    } finally {
      globalScope.clearTimeout(previewTimer);
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome?.copy) return openCreatureEditor(creatureId, trigger, { template: { ...outcome.copy, ...(existing ? { id: existing.id } : {}) }, copyNotes: outcome.notes, copiedFrom: outcome.from });
    if (outcome === true) result = "saved";
    else if (outcome === "delete" && existing) {
      // 刪除時清掉目前角色的異獸夥伴（21.29 第 20 項）；說明裡的 {名稱} 不改（之後照原文顯示），書籤留著不顯示。
      const usedAsCompanion = creatureInUse(existing.id);
      const druidUse = creatureDruidUse(existing.id);
      const removed = await commitCreature(existing, { remove: true });
      if (removed.ok) {
        // 德魯伊的已知形態（5e）：比照異獸夥伴拿掉；正變成它時一起解除，不退次數。
        if (druidUse.known || druidUse.current) {
          const tabletop = globalScope.TabletopMode;
          tabletop?.commitDruidOperation?.("forget", { key: existing.id }, tabletop.getDruidContext().token);
        }
        if (usedAsCompanion) {
          companionInput().value = "";
          globalScope.syncBeastCompanionBlocks?.();
          globalScope.updateClassFeatureChoiceReminder?.();
          globalScope.saveAllFields?.();
        }
        globalScope.AppDialog.notify(`已刪除自創生物「${existing.name}」。`, { tone: "success" });
        result = "deleted";
      } else {
        if (removed.reason !== "cancel") globalScope.AppDialog.notify(creatureWriteFailureMessage(removed), { tone: "warning" });
      }
    }
    return result;
  }

  // 目錄名稱（裝備欄位的值）：「名稱(自訂)」。
  const itemCatalogName = item => globalScope.MagicItemCatalog?.toUserItemName?.(item.name) || `${item.name}${USER_ITEM_NAME_SUFFIX}`;
  const itemById = id => (session.state.items || []).find(item => item.id === id) || null;

  /** 內容庫的一件 → MagicItemCatalog 的規則（形狀同內容檔魔法物品）。說明不放進規則：物品詳情由 renderUserItemDetail() 用 DOM 組。 */
  function toItemRule(item) {
    const rule = { id: item.id, name: itemCatalogName(item), nameEn: item.nameEn, source: "user", rarity: item.rarity, attunement: item.attunement === true };
    if (item.kind === "wondrous") {
      Object.assign(rule, { category: "wondrous", group: "wearable", use: item.use });
      if (item.weight !== undefined) rule.weight = item.weight;
    } else if (item.kind === "weapon") {
      // 新武器：基本款就是它自己（目錄名稱），定義與中文欄位交給 index.html 的武器定義層（getUserWeaponDefinition、getUserWeapons）。
      const name = itemCatalogName(item);
      // base.label 是物品詳情副標括號裡的字（「武器（特殊近戰），常見」），不寫目錄名稱。
      Object.assign(rule, { category: "weapon", base: { fixed: name, label: `${NEW_WEAPON_CATEGORIES[item.weapon.category]}${NEW_WEAPON_KINDS[item.weapon.kind]}` },
        weapon: newWeaponDefinition(item, name), legacyWeapon: newWeaponLegacy(item, name) });
      const pounds = poundsOf(item.weapon.weight);
      if (pounds !== null) rule.weight = pounds;
    } else if (item.kind === "armor" && item.armor.category === "shield") {
      // 新盾牌：AC +2、熟練與重量照網站的盾牌（基本款「盾牌」）。
      Object.assign(rule, { category: "armor", base: { fixed: "盾牌" } });
    } else if (item.kind === "armor") {
      const name = itemCatalogName(item);
      Object.assign(rule, { category: "armor", base: { fixed: name, label: NEW_ARMOR_CATEGORIES[item.armor.category] }, legacyArmor: newArmorLegacy(item, name) });
      const pounds = poundsOf(item.armor.weight);
      if (pounds !== null) rule.weight = pounds;
    } else {
      const baseKind = itemBaseKind(item.base);
      Object.assign(rule, { category: baseKind === "weapon" ? "weapon" : "armor", base: { fixed: item.base } });
      if (item.damageType) rule.effects = { damageType: item.damageType };
      if (item.masteries) rule.masteries = [...item.masteries];
    }
    // 數值加值（7c）：認得的鍵交給 getActiveMagicEffects()（照內建魔法物品算），不認得的不交。
    // 手寫的 condition（6b 原樣保存的格式，編輯視窗不會產生）照內建魔法物品的意思交給計算：unarmored 沒穿護甲也沒拿盾牌時、held 拿在手上時，整件物品的效果才算。
    const effects = Object.fromEntries(Object.entries(item.effects || {}).filter(([key, value]) => ITEM_EFFECT_KEYS.includes(key)
      || (key === "condition" && ITEM_EFFECT_CONDITIONS.includes(value))));
    if (Object.keys(effects).length) rule.effects = { ...(rule.effects || {}), ...copyState(effects) };
    // 次數池與施法（6c）：和內建魔法物品同一種形狀（magic-item.schema.json 的 pools／actions）。
    const pools = itemPools(item);
    if (pools.length) rule.pools = pools.map(({ id, label, max, recover, amount }) => ({
      id, label, max, ...(recover ? { recover } : {}), ...(amount !== undefined ? { amount } : {})
    }));
    const cost = row => row.cost ? { pool: row.pool || ITEM_POOL_ID, cost: row.maxCost ? [row.cost, row.maxCost] : row.cost } : {};
    const actions = [
      ...(item.spells || []).map(row => ({ id: `s${row.n}`, spell: row.spell, ...cost(row), ...(row.level ? { level: row.level } : {}),
        ...(row.saveDc !== undefined ? { saveDc: row.saveDc, attackBonus: row.attackBonus } : { stats: "yours" }) })),
      ...(item.uses || []).map(row => ({ id: `u${row.n}`, name: row.name, type: row.type, text: row.text, ...cost(row) }))
    ];
    if (actions.length) rule.actions = actions;
    return rule;
  }

  // 新武器的屬性 → { id, …數值 }（同 tools/equipment-content/weapons.js）。
  const newWeaponProperty = property => typeof property === "string" ? { id: property }
    : property.thrown ? { id: "thrown", range: property.thrown } : property.versatile ? { id: "versatile", dice: property.versatile }
      : { id: "ammunition", range: property.ammunition.range, ammo: property.ammunition.ammo };
  // 新武器 → EQUIPMENT_WEAPON_DEFINITIONS 的一筆（規則判斷讀）。
  function newWeaponDefinition(item, name) {
    const weapon = item.weapon;
    const properties = weapon.properties.map(newWeaponProperty);
    const find = id => properties.find(property => property.id === id);
    const definition = { name, category: weapon.category, kind: weapon.kind, damage: { ...weapon.damage }, properties: properties.map(property => property.id), mastery: newWeaponMasteries(weapon)[0] || "", masteries: [...newWeaponMasteries(weapon)] };
    if (find("thrown")) definition.thrownRange = [...find("thrown").range];
    if (find("ammunition")) definition.ammunition = { range: [...find("ammunition").range], ammo: find("ammunition").ammo };
    if (find("versatile")) definition.versatileDice = find("versatile").dice;
    return definition;
  }
  // 新武器的屬性文字（「投擲 (射程 20/60)」「兩用 (1d10)」「彈藥 (射程 80/320；箭矢)」），同 tools/equipment-content/weapons.js。
  function newWeaponPropertyText(property) {
    const label = NEW_WEAPON_PROPERTIES[property.id];
    if (property.id === "thrown") return `${label} (射程 ${property.range[0]}/${property.range[1]})`;
    if (property.id === "versatile") return `${label} (${property.dice})`;
    if (property.id === "ammunition") return `${label} (射程 ${property.range[0]}/${property.range[1]}；${property.ammo})`;
    return label;
  }
  // 新武器 → 武器清單的一筆（中文欄位：攻擊列、裝備摘要、PDF 讀）。
  function newWeaponLegacy(item, name) {
    const texts = item.weapon.properties.map(newWeaponProperty).map(newWeaponPropertyText);
    return { 名稱: name, 傷害: `${item.weapon.damage.dice} ${NEW_WEAPON_DAMAGE_TYPES[item.weapon.damage.type]}`, 精通: newWeaponMasteries(item.weapon).join("、") || null, masteries: [...newWeaponMasteries(item.weapon)],
      重量: item.weapon.weight || null, 價格: null, 屬性1: texts[0] ?? "--", 屬性2: texts[1] ?? null, 屬性3: texts[2] ?? null, 屬性4: texts[3] ?? null };
  }
  // 新護甲 → 護甲清單的一筆（中文欄位同 armors；特殊護甲另帶 dexRule：AC 的敏捷照哪一種算法，character-rules.js 的 getArmorClassFormula）。
  function newArmorLegacy(item, name) {
    const armor = item.armor;
    return { 名稱: name, AC: String(armor.ac), 力量需求: armor.strength ? `力量 ${armor.strength}` : "--", 隱匿懲罰: armor.stealthDisadvantage ? "劣勢" : "--",
      重量: armor.weight || "--", 價格: "--", 分類: NEW_ARMOR_CATEGORIES[armor.category], ...(armor.category === "special" ? { dexRule: armor.dex } : {}) };
  }

  // ── 自訂物品這個效果來源（character-rules.js 的 getActiveEffectSources() 讀）：生效中的自訂物品的 grants ──
  // 生效照魔法物品（isMagicItemEntryActive：需同調的已同調、穿戴／手持／攜帶，有基本款的要裝備著；荒野形態時那一格要選穿戴）。同一件作品有好幾筆時只算一次。
  let itemGrantCache = null;
  // 物品欄一變（穿戴、同調、裝備、刪除）就重算：inventory:change 是同步派送的，同一個流程裡接著讀也是新的。
  if (typeof document !== "undefined") document.addEventListener("inventory:change", () => { itemGrantCache = null; });
  function getActiveItemEffectSources({ wildShape } = {}) {
    if (!(session.state.items || []).some(item => item.grants)) return [];
    const inventory = globalScope.Inventory;
    if (!inventory || typeof globalScope.isMagicItemEntryActive !== "function") return [];
    if (wildShape === undefined) wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.();
    // 變身、解除或換穿戴時，同一串同步更新也可能讀到兩種裝備狀態。
    const wearKey = wildShape ? ["armor", "main", "off", "other"].map(slot => Number(wildShape[slot] === true)).join("") : "";
    if (itemGrantCache?.wearKey === wearKey) return itemGrantCache.sources;
    const context = { wildShape };
    const seen = new Set();
    const sources = inventory.entries().flatMap((entry) => {
      const item = isUserItemId(entry.magic?.id) ? itemById(entry.magic.id) : null;
      if (!item?.grants || seen.has(item.id) || !globalScope.isMagicItemEntryActive(entry, context)) return [];
      seen.add(item.id);
      return [{ source: { kind: "item", id: item.id, label: item.name }, effects: copyState(item.grants) }];
    });
    itemGrantCache = { wearKey, sources };
    Promise.resolve().then(() => { itemGrantCache = null; });
    return sources;
  }

  // 自訂物品的跑團提示（生效中的；接在自訂專長、自訂魔能祈喚後面，getUserFeatHintEntries 讀）。
  function getUserItemHintEntries(panel) {
    if (!(session.state.items || []).some(item => item.hint?.panels.includes(panel))) return [];
    const inventory = globalScope.Inventory;
    if (!inventory || typeof globalScope.isMagicItemEntryActive !== "function") return [];
    const wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.() || null;
    const seen = new Set();
    const values = getUserTextValues();
    return inventory.entries().flatMap((entry) => {
      const item = isUserItemId(entry.magic?.id) ? itemById(entry.magic.id) : null;
      if (!item?.hint?.panels.includes(panel) || seen.has(item.id) || !globalScope.isMagicItemEntryActive(entry, wildShape ? { wildShape } : {})) return [];
      seen.add(item.id);
      const text = substituteUserText(item.summary || item.text || "", values);
      const detail = textBlocks(text).filter(block => block.kind !== "spacer").map(block => plainInline(block.text)).join("");
      return [{ label: item.name, detail, ...(item.hint.group ? { group: item.hint.group } : {}) }];
    });
  }

  // 「效果：…」一行的文字（物品詳情；hideGrantLine 時不列）。
  // 數值加值（effects，7c）接在不改數字的效果後面。
  const itemGrantLine = item => item.hideGrantLine ? ""
    : grantsText({ ...(item.grants || {}), ...grantsFromItemEffects(item.effects) }, [], { compact: true, item: true });

  /**
   * 物品詳情（魔法商店的 renderDetail 交給這裡；物品欄視窗與分享頁共用）：說明（純文字，數值填空寫成說明）、
   * 「效果：…」一行，以及「到「自創房規資料庫」編輯 ›」（分享模式沒有）。玩家的文字一律 textContent。找不到作品時回傳 false。
   */
  function renderUserItemDetail(container, itemId, { readOnly = false } = {}) {
    const item = itemById(itemId);
    if (!item || typeof document === "undefined") return false;
    appendEnglishName(container, item.nameEn);
    if (item.text) appendClassText(container, describeUserText(item.text));
    if (item.transformationCr && !item.hideGrantLine) {
      const { target, maxCr } = item.transformationCr;
      const label = target === "all" ? "全部變身能力" : target === "druid-wild-shape" ? "荒野形態"
        : getTransformationTargets().find(([id]) => id === target)?.[1] || "找不到的變身能力";
      container.append(element("p", "user-item-detail__effects", `${label}的 CR 上限提高到 ${maxCr}。`));
    }
    const grantLine = itemGrantLine(item);
    if (grantLine) {
      const line = element("p", "user-item-detail__effects");
      line.append(element("strong", "", "效果："), document.createTextNode(`${grantLine}。`));
      container.appendChild(line);
    }
    if (!readOnly && globalScope.SHARE_MODE !== true && libraryStatus === "ok" && !writesLocked) {
      const link = element("button", "user-item-detail__edit", "到「自創房規資料庫」編輯");
      link.type = "button";
      link.appendChild(element("span", "user-item-detail__arrow", " ›"));
      link.addEventListener("click", async () => {
        link.closest(".app-dialog")?.querySelector(".app-dialog__close")?.click();
        await openItemEditor(itemId, null);
      });
      const line = element("p", "user-item-detail__edit-line");
      line.appendChild(link);
      container.appendChild(line);
    }
    return true;
  }

  // 目前角色物品欄裡這件作品的使用狀況：{ count, slots: [主手…], worn, attuned }。
  const ITEM_SLOT_LABELS = Object.freeze({ mainHand: "主手", offHand: "副手", armor: "護甲", shield: "主手 2 的盾牌" });
  function itemUsage(itemId) {
    const entries = (globalScope.Inventory?.entries?.() || []).filter(entry => entry.magic?.id === itemId);
    return { entries, count: entries.reduce((sum, entry) => sum + entry.quantity, 0),
      slots: entries.filter(entry => entry.slot).map(entry => ITEM_SLOT_LABELS[entry.slot] || entry.slot),
      worn: entries.some(entry => entry.worn), attuned: entries.some(entry => entry.attuned) };
  }
  // 總覽的「目前角色：物品欄 1 件・裝備於主手」；沒有時是空字串。
  function itemUsageText(itemId) {
    const usage = itemUsage(itemId);
    if (!usage.count) return "";
    const parts = [`物品欄 ${usage.count} 件`];
    if (usage.slots.length) parts.push(`裝備於${usage.slots.join("、")}`);
    if (usage.worn) parts.push("穿戴中");
    if (usage.attuned) parts.push("同調中");
    return parts.join("・");
  }
  // 總覽與「從資料庫選」的第二行：「奇物・非常見・需同調」「魔法武器・長劍・非常見」。
  function itemMetaText(item, { weight = false } = {}) {
    const parts = item.kind === "wondrous" ? [ITEM_KINDS.wondrous]
      : item.kind === "weapon" ? ["武器", `${NEW_WEAPON_CATEGORIES[item.weapon.category]}${NEW_WEAPON_KINDS[item.weapon.kind]}`]
        : item.kind === "armor" ? [NEW_ARMOR_CATEGORIES[item.armor.category] === "盾牌" ? "盾牌" : `護甲・${NEW_ARMOR_CATEGORIES[item.armor.category]}`]
          : [itemBaseKind(item.base) === "weapon" ? "魔法武器" : "魔法護甲", item.base];
    parts.push(itemRarityLabel(item.rarity));
    if (item.attunement) parts.push("需同調");
    // 第 6c 步：「充能 7・法術 3・用法 1」。
    itemPools(item).forEach(pool => parts.push(`${pool.label} ${pool.max}`));
    if (item.spells?.length) parts.push(`法術 ${item.spells.length}`);
    if (item.uses?.length) parts.push(`用法 ${item.uses.length}`);
    if (weight) {
      const pounds = item.kind === "wondrous" ? item.weight : item.kind === "weapon" ? poundsOf(item.weapon.weight)
        : item.kind === "armor" ? (item.armor.category === "shield" ? globalScope.Inventory?.getCatalogItem?.("盾牌")?.weight : poundsOf(item.armor.weight))
          : globalScope.Inventory?.getCatalogItem?.(item.base)?.weight;
      if (Number.isFinite(pounds)) parts.push(`${Math.round(pounds * 100) / 100} 磅`);
    }
    return parts.join("・");
  }

  /** 物品欄「從資料庫選」：[{ id, name, meta, request }]，request 是 Inventory.add() 的一筆（數量另給）。 */
  function getItemPickerEntries() {
    return (session.state.items || []).map(item => ({ id: item.id, name: item.name, meta: [item.nameEn, itemMetaText(item, { weight: true })].filter(Boolean).join("・"),
      request: { ...(itemBaseItemId(item) ? { itemId: itemBaseItemId(item) } : {}), magic: { id: item.id } } }));
  }
  // 物品欄那一筆的 itemId（基本款）：魔法武器・護甲是基本款品名，新武器、新護甲是自己的目錄名稱（新盾牌是「盾牌」），奇物沒有。
  function itemBaseItemId(item) {
    if (item.kind === "base") return item.base;
    if (item.kind === "armor" && item.armor.category === "shield") return "盾牌";
    if (item.kind === "weapon" || item.kind === "armor") return itemCatalogName(item);
    return "";
  }

  // 寫進內容庫；renames（[[舊目錄名稱, 新目錄名稱]]）交給 sheet-attacks.js 的 afterUserItemsChange()，同一批更新目前角色的裝備欄位再對應物品欄（規劃 22.6 第 3 點）。
  let pendingItemRenames = [];
  async function commitItem(item, { remove = false, expectedRevision, renames = [] } = {}) {
    const result = await writeLibrary(current => {
      if (workspaceOptions && remove && current.items.some(work => work.id === item.id
        && stableJson(work) !== stableJson(item))) return { fail: { reason: "stale" } };
      const list = current.items || [];
      const exists = list.some(entry => entry.id === item.id);
      const items = remove ? list.filter(entry => entry.id !== item.id) : exists ? list.map(entry => entry.id === item.id ? item : entry) : [...list, item];
      if (!remove && !exists && items.length > ADD_LIMITS.items) return { fail: { reason: "limit", kind: "items", limit: ADD_LIMITS.items, over: items.length - ADD_LIMITS.items } };
      return { next: { ...current, items } };
    }, {
      expectedRevision,
      beforeAdopt() {
        pendingItemRenames = renames;
        // 武器改名也要換掉目前角色按名稱保存的武器精通，交易失敗時保留原值。
        renames.forEach(([from, to]) => Object.values(subclassPicks).forEach(picks => {
          if (Array.isArray(picks?.mastery)) picks.mastery = picks.mastery.map(value => value === from ? to : value);
        }));
      }
    });
    if (result.ok) globalScope.saveAllFields?.();
    return result;
  }

  // 掛上自訂物品之後（開頁、儲存、刪除、其他分頁改了內容庫）：通知 index.html 重畫裝備下拉與物品欄、重算效果。
  function notifyItemsChange() {
    const renames = pendingItemRenames;
    pendingItemRenames = [];
    globalScope.afterUserItemsChange?.(renames);
  }

  function itemWriteFailureMessage(result) {
    if (libraryStatus !== "ok") return `無法儲存：${statusMessage(libraryStatus)}`;
    if (result.reason === "limit") return `無法儲存：自創物品已達上限（${ADD_LIMITS.items} 件），可能是在其他分頁新增的。如需新增，請先刪除不需要的作品。`;
    return writeFailureMessage(result);
  }

  const itemRetainsDeletedTemplate = entry => Boolean(entry.crafted || entry.storedSpell || isArmorModeBoundUid(entry.uid));

  async function confirmItemDelete(item, trigger) {
    const usage = itemUsage(item.id);
    const ordinary = usage.entries.filter(entry => !itemRetainsDeletedTemplate(entry));
    const craftedCount = usage.entries.filter(entry => entry.crafted).length;
    const hasStoredSpell = usage.entries.some(entry => entry.storedSpell);
    const hasBoundArmorMode = usage.entries.some(entry => isArmorModeBoundUid(entry.uid));
    const extra = session.state.classes.some(record => classCraftingTemplates(record).some(template => template.id === item.id))
      ? "使用這件模板的方案會保留選擇。重新加入同一件作品後，可繼續製作。" : "";
    const effects = [];
    if (ordinary.length) {
      const slots = ordinary.filter(entry => entry.slot).map(entry => ITEM_SLOT_LABELS[entry.slot] || entry.slot);
      const slotText = slots.length ? `${slots.join("、")}會改為未裝備。` : "";
      const max = itemNoteDescMax();
      const truncated = (item.text || "").length > max ? `說明只保留前 ${max} 字。` : "";
      const ordinaryCount = ordinary.reduce((count, entry) => count + entry.quantity, 0);
      const ordinaryEffect = ordinary.length === usage.entries.length
        ? `刪除後，物品欄中的「${item.name}」會變成一般物品：保留名稱、重量和說明，但不再有效果。`
        : `其中 ${ordinaryCount} 件會轉成一般物品，保留名稱、重量和說明，移除魔法效果。`;
      effects.push(`${ordinaryEffect}${truncated}${slotText}`);
    }
    if (craftedCount) effects.push(`${craftedCount} 件成品會留在物品欄，保留裝備位置與期限。重新加入同一件作品後會恢復物品資料。`);
    if (hasStoredSpell) effects.push("有儲存法術的物品會留在物品欄，保留裝備位置、儲存的法術與剩餘次數。重新加入同一件作品後，才能繼續使用儲存的法術。");
    if (hasBoundArmorMode) effects.push("有護甲模式綁定的物品會保留在物品欄，模式效果會暫停。重新加入同一件作品後，符合能力條件並穿上該件護甲即可恢復。");
    if (!effects.length && !extra) effects.push("刪除後，角色卡就無法再選用這個作品。");
    if (extra) effects.push(extra);
    const detail = [usage.slots.length ? `裝備於${usage.slots.join("、")}` : "", usage.worn ? "穿戴中" : ""].filter(Boolean).join("、");
    const holding = usage.count ? `目前角色正在使用：\n• 物品欄 ${usage.count} 件${detail ? `（${detail}）` : ""}\n\n` : "";
    const message = `${holding}${effects.join("\n")}${holding ? "\n\n" : ""}${DELETE_RESTORE_TEXT}`;
    const decision = await globalScope.AppDialog.requestDecision({
      title: `刪除自創物品「${item.name}」？`, message, trigger,
      actions: [{ label: "取消", value: false }, { label: "刪除", intent: "danger", value: true }]
    });
    return decision === true;
  }

  // 成品、已儲法的物品與綁定模式的護甲保留 UID、裝備與模板參照。其他物品沿原流程轉為一般物品。
  function convertDeletedItem(item, previousEntries) {
    const inventory = globalScope.Inventory;
    if (!inventory || inventory.isTextOnly?.()) return;
    const weight = item.kind === "wondrous" ? item.weight : item.kind === "weapon" ? poundsOf(item.weapon.weight) ?? undefined
      : item.kind === "armor" ? (item.armor.category === "shield" ? inventory.getCatalogItem?.("盾牌")?.weight : poundsOf(item.armor.weight) ?? undefined)
        : inventory.getCatalogItem?.(item.base)?.weight;
    const ordinary = previousEntries.filter(entry => !itemRetainsDeletedTemplate(entry));
    if (globalScope.clearInventoryEquipmentByUid) globalScope.clearInventoryEquipmentByUid(ordinary);
    ordinary.forEach(({ uid }) => {
      inventory.replaceEntry?.(uid, { name: item.name, ...(Number.isFinite(weight) ? { weight } : {}), ...(item.text ? { desc: item.text } : {}) });
    });
  }

  /**
   * 編輯（itemId 省略為新增）；回傳 { saved: 作品 ID }、"deleted" 或 false（取消）。
   * options.prefill：{ name, text }（物品欄自訂物品視窗的捷徑帶入的名稱與描述，規劃 21.15）。
   * 欄位：種類（新增時，奇物／魔法武器・護甲）、名稱、稀有度、使用方式或基本款、說明、效果（不改數字的九種，只有固定值）、跑團提示。
   */
  // ── 自訂物品的次數與施法（第 6c 步，規劃 21.34）：編輯視窗「效果」下面三塊「次數」「施放法術」「其他用法」。
  // 讀出來的形狀見 ITEM_KEYS 旁的註解；「充能」這個字跟著次數名稱換（每次 N 次珠子、隨意施放，不消耗珠子）。
  const ITEM_RECOVER_NOTES = Object.freeze({ dawn: "到物品詳情按「黎明恢復」補回", longRest: "跑團休息完成時自動補回", shortRest: "跑團休息完成時自動補回" });
  const numberOptions = (from, to, text = value => String(value)) => Array.from({ length: to - from + 1 }, (_, index) => [String(from + index), text(from + index)]);
  function createItemChargeEditor({ draft, nextIndex }) {
    const pools = [];
    let poolSeq = draft.poolSeq || 0;
    const poolBox = element("fieldset", "user-content-box user-content-compact user-item-pool");
    poolBox.appendChild(element("legend", "", "使用次數（選填）"));
    const poolList = element("div", "user-item-pools");
    const addPool = element("button", "user-content-add", "＋新增一組次數");
    addPool.type = "button";
    poolBox.append(poolList, addPool, element("p", "user-content-note", "多個法術或用法可以共用同一組次數。"));
    let actionSeq = Number.isInteger(draft.actionSeq) ? draft.actionSeq : 0;
    const renders = new Set();
    const choiceText = text => element("span", "user-content-choice-text", text);
    // 擲骰、固定 DC 與攻擊的下拉選單在窄螢幕時整組移到下一行。
    const group = (...items) => {
      const wrap = element("span", "user-item-charge__group");
      wrap.append(...items);
      return wrap;
    };
    function refreshPools() {
      addPool.disabled = pools.length >= ITEM_POOL_LIMITS.pools || poolSeq >= ITEM_POOL_LIMITS.seq;
      pools.forEach((pool, index) => { pool.up.disabled = index === 0; });
      renders.forEach(render => render());
    }
    function addPoolRow(id, pool0) {
      const prefix = id === ITEM_POOL_ID ? "user-item-pool" : `user-item-pool-${id}`;
      const wrap = element("div", "user-item-pool-row");
      wrap.dataset.poolId = id;
      const poolOn = choice("checkbox", { id: prefix + "-on", checked: true, text: "啟用這組次數" });
      const title = element("strong", "user-item-pool__title");
      const poolBody = element("div", "user-item-pool__body");
      const poolLabelInput = textInput(prefix + "-label", pool0?.label || (id === ITEM_POOL_ID ? "充能" : "充能" + (poolSeq + 1)), ITEM_POOL_LIMITS.label);
      poolLabelInput.classList.add("user-item-pool__label");
      poolLabelInput.setAttribute("aria-label", "次數名稱");
      const poolLabel = () => cleanName(poolLabelInput.value.replace(TEXT_CONTROL_CHARS_GLOBAL, "")) || "次數";
      const poolMax = numberInput(prefix + "-max", pool0?.max ?? 3, 1, ITEM_POOL_LIMITS.max);
      poolMax.classList.add("user-item-pool__max");
      poolMax.setAttribute("aria-label", "最多幾次");
      const recover0 = pool0 ? pool0.recover || "none" : "dawn";
      const recoverName = prefix + "-recover";
      const recoverChoices = [...Object.entries(ITEM_POOL_RECOVERS), ["none", "不恢復"]].map(([value, text]) =>
        choice("radio", { name: recoverName, id: `${recoverName}-${value}`, value, checked: recover0 === value, text }));
      const recoverTicks = element("div", "user-content-ticks");
      recoverTicks.append(...recoverChoices.map(item => item.row));
      const recoverNote = element("p", "user-content-note user-item-pool__recover-note");
      const amount0 = pool0?.amount;
      const dice0 = typeof amount0 === "string" ? amount0.match(ITEM_POOL_DICE_PATTERN) : null;
      const amountKind0 = Number.isInteger(amount0) ? "fixed" : dice0 ? "dice" : "all";
      const amountName = prefix + "-amount";
      const amountFixed = numberInput(prefix + "-amount-fixed", Number.isInteger(amount0) ? amount0 : 1, 1, ITEM_POOL_LIMITS.max);
      amountFixed.setAttribute("aria-label", "固定恢復幾次");
      const diceCount = selectInput(prefix + "-dice-count", numberOptions(1, 4), dice0?.[1] || "1");
      diceCount.setAttribute("aria-label", "骰子數");
      const diceSides = selectInput(prefix + "-dice-sides", ["3", "4", "6", "8", "10", "12"].map(value => [value, value]), dice0?.[2] || "6");
      diceSides.setAttribute("aria-label", "骰子面數");
      const dicePlus = selectInput(prefix + "-dice-plus", numberOptions(0, 6), dice0?.[3] || "0");
      dicePlus.setAttribute("aria-label", "加值");
      const diceGroup = group(diceCount, choiceText("d"), diceSides, choiceText("＋"), dicePlus);
      const allChoice = choice("radio", { name: amountName, id: `${amountName}-all`, value: "all", checked: amountKind0 === "all", text: "全部" });
      const fixedChoice = choice("radio", { name: amountName, id: `${amountName}-fixed`, value: "fixed", checked: amountKind0 === "fixed", text: "固定", extra: [amountFixed, "次"] });
      const diceChoice = choice("radio", { name: amountName, id: `${amountName}-dice`, value: "dice", checked: amountKind0 === "dice", text: "擲骰", extra: [diceGroup] });
      const diceNote = element("span", "user-content-choice-text user-item-pool__dice-note", "只有黎明恢復能擲骰");
      diceChoice.row.appendChild(diceNote);
      const amountTicks = element("div", "user-content-ticks user-content-ticks--stack");
      amountTicks.append(allChoice.row, fixedChoice.row, diceChoice.row);
      const amountLine = compactLine("恢復量", amountTicks);
      poolBody.append(compactLine("次數名稱", poolLabelInput, choiceText("例如充能、珠子"), fieldMessages.get(poolLabelInput)).line,
        compactLine("最多", poolMax, choiceText("次"), fieldMessages.get(poolMax)).line,
        compactLine("恢復", recoverTicks, recoverNote).line, amountLine.line,
        element("p", "user-content-note", "用完最後一次的後果（例如擲 d20 毀壞）請寫在說明。"));
      wrap.append(title, poolOn.row, poolBody);
      const recoverValue = () => recoverChoices.find(item => item.input.checked)?.input.value || "dawn";
      function syncPool() {
        poolBody.hidden = !poolOn.input.checked;
        const recover = recoverValue();
        recoverNote.textContent = ITEM_RECOVER_NOTES[recover] || "";
        recoverNote.hidden = !ITEM_RECOVER_NOTES[recover];
        amountLine.line.hidden = recover === "none";
        // 擲骰只有黎明（休息自動恢復只認固定數字）：其他時機停用、藏起下拉、旁邊一句說明。
        const dawn = recover === "dawn";
        if (!dawn && diceChoice.input.checked) allChoice.input.checked = true;
        diceChoice.input.disabled = !dawn;
        diceChoice.row.classList.toggle("is-disabled", !dawn);
        diceGroup.hidden = !dawn;
        diceNote.hidden = dawn;
      }
      const up = element("button", "user-content-add", "上移");
      up.type = "button";
      const remove = element("button", "user-content-item__remove", "刪除這組次數");
      remove.type = "button";
      wrap.append(up, remove);
      const row = { id, up, poolLabel, enabled: () => poolOn.input.checked, read(flag, stripControls) {
        if (!poolOn.input.checked) return null;
        const label = stripControls(poolLabelInput.value).trim();
        if (!label) flag("請填次數名稱。", poolLabelInput);
        else if (!cleanName(label) || label.length > ITEM_POOL_LIMITS.label) flag(`次數名稱請填 1～${ITEM_POOL_LIMITS.label} 字。`, poolLabelInput);
        const max = Number(poolMax.value);
        if (!isIntIn(max, 1, ITEM_POOL_LIMITS.max)) flag(`最多請填 1～${ITEM_POOL_LIMITS.max} 次。`, poolMax);
        const pool = { ...extrasOf(pool0, [...ITEM_POOL_KEYS, "id"]), id, label, max };
        const recover = recoverValue();
        if (recover !== "none") {
          pool.recover = recover;
          if (fixedChoice.input.checked) {
            const amount = Number(amountFixed.value);
            if (!isIntIn(amount, 1, isIntIn(max, 1, ITEM_POOL_LIMITS.max) ? max : ITEM_POOL_LIMITS.max)) flag(`固定恢復請填 1～${max} 次。`, amountFixed);
            pool.amount = amount;
          } else if (diceChoice.input.checked && recover === "dawn") {
            pool.amount = `${diceCount.value}d${diceSides.value}${dicePlus.value !== "0" ? ` + ${dicePlus.value}` : ""}`;
          }
        }
        return pool;
      } };
      up.addEventListener("click", () => {
        const index = pools.indexOf(row);
        if (index < 1) return;
        poolList.insertBefore(wrap, wrap.previousElementSibling);
        pools.splice(index, 1);
        pools.splice(index - 1, 0, row);
        refreshPools();
      });
      remove.addEventListener("click", () => {
        pools.splice(pools.indexOf(row), 1);
        wrap.remove();
        refreshPools();
      });
      wrap.addEventListener("change", () => { syncPool(); refreshPools(); });
      title.textContent = poolLabel();
      poolLabelInput.addEventListener("input", () => { title.textContent = poolLabel(); refreshPools(); });
      poolList.appendChild(wrap);
      pools.push(row);
      syncPool();
      refreshPools();
    }
    // 新作品首次新增沿用舊版 charges，刪除後不重用，避免已有花費改扣另一組。
    let firstPool = draft.poolSeq === undefined && !draft.id;
    addPool.addEventListener("click", () => {
      if (addPool.disabled) return;
      addPoolRow(firstPool ? ITEM_POOL_ID : "p" + ++poolSeq, null);
      firstPool = false;
    });
    const savedPools = itemPools(draft);
    savedPools.forEach(pool => addPoolRow(pool.id, pool));
    refreshPools();

    // 法術與其他用法共用花費。只有尚未選過組別且需扣次數時才預選第一個可用組別。
    const noPools = "請先新增或啟用一組使用次數。";
    const missingPool = "原本選的這組次數已停用或刪除，請重新選擇。";
    function costControls(id, row, spell) {
      const modeName = `${id}-cost-mode`;
      const paid = row ? row.cost !== 0 : pools.some(pool => pool.enabled());
      const free = choice("radio", { name: modeName, id: `${modeName}-free`, value: "free", checked: !paid, text: "不消耗次數" });
      const each = choice("radio", { name: modeName, id: `${modeName}-each`, value: "each", checked: paid, text: "消耗次數" });
      const ticks = element("div", "user-content-ticks");
      ticks.append(free.row, each.row);
      const modeLine = compactLine(spell ? "施放花費" : "使用花費", ticks).line;
      const poolSelect = selectInput(id + "-pool", [], "");
      poolSelect.setAttribute("aria-label", "使用哪一組");
      const poolLine = compactLine("使用哪一組", poolSelect, attachFieldMessage(poolSelect)).line;
      const costSelect = selectInput(`${id}-cost`, numberOptions(1, ITEM_POOL_LIMITS.cost), String(row?.cost || 1));
      costSelect.setAttribute("aria-label", "每次扣除幾次");
      const unit = choiceText("");
      const costLine = compactLine("每次扣除", costSelect, unit, attachFieldMessage(costSelect)).line;
      const upcast = choice("checkbox", { id: `${id}-upcast`, checked: Boolean(row?.maxCost), text: spell ? "允許多花次數升環" : "允許多花次數" });
      const maxSelect = selectInput(`${id}-max-cost`, numberOptions(2, ITEM_POOL_LIMITS.cost), String(row?.maxCost || Math.min(ITEM_POOL_LIMITS.cost, (row?.cost || 1) + 2)));
      maxSelect.setAttribute("aria-label", "一次最多花幾次");
      const maxRow = compactLine("一次最多花", maxSelect, choiceText("次"), attachFieldMessage(maxSelect)).line;
      maxRow.classList.add("user-item-charge__max");
      if (spell) maxRow.appendChild(element("p", "user-content-note", "每多花 1 次，法術提高 1 環。"));
      const upcastWrap = element("div", "user-item-charge__upcast");
      upcastWrap.append(upcast.row, maxRow);
      let selected = row?.pool || (row?.cost ? ITEM_POOL_ID : "");
      let selectedLabel = "";
      function sync(cantrip = false) {
        const active = pools.filter(pool => pool.enabled());
        if (each.input.checked && !selected && active.length) selected = active[0].id;
        const current = active.find(pool => pool.id === selected);
        poolSelect.replaceChildren(...active.map(pool => new Option(pool.poolLabel(), pool.id)));
        if (current) selectedLabel = current.poolLabel();
        else {
          const previous = new Option(selectedLabel || "請選擇", selected);
          previous.disabled = true;
          poolSelect.prepend(previous);
        }
        poolSelect.value = selected;
        poolLine.hidden = !each.input.checked;
        const error = !poolLine.hidden && !current ? active.length ? missingPool : noPools : "";
        setFieldMessage(poolSelect, error);
        if (!error) poolSelect.removeAttribute("aria-invalid");
        costLine.hidden = poolLine.hidden || !current;
        unit.textContent = "次" + selectedLabel;
        upcastWrap.hidden = costLine.hidden || cantrip;
        maxRow.hidden = !upcast.input.checked;
      }
      poolSelect.addEventListener("change", () => { selected = poolSelect.value; });
      return { lines: [modeLine, poolLine, costLine, upcastWrap], sync, each, poolSelect, costSelect, upcast, maxSelect };
    }
    function readCost(cost, entry, flag, settings, { allowMax = true } = {}) {
      if (!cost.each.input.checked) {
        entry.cost = 0;
        return;
      }
      const value = Number(cost.costSelect.value);
      entry.cost = value;
      const pool = settings.find(candidate => candidate.id === cost.poolSelect.value);
      if (pool && pool.id !== ITEM_POOL_ID) entry.pool = pool.id;
      if (!pool) flag(settings.length ? missingPool : noPools, cost.poolSelect);
      else if (value > pool.max) flag("花費不能超過最多次數。", cost.costSelect);
      if (allowMax && cost.upcast.input.checked) {
        const most = Number(cost.maxSelect.value);
        if (most <= value) flag("一次最多花的次數要比每次多。", cost.maxSelect);
        else if (pool && most > pool.max) flag("花費不能超過最多次數。", cost.maxSelect);
        entry.maxCost = most;
      }
    }

    // 施放法術
    const castBox = element("fieldset", "user-content-box user-content-compact user-content-spell-grants user-item-casts");
    castBox.appendChild(element("legend", "", "施放法術（選填）"));
    const castList = element("div", "user-content-spell-grants__rows");
    const castAdd = element("button", "user-content-add user-content-spell-grants__add");
    castAdd.type = "button";
    castBox.append(castList, castAdd,
      element("p", "user-content-note", "從物品施法不用法術位，也不必在職業法表裡。物品生效時（同調、並依使用方式手持或穿戴）才能施放。"),
      element("p", "user-content-note", "可選內建法術或房規庫中的自創法術。"));
    const castRows = [];
    const itemSpells = () => globalScope.SpellCatalog?.getAllSpells?.({ includeUser: true }) || [];
    function addCastRow(row, focus = false) {
      const n = row?.n ?? ++actionSeq;
      const id = `user-item-cast-${nextIndex()}`;
      const wrap = element("div", "user-content-spell-row user-item-cast");
      wrap.dataset.itemAction = `s${n}`;
      const chooser = spellChooserField(`${id}-spell`, row?.spell || "", { label: "法術", spells: itemSpells });
      const spellLine = compactLine("法術", chooser.root);
      if (chooser.message) spellLine.body.appendChild(chooser.message);
      const level = selectInput(`${id}-level`, [], "");
      level.setAttribute("aria-label", "環階");
      const levelLine = compactLine("環階", level);
      const cost = costControls(id, row, true);
      const dcName = `${id}-dc-mode`;
      const fixed0 = row?.saveDc !== undefined;
      const dcSelect = selectInput(`${id}-dc`, numberOptions(...ITEM_SPELL_DC), String(row?.saveDc ?? 15));
      dcSelect.setAttribute("aria-label", "法術豁免 DC");
      const attackSelect = selectInput(`${id}-attack`, numberOptions(...ITEM_SPELL_ATTACK, value => `+${value}`), String(row?.attackBonus ?? 7));
      attackSelect.setAttribute("aria-label", "法術攻擊加值");
      const sheet = choice("radio", { name: dcName, id: `${dcName}-sheet`, value: "sheet", checked: !fixed0, text: "用角色卡的數字" });
      const fixed = choice("radio", { name: dcName, id: `${dcName}-fixed`, value: "fixed", checked: fixed0, text: "固定",
        extra: [group(choiceText("DC"), dcSelect, choiceText("攻擊"), attackSelect)] });
      const dcTicks = element("div", "user-content-ticks user-content-ticks--stack");
      dcTicks.append(sheet.row, fixed.row);
      const remove = element("button", "user-content-item__remove user-content-spell-row__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個法術");
      let shownSpell = null;
      const sync = () => {
        const spell = itemCastSpell(chooser.input.value);
        const cantrip = spell?.level === 0;
        levelLine.line.hidden = !spell || spell.level === null || cantrip;
        if (spell && spell.level !== null && !cantrip && shownSpell !== spell.spellId) {
          const keep = level.value || (row?.spell === spell.spellId && row?.level ? String(row.level) : "");
          level.replaceChildren(...[["", `原環階（${spell.level} 環）`], ...numberOptions(Math.max(2, spell.level + 1), 9, value => `${value} 環`)]
            .map(([value, text]) => new Option(text, value)));
          level.value = keep;
          if (level.value !== keep) level.value = "";
        }
        shownSpell = spell?.spellId || null;
        cost.sync(cantrip);
      };
      renders.add(sync);
      wrap.addEventListener("change", sync);
      const entry = { n, wrap, chooser, level, original: row, cost, fixed: fixed.input, dcSelect, attackSelect, extras: extrasOf(row, ITEM_SPELL_ROW_KEYS) };
      remove.addEventListener("click", () => {
        renders.delete(sync);
        castRows.splice(castRows.indexOf(entry), 1);
        wrap.remove();
        syncCastRows();
        (castRows[0]?.chooser.button || castAdd).focus();
      });
      wrap.append(spellLine.line, levelLine.line, ...cost.lines, compactLine("法術 DC 與攻擊", dcTicks).line, remove);
      castList.appendChild(wrap);
      castRows.push(entry);
      sync();
      syncCastRows();
      if (focus) chooser.button.focus();
    }
    function syncCastRows() {
      castAdd.textContent = `＋新增法術（${castRows.length}／${ITEM_POOL_LIMITS.spells}）`;
      castAdd.disabled = castRows.length >= ITEM_POOL_LIMITS.spells;
    }
    castAdd.addEventListener("click", () => { if (castRows.length < ITEM_POOL_LIMITS.spells) addCastRow(null, true); });

    // 其他用法（不是法術的按鈕）
    const useBox = element("fieldset", "user-content-box user-content-compact user-content-spell-grants user-item-uses");
    useBox.appendChild(element("legend", "", "其他用法（選填）"));
    const useList = element("div", "user-content-spell-grants__rows");
    const useAdd = element("button", "user-content-add user-content-spell-grants__add");
    useAdd.type = "button";
    useBox.append(useList, useAdd, element("p", "user-content-note", "按鈕會依動作類型放在跑團的動作、附贈動作或反應頁。若有設定花費，使用時會扣除指定次數。"));
    const useRows = [];
    function addUseRow(row, focus = false) {
      const n = row?.n ?? ++actionSeq;
      const id = `user-item-use-${nextIndex()}`;
      const wrap = element("div", "user-content-spell-row user-item-use-row");
      wrap.dataset.itemAction = `u${n}`;
      const name = textInput(`${id}-name`, row?.name || "", ITEM_POOL_LIMITS.useName);
      name.setAttribute("aria-label", "用法名稱");
      name.classList.add("user-item-use-row__name");
      const type = selectInput(`${id}-type`, Object.entries(ITEM_USE_TYPES), row?.type || "action");
      type.setAttribute("aria-label", "動作類型");
      const cost = costControls(id, row, false);
      const text = textInput(`${id}-text`, row?.text || "", ITEM_POOL_LIMITS.useText, { multiline: true });
      text.rows = 2;
      text.setAttribute("aria-label", "用法說明");
      const textCount = counter(text, () => ITEM_POOL_LIMITS.useText);
      const remove = element("button", "user-content-item__remove user-content-spell-row__remove", "刪除");
      remove.type = "button";
      remove.setAttribute("aria-label", "刪除這個用法");
      const sync = () => cost.sync();
      renders.add(sync);
      wrap.addEventListener("change", sync);
      const entry = { n, wrap, name, type, cost, text, extras: extrasOf(row, ITEM_USE_ROW_KEYS) };
      remove.addEventListener("click", () => {
        renders.delete(sync);
        useRows.splice(useRows.indexOf(entry), 1);
        wrap.remove();
        syncUseRows();
        (useRows[0]?.name || useAdd).focus();
      });
      wrap.append(compactLine("名稱", name, fieldMessages.get(name)).line, compactLine("類型", type).line, ...cost.lines,
        compactLine("說明", text, textCount.output, fieldMessages.get(text)).line, remove);
      useList.appendChild(wrap);
      useRows.push(entry);
      sync();
      syncUseRows();
      if (focus) name.focus();
    }
    function syncUseRows() {
      useAdd.textContent = `＋新增用法（${useRows.length}／${ITEM_POOL_LIMITS.uses}）`;
      useAdd.disabled = useRows.length >= ITEM_POOL_LIMITS.uses;
    }
    useAdd.addEventListener("click", () => { if (useRows.length < ITEM_POOL_LIMITS.uses) addUseRow(null, true); });

    (Array.isArray(draft.spells) ? draft.spells : []).forEach(row => addCastRow(row));
    (Array.isArray(draft.uses) ? draft.uses : []).forEach(row => addUseRow(row));
    syncCastRows();
    syncUseRows();

    function read(flag, stripControls) {
      const result = {};
      const settings = pools.map(row => row.read(flag, stripControls)).filter(Boolean);
      if (settings.length === 1 && settings[0].id === ITEM_POOL_ID) {
        const { id, ...pool } = settings[0];
        result.pool = pool;
      } else if (settings.length) result.pools = settings;
      const retiredLegacyPool = savedPools.some(pool => pool.id === ITEM_POOL_ID) && !settings.some(pool => pool.id === ITEM_POOL_ID);
      if (poolSeq || draft.poolSeq !== undefined || retiredLegacyPool) result.poolSeq = poolSeq;
      const spells = castRows.map((row) => {
        const spellId = row.chooser.input.value;
        const spell = itemCastSpell(spellId);
        if (!spellId) flag("請選一個法術。", row.chooser.button);
        else if (!spell) flag("這個法術不能從物品施放，請改選。", row.chooser.button);
        const entry = { ...row.extras, n: row.n, spell: spellId };
        readCost(row.cost, entry, flag, settings, { allowMax: spell?.level !== 0 });
        if (spell?.level === null && row.original?.spell === spellId && row.original.level) entry.level = row.original.level;
        else if (spell && spell.level !== 0 && row.level.value) entry.level = Number(row.level.value);
        if (row.fixed.checked) Object.assign(entry, { saveDc: Number(row.dcSelect.value), attackBonus: Number(row.attackSelect.value) });
        return entry;
      });
      const uses = useRows.map((row) => {
        const name = stripControls(row.name.value).trim();
        const text = stripControls(row.text.value.replace(/\r\n?/gu, "\n")).trim();
        if (!name) flag("請填用法名稱。", row.name);
        if (!text) flag("請填用法說明。", row.text);
        const entry = { ...row.extras, n: row.n, name, type: row.type.value };
        readCost(row.cost, entry, flag, settings);
        entry.text = text;
        return entry;
      });
      if (spells.length) result.spells = spells;
      if (uses.length) result.uses = uses;
      if (actionSeq) result.actionSeq = actionSeq;
      return result;
    }

    return { boxes: [poolBox, castBox, useBox], read };
  }

  async function openItemEditor(itemId = null, trigger = null, { prefill = null } = {}) {
    if (globalScope.SHARE_MODE === true || writesLocked || libraryStatus !== "ok") return false;
    const existing = itemId ? itemById(itemId) : null;
    if (itemId && !existing) return false;
    if (!existing && (session.state.items || []).length >= ADD_LIMITS.items) {
      globalScope.AppDialog?.notify?.(`自創物品已達上限（${ADD_LIMITS.items} 件）。如需新增，請先刪除不需要的作品。`, { tone: "warning" });
      return false;
    }
    const draft = existing ? copyState(existing) : { kind: "wondrous", name: String(prefill?.name || "").trim().slice(0, LIMITS.name),
      rarity: "common", use: "worn", ...(prefill?.text ? { text: String(prefill.text).slice(0, ITEM_LIMITS.text) } : {}) };
    const base = existing ? copyState(existing) : null;
    let kind = draft.kind;
    let fieldSequence = 0;
    const nextIndex = () => ++fieldSequence;
    let dialogControls = null;
    let deleteButton = null;
    let externalChange = null;
    const fields = {};

    const content = element("div", "user-content-form user-item-form");
    const notice = element("div", "user-library-banner");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    content.appendChild(notice);

    const kindField = element("div", "user-content-field user-item-kind");
    const kindHead = element("div", "user-content-field__head");
    const kindLabelId = "user-item-kind-label";
    const kindLabel = element("span", "user-content-field__label", "種類");
    kindLabel.id = kindLabelId;
    kindHead.appendChild(kindLabel);
    const kindGroup = element("div", "magic-item-segmented user-item-kind__choices");
    kindGroup.setAttribute("role", "group");
    kindGroup.setAttribute("aria-labelledby", kindLabelId);
    const kindButtons = ITEM_KIND_BUTTONS.map(([value, text]) => {
      const button = element("button", "magic-item-segmented__button", text);
      button.type = "button";
      button.dataset.itemKind = value;
      button.disabled = Boolean(existing);
      button.addEventListener("click", () => setKind(value));
      kindGroup.appendChild(button);
      return button;
    });
    const kindNote = element("p", "user-content-note");
    if (existing) {
      kindField.appendChild(element("p", "user-content-note", `種類：${ITEM_KINDS[kind]}（已固定）`));
    } else {
      kindField.append(kindHead, kindGroup, kindNote, element("p", "user-content-note", "儲存後無法變更種類。"));
    }
    content.appendChild(kindField);

    const nameAllowance = draft.name.length - nameBase(draft.name).length;
    fields.name = textInput("user-item-name", draft.name, LIMITS.name + nameAllowance);
    const nameCounter = counter(fields.name, () => LIMITS.name + nameAllowance);
    fields.name.required = true;
    const nameField = labeled("名稱（必填）", fields.name, nameCounter.output);
    nameField.appendChild(element("p", "user-content-note", "不能和內建或其他自創物品同名。"));
    content.append(nameField, englishNameField(fields, draft));

    fields.rarity = selectInput("user-item-rarity", ITEM_RARITIES.map(rarity => [rarity, itemRarityLabel(rarity)]), draft.rarity);
    const rarityField = labeled("稀有度", fields.rarity);
    rarityField.classList.add("user-item-rarity");

    // 奇物：使用方式、同調、重量。
    const useBox = element("fieldset", "user-content-box user-content-compact user-item-use");
    useBox.appendChild(element("legend", "", "使用方式"));
    const useName = "user-item-use";
    const useChoices = Object.entries(ITEM_USES).map(([value, text]) => choice("radio", { name: useName, id: `${useName}-${value}`, value, checked: (draft.use || "worn") === value, text }));
    fields.use = useChoices.map(item => item.input);
    const useWrap = element("div", "user-content-ticks");
    useWrap.append(...useChoices.map(item => item.row));
    const attuneWondrous = choice("checkbox", { id: "user-item-attune-wondrous", checked: draft.attunement === true, text: "需要同調" });
    fields.weight = element("input");
    fields.weight.type = "number";
    fields.weight.id = "user-item-weight";
    fields.weight.min = "0";
    fields.weight.max = String(ITEM_LIMITS.weight);
    fields.weight.step = "0.1";
    fields.weight.inputMode = "decimal";
    fields.weight.placeholder = "—";
    fields.weight.value = Number.isFinite(draft.weight) ? String(draft.weight) : "";
    fields.weight.dataset.stateTransient = "true";
    fields.weight.setAttribute("aria-label", "重量（磅，選填）");
    fields.weight.classList.add("user-item-weight");
    attachFieldMessage(fields.weight);
    useBox.append(compactLine("方式", useWrap).line, compactLine("同調", attuneWondrous.row).line,
      compactLine("重量", fields.weight, element("span", "user-content-choice-text", "磅（選填）"), fieldMessages.get(fields.weight)).line,
      element("p", "user-content-note", "手持的物品放在主手或副手。穿戴的物品在物品欄點「穿戴」。"));
    content.appendChild(useBox);

    // 魔法武器・護甲：基本款、傷害類型、同調。
    const baseBox = element("fieldset", "user-content-box user-content-compact user-item-base");
    baseBox.appendChild(element("legend", "", "基本款"));
    fields.base = document.createElement("select");
    fields.base.id = "user-item-base";
    fields.base.dataset.stateTransient = "true";
    fields.base.setAttribute("aria-label", "基本款");
    (itemBaseGroups() || []).forEach((group) => {
      const optgroup = document.createElement("optgroup");
      optgroup.label = group.label;
      group.names.forEach(name => optgroup.appendChild(new Option(name, name)));
      fields.base.appendChild(optgroup);
    });
    if (draft.base && !Array.from(fields.base.options).some(option => option.value === draft.base)) fields.base.appendChild(new Option(draft.base, draft.base));
    fields.base.value = draft.base || "長劍";
    if (!fields.base.value && fields.base.options.length) fields.base.selectedIndex = 0;
    function masteryFields(prefix, values) {
      const checks = NEW_WEAPON_MASTERIES.map((value, index) => compactCheck(prefix + "-" + index, value, values.includes(value), value));
      const group = element("div", "user-content-ticks");
      group.append(...checks.map(check => check.label));
      return { group, read: () => checks.filter(check => check.input.checked).map(check => check.input.value) };
    }
    const baseMasteries = masteryFields("user-item-base-mastery", draft.masteries || []);
    const baseMasteryLine = compactLine("額外精通", baseMasteries.group);
    const baseSummary = element("p", "user-content-note user-item-base__summary");
    fields.damageType = selectInput("user-item-damage-type", [["", "照基本款"], ...damageTypes().map(id => [id, damageLabel(id)])], draft.damageType || "");
    fields.damageType.setAttribute("aria-label", "傷害類型");
    const damageLine = compactLine("傷害類型", fields.damageType);
    const attuneBase = choice("checkbox", { id: "user-item-attune-base", checked: draft.attunement === true, text: "需要同調" });
    baseBox.append(compactLine("基本款", fields.base).line, baseSummary, damageLine.line, baseMasteryLine.line,
      element("p", "user-content-note", "傷害骰與屬性照基本款。基本款不能選彈藥。"), compactLine("同調", attuneBase.row).line);
    content.appendChild(baseBox);
    const syncBase = () => {
      const name = fields.base.value;
      const baseKind = itemBaseKind(name);
      damageLine.line.hidden = baseKind !== "weapon";
      baseMasteryLine.line.hidden = baseKind !== "weapon";
      baseSummary.textContent = globalScope.describeEquipmentBase?.(name) || "";
      const own = globalScope.getWeaponByName?.(name)?.傷害?.split(/\s+/u)[1] || "";
      fields.damageType.options[0].textContent = own ? `照基本款（${own}）` : "照基本款";
    };
    fields.base.addEventListener("change", syncBase);
    // 換了基本款（武器、護甲、盾牌）：數值加值的選單跟著換。
    fields.base.addEventListener("change", () => grantEditor?.syncAllowed());
    syncBase();

    // ── 新武器・護甲（6b）：類型、武器或護甲的欄位（全部從固定清單選，規劃 21.32 第 4、5 項） ──
    const segmented = (id, entries, value, label, onPick) => {
      const group = element("div", "magic-item-segmented user-item-segmented");
      group.id = id;
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", label);
      const buttons = entries.map(([optionValue, text]) => {
        const button = element("button", "magic-item-segmented__button", text);
        button.type = "button";
        button.dataset.value = optionValue;
        button.addEventListener("click", () => { set(optionValue); onPick?.(optionValue); });
        group.appendChild(button);
        return button;
      });
      let current = value;
      const set = (next) => {
        current = next;
        buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.value === current)));
      };
      set(value);
      return { group, buttons, get value() { return current; }, set };
    };
    const weapon0 = draft.weapon || { category: "martial", kind: "melee", damage: { dice: "1d8", type: "slashing" }, properties: [] };
    const propertyOf = id => weapon0.properties.find(property => (typeof property === "string" ? property : Object.keys(property)[0]) === id);
    const weaponBox = element("fieldset", "user-content-box user-content-compact user-item-weapon");
    weaponBox.appendChild(element("legend", "", "武器"));
    const weaponCategory = segmented("user-item-weapon-category", Object.entries(NEW_WEAPON_CATEGORIES), weapon0.category, "分類", () => syncNew());
    // 分類按鈕是等寬格子（.user-item-category，窄螢幕換行時不撐滿整排）。
    weaponCategory.group.classList.add("user-item-category");
    const specialWeaponNote = element("p", "user-content-note user-item-special-note", "⚠ 目前角色沒有特殊武器熟練，裝備不了這把武器。");
    const attackName = "user-item-weapon-kind";
    const attackChoices = Object.entries(NEW_WEAPON_KINDS).map(([value, text]) => choice("radio", { name: attackName, id: `${attackName}-${value}`, value, checked: weapon0.kind === value, text }));
    const attackWrap = element("div", "user-content-ticks");
    attackWrap.append(...attackChoices.map(item => item.row));
    fields.weaponDice = selectInput("user-item-weapon-dice", NEW_WEAPON_DICE.map(dice => [dice, dice]), weapon0.damage.dice);
    fields.weaponDice.setAttribute("aria-label", "傷害骰");
    fields.weaponDamageType = selectInput("user-item-weapon-damage-type", Object.entries(NEW_WEAPON_DAMAGE_TYPES), weapon0.damage.type);
    fields.weaponDamageType.setAttribute("aria-label", "傷害類型");
    const propertyChecks = Object.entries(NEW_WEAPON_PROPERTIES).map(([id, text]) => compactCheck(`user-item-weapon-property-${id}`, id, Boolean(propertyOf(id)), text));
    const propertyWrap = element("div", "user-content-ticks user-item-properties");
    propertyWrap.append(...propertyChecks.map(check => check.label));
    const rangedNote = element("p", "user-content-note", "遠程武器需勾選「投擲」或「彈藥」。攻擊時使用物品欄中已裝備的彈藥。");
    const weaponMasteries = masteryFields("user-item-weapon-mastery", newWeaponMasteries(weapon0));
    fields.weaponWeight = selectInput("user-item-weapon-weight", [["", "（未列）"], ...NEW_WEAPON_WEIGHTS.map(weight => [weight, weight])], weapon0.weight || "");
    fields.weaponWeight.setAttribute("aria-label", "重量");
    const attuneWeapon = choice("checkbox", { id: "user-item-attune-weapon", checked: draft.attunement === true && draft.kind === "weapon", text: "需要同調" });
    const propertyLine = compactLine("屬性", propertyWrap);
    // 屬性的錯誤（遠程沒有投擲或彈藥、超過 4 種）寫在屬性那一行下面（訊息掛在第一個勾選框上）。
    propertyLine.body.appendChild(attachFieldMessage(propertyChecks[0].input));
    const weaponCategoryLine = compactLine("分類", weaponCategory.group);
    weaponBox.append(weaponCategoryLine.line, specialWeaponNote, compactLine("攻擊方式", attackWrap).line,
      compactLine("傷害", fields.weaponDice, fields.weaponDamageType).line, propertyLine.line, rangedNote,
      compactLine("精通", weaponMasteries.group).line, compactLine("重量", fields.weaponWeight).line, compactLine("同調", attuneWeapon.row).line);
    // 分類按鈕組後面的 (i)：「特殊」分類的用途與熟練規則（給予元件的「特殊武器」同一段文字）。
    // (i) 在欄名「分類」旁邊（欄名是 span，不是會切換控制項的 label）。
    attachInfoTip(weaponCategoryLine.head, weaponCategoryLine.line, "user-item-weapon-special-tip", SPECIAL_GEAR_TIPS.weapon, { inside: true });
    const thrown0 = propertyOf("thrown")?.thrown || NEW_WEAPON_THROWN[0];
    const ammo0 = propertyOf("ammunition")?.ammunition || { range: [80, 320], ammo: "箭矢" };
    const rangeValue = range => `${range[0]}/${range[1]}`;
    fields.thrownRange = selectInput("user-item-weapon-thrown", NEW_WEAPON_THROWN.map(range => [rangeValue(range), `${rangeValue(range)} 呎`]), rangeValue(thrown0));
    fields.thrownRange.setAttribute("aria-label", "投擲射程");
    fields.ammoRange = selectInput("user-item-weapon-ammo-range", NEW_WEAPON_AMMO_RANGES.map(range => [rangeValue(range), `${rangeValue(range)} 呎`]), rangeValue(ammo0.range));
    fields.ammoRange.setAttribute("aria-label", "射程");
    fields.ammoType = selectInput("user-item-weapon-ammo", NEW_WEAPON_AMMO.map(ammo => [ammo, ammo]), ammo0.ammo);
    fields.ammoType.setAttribute("aria-label", "彈藥");
    fields.versatileDice = selectInput("user-item-weapon-versatile", NEW_WEAPON_VERSATILE.map(dice => [dice, dice]), propertyOf("versatile")?.versatile || "1d10");
    fields.versatileDice.setAttribute("aria-label", "雙手傷害");
    const propertySetBox = element("fieldset", "user-content-box user-content-compact user-item-weapon-settings");
    propertySetBox.appendChild(element("legend", "", "屬性設定"));
    const thrownLine = compactLine("投擲射程", fields.thrownRange);
    const ammoLine = compactLine("射程與彈藥", fields.ammoRange, fields.ammoType);
    const versatileLine = compactLine("雙手傷害", fields.versatileDice);
    propertySetBox.append(thrownLine.line, ammoLine.line, versatileLine.line);
    content.append(weaponBox, propertySetBox);

    const armor0 = draft.armor || { category: "light", ac: 11 };
    const armorBox = element("fieldset", "user-content-box user-content-compact user-item-armor");
    armorBox.appendChild(element("legend", "", "護甲"));
    const armorCategory = segmented("user-item-armor-category", Object.entries(NEW_ARMOR_CATEGORIES), armor0.category, "分類", () => {
      syncNew();
      grantEditor?.syncAllowed();
    });
    armorCategory.group.classList.add("user-item-category");
    const specialArmorNote = element("p", "user-content-note user-item-special-note", "⚠ 目前角色沒有特殊護甲訓練，穿不上這件護甲。");
    fields.armorAc = selectInput("user-item-armor-ac", NEW_ARMOR_AC.map(ac => [String(ac), String(ac)]), String(armor0.ac || 11));
    fields.armorAc.setAttribute("aria-label", "AC");
    const acDexText = element("span", "user-content-choice-text");
    fields.armorDex = selectInput("user-item-armor-dex", Object.entries(NEW_ARMOR_DEX), armor0.dex || "full");
    fields.armorDex.setAttribute("aria-label", "敏捷");
    fields.armorStrength = selectInput("user-item-armor-strength", [["", "（沒有）"], ...NEW_ARMOR_STRENGTH.map(value => [String(value), `力量 ${value}`])], armor0.strength ? String(armor0.strength) : "");
    fields.armorStrength.setAttribute("aria-label", "力量需求");
    const stealthCheck = choice("checkbox", { id: "user-item-armor-stealth", checked: armor0.stealthDisadvantage === true, text: "隱匿檢定有劣勢" });
    fields.armorWeight = selectInput("user-item-armor-weight", [["", "（未列）"], ...NEW_ARMOR_WEIGHTS.map(weight => [weight, weight])], armor0.weight || "");
    fields.armorWeight.setAttribute("aria-label", "重量");
    const attuneArmor = choice("checkbox", { id: "user-item-attune-armor", checked: draft.attunement === true && draft.kind === "armor", text: "需要同調" });
    const acLine = compactLine("AC", fields.armorAc, acDexText);
    const dexLine = compactLine("敏捷", fields.armorDex);
    const armorNote = element("p", "user-content-note", "AC 加上的敏捷調整值依分類：輕甲全加，中甲最多 +2，重甲不加。盾牌固定 +2。");
    const shieldNote = element("p", "user-content-note", "盾牌固定 AC +2，熟練與重量照網站的盾牌。");
    const strengthLine = compactLine("力量需求", fields.armorStrength);
    const stealthLine = compactLine("隱匿", stealthCheck.row);
    const armorWeightLine = compactLine("重量", fields.armorWeight);
    const armorCategoryLine = compactLine("分類", armorCategory.group);
    armorBox.append(armorCategoryLine.line, specialArmorNote, acLine.line, dexLine.line, armorNote, shieldNote, strengthLine.line, stealthLine.line,
      armorWeightLine.line, compactLine("同調", attuneArmor.row).line);
    attachInfoTip(armorCategoryLine.head, armorCategoryLine.line, "user-item-armor-special-tip", SPECIAL_GEAR_TIPS.armor, { inside: true });
    content.appendChild(armorBox);

    // 目前角色有沒有特殊武器熟練、特殊護甲訓練（分類「特殊」或指定這一件；只是提示，照樣可以儲存，規劃 22.3）。
    const hasSpecialWeaponProficiency = () => {
      const summary = globalScope.getActiveEffectSummary?.();
      return Boolean(summary?.weaponCategories?.includes("special") || (existing && summary?.weaponItems?.includes(existing.id)));
    };
    const hasSpecialArmorTraining = () => {
      const summary = globalScope.getActiveEffectSummary?.();
      return Boolean(summary?.armor?.includes("special") || (existing && summary?.armorItems?.includes(existing.id)));
    };
    function syncNew() {
      weaponBox.hidden = kind !== "weapon";
      armorBox.hidden = kind !== "armor";
      const checked = new Set(propertyChecks.filter(check => check.input.checked).map(check => check.input.value));
      propertySetBox.hidden = kind !== "weapon" || !["thrown", "ammunition", "versatile"].some(id => checked.has(id));
      thrownLine.line.hidden = !checked.has("thrown");
      ammoLine.line.hidden = !checked.has("ammunition");
      versatileLine.line.hidden = !checked.has("versatile");
      rangedNote.hidden = attackChoices.find(item => item.input.checked)?.input.value !== "ranged";
      specialWeaponNote.hidden = weaponCategory.value !== "special" || hasSpecialWeaponProficiency();
      const armorKind = armorCategory.value;
      const shield = armorKind === "shield";
      [acLine.line, strengthLine.line, stealthLine.line, armorWeightLine.line, armorNote].forEach((node) => { node.hidden = shield; });
      shieldNote.hidden = !shield;
      dexLine.line.hidden = armorKind !== "special";
      acDexText.textContent = armorKind === "special" ? "＋ 敏捷調整值（照下面的「敏捷」）"
        : ({ light: "＋ 敏捷調整值", medium: "＋ 敏捷調整值（最多 +2）", heavy: "（不加敏捷）" })[armorKind] || "";
      specialArmorNote.hidden = armorKind !== "special" || hasSpecialArmorTraining();
    }
    [weaponBox, armorBox].forEach(box => box.addEventListener("change", syncNew));

    fields.text = textInput("user-item-text", draft.text || "", ITEM_LIMITS.text, { multiline: true });
    const textCounter = counter(fields.text, () => ITEM_LIMITS.text);
    const textField = labeled("說明（選填）", fields.text, textCounter.output);
    let grantEditor = null;
    attachNameTips(textField, fields.text, { kind: "text", grantKeys: () => grantEditor?.keys() || [] });
    content.append(rarityField, textField);

    // 數值加值（7c）存在作品的 effects，編輯時和不改數字的效果放在同一個「效果」區塊；選單只列這種物品用得到的（itemEffectGroup）。
    const effectGroup = () => itemEffectGroup(kind, fields.base?.value || "", armorCategory.value);
    grantEditor = createGrantEditor({ prefix: "user-item", nextIndex, grants0: { ...(draft.grants || {}), ...grantsFromItemEffects(draft.effects) },
      hideGrantLine: draft.hideGrantLine === true,
      fixedOnly: true, keepGrantLine: true, grantLineText: "在說明中列出效果", legend: "效果（選填）", addLabel: "＋ 新增效果",
      baseNote: "依物品的穿戴、手持或攜帶方式生效，需要同調的物品須先同調。武器可同時加固定傷害與額外傷害骰。",
      itemEffects: true, itemKind: effectGroup,
      allowGrant: key => ITEM_GRANT_KEYS.includes(key) || (ITEM_BONUS_GRANT_KEYS.includes(key)
        && itemAllowsEffect(key === "attackBonus" ? "attack" : key, effectGroup())) });
    const chargeEditor = createItemChargeEditor({ draft, nextIndex });
    const hintEditor = createHintEditor({ prefix: "user-item-hint", nextIndex, value: draft, tipsGrantKeys: () => grantEditor?.keys() || [], titleName: "物品名稱" });
    const transformation = globalScope.Transformation.itemEditor(draft.transformationCr);
    const advanced = element("details", "user-library-kind");
    advanced.open = Boolean(draft.grants || draft.effects || draft.pool || draft.uses?.length || draft.spells?.length || draft.summary || draft.hint || draft.hideGrantLine || draft.transformationCr);
    const advancedBody = element("div", "user-library-kind__body");
    advancedBody.append(grantEditor.box, transformation.box, ...chargeEditor.boxes, hintEditor.box);
    advanced.append(element("summary", "", "效果、次數與跑團設定（選填）"), advancedBody);
    content.appendChild(advanced);

    function setKind(value) {
      if (existing || !Object.hasOwn(ITEM_KINDS, value)) return;
      kind = value;
      syncKind();
    }
    function syncKind() {
      kindButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.itemKind === kind)));
      kindNote.textContent = ITEM_KIND_NOTES[kind];
      useBox.hidden = kind !== "wondrous";
      baseBox.hidden = kind !== "base";
      syncNew();
      // 換了種類：「＋ 新增效果」只列這種物品用得到的數值加值。
      grantEditor?.syncAllowed();
    }
    syncKind();

    if (existing) {
      const removeButton = element("button", "user-content-delete", "刪除這個物品");
      removeButton.type = "button";
      removeButton.addEventListener("click", async () => {
        if (await confirmItemDelete(existing, removeButton)) dialogControls?.close("delete");
      });
      content.appendChild(removeButton);
      deleteButton = removeButton;
    }
    const summaryLine = element("p", "user-content-error-summary");
    summaryLine.id = "user-item-error";
    summaryLine.setAttribute("role", "alert");
    content.appendChild(summaryLine);

    const snapshot = () => JSON.stringify([kind, Array.from(content.querySelectorAll("input, select, textarea"),
      control => [control.id, control.type === "checkbox" || control.type === "radio" ? control.checked : control.value])]);
    const initialSnapshot = snapshot();

    function clearFieldError(input) {
      input.removeAttribute("aria-invalid");
      const message = fieldMessages.get(input);
      if (message?.dataset.kind === "error") {
        message.hidden = true;
        message.textContent = "";
      }
      counters.get(input)?.classList.remove("user-content-counter--invalid");
    }
    ["input", "change"].forEach(type => content.addEventListener(type, (event) => {
      const target = event.target;
      if (target?.getAttribute?.("aria-invalid") === "true") clearFieldError(target);
      target?.closest?.(".user-content-grant__panel")?.querySelectorAll("[aria-invalid=\"true\"]").forEach(clearFieldError);
    }));
    function showErrors(errors) {
      content.querySelectorAll("[aria-invalid]").forEach(clearFieldError);
      summaryLine.replaceChildren();
      const actions = content.closest(".app-dialog__surface")?.querySelector(".app-dialog__actions");
      if (actions && summaryLine.nextElementSibling !== actions) actions.before(summaryLine);
      const fieldErrors = errors.filter(error => error.input);
      fieldErrors.forEach(({ message, input, silent }) => {
        if (advanced.contains(input)) advanced.open = true;
        input.setAttribute("aria-invalid", "true");
        const grantRow = input.closest(".user-content-grant");
        if (grantRow) grantExpanders.get(grantRow)?.();
        const counterOutput = counters.get(input);
        if (silent && counterOutput) counterOutput.classList.add("user-content-counter--invalid");
        else setFieldMessage(input, message, "error");
      });
      const other = errors.find(error => !error.input);
      if (other) summaryLine.textContent = other.message;
      else if (fieldErrors.length) {
        const link = element("button", "user-content-error-summary__link", `有 ${fieldErrors.length} 個欄位需要修正。`);
        link.type = "button";
        link.addEventListener("click", () => {
          fieldErrors[0].input.scrollIntoView?.({ block: "center" });
          fieldErrors[0].input.focus();
        });
        summaryLine.appendChild(link);
      }
      fieldErrors[0]?.input.focus();
      return false;
    }
    const fail = message => showErrors([{ message }]);

    function readDraft() {
      const errors = [];
      const flag = (message, input, silent = false) => {
        if (!errors.some(error => error.input === input)) errors.push({ message, input, silent });
      };
      const stripControls = text => text.replace(TEXT_CONTROL_CHARS_GLOBAL, "");
      const name = stripControls(fields.name.value).trim();
      if (!name) flag("請填寫物品名稱。", fields.name);
      else if (!cleanItemName(name)) flag(`名稱請填 1～${LIMITS.name} 字。`, fields.name);
      else if (name.includes(USER_ITEM_NAME_SUFFIX)) flag("名稱不能有「(自訂)」。", fields.name);
      else if (isBuiltinItemName(name)) flag("已有同名的內建物品，請換一個名稱。", fields.name);
      else if ((session.state.items || []).some(other => other.id !== existing?.id && other.name === name)) flag("資料庫裡已有同名的自創物品，請換一個名稱。", fields.name);
      const text = stripControls(fields.text.value.replace(/\r\n?/gu, "\n")).trim();
      const item = { ...extrasOf(existing, ITEM_KEYS), id: existing?.id || createItemId(), kind, name, nameEn: fields.nameEn.value, rarity: fields.rarity.value };
      if (text) item.text = text;
      if (kind === "wondrous") {
        item.use = fields.use.find(input => input.checked)?.value || "worn";
        if (attuneWondrous.input.checked) item.attunement = true;
        const weightText = fields.weight.value.trim();
        if (weightText) {
          const weight = Number(weightText);
          if (!Number.isFinite(weight) || weight < 0 || weight > ITEM_LIMITS.weight) flag(`重量請填 0～${ITEM_LIMITS.weight} 磅。`, fields.weight);
          else item.weight = Math.round(weight * 1000) / 1000;
        } else if (fields.weight.validity?.badInput) flag(`重量請填 0～${ITEM_LIMITS.weight} 磅。`, fields.weight);
      } else if (kind === "weapon") {
        const checked = propertyChecks.filter(check => check.input.checked).map(check => check.input.value);
        const range = text => text.split("/").map(Number);
        const properties = checked.map(id => id === "thrown" ? { thrown: range(fields.thrownRange.value) }
          : id === "versatile" ? { versatile: fields.versatileDice.value }
            : id === "ammunition" ? { ammunition: { range: range(fields.ammoRange.value), ammo: fields.ammoType.value } } : id);
        const attack = attackChoices.find(entry => entry.input.checked)?.input.value || "melee";
        const firstCheck = propertyChecks[0].input;
        if (checked.length > NEW_WEAPON_PROPERTY_MAX) flag(`屬性最多勾選 ${NEW_WEAPON_PROPERTY_MAX} 種。`, firstCheck);
        else if (attack === "ranged" && !checked.includes("thrown") && !checked.includes("ammunition")) flag("遠程武器需勾選「投擲」或「彈藥」。", firstCheck);
        else if (attack === "melee" && checked.includes("ammunition")) flag("近戰武器不能勾選「彈藥」。", firstCheck);
        else if (checked.includes("versatile") && checked.includes("twoHanded")) flag("「兩用」和「雙手」只能勾選一種。", firstCheck);
        const masteries = weaponMasteries.read();
        item.weapon = { ...extrasOf(existing?.weapon, ["category", "kind", "damage", "properties", "mastery", "masteries", "weight"]), category: weaponCategory.value, kind: attack,
          damage: { dice: fields.weaponDice.value, type: fields.weaponDamageType.value }, properties,
          ...(masteries.length > 1 ? { masteries } : masteries.length ? { mastery: masteries[0] } : {}), ...(fields.weaponWeight.value ? { weight: fields.weaponWeight.value } : {}) };
        if (attuneWeapon.input.checked) item.attunement = true;
      } else if (kind === "armor") {
        const category = armorCategory.value;
        item.armor = category === "shield" ? { category } : { ...extrasOf(existing?.armor, ["category", "ac", "dex", "strength", "stealthDisadvantage", "weight"]), category,
          ac: Number(fields.armorAc.value), ...(category === "special" ? { dex: fields.armorDex.value } : {}),
          ...(fields.armorStrength.value ? { strength: Number(fields.armorStrength.value) } : {}), ...(stealthCheck.input.checked ? { stealthDisadvantage: true } : {}),
          ...(fields.armorWeight.value ? { weight: fields.armorWeight.value } : {}) };
        if (attuneArmor.input.checked) item.attunement = true;
      } else {
        item.base = fields.base.value;
        if (itemBaseKind(item.base) === "weapon" && baseMasteries.read().length) item.masteries = baseMasteries.read();
        if (itemBaseKind(item.base) === "weapon" && fields.damageType.value) item.damageType = fields.damageType.value;
        if (attuneBase.input.checked) item.attunement = true;
      }
      // 讀出來的效果分兩份：不改數字的放 grants，數值加值轉成 effects（魔法物品的形狀；作品原本不認得的鍵照留）。
      const read = grantEditor.read(flag, base?.grants);
      const grants = Object.fromEntries(Object.entries(read).filter(([key]) => !ITEM_BONUS_GRANT_KEYS.includes(key)));
      if (Object.keys(grants).length) item.grants = grants;
      const effects = { ...extrasOf(existing?.effects, ITEM_EFFECT_KEYS), ...itemEffectsFromGrants(read) };
      if (Object.keys(effects).length) item.effects = effects;
      if (!grantEditor.showGrantLine.checked) item.hideGrantLine = true;
      const transformationCr = transformation.read();
      if (transformationCr) item.transformationCr = transformationCr;
      Object.assign(item, chargeEditor.read(flag, stripControls));
      Object.assign(item, hintEditor.read(flag, stripControls));
      if (errors.length) return showErrors(errors);
      return normalizeItem(item) || fail("物品資料不正確，請檢查各欄位。");
    }

    const compareWithBase = (items = session.state.items || []) => {
      if (!base) return null;
      const stored = items.find(entry => entry.id === base.id);
      return !stored ? "deleted" : stableJson(stored) !== stableJson(base) ? "changed" : null;
    };
    function syncNotice() {
      const unreadable = libraryStatus !== "ok";
      notice.replaceChildren();
      notice.classList.toggle("user-library-banner--info", !unreadable);
      if (unreadable) {
        dismissStatusToast();
        notice.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`), element("span", "", unreadableEditorMessage(libraryStatus)));
      } else if (externalChange) {
        const deleted = externalChange === "deleted";
        notice.append(element("strong", "", `ⓘ ${deleted ? "這個物品剛在其他分頁刪除了" : "這個物品剛在其他分頁儲存過"}`),
          element("span", "", `你可以繼續編輯；按「儲存物品」時會再詢問你要放棄這裡的修改，還是${deleted ? "把它存回去" : "覆蓋另一個分頁存的內容"}。`));
      }
      notice.hidden = !unreadable && !externalChange;
      dialogControls?.setConfirmDisabled?.(unreadable);
      if (deleteButton) deleteButton.disabled = unreadable;
    }
    function askConflict(conflict) {
      const deleted = conflict === "deleted";
      return globalScope.AppDialog.requestDecision({
        title: deleted ? "這個物品已在其他分頁刪除，要怎麼處理？" : "這個物品已在其他分頁修改過，要怎麼處理？",
        message: deleted
          ? `你在編輯「${base.name}」的時候，另一個分頁刪除了它。\n\n放棄我的修改：關掉這個視窗，不留下它。\n存回去：用這裡的內容把它存回去。\n\n按 ✕ 回到編輯。`
          : `你在編輯「${base.name}」的時候，另一個分頁儲存了它。\n\n放棄我的修改：關掉這個視窗，改用另一個分頁存的內容。\n覆蓋：用這裡的內容取代另一個分頁存的內容。\n\n按 ✕ 回到編輯。`,
        actions: [{ label: "放棄我的修改", value: "discard" }, deleted ? { label: "存回去", intent: "primary", value: "keep" } : { label: "覆蓋", intent: "danger", value: "keep" }]
      });
    }
    const editorHandle = {
      onStatus: syncNotice,
      onExternalChange() {
        externalChange = compareWithBase();
        syncNotice();
      }
    };
    activeEditor = editorHandle;
    let savedId = null;
    let outcome;
    try {
      outcome = await globalScope.AppDialog.showContent({
        title: existing ? "編輯自創物品" : "新增自創物品",
        variant: "user-item-editor", trigger, allowNested: true,
        renderContent(body, dialog) {
          dialogControls = dialog;
          body.appendChild(content);
        },
        initialFocus: "content", dismissOnBackdrop: false,
        cancelLabel: "取消", confirmLabel: "儲存物品",
        onEscape: () => !closeNameTips(),
        async confirmClose() {
          if (snapshot() === initialSnapshot) return true;
          const decision = await globalScope.AppDialog.requestDecision({
            title: "放棄這次的修改？", message: "還沒儲存的修改會消失。",
            actions: [{ label: "繼續編輯", value: false }, { label: "放棄修改", intent: "danger", value: true }]
          });
          return decision === true;
        },
        async resolveConfirm() {
          const refuse = reason => {
            globalScope.setTimeout(syncNotice, 0);
            return fail(itemWriteFailureMessage({ reason }));
          };
          if (libraryStatus !== "ok") return refuse(libraryStatus);
          const item = readDraft();
          if (!item) return false;
          let current = itemById(item.id);
          let expectedRevision;
          if (base) {
            const stored = await getFreshEditorLibrary();
            expectedRevision = stored.revision;
            if (stored.status !== "ok") {
              setStatus(stored.status);
              return refuse(stored.status);
            }
            current = stored.library.items.find(work => work.id === item.id);
            const conflict = compareWithBase(stored.library.items);
            if (conflict) {
              const decision = await askConflict(conflict);
              if (decision === "discard") {
                load();
                return "discarded";
              }
              if (decision !== "keep") return false;
            }
          }
          // 改名：目前角色的裝備欄位跟著換（同一批更新，再對應物品欄，規劃 22.6 第 3 點）。
          const renames = current && current.name !== item.name ? [[itemCatalogName(current), itemCatalogName(item)]] : [];
          const written = await commitItem(item, { renames, expectedRevision });
          if (!written.ok) return libraryStatus !== "ok" ? refuse(libraryStatus) : fail(itemWriteFailureMessage(written));
          savedId = item.id;
          return true;
        }
      });
    } finally {
      closeNameTips();
      if (activeEditor === editorHandle) activeEditor = null;
    }
    if (outcome === true && savedId) return { saved: savedId };
    if (outcome === "delete" && existing) {
      const previousEntries = itemUsage(existing.id).entries;
      const removed = await commitItem(existing, { remove: true });
      if (removed.ok) {
        convertDeletedItem(existing, previousEntries);
        globalScope.saveAllFields?.();
        globalScope.AppDialog.notify(`已刪除自創物品「${existing.name}」。`, { tone: "success" });
        return "deleted";
      }
      if (removed.reason !== "cancel") globalScope.AppDialog.notify(itemWriteFailureMessage(removed), { tone: "warning" });
    }
    return false;
  }

  // ── 「自創房規資料庫」總覽（選單「角色資料」區）：所有自訂內容的唯一入口 ──

  // 到上限的說明；超過新上限（以前的版本存的）時說明現有的照常使用（21.36）。
  const kindLimitNote = (kind, count) => {
    const unit = KIND_COUNT_UNITS[kind] || "個";
    const limit = KIND_LIMITS[kind];
    if (count > limit) return `${KIND_LIMIT_NOUNS[kind]}已超過上限（${limit} ${unit}）。現有的作品可以照常使用，但需刪除到少於 ${limit} ${unit}才能新增。`;
    if (count === limit) return `${KIND_LIMIT_NOUNS[kind]}已達上限（${limit} ${unit}）。如需新增，請先刪除不需要的作品。`;
    return `最多 ${limit} ${unit}。`;
  };

  const overviewKinds = library => [...OVERVIEW_KINDS, ...libraryKinds(library).filter(kind => !EDITABLE_KINDS.includes(kind))];

  // 底部按鈕列的「從 JSON 檔加入」（AppDialog 的 actions 第 0 個）。
  const MERGE_ACTION_INDEX = 0;
  // index.html 的隱藏檔案欄位（選了檔案後由 index.html 讀檔、預檢，再呼叫 showMergeOutcome）。
  const MERGE_FILE_INPUT_ID = "user-library-merge-file";
  const featInUse = featId => selectionLocations(featId).length > 0 || featUsedBySelectedBackground(featId);

  function pickMergeFile() {
    if (libraryStatus !== "ok" || writesLocked || typeof document === "undefined") return;
    const input = document.getElementById(MERGE_FILE_INPUT_ID);
    if (!input) return;
    // 同一個檔案再選一次也要觸發 change。
    input.value = "";
    input.click();
  }

  // 一筆作品：專長是「名稱｜類別｜這個角色：使用中｜編輯」；自創法術是「名稱／環階・職業清單｜這個角色：…｜編輯」；其他種類只有名稱。
  async function editWorkState(kind, id, trigger) {
    const find = library => library[kind]?.find(work => itemId(kind, work) === id);
    const work = find(session.state);
    if (!work || !KINDS.includes(kind)) return;
    const original = work.workState;
    const body = element("div", "user-content-list");
    const label = textInput("user-work-state-name", original?.label || "", 6, { truncate: false });
    const keep = choice("checkbox", { id: "user-work-state-keep", checked: original?.keepOnLongRest === true, text: "長休後保留狀態" });
    let sequence = 0;
    const editor = createGrantEditor({ prefix: "user-work-state", nextIndex: () => ++sequence, grants0: original?.grants || {},
      fixedOnly: true, strictFixedChoices: true, stateGrants: true, legend: "啟用後套用的效果", allowGrant: key => STATE_GRANT_KEYS.has(key) });
    const error = element("p", "user-content-field-message");
    error.setAttribute("role", "alert");
    const remove = original && choice("checkbox", { id: "user-work-state-remove", text: "移除這件作品的房規狀態" });
    const guide = element("p", "user-content-note", "儲存後，到跑團模式的「總覽」選「＋ 啟用房規狀態」。角色即使沒有這件作品，也能手動啟用。");
    body.append(guide, labeled("狀態名稱（1～6 字）", label), keep.row, editor.box, ...(remove ? [remove.row] : []), error);
    await globalScope.AppDialog.showContent({ title: `〈${itemName(kind, work)}〉的房規狀態`, content: body, trigger,
      confirmLabel: "儲存", cancelLabel: "取消", initialFocus: "content", dismissOnBackdrop: false,
      onEscape: () => !closeNameTips(),
      async resolveConfirm() {
        error.textContent = "";
        const name = cleanToggleStateLabel(label.value);
        const removing = Boolean(remove?.input.checked);
        if (!removing && !name) {
          error.textContent = "請填寫 1～6 字的狀態名稱。";
          label.focus();
          return false;
        }
        let firstField;
        const grants = removing ? null : editor.read((message, field) => {
          if (!error.textContent) { error.textContent = message; firstField = field; }
        }, original?.grants);
        if (error.textContent) { firstField?.focus(); return false; }
        const result = await writeLibrary(current => {
          const latest = find(current);
          if (!latest || stableJson(latest.workState || null) !== stableJson(original || null)) return { fail: { reason: "stale" } };
          const updated = { ...latest };
          if (removing) delete updated.workState;
          else updated.workState = { ...extrasOf(original, ["label", "keepOnLongRest", "grants"]), label: name, ...(keep.input.checked ? { keepOnLongRest: true } : {}),
            ...(Object.keys(grants).length ? { grants } : {}) };
          return { next: { ...current, [kind]: current[kind].map(entry => entry === latest ? updated : entry) } };
        });
        if (!result.ok) {
          error.textContent = result.reason === "stale" ? "作品的房規狀態已變更，請關閉後重新開啟。" : "無法儲存房規狀態，請重新確認設定。";
          return false;
        }
        refreshSheet();
        return true;
      }
    });
    closeNameTips();
  }

  function overviewItem(kind, item, options) {
    const row = overviewItemDetails(kind, item, options);
    const edit = row.querySelector(".user-library-item__edit");
    if (!edit) return row;
    const actions = element("span", "user-library-item__actions");
    const stateButton = element("button", "user-library-item__state", item.workState ? "編輯房規狀態" : "新增房規狀態");
    stateButton.type = "button";
    stateButton.disabled = options.unreadable;
    stateButton.setAttribute("aria-label", `${itemName(kind, item)}：${stateButton.textContent}`);
    stateButton.addEventListener("click", () => options.close({ workState: { kind, id: itemId(kind, item) } }));
    edit.replaceWith(actions);
    actions.append(edit, stateButton);
    return row;
  }

  function overviewItemDetails(kind, item, { unreadable, close }) {
    const editable = EDITABLE_KINDS.includes(kind);
    const row = element("li", editable ? `user-library-item${kind === "spells" ? " user-library-item--spell" : ""}` : "user-library-item user-library-item--raw");
    const title = element("div", "user-library-item__title");
    const name = element("span", "user-library-item__name", itemName(kind, item));
    if (editable) appendEnglishName(name, item.nameEn);
    title.appendChild(name);
    row.appendChild(title);
    if (!editable) return row;
    if (kind === "classes") {
      row.dataset.userClassId = item.id;
      title.appendChild(element("span", "user-library-item__type", `D${item.hitDie}・${item.features.length} 項能力`));
      row.appendChild(element("span", "user-library-item__usage", characterClassLevel(item.id) ? "這個角色：使用中" : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editClass: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "spells") {
      row.dataset.spellId = item.spellId;
      title.appendChild(element("span", "user-library-item__type", `${SPELL_LEVEL_LABELS[item.level] || `${item.level} 環`}・${spellClassText(item.classes)}`));
      // 只是狀態文字（tabletop-custom-spells.js 依目前角色算），不是勾選；沒用到時不寫。
      const usage = globalScope.TabletopCustomSpells?.getUsageLabels?.(item.spellId) || [];
      const legacyOnly = usage.length === 1 && usage[0] === "額外法術（舊資料）";
      row.appendChild(element("span", `user-library-item__usage${legacyOnly ? " user-library-item__usage--legacy" : ""}`,
        usage.length ? `這個角色：${usage.join("、")}` : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.nameZh}`);
      edit.addEventListener("click", () => close({ editSpell: item.spellId }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "optionLibraries") {
      // 選項庫：「名稱｜掛在：契術師・12 個選項｜這個角色：使用中｜編輯」；掛的位置找不到時第二欄紅字。
      row.classList.add("option-library-row");
      row.dataset.optionLibraryId = item.id;
      const info = libraryAttachInfo(item);
      const type = element("span", "user-library-item__type option-library-row__where");
      const count = `${item.options.length} 個選項${item.options.length >= OPTION_LIBRARY_LIMITS.options ? `（上限 ${OPTION_LIBRARY_LIMITS.options}）` : ""}`;
      if (info.status === "missing") {
        type.append(element("span", "option-library-row__warn", "掛的位置找不到"), element("span", "option-library-row__sub", libraryMissingTargetText(item)));
      } else if (info.status === "unsupported") {
        type.append(document.createTextNode("掛在："), element("span", "option-library-row__sub", "目前版本不支援的位置"));
      } else {
        type.textContent = `掛在：${info.label}・${count}`;
      }
      title.appendChild(type);
      row.appendChild(element("span", "user-library-item__usage", libraryAppliesTo(item) && libraryPickCount(item) ? "這個角色：使用中" : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editOptionLibrary: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "classOptions") {
      row.dataset.classOptionId = item.id;
      title.appendChild(element("span", "user-library-item__type", "自創選項"));
      row.appendChild(element("span", "user-library-item__usage", classOptionInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editClassOption: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "creatures") {
      // 自訂生物（5c）：「名稱／CR 1/2・中型野獸｜這個角色：異獸夥伴｜編輯」；和怪物資料同名（網站之後改了譯名）時第二行提醒。
      row.classList.add("user-library-item--spell");
      row.dataset.creatureId = item.id;
      title.appendChild(element("span", "user-library-item__type", creatureMetaText(item)));
      row.appendChild(element("span", "user-library-item__usage", creatureUsageText(item.id) ? `這個角色：${creatureUsageText(item.id)}` : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editCreature: item.id }));
      row.appendChild(edit);
      const shadow = globalScope.BestiaryCatalog?.findByName?.(item.name);
      if (shadow && shadow !== item.id && !isUserCreatureId(shadow)) {
        const warn = element("span", "user-library-item__intro user-creature-shadowed", `和怪物資料同名，說明裡的 {${item.name}} 會指到怪物資料，請改名。`);
        row.appendChild(warn);
      }
      return row;
    }
    if (kind === "items") {
      // 自訂物品（6a）：「名稱／奇物・非常見・需同調｜目前角色：物品欄 1 件・裝備於主手｜編輯」。
      row.classList.add("user-library-item--spell");
      row.dataset.itemId = item.id;
      title.appendChild(element("span", "user-library-item__type", itemMetaText(item)));
      const usage = itemUsageText(item.id);
      row.appendChild(element("span", "user-library-item__usage", usage ? `目前角色：${usage}` : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editItem: item.id }));
      row.appendChild(edit);
      return row;
    }
    if (kind === "backgrounds") {
      // 自訂背景（第 8 步）：「名稱｜敏・感・魅｜這個角色：使用中｜編輯」，第二行是介紹的第一行。
      row.dataset.backgroundId = item.id;
      title.appendChild(element("span", "user-library-item__type", item.abilities.map(id => Array.from(ABILITY_LABELS[id] || "")[0] || "").join("・")));
      row.appendChild(element("span", "user-library-item__usage", backgroundInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editBackground: item.id }));
      row.appendChild(edit);
      const introLine = typeof item.intro === "string" ? item.intro.split("\n").map(line => line.trim()).find(Boolean) : "";
      if (introLine) {
        const intro = element("span", "user-library-item__intro", introLine);
        intro.title = introLine;
        row.appendChild(intro);
      }
      return row;
    }
    if (kind === "races") {
      // 自訂種族（5a）：「名稱｜速度 30｜這個角色：使用中｜編輯」，第二行是介紹的第一行。
      row.dataset.raceId = item.id;
      title.appendChild(element("span", "user-library-item__type", `速度 ${item.speed}`));
      row.appendChild(element("span", "user-library-item__usage", raceInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editRace: item.id }));
      row.appendChild(edit);
      const introLine = typeof item.intro === "string" ? item.intro.split("\n").map(line => line.trim()).find(Boolean) : "";
      if (introLine) {
        const intro = element("span", "user-library-item__intro", introLine);
        intro.title = introLine;
        row.appendChild(intro);
      }
      return row;
    }
    if (kind === "subclasses") {
      row.dataset.subclassId = item.id;
      // 三行：名稱、職業（會施法的接「・會施法（法師的法術清單）」，B2、B12）、「這個角色：使用中」；「編輯」在右邊垂直置中。
      row.classList.add("user-library-item--subclass");
      const casting = item.spellcasting?.list ? `・會施法（${classLabel(item.spellcasting.list)}的法術清單）` : "";
      const parent = isUserClassId(item.class) && !classById(item.class) ? "找不到的自創職業" : classLabel(item.class);
      title.appendChild(element("span", "user-library-item__type", `${parent}${casting}`));
      row.appendChild(element("span", "user-library-item__usage", subclassInUse(item.id) ? "這個角色：使用中" : ""));
      const edit = element("button", "user-library-item__edit", "編輯");
      edit.type = "button";
      edit.disabled = unreadable;
      edit.setAttribute("aria-label", `編輯${item.name}`);
      edit.addEventListener("click", () => close({ editSubclass: item.id }));
      row.appendChild(edit);
      // 子職介紹（4c）：只露第一行，太長用省略號（CSS）。
      const introLine = typeof item.intro === "string" ? item.intro.split("\n").map(line => line.trim()).find(Boolean) : "";
      if (introLine) {
        const intro = element("span", "user-library-item__intro", introLine);
        intro.title = introLine;
        row.appendChild(intro);
      }
      return row;
    }
    row.dataset.featId = item.id;
    title.appendChild(element("span", "user-library-item__type", featTypeShort(item.type)));
    // 只是狀態文字，不是勾選；沒用到時不寫。
    row.appendChild(element("span", "user-library-item__usage", featInUse(item.id) ? "這個角色：使用中" : ""));
    const edit = element("button", "user-library-item__edit", "編輯");
    edit.type = "button";
    edit.disabled = unreadable;
    edit.setAttribute("aria-label", `編輯${item.name}`);
    edit.addEventListener("click", () => close({ edit: item.id }));
    row.appendChild(edit);
    return row;
  }

  // 總覽回傳編輯／新增的選項、LEAVE_OVERVIEW（玩家關閉）或 false（被其他視窗取代）。
  // 其他分頁改了內容庫、或從 JSON 檔加入之後重畫；內容庫讀不懂時最上面一個黃框，「編輯」「＋新增」「從 JSON 檔加入」停用。
  // reopened：從編輯視窗回來時重新打開。這時連點「儲存」的第二下（click 的 detail ≥ 2）可能落在總覽的按鈕上
  // （總覽變高後「關閉」剛好在「儲存」的位置），打開後 OVERVIEW_SETTLE_MS 內這種點擊不理會；單獨的一下照常。
  const OVERVIEW_SETTLE_MS = 600;
  const LEAVE_OVERVIEW = Symbol("leave overview");
  async function showOverview(trigger, view, reopened) {
    const openedAt = typeof performance === "undefined" ? 0 : performance.now();
    const swallowRepeatClick = event => {
      if (!reopened || event.detail < 2 || performance.now() - openedAt >= OVERVIEW_SETTLE_MS) return;
      if (!event.target?.closest?.('.app-dialog[data-variant="user-library-overview"] button, .app-dialog[data-variant="user-library-overview"] summary')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (reopened && typeof document !== "undefined") {
      document.addEventListener("click", swallowRepeatClick, true);
      globalScope.setTimeout(() => document.removeEventListener("click", swallowRepeatClick, true), OVERVIEW_SETTLE_MS);
    }
    let playerRequestedClose = false;
    const choice = await globalScope.AppDialog.showContent({
      title: "自創房規資料庫（這台裝置）", variant: "user-library-overview", trigger, initialFocus: "content",
      // 「從 JSON 檔加入」的結果疊在總覽上面；連點「儲存專長」時多出來的那一下不因點背景而關閉總覽。
      allowNested: true, dismissOnBackdrop: false,
      // 只有叉與 Esc 走 confirmClose。AppDialog 直接取代視窗時也回傳 false，但不會呼叫這裡。
      confirmClose: () => { playerRequestedClose = true; return true; },
      onClose: () => { activeOverview = null; },
      actions: [
        { label: "從 JSON 檔加入", disabled: libraryStatus !== "ok", resolve: () => { pickMergeFile(); return false; } },
        { label: "關閉", value: LEAVE_OVERVIEW }
      ],
      renderContent(body, dialog) {
        const banner = element("div", "user-library-banner");
        banner.setAttribute("role", "status");
        const backupReminder = element("p", "user-library-kind__note", "你的房規存在目前使用的瀏覽器裡。清除瀏覽資料前，記得先備份。");
        const capacity = element("p", "user-content-note");
        const mib = bytes => (bytes / (1024 * 1024)).toLocaleString("zh-TW", { maximumFractionDigits: 2 });
        const notes = element("dl", "user-library-notes");
        for (const [title, text] of [
          ["備份全部房規", workspaceOptions ? "到選角頁面按「匯出 JSON」，再選「自創房規資料庫」。"
            : "到選單「角色資料」按「匯出 JSON」，備份角色和全部房規。"],
          ["換裝置或改用離線版", "在新裝置或離線版打開「自創房規資料庫」，按「從 JSON 檔加入」，選擇備份檔。朋友傳來的房規檔也可以從這裡加入。"],
          ["分享角色卡", "角色連結只附上這個角色用到的房規。"]
        ]) {
          notes.append(element("dt", "", title), element("dd", "", text));
        }
        const storageInfo = element("details", "user-library-storage");
        const storageBody = element("div", "user-library-kind__body");
        storageBody.append(backupReminder, notes, capacity);
        storageInfo.append(element("summary", "", "備份與分享房規"), storageBody);

        const filters = element("div", "user-library-filters");
        const category = selectInput("user-library-category", [], "");
        let displayedLibrary;
        const search = element("input");
        search.type = "text";
        search.setAttribute("role", "searchbox");
        search.enterKeyHint = "search";
        search.id = "user-library-search";
        search.dataset.stateTransient = "true";
        search.placeholder = "搜尋中英文名稱";
        search.value = view.query;
        filters.append(labeled("作品類型", category), labeled("搜尋作品", search));
        const groups = element("div", "user-library-kinds");
        const savedNotice = element("div", "user-library-banner user-library-banner--info");
        savedNotice.setAttribute("role", "status");
        function renderSavedNotice() {
          savedNotice.replaceChildren();
          const saved = view.saved;
          const work = saved && session.state[saved.kind].find(record => record.id === saved.id);
          savedNotice.hidden = !work || libraryStatus !== "ok";
          if (savedNotice.hidden) return;
          savedNotice.appendChild(element("strong", "", `已儲存「${work.name}」`));
          const hasCharacter = Boolean(globalScope.WorkspaceCharacters?.getActive());
          const isItem = saved.kind === "items";
          const isFeat = saved.kind === "feats";
          if (!hasCharacter) {
            const instructions = isItem ? "到「裝備 → 自訂物品 → 從資料庫選」加入物品。"
              : isFeat ? "到數值頁的專長欄選用。" : "到數值頁的職業選單選用。";
            savedNotice.appendChild(element("span", "", "開啟角色卡後，" + instructions));
            return;
          }
          const toInventory = isItem && !itemUsage(work.id).count;
          const nextLabel = { items: toInventory ? "加入目前角色的物品欄…" : "前往角色裝備", feats: "前往角色專長", classes: "前往角色職業" };
          const next = element("button", "user-content-add", nextLabel[saved.kind]);
          next.type = "button";
          next.addEventListener("click", () => dialog.close({ destination: isItem ? "equipment" : "basic", workId: work.id, kind: saved.kind, toInventory }));
          savedNotice.appendChild(next);
        }

        category.addEventListener("change", () => { view.kind = category.value; render(); });
        search.addEventListener("input", () => { view.query = search.value; render(); });
        function render() {
          const unreadable = libraryStatus !== "ok";
          const focusedRow = document.activeElement?.closest?.("[data-feat-id], [data-subclass-id], [data-race-id], [data-background-id], [data-spell-id], [data-item-id], [data-class-option-id], [data-creature-id], [data-option-library-id]");
          const focusedSelector = focusedRow?.dataset.featId ? `[data-feat-id="${CSS.escape(focusedRow.dataset.featId)}"]`
            : focusedRow?.dataset.subclassId ? `[data-subclass-id="${CSS.escape(focusedRow.dataset.subclassId)}"]`
            : focusedRow?.dataset.raceId ? `[data-race-id="${CSS.escape(focusedRow.dataset.raceId)}"]`
            : focusedRow?.dataset.backgroundId ? `[data-background-id="${CSS.escape(focusedRow.dataset.backgroundId)}"]`
              : focusedRow?.dataset.spellId ? `[data-spell-id="${CSS.escape(focusedRow.dataset.spellId)}"]`
                : focusedRow?.dataset.itemId ? `[data-item-id="${CSS.escape(focusedRow.dataset.itemId)}"]`
                : focusedRow?.dataset.classOptionId ? `[data-class-option-id="${CSS.escape(focusedRow.dataset.classOptionId)}"]`
                  : focusedRow?.dataset.creatureId ? `[data-creature-id="${CSS.escape(focusedRow.dataset.creatureId)}"]`
                    : focusedRow?.dataset.optionLibraryId ? `[data-option-library-id="${CSS.escape(focusedRow.dataset.optionLibraryId)}"]`
                      : focusedRow?.dataset.userClassId ? `[data-user-class-id="${CSS.escape(focusedRow.dataset.userClassId)}"]` : "";
          groups.querySelectorAll(":scope > .user-library-kind:not([data-search-results])").forEach(group => {
            if (group.open) view.collapsed.delete(group.dataset.kind);
            else view.collapsed.add(group.dataset.kind);
          });
          banner.hidden = !unreadable;
          backupReminder.hidden = unreadable;
          capacity.hidden = unreadable || !workspaceOptions;
          if (displayedLibrary !== session.state) {
            const kinds = overviewKinds(session.state);
            category.replaceChildren(new Option("全部類型", ""), ...kinds.map(kind =>
              new Option(kind === "items" ? "物品（武器、護甲、奇物）" : kind === "classOptions" ? "選項庫" : kindLabel(kind), kind)));
            if (!kinds.includes(view.kind)) view.kind = "";
            category.value = view.kind;
            if (workspaceOptions) {
              const data = globalScope.Twd20Data;
              capacity.textContent = `已用空間　${mib(data.bytes(session.state))}／${mib(data.LIMITS.libraryBytes)} MiB`;
            }
            displayedLibrary = session.state;
          }
          banner.replaceChildren();
          if (unreadable) {
            // 黃框已經說明：開頁時跳的提示還在的話收掉，不蓋住視窗底部的按鈕。
            dismissStatusToast();
            banner.append(element("strong", "", `⚠ ${STATUS_TEXT[libraryStatus].title}`),
              element("span", "", libraryStatus === "newer"
                ? "這個頁面無法讀取較新版本網站存的資料，請重新整理頁面。重新整理之前，無法新增、修改、刪除作品，也無法從 JSON 檔加入。"
                : workspaceOptions ? "請重新整理頁面後再試。" : "請重新整理頁面。若重新整理後仍出現這則訊息，可以在「清除紀錄」時勾選「同時刪除自創房規資料庫」。重新整理之前，無法新增、修改、刪除作品，也無法從 JSON 檔加入。"));
          }
          renderSavedNotice();
          groups.replaceChildren();
          const query = view.query.trim().toLocaleLowerCase();
          overviewKinds(session.state).forEach(kind => {
            if (view.kind && view.kind !== kind) return;
            const items = session.state[kind] || [];
            const editable = EDITABLE_KINDS.includes(kind);
            if (!editable && !items.length) return;
            const group = element("details", "user-library-kind");
            group.dataset.kind = kind;
            group.open = query ? true : !view.collapsed.has(kind);
            const summary = element("summary");
            const libraryGroup = kind === "classOptions";
            summary.append(element("span", "user-library-kind__label", libraryGroup ? "選項庫" : kindLabel(kind)),
              element("span", "user-library-kind__count", libraryGroup ? `自創庫 ${(session.state.optionLibraries || []).length} 組（上限 ${ADD_LIMITS.optionLibraries}）`
                : editable ? `${items.length} ${KIND_COUNT_UNITS[kind] || "個"}（上限 ${KIND_LIMITS[kind]}）` : `${items.length} 個`));
            const inner = element("div", "user-library-kind__body");
            if (query) {
              const kinds = libraryGroup ? ["classOptions", "optionLibraries"] : [kind];
              const list = element("ul", "user-library-items");
              for (const source of kinds) {
                for (const item of session.state[source] || []) {
                  if (itemName(source, item).toLocaleLowerCase().includes(query) || (editable && item.nameEn?.toLocaleLowerCase().includes(query))) {
                    list.appendChild(overviewItem(source, item, { unreadable, close: result => dialog.close(result) }));
                  }
                }
              }
              if (!list.childElementCount) return;
              summary.lastChild.textContent = `找到 ${list.childElementCount} 筆`;
              group.dataset.searchResults = "true";
              inner.appendChild(list);
              group.append(summary, inner);
              groups.appendChild(group);
              return;
            }
            if (libraryGroup) {
              renderLibraryOverviewGroup(inner, { unreadable, close: result => dialog.close(result) });
              group.append(summary, inner);
              groups.appendChild(group);
              return;
            }
            if (!editable) inner.appendChild(element("p", "user-library-kind__note", `這一版的網站還不能使用或編輯${kindLabel(kind)}，會原樣保留；換上新版網站就能用。`));
            if (!items.length) {
              // 讀不懂時記憶體裡可能是空的（剛開頁），但裝置上其實有作品：不說「還沒有」。
              inner.appendChild(element("p", "user-library-empty", unreadable ? "這部分的資料無法讀取，暫時不列出。" : KIND_EMPTY_TEXT[kind] || `還沒有自創${kindLabel(kind)}。`));
            } else {
              const list = element("ul", "user-library-items");
              // dialog.close 在第一次畫的時候還是 AppDialog 的暫時函式：按下時才去拿。
              items.forEach(item => list.appendChild(overviewItem(kind, item, { unreadable, close: result => dialog.close(result) })));
              inner.appendChild(list);
            }
            if (editable && kind === "classOptions") {
              const tools = element("div", "user-library-kind__tools");
              const full = items.length >= KIND_LIMITS[kind];
              CLASS_OPTION_ADD_BUTTONS.forEach(([optionKind, text]) => {
                const add = element("button", "user-content-add", text);
                add.type = "button";
                add.disabled = unreadable || full;
                add.addEventListener("click", () => dialog.close({ newClassOption: optionKind }));
                tools.appendChild(add);
              });
              if (!unreadable && full) tools.appendChild(element("span", "user-content-note", kindLimitNote(kind, items.length)));
              inner.appendChild(tools);
            } else if (editable) {
              const tools = element("div", "user-library-kind__tools");
              const add = element("button", "user-content-add", KIND_ADD_LABELS[kind]);
              add.type = "button";
              // 子職達到同一職業上限時，該職業不能再新增。
              const classesFull = kind === "subclasses" && !userSubclassClassIds().some(id => subclassCountForClass(id) < SUBCLASS_LIMITS.perClass);
              add.disabled = unreadable || items.length >= KIND_LIMITS[kind] || classesFull;
              add.addEventListener("click", () => dialog.close(KIND_NEW_CHOICES[kind]));
              tools.appendChild(add);
              if (!unreadable && add.disabled) tools.appendChild(element("span", "user-content-note", classesFull && items.length < KIND_LIMITS[kind]
                ? `每個職業的自創子職都已達上限（各 ${SUBCLASS_LIMITS.perClass} 個）。如需新增，請先刪除不需要的作品。` : kindLimitNote(kind, items.length)));
              if (kind === "creatures") tools.appendChild(element("span", "user-content-note", `說明裡寫 {${items[0]?.name || "狼"}} 會變成可點開資料卡的名稱。`));
              if (kind === "items") tools.appendChild(element("span", "user-content-note", "在物品欄點「自訂物品」，選「從資料庫選」加入角色。"));
              inner.appendChild(tools);
            }
            group.append(summary, inner);
            groups.appendChild(group);
          });
          if (query && !groups.childElementCount) groups.appendChild(element("p", "user-content-note", "找不到符合的作品。請更換名稱或作品類型。"));
          const focusTarget = focusedSelector ? groups.querySelector(`${focusedSelector} .user-library-item__edit:not(:disabled)`) : null;
          focusTarget?.focus();
          // 第一次畫時按鈕列還沒建好，由 actions 的 disabled 決定。
          dialog.setActionDisabled?.(MERGE_ACTION_INDEX, unreadable);
        }
        render();
        activeOverview = { refresh: render };
        body.append(banner, savedNotice, filters, groups, storageInfo);
      }
    });
    return choice === false && playerRequestedClose ? LEAVE_OVERVIEW : choice;
  }

  async function maybeShowLibraryInstallGuide(trigger) {
    if (globalScope.SHARE_MODE === true || globalScope.location?.protocol === "file:" || writesLocked || libraryStatus !== "ok") return;
    const guide = globalScope.LibraryInstallGuide;
    if (!guide?.getPlatform()) return;
    const storage = globalScope.dndStorage;
    const show = () => {
      if (installGuideShownInPage || storage?.getItem(INSTALL_GUIDE_SEEN_KEY) === "true" || document.querySelector(".app-dialog")) return;
      const platform = guide.getPlatform();
      // 鎖到手時再確認，避免蓋掉玩家剛打開的視窗，或在其他分頁把資料庫換成讀不懂的版本後顯示。
      if (!platform || readStoredLibrary().status !== "ok" || !guide.open(platform, { trigger })) return;
      installGuideShownInPage = true;
      try {
        if (storage?.setItem(INSTALL_GUIDE_SEEN_KEY, "true") === true) installGuideShownInPage = false;
      } catch (_error) { /* 無法寫入時用頁面記憶。 */ }
    };
    // 同源分頁共用一次。只鎖檢查、顯示與記錄，不等玩家關閉提醒。
    const locks = globalScope.navigator?.locks;
    if (typeof locks?.request === "function") {
      try { await locks.request(INSTALL_GUIDE_SEEN_KEY, show); return; }
      catch (_error) { /* 不能取得鎖時仍讀共享的記錄。 */ }
    }
    show();
  }

  /** 選單「角色資料」區的「自創房規資料庫」：總覽 → 編輯 → 回到總覽，直到玩家關閉總覽。分享模式沒有這個入口。 */
  async function openLibraryOverview(trigger = document.getElementById("utility-menu-toggle")) {
    if (overviewOpen || globalScope.SHARE_MODE === true) return;
    overviewOpen = true;
    const view = { kind: "", query: "", collapsed: new Set(), saved: null };
    try {
      for (let reopened = false; ; reopened = true) {
        const choice = await showOverview(trigger, view, reopened);
        view.saved = null;
        if (choice?.destination) {
          globalScope.showTab(choice.destination, document.querySelector(`.tab-button[aria-controls="tab-${choice.destination}"]`));
          if (choice.toInventory) {
            const result = await globalScope.InventoryUI.openCustomDialog(document.getElementById("inventory-add"), choice.workId);
            if (result !== "added") break;
          }
          let target = choice.kind === "feats" ? "feat-management-section" : "class";
          if (choice.destination === "equipment") {
            const item = itemById(choice.workId);
            const kind = item?.kind === "base" ? itemBaseKind(item.base) : item?.kind;
            if (kind === "weapon" || item?.use === "held") target = "mainHand";
            else if (kind === "shield" || item?.armor?.category === "shield") target = "offHand";
            else if (kind === "armor") target = "armor";
            else target = "inventory-add";
          }
          const field = document.getElementById(target);
          if (field && choice.kind === "feats") field.tabIndex = -1;
          field?.focus();
          break;
        }
        if (choice === "new" || choice?.edit) {
          await openFeatEditor(choice.edit || null, trigger, id => { view.saved = { kind: "feats", id }; });
        }
        else if (choice?.workState) await editWorkState(choice.workState.kind, choice.workState.id, trigger);
        else if (choice === "newClass" || choice?.editClass) await globalScope.UserClassEditor?.open({
          classId: choice.editClass || "", trigger, onSaved: id => { view.saved = { kind: "classes", id }; }
        });
        else if (choice === "newSubclass") await openSubclassEditor(null, trigger);
        else if (choice?.editSubclass) await openSubclassEditor(choice.editSubclass, trigger);
        else if (choice === "newRace") await openRaceEditor(null, trigger);
        else if (choice?.editRace) await openRaceEditor(choice.editRace, trigger);
        else if (choice === "newBackground") await openBackgroundEditor(null, trigger);
        else if (choice?.editBackground) await openBackgroundEditor(choice.editBackground, trigger);
        else if (choice === "newSpell") await globalScope.TabletopCustomSpells?.openEditor(null, trigger);
        else if (choice?.editSpell) await globalScope.TabletopCustomSpells?.openEditor(choice.editSpell, trigger);
        else if (choice?.newClassOption) await openClassOptionEditor(null, choice.newClassOption, trigger);
        else if (choice?.editClassOption) await openClassOptionEditor(choice.editClassOption, "invocation", trigger);
        else if (choice === "newOptionLibrary") await openOptionLibraryEditor(null, trigger);
        else if (choice?.editOptionLibrary) await openOptionLibraryEditor(choice.editOptionLibrary, trigger);
        else if (choice?.viewOfficial) await openOfficialOptionsViewer(choice.viewOfficial, trigger);
        else if (choice === "newCreature") await openCreatureEditor(null, trigger);
        else if (choice === "newItem" || choice?.editItem) {
          const result = await openItemEditor(choice.editItem || null, trigger);
          if (result?.saved) view.saved = { kind: "items", id: result.saved };
        }
        else if (choice?.editCreature) await openCreatureEditor(choice.editCreature, trigger);
        else {
          if (choice === LEAVE_OVERVIEW) await maybeShowLibraryInstallGuide(trigger);
          break;
        }
      }
    } finally {
      overviewOpen = false;
    }
  }

  // 「從 JSON 檔加入」失敗的說明（都沒有加入任何東西）。
  function mergeFailureMessage(outcome) {
    const nothing = "這次沒有加入任何東西。";
    switch (outcome?.reason) {
      case "noLibrary":
        return { title: "這個檔案沒有作品",
          message: `這個檔案裡沒有可以加入的作品（舊版網站匯出的檔案，或資料庫無法讀取時匯出的檔案都會這樣）。${nothing}\n\n「從 JSON 檔加入」只加入作品、不換角色；要換成檔案裡的角色，請用選單「角色資料」的「匯入JSON」。` };
      case "newerFile":
        return { title: "無法從這個檔案加入", message: `這個檔案是較新版本的網站存的，這個頁面無法讀取；請重新整理頁面，或改用最新的網站／離線檔。${nothing}` };
      case "limit": {
        // 官方庫的自創選項照種類說（「自訂魔能祈喚」）；選項庫是「自訂選項庫」。
        // 句子寫「自創${label}」：種類名稱本身已經是「自創選項」時不重複。
        const label = (outcome.optionKind ? CLASS_OPTION_KINDS[outcome.optionKind]?.label || kindLabel(outcome.kind) : kindLabel(outcome.kind)).replace(/^自創/u, "");
        const total = outcome.limit + outcome.over;
        return { title: `無法加入：自創${label}會超過上限`,
          message: `這台裝置已經有 ${outcome.current} 個自創${label}，檔案裡有 ${total - outcome.current} 個新的；全部加入會有 ${total} 個，超過上限 ${outcome.limit} 個。\n\n請先刪除 ${outcome.over} 個不需要的自創${label}，再加入一次。${nothing}` };
      }
      case "storage":
        return { title: "無法加入", message: `瀏覽器的儲存空間可能已滿。${nothing}請先刪除不需要的資料後再試。` };
      case "bytes":
        return { title: "自創房規資料庫容量不足", message: `${writeFailureMessage(outcome)}${nothing}` };
      case "unsupported":
        return { title: "無法加入", message: `這個檔案裡有這一版網站還無法處理的${kindLabel(outcome.kind)}。${nothing}請改用最新版的網站再加入。` };
      case "newer":
      case "invalid":
        if (libraryStatus !== "ok") return { title: "無法加入", message: `${statusMessage(libraryStatus)}${nothing}` };
        break;
      default:
        break;
    }
    if (outcome?.reason === "invalidFile") {
      return { title: "無法從這個檔案加入", message: `這不是角色卡匯出的 JSON 檔，或檔案已損壞、超過 2 MiB、裡面的作品格式不正確。${nothing}` };
    }
    return { title: "無法加入", message: `原本的資料庫沒有改變，請重試。${nothing}` };
  }

  // 加入的結果：加入了哪些（另存成新名稱的標出來）、略過幾個一模一樣的；角色沒有改變。
  function showMergeResult(report) {
    const renamed = new Map(report.renamed.filter(entry => entry.from !== entry.to).map(entry => [entry.id, entry]));
    const added = report.added.length;
    return globalScope.AppDialog.showContent({
      title: added ? `已加入 ${added} 個作品` : "沒有新的作品",
      variant: "user-library-merge",
      renderContent(body) {
        if (added) {
          const section = element("section", "user-library-result");
          section.appendChild(element("h3", "user-library-result__title", "加入了這些作品："));
          const list = element("ul", "user-library-list");
          report.added.forEach(entry => {
            const item = element("li");
            const rename = renamed.get(entry.id);
            if (rename) {
              // 「夜行者 → 另存成 夜行者(2)」：一般的行內文字（複製或朗讀時中間有空格）。
              item.append(document.createTextNode(`${rename.from} `), element("span", "user-library-renamed__arrow", "→ 另存成"),
                document.createTextNode(" "), element("strong", "", rename.to));
            } else {
              item.appendChild(document.createTextNode(entry.name));
            }
            item.appendChild(element("small", "", `（${entry.kind === "classOptions" ? CLASS_OPTION_KINDS[classOptionById(entry.id)?.kind]?.label || kindLabel(entry.kind) : kindLabel(entry.kind)}）`));
            list.appendChild(item);
          });
          section.appendChild(list);
          if (renamed.size) section.appendChild(element("p", "user-library-group__note", "「另存成」：這台裝置已經有同名、內容不一樣的作品，兩個都留著，檔案裡的那個名稱後面加上編號。"));
          const renamedCreatures = report.renamed.filter(entry => entry.kind === "creatures" && entry.from !== entry.to);
          if (renamedCreatures.length) {
            const creatureNote = element("p", "user-library-group__note", `生物改了名稱：檔案裡的作品說明寫的 ${renamedCreatures.map(entry => `{${entry.from}}`).join("、")} 會指到這台裝置原本的那一隻（或怪物資料），要指到加入的這隻，請把說明改成新名稱。`);
            creatureNote.dataset.creatureLinks = "off";
            section.appendChild(creatureNote);
          }
          body.appendChild(section);
        }
        if (report.skipped || !added) {
          body.appendChild(element("p", "user-library-result__skipped", added ? `另外 ${report.skipped} 個和這台裝置上的一模一樣，略過。`
            : report.skipped ? `檔案裡的 ${report.skipped} 個作品和這台裝置上的一模一樣，沒有加入任何東西。` : "這個檔案的資料庫是空的，沒有可以加入的作品。"));
        }
        if (added) {
          const addedClasses = report.added.some(entry => entry.kind === "classes");
          const addedOther = report.added.some(entry => entry.kind !== "classes");
          const nextSteps = ["目前的角色沒有改變。"];
          if (addedClasses) nextSteps.push("要使用加入的職業，請在數值頁的職業選單選擇。");
          if (addedOther) nextSteps.push("如需使用加入的作品，請在角色卡上選擇專長、準備法術等原本的位置選取。");
          body.appendChild(element("p", "user-library-group__note", nextSteps.join("")));
        }
      },
      confirmLabel: "知道了"
    });
  }

  /**
   * 「從 JSON 檔加入」的結果（index.html 讀檔、照匯入預檢之後呼叫）：outcome 是 mergeLibrary() 的回傳，
   * 或 { reason: "invalidFile" | "newerFile" | "noLibrary" }。成功時重列選單、總覽重畫；角色資料與 autosave 不動。
   */
  function showMergeOutcome(outcome) {
    if (outcome?.ok) {
      refreshSheet();
      activeOverview?.refresh();
      return showMergeResult(outcome);
    }
    const { title, message } = mergeFailureMessage(outcome);
    return globalScope.AppDialog.showMessage({ title, message, confirmLabel: "知道了" });
  }

  globalScope.UserContent = Object.freeze({
    VERSION,
    LIBRARY_KEY,
    KINDS,
    KIND_LABELS,
    LIMITS,
    ADD_LIMITS,
    getReadCountLimits: READ_COUNT_LIMITS,
    // 內容庫：驗證（normalize 是 normalizeLibrary 的舊名，validateCharacterState 用）、讀寫、合併與比對。
    normalize: normalizeLibrary,
    normalizeLibrary,
    inspectLibrary,
    inspectLibrarySnapshot,
    load,
    apply: load,
    getState,
    getLibrary: () => copyState(session.state),
    getStatus,
    writeFailureMessage,
    getExportState,
    getShareState,
    getBackupDependencies,
    getActiveClassSpellbooks,
    useWorkspace,
    refreshWorkspace,
    replaceLibrary,
    mergeLibrary,
    planMerge,
    checkMerge,
    mergeLegacyState,
    compareLibrary,
    compareLibraries,
    clearLibrary,
    countLibrary,
    libraryKinds,
    kindLabel,
    librarySizes,
    watchStorage,
    lockWrites,
    getFeats: () => copyState(session.state.feats),
    getClasses: () => copyState(session.state.classes),
    getClassRecord: id => { const record = classById(id); return record ? copyState(record) : null; },
    getClassDependentSubclasses: id => session.state.subclasses.filter(item => item.class === id).map(({ id, name }) => ({ id, name })),
    createClassFeatureGrantEditor,
    createClassFeatureAuthorEditors,
    createClassFeatureStateEditors,
    createClassSpellGrantEditor,
    createClassFeatureOptionEditor,
    getClassCraftingChoices,
    getCraftingFeatures,
    getChargeConversionFeatures,
    getSpellStorageFeatures,
    getDyingRescueFeatures,
    getClassEntityFeatures,
    getTransformationFeatures,
    getTransformationTargets,
    getTransformationItem: id => itemById(id),
    getArmorModeFeatures,
    getArmorModeChoice,
    isArmorModeBoundUid,
    setArmorModeChoice,
    getActiveArmorModeEffectSources,
    createClassFeatureTableEditor,
    getClassFeatSlots,
    getClassFeatSelection,
    setClassFeatSelection,
    getClassEquipmentChoices,
    getClassEquipmentItemLabel,
    getClassEditorOptions: () => ({ abilities: CLASS_ABILITIES, skills: skillNames(), armor: ARMOR_TRAINING,
      toolGroups: globalScope.ToolProficiencyCatalog?.groups || [],
      weapons: { simple: WEAPON_CATEGORIES.simple, martial: WEAPON_CATEGORIES.martial },
      attunementLimits: CLASS_ATTUNEMENT_LIMITS,
      dyingRescue: { maxItems: CLASS_DYING_RESCUE_MAX_ITEMS, maxHp: CLASS_DYING_RESCUE_MAX_HP },
      chargeConversion: { banks: CLASS_CHARGE_CONVERSION_BANKS, maxLevel: CLASS_CHARGE_CONVERSION_MAX_LEVEL, maxAmount: CLASS_CHARGE_CONVERSION_MAX_AMOUNT },
      spellStorage: { targets: CLASS_SPELL_STORAGE_TARGETS, castingTimes: CLASS_SPELL_STORAGE_CASTING_TIMES, maxLevel: SPELL_LEVEL_MAX, maxUses: CLASS_SPELL_STORAGE_MAX_USES },
      deployable: { kinds: CLASS_ENTITY_KINDS, expiry: CLASS_ENTITY_EXPIRY, commandModes: CLASS_ENTITY_COMMAND_MODES,
        growthModes: CLASS_COMPANION_GROWTH, maxHpPerLevel: CLASS_COMPANION_MAX_HP_PER_LEVEL, maxCommandUses: CLASS_COMPANION_MAX_COMMAND_USES,
        maxLimit: CLASS_ENTITY_MAX, maxCost: CLASS_ENTITY_MAX_COST,
        creatures: globalScope.BestiaryCatalog?.list?.() || [] },
      limits: { ...CLASS_LIMITS, name: LIMITS.name, nameEn: LIMITS.nameEn, shortName: SUBCLASS_LIMITS.shortName, featureSeq: SUBCLASS_LIMITS.featureSeq, optionTextTotal: SUBCLASS_LIMITS.optionTextTotal },
      featTypes: Object.fromEntries(CLASS_FEAT_TYPES.map(type => [type, globalScope.getFeatTypeLabel?.(type)?.short || type])),
      spellcasting: { progressions: CLASS_CASTING_PROGRESSIONS, abilities: Object.fromEntries(SUBCLASS_CASTING_ABILITIES.map(id => [id, ABILITY_LABELS[id]])),
        lists: SPELL_CLASS_LABELS, limits: { ...SUBCLASS_CASTING_LIMITS, spellList: CLASS_LIMITS.spellList } } }),
    isUserClassId,
    createClassId,
    normalizeClass,
    saveClass,
    removeClass,
    // 自訂物品（6a）：內容庫裡的整份、檢查、編輯視窗（openItemEditor：總覽與物品欄捷徑）、物品詳情、物品欄「從資料庫選」、效果來源。
    ITEM_LIMITS,
    getItems: () => copyState(session.state.items || []),
    getItemRecord: itemId => { const item = itemById(itemId); return item ? copyState(item) : null; },
    planBackupEquipmentRemaps,
    normalizeItem,
    openItemEditor,
    renderUserItemDetail,
    getItemPickerEntries,
    getActiveItemEffectSources,
    // 自創法術：內容庫裡的整份（編輯、刪除用）、欄位選項與職業清單；寫入經 saveSpell／removeSpell。
    SPELL_LIMITS,
    SPELL_OPTIONS,
    SPELL_CLASS_LABELS,
    getSpellClassOptions,
    SPELL_LEVEL_LABELS,
    getSpells: () => copyState(session.state.spells || []),
    getSpellRecord: spellId => { const spell = (session.state.spells || []).find(item => item.spellId === spellId); return spell ? copyState(spell) : null; },
    normalizeSpell,
    isBuiltInSpellName,
    spellClassText,
    saveSpell,
    removeSpell,
    // 骰式與數值填空：純函式（Node 可測）與跑團用的讀值、擲骰、說明顯示；子職與種族沿用。
    parseDiceTemplate,
    resolveDiceTemplate,
    describeUserText,
    substituteUserText,
    getUserTextValues,
    rollUserDice,
    describeActionDice,
    renderUserActionDescription,
    openLibraryOverview,
    showMergeOutcome,
    openFeatEditor,
    // 自訂子職（4a）：編輯視窗、職業頁的段落與玩家選、效果來源、找不到時的判斷。
    openSubclassEditor,
    SUBCLASS_LIMITS,
    isUserSubclassId,
    getSubclass: id => { const subclass = subclassById(id); return subclass ? copyState(subclass) : null; },
    getSubclasses: () => copyState(session.state.subclasses || []),
    subclassFeatureLevels,
    getActiveSubclassEffectSources,
    getStateDefinitions,
    getToggleStateLabel,
    getWorkStateEffectSources,
    formatStateGrantSummary,
    decorateSubclassFeatures,
    // 自訂種族（5a）
    isUserRaceId,
    getRaces: () => copyState(session.state.races || []),
    getActiveRaceEffectSources,
    decorateRaceFeatures,
    getRacePickIssues,
    getRaceSelectOptions,
    openRaceEditor,
    MISSING_RACE_TEXT,
    // 自訂背景（第 8 步）：選單、背景頁、提醒、編輯視窗；舊資料轉換（index.html）用的檢查與本機搬家失敗時的暫時背景。
    BACKGROUND_LIMITS,
    isUserBackgroundId,
    normalizeBackground,
    getBackgrounds: () => copyState(session.state.backgrounds || []),
    getBackgroundSelectOptions,
    renderBackgroundFeature,
    getBackgroundIssues,
    openBackgroundEditor,
    setTransientBackgrounds,
    MISSING_BACKGROUND_TEXT,
    renderUserFeatureTabletopText,
    getSubclassFeatureLabel,
    getRestOptionGroups,
    setRestOptionChoice,
    getSubclassPickIssues,
    getUserFeatHintEntries,
    getContentPicksState,
    getShareContentPicks,
    setContentPicksState,
    MISSING_SUBCLASS_TEXT,
    closeNameTips,
    attachNameTips,
    // 給予與選擇的共用底層（專長；之後的子職能力、種族特質沿用）：
    // normalizeChoices／normalizeGrants／resolveGrants／summarizeGrants／cleanPicks／fillGrantNames／grantItemText 是純函式。
    CHOICE_KINDS,
    normalizeChoices,
    normalizeGrants,
    resolveGrants,
    summarizeGrants,
    cleanPicks,
    choiceOptions,
    fillGrantNames,
    grantItemText,
    GRANT_ITEMS,
    getActiveFeatEffectSources,
    renderFeatDescription,
    fillFeatGrantText,
    invalidateGrants,
    normalizeTickedSaves,
    isValidPickState,
    // 自訂職業選項（4d）：編輯視窗、角色的勾選（__userClassOptions）、職業頁卡片與摘要、效果、法術、跑團、PDF。
    CLASS_OPTION_LIMITS,
    normalizeClassOption,
    openClassOptionEditor,
    getClassOptions: () => copyState(session.state.classOptions || []),
    getClassOptionPicksState,
    setClassOptionPicksState,
    isValidClassOptionPicks,
    getClassOptionPicksFor,
    setClassOptionPicksFor,
    setClassOptionChecked,
    renderClassOptionCards,
    appendClassOptionSummary,
    getClassOptionCount,
    getClassOptionIssues,
    getActiveClassOptionEffectSources,
    getActiveClassOptionSpells,
    getActiveClassOptionNames,
    getActiveMetamagicOptions,
    renderClassOptionTabletopText,
getClassOptionActionEntries,
    // 選項庫（21.37）：編輯視窗、角色的勾選（__userClassOptions.libraries 與 __userContentPicks 的每一次）、角色能力視窗的頁籤、種族頁與專長方框的區塊、
    // 效果、法術、資源、跑團的庫區塊與按鈕、提醒、PDF。
    OPTION_LIBRARY_LIMITS,
    CLASS_OPTION_ADD_LIMITS,
    SPELL_EDIT_DESCRIPTION,
    normalizeOptionLibrary,
    openOptionLibraryEditor,
    openOfficialOptionsViewer,
    getOptionLibraries: () => copyState(session.state.optionLibraries || []),
    getCharacterOptionLibraryTabs,
    renderOptionLibraryBlock,
    appendAttachedLibraries,
    addLibraryPick,
    removeLibraryPick,
    removeLibraryOption,
    setLibraryPickValue,
    getOptionLibraryIssues,
    getActiveOptionLibraryEffectSources,
    getActiveOptionLibraryLines,
    getOptionLibraryHintEntries,
    getOptionLibraryActionEntries,
    getOptionLibraryTabletopBlocks,
    getLibraryOptionTabletopText,
    getOptionLibraryResourceSpecs,
    getClassLibraryPicksFor,
    setClassLibraryPicksFor,
    // 給予法術（5b）：目前生效的法術（spell-sources.js）、有沒有施法來源（character-rules.js）、專長列的玩家選下拉（feat-ui.js）、說明的一行。
    GRANTED_SPELL_USES,
    spellResourceUnavailableMessage,
    getActiveGrantedSpells,
    hasActiveGrantedSpellSource,
    getFeatSpellPickGroups,
    spellPickCandidates,
    grantedSpellsText,
    normalizeGrantedSpells: (value, max = GRANTED_SPELL_MAX.subclass) => normalizeGrantedSpells(value, { left: EXTRA_LIMIT }, max),
    // 自訂生物（5c）：編輯視窗（入口只在總覽）、內容庫裡的作品、轉成資料卡形狀、寫到 {名稱} 的地方、從怪物資料複製（測試用）。
    CREATURE_LIMITS,
    MISSING_CREATURE_TEXT,
    openCreatureEditor,
    isUserCreatureId,
    getCreatures: () => copyState(session.state.creatures || []),
    normalizeCreature: value => normalizeCreature(value),
    toCreatureCard,
    creatureNameReferences: (name, options = {}) => creatureNameReferences(name, options),
    creatureDraftFromSrd
  });
})(window);
