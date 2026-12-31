// 打字等一般輸入停手 1 秒就存。連續修改時最長 5 秒必存一次，否則計時一直重來，會整段沒存。
// 跑團操作、換職業與增減專長一次就完成，不等停手。離開頁面時另留備份（workspace-characters.js），但當機或沒電時來不及留。
const AUTOSAVE_IDLE_MS = 1000;
const AUTOSAVE_MAX_WAIT_MS = 5000;
let autosaveTimer = null;
let autosaveDeadline = 0;
let autosaveDirty = false;
let autosaveSuspended = false;
let autosaveClearing = false;
let autosaveRestoreBlocked = false;
let workspaceAutosaveGeneration = 0;
let characterTransactionActive = false;

// 讀不了的舊存檔只提醒一次，不是每次按鍵都跳。
let autosaveFailureNoticed = "";
function noticeAutosaveBlocked(kind, message) {
  if (autosaveFailureNoticed === kind || jsonImportInProgress) return;
  autosaveFailureNoticed = kind;
  window.AppDialog.notify(message, { tone: "warning" });
}

// 沒存到的修改關掉分頁就沒了，提示留在導覽列下緣，直到存檔成功。
// 內容超過上限時匯出也會被擋下，所以只請玩家刪減。
const AUTOSAVE_FAILURES = {
  storage: {
    hint: "先別關閉或重新整理。",
    message: "這台裝置的空間可能滿了。\n\n1. 先按「匯出備份」，把角色存成檔案。\n2. 清出一些空間，再按「再存一次」。\n\n存好之前，不要關閉或重新整理。",
    canExport: true
  },
  limit: {
    hint: "內容太多，請先刪減。",
    message: "這張角色卡的內容太多，存不進去。\n\n1. 刪掉一些文字，例如剛貼上的長篇筆記。\n2. 再按「再存一次」。\n\n上次存好的內容還在。存好之前，不要關閉或重新整理。"
  }
};
let autosaveFailure = "";

function setAutosaveFailure(kind) {
  if (autosaveFailure === kind || (kind && jsonImportInProgress)) return;
  autosaveFailure = kind;
  document.documentElement.classList.toggle("has-autosave-alert", Boolean(kind));
  document.getElementById("autosave-alert-hint").textContent = AUTOSAVE_FAILURES[kind]?.hint || "";
  document.getElementById("autosave-alert").hidden = !kind;
}

// 說明為什麼存不進去、該怎麼做。沒有失敗時回傳 false。
async function showAutosaveFailure(trigger) {
  const failure = AUTOSAVE_FAILURES[autosaveFailure];
  if (!failure) return false;
  const exporting = await window.AppDialog.requestDecision({
    title: "還是存不進去", message: failure.message, trigger,
    ...(failure.canExport ? { cancelLabel: "關閉", confirmLabel: "匯出備份" } : { confirmLabel: "知道了" })
  });
  if (exporting && failure.canExport) await window.WorkspaceBackup.download("character", { trigger });
  return true;
}

async function retryFailedAutosave(event) {
  const button = event.currentTarget;
  if (button.disabled) return;
  button.disabled = true;
  let saved;
  try { saved = await saveAllFields(); }
  finally { button.disabled = false; }
  if (saved) window.AppDialog.notify("已存檔。", { tone: "success" });
  else await showAutosaveFailure(button);
}
document.getElementById("autosave-alert-retry").addEventListener("click", retryFailedAutosave);

const INVALID_AUTOSAVE_HINT = "本機角色資料超過安全限制或格式不正確，已停止還原與自動儲存；原始存檔仍保留。請匯入有效 JSON 或清除紀錄後重建。";
function warnNewerAutosave() {
  for (const key of [PROTECTED_AUTO_SAVE_KEY, AUTO_SAVE_KEY]) {
    const raw = window.dndStorage.raw.getItem(key);
    if (!raw?.includes(`"${CHARACTER_STATE_VERSION_KEY}"`)) continue;
    try { getCharacterStateVersion(JSON.parse(raw)); }
    catch (error) {
      if (!error?.newerCharacterState) continue;
      autosaveRestoreBlocked = true;
      noticeAutosaveBlocked("newer", `${NEWER_CHARACTER_STATE_HINT}已停止還原與自動儲存；原始存檔仍保留。`);
      return true;
    }
  }
  return false;
}

function warnOrphanAutosaveMarker() {
  const storage = window.dndStorage.raw;
  if (storage.getItem(PROTECTED_AUTO_SAVE_KEY) !== null) return false;
  const raw = storage.getItem(AUTO_SAVE_KEY);
  if (!raw?.includes('"__autosaveProtected"')) return false;
  try {
    if (JSON.parse(raw)?.__autosaveProtected !== true) return false;
  } catch (_error) {
    return false;
  }
  autosaveRestoreBlocked = true;
  noticeAutosaveBlocked("invalid", INVALID_AUTOSAVE_HINT);
  return true;
}

function writeProtectedAutosave(json) {
  const storage = window.dndStorage;
  const legacy = storage.getItem(AUTO_SAVE_KEY);
  // 已有實際存檔時才先修復舊格的提示；第一次切換先存實際資料，提示寫入失敗時移除這次新增的存檔。
  if (storage.getItem(PROTECTED_AUTO_SAVE_KEY) !== null) {
    const needsMarker = legacy !== PROTECTED_AUTO_SAVE_MARKER;
    if (needsMarker && !storage.setItem(AUTO_SAVE_KEY, PROTECTED_AUTO_SAVE_MARKER)) return false;
    const saved = storage.setItem(PROTECTED_AUTO_SAVE_KEY, json);
    if (!saved && needsMarker && storage.getItem(AUTO_SAVE_KEY) === PROTECTED_AUTO_SAVE_MARKER) {
      if (legacy === null) storage.removeItem(AUTO_SAVE_KEY);
      else storage.setItem(AUTO_SAVE_KEY, legacy);
    }
    return saved;
  }
  if (!storage.setItem(PROTECTED_AUTO_SAVE_KEY, json)) return false;
  if (storage.setItem(AUTO_SAVE_KEY, PROTECTED_AUTO_SAVE_MARKER)) return true;
  if (storage.getItem(PROTECTED_AUTO_SAVE_KEY) === json) storage.removeItem(PROTECTED_AUTO_SAVE_KEY);
  return false;
}

function saveAllFields({ preserveProtection = false, leaving = false } = {}) {
  // 成品操作與快速創角的中間狀態不得存檔，由外層一次提交。
  if (characterTransactionActive) return true;
  const workspace = window.WorkspaceCharacters;
  const useWorkspace = workspace?.ready();
  if (SHARE_MODE || autosaveRestoreBlocked || window.SpellManagement?.canPersistCurrentState?.() === false
    || (useWorkspace ? !workspace.getActive() : warnNewerAutosave() || warnOrphanAutosaveMarker())) return false;
  clearAutosaveTimer();
  const data = collectStateObject();
  let json;
  try {
    validateCharacterState(data);
    json = JSON.stringify(data);
    assertCharacterJsonSize(json);
  } catch (_error) {
    setAutosaveFailure("limit");
    return false;
  }
  if (useWorkspace) {
    const generation = workspaceAutosaveGeneration;
    return workspace.save(data, { leaving: leaving && autosaveDirty }).then(() => {
      if (generation === workspaceAutosaveGeneration) autosaveDirty = false;
      setAutosaveFailure("");
      return true;
    }, error => {
      if (error.code === "conflict") {
        // 改由另一個分頁的提示說明，再存一次也不會成功。
        autosaveRestoreBlocked = true;
        setAutosaveFailure("");
        window.WorkspaceApp.showConflict();
      } else setAutosaveFailure("storage");
      return false;
    });
  }
  const isUserClass = id => window.UserContent?.isUserClassId?.(id);
  const spells = data.__spellManagement;
  const savedPreparations = spells?.automaticPreparations;
  // 換職後仍可能保留舊主職的能力選擇或用量，完整匯入到新裝置時也要保護。
  const hasRememberedClassFeature = [data[USER_CONTENT_PICKS_STATE_KEY], data.builtInResourceUsage,
    data.__classFeatureCantrips, data.__userClassSpellbooks, spells?.freeUses].some(values =>
    Object.keys(values || {}).some(key => /^user-cl-[a-z0-9]{8}-f[1-9][0-9]{0,2}(?:-|$)/u.test(key)));
  // v7 的讀檔硬上限是四件，新版降級後保留的第 5、6 件也走專用格。
  const hasExtendedAttunement = (data.__inventory?.items?.filter(entry => entry.attuned).length || 0) > 4;
  const protect = preserveProtection || jsonImportKeepsProtectedAutosave || window.dndStorage.getItem(PROTECTED_AUTO_SAVE_KEY) !== null
    || isUserClass(data.class) || data.__multiclass?.classes?.some(entry => isUserClass(entry.classId))
    || Object.hasOwn(data.__inventory || {}, "equipped") || data.__inventory?.items?.some(entry => entry.crafted || entry.storedSpell)
    || data.__inventory?.receivedToolKits?.length || hasExtendedAttunement || hasRememberedClassFeature || data.userClassEntities?.length
    || data.companion || data.transformations || data.druid?.itemCrForm || data.activeStates?.some(state => state.weapon || state.choices || state.targets || state.id?.startsWith("ws:") || /^(?:user-feat-[a-z0-9]{8}|user-race-[a-z0-9]{8}-t[1-9][0-9]{0,2})$/u.test(state.id))
    || spells?.entries?.some(entry => isUserClass(entry.spellClass))
    || isUserClass(savedPreparations?.classId) || savedPreparations?.entries?.some(entry => isUserClass(entry.spellClass));
  const saved = protect ? writeProtectedAutosave(json) : window.dndStorage.setItem(AUTO_SAVE_KEY, json);
  if (saved) {
    autosaveDirty = false;
    autosaveFailureNoticed = "";
    setAutosaveFailure("");
  } else {
    setAutosaveFailure("storage");
  }
  return saved;
}

function runCraftedInventoryTransaction(apply, { allowShare = false } = {}) {
  return runCharacterTransaction(apply, { allowShare });
}

async function runCharacterTransaction(apply, { allowShare = false, replaceCharacter = false } = {}) {
  if (characterTransactionActive || typeof apply !== "function") return { ok: false, reason: "busy" };
  if (SHARE_MODE && !allowShare) return { ok: false, reason: "readonly" };
  // 覆寫需要角色設定與角色資料同時提交，不能退回分開寫入的舊儲存介面。
  if (replaceCharacter && (autosaveSuspended || autosaveClearing || window.SpellManagement?.canPersistCurrentState?.() === false
    || !window.WorkspaceCharacters?.ready()
    || !window.WorkspaceCharacters.getActive())) return { ok: false, reason: "storage" };
  if (!SHARE_MODE && (autosaveRestoreBlocked || isCharacterStorageGuarded()
    || (!window.WorkspaceCharacters?.ready() && (warnNewerAutosave() || warnOrphanAutosaveMarker())))) {
    return { ok: false, reason: "storage" };
  }
  const checkpoint = collectStateObject();
  if (replaceCharacter) validateCharacterState(checkpoint);
  const before = JSON.stringify(checkpoint);
  const previousSuspended = autosaveSuspended;
  const previousDirty = autosaveDirty;
  const pendingSave = autosaveTimer !== null;
  const restoreInventory = window.Inventory?.captureCraftedCheckpoint();
  const restoreWorkspaceSettings = window.WorkspaceCharacters?.captureSettings();
  const stagedWrites = new Map(pausedWrites);
  let rolledBack = false;
  // 創角依賴一般欄位事件更新裝備、專長與法術。autosaveSuspended 會改用讀檔規則。
  if (!replaceCharacter) autosaveSuspended = true;
  characterTransactionActive = true;
  const rollback = () => {
    rolledBack = true;
    autosaveSuspended = true;
    try {
      withCharacterUpdateBatch(() => {
        if (replaceCharacter || JSON.stringify(collectStateObject()) !== before) applyStateObject(checkpoint);
        restoreInventory?.();
      });
    } catch (error) {
      // 連畫面都無法還原時，絕不能把殘留欄位寫回原存檔。
      autosaveRestoreBlocked = true;
      throw error;
    } finally {
      pausedWrites.clear();
      stagedWrites.forEach((value, key) => pausedWrites.set(key, value));
      restoreWorkspaceSettings?.();
      if (replaceCharacter) window.dispatchEvent(new Event("workspace:character-scope"));
      autosaveDirty = previousDirty;
    }
  };
  try {
    const operation = apply();
    const result = operation?.then ? await operation : operation;
    if (!result?.ok) {
      rollback();
      return result?.ok === false ? result : { ok: false, reason: "invalid" };
    }
    if (SHARE_MODE) validateCharacterState(collectStateObject());
    else {
      characterTransactionActive = false;
      const saving = saveAllFields();
      characterTransactionActive = true;
      const saved = await saving;
      if (!saved || isCharacterStorageGuarded()) {
        rollback();
        return { ok: false, reason: "storage" };
      }
    }
    return result;
  } catch (error) {
    characterTransactionActive = true;
    if (!rolledBack) rollback();
    console.warn("角色交易中止：", error);
    return { ok: false, reason: "invalid" };
  } finally {
    characterTransactionActive = false;
    autosaveSuspended = previousSuspended;
    if (rolledBack && previousDirty && pendingSave && autosaveTimer === null) scheduleSaveAllFields();
  }
}

function clearAutosaveTimer() {
  window.clearTimeout(autosaveTimer);
  autosaveTimer = null;
}

function queueAutosave(wait) {
  if (characterTransactionActive || autosaveSuspended || SHARE_MODE || (window.WorkspaceCharacters?.ready() && !window.WorkspaceCharacters.getActive())) return;
  workspaceAutosaveGeneration++;
  autosaveDirty = true;
  const now = performance.now();
  if (autosaveTimer === null) autosaveDeadline = now + AUTOSAVE_MAX_WAIT_MS;
  // 不等停手的存檔排定後，接著的一般修改不能再把它往後延。
  if (!wait) autosaveDeadline = now;
  window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => {
    autosaveTimer = null;
    if (autosaveDirty) saveAllFields();
  }, Math.max(0, Math.min(wait, autosaveDeadline - now)));
}

// 直接當事件處理常式時，isTrusted 表示玩家正在欄位裡打字或選擇。
// 跑團模式的其他修改都來自按鈕操作（受傷、資源、法術位、物品），等這次操作的程式跑完就存，不存到改一半的狀態。
function scheduleSaveAllFields(event) {
  const editing = event?.isTrusted === true;
  queueAutosave(!editing && window.TabletopMode?.getMode?.() === "tabletop" ? 0 : AUTOSAVE_IDLE_MS);
}

// 換職業、增減專長等會重建表單的操作。
function scheduleStructuralSaveAllFields() {
  queueAutosave(0);
}

function flushPendingAutosave({ leaving = false } = {}) {
  if (characterTransactionActive) return false;
  if (window.WorkspaceCharacters?.ready()) {
    if (SHARE_MODE || !window.WorkspaceCharacters.getActive()) return true;
    if (autosaveSuspended || autosaveClearing || autosaveRestoreBlocked) return false;
    return saveAllFields({ leaving });
  }
  if (autosaveClearing || !autosaveDirty) return false;
  saveAllFields();
  return true;
}

function cancelPendingAutosaveForClear() {
  autosaveClearing = true;
  autosaveDirty = false;
  clearAutosaveTimer();
}

function setupAutoSave(root = document) {
  if (SHARE_MODE) return;
  CharacterFields.controls(root).forEach(el => {
    if (el.dataset.autosaveBound === "true") return;
    el.dataset.autosaveBound = "true";
    const eventName = el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input";
    el.addEventListener(eventName, scheduleSaveAllFields);
    if (eventName !== "change") {
      el.addEventListener("change", scheduleSaveAllFields);
    }
  });
}

function setupVisibilityAutoSave() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingAutosave({ leaving: true });
    }
  });
}

function setupClosePageAutoSave() {
  window.addEventListener("pagehide", event => {
    flushPendingAutosave({ leaving: true });
    if (event.persisted) window.WorkspaceCharacters?.pauseSaves({ clean: !autosaveDirty });
  });
}

// 骰面選單關著時只是看不見，仍占著版面，所以連 visibility 一起看。
function hasOpenDialog() {
  return [...document.querySelectorAll('[aria-modal="true"], [role="dialog"], dialog[open]')]
    .some(el => !el.closest("#legal-modal") && el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible");
}

// 同一張角色在別的分頁存過後，讓這一頁跟上，見 docs/DATA-COMPATIBILITY.md。
// 來源有三種：notice 是別頁存檔的通知，resume 是切回這一頁，return 是按上一頁或往回滑叫回舊畫面。
const NEWER_SAVE_WAIT_MS = 1500;
const SYNCED_VIEW_KEY = "twd20.syncedView";
let newerSaveTimer = null;
let newerSaveChecking = false;
let newerSaveNext = "";

// 別頁連續修改時等它停下來，免得每存一次就重新載入一次。
function queueNewerSaveCheck() {
  window.clearTimeout(newerSaveTimer);
  newerSaveTimer = window.setTimeout(() => followNewerSave("notice"), NEWER_SAVE_WAIT_MS);
}

async function followNewerSave(source) {
  if (newerSaveChecking) {
    // 切回時常有好幾個事件一起來，查一次就夠。檢查途中才到的通知要再查一次。
    if (source !== "resume" && newerSaveNext !== "return") newerSaveNext = source;
    return;
  }
  newerSaveChecking = true;
  try { await loadNewerSave(source); }
  catch (error) { console.warn("無法確認角色卡是不是最新的：", error); }
  finally { newerSaveChecking = false; }
  const next = newerSaveNext;
  newerSaveNext = "";
  if (next) await followNewerSave(next);
}

async function loadNewerSave(source) {
  const workspace = window.WorkspaceCharacters;
  // 看不到的分頁等切回來再查。autosaveClearing 是正在刪除或重新載入，刪除後叫回的舊畫面仍要離開。
  if (source === "notice" && document.visibilityState === "hidden") return;
  if (autosaveRestoreBlocked || (autosaveClearing && source !== "return")) return;
  if (characterTransactionActive || autosaveSuspended) {
    queueNewerSaveCheck();
    return;
  }
  // 還沒存完的修改先存。存不進去就留在畫面上，由存檔失敗或分頁衝突的提示處理。
  if (autosaveDirty && !await flushPendingAutosave()) return;
  if (await workspace.isLatest()) return;
  // 查詢途中又有修改，等存檔時處理。
  if (autosaveDirty || characterTransactionActive) {
    queueNewerSaveCheck();
    return;
  }
  // 視窗裡可能有草稿，重新載入會不見。改由玩家決定何時載入。
  if (hasOpenDialog() || window.onboardingTour?.active || (source === "notice" && isTyping())) {
    window.WorkspaceApp.showNewerSave();
    return;
  }
  rememberSyncedView();
  cancelPendingAutosaveForClear();
  location.reload();
}

function isTyping() {
  return document.hasFocus() && Boolean(document.activeElement?.matches?.(
    'textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type="text"], input[type="number"], input[type="search"]'));
}

// 重新載入後留在原本的頁籤或跑團畫面。
function rememberSyncedView() {
  const view = { id: window.WorkspaceCharacters.getActive()?.id, tab: document.querySelector(".tab-content.active")?.id.replace("tab-", ""),
    mode: window.TabletopMode?.getMode(), panel: window.TabletopMode?.getPanel() };
  try { sessionStorage.setItem(SYNCED_VIEW_KEY, JSON.stringify(view)); } catch (_error) { /* 沒有 sessionStorage 就回到角色記住的頁籤。 */ }
}

function restoreSyncedView() {
  let view;
  try {
    view = JSON.parse(sessionStorage.getItem(SYNCED_VIEW_KEY));
    sessionStorage.removeItem(SYNCED_VIEW_KEY);
  } catch (_error) { return; }
  if (!view || view.id !== window.WorkspaceCharacters.getActive().id) return;
  if (document.getElementById(`tab-${view.tab}`)) showTab(view.tab, null, { activateSheet: false, persist: false });
  if (view.mode !== "tabletop") return;
  window.TabletopMode.setMode("tabletop", { restoreScroll: false });
  window.TabletopMode.setPanel(view.panel);
}

function setupNewerSaveSync() {
  const workspace = window.WorkspaceCharacters;
  window.addEventListener("pageshow", event => { if (event.persisted) workspace?.resumeSaves(); });
  const role = !SHARE_MODE && workspace?.ready() && workspace.getActive();
  if (!role) return;
  restoreSyncedView();
  window.Twd20Data.subscribe(topic => {
    if (topic === "characters" || topic === `character:${role.id}`) queueNewerSaveCheck();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) void followNewerSave("return"); });
  window.addEventListener("focus", () => void followNewerSave("resume"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void followNewerSave("resume");
  });
}
