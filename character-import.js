// 內容庫上線前，本機 autosave 帶著整份 __userContent（只在開發中的本機 main 出現過）：內容庫是空的時併入一次，
// 之後存檔就不再寫這個欄位。讀不了的存檔交給 restoreAllFields 處理。
function mergeLegacyAutosaveUserContent() {
  const raw = getStoredCharacterAutosave();
  if (!raw || !raw.includes('"__userContent"') || !window.UserContent) return;
  try {
    const saved = JSON.parse(raw);
    getCharacterStateVersion(saved); // 拒讀較新版本時，也不要搬動跟著角色存的作品。
    const legacy = saved?.__userContent;
    if (legacy !== undefined) window.UserContent.mergeLegacyState(legacy);
  } catch (_error) { /* 損壞的存檔照原本的流程停止還原。 */ }
}

// 本機搬家（規劃 16.5）：autosave 不帶跑團偏好，所以本機那一格的舊自創法術另外搬：
// 1. 併進內容庫（mergeLibrary：同編號同內容略過，同編號不同內容另存新編號）；2. 寫進目前角色（直接改 autosave 的字串：
// 解析、轉到目前版本、照轉換表加項目、驗證、寫回，還原角色時就有新選擇）；3. 最後才從跑團偏好拿掉 customSpells。
// 三步不是一次寫完，所以設計成重做也沒關係（同內容略過、已有的項目不重複加）；任一步失敗就停在那裡，下次開頁重做。分享頁不做。
function migrateLocalLegacyCustomSpells() {
  if (SHARE_MODE || !window.UserContent || !window.TabletopMode?.logic?.normalizeCustomTabletopSpells) return false;
  let preferences;
  try {
    const raw = window.dndStorage.getItem(TABLETOP_ACTION_PREFERENCES_STORAGE_KEY);
    preferences = raw ? JSON.parse(raw) : null;
  } catch (_error) { return false; }
  if (!preferences || typeof preferences !== "object" || Array.isArray(preferences) || !Object.hasOwn(preferences, "customSpells")) return false;
  const legacy = window.TabletopMode.logic.normalizeCustomTabletopSpells(preferences.customSpells);
  let current;
  try {
    const raw = getStoredCharacterAutosave();
    if (raw) {
      const parsed = parseCharacterStateJson(raw);
      // 還帶舊自訂背景（第 6 版以前）時只轉到第 5 版；把背景留給下一步的本機搬家。
      current = Object.hasOwn(parsed, "__customBackground") && getCharacterStateVersion(parsed) < 6
        ? migrateCharacterStateTo(parsed, 5) : migrateCharacterState(parsed);
    }
  } catch (error) {
    console.warn("讀取本機角色以搬移自創法術失敗，下次開頁再試：", error);
    return false;
  }
  const idMap = new Map();
  if (legacy.length) {
    // 搬的是這台裝置原有的資料：數量照讀檔的舊上限（21.36），不因新上限卡住。
    const merged = window.UserContent.mergeLibrary({ version: 1, spells: legacy.map(legacyCustomSpellToLibraryRecord) }, { limits: "keep" });
    if (!merged.ok) {
      console.warn("自創法術搬進自創房規資料庫失敗，下次開頁再試：", merged.reason);
      return false;
    }
    merged.renamed.filter(entry => entry.kind === "spells" && entry.sourceId !== entry.id).forEach(entry => idMap.set(entry.sourceId, entry.id));
    if (current) {
      try {
        const next = applyLegacyCustomSpellSelections(current, legacy, idMap);
        validateCharacterState(next);
        const key = window.dndStorage.getItem(PROTECTED_AUTO_SAVE_KEY) === null ? AUTO_SAVE_KEY : PROTECTED_AUTO_SAVE_KEY;
        if (next !== current && !window.dndStorage.setItem(key, JSON.stringify(next))) throw new Error("無法寫入角色存檔");
      } catch (error) {
        console.warn("自創法術寫進目前角色失敗，下次開頁再試：", error);
        return false;
      }
    }
  }
  const { customSpells: _moved, ...rest } = preferences;
  if (!window.dndStorage.setItem(TABLETOP_ACTION_PREFERENCES_STORAGE_KEY, JSON.stringify(rest))) {
    console.warn("無法從跑團偏好拿掉已搬走的自創法術，下次開頁再試。");
    return false;
  }
  return true;
}

// 併入內容庫時背景作品換了編號（同編號、內容不同）：角色的背景跟著換成新編號。
function remapRenamedUserBackground(data, renamed) {
  const entry = (renamed || []).find(item => item.kind === "backgrounds" && item.sourceId === data.background && item.id !== item.sourceId);
  return entry ? { ...data, background: entry.id } : data;
}

function remapImportedStoredSpells(data, renamed) {
  if (!renamed?.length || !data.__inventory?.items?.some(entry => entry.storedSpell)) return data;
  const spells = new Map();
  const classes = new Map();
  const grantOwners = new Map();
  const invocations = new Map();
  const templates = new Map();
  renamed.forEach(({ kind, sourceId, id }) => {
    if (kind === "spells") spells.set(sourceId, id);
    if (kind === "classes") classes.set(sourceId, id);
    if (["classes", "subclasses", "feats", "races", "optionLibraries"].includes(kind)) grantOwners.set(sourceId, id);
    if (kind === "classOptions") invocations.set(sourceId, id);
    if (kind === "items" && sourceId !== id) templates.set(sourceId, id);
  });
  if (!spells.size && !grantOwners.size && !invocations.size && !templates.size) return data;
  const renamedEquipment = new Map();
  const items = data.__inventory.items.map(entry => {
    const record = entry.storedSpell;
    if (!record) return entry;
    const { key, classId } = record.source;
    const spellId = spells.get(record.spellId) || record.spellId;
    const nextClass = classes.get(classId) || classId;
    let nextKey = key;
    if (key === `legacy-custom:${record.spellId}`) nextKey = `legacy-custom:${spellId}`;
    else if (classId && (key === `prepared:${classId}` || key === `manual:${classId}`)) nextKey = key.replace(classId, nextClass);
    else if (key.startsWith("invocation-") && key.endsWith(`-${record.spellId}`)) {
      const invocationId = key.slice("invocation-".length, -record.spellId.length - 1);
      if (invocations.has(invocationId)) nextKey = `invocation-${invocations.get(invocationId)}-${spellId}`;
    } else {
      const owner = [...grantOwners.keys()].find(id => key.startsWith(`${id}-`));
      if (owner) nextKey = grantOwners.get(owner) + key.slice(owner.length);
    }
    const author = record.featureId.replace(/-f[1-9][0-9]{0,2}$/u, "");
    const featureClass = classes.get(author);
    const featureId = featureClass ? featureClass + record.featureId.slice(author.length) : record.featureId;
    const updated = { ...entry, storedSpell: { ...record, featureId, spellId,
      source: { key: nextKey, classId: nextClass } } };
    const template = templates.get(entry.magic?.id);
    if (!template) return updated;
    const { id: _oldId, ...selection } = entry.magic;
    updated.magic = { id: template, ...selection };
    const catalog = window.MagicItemCatalog;
    const name = catalog?.getDisplayName?.(template, selection);
    const equipped = name && catalog.resolveEquipmentName?.(name);
    if (equipped?.id === template) {
      if (equipped.base) updated.itemId = equipped.base;
      renamedEquipment.set(entry.uid, name);
    }
    return updated;
  });
  const result = { ...data, __inventory: { ...data.__inventory, items } };
  const slotFields = { mainHand: "mainHand", offHand: "offHand", armor: "armor", shield: "main2ShieldItem" };
  Object.entries(data.__inventory.equipped || {}).forEach(([slot, uid]) => {
    if (slotFields[slot] && renamedEquipment.has(uid)) result[slotFields[slot]] = renamedEquipment.get(uid);
  });
  return result;
}

function remapImportedUserClassEntities(data, renamed) {
  if (!renamed?.length || !data.userClassEntities?.length) return data;
  const templates = new Map();
  const classes = new Map();
  renamed.forEach(({ kind, sourceId, id }) => {
    if (kind === "creatures") templates.set(sourceId, id);
    if (kind === "classes") classes.set(sourceId, id);
  });
  if (!templates.size && !classes.size) return data;
  const userClassEntities = data.userClassEntities.map(entry => {
    const owner = entry.featureId.replace(/-f[1-9][0-9]{0,2}$/u, "");
    const classId = classes.get(owner);
    return { ...entry, templateId: templates.get(entry.templateId) || entry.templateId,
      featureId: classId ? classId + entry.featureId.slice(owner.length) : entry.featureId };
  });
  return { ...data, userClassEntities };
}

function remapImportedTransformations(data, renamed) {
  if (!data.transformations || !renamed?.length) return data;
  const owners = new Map();
  const creatures = new Map();
  for (const { kind, sourceId, id } of renamed) {
    if (kind === "classes" || kind === "subclasses") owners.set(sourceId, id);
    if (kind === "creatures") creatures.set(sourceId, id);
  }
  const featureId = id => {
    const owner = id.replace(/-f[1-9][0-9]{0,2}$/u, "");
    return (owners.get(owner) || owner) + id.slice(owner.length);
  };
  const creatureId = id => creatures.get(id) || id;
  const { known, active, used } = data.transformations;
  const actionKey = key => {
    const separator = key.indexOf(":");
    return creatureId(key.slice(0, separator)) + key.slice(separator);
  };
  return { ...data, transformations: {
    known: Object.fromEntries(Object.entries(known).map(([id, forms]) => [featureId(id), forms.map(creatureId)])),
    ...(used ? { used: Object.fromEntries(Object.entries(used).map(([id, entries]) => [featureId(id), entries.map(actionKey)])) } : {}),
    ...(active ? { active: { ...active, featureId: featureId(active.featureId), formId: creatureId(active.formId) } } : {})
  } };
}

// 本機搬家（規劃 21.35）：autosave 帶舊的自訂背景（__customBackground，第 5 版以前）時，開頁先搬：
// 1. 轉到第 5 版、拿出舊背景，併進內容庫（mergeLibrary：同編號同內容略過，同編號不同內容另存新編號）；
// 2. 轉成目前版本（背景換成作品 ID、拿掉 __customBackground），寫回 autosave。重做也沒關係（編號照內容算、同內容略過）。
// 內容庫寫不進去（儲存空間滿、讀不懂）時：這次開頁只把背景掛在記憶體、停止自動存檔（不覆蓋舊存檔），提示一次，下次開頁再試（21.35 #25）。
// 回傳 "moved"、"none"、"pending"（掛在記憶體）或 "failed"。排在處理待匯入的 JSON 與還原角色之前；分享頁不做。
let legacyBackgroundMovePending = null;
function migrateLocalLegacyCustomBackground() {
  if (SHARE_MODE || !window.UserContent) return "none";
  const protectedRaw = window.dndStorage.getItem(PROTECTED_AUTO_SAVE_KEY);
  const raw = protectedRaw ?? window.dndStorage.getItem(AUTO_SAVE_KEY);
  if (!raw || !raw.includes('"__customBackground"')) return "none";
  let parsed;
  let record;
  try {
    parsed = parseCharacterStateJson(raw);
    if (getCharacterStateVersion(parsed) >= 6) return "none";
    record = legacyCustomBackgroundToRecord(migrateCharacterStateTo(parsed, 5).__customBackground);
  } catch (_error) { return "none"; }
  const idMap = new Map();
  if (record) {
    const merged = window.UserContent.mergeLibrary({ version: 1, backgrounds: [record] }, { limits: "keep" });
    if (!merged.ok) {
      console.warn("自創背景搬進自創房規資料庫失敗，這次只掛在記憶體，下次開頁再試：", merged.reason);
      window.UserContent.setTransientBackgrounds([record]);
      legacyBackgroundMovePending = record;
      // 還原角色時的自動計算也會存檔：先停止自動存檔，舊存檔才不會被蓋掉。
      autosaveRestoreBlocked = true;
      return "pending";
    }
    merged.renamed.filter(entry => entry.kind === "backgrounds" && entry.sourceId !== entry.id).forEach(entry => idMap.set(entry.sourceId, entry.id));
  }
  try {
    const next = migrateCharacterState(parsed);
    // autosave 不帶內容庫：轉換放進 __userContent 的背景已經併進內容庫了。
    if (Object.hasOwn(parsed, "__userContent")) next.__userContent = parsed.__userContent;
    else delete next.__userContent;
    if (idMap.has(next.background)) next.background = idMap.get(next.background);
    validateCharacterState(next);
    if (!window.dndStorage.setItem(protectedRaw === null ? AUTO_SAVE_KEY : PROTECTED_AUTO_SAVE_KEY, JSON.stringify(next))) throw new Error("無法寫入角色存檔");
  } catch (error) {
    console.warn("自創背景寫進目前角色失敗，下次開頁再試：", error);
    if (record) {
      legacyBackgroundMovePending = record;
      autosaveRestoreBlocked = true;
    }
    return "failed";
  }
  return "moved";
}
// 本機搬家沒完成：自動存檔已經停止（舊存檔留著，下次開頁再搬），還原角色之後提示一次。
function noticeLegacyBackgroundMovePending() {
  if (!legacyBackgroundMovePending) return;
  window.AppDialog?.notify(`自創背景「${legacyBackgroundMovePending.name}」還沒搬進這台裝置的自創房規資料庫（儲存空間可能已滿），這次的修改不會自動存檔。請先匯出 JSON 備份，清出空間後重新整理。`, { tone: "warning" });
}

function restoreAllFields() {
  if (SHARE_MODE || warnNewerAutosave()) return;
  let completedImportData = null;
  let pending = null;
  try { pending = sessionStorage.getItem(PENDING_JSON_IMPORT_KEY); }
  catch (_error) { /* Ordinary autosave must work without sessionStorage. */ }
  // 暫停存檔的分頁不處理待匯入的 JSON（匯入時會記旗標讓新頁拿鎖，正常不會走到這裡）：暫存留著，照常顯示本機角色。
  if (pending !== null && !isCharacterStorageGuarded()) {
    let staged;
    let clearingStarted = false;
    let libraryTouched = false;
    let libraryBackup = null;
    try {
      staged = JSON.parse(pending);
      if (staged?.version !== 1 || typeof staged.id !== "string" || !staged.id
        || !staged.previous || typeof staged.previous !== "object" || Array.isArray(staged.previous)
        || APP_STORAGE_KEYS.some(key => (key !== PROTECTED_AUTO_SAVE_KEY || Object.hasOwn(staged.previous, key)) && (!Object.hasOwn(staged.previous, key)
          || !(staged.previous[key] === null || typeof staged.previous[key] === "string")))
        // 內容庫那一格只有新版頁面的暫存才有；舊版頁面的暫存沒有這一格時不算格式錯誤。
        || (Object.hasOwn(staged.previous, USER_CONTENT_LIBRARY_KEY)
          && !(staged.previous[USER_CONTENT_LIBRARY_KEY] === null || typeof staged.previous[USER_CONTENT_LIBRARY_KEY] === "string"))) throw new Error("匯入暫存格式不正確");
      const completion = window.dndStorage.getItem(COMPLETED_JSON_IMPORT_KEY);
      if (completion === `canceled:${staged.id}`) {
        try { sessionStorage.removeItem(PENDING_JSON_IMPORT_KEY); } catch (_error) { /* Clear takes precedence over stale staging. */ }
      } else if (completion === staged.id) {
        // A successful import must not run again if removing session data failed.
        try { sessionStorage.removeItem(PENDING_JSON_IMPORT_KEY); } catch (_error) { /* Completion marker is durable. */ }
        window.AppDialog.notify("JSON 匯入成功，已清除舊角色紀錄並儲存新角色。", { tone: "success" });
        completedImportData = staged.data;
      } else {
        // 預檢 → 存檔版本轉換，之後寫內容庫、還原跑團偏好、還原角色都用轉換後的資料。
        let imported = migrateCharacterState(parseCharacterStateJson(JSON.stringify(staged.data)));
        const protectedBeforeImport = window.dndStorage.getItem(PROTECTED_AUTO_SAVE_KEY);
        if ((staged.previous[PROTECTED_AUTO_SAVE_KEY] ?? null) !== protectedBeforeImport) throw new Error("匯入前的角色存檔已變更");
        autosaveRestoreBlocked = false;
        // 失敗時寫回的內容庫：暫存帶的那一份；舊版頁面的暫存沒有這一格時，用這一頁寫入前讀到的（原內容庫不動）。
        libraryBackup = Object.hasOwn(staged.previous, USER_CONTENT_LIBRARY_KEY) ? staged.previous[USER_CONTENT_LIBRARY_KEY]
          : window.dndStorage.getItem(USER_CONTENT_LIBRARY_KEY);
        clearingStarted = true;
        for (const key of APP_STORAGE_KEYS) {
          if (!window.dndStorage.removeItem(key)) throw new Error("無法清理舊角色紀錄");
        }
        window.SpellManagement?.clearMemories();
        window.ClassOptionMemory?.clearMemories();
        // 內容庫：新版檔案整塊取代（新版頁面確認過才有 libraryConfirmed；沒有標記的暫存改成只加入）；
        // 沒有 __userContent 的舊版檔案只加入：第 4 版以前的自創法術經存檔版本轉換變成 __userContent.spells，在這裡併進來。
        if (window.UserContent && Object.hasOwn(imported, "__userContent")) {
          const written = staged.libraryConfirmed === true ? window.UserContent.replaceLibrary(imported.__userContent)
            : window.UserContent.mergeLibrary(imported.__userContent, { limits: "file" });
          // 寫不進去（含內容庫讀不懂）時內容庫沒有變，失敗處理不寫回它。
          if (!written.ok) throw new Error(`無法寫入自創房規資料庫：${written.reason}`);
          libraryTouched = true;
          const remaps = written.referenceRemaps || written.renamed;
          imported = remapRenamedUserBackground(imported, remaps);
          imported = remapImportedStoredSpells(imported, remaps);
          imported = remapImportedUserClassEntities(imported, remaps);
          imported = remapImportedTransformations(imported, remaps);
        }
        window.UserContent?.load();
        // 跑團偏好（自訂按鈕、隱藏按鈕、戰鬥筆記）先還原、再還原角色，和分享頁一致（規劃 21.5：自創法術搬進內容庫後，
        // 兩者互不依賴，維持原本的順序；匯入完成後整頁重新載入）。
        restoreImportedTabletopSettings(imported);
        jsonImportInProgress = true;
        // 套用舊法術資料會同步呼叫自動存檔；匯入清過舊格時，那一次也要寫進受保護的格子。
        jsonImportKeepsProtectedAutosave = protectedBeforeImport !== null;
        applyStateObject(imported);
        if (!saveAllFields()) throw new Error("新角色儲存失敗");
        if (!window.dndStorage.setItem(COMPLETED_JSON_IMPORT_KEY, staged.id)) throw new Error("無法確認匯入完成");
        window.twAnalytics?.track?.("character_json_import");
        // Modules may already hold old avatar/action/draft preferences in memory.
        // Restart only after committing; the marker prevents a second import.
        cancelPendingAutosaveForClear();
        // 重新整理時鎖空出來一下：新頁直接拿鎖，不讓另一個分頁排隊的請求先拿走。
        setAutosaveTakeoverFlag("silent");
        location.replace(JSON_IMPORT_RELOAD_URL);
        return;
      }
    } catch (error) {
      jsonImportInProgress = false;
      jsonImportKeepsProtectedAutosave = false;
      // Restore exact old storage bytes; keep staging and backup for a retry.
      if (clearingStarted && !warnNewerAutosave()) {
        const storage = window.dndStorage;
        const backup = APP_STORAGE_KEYS.map(key => [key, staged.previous[key] ?? null]);
        if (libraryTouched) backup.push([USER_CONTENT_LIBRARY_KEY, libraryBackup]);
        // 先釋出失敗匯入占用的空間，再把原紀錄寫回；未變動的格子不用重寫。
        for (const [key, value] of backup) {
          const current = storage.getItem(key);
          if (current !== null && current !== value) storage.removeItem(key);
        }
        for (const [key, value] of backup) {
          if (value !== null && storage.getItem(key) !== value) storage.setItem(key, value);
        }
        if (backup.some(([key, value]) => storage.getItem(key) !== value)) {
          console.warn("匯入回復未能寫回全部原始紀錄，分頁暫存仍保留備份。");
        }
        if (libraryTouched) window.UserContent?.load();
      }
      autosaveRestoreBlocked = true;
      window.AppDialog.notify("JSON 匯入未完成，已停止自動儲存；匯入檔與舊紀錄副本仍保留在本分頁。請保持分頁開啟，排除儲存問題後重新整理重試。", { tone: "warning" });
      console.warn("JSON 匯入還原失敗：", error);
      return;
    }
  }
  const raw = getStoredCharacterAutosave();
  if (!raw) return;
  try {
    applyStateObject(parseCharacterStateJson(raw));
    if (completedImportData && (!completedImportData.__spellManagement
      || Number(completedImportData.__spellManagement.version) < 2
      || (completedImportData.__spellManagement.manual === true) !== window.SpellManagement.isManual())) {
      window.SpellManagement.showMigrationNotice();
    }
  } catch (e) {
    autosaveRestoreBlocked = true;
    window.AppDialog.notify(e?.newerCharacterState ? `${NEWER_CHARACTER_STATE_HINT}已停止還原與自動儲存；原始存檔仍保留。`
      : INVALID_AUTOSAVE_HINT, { tone: "warning" });
  }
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
      flushPendingAutosave();
    }
  });
}

function setupClosePageAutoSave() {
  window.addEventListener("pagehide", () => {
    flushPendingAutosave();
  });
}
