(function (globalScope) {
  "use strict";

  const data = globalScope.Twd20Data;
  const cards = globalScope.WorkspaceCharacters;
  const ui = () => globalScope.WorkspaceUI;
  const backup = () => globalScope.WorkspaceBackup;
  const journal = () => globalScope.AdventureJournal;
  let home = false;
  let bound = false;
  let fileTrigger;
  let sharedAttachments = {};

  const user = () => globalScope.UserContent;
  const byId = id => document.getElementById(id);
  const own = (object, key) => Object.hasOwn(object, key);
  const nameOf = state => (typeof state?.characterName === "string" && state.characterName.trim()) || "未命名角色";
  const blankCharacter = () => ({
    __saveVersion: CHARACTER_STATE_VERSION,
    __spellManagement: { version: 2, manual: false, entries: [] }
  });

  function readLegacyAutosave(options) {
    const raw = globalScope.dndStorage.raw;
    return { [AUTO_SAVE_KEY]: raw.getItem(AUTO_SAVE_KEY, options), [PROTECTED_AUTO_SAVE_KEY]: raw.getItem(PROTECTED_AUTO_SAVE_KEY, options) };
  }

  function legacyAutosaveIssue(autosave, error, message) {
    if (error.newerCharacterState || !(error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError)) return error;
    // A damaged protected copy must never mask a newer version in the original slot.
    if (autosave[PROTECTED_AUTO_SAVE_KEY] !== null && autosave[AUTO_SAVE_KEY] !== null) {
      try { getCharacterStateVersion(JSON.parse(autosave[AUTO_SAVE_KEY])); }
      catch (previousError) { if (previousError.newerCharacterState) return previousError; }
    }
    return Object.assign(data.issue("legacy-autosave", message), { autosave });
  }

  function readLegacyCharacter(autosave) {
    const raw = autosave[PROTECTED_AUTO_SAVE_KEY] ?? autosave[AUTO_SAVE_KEY];
    if (raw === null) return null;
    let parsed;
    try {
      parsed = JSON.parse(raw);
      return migrateCharacterState(validateCharacterState(parsed));
    } catch (error) {
      const reason = parsed?.__autosaveProtected === true && autosave[PROTECTED_AUTO_SAVE_KEY] === null
        ? "只找到舊角色的保護標記，缺少實際存檔。" : "舊角色存檔的格式無法讀取。";
      throw legacyAutosaveIssue(autosave, error, reason);
    }
  }

  function downloadLegacyAutosave(autosave) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(autosave, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `twD20-legacy-autosave-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    globalScope.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function prepareLegacy({ acceptedAutosave } = {}) {
    const raw = globalScope.dndStorage.raw;
    // 任何一格無法讀取都要中止這筆交易，不能寫入空庫或標記搬遷完成。
    const autosave = readLegacyAutosave({ strict: true });
    let oldSave;
    let skippedAutosave = false;
    let state = null;
    function skipDamagedAutosave(error) {
      const sameAutosave = acceptedAutosave && Object.entries(autosave).every(([key, value]) => acceptedAutosave[key] === value);
      if (error.code !== "legacy-autosave" || !sameAutosave) throw error;
      skippedAutosave = true;
      state = null;
    }
    try { oldSave = readLegacyCharacter(autosave); }
    catch (error) { skipDamagedAutosave(error); }
    const libraryRaw = raw.getItem(USER_CONTENT_LIBRARY_KEY, { strict: true });
    let library = libraryRaw === null ? user().normalizeLibrary({ version: user().VERSION }) : null;
    if (libraryRaw !== null) {
      try { library = user().normalizeLibrary(JSON.parse(libraryRaw)); } catch (_error) { /* Preserve unreadable bytes. */ }
    }

    const settings = Object.fromEntries(cards.LEGACY_SETTINGS.flatMap(key => {
      const value = raw.getItem(key, { strict: true });
      return value === null ? [] : [[key, value]];
    }));

    function merge(works) {
      if (!library) throw data.issue("storage", "有舊角色需要的房規無法搬遷。舊存檔已保留。");
      const result = user().planMerge(library, works, { limits: "keep" });
      if (!result.ok) throw data.issue("capacity", "有舊角色需要的房規無法搬遷。舊存檔已保留。");
      library = result.library;
      return [...(result.renamed || []), ...(result.referenceRemaps || [])];
    }

    if (oldSave) {
      const { __userContent: works, __tabletopAvatar: avatar, __tabletopActionPreferences: preferences, ...fields } = oldSave;
      if (avatar && !settings[TABLETOP_AVATAR_STORAGE_KEY]) settings[TABLETOP_AVATAR_STORAGE_KEY] = avatar;
      if (preferences && !settings[TABLETOP_ACTION_PREFERENCES_STORAGE_KEY]) settings[TABLETOP_ACTION_PREFERENCES_STORAGE_KEY] = JSON.stringify(preferences);
      state = fields;
      if (works) state = backup().workReferences(state, merge(works));
    }
    const preferencesKey = TABLETOP_ACTION_PREFERENCES_STORAGE_KEY;
    if (settings[preferencesKey]) {
      let preferences;
      try { preferences = JSON.parse(settings[preferencesKey]); } catch (_error) {}
      if (preferences && own(preferences, "customSpells")) {
        const { customSpells, ...rest } = preferences;
        const spells = globalScope.TabletopMode.logic.normalizeCustomTabletopSpells(customSpells);
        if (spells.length) {
          const remaps = merge({ version: 1, spells: spells.map(legacyCustomSpellToLibraryRecord) });
          const ids = new Map(remaps.filter(entry => entry.kind === "spells").map(entry => [entry.sourceId, entry.id]));
          if (state) state = applyLegacyCustomSpellSelections(state, spells, ids);
        }
        settings[preferencesKey] = JSON.stringify(rest);
      }
    }
    if (!state && !skippedAutosave && Object.keys(settings).some(key => key !== "activeTab")) state = blankCharacter();
    if (state) {
      try {
        validateCharacterState(state);
        assertCharacterJsonSize(JSON.stringify(state));
      } catch (error) {
        if (!oldSave) throw error;
        skipDamagedAutosave(legacyAutosaveIssue(autosave, error, `舊角色存檔無法搬遷。${error.message}。`));
      }
    }
    return { state, library: library || libraryRaw, settings, skippedAutosave };
  }

  async function confirmWorkRemoval({ removed, current, revision }, selection) {
    const roles = await cards.list();
    const affected = backup().affectedCharacters(roles, current, removed);
    if (selection) {
      if (selection.signal.aborted) return false;
      return ui().confirmWorkRemoval({
        works: removed, affectedCharacters: affected, trigger: document.activeElement,
        onBackup: trigger => backup().download("library", { trigger })
      });
    }
    if (!affected.length) return true;
    return ui().confirmWorkRemoval({
      name: removed.map(work => work.name).join("、"), affectedCharacters: affected,
      trigger: document.activeElement, revision
    });
  }

  function describe(role, library) {
    const { state, updatedAt, id } = role;
    const classes = Array.isArray(state?.__multiclass?.classes) ? state.__multiclass.classes : [];
    const ids = [state?.class, ...classes.map(entry => entry?.classId)].filter(id => typeof id === "string" && id);
    const level = (Number.parseInt(state?.level, 10) || 1)
      + classes.reduce((sum, entry) => sum + (Number.parseInt(entry?.level, 10) || 0), 0);
    const className = ids.map(id => library?.classes?.find(record => record.id === id)?.name || getClassRules(id)?.name || "自創職業").join("／");
    return { id, name: nameOf(state), className, level, updatedAt };
  }

  function chooseFile(trigger) {
    fileTrigger = trigger;
    byId("import-json-file")?.click();
  }

  async function chooseExport(trigger) {
    const type = await ui().chooseExport({ hasCharacter: Boolean(cards.getActive()) || SHARE_MODE, shareMode: SHARE_MODE,
      hasSharedJournal: Boolean(sharedAttachments.journal), trigger });
    if (type && await backup().download(type, { trigger })) trackFile(type, "export");
  }

  const FILE_EVENTS = { character: "character_json", library: "homebrew_json" };
  function trackFile(type, action) {
    if (FILE_EVENTS[type]) globalScope.twAnalytics?.track?.(`${FILE_EVENTS[type]}_${action}`);
  }

  // 選角頁已備妥全部角色，在這裡判斷。只送事件名稱，不送筆數、作品或角色內容。
  async function reportHomebrewUsage(roles) {
    const track = event => globalScope.twAnalytics?.trackOnce?.(event);
    // 剛匯入時首頁會比房規庫先重畫。
    await user().refreshWorkspace();
    const library = user().getExportState();
    if (!library) return;
    const worksOf = kinds => kinds.flatMap(kind => library[kind] || []).map(work => ({ id: work.id || work.spellId }));
    const inUse = works => works.length > 0 && backup().affectedCharacters(roles, library, works).length > 0;
    const works = worksOf(user().libraryKinds(library));
    if (works.length >= 5) track("homebrew_library_5");
    if (!inUse(works)) return;
    track("homebrew_in_use");
    if (inUse(worksOf(["classes", "subclasses"]))) track("homebrew_class_in_use");
  }

  async function currentCharacter() {
    if (!SHARE_MODE) await user().refreshWorkspace();
    const state = collectStateObject();
    if (SHARE_MODE) {
      const preferences = globalScope.TabletopMode?.getTabletopActionPreferences?.();
      const fields = preferences ? { [TABLETOP_ACTION_PREFERENCES_STORAGE_KEY]: JSON.stringify(preferences) } : {};
      if (sharedAttachments.avatar) fields[TABLETOP_AVATAR_STORAGE_KEY] = sharedAttachments.avatar;
      return { role: cards.createRecord(state, fields), library: user().getExportState(), book: sharedAttachments.journal };
    }
    const fields = Object.fromEntries(cards.SETTINGS.flatMap(key => {
      const value = globalScope.dndStorage.getItem(key);
      return value === null ? [] : [[key, value]];
    }));
    const record = cards.getActive();
    return {
      role: cards.createRecord(state, fields, { id: record.id, updatedAt: record.updatedAt }),
      library: user().getExportState()
    };
  }

  function journalNotice() {
    return data.transaction(["settings", "journalMeta"], "readonly", (tx, done, abort) => {
      const marker = tx.objectStore("settings").get(cards.JOURNAL_MIGRATION);
      data.receive(tx.objectStore("journalMeta").get(journal().pendingOwner), pending => {
        done({ pages: pending?.order?.length || 0, revision: pending?.revision, invalid: marker.result?.invalid === true });
      }, abort);
    });
  }

  async function assignOldJournal(notice, roles, trigger) {
    const owner = await ui().chooseJournalOwner({ roles, pages: notice.pages, trigger });
    if (!owner) return;
    const api = journal();
    try {
      await data.transaction(["characters", ...data.JOURNAL_STORES], "readwrite", (tx, done, abort) => {
        data.receive(tx.objectStore("characters").getKey(owner), role => {
          if (role === undefined) throw data.issue("conflict", "選擇的角色已變更。請重新選擇角色。");
          api.readFrom(tx, api.pendingOwner, pending => {
            if (pending.revision !== notice.revision || !pending.book.entries.length) {
              throw data.issue("conflict", "舊日誌已在另一個分頁變更。請重新確認分配對象。");
            }
            api.readFrom(tx, owner, current => {
              const merged = api.mergeBooks(current.book, pending.book).book;
              const bytes = data.bytes(merged);
              if (bytes > Math.max(data.LIMITS.journalBytes, current.bytes, pending.bytes)) {
                throw data.issue("capacity", "兩本合併後的容量超過單本上限。請選擇其他角色，或先匯出舊日誌。");
              }
              api.measureUsageIn(tx, total => {
                if (total - current.bytes - pending.bytes + bytes > Math.max(total, data.LIMITS.allJournalBytes)) {
                  throw data.issue("capacity", "分配後的日誌總容量超過上限。請先匯出舊日誌，或選擇其他角色。");
                }
                api.replaceIn(tx, owner, current.revision, merged, () => api.removeIn(tx, api.pendingOwner, done, abort),
                  abort, { skipCapacity: true });
              }, abort);
            }, abort);
          }, abort);
        }, abort);
      });
      data.publish("journal");
      globalScope.AppDialog.notify("舊冒險日誌已加入所選角色。", { tone: "success" });
    } catch (error) {
      await ui().showError({ title: "無法分配舊日誌", message: error.message, trigger });
    }
  }

  async function offerPendingJournal() {
    if (SHARE_MODE || !cards.getActive()) return;
    const wizard = byId("quick-build-wizard");
    if (wizard?.classList.contains("open")) {
      const observer = new MutationObserver(() => {
        if (wizard.classList.contains("open")) return;
        observer.disconnect();
        void offerPendingJournal();
      });
      observer.observe(wizard, { attributes: true, attributeFilter: ["class"] });
      return;
    }
    try {
      const [notice, records] = await Promise.all([journalNotice(), cards.list()]);
      if (!notice.pages || records.length !== 1 || records[0].id !== cards.getActive()?.id) return;
      const key = `twd20.pendingJournalOffer.${records[0].id}.${notice.revision}`;
      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
      } catch (_error) { /* The manual assignment remains available on the character home. */ }
      await assignOldJournal(notice, records.map(role => describe(role)), byId("utility-menu-toggle"));
    } catch (error) {
      console.warn("無法取得待分配的舊日誌", error);
    }
  }

  async function showHome({ focus = false } = {}) {
    home = true;
    const handlers = {
      onOpen: id => cards.navigate(id),
      onCreate: async ({ quick, trigger } = {}) => {
        try {
          const role = await cards.create({ ...blankCharacter(), "magic-item-acquire": true });
          data.publish("characters");
          cards.navigate(role.id, { quick });
        } catch (error) {
          await ui().showError({ title: "無法新增角色", message: error.message, trigger });
        }
      },
      onImport: chooseFile,
      onExport: chooseExport,
      onLibrary: trigger => user().openLibraryOverview(trigger),
      onRetry: () => location.reload()
    };
    ui().showHome({ ...handlers, loading: true });
    try {
      const [records, oldJournal, skippedAutosave] = await Promise.all([cards.list(), journalNotice(), cards.skippedLegacyAutosave()]);
      records.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      const characters = records.map(role => describe(role));
      const autosave = skippedAutosave ? readLegacyAutosave() : null;
      ui().showHome({ ...handlers, characters, focus, oldJournal,
        onExportOldCharacter: autosave && Object.values(autosave).some(value => value !== null)
          ? () => downloadLegacyAutosave(autosave) : undefined,
        onAssignJournal: trigger => assignOldJournal(oldJournal, characters, trigger),
        onExportOldJournal: trigger => oldJournal.pages
          ? backup().download("journal", { trigger, owner: journal().pendingOwner })
          : journal().downloadLegacyRaw(trigger)
      });
      void reportHomebrewUsage(records).catch(error => console.warn("無法判斷房規使用情況", error));
    } catch (_error) {
      ui().showHome({ ...handlers, error: true, focus });
    }
  }

  function setup() {
    if (bound) return;
    bound = true;
    backup().configure({
      validate: validateCharacterState, migrate: migrateCharacterState, flush: flushPendingAutosave,
      currentCharacter, chooseFile, describeCharacter: describe,
      afterImport(result, type, mode) {
        if (SHARE_MODE) {
          // 分享頁的修改不會存檔，另存後直接換到自己的那張。
          if (result.roles[0]) cards.navigate(result.roles[0].id);
          return;
        }
        trackFile(type, "import");
        if (mode === "replace" && type === "all" && cards.getActive()) cards.navigate(null);
        else if (type === "character") {
          const id = result.roles[0]?.id || result.existingRoleId;
          if (id && id !== cards.getActive()?.id) cards.navigate(id);
        }
      }
    });
    byId("import-json-file")?.addEventListener("change", event => {
      const field = event.target;
      const file = field.files?.[0];
      field.value = "";
      void backup().importFile(file, { trigger: fileTrigger });
    });
    byId("export-json-btn")?.addEventListener("click", () => void chooseExport(byId("utility-menu-toggle")));
    byId("switch-character-btn")?.addEventListener("click", async () => {
      if (await flushPendingAutosave()) cards.navigate(null);
    });
    byId("clear-storage-btn")?.addEventListener("click", async () => {
      if (SHARE_MODE || !cards.getActive()) return;
      const trigger = byId("utility-menu-toggle");
      try {
        const role = cards.getActive();
        const revision = await data.transaction(["journalMeta"], "readonly", (tx, done, abort) => {
          data.receive(tx.objectStore("journalMeta").get(role.id), meta => done(meta?.revision ?? 0), abort);
        });
        const confirmed = await ui().confirmCharacterDeletion({ name: nameOf(collectStateObject()), trigger,
          onBackup: control => backup().download("character", { trigger: control }) });
        if (!confirmed) return;
        if (!await flushPendingAutosave()) return;
        cancelPendingAutosaveForClear();
        await cards.removeActive(revision);
        data.publish("characters");
        data.publish("journal");
        cards.navigate(null);
      } catch (error) {
        autosaveClearing = false;
        await ui().showError({ title: "無法刪除角色", message: error.message, trigger });
      }
    });
    byId("save-shared-character-btn")?.addEventListener("click", async event => {
      const trigger = event.currentTarget;
      if (!SHARE_MODE || trigger.disabled) return;
      trigger.disabled = true;
      try {
        await cards.initialize(prepareLegacy);
        const { role, library, book } = await currentCharacter();
        const works = user().getBackupDependencies(role.state, library, { settings: role.settings }) ||
          user().normalizeLibrary({ version: user().VERSION });
        await backup().importData({ format: "twd20-backup", version: 2, type: "character", character: role,
          library: works, ...(book ? { journal: book } : {}) },
          { trigger, fromShare: true });
      } catch (error) {
        const needsRecovery = error.code === "legacy-autosave";
        await ui().showError({ title: "無法另存角色", trigger,
          message: needsRecovery ? `${error.message}請先回到選角頁面處理，再開啟此分享連結。`
            : error.newerCharacterState ? NEWER_CHARACTER_STATE_HINT : error.message,
          actionLabel: needsRecovery ? "回選角頁面" : undefined,
          onAction: needsRecovery ? () => cards.navigate(null) : undefined });
      } finally {
        trigger.disabled = false;
      }
    });
    data.subscribe(topic => {
      if (home && !SHARE_MODE && ["characters", "library", "journal"].includes(topic)) void showHome();
    });
  }

  async function start({ acceptedAutosave } = {}) {
    setup();
    let role;
    try {
      // 空間滿等原因補不回來時照常開卡，備份留著。
      await cards.restoreExitCopies().catch(error => console.warn("無法補回離開頁面前的備份：", error));
      await cards.initialize(() => prepareLegacy({ acceptedAutosave }));
      const id = cards.getRoute();
      role = id ? await cards.get(id) : null;
      cards.openRecord(role, { schedule: scheduleSaveAllFields });
      globalScope.dispatchEvent(new Event("workspace:character-scope"));
      await user().useWorkspace({ onRemoval: confirmWorkRemoval });
      autosaveRestoreBlocked = false;
      if (!role) {
        await showHome({ focus: true });
        return true;
      }
      const state = migrateCharacterState(validateCharacterState(role.state));
      autosaveSuspended = true;
      try {
        applyStateObject(state);
        const tab = role.settings?.activeTab || "basic";
        if (byId("tab-" + tab)?.classList.contains("tab-content")) showTab(tab, null, { activateSheet: false, persist: false });
      }
      finally { autosaveSuspended = false; }
      home = false;
      ui().hideHome();
      document.dispatchEvent(new Event("workspace:character-ready"));
      return true;
    } catch (error) {
      autosaveRestoreBlocked = true;
      home = true;
      const damagedAutosave = error?.code === "legacy-autosave" ? error.autosave : null;
      const message = damagedAutosave ? `${error.message}原始資料已保留。繼續後可匯入備份或建立新角色。`
        : error?.journalBlocked ? error.message : error?.newerCharacterState ? NEWER_CHARACTER_STATE_HINT :
        role ? "這張角色卡的資料無法讀取。原存檔已保留。" : true;
      const oldJournalRaw = !role && globalScope.dndStorage.raw.getItem("dnd.adventureJournal.v1");
      ui().showHome({ error: message, onBack: role ? () => cards.navigate(null) : undefined,
        onContinue: damagedAutosave ? async trigger => {
          trigger.disabled = true;
          if (await start({ acceptedAutosave: damagedAutosave })) await resumeLegacyImport();
        } : undefined,
        onExportOldCharacter: damagedAutosave ? () => downloadLegacyAutosave(damagedAutosave) : undefined,
        onExportOldJournal: oldJournalRaw ? trigger => journal().downloadLegacyRaw(trigger) : undefined });
      if (!damagedAutosave) console.warn("本機角色資料載入失敗", error);
    }
  }

  function setupShare(attachments) {
    sharedAttachments = attachments;
    setup();
    globalScope.TabletopAvatar.showShared(attachments.avatar);
    const button = byId("save-shared-character-btn");
    if (button) button.hidden = false;
    const journalButton = byId("adventure-journal-btn");
    if (journalButton) {
      journalButton.hidden = !attachments.journal;
      journalButton.title = "查看分享的冒險日誌";
    }
  }

  async function resumeLegacyImport() {
    if (SHARE_MODE || !cards.ready()) return;
    let staged;
    try { staged = JSON.parse(sessionStorage.getItem(PENDING_JSON_IMPORT_KEY)); }
    catch (_error) { return; }
    if (!staged?.data || typeof staged.id !== "string") return;
    const completed = globalScope.dndStorage.raw.getItem(COMPLETED_JSON_IMPORT_KEY);
    if (completed === staged.id || completed === "canceled:" + staged.id) {
      sessionStorage.removeItem(PENDING_JSON_IMPORT_KEY);
      return;
    }
    if (await backup().importData(staged.data, { fileName: "先前選擇的角色備份" })) {
      sessionStorage.removeItem(PENDING_JSON_IMPORT_KEY);
    }
  }

  // 衝突時停止存檔。只是有較新的存檔時照常可用，之後改了內容才會變成衝突。
  const UPDATE_NOTICES = {
    conflict: {
      title: "另一個分頁已儲存這張角色卡。",
      text: "這個分頁的修改尚未儲存。載入最新存檔會捨棄這個分頁的修改。你可以先用「匯出 JSON → 角色備份」備份。"
    },
    newer: {
      title: "這張角色卡有較新的存檔。",
      text: "你在別的分頁改過這張角色卡。這裡有開著的視窗或正在輸入，所以沒有自動更新。"
    }
  };
  let updateNotice = "";

  function showUpdateNotice(kind) {
    const bar = byId("tab-lock-bar");
    if (!bar || updateNotice === kind || updateNotice === "conflict") return;
    const button = byId("tab-lock-primary");
    if (!updateNotice) button.addEventListener("click", () => void loadLatestSave(button));
    updateNotice = kind;
    byId("tab-lock-bar-title").textContent = UPDATE_NOTICES[kind].title;
    byId("tab-lock-bar-text").textContent = UPDATE_NOTICES[kind].text;
    button.textContent = "載入最新存檔";
    bar.hidden = false;
  }

  async function loadLatestSave(trigger) {
    if (updateNotice === "newer") { await followNewerSave("resume"); return; }
    const confirmed = await globalScope.AppDialog.requestDecision({
      title: "載入最新存檔", message: "載入最新存檔會捨棄這個分頁的修改。",
      cancelLabel: "繼續編輯（暫不儲存）", confirmLabel: "載入最新存檔", trigger
    });
    if (confirmed) { cancelPendingAutosaveForClear(); location.reload(); }
  }

  const showConflict = () => showUpdateNotice("conflict");
  const showNewerSave = () => showUpdateNotice("newer");

  globalScope.WorkspaceApp = Object.freeze({ start, setupShare, showConflict, showNewerSave, resumeLegacyImport, chooseExport,
    offerPendingJournal, getSharedJournal: () => sharedAttachments.journal });
})(window);
