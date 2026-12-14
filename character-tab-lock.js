// ===== 多分頁：同一個瀏覽器只有一個分頁自動存檔（BEHAVIOR.md「多個分頁同時開著」） =====
// 鎖（Web Locks）決定誰存檔：拿到的是存檔分頁（owner）；拿不到的暫停（paused），排隊等鎖。
// 暫停時角色資料那幾格（AUTOSAVE_LOCK_KEYS）的寫入由 dndStorage 的 guard 留在頁面記憶體（pausedWrites），讀取先看暫存，
// 其他格照常寫。排隊的鎖拿到時：本機那幾格和暫停時一樣就原地恢復（暫存寫回去）；不一樣（另一個分頁存過）就停在 stale，
// 玩家選「載入最新存檔」（重新整理）或「用這個分頁的內容存檔」（覆蓋）。沒有 Web Locks 時維持舊行為（每個分頁都存）。
// 第二道保險：存檔分頁在 dnd.autosaveOwner.v1 寫自己的分頁 ID，寫入前比對，不是自己就當成被接手（鎖的通知是非同步的）。
const AUTOSAVE_LOCK_NAME = "twd20-character-autosave";
const AUTOSAVE_OWNER_KEY = "dnd.autosaveOwner.v1";
// sessionStorage：重新整理後的新頁直接搶鎖（steal）。"takeover" 另外跳「已改在這個分頁編輯」，"silent" 不跳（匯入、清除紀錄、載入最新存檔）。
const AUTOSAVE_TAKEOVER_FLAG_KEY = "dnd.autosaveTakeover.v1";
const AUTOSAVE_LOCK_TIMEOUT_MS = 1000;
// 重新整理時舊頁的鎖不一定已經放開：開頁拿不到時先排隊等一下，這段時間內拿到就當成重新整理，不顯示提示。
const AUTOSAVE_LOCK_STARTUP_GRACE_MS = 500;
// 排隊的鎖拿到後先等一下再接手：存檔分頁只是重新整理時，新頁會馬上搶回去（離開前記了旗標），這一頁就不跳「另一個分頁已關閉」。
const AUTOSAVE_LOCK_SETTLE_MS = 800;
const AUTOSAVE_TAB_ID = typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const AUTOSAVE_LOCK_KEYS = new Set([
  AUTO_SAVE_KEY,
  PROTECTED_AUTO_SAVE_KEY,
  TABLETOP_ACTION_PREFERENCES_STORAGE_KEY,
  TABLETOP_AVATAR_STORAGE_KEY,
  "dnd.spellManagementMemories.v1",
  "dnd.spellManagementBackup.v1",
  "dnd.classOptionMemories.v1"
]);
let autosaveLockState = "unsupported"; // owner | paused | stale | starting（開頁的寬限）| unsupported
let autosavePausedReason = ""; // other（開頁時已有存檔分頁）| stolen（被另一個分頁接手）
let autosaveLockWaiting = false;
let autosaveLockGeneration = 0; // 每次拿到或失去鎖加 1：等待接手的計時器用來判斷中間有沒有被搶走
const pausedWrites = new Map();
// 這一頁最後讀到（開頁時）或寫入（存檔分頁時）的內容：畫面就是這一份。暫停時拿它比對另一個分頁有沒有存過
// （不能用被接手當下的本機內容：那時對方可能已經存了一次，這一頁的畫面卻沒有）。
let lastSyncedLockKeys = new Map();
let pausedSnapshot = new Map();
let pausedBaseline = new Map(); // 比對這一頁有沒有改：還沒操作前的寫入（讀檔後的自動計算）算進基準
let pausedGestureSeen = false;
let pausedEditNoticeShown = false;

function isCharacterStorageGuarded() {
  return autosaveLockState === "paused" || autosaveLockState === "stale" || autosaveLockState === "starting";
}

function readRawLockKeys() {
  return new Map([...AUTOSAVE_LOCK_KEYS].map(key => [key, window.dndStorage.raw.getItem(key)]));
}

function hasPausedEdits() {
  return [...pausedWrites].some(([key, value]) => value !== pausedBaseline.get(key));
}

function storageChangedSincePause() {
  const now = readRawLockKeys();
  return [...now].some(([key, value]) => value !== pausedSnapshot.get(key));
}

function claimAutosaveOwnerToken() {
  window.dndStorage.raw.setItem(AUTOSAVE_OWNER_KEY, AUTOSAVE_TAB_ID);
}

// 存檔分頁 ID 被別的分頁換掉了（沒寫成功的空值不算）。
function autosaveOwnerTokenTaken() {
  const owner = window.dndStorage.raw.getItem(AUTOSAVE_OWNER_KEY);
  return owner !== null && owner !== AUTOSAVE_TAB_ID;
}

const characterStorageGuard = {
  read(key) {
    return isCharacterStorageGuarded() && pausedWrites.has(key) ? pausedWrites.get(key) : undefined;
  },
  write(key, value) {
    if (!AUTOSAVE_LOCK_KEYS.has(key)) return undefined;
    if (autosaveLockState === "owner" && autosaveOwnerTokenTaken()) handleAutosaveLockLost();
    if (!isCharacterStorageGuarded()) {
      const saved = value === null ? window.dndStorage.raw.removeItem(key) : window.dndStorage.raw.setItem(key, value);
      if (saved) lastSyncedLockKeys.set(key, value);
      return saved;
    }
    pausedWrites.set(key, value);
    if (!pausedGestureSeen) pausedBaseline.set(key, value);
    afterPausedWrite();
    return true;
  }
};

function afterPausedWrite() {
  if (autosaveLockState === "stale") {
    renderTabLockBar();
    return;
  }
  if (autosaveLockState === "paused" && !pausedEditNoticeShown && hasPausedEdits()) {
    pausedEditNoticeShown = true;
    window.AppDialog?.notify("這個分頁暫停自動存檔，剛才的修改還沒存檔。要保留這些修改，請按上方的「改在這個分頁編輯」。", { tone: "warning" });
  }
}

function setAutosaveTakeoverFlag(kind) {
  try { sessionStorage.setItem(AUTOSAVE_TAKEOVER_FLAG_KEY, kind); } catch (_error) { /* 沒有 sessionStorage：新頁照一般的方式拿鎖。 */ }
}

function clearAutosaveTakeoverFlag() {
  try { sessionStorage.removeItem(AUTOSAVE_TAKEOVER_FLAG_KEY); } catch (_error) { /* 沒有 sessionStorage 就沒有旗標。 */ }
}

function readAutosaveTakeoverFlag() {
  try {
    const kind = sessionStorage.getItem(AUTOSAVE_TAKEOVER_FLAG_KEY) || "";
    sessionStorage.removeItem(AUTOSAVE_TAKEOVER_FLAG_KEY);
    return kind;
  } catch (_error) { return ""; }
}

// 回傳 Promise<boolean>：拿到（true）或 ifAvailable 拿不到（false）；拿到後一直拿著，被 steal 時 request 的 Promise 被拒絕。
function requestAutosaveLock(options) {
  return new Promise((resolve, reject) => {
    let granted = false;
    navigator.locks.request(AUTOSAVE_LOCK_NAME, options, lock => {
      if (!lock) {
        resolve(false);
        return undefined;
      }
      granted = true;
      autosaveLockGeneration += 1;
      resolve(true);
      return new Promise(() => {});
    }).catch(error => {
      if (granted) handleAutosaveLockLost();
      else reject(error);
    });
  });
}

function waitForAutosaveLock() {
  if (autosaveLockWaiting) return;
  autosaveLockWaiting = true;
  let granted = false;
  navigator.locks.request(AUTOSAVE_LOCK_NAME, () => {
    granted = true;
    autosaveLockWaiting = false;
    const generation = ++autosaveLockGeneration;
    if (autosaveLockState === "starting") handleAutosaveLockAcquired();
    else window.setTimeout(() => { if (generation === autosaveLockGeneration) handleAutosaveLockAcquired(); }, AUTOSAVE_LOCK_SETTLE_MS);
    return new Promise(() => {});
  }).catch(() => {
    autosaveLockWaiting = false;
    if (granted) handleAutosaveLockLost();
  });
}

function becomeAutosaveOwner() {
  autosaveLockState = "owner";
  autosavePausedReason = "";
  claimAutosaveOwnerToken();
  renderTabLockBar();
}

function beginPausedWrites(reason) {
  pausedWrites.clear();
  pausedSnapshot = new Map(lastSyncedLockKeys);
  pausedBaseline = new Map(pausedSnapshot);
  // 被接手時這一頁已經存過自己的內容：之後再寫進來的（計時器裡還沒存的輸入）都算這一頁的修改。
  pausedGestureSeen = reason === "stolen";
  pausedEditNoticeShown = false;
}

function enterAutosavePaused(reason) {
  // 開頁寬限（starting）時已經開始暫存、stale（拿著鎖但沒寫）時暫存還在：沿用。
  if (autosaveLockState !== "starting" && autosaveLockState !== "stale") beginPausedWrites(reason);
  autosaveLockState = "paused";
  autosavePausedReason = reason;
  renderTabLockBar();
  waitForAutosaveLock();
}

function handleAutosaveLockLost() {
  autosaveLockGeneration += 1;
  // 還在等接手（拿到後的等待時間內）就被搶走：繼續暫停、重新排隊。
  if (autosaveLockState === "paused") {
    waitForAutosaveLock();
    return;
  }
  if (autosaveLockState !== "owner" && autosaveLockState !== "stale") return;
  enterAutosavePaused("stolen");
}

// 暫存的修改寫回本機、恢復自動存檔。
// saveNow：玩家接手或另一個分頁關掉時，角色存檔整份重存一次（含計時器裡還沒存的輸入；照常檢查大小、失敗照常提示）。
// 開頁拿到鎖（starting）不提前存：只寫回暫存，排定的存檔照原本的計時器（和沒有多分頁偵測時一樣）。
function resumeAutosaveInPlace({ saveNow = true } = {}) {
  const writes = [...pausedWrites];
  const protectedWrite = pausedWrites.get(PROTECTED_AUTO_SAVE_KEY);
  const preserveProtection = typeof protectedWrite === "string";
  pausedWrites.clear();
  becomeAutosaveOwner();
  let saveCharacter = saveNow && autosaveDirty;
  writes.forEach(([key, value]) => {
    if (key === PROTECTED_AUTO_SAVE_KEY || (key === AUTO_SAVE_KEY && (saveNow || preserveProtection))) {
      if (saveNow) saveCharacter = true;
      return;
    }
    if (key === AUTO_SAVE_KEY && (warnNewerAutosave() || warnOrphanAutosaveMarker())) return;
    const saved = value === null ? window.dndStorage.removeItem(key) : window.dndStorage.setItem(key, value);
    if (!saved && key === AUTO_SAVE_KEY) noticeAutosaveFailure("storage", AUTOSAVE_STORAGE_FAILURE);
  });
  if (saveCharacter) saveAllFields({ preserveProtection });
  else if (preserveProtection && !warnNewerAutosave() && !warnOrphanAutosaveMarker() && !writeProtectedAutosave(protectedWrite)) {
    noticeAutosaveFailure("storage", AUTOSAVE_STORAGE_FAILURE);
  }
}

// 排隊的鎖拿到了（存檔分頁關掉）：本機和暫停時一樣就原地恢復，不一樣就等玩家選。
function handleAutosaveLockAcquired() {
  if (autosaveLockState === "starting") {
    resumeAutosaveInPlace({ saveNow: false });
    return;
  }
  if (autosaveLockState !== "paused") return;
  if (storageChangedSincePause()) {
    autosaveLockState = "stale";
    claimAutosaveOwnerToken();
    renderTabLockBar();
    return;
  }
  const edited = hasPausedEdits();
  resumeAutosaveInPlace();
  window.AppDialog?.notify(edited ? "另一個分頁已關閉，這個分頁恢復自動存檔，剛才的修改已存檔。"
    : "另一個分頁已關閉，這個分頁恢復自動存檔。", { tone: "success" });
}

function reloadForAutosaveTakeover(kind) {
  pausedWrites.clear();
  setAutosaveTakeoverFlag(kind);
  cancelPendingAutosaveForClear();
  location.reload();
}

function askAutosaveConflict() {
  return window.AppDialog.requestDecision({
    title: "要保留哪一邊的修改？",
    message: "角色資料在另一個分頁更新過，這個分頁在暫停期間的修改也還沒存檔。\n\n「載入最新存檔」會捨棄這個分頁的修改；「用這個分頁的內容存檔」會覆蓋另一個分頁的修改。",
    actions: [{ label: "用這個分頁的內容存檔", intent: "danger", value: "keep" }, { label: "載入最新存檔", intent: "primary", value: "reload" }]
  });
}

async function stealAutosaveLock() {
  try { return await requestAutosaveLock({ steal: true }); }
  catch (error) {
    console.warn("無法改在這個分頁編輯：", error);
    return false;
  }
}

// 提示條的「改在這個分頁編輯」：存檔沒變就搶鎖、原地恢復；變了就重新整理（這頁有改時先問要保留哪一邊）。
// 要重新整理的不先搶鎖：搶了再重新整理，中間空出來的鎖會被另一個分頁排隊的請求拿走；新頁看到旗標才搶。
async function takeOverAutosaveHere() {
  if (autosaveLockState !== "paused") return;
  if (storageChangedSincePause()) {
    if (!hasPausedEdits()) {
      reloadForAutosaveTakeover("takeover");
      return;
    }
    const choice = await askAutosaveConflict();
    if (autosaveLockState === "stale") {
      if (choice === "reload") reloadForAutosaveTakeover("silent");
      else if (choice === "keep") keepThisTabContent();
      return;
    }
    if (autosaveLockState !== "paused") return;
    if (choice === "reload") {
      reloadForAutosaveTakeover("takeover");
      return;
    }
    if (choice !== "keep") return;
  }
  const edited = hasPausedEdits();
  if (!(await stealAutosaveLock())) return;
  if (!isCharacterStorageGuarded()) return;
  resumeAutosaveInPlace();
  window.AppDialog?.notify(edited ? "已改在這個分頁編輯，剛才的修改已存檔；另一個分頁暫停自動存檔。"
    : "已改在這個分頁編輯，另一個分頁暫停自動存檔。", { tone: "success" });
}

// stale（另一個分頁已關閉、存檔比這頁新）時選「用這個分頁的內容存檔」：鎖已經在這一頁。
function keepThisTabContent() {
  if (autosaveLockState !== "stale") return;
  resumeAutosaveInPlace();
  window.AppDialog?.notify("另一個分頁已關閉，這個分頁恢復自動存檔，剛才的修改已存檔。", { tone: "success" });
}

// 匯入 JSON、清除紀錄之前：暫停的分頁先搶鎖並恢復直接寫本機（清除要真的刪掉本機那幾格），
// 再記旗標讓重新整理後的新頁也直接拿鎖。回傳 false 表示搶不到，不要繼續。
async function claimAutosaveForReset() {
  if (autosaveLockState === "paused" && !(await stealAutosaveLock())) {
    window.AppDialog.notify("無法改在這個分頁編輯，尚未清除角色紀錄；請關閉另一個角色卡分頁後重試。", { tone: "warning" });
    return false;
  }
  if (isCharacterStorageGuarded()) {
    pausedWrites.clear();
    becomeAutosaveOwner();
  }
  setAutosaveTakeoverFlag("silent");
  return true;
}

let tabLockBarRendered = "";
function renderTabLockBar() {
  const bar = document.getElementById("tab-lock-bar");
  if (!bar) return;
  if (autosaveLockState !== "paused" && autosaveLockState !== "stale") {
    bar.hidden = true;
    tabLockBarRendered = "";
    return;
  }
  const edited = hasPausedEdits();
  const content = autosaveLockState === "paused" ? {
    icon: "⏸",
    title: autosavePausedReason === "stolen" ? "角色卡已改在另一個分頁編輯" : "角色卡已在另一個分頁開著",
    text: "這個分頁暫停自動存檔，以免兩個分頁互相覆蓋。在這裡做的修改不會自動存檔；要保留修改，請按「改在這個分頁編輯」。"
      + (autosavePausedReason === "stolen" ? "" : "只是要查看的話，不用做任何事。"),
    primary: "改在這個分頁編輯",
    keep: false
  } : {
    icon: "ⓘ",
    title: "另一個分頁已關閉",
    text: edited
      ? "角色資料在另一個分頁更新過，這個分頁在暫停期間的修改也還沒存檔。「載入最新存檔」會捨棄這個分頁的修改；「用這個分頁的內容存檔」會覆蓋另一個分頁的修改。"
      : "角色資料在另一個分頁更新過，這個分頁顯示的是舊的內容。載入最新存檔後，就會恢復自動存檔。",
    primary: "載入最新存檔",
    keep: edited
  };
  const key = JSON.stringify(content);
  bar.dataset.state = autosaveLockState;
  bar.hidden = false;
  // 內容沒變就不重寫，讀屏才不會重念。
  if (key === tabLockBarRendered) return;
  tabLockBarRendered = key;
  bar.querySelector(".tab-lock-bar__icon").textContent = content.icon;
  document.getElementById("tab-lock-bar-title").textContent = content.title;
  document.getElementById("tab-lock-bar-text").textContent = content.text;
  document.getElementById("tab-lock-primary").textContent = content.primary;
  document.getElementById("tab-lock-keep").hidden = !content.keep;
}

function setupTabLockBar() {
  document.getElementById("tab-lock-primary")?.addEventListener("click", () => {
    if (autosaveLockState === "paused") void takeOverAutosaveHere();
    else if (autosaveLockState === "stale") reloadForAutosaveTakeover("silent");
  });
  document.getElementById("tab-lock-keep")?.addEventListener("click", keepThisTabContent);
}

// 開頁時（一般模式、還原角色之前）呼叫，不用等：拿鎖要一來一回，開頁的還原與本機搬家照原本的順序同步進行，
// 拿到結果之前（starting）角色資料那幾格的寫入先暫存；拿到就寫回去（存檔分頁），拿不到就留著（暫停的分頁）。
// 帶旗標（匯入 JSON、清除紀錄、存檔分頁重新整理、改在這個分頁編輯）或有待匯入的 JSON 時直接搶鎖，當下就是存檔分頁。
// 最多等 AUTOSAVE_LOCK_TIMEOUT_MS；逾時照舊行為（暫存寫回去、每個分頁都存），結果晚到時再套用。
function startAutosaveLock() {
  if (SHARE_MODE || typeof navigator.locks?.request !== "function" || typeof window.dndStorage?.setWriteGuard !== "function") return;
  let pendingImport = false;
  try { pendingImport = sessionStorage.getItem(PENDING_JSON_IMPORT_KEY) !== null; } catch (_error) { /* 沒有 sessionStorage 就沒有待匯入的 JSON。 */ }
  const takeover = readAutosaveTakeoverFlag() || (pendingImport ? "silent" : "");
  lastSyncedLockKeys = readRawLockKeys();
  let request;
  try { request = requestAutosaveLock(takeover ? { steal: true } : { ifAvailable: true }); }
  catch (error) {
    console.warn("無法使用多分頁偵測，維持每個分頁都自動存檔：", error);
    return;
  }
  window.dndStorage.setWriteGuard(characterStorageGuard);
  setupTabLockBar();
  const markGesture = event => {
    if (isCharacterStorageGuarded() && event.isTrusted && !event.target?.closest?.("#tab-lock-bar")) pausedGestureSeen = true;
  };
  document.addEventListener("pointerdown", markGesture, true);
  document.addEventListener("keydown", markGesture, true);
  // 兩個視窗並排時切過去不會觸發 visibilitychange：失去焦點時先存，另一個分頁接手時才不會丟掉計時器裡的輸入。
  window.addEventListener("blur", () => { if (autosaveLockState === "owner") flushPendingAutosave(); });
  // 存檔分頁重新整理（或 App 自動更新）：新頁直接拿回鎖，不讓暫停的分頁趁空檔接手。關掉分頁時 sessionStorage 跟著消失，不影響。
  window.addEventListener("pagehide", () => {
    if (autosaveLockState !== "owner" && autosaveLockState !== "stale") return;
    try { if (!sessionStorage.getItem(AUTOSAVE_TAKEOVER_FLAG_KEY)) setAutosaveTakeoverFlag("silent"); } catch (_error) { /* 沒有 sessionStorage 就照一般的方式拿鎖。 */ }
  });
  // bfcache 還原：拿掉離開時記的旗標；鎖可能已經換人，比對存檔分頁 ID。
  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    clearAutosaveTakeoverFlag();
    if (autosaveLockState === "owner" && autosaveOwnerTokenTaken()) handleAutosaveLockLost();
  });
  // 拿鎖出錯（例如瀏覽器不讓這個網址用）：照舊每個分頁都存。
  const giveUp = error => {
    if (autosaveLockState === "starting") resumeAutosaveInPlace({ saveNow: false });
    autosaveLockState = "unsupported";
    window.dndStorage.setWriteGuard(null);
    renderTabLockBar();
    if (error) console.warn("無法使用多分頁偵測，維持每個分頁都自動存檔：", error);
  };
  if (takeover) {
    becomeAutosaveOwner();
    request.then(() => {
      if (takeover === "takeover") window.AppDialog?.notify("已改在這個分頁編輯，另一個分頁暫停自動存檔。", { tone: "success" });
    }, giveUp);
    return;
  }
  beginPausedWrites("other");
  autosaveLockState = "starting";
  const timer = window.setTimeout(() => {
    // 逾時：先照舊行為（暫存寫回去），結果晚到時再套用。
    if (autosaveLockState !== "starting") return;
    resumeAutosaveInPlace({ saveNow: false });
    autosaveLockState = "unsupported";
  }, AUTOSAVE_LOCK_TIMEOUT_MS);
  request.then(granted => {
    window.clearTimeout(timer);
    if (granted) {
      if (autosaveLockState === "starting") resumeAutosaveInPlace({ saveNow: false });
      else if (autosaveLockState === "unsupported") becomeAutosaveOwner();
      return;
    }
    if (autosaveLockState === "unsupported") {
      enterAutosavePaused("other");
      return;
    }
    if (autosaveLockState !== "starting") return;
    // 拿不到：先排隊等一下（重新整理時舊頁的鎖不一定已經放開），這段時間內拿到就當成重新整理。
    waitForAutosaveLock();
    window.setTimeout(() => { if (autosaveLockState === "starting") enterAutosavePaused("other"); }, AUTOSAVE_LOCK_STARTUP_GRACE_MS);
  }, error => {
    window.clearTimeout(timer);
    giveUp(error);
  });
}
