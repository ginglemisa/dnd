/**
 * 自創作品的組裝與共用交易。網站各處只透過 window.UserContent 存取這份內容庫。
 *
 * - 角色用作品 ID 引用裝置共用的 IndexedDB 房規庫。單張角色備份帶完整相依作品（getBackupDependencies），
 *   分享快照只帶角色當下用到的資料（getShareState）。舊版搬遷及分享初始化仍經 dndStorage。
 * - 內容庫包含專長、職業、子職、種族、法術、物品、背景、職業選項、生物與選項庫。頂層不認得的種類原樣保存。
 *   舊版本先經 LIBRARY_MIGRATIONS 轉換再驗證。
 *   version 比程式認得的新、或驗證不過時「讀不懂就不寫」：不寫入、不重掛，各編輯視窗停用，提示重新整理頁面。
 * - 選單「房規」開啟的「自創房規資料庫」總覽（openLibraryOverview）是所有自訂內容的唯一入口：各類的新增、編輯，以及「從 JSON 檔加入」。
 * - 編輯從交易重讀作品並等待提交，再更新目前分頁。其他分頁收到通知後重讀、驗證並重掛。
 *   分享頁的內容庫只留在頁面記憶體，分享模式鎖定後不能寫。
 * - 自創法術（spells，沿用已上線的 ID 前綴 custom-spell-）經 SpellCatalog.setUserSpells() 掛進法術目錄，和內建法術走同一條選擇路；
 *   編輯視窗與刪除確認在 tabletop-custom-spells.js（TabletopCustomSpells），寫入經這裡的 saveSpell()／removeSpell()。
 * - adopt() 先卸下舊作品，再由 attach() 將新作品掛入既有規則和目錄，
 *   選單、資格、跑團按鈕、PDF 等既有讀取路徑都不用另寫一套。自訂專長的 ID 是 user-feat- 加 8 碼，
 *   內建內容不得使用 user- 開頭的 ID（建置檢查，見 tools/build.js）。
 * - 使用者的文字只用 DOM API 組成 HTML（textContent、createElement），不放進 innerHTML。
 * - sheet-init.js 在還原角色前呼叫 load()。目錄模組會監聽物品欄變動，編輯視窗在玩家操作時才建立。
 */
// 只處理版本與逐版轉換。所有步驟成功後，才交由內容庫驗證各類作品。
const UserLibraryFormat = (() => {
  "use strict";

  const VERSION = 12;
  // 內容庫的版本轉換（比照 index.html 的 CHARACTER_STATE_MIGRATIONS）：LIBRARY_MIGRATIONS[n] 把第 n 版轉成第 n+1 版，
  // 回傳新物件、不改傳入的資料；轉完才驗證。VERSION 加 1 時一定要補上一版到這一版的轉換：JSON 備份與分享連結會一直帶著舊版本。
  const LIBRARY_MIGRATIONS = Object.freeze({
    1: library => ({ classes: [], ...library }),
    2: library => ({ ...library }),
    3: library => ({ ...library }),
    4: library => ({ ...library }),
    // 多個固定職業工具與多骰攻擊加值需要新版讀取端，舊作品可原樣沿用。
    5: library => ({ ...library }),
    6: library => ({ ...library }),
    // 舊版會把有選項條件的能力全部套用。舊作品不需要補欄位。
    7: library => ({ ...library }),
    // 舊版會忽略按鈕強化，依初始值扣點和擲骰。舊作品保留原按鈕。
    8: library => ({ ...library }),
    // 舊版會漏掉多筆提示，或忽略單筆提示的選項與反向狀態限制。
    9: library => ({ ...library }),
    10: library => UserFormulaLinks.migrate(library),
    // 背景可省略加值、專長與工具並給予語言，職業可用公式準備數、晚開始施法與指名武器。舊頁面會拒讀整庫，須先看出版本較新。
    11: library => UserFormulaLinks.reserveBackgroundGrants(library)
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
    newer: Object.freeze({ title: "自創房規資料庫是較新版本的網站存的", message: "自創房規資料庫是較新版本的網站存的，請重新整理頁面。" }),
    invalid: Object.freeze({ title: "自創房規資料庫的資料無法讀取",
      message: "自創房規資料庫的資料無法讀取，請重新整理頁面。若重新整理後仍出現這則訊息，可以在「清除紀錄」時勾選「同時刪除自創房規資料庫」。" })
  });
  // 編輯視窗頂端黃框的內文（標題是 STATUS_TEXT 的 title）。
  const EDITOR_UNREADABLE_TEXT = Object.freeze({
    newer: "這個頁面無法讀取較新版本網站存的資料，因此目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。",
    invalid: "因此目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。若重新整理後仍出現這則訊息，可以在「清除紀錄」時勾選「同時刪除自創房規資料庫」。"
  });
  const statusMessage = status => session.workspaceOptions && status === "invalid"
    ? "自創房規資料庫的資料無法讀取，請重新整理頁面後再試。" : STATUS_TEXT[status].message;
  const unreadableEditorMessage = status => session.workspaceOptions && status === "invalid"
    ? "目前無法儲存。已輸入的文字仍保留在視窗中，如有需要請先複製，再重新整理頁面。" : EDITOR_UNREADABLE_TEXT[status];

  const kinds = createUserContentKinds({ format: UserLibraryFormat });
  const {
    KINDS, KIND_LABELS, LIMITS, ADD_LIMITS, EXTRA_LIMIT, ABILITY_LABELS, SPELL_LIMITS, SPELL_EDIT_DESCRIPTION,
    SPELL_CLASS_LABELS, SPELL_LEVEL_LABELS, SPELL_OPTIONS, emptyLibrary, EMPTY_LIBRARY, SUBCLASS_LIMITS,
    CLASS_LIMITS, isUserClassId, isUserRaceId, BACKGROUND_LIMITS, isUserBackgroundId, CLASS_OPTION_LIMITS,
    CLASS_OPTION_ADD_LIMITS, GRANTED_SPELL_USES, GRANTED_SPELL_MAX, OPTION_LIBRARY_LIMITS, libraryKinds, kindLabel,
    hasContent, READ_COUNT_LIMITS, isUserSubclassId, CREATURE_LIMITS, isUserCreatureId, ITEM_LIMITS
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
    classOptionCache: null,
    // 選項庫（21.37）：角色勾的（__userClassOptions.libraries）與每個庫在角色身上的狀態快取（見 libraryState）。
    libraryPicks: {},
    libraryStateCache: null,
    // 原本的值存在 appliedSubclassClasses，拿下時還原（私人內容包也改同一批物件：掛上時才保存，所以排在私人產物之後）。
    appliedSubclassClasses: new Map(),
    subclassPicks: {},
    subclassGrantCache: null,
    subclassStateGrantCache: null,
    raceGrantCache: null,
    raceStateGrantCache: null,
    // 本機搬家寫不進內容庫時（21.35 #25），這次開頁只掛在記憶體的舊自訂背景：不寫內容庫、不在總覽、不分享；index.html 同時暫停自動存檔。
    transientBackgrounds: [],
    itemGrantCache: null
  };
  const store = {
    INSTALL_GUIDE_SEEN_KEY, stableJson, STATUS_TEXT, statusMessage, unreadableEditorMessage,
    inspectLibrarySnapshot, readStoredLibrary, setStatus, load, writeLibrary, checkLibrarySize,
    afterLibraryWrite, getExportState, getFreshEditorLibrary, removeSelectedWorks
  };

  // 驗證、掛載與效果會互相查詢。getCharacterClasses、getCatalogs 等延遲取用的入口
  // 只能在組裝完成後呼叫，建立模組時不要讀取角色或啟動編輯器。
  const common = createUserValidateCommon({ globalScope, format: UserLibraryFormat, kinds });
  const { WEAPON_CATEGORIES, ARMOR_TRAINING, SPELL_LEVEL_MAX, skillNames, copyState } = common;
  const grants = createUserValidateGrants({ globalScope, format: UserLibraryFormat, kinds, common });
  const {
    GRANT_ITEMS, normalizeGrants, cleanPicks, resolveGrants, fillGrantNames, normalizeGrantedSpells
  } = grants;
  const templates = createUserContentTemplates({ globalScope, format: UserLibraryFormat, kinds, common, grants });
  const { parseDiceTemplate, resolveDiceTemplate, describeUserText, substituteUserText } = templates;
  const classValidation = createUserValidateClasses({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates,
    getCharacterClasses: () => characterClasses
  });
  const {
    SUBCLASS_CASTING_LIMITS, SUBCLASS_CASTING_ABILITIES, CLASS_FEAT_TYPES, CLASS_ATTUNEMENT_LIMITS,
    CLASS_DYING_RESCUE_MAX_ITEMS, CLASS_DYING_RESCUE_MAX_HP, CLASS_CHARGE_CONVERSION_BANKS,
    CLASS_CHARGE_CONVERSION_MAX_LEVEL, CLASS_CHARGE_CONVERSION_MAX_AMOUNT, CLASS_SPELL_STORAGE_TARGETS,
    CLASS_SPELL_STORAGE_CASTING_TIMES, CLASS_SPELL_STORAGE_MAX_USES, CLASS_ENTITY_EXPIRY,
    CLASS_ENTITY_COMMAND_MODES, CLASS_ENTITY_KINDS, CLASS_COMPANION_GROWTH, CLASS_COMPANION_MAX_HP_PER_LEVEL,
    CLASS_COMPANION_MAX_COMMAND_USES, CLASS_ENTITY_MAX, CLASS_ENTITY_MAX_COST, CLASS_ABILITIES,
    CLASS_CASTING_PROGRESSIONS, getClassEquipmentChoices, getClassEquipmentItemLabel, getClassCraftingChoices,
    normalizeClass, subclassFeatureLevels
  } = classValidation;
  const creatureValidation = createUserValidateCreatures({ globalScope, session, format: UserLibraryFormat, kinds, common, grants, templates });
  const { MISSING_CREATURE_TEXT, normalizeCreature } = creatureValidation;
  const itemValidation = createUserValidateItems({ globalScope, format: UserLibraryFormat, kinds, common, grants });
  const { normalizeItem } = itemValidation;
  const validation = createUserValidateLibrary({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates, classValidation, creatureValidation,
    itemValidation, getCharacterClasses: () => characterClasses, getCatalogs: () => catalogs
  });
  const {
    CHOICE_KINDS, normalizeChoices, choiceOptions, normalizeBackground, normalizeClassOption,
    normalizeOptionLibrary, isBuiltInSpellName, normalizeSpell, inspectLibrary, normalizeLibrary
  } = validation;
  const ids = createUserContentIds({ globalScope, session, kinds, getCharacterClasses: () => characterClasses });
  const { createClassId } = ids;
  const effects = createUserCharacterEffects({
    globalScope, session, format: UserLibraryFormat, kinds, common, grants, templates, classValidation,
    getCharacterClasses: () => characterClasses, getOptions: () => options, getCatalogs: () => catalogs
  });
  const {
    grantItemText, formatStateGrantSummary, invalidateGrants, getActiveFeatEffectSources, summarizeGrants,
    renderFeatDescription, fillFeatGrantText, isValidPickState, normalizeTickedSaves, getUserTextValues,
    rollUserDice, describeActionDice, renderUserActionDescription, getWorkStateEffectSources, getToggleStateLabel,
    getStateDefinitions, getUserFeatHintEntries, spellResourceUnavailableMessage, spellPickCandidates,
    grantedSpellsText, getFeatSpellPickGroups, getActiveGrantedSpells, spellUsesCastingNumbers, hasActiveGrantedSpellSource
  } = effects;
  const characterClasses = createUserCharacterClasses({
    globalScope, session, format: UserLibraryFormat, kinds, common, grants, templates, classValidation, effects,
    getCatalogs: () => catalogs
  });
  const {
    classById, subclassById, appliedClassIds, renderUserFeatureTabletopText, getSubclassFeatureLabel,
    getRestOptionGroups, setRestOptionChoice, getContentPicksState, setContentPicksState, getActiveClassSpellbooks,
    getClassFeatSlots, getClassFeatSelection, setClassFeatSelection, getCraftingFeatures,
    getChargeConversionFeatures, getSpellStorageFeatures, getDyingRescueFeatures, getClassEntityFeatures,
    getTransformationFeatures, getTransformationTargets, getArmorModeFeatures, getArmorModeChoice,
    isArmorModeBoundUid, setArmorModeChoice, getActiveArmorModeEffectSources, getActiveSubclassEffectSources,
    MISSING_SUBCLASS_TEXT, decorateSubclassFeatures, getSubclassPickIssues
  } = characterClasses;
  const catalogs = createUserCharacterCatalogs({
    globalScope, session, kinds, common, grants, templates, classValidation, creatureValidation, itemValidation,
    validation, effects, characterClasses, getItemEditor: () => itemEditor
  });
  const {
    spellClassText, getSpellClassOptions, detach, attach, getActiveRaceEffectSources, getRacePickIssues,
    MISSING_RACE_TEXT, decorateRaceFeatures, getRaceSelectOptions, setTransientBackgrounds,
    getBackgroundSelectOptions, MISSING_BACKGROUND_TEXT, renderBackgroundFeature, getBackgroundIssues, getActiveBackgroundEffectSources,
    toCreatureCard, creatureNameReferences, itemById, getActiveItemEffectSources, renderUserItemDetail,
    getItemPickerEntries
  } = catalogs;
  const options = createUserCharacterOptions({
    globalScope, session, format: UserLibraryFormat, kinds, common, grants, templates, classValidation, effects,
    characterClasses, catalogs
  });
  const {
    getClassOptionPicksState, setClassOptionPicksState, isValidClassOptionPicks, getClassOptionCount,
    setClassOptionChecked, renderClassOptionCards, appendClassOptionSummary, getClassOptionIssues,
    getActiveClassOptionEffectSources, getActiveClassOptionSpells, getActiveClassOptionNames, getActiveClassOptionDetails,
    getActiveMetamagicOptions, getClassOptionTabletopText, renderClassOptionTabletopText, getClassOptionActionEntries, getClassOptionPicksFor,
    setClassOptionPicksFor, addLibraryPick, removeLibraryPick, removeLibraryOption, setLibraryPickValue,
    getOptionLibraryResourceSpecs, renderOptionLibraryBlock, getCharacterOptionLibraryTabs,
    appendAttachedLibraries, getOptionLibraryIssues, getActiveOptionLibraryEffectSources,
    getActiveOptionLibraryLines, getOptionLibraryHintEntries, getOptionLibraryActionEntries, isRaceLibrarySource,
    getLibraryOptionTabletopText, getOptionLibraryTabletopBlocks, getClassLibraryPicksFor, setClassLibraryPicksFor
  } = options;
  const merge = createUserContentMerge({
    globalScope, store, kinds, common, classValidation, creatureValidation, itemValidation, validation, ids,
    characterClasses, catalogs, options
  });
  const { planMerge, checkMerge, compareLibrary, compareLibraries, compareNormalizedLibraries } = merge;
  const backup = createUserContentBackup({
    globalScope, session, format: UserLibraryFormat, store, kinds, common, effects, characterClasses, catalogs,
    options
  });
  const { planBackupEquipmentRemaps, getBackupDependencies, getShareContentPicks, getShareState } = backup;
  const writes = createUserContentWrites({
    globalScope, session, store, kinds, common, classValidation, validation, ids, characterClasses, catalogs,
    options
  });
  const {
    saveClass, removeClass, refreshSheet, saveSpell, removeSpell, refreshSubclassSheet, refreshRaceSheet,
    refreshBackgroundSheet, notifyItemsChange
  } = writes;
  const fields = createUserEditorFields({ globalScope, session, store, kinds, common, templates, effects });
  const { writeFailureMessage, closeNameTips, attachNameTips } = fields;
  const grantEditor = createUserEditorGrants({
    globalScope, session, format: UserLibraryFormat, kinds, common, grants, itemValidation, effects, fields
  });
  const spellEditor = createUserEditorSpells({ globalScope, kinds, common, effects, fields });
  const actionEditor = createUserEditorActions({ globalScope, kinds, common, grants, templates, effects, fields, grantEditor });
  const featureEditor = createUserEditorFeatures({
    globalScope, format: UserLibraryFormat, kinds, common, grants, templates, classValidation, effects, fields, grantEditor,
    spellEditor, actionEditor
  });
  const {
    createClassFeatureGrantEditor, createClassFeatureStateEditors, createClassFeatureAuthorEditors,
    createClassSpellGrantEditor, createClassFeatureTableEditor, createClassFeatureOptionEditor, createModeConditionEditor
  } = featureEditor;
  const featEditor = createUserEditorFeat({
    globalScope, session, store, kinds, common, templates, validation, ids, effects, catalogs, writes, fields,
    grantEditor, spellEditor, actionEditor, featureEditor
  });
  const { openFeatEditor } = featEditor;
  const subclassEditor = createUserEditorSubclass({
    globalScope, session, store, kinds, common, grants, templates, classValidation, ids, effects, characterClasses,
    writes, fields, grantEditor, spellEditor, actionEditor, featureEditor
  });
  const { openSubclassEditor } = subclassEditor;
  const originsEditor = createUserEditorOrigins({
    globalScope, session, store, kinds, common, templates, validation, ids, effects, catalogs, writes, fields,
    grantEditor, spellEditor, actionEditor, featureEditor
  });
  const { openRaceEditor, openBackgroundEditor } = originsEditor;
  const classOptionEditor = createUserEditorClassOptions({
    globalScope, session, store, kinds, common, templates, validation, ids, effects, options, writes, fields,
    grantEditor, spellEditor, actionEditor
  });
  const { openClassOptionEditor } = classOptionEditor;
  const optionEditor = createUserEditorOptionLibrary({
    globalScope, session, store, kinds, common, templates, classValidation, validation, ids, effects,
    characterClasses, options, writes, fields, grantEditor, spellEditor, actionEditor
  });
  const { openOptionLibraryEditor } = optionEditor;
  const creatureEditor = createUserEditorCreature({
    globalScope, session, store, kinds, common, templates, creatureValidation, ids, effects, catalogs, writes, fields, grantEditor
  });
  const { creatureDraftFromSrd, openCreatureEditor } = creatureEditor;
  const itemEditor = createUserEditorItem({
    globalScope, session, store, kinds, common, classValidation, itemValidation, ids, effects, characterClasses,
    catalogs, writes, fields, grantEditor, spellEditor, actionEditor
  });
  const { openItemEditor } = itemEditor;
  const overview = createUserContentOverview({
    globalScope, session, store, kinds, common, grants, templates, itemValidation, effects, characterClasses,
    catalogs, options, writes, fields, featEditor, subclassEditor, originsEditor, classOptionEditor,
    optionEditor, creatureEditor, itemEditor
  });
  const { openOfficialOptionsViewer, openLibraryOverview, showMergeOutcome } = overview;

  let workspaceLibrary = null;
  let workspaceRevision;
  let workspaceReadRequest = 0;
  let watchingStorage = false;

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
    let raw;
    try { raw = globalScope.dndStorage.getItem(LIBRARY_KEY, { strict: true }); }
    catch (_error) { return { status: "invalid", library: null }; }
    // LocalStorage 只有 null 代表不存在。不能讓缺少回傳值也通過快照的空庫判斷。
    return raw === null || typeof raw === "string" ? inspectLibrarySnapshot(raw) : { status: "invalid", library: null };
  }

  // 換上一份已驗證的內容庫：先拿下上一次掛的，再掛新的。
  function adopt(library) {
    const mountedClasses = appliedClassIds.size || session.appliedSubclassClasses.size;
    detach();
    session.state = library;
    attach();
    invalidateGrants();
    if (mountedClasses || appliedClassIds.size || session.appliedSubclassClasses.size) globalScope.markClassContentChanged?.();
    notifyItemsChange();
    globalScope.syncStartingClassOptions?.();
    globalScope.MulticlassUI?.renderSheetModes?.();
  }

  const getLibraryAlert = () => globalScope.document?.getElementById?.("library-alert");

  // 提示留到讀得懂為止。原因與暫時不能做的事，由總覽和編輯視窗的黃框說明。
  function showLibraryAlert(shown) {
    const alert = getLibraryAlert();
    if (!alert) return;
    alert.hidden = !shown;
    globalScope.document.documentElement.classList.toggle("has-library-alert", shown);
  }

  // 重新整理前先存檔，沒存到就不直接離開。
  async function reloadForLibrary({ currentTarget: trigger }) {
    if (await globalScope.flushPendingAutosave() === false) {
      if (await globalScope.showAutosaveFailure(trigger)) return;
      if (!await globalScope.AppDialog.requestDecision({
        title: "還有修改沒存到", message: "現在重新整理，剛才的修改會不見。", trigger, cancelLabel: "先不要", confirmLabel: "重新整理", intent: "danger"
      })) return;
    }
    globalScope.location.reload();
  }
  getLibraryAlert()?.querySelector("button").addEventListener("click", reloadForLibrary);

  // 讀不懂（newer／invalid）時顯示提示，並通知開著的清單與編輯視窗停用；之後讀得懂了再恢復。
  function setStatus(status) {
    const changed = status !== session.libraryStatus;
    session.libraryStatus = status;
    showLibraryAlert(status !== "ok" && globalScope.SHARE_MODE !== true);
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
    const capacity = checkLibrarySize(library, current.library);
    if (capacity) return { ok: false, ...capacity };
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

  async function writeWorkspaceLibrary(mutate, { expectedRevision, beforeAdopt, selection } = {}) {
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
        if (!await session.workspaceOptions.onRemoval(review, selection)) return { ok: false, reason: "cancel" };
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

  // 總覽只移除共用作品。角色比照其他分頁移除作品時重算，保留原引用供日後補回。
  async function removeSelectedWorks(selected, signal) {
    if (!session.workspaceOptions?.onRemoval || session.libraryStatus !== "ok" || !selected.size
      || globalScope.SHARE_MODE === true) return { ok: false, reason: "locked" };
    const before = session.state;
    const ids = new Map();
    for (const [work, kind] of selected) {
      if (!kinds.EDITABLE_KINDS.includes(kind) || !before[kind].includes(work)) return { ok: false, reason: "stale" };
      if (!ids.has(kind)) ids.set(kind, new Set());
      ids.get(kind).add(kinds.itemId(kind, work));
    }
    const result = await writeLibrary(current => {
      for (const [kind, keys] of ids) {
        const kept = current[kind].filter(work => !keys.has(kinds.itemId(kind, work)));
        if (current[kind].length - kept.length !== keys.size) return { fail: { reason: "stale" } };
        current[kind] = kept;
      }
      return { next: current };
    }, { expectedRevision: workspaceRevision, selection: { signal } });
    if (result.ok) refreshChangedLibrary(before);
    return result;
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

  /** 開發中的本機資料：autosave 裡的舊 __userContent 在內容庫是空的時併入一次。 */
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
    subclassNameContext: templates.subclassNameContext,
    ...UserFormulaLinks.api({ session, templates, globalScope, kinds, libraryNameContext: options.libraryNameContext }),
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
    createWorkStateEditor: grantEditor.createWorkStateEditor,
    foldEditor: fields.foldEditor,
    createClassFeatureGrantEditor,
    createClassFeatureAuthorEditors,
    createClassFeatureStateEditors,
    createClassSpellGrantEditor,
    createClassFeatureOptionEditor, createModeConditionEditor,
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
        creatures: globalScope.BestiaryCatalog?.listForTabletop?.() || [] },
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
    castingContext: templates.castingContext,
    parseCreatureFormula: templates.parseCreatureFormula,
    resolveCreatureNumber: creatureValidation.resolveCreatureNumber,
    resolveCreatureDice: creatureValidation.resolveCreatureDice,
    parseCreatureDice: templates.parseCreatureDice,
    resolveDiceTemplate,
    describeUserText,
    resolveActionUpgrades: templates.resolveActionUpgrades,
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
    getActiveBackgroundEffectSources,
    openBackgroundEditor,
    setTransientBackgrounds,
    MISSING_BACKGROUND_TEXT,
    renderUserFeatureTabletopText,
    getSubclassFeatureLabel,
    getFeatureHintEntries: characterClasses.getFeatureHintEntries,
    getSheetModeChoices: characterClasses.getSheetModeChoices,
    setSheetModeChoice: characterClasses.setSheetModeChoice,
    ruleMatchesMode: characterClasses.ruleMatchesMode,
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
    getActiveClassOptionDetails,
    getActiveMetamagicOptions,
    getClassOptionTabletopText,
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
    isRaceLibrarySource,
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
    spellUsesCastingNumbers,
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
