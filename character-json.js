// JSON 匯出是完整備份：角色、整個自訂內容庫（__userContent，空的也寫）、跑團動作偏好與頭像。
// 大小照匯入的上限（2 MiB，含縮排）：超過時先拿掉頭像；還是超過就不匯出（tooLarge 帶各類作品的大小），不做出匯不回來的檔案。
// 內容庫讀不懂時不寫 __userContent（libraryOmitted）：之後匯入這個檔案是「只加入」，不會把內容庫清空。
function collectJsonExportText() {
  const data = collectStateObject();
  // 舊格式帶當頁的跑團資料。分享頁的角色備份及隨附頭像和日誌由 WorkspaceBackup 處理。
  const actionPreferences = window.TabletopMode?.getTabletopActionPreferences?.();
  if (actionPreferences) data.__tabletopActionPreferences = actionPreferences;
  // 分享頁的內容庫只有連結帶來的作品。
  const library = window.UserContent?.getExportState() || null;
  const libraryOmitted = Boolean(window.UserContent) && !library;
  if (library) data.__userContent = library;
  if (!SHARE_MODE) {
    const avatar = window.dndStorage.getItem(TABLETOP_AVATAR_STORAGE_KEY);
    if (isValidTabletopAvatar(avatar)) data.__tabletopAvatar = avatar;
  }
  const fits = json => new TextEncoder().encode(json).byteLength <= CHARACTER_DATA_LIMITS.bytes;
  let text = JSON.stringify(data, null, 2);
  let avatarOmitted = false;
  // Keep the file importable: drop the avatar before exceeding the character size ceiling.
  if (data.__tabletopAvatar && !fits(text)) {
    delete data.__tabletopAvatar;
    text = JSON.stringify(data, null, 2);
    avatarOmitted = true;
  }
  if (!fits(text)) return { text: null, avatarOmitted, libraryOmitted, tooLarge: { sizes: window.UserContent?.librarySizes(library) || [] } };
  // 匯出的檔案一定要匯得回來（21.36 F1）：跑一次匯入的檢查，不通過就不匯出。
  try {
    validateCharacterState(JSON.parse(text));
  } catch (_error) {
    return { text: null, avatarOmitted, libraryOmitted, unimportable: true };
  }
  return { text, avatarOmitted, libraryOmitted };
}

function formatMiB(bytes) {
  const mib = bytes / (1024 * 1024);
  return mib < 0.1 ? "不到 0.1 MiB" : `約 ${mib.toFixed(1)} MiB`;
}

// 匯出超過 2 MiB：不下載，列出各類作品的數量與大小，請玩家先刪用不到的作品。
function showJsonExportTooLarge({ sizes }, avatarOmitted) {
  const lines = sizes.map(size => `• ${size.label} ${size.count} 個：${formatMiB(size.bytes)}`);
  return window.AppDialog.showMessage({
    title: "無法匯出 JSON",
    message: `角色資料加上自創房規資料庫超過 2 MiB；這麼大的檔案會匯不回來，所以這次沒有匯出。${avatarOmitted ? "（已經先拿掉角色圖片，還是太大。）" : ""}\n\n`
      + (lines.length ? `資料庫各類大小：\n${lines.join("\n")}\n\n請先刪除一些不需要的作品，再匯出一次。` : "請先減少過多的角色資料，再匯出一次。"),
    confirmLabel: "知道了"
  });
}

function restoreImportedTabletopSettings(data) {
  if (Object.hasOwn(data, "__tabletopActionPreferences")) {
    const preferences = window.TabletopMode?.logic?.normalizeTabletopActionPreferences?.(data.__tabletopActionPreferences);
    if (!preferences || !window.dndStorage.setItem(TABLETOP_ACTION_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences))) {
      throw new Error("無法還原跑團按鈕設定");
    }
  }
  if (Object.hasOwn(data, "__tabletopAvatar") && !window.dndStorage.setItem(TABLETOP_AVATAR_STORAGE_KEY, data.__tabletopAvatar)) {
    throw new Error("無法還原角色圖片");
  }
}

// 回傳是否已開始下載（太大而沒有匯出時回傳 false）。
function downloadStateAsJson() {
  const { text, avatarOmitted, libraryOmitted, tooLarge, unimportable } = collectJsonExportText();
  if (tooLarge) {
    void showJsonExportTooLarge(tooLarge, avatarOmitted);
    return false;
  }
  if (unimportable) {
    void window.AppDialog.showMessage({
      title: "無法匯出 JSON",
      message: "角色資料有一部分太長或格式不對，匯出的檔案會匯不回來，所以這次沒有匯出。\n\n請先刪減過長的文字（例如筆記或說明），再匯出一次。",
      confirmLabel: "知道了"
    });
    return false;
  }
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const a = document.createElement("a");
  a.href = url;
  a.download = `dnd-character-${ts}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Safari 在點擊之後才開始讀取 blob，立刻撤銷網址會讓下載失敗。
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (SHARE_MODE) window.AppDialog.notify("分享模式匯出的檔案不含角色圖片。", { tone: "info" });
  else if (avatarOmitted) window.AppDialog.notify("角色資料加上角色圖片會超過 2 MiB，這次匯出未包含角色圖片。", { tone: "warning" });
  if (libraryOmitted) window.AppDialog.notify("自創房規資料庫的資料無法讀取，這次匯出的檔案沒有包含資料庫裡的作品。請重新整理頁面後再匯出一次。", { tone: "warning" });
  window.twAnalytics?.track?.("character_json_export");
  return true;
}

// 瀏覽器的儲存空間滿了（各家瀏覽器的名稱與代碼不同）。
function isStorageQuotaError(error) {
  return error?.name === "QuotaExceededError" || error?.name === "NS_ERROR_DOM_QUOTA_REACHED" || error?.code === 22 || error?.code === 1014;
}

function showJsonImportFailure(e) {
  return window.AppDialog.showMessage({
    title: "JSON 匯入失敗",
    message: e?.newerCharacterState ? `${NEWER_CHARACTER_STATE_HINT}原角色尚未清除。`
      : e?.userLibraryUnreadable ? `${window.UserContent?.getStatus().message || ""}重新整理之前不能匯入 JSON。原角色尚未清除。`
      // 暫存要放檔案加上這台裝置原本的資料（失敗時還原用）。
      : isStorageQuotaError(e) ? "瀏覽器的暫存空間不夠，放不下這個檔案加上這台裝置原本的資料。請先匯出目前角色的 JSON 備份，用「清除紀錄」清掉這台裝置的角色，再匯入一次。原角色尚未清除。"
      : `${e?.userContentInvalid ? "檔案裡的自創房規資料庫，或角色選用作品的資料不正確。" : ""}請確認角色檔案格式及數量正確，大小不超過 2 MiB、專長與工具各不超過 100 列，且瀏覽器允許分頁暫存。原角色尚未清除。`,
    confirmLabel: "關閉"
  });
}

// 匯入確認：新版檔案會把這台裝置的自訂內容整塊換成檔案裡的。本機有、檔案沒有的作品（會被刪除）與同編號但內容不同的作品
// （會變回檔案裡的版本）依類別列出；要先按「先匯出目前的備份」（匯出成功）或勾「我不需要備份」，「確認匯入」才按得下。
function confirmUserLibraryReplacement({ removed, changed }) {
  const kindLabel = kind => window.UserContent.kindLabel(kind);
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const group = (title, entries, note, showKind) => {
    const section = element("section", "user-library-group");
    section.appendChild(element("h3", "user-library-group__title", title));
    if (note) section.appendChild(element("p", "user-library-group__note", note));
    const list = element("ul", "user-library-list");
    entries.forEach(entry => {
      const item = element("li", "", entry.name);
      if (showKind) item.appendChild(element("small", "", `（${kindLabel(entry.kind)}）`));
      list.appendChild(item);
    });
    section.appendChild(list);
    return section;
  };
  return window.AppDialog.requestDecision({
    title: removed.length ? `要匯入這個檔案嗎？資料庫裡有 ${removed.length} 個作品會被移除` : "要匯入這個檔案嗎？資料庫裡的作品會換成檔案裡的版本",
    variant: "user-library-import",
    // 「先匯出目前的備份」超過 2 MiB 時，說明視窗疊在這個視窗上面，不取消匯入。
    allowNested: true,
    confirmDisabled: true,
    renderContent(body, dialog) {
      body.appendChild(element("p", "user-library-lead", removed.length
        ? "這個檔案是完整備份：匯入後，這台裝置上的自創房規資料庫會整個換成檔案裡的內容。下面這些作品檔案裡沒有，匯入後會被刪除："
        : "這個檔案是完整備份：匯入後，這台裝置上的自創房規資料庫會整個換成檔案裡的內容。"));
      // 依類別（compareLibrary 的順序，含之後的版本新增、這一版不認得的種類）。
      [...new Set(removed.map(entry => entry.kind))].forEach(kind => {
        const entries = removed.filter(entry => entry.kind === kind);
        body.appendChild(group(`${kindLabel(kind)}（${entries.length}）`, entries));
      });
      if (changed.length) {
        body.appendChild(group(`會換成檔案裡的版本（${changed.length}）`, changed,
          "檔案裡也有，但內容和這台裝置上的不一樣（例如備份之後又改過），匯入後會變回檔案裡的內容：", true));
      }
      const backup = element("div", "user-library-backup");
      backup.appendChild(element("p", "", "想留著這些作品，請先匯出一份目前的備份；之後可以用選單「自創房規資料庫」的「從 JSON 檔加入」把作品加回來。"));
      const row = element("div", "user-library-backup__row");
      const exportButton = element("button", "app-dialog__button app-dialog__button--secondary", "先匯出目前的備份");
      exportButton.type = "button";
      const skipLabel = element("label", "user-library-check");
      const skip = document.createElement("input");
      skip.type = "checkbox";
      skip.id = "user-library-skip-backup";
      skip.dataset.stateTransient = "true";
      skipLabel.append(skip, element("span", "", "我不需要備份"));
      const done = element("span", "user-library-done", "✓ 已匯出備份");
      done.hidden = true;
      done.setAttribute("role", "status");
      exportButton.addEventListener("click", () => {
        if (!downloadStateAsJson()) return;
        done.hidden = false;
        skipLabel.hidden = true;
        dialog.setConfirmDisabled(false);
      });
      skip.addEventListener("change", () => dialog.setConfirmDisabled(!skip.checked && done.hidden));
      row.append(exportButton, skipLabel, done);
      backup.appendChild(row);
      body.appendChild(backup);
    },
    cancelLabel: "取消", confirmLabel: "確認匯入", intent: "danger",
    trigger: document.getElementById("utility-menu-toggle")
  });
}

// 舊版網站的檔案（沒有 __userContent）：內容庫只加不減。這台裝置有作品時才說明。
function confirmLegacyUserLibraryMerge() {
  return window.AppDialog.requestDecision({
    title: "要匯入這個舊版網站的檔案嗎？",
    message: "自創房規資料庫裡原有的作品會保留，只會加入檔案裡的作品。\n\n角色資料會換成檔案裡的角色。",
    cancelLabel: "取消", confirmLabel: "確認匯入",
    trigger: document.getElementById("utility-menu-toggle")
  });
}

async function importStateFromJsonFile(file) {
  if (SHARE_MODE) return;
  if (!file) return;
  let data;
  let migrated;
  try {
    if (file.size > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色檔案超過 2 MiB 安全限制");
    const text = await file.text();
    data = parseCharacterStateJson(text);
    if (!data || typeof data !== "object" || Array.isArray(data) || data.kind === "twd20-adventure-journal") {
      throw new Error("invalid json shape");
    }
    // 轉換提到入口：確認視窗的比對與之後的匯入都用轉換後的資料。
    migrated = migrateCharacterState(data);
    // 內容庫讀不懂時不能比對、也不能寫（讀不懂就不寫）。
    if (window.UserContent && !window.UserContent.getExportState()) {
      const error = new Error("自創房規資料庫的資料無法讀取");
      error.userLibraryUnreadable = true;
      throw error;
    }
  } catch (e) {
    await showJsonImportFailure(e);
    console.warn("JSON 匯入失敗：", e);
    return;
  }
  // 新版檔案（有 __userContent）整塊取代內容庫，有作品會被移除或改變時先確認；沒有 __userContent 的舊版檔案只加入。
  // 看轉換前的檔案：第 4 版以前的自創法術轉換後也放在 __userContent，但那是舊版檔案，只加入。比對內容用轉換後的資料。
  const replacesLibrary = Object.hasOwn(data, "__userContent");
  if (window.UserContent) {
    if (replacesLibrary) {
      const diff = window.UserContent.compareLibrary(migrated.__userContent);
      if (diff && (diff.removed.length || diff.changed.length) && await confirmUserLibraryReplacement(diff) !== true) return;
    } else {
      if (Object.keys(window.UserContent.countLibrary(window.UserContent.getExportState() || undefined)).length
        && await confirmLegacyUserLibraryMerge() !== true) return;
      // 舊版檔案併入的數量上限（21.36）：入口先試一次，超過時在這裡說明（新頁面才寫內容庫，那裡失敗只能說「匯入未完成」）。
      const check = Object.hasOwn(migrated, "__userContent") ? window.UserContent.checkMerge?.(migrated.__userContent, { limits: "file" }) : null;
      if (check?.reason === "limit") {
        // 句子寫「自創${label}」：種類名稱本身已經是「自創選項」時不重複。
        const label = window.UserContent.kindLabel(check.kind).replace(/^自創/u, "");
        await window.AppDialog.showMessage({
          title: "JSON 匯入失敗",
          message: `這個檔案的自創${label}加上這台裝置上的，會有 ${check.limit + check.over} 個，超過上限。\n\n請先到選單「自創房規資料庫」刪除 ${check.over} 個不需要的自創${label}，再匯入一次。原角色尚未清除。`,
          confirmLabel: "關閉"
        });
        return;
      }
    }
  }
  try {
    // libraryConfirmed：這一頁已比對過內容庫（有會被移除的作品時玩家已確認），新頁面才整塊取代；沒有這個標記的暫存（舊版頁面發起的）改成只加入。
    // previous 另外備份內容庫那一格（它不在 APP_STORAGE_KEYS），失敗時寫回。
    // 舊紀錄副本讀本機實際的內容（暫停存檔的分頁 dndStorage 會先給這一頁的暫存）。
    const storedValue = key => (window.dndStorage.raw || window.dndStorage).getItem(key);
    const staged = JSON.stringify({ version: 1, id: crypto.randomUUID(), data, ...(replacesLibrary ? { libraryConfirmed: true } : {}),
      previous: { ...Object.fromEntries(APP_STORAGE_KEYS.map(key => [key, storedValue(key)])),
        [USER_CONTENT_LIBRARY_KEY]: window.dndStorage.getItem(USER_CONTENT_LIBRARY_KEY) } });
    // Keep local records intact until the next page can read the staging copy.
    // Failure here leaves the current character and unsaved edits untouched.
    sessionStorage.setItem(PENDING_JSON_IMPORT_KEY, staged);
    if (sessionStorage.getItem(PENDING_JSON_IMPORT_KEY) !== staged) throw new Error("JSON 暫存未完成");
    // 新頁直接拿鎖再匯入（暫停存檔的分頁匯入＝改在這個分頁編輯）。
    setAutosaveTakeoverFlag("silent");
    cancelPendingAutosaveForClear();
    location.replace(`${location.pathname}${location.search}`);
  } catch (e) {
    await showJsonImportFailure(e);
    console.warn("JSON 匯入失敗：", e);
  }
}

// 「自創房規資料庫」總覽的「從 JSON 檔加入」：預檢照 JSON 匯入（2 MiB、validateCharacterState、存檔版本轉換），
// 只把轉換後的 __userContent 併進內容庫（UserContent.mergeLibrary，同編號、同名、上限照 15.4）；角色、autosave 都不動，不重新整理頁面。
// 結果與失敗的說明由 UserContent.showMergeOutcome 顯示（疊在總覽上面）。
async function addUserLibraryFromJsonFile(file) {
  if (SHARE_MODE || !file || !window.UserContent) return;
  let migrated;
  try {
    if (file.size > CHARACTER_DATA_LIMITS.bytes) throw new RangeError("角色檔案超過 2 MiB 安全限制");
    migrated = migrateCharacterState(parseCharacterStateJson(await file.text()));
  } catch (e) {
    console.warn("從 JSON 檔加入失敗：", e);
    await window.UserContent.showMergeOutcome({ reason: e?.newerCharacterState ? "newerFile" : "invalidFile" });
    return;
  }
  if (!Object.hasOwn(migrated, "__userContent")) {
    await window.UserContent.showMergeOutcome({ reason: "noLibrary" });
    return;
  }
  await window.UserContent.showMergeOutcome(await window.UserContent.mergeLibrary(migrated.__userContent));
}
