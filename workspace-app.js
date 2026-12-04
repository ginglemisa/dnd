(function (globalScope) {
  "use strict";

  const data = globalScope.Twd20Data;
  const cards = globalScope.WorkspaceCharacters;
  const ui = () => globalScope.WorkspaceUI;
  const backup = () => globalScope.WorkspaceBackup;
  let home = false;
  let bound = false;
  let fileTrigger;

  const user = () => globalScope.UserContent;
  const byId = id => document.getElementById(id);
  const own = (object, key) => Object.hasOwn(object, key);
  const nameOf = state => (typeof state?.characterName === "string" && state.characterName.trim()) || "未命名角色";
  const blankCharacter = () => ({
    __saveVersion: CHARACTER_STATE_VERSION,
    __spellManagement: { version: 2, manual: false, entries: [] }
  });

  function prepareLegacy() {
    const raw = globalScope.dndStorage.raw;
    const oldSave = raw.getItem(PROTECTED_AUTO_SAVE_KEY) ?? raw.getItem(AUTO_SAVE_KEY);
    const libraryRaw = raw.getItem(USER_CONTENT_LIBRARY_KEY);
    let library = libraryRaw === null ? user().normalizeLibrary({ version: user().VERSION }) : null;
    if (libraryRaw !== null) {
      try { library = user().normalizeLibrary(JSON.parse(libraryRaw)); } catch (_error) { /* Preserve unreadable bytes. */ }
    }

    const settings = Object.fromEntries(cards.SETTINGS.flatMap(key => {
      const value = raw.getItem(key);
      return value === null ? [] : [[key, value]];
    }));
    let state = null;

    function merge(works) {
      if (!library) throw data.issue("storage", "有舊角色需要的房規無法搬遷。舊存檔已保留。");
      const result = user().planMerge(library, works, { limits: "keep" });
      if (!result.ok) throw data.issue("capacity", "有舊角色需要的房規無法搬遷。舊存檔已保留。");
      library = result.library;
      return [...(result.renamed || []), ...(result.referenceRemaps || [])];
    }

    if (oldSave !== null) {
      const parsed = validateCharacterState(JSON.parse(oldSave));
      const { __userContent: works, __tabletopAvatar: avatar, __tabletopActionPreferences: preferences, ...fields } = migrateCharacterState(parsed);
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
    if (!state && Object.keys(settings).some(key => key !== "activeTab")) state = blankCharacter();
    if (state) {
      validateCharacterState(state);
      assertCharacterJsonSize(JSON.stringify(state));
    }
    return { state, library: library || libraryRaw, settings };
  }

  async function confirmWorkRemoval({ removed, current, revision }) {
    const affected = backup().affectedCharacters(await cards.list(), current, removed);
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
    const type = await ui().chooseExport({ hasCharacter: Boolean(cards.getActive()) || SHARE_MODE, shareMode: SHARE_MODE, trigger });
    if (type) await backup().download(type, { trigger });
  }

  async function currentCharacter() {
    if (!SHARE_MODE) await user().refreshWorkspace();
    const state = collectStateObject();
    if (SHARE_MODE) {
      const preferences = globalScope.TabletopMode?.getTabletopActionPreferences?.();
      const fields = preferences ? { [TABLETOP_ACTION_PREFERENCES_STORAGE_KEY]: JSON.stringify(preferences) } : {};
      return { role: cards.createRecord(state, fields), library: user().getExportState() };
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

  async function showHome({ focus = false } = {}) {
    home = true;
    const handlers = {
      onOpen: id => cards.navigate(id),
      onCreate: async ({ quick, trigger } = {}) => {
        try {
          const role = await cards.create(blankCharacter());
          data.publish("characters");
          cards.navigate(role.id, { quick });
        } catch (error) {
          await ui().showError({ title: "無法新增角色", message: error.message, trigger });
        }
      },
      onImport: chooseFile,
      onExport: chooseExport,
      onJournal: trigger => globalScope.AdventureJournal.open(trigger),
      onLibrary: trigger => user().openLibraryOverview(trigger),
      onRetry: () => location.reload()
    };
    ui().showHome({ ...handlers, loading: true });
    try {
      const records = await cards.list();
      records.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      ui().showHome({ ...handlers, characters: records.map(role => describe(role)), focus });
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
        if (SHARE_MODE) return;
        if (mode === "replace" && type === "all" && cards.getActive()) cards.navigate(null);
        else if (type === "character" && result.roles[0]) cards.navigate(result.roles[0].id);
      }
    });
    byId("import-json-file")?.addEventListener("change", event => {
      const field = event.target;
      const file = field.files?.[0];
      field.value = "";
      void backup().importFile(file, { trigger: fileTrigger });
    });
    byId("import-json-btn")?.addEventListener("click", event => chooseFile(event.currentTarget));
    byId("export-json-btn")?.addEventListener("click", event => void chooseExport(event.currentTarget));
    byId("switch-character-btn")?.addEventListener("click", async () => {
      if (await flushPendingAutosave()) cards.navigate(null);
    });
    byId("clear-storage-btn")?.addEventListener("click", async event => {
      if (SHARE_MODE || !cards.getActive()) return;
      const trigger = event.currentTarget;
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: "刪除這張角色卡？",
        message: "將從這台裝置移除「" + nameOf(collectStateObject()) + "」。共用自創房規和冒險日誌會保留。",
        cancelLabel: "取消", confirmLabel: "刪除角色卡", intent: "danger", trigger
      });
      if (!confirmed) return;
      try {
        cancelPendingAutosaveForClear();
        await cards.removeActive();
        data.publish("characters");
        cards.navigate(null);
      } catch (error) {
        autosaveClearing = false;
        await ui().showError({ title: "無法刪除角色卡", message: error.message, trigger });
      }
    });
    byId("save-shared-character-btn")?.addEventListener("click", async event => {
      const trigger = event.currentTarget;
      if (!SHARE_MODE || trigger.disabled) return;
      trigger.disabled = true;
      try {
        await cards.initialize(prepareLegacy);
        const { role, library } = await currentCharacter();
        const works = user().getBackupDependencies(role.state, library, { settings: role.settings }) ||
          user().normalizeLibrary({ version: user().VERSION });
        await backup().importData({ format: "twd20-backup", version: 1, type: "character", character: role, library: works },
          { trigger, fromShare: true });
      } catch (error) {
        await ui().showError({ title: "無法另存角色", message: error.message, trigger });
      } finally {
        trigger.disabled = false;
      }
    });
    data.subscribe(topic => {
      if (home && !SHARE_MODE && (topic === "characters" || topic === "library")) void showHome();
    });
  }

  async function start() {
    setup();
    let role;
    try {
      await cards.initialize(prepareLegacy);
      const id = cards.getRoute();
      role = id ? await cards.get(id) : null;
      cards.openRecord(role, { schedule: scheduleSaveAllFields });
      globalScope.dispatchEvent(new Event("workspace:character-scope"));
      await user().useWorkspace({ onRemoval: confirmWorkRemoval });
      if (!role) {
        await showHome({ focus: true });
        return;
      }
      const state = migrateCharacterState(validateCharacterState(role.state));
      autosaveSuspended = true;
      try {
        applyStateObject(state);
        const tab = role.settings?.activeTab || "basic";
        if (byId("tab-" + tab)?.classList.contains("tab-content")) showTab(tab, null, { activateSheet: false, persist: false });
      }
      finally { autosaveSuspended = false; }
      document.dispatchEvent(new Event("workspace:character-ready"));
    } catch (error) {
      autosaveRestoreBlocked = true;
      home = true;
      const message = error?.newerCharacterState ? NEWER_CHARACTER_STATE_HINT :
        role ? "這張角色卡的資料無法讀取。原存檔已保留。" : true;
      ui().showHome({ error: message, onBack: role ? () => cards.navigate(null) : undefined });
      console.warn("本機角色資料載入失敗", error);
    }
  }

  function setupShare() {
    setup();
    const button = byId("save-shared-character-btn");
    if (button) button.hidden = false;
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

  async function showConflict() {
    const bar = byId("tab-lock-bar");
    if (!bar || !bar.hidden) return;
    byId("tab-lock-bar-title").textContent = "另一個分頁已儲存這張角色卡。";
    byId("tab-lock-bar-text").textContent = "這個分頁的修改尚未儲存。載入最新存檔會捨棄這個分頁的修改。你可以先用「匯出 JSON → 純角色資料」備份。";
    const button = byId("tab-lock-primary");
    button.textContent = "載入最新存檔";
    button.addEventListener("click", async () => {
      const confirmed = await globalScope.AppDialog.requestDecision({
        title: "載入最新存檔", message: "載入最新存檔會捨棄這個分頁的修改。",
        cancelLabel: "繼續編輯（暫不儲存）", confirmLabel: "載入最新存檔", trigger: button
      });
      if (confirmed) { cancelPendingAutosaveForClear(); location.reload(); }
    });
    bar.hidden = false;
  }

  globalScope.WorkspaceApp = Object.freeze({ start, setupShare, showConflict, resumeLegacyImport, chooseExport });
})(window);
