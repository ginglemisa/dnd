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
  const statusMessage = status => session.workspaceOptions && status === "invalid"
    ? "自創房規資料庫的資料無法讀取，請重新整理頁面後再試。" : STATUS_TEXT[status].toast;
  const unreadableEditorMessage = status => session.workspaceOptions && status === "invalid"
    ? "目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。" : EDITOR_UNREADABLE_TEXT[status];

  // 讀不懂的提示 toast（同一時間最多一個）。
  const STATUS_TOAST_VARIANT = "user-library-status";
  const dismissStatusToast = () => globalScope.AppDialog?.dismissToasts?.({ variant: STATUS_TOAST_VARIANT });

  const kinds = createUserContentKinds({ format: UserLibraryFormat });
  const {
    KINDS, KIND_LABELS, LIMITS, ADD_LIMITS, MAX_LEVEL, FEAT_ID_PATTERN, EXTRA_LIMIT, isCombinedUses, ABILITIES,
    ABILITY_LABELS, SPELL_LIMITS, SPELL_EDIT_DESCRIPTION, SPELL_CLASS_LABELS, SPELL_CLASS_IDS, SPELL_LEVEL_LABELS,
    SPELL_SCHOOL_IDS, SPELL_OPTIONS, SPELL_CASTING_TIME_IDS, emptyLibrary, EMPTY_LIBRARY, SUBCLASS_LIMITS,
    CLASS_LIMITS, isUserClassId, RACE_TRAIT_ID_PATTERN, isUserRaceId, BACKGROUND_LIMITS, BACKGROUND_SPELL_LISTS,
    BACKGROUND_GOLD_B, isUserBackgroundId, CLASS_OPTION_LIMITS, CLASS_OPTION_ADD_LIMITS, CLASS_OPTION_KINDS,
    CLASS_OPTION_LISTS, CLASS_OPTION_SPELL_USES, CLASS_OPTION_SPELL_ID_PATTERN, GRANTED_SPELL_USES,
    GRANTED_SPELL_USE_SHORT, GRANTED_SPELL_MAX, grantUsesSlotsByDefault, SPELL_PICK_GROUP_PATTERN,
    SPELL_ABILITY_PICK_KEY, OPTION_LIBRARY_LIMITS, LIBRARY_OPTION_ID_PATTERN, LIBRARY_PICK_ID_PATTERN,
    OPTION_LIBRARY_ATTACH_KINDS, isOptionLibraryId, libraryKinds, kindLabel, hasContent, itemId, itemName,
    READ_COUNT_LIMITS, subclassFeatureId, SUBCLASS_FEATURE_ID_PATTERN, USER_CLASS_FEATURE_ID_PATTERN,
    USER_CLASS_OPTION_ID_PATTERN, isClassPickSource, isUserSubclassId, isUserClassOptionId, isUserSpellId,
    CREATURE_LIMITS, isUserCreatureId, ITEM_LIMITS, ITEM_KINDS, isUserItemId
  } = kinds;

  // 多個模組共用的目前值。換庫與還原角色會替換物件，取用時才讀取。
  const session = {
    // 記憶體裡的內容庫（目前掛上的那一份）。讀不懂時（libraryStatus 不是 ok）照舊用這一份，不寫入。
    state: EMPTY_LIBRARY,
    libraryStatus: "ok",
    workspaceOptions: null,
    // 分享模式鎖定後（ShareReadonly.activate），內容庫的寫入 API 一律拒絕。
    writesLocked: false,
    // 目前開著的編輯視窗與「自創房規資料庫」總覽（其他分頁改了內容庫、或內容庫變成讀不懂時通知它們）。
    activeEditor: null,
    activeOverview: null,
    installGuideShownInPage: false,
    // 角色勾的自訂職業選項（__userClassOptions，4d）與生效清單的快取（見「自訂職業選項」一節）。
    classOptionPicks: { invocations: [], metamagic: [] },
    // 選項庫（21.37）：角色勾的（__userClassOptions.libraries）與每個庫在角色身上的狀態快取（見 libraryState）。
    libraryPicks: {},
    subclassPicks: {},
    // 本機搬家寫不進內容庫時（21.35 #25），這次開頁只掛在記憶體的舊自訂背景：不寫內容庫、不在總覽、不分享；index.html 同時暫停自動存檔。
    transientBackgrounds: []
  };
  const store = {
    INSTALL_GUIDE_SEEN_KEY, stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage,
    inspectLibrarySnapshot, readStoredLibrary, dismissStatusToast, setStatus, load, writeLibrary, checkLibrarySize,
    afterLibraryWrite, getExportState, getFreshEditorLibrary
  };

  const common = createUserValidateCommon({ globalScope, format: UserLibraryFormat, kinds });
  const {
    WEAPON_CATEGORIES, WITH_PROPERTY_CATEGORIES, weaponProperties, TEXT_CONTROL_CHARS, TEXT_CONTROL_CHARS_GLOBAL,
    ARMOR_TRAINING, ARMOR_GRANTS, sortedAbilities, isAbilityList, PREREQUISITE_KINDS, SPELL_LEVEL_MAX, skillNames,
    damageTypes, damageLabel, abilityIds, languageOptions, equipmentItemLabel, USER_PICK_STALE_SUFFIX, copyState,
    onlyKeys
  } = common;
  const grants = createUserValidateGrants({ globalScope, format: UserLibraryFormat, kinds, common });
  const {
    COUNT_GRANTS, PROFICIENCY_GRANT_MAX, UNARMED_STRIKE_DICE, UNARMED_DAMAGE_LABELS, UNARMED_ABILITIES,
    advantageTargets, GRANT_ITEMS, PICK_KEYS, PICK_LABELS, grantValueLabel, isWildShapeCrValue, wildShapeCrText,
    MOVEMENT_MODES, BONUS_CONDITION_LABELS, SPELL_BONUS_LABELS, SPELL_BONUS_PARTS, ATTACK_BONUS_SUMMARY_LABELS,
    bonusValueText, bonusNotes, BUILTIN_TOGGLE_STATES, stateEffectSources, normalizeGrants, isPickGrant,
    pickOptions, fixedPart, cleanPicks, resolveGrants, fillGrantNames, isSpellPickKey, normalizeGrantedSpells
  } = grants;
  const templates = createUserContentTemplates({ globalScope, format: UserLibraryFormat, kinds, common, grants });
  const {
    DICE_TOTAL_LIMIT, parseDiceTemplate, resolveDiceTemplate, describeSkippedDice, nameInfo, describeUserText,
    substituteUserText, classOptionNameContext, tableValueAt, tableColumnMax, characterClassLevel,
    subclassNameContext, contextForSubclass
  } = templates;
  const classValidation = createUserValidateClasses({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates,
    getCharacterClasses: () => ({ classById, builtinClassRules, appliedClassIds, classStores })
  });
  const {
    SUBCLASS_CASTING_LIMITS, SUBCLASS_CASTING_ABILITIES, classSubclassResource, subclassActionTarget,
    optionSetCount, CLASS_FEAT_TYPES, CLASS_ATTUNEMENT_LIMITS, CLASS_DYING_RESCUE_MAX_ITEMS,
    CLASS_DYING_RESCUE_MAX_HP, CLASS_CHARGE_CONVERSION_BANKS, CLASS_CHARGE_CONVERSION_MAX_LEVEL,
    CLASS_CHARGE_CONVERSION_MAX_AMOUNT, CLASS_SPELL_STORAGE_TARGETS, CLASS_SPELL_STORAGE_CASTING_TIMES,
    CLASS_SPELL_STORAGE_MAX_USES, CLASS_ENTITY_EXPIRY, CLASS_ENTITY_COMMAND_MODES, CLASS_ENTITY_KINDS,
    CLASS_COMPANION_GROWTH, CLASS_COMPANION_MAX_HP_PER_LEVEL, CLASS_COMPANION_MAX_COMMAND_USES, CLASS_ENTITY_MAX,
    CLASS_ENTITY_MAX_COST, CLASS_ABILITIES, CLASS_CASTING_PROGRESSIONS, CLASS_SPELL_SLOT_SOURCE, classCanCast,
    classEquipmentRuleIsFixed, getClassEquipmentChoices, getClassEquipmentItemLabel, isFixedCraftingGear,
    getClassCraftingChoices, normalizeClass, subclassFeatureLevels
  } = classValidation;
  const creatureValidation = createUserValidateCreatures({ globalScope, session, format: UserLibraryFormat, kinds, common, grants, templates });
  const {
    CREATURE_KEYS, CREATURE_ENTRY_KEYS, CREATURE_DICE_PATTERN, MISSING_CREATURE_TEXT, creatureLabels,
    creatureDiceAverage, normalizeCreature
  } = creatureValidation;
  const itemValidation = createUserValidateItems({ globalScope, format: UserLibraryFormat, kinds, common, grants });
  const {
    NEW_WEAPON_CATEGORIES, NEW_WEAPON_KINDS, NEW_WEAPON_DAMAGE_TYPES, NEW_WEAPON_PROPERTIES, NEW_ARMOR_CATEGORIES,
    poundsOf, newWeaponMasteries, ITEM_EFFECT_KEYS, ITEM_EFFECT_CONDITIONS, grantsFromItemEffects, ITEM_POOL_ID,
    USER_ITEM_NAME_SUFFIX, itemRarityLabel, itemBaseKind, itemPools, normalizeItem
  } = itemValidation;
  const validation = createUserValidateLibrary({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates, classValidation, creatureValidation,
    itemValidation, getCharacterClasses: () => ({ classById }), getCatalogs: () => ({ toItemRule })
  });
  const {
    CHOICE_KINDS, normalizeChoices, choiceOptions, raceActionTarget, normalizeBackground, normalizeClassOption,
    normalizeOptionLibrary, isBuiltInSpellName, normalizeSpell, inspectLibrary, normalizeLibrary
  } = validation;
  const ids = createUserContentIds({ globalScope, session, kinds, getCharacterClasses: () => ({ builtinClassEntries }) });
  const { createClassId } = ids;
  const merge = createUserContentMerge({
    globalScope, store, kinds, common, classValidation, creatureValidation, itemValidation, validation, ids,
    getCharacterClasses: () => ({ builtinClassEntries }), getCatalogs: () => ({ builtinBackgroundNameList }),
    getOptions: () => ({ builtinClassOptionNames })
  });
  const { planMerge, checkMerge, compareLibrary, compareLibraries, compareNormalizedLibraries } = merge;
  const backup = createUserContentBackup({
    globalScope, session, format: UserLibraryFormat, store, kinds, common,
    getCatalogs: () => ({
      shownBackgrounds, stringsOf, userRuleReferenceIds, referencedCreatureIds, itemCatalogName, itemBaseItemId
    }),
    getCharacterClasses: () => ({
      activeUserClassFeatures, classChoiceSources, subclassOptionState, effectiveSubclassOptions,
      eligibleArmorModeArmor, armorModeOption
    }),
    getOptions: () => ({ classOptionById, parseLibraryPickId, libraryAppliesTo }),
    getEffects: () => ({ resolveGrantedRow })
  });
  const { planBackupEquipmentRemaps, getBackupDependencies, getShareContentPicks, getShareState } = backup;
  const writes = createUserContentWrites({
    globalScope, session, store, kinds, common, classValidation, validation, ids,
    getCharacterClasses: () => ({ builtinClassEntries }), getCatalogs: () => ({ setTransientBackgrounds }),
    getOptions: () => ({ afterClassOptionChange, afterLibraryChange })
  });
  const {
    saveClass, removeClass, refreshSheet, saveSpell, removeSpell, refreshSubclassSheet, refreshRaceSheet,
    refreshBackgroundSheet, notifyItemsChange
  } = writes;
  const fields = createUserEditorFields({
    globalScope, session, store, kinds, common, templates,
    getEffects: () => ({ getUserTextValues, nameWord, element })
  });
  const { writeFailureMessage, closeNameTips, attachNameTips } = fields;
  const grantEditor = createUserEditorGrants({
    globalScope, session, format: UserLibraryFormat, kinds, common, grants, itemValidation, fields,
    getEffects: () => ({ grantItemText, element })
  });
  const spellEditor = createUserEditorSpells({
    globalScope, kinds, common, fields,
    getEffects: () => ({ element, spellResourceChoices, missingSpellResource, grantedSpellName })
  });
  const actionEditor = createUserEditorActions({
    globalScope, kinds, common, grants, templates, fields, grantEditor,
    getEffects: () => ({ getUserTextValues, nameWord, element })
  });
  const featureEditor = createUserEditorFeatures({
    format: UserLibraryFormat, kinds, common, grants, templates, classValidation, fields, grantEditor, spellEditor,
    actionEditor, getEffects: () => ({ element })
  });
  const {
    createClassFeatureGrantEditor, createClassFeatureStateEditors, createClassFeatureAuthorEditors,
    createClassSpellGrantEditor, createClassFeatureTableEditor, createClassFeatureOptionEditor
  } = featureEditor;
  const featEditor = createUserEditorFeat({
    globalScope, session, store, kinds, common, templates, validation, ids, writes, fields, grantEditor,
    spellEditor, actionEditor,
    getEffects: () => ({ MISSING_FEAT_REFERENCE, abilityMaxForType, getUserTextValues, element }),
    getCatalogs: () => ({ backgroundsUsingFeat })
  });
  const { openFeatEditor } = featEditor;
  const subclassEditor = createUserEditorSubclass({
    globalScope, session, store, kinds, common, grants, templates, classValidation, ids, writes, fields,
    grantEditor, spellEditor, actionEditor, featureEditor,
    getCharacterClasses: () => ({ classById, subclassById, classStores }), getEffects: () => ({ element })
  });
  const { openSubclassEditor } = subclassEditor;
  const originsEditor = createUserEditorOrigins({
    globalScope, session, store, kinds, common, templates, validation, ids, writes, fields, grantEditor,
    spellEditor, actionEditor,
    getCatalogs: () => ({ raceById, builtinBackgroundNameList, MAGIC_INITIATE_ID, toolGroupOf, backgroundInUse }),
    getEffects: () => ({ getUserTextValues, nameWord, element })
  });
  const { openRaceEditor, openBackgroundEditor } = originsEditor;
  const classOptionEditor = createUserEditorClassOptions({
    globalScope, session, store, kinds, common, templates, validation, ids, writes, fields, grantEditor,
    spellEditor, actionEditor,
    getOptions: () => ({ classOptionById, classOptionsOfKind, builtinClassOptionNames, afterClassOptionChange }),
    getEffects: () => ({ element })
  });
  const { openClassOptionEditor } = classOptionEditor;
  const optionEditor = createUserEditorOptionLibrary({
    globalScope, session, store, kinds, common, templates, classValidation, validation, ids, writes, fields,
    grantEditor, spellEditor, actionEditor,
    getOptions: () => ({
      optionLibraryById, parseLibraryPickId, libraryClassIds, libraryAttachInfo, libraryNameContext,
      afterLibraryChange, libraryRecoverKey, libraryTag
    }),
    getEffects: () => ({ element }), getCharacterClasses: () => ({ subclassById })
  });
  const { openOptionLibraryEditor } = optionEditor;
  const creatureEditor = createUserEditorCreature({
    globalScope, session, store, kinds, common, creatureValidation, ids, writes, fields,
    getEffects: () => ({ element }), getCatalogs: () => ({ creatureById, toCreatureCard, creatureNameReferences })
  });
  const { creatureDraftFromSrd, openCreatureEditor } = creatureEditor;
  const itemEditor = createUserEditorItem({
    globalScope, session, store, kinds, common, classValidation, itemValidation, ids, writes, fields, grantEditor,
    spellEditor, actionEditor, getCharacterClasses: () => ({ isArmorModeBoundUid }),
    getCatalogs: () => ({ itemCatalogName, itemById, ITEM_SLOT_LABELS, itemUsage }),
    getEffects: () => ({ element })
  });
  const { openItemEditor } = itemEditor;
  const overview = createUserContentOverview({
    globalScope, session, store, kinds, common, grants, templates, itemValidation, writes, fields, grantEditor,
    featEditor, subclassEditor, originsEditor, classOptionEditor, optionEditor, creatureEditor, itemEditor,
    getOptions: () => ({
      classOptionById, classOptionsOfKind, builtinClassOptionParts, libraryAttachInfo, libraryMissingTargetText,
      libraryAppliesTo
    }),
    getEffects: () => ({ element, appendEnglishName }),
    getCatalogs: () => ({
      spellClassText, backgroundInUse, featUsedBySelectedBackground, creatureMetaText, itemById, itemUsage,
      itemUsageText, itemMetaText
    }),
    getCharacterClasses: () => ({ classById })
  });
  const { openOfficialOptionsViewer, openLibraryOverview, showMergeOutcome } = overview;

  let workspaceLibrary = null;
  let workspaceRevision;
  let workspaceReadRequest = 0;
  let statusNotified = false;

  let watchingStorage = false;

  // 目前掛在 featRules／featText 上的自訂專長 ID（拿下時用）。
  let appliedFeatIds = [];

  let classOptionCache = null;

  let libraryStateCache = null;

  const classById = id => session.state.classes.find(item => item.id === id) || null;
  const builtinClassEntries = () => Object.entries(classStores().rules || {}).filter(([id]) => !appliedClassIds.has(id));
  const builtinClassRules = id => appliedClassIds.has(id) ? null : globalScope.getClassRules?.(id);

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
    if (session.workspaceOptions) {
      return { status: session.libraryStatus, library: workspaceLibrary ? copyState(workspaceLibrary) : null };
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
    const changed = status !== session.libraryStatus;
    session.libraryStatus = status;
    if (status === "ok") statusNotified = false;
    else if (!statusNotified && globalScope.SHARE_MODE !== true) {
      statusNotified = true;
      if (!session.activeOverview && !session.activeEditor) {
        dismissStatusToast();
        globalScope.AppDialog?.notify(statusMessage(status), { tone: "warning", variant: STATUS_TOAST_VARIANT });
      }
    }
    if (changed) {
      session.activeOverview?.refresh();
      session.activeEditor?.onStatus();
    }
  }

  /**
   * 依內容庫掛上自訂內容（頁面啟動時、還原角色之前；其他分頁改了內容庫時）。讀不懂就不重掛，照舊用記憶體裡的內容。
   * 回傳狀態：ok、newer、invalid。
   */
  function load() {
    if (session.workspaceOptions) return session.libraryStatus;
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
    if (session.writesLocked) return { ok: false, reason: "locked" };
    if (session.workspaceOptions) return writeWorkspaceLibrary(mutate, options);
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
        if (removed.length && session.workspaceOptions.onRemoval) return { ok: true, review: { removed, library, current: current.library, revision: snapshot.revision } };
        return { ok: true, next: library };
      });
      result = changed;
      if (changed.review) {
        const review = changed.review;
        if (!await session.workspaceOptions.onRemoval(review)) return { ok: false, reason: "cancel" };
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

  function mergeLegacyState(value) {
    if (value === undefined || value === null) return { ok: false, reason: "none" };
    const current = readStoredLibrary();
    if (current.status !== "ok" || hasContent(current.library)) return { ok: false, reason: "skipped" };
    return mergeLibrary(value, { limits: "keep" });
  }

  /** 清除紀錄勾了「同時刪除自訂內容」：拿掉內容庫那一格（讀不懂時也可以，這是唯一的救法）。 */
  function clearLibrary() {
    if (session.writesLocked) return false;
    if (session.workspaceOptions) return afterLibraryWrite(writeLibrary(() => ({ next: emptyLibrary() })), result => result.ok);
    const storage = globalScope.dndStorage;
    try {
      if (storage?.removeItem(LIBRARY_KEY) !== true) return false;
    } catch (_error) { return false; }
    session.installGuideShownInPage = false;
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
    const pending = session.transientBackgrounds.filter(item => !library.backgrounds.some(other => other.id === item.id));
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
    return { readable: session.libraryStatus === "ok", reason: session.libraryStatus === "ok" ? null : session.libraryStatus,
      message: session.libraryStatus === "ok" ? "" : statusMessage(session.libraryStatus) };
  }

  /** 一般模式監聽其他分頁改內容庫（分享模式不掛）：一律經 dndStorage 重讀、驗證，不直接用 event.newValue。 */
  function watchStorage() {
    if (watchingStorage || session.workspaceOptions || globalScope.SHARE_MODE === true) return;
    watchingStorage = true;
    globalScope.addEventListener("storage", event => {
      if (session.workspaceOptions || globalScope.SHARE_MODE === true || (event.key !== null && event.key !== LIBRARY_KEY)) return;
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
    session.activeOverview?.refresh();
    session.activeEditor?.onExternalChange();
  }

  function applyWorkspaceSnapshot(snapshot, externally) {
    if (snapshot.revision === workspaceRevision && session.libraryStatus === "ok") return session.libraryStatus;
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
    if (!session.workspaceOptions || globalScope.SHARE_MODE === true) return session.libraryStatus;
    const request = ++workspaceReadRequest;
    let snapshot;
    try { snapshot = await globalScope.Twd20Data.readLibrary(); } catch (_error) {
      if (request === workspaceReadRequest) {
        workspaceLibrary = null;
        setStatus("invalid");
      }
      return session.libraryStatus;
    }
    return request === workspaceReadRequest ? applyWorkspaceSnapshot(snapshot, externally) : session.libraryStatus;
  }

  async function useWorkspace(options = {}) {
    if (globalScope.SHARE_MODE === true) return session.libraryStatus;
    if (!session.workspaceOptions) {
      globalScope.Twd20Data.subscribe?.(topic => {
        if (topic === "library") void refreshWorkspace();
      });
    }
    session.workspaceOptions = options;
    return refreshWorkspace({ externally: false });
  }

  async function getFreshEditorLibrary() {
    if (session.workspaceOptions) {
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
    session.writesLocked = true;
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

  const element = (tag, className = "", text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function appendEnglishName(container, nameEn) {
    if (!nameEn) return;
    const english = element("small", "user-work-name-en", nameEn);
    english.lang = "en";
    english.dataset.creatureLinks = "off";
    container.append(" ", english);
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
    const picks = session.subclassPicks[featureId] || {};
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
    const picks = { ...(session.subclassPicks[featureId] || {}) };
    if (ids.length) picks.options = [...ids];
    else delete picks.options;
    if (Object.keys(picks).length) session.subclassPicks[featureId] = picks;
    else delete session.subclassPicks[featureId];
    afterSubclassChoiceChange(null, found.feature);
    return true;
  }

  // ── 子職能力的玩家選（角色資料 __userContentPicks：{ 能力 ID: { saves|languages|resistances|advantage|mastery: [值…], options: [選項 ID…] } }） ──
  // 存的是每一格選的值（空字串是那一格還沒選），作品改了或刪了照樣保留（作品回來就恢復；14.7 多出來的值保留並標示）。
  // options（4c）是選項清單勾的選項 ID（<能力 ID>-o<n>，照勾選先後，沒有空字串）。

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
    Object.entries(session.subclassPicks).forEach(([id, picks]) => {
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
    session.subclassPicks = isPlainObject(value) ? copyState(value) : {};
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
  function classOptionChoiceSource({ record, feature, id, level }, picks = session.subclassPicks) {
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

  function classChoiceSources(entries, picks = session.subclassPicks) {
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
    return isClassPickSource(featureId) ? session.subclassPicks[featureId]?.feat?.[0] || "" : "";
  }

  function setClassFeatSelection(featureId, featId) {
    if (globalScope.SHARE_MODE === true || typeof featId !== "string") return false;
    const entry = classChoiceSources(activeUserClassFeatures()).find(item => item.id === featureId && item.feature.feat);
    if (!entry || (featId && globalScope.getFeatRules?.(featId)?.type !== entry.feature.feat)) return false;
    const picks = { ...session.subclassPicks[featureId] };
    if (featId) picks.feat = [featId];
    else delete picks.feat;
    if (Object.keys(picks).length) session.subclassPicks[featureId] = picks;
    else delete session.subclassPicks[featureId];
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
      const text = fillGrantNames(feature.summary || feature.text, feature.grants, [session.subclassPicks[id] || {}]);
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
      const text = substituteUserText(fillGrantNames(trait.summary || trait.text, trait.grants, [session.subclassPicks[id] || {}]), values);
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
  function subclassOptionState(owner, feature, featureId, level, stored = session.subclassPicks[featureId]?.options || []) {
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
    const pick = session.subclassPicks[featureId]?.armorMode;
    return isArmorModePick(featureId, pick) ? { ...pick } : null;
  }

  function isArmorModeBoundUid(uid) {
    return typeof uid === "string" && Object.keys(session.subclassPicks).some(id => getArmorModeChoice(id)?.uid === uid);
  }

  const eligibleArmorModeArmor = ({ classId, feature }) => feature.armorMode
    ? globalScope.Inventory?.getArmorModeTarget?.(feature.armorMode.target, classId) || null : null;
  const armorModeOption = ({ id, feature }, optionId) => feature.armorMode
    ? feature.optionSet.items.find(item => subclassOptionId(id, item) === optionId) : undefined;
  const armorModeWearing = (wildShape = globalScope.TabletopMode?.getWildShapeEquipmentWear?.()) => !wildShape || wildShape.armor === true;

  function setArmorModeChoice(featureId, uid, optionId, { restKind = "" } = {}) {
    if (session.writesLocked || globalScope.SHARE_MODE === true || !isArmorModePick(featureId, { uid, optionId })
      || !["", "shortRest", "longRest"].includes(restKind) || !armorModeWearing()) return false;
    const entry = activeUserClassFeatures().find(item => item.id === featureId);
    if (!entry || !armorModeOption(entry, optionId) || eligibleArmorModeArmor(entry)?.uid !== uid) return false;
    const current = getArmorModeChoice(featureId);
    if (current?.uid === uid && current.optionId === optionId) return true;
    const when = entry.feature.optionSet.changeOn;
    if (current && (when === "never" || !restKind || (when === "longRest" && restKind !== "longRest"))) return false;
    session.subclassPicks[featureId] = { ...session.subclassPicks[featureId], armorMode: { uid, optionId } };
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
    const stored = session.subclassPicks[source.id] || {};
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
    const picks = session.subclassPicks[featureId] = { ...(session.subclassPicks[featureId] || {}) };
    const list = Array.isArray(picks[key]) ? [...picks[key]] : [];
    while (list.length <= index) list.push("");
    list[index] = value;
    while (list.length && !list[list.length - 1]) list.pop();
    if (list.length) picks[key] = list;
    else delete picks[key];
    if (!Object.keys(picks).length) delete session.subclassPicks[featureId];
    afterSubclassChoiceChange(section);
  }

  // 勾了或取消一個選項（4c）：單選組只留這一個；從清單選 N 項照勾選先後加在後面（勾滿時其他沒勾的已停用）。
  function onSubclassOptionChange(section, featureId, optionId, checked, single) {
    const found = findClassFeature(featureId) || findSubclassFeature(featureId);
    if (found?.feature.armorMode) return;
    const picks = { ...(session.subclassPicks[featureId] || {}) };
    let list = Array.isArray(picks.options) ? picks.options.filter(id => id !== optionId) : [];
    if (checked) list = single ? [optionId] : [...list, optionId];
    // 找不到的選項太多時（作品刪了很多項），先拿掉最早的那些，存檔照樣在上限內。
    const known = new Set((found?.feature.optionSet?.items || []).map(item => subclassOptionId(featureId, item)));
    while (list.length > SUBCLASS_LIMITS.learnOptions[1] && list.some(id => !known.has(id))) list.splice(list.findIndex(id => !known.has(id)), 1);
    if (list.length) picks.options = list;
    else delete picks.options;
    if (Object.keys(picks).length) session.subclassPicks[featureId] = picks;
    else delete session.subclassPicks[featureId];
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
    const picks = session.subclassPicks[featureId] || {};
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
      const selected = session.subclassPicks[option.id] || {};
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
    const picks = session.subclassPicks[id] || {};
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
    return fillGrantNames(String(text ?? ""), found?.feature.grants, [session.subclassPicks[traitId] || {}]);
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
        const stored = session.subclassPicks[id] || {};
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
    const picks = session.subclassPicks[id] || {};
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
        collect(feature, id, session.subclassPicks[id], level, "", { kind: "subclass", name: feature.name, owner: subclass.name, classId });
      });
      classChoiceSources(activeUserClassFeatures()).filter(({ feature }) => feature.spells?.length).forEach(({ record, feature, id, level, classId }) => {
        collect(feature, id, session.subclassPicks[id], level, "", { kind: "class", name: feature.name, owner: record.name, classId });
      });
      const raceLevel = typeof document === "undefined" ? 0 : characterLevelForRace();
      activeRaceTraits().filter(({ trait }) => trait.spells?.length).forEach(({ race, trait, id }) => {
        collect(trait, id, session.subclassPicks[id], raceLevel, "", { kind: "race", name: trait.name, owner: race.name });
      });
      // 選項庫（21.37）：生效的每一次；玩家選的法術每一次各自給，指定的法術只在第一次給（重複選不重複給）。
      effectiveLibraryOptions().filter(({ option }) => option.spells?.length).forEach(({ library, option, entries, level, classId }) => {
        entries.forEach((entry, index) => {
          const holder = index === 0 ? option : { ...option, spells: option.spells.filter(row => row.pick) };
          collect(holder, libraryOptionId(library, option), session.subclassPicks[entry.pickId], level, entry.k > 1 ? `@${entry.k}` : "",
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
    const picks = session.subclassPicks[id] || {};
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

  // ── 自訂背景（backgrounds，第 8 步、21.35）：掛成內建背景的形狀、背景頁、選單、編輯視窗 ──
  // getBackgroundRules／getBackgroundText／getBackgroundSource 不用改：屬性加值、專長列、技能自動勾選、工具列、魔法學徒的預設列表、
  // 購點、背景選擇記憶、技能提醒與 PDF 都照內建背景的路讀。背景頁的內建路是 innerHTML 拼字串，自創背景改走這裡的 DOM（renderBackgroundFeature）。
  let appliedBackgroundIds = [];

  const backgroundById = id => (session.state.backgrounds || []).find(background => background.id === id)
    || session.transientBackgrounds.find(background => background.id === id) || null;
  const shownBackgrounds = () => [...(session.state.backgrounds || []), ...session.transientBackgrounds.filter(item => !(session.state.backgrounds || []).some(other => other.id === item.id))];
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
    session.transientBackgrounds = (Array.isArray(list) ? list : []).map(item => normalizeBackground(item)).filter(Boolean);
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
    const result = copyState(Object.fromEntries(Object.keys(CLASS_OPTION_LISTS).filter(key => session.classOptionPicks[key]?.length).map(key => [key, session.classOptionPicks[key]])));
    // 選項庫的勾選（21.37）：{ 庫 ID: [選取 ID…] }，沒有時不寫。
    const libraries = getLibraryPicksState();
    if (Object.keys(libraries).length) result.libraries = libraries;
    return result;
  }

  /** 套用角色資料（applyStateObject）：沒有這個欄位時清空。格式已由 isValidPickState 檢查過。 */
  function setClassOptionPicksState(value) {
    session.classOptionPicks = { invocations: [], metamagic: [] };
    if (isPlainObject(value)) Object.keys(CLASS_OPTION_LISTS).forEach(key => {
      if (Array.isArray(value[key])) session.classOptionPicks[key] = value[key].filter(isUserClassOptionId);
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
  function classOptionListState(listKey, picks = session.classOptionPicks[listKey] || []) {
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
    const list = session.classOptionPicks[listKey] || [];
    if (!checked) {
      session.classOptionPicks[listKey] = list.filter(item => item !== id);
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
    session.classOptionPicks[listKey] = next;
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
    return listKey ? [...(session.classOptionPicks[listKey] || [])] : [];
  }
  function setClassOptionPicksFor(classId, ids) {
    const listKey = Object.keys(CLASS_OPTION_LISTS).find(key => CLASS_OPTION_KINDS[CLASS_OPTION_LISTS[key]].classId === classId);
    if (!listKey) return;
    session.classOptionPicks[listKey] = [...new Set((Array.isArray(ids) ? ids : []).filter(isUserClassOptionId))];
    classOptionCache = null;
    invalidateGrants();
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
    const picks = session.libraryPicks[library.id] || [];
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
  const getLibraryPicksState = () => copyState(Object.fromEntries(Object.entries(session.libraryPicks).filter(([, list]) => list.length)));
  function setLibraryPicksState(value) {
    session.libraryPicks = {};
    if (isPlainObject(value)) Object.entries(value).forEach(([libraryId, list]) => {
      if (isOptionLibraryId(libraryId) && Array.isArray(list)) session.libraryPicks[libraryId] = list.filter(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId);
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
    const used = new Set((session.libraryPicks[library.id] || []).map(parseLibraryPickId).filter(parsed => parsed?.n === option.n).map(parsed => parsed.k));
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
    const list = session.libraryPicks[library.id] || [];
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
    session.libraryPicks[library.id] = [...list, pickId];
    afterLibraryChange();
    return true;
  }
  /** 取消一次（連同那一次的玩家選）。 */
  function removeLibraryPick(libraryId, pickId) {
    const list = session.libraryPicks[libraryId] || [];
    if (!list.includes(pickId) || globalScope.SHARE_MODE === true) return false;
    session.libraryPicks[libraryId] = list.filter(item => item !== pickId);
    if (!session.libraryPicks[libraryId].length) delete session.libraryPicks[libraryId];
    delete session.subclassPicks[pickId];
    afterLibraryChange();
    return true;
  }
  /** 取消這個選項的每一次。 */
  function removeLibraryOption(libraryId, n) {
    const list = session.libraryPicks[libraryId] || [];
    const removed = list.filter(pickId => parseLibraryPickId(pickId)?.n === n);
    if (!removed.length || globalScope.SHARE_MODE === true) return false;
    session.libraryPicks[libraryId] = list.filter(pickId => !removed.includes(pickId));
    if (!session.libraryPicks[libraryId].length) delete session.libraryPicks[libraryId];
    removed.forEach(pickId => { delete session.subclassPicks[pickId]; });
    afterLibraryChange();
    return true;
  }
  // 每一次的玩家選（備註、給予法術）：存進 subclassPicks[選取 ID]。
  function setLibraryPickValue(pickId, key, value) {
    if (globalScope.SHARE_MODE === true) return;
    const picks = { ...(session.subclassPicks[pickId] || {}) };
    if (value) picks[key] = [value];
    else delete picks[key];
    if (Object.keys(picks).length) session.subclassPicks[pickId] = picks;
    else delete session.subclassPicks[pickId];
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
  const libraryNoteOf = pickId => Array.isArray(session.subclassPicks[pickId]?.note) ? session.subclassPicks[pickId].note[0] || "" : "";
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
    const picks = session.subclassPicks[entry.pickId] || {};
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
        const picks = { ...(session.subclassPicks[entry.pickId] || {}) };
        if (noteValue()) picks.note = [noteValue()];
        else delete picks.note;
        if (Object.keys(picks).length) session.subclassPicks[entry.pickId] = picks;
        else delete session.subclassPicks[entry.pickId];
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
    const unknown = Object.keys(session.libraryPicks).filter(libraryId => session.libraryPicks[libraryId].length && !optionLibraryById(libraryId)).length;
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
      .forEach(library => { if (session.libraryPicks[library.id]?.length) libraries[library.id] = [...session.libraryPicks[library.id]]; });
    return libraries;
  }
  function setClassLibraryPicksFor(classId, value) {
    (session.state.optionLibraries || []).filter(library => ["class", "subclass"].includes(library.attach.kind) && libraryAttachInfo(library).classId === classId)
      .forEach(library => { delete session.libraryPicks[library.id]; });
    if (isPlainObject(value)) Object.entries(value).forEach(([libraryId, list]) => {
      const library = optionLibraryById(libraryId);
      if (!library || libraryAttachInfo(library).classId !== classId || !Array.isArray(list)) return;
      session.libraryPicks[libraryId] = [...new Set(list.filter(pickId => parseLibraryPickId(pickId)?.libraryId === libraryId))].slice(0, OPTION_LIBRARY_LIMITS.picksMax);
    });
    libraryStateCache = null;
    invalidateGrants();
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
    if (!readOnly && globalScope.SHARE_MODE !== true && session.libraryStatus === "ok" && !session.writesLocked) {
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
