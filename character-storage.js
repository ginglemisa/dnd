// ====== 通用 localStorage 儲存/還原 ======
const AUTO_SAVE_KEY = "dndchar_autosave_v1";
// 一旦存過自創職業就改由這一格保存角色。已開啟的舊頁只會回寫原本那一格。
const PROTECTED_AUTO_SAVE_KEY = "dndchar_autosave_protected_v1";
function getStoredCharacterAutosave() {
  if (window.WorkspaceCharacters?.ready()) {
    const role = window.WorkspaceCharacters.getActive();
    return role ? JSON.stringify(role.state) : null;
  }
  const storage = window.dndStorage;
  return storage.getItem(PROTECTED_AUTO_SAVE_KEY) ?? storage.getItem(AUTO_SAVE_KEY);
}

const LEGACY_LEGAL_DISMISS_KEYS = Object.freeze([
  "dndchar_legal_dismiss_v1",
  "dndchar_legal_dismiss_v2"
]);
// 舊版「欄位 ⓘ 教學提示」已移除；留著 key 只為了讓清除紀錄順便清掉舊資料。
const LEGACY_FIELD_INFO_HINT_DISMISSED_KEY = "dnd.fieldInfoHintDismissed.v1";
const APP_STORAGE_KEYS = Object.freeze([
  AUTO_SAVE_KEY,
  PROTECTED_AUTO_SAVE_KEY,
  ACTIVE_TAB_KEY,
  CLASS_FEATURE_TABLE_STATE_KEY,
  CLASS_CORE_CREATION_INFO_STATE_KEY,
  FEATURE_CHOICE_DISCLOSURE_STATE_KEY,
  FEAT_DISCLOSURE_STATE_KEY,
  "dnd.basicOverviewCollapsed.v1",
  SPELL_OVERVIEW_DISCLOSURE_STATE_KEY,
  "dnd.tabletopSpellGroupDisclosure.v1",
  "dnd.tabletopHintGroupDisclosure.v1",
  CLASS_FEATURE_PROMPT_DISABLED_KEY,
  "dnd.quickBuildDraft.v1",
  POINT_BUY_LAST_APPLIED_KEY,
  "dnd.abilityRollLast.v1",
  TABLETOP_ACTION_PREFERENCES_STORAGE_KEY,
  "dnd.tabletopBasicExpanded.v1",
  "dnd.tabletopActionMode.v1",
  TABLETOP_AVATAR_STORAGE_KEY,
  "dnd.tabletopIntroSeen.v1",
  LEGACY_FIELD_INFO_HINT_DISMISSED_KEY,
  FIELD_DETAILS_INTRO_SEEN_KEY,
  "dnd.spellManagementBackup.v1",
  "dnd.spellManagementMemories.v1",
  "dnd.spellManagementClassNoticeDisabled.v1",
  "dnd.classOptionMemories.v1",
  ...LEGACY_LEGAL_DISMISS_KEYS
]);
// 自訂內容庫那一格（user-content.js 的 UserContent.LIBRARY_KEY，兩邊要一致）：刻意不在 APP_STORAGE_KEYS，
// 清除紀錄預設留下、匯入時另外備份與寫回。
const USER_CONTENT_LIBRARY_KEY = "dnd.userContentLibrary.v1";
let SHARE_MODE = false;
window.SHARE_MODE = SHARE_MODE;

const PENDING_JSON_IMPORT_KEY = "dnd.pendingJsonImport.v1";
const COMPLETED_JSON_IMPORT_KEY = "dnd.completedJsonImport.v1";
const JSON_IMPORT_RELOAD_URL = `${location.pathname}${location.search}`;
let jsonImportInProgress = false;
let jsonImportKeepsProtectedAutosave = false;
// removeLibrary：清除紀錄的確認視窗勾了「同時刪除自訂內容」（預設不勾，內容庫留下）。
function clearAppStateAndReload({ removeLibrary = false } = {}) {
  let pendingCanceled = false;
  try { sessionStorage.removeItem(PENDING_JSON_IMPORT_KEY); }
  catch (_error) {
    // If staging cannot be removed, invalidate it before deleting character data.
    try {
      const staged = JSON.parse(sessionStorage.getItem(PENDING_JSON_IMPORT_KEY));
      pendingCanceled = Boolean(staged?.id && window.dndStorage.setItem(COMPLETED_JSON_IMPORT_KEY, `canceled:${staged.id}`));
      if (staged && !pendingCanceled) throw new Error("無法取消匯入暫存");
    } catch (_error) {
      window.AppDialog.notify("無法清理分頁匯入暫存，尚未清除角色紀錄；請恢復瀏覽器儲存權限後重試。", { tone: "warning" });
      return;
    }
  }
  const storage = window.dndStorage;
  if (storage.getItem(PROTECTED_AUTO_SAVE_KEY) !== null) {
    const legacy = storage.getItem(AUTO_SAVE_KEY);
    if (!storage.removeItem(AUTO_SAVE_KEY) || !storage.removeItem(PROTECTED_AUTO_SAVE_KEY)) {
      if (legacy !== null) storage.setItem(AUTO_SAVE_KEY, legacy);
      noticeAutosaveFailure("storage", AUTOSAVE_STORAGE_FAILURE);
      return;
    }
  }
  cancelPendingAutosaveForClear();
  if (!pendingCanceled) window.dndStorage.removeItem(COMPLETED_JSON_IMPORT_KEY);
  window.SpellManagement?.clearMemories();
  window.ClassOptionMemory?.clearMemories();
  APP_STORAGE_KEYS.forEach((key) => window.dndStorage.removeItem(key));
  if (removeLibrary) window.UserContent?.clearLibrary();
  location.replace(`${location.pathname}${location.search}`);
}
