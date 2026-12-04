(function (globalScope) {
  "use strict";

  const db = globalScope.Twd20Data;
  const STORE = "characters";
  const ROUTE = "character";
  const LEGACY_MIGRATION = "legacy-character-imported";
  const SETTINGS = Object.freeze([
    "activeTab", "dnd.quickBuildDraft.v1", "dnd.tabletopActionPreferences.v1",
    "dnd.tabletopAvatar.v1", "dnd.tabletopAvatarVisible.v1",
    "dnd.pointBuyLastApplied.v1", "dnd.abilityRollLast.v1",
    "dnd.spellManagementMemories.v1", "dnd.spellManagementBackup.v1", "dnd.classOptionMemories.v1"
  ]);
  const scopedKeys = new Set(SETTINGS);
  let active = null;
  let settings = {};
  let saveQueue = Promise.resolve();
  let initialization;
  let started = false;

  const createRecord = (state, fields = {}, { id = db.id(), updatedAt = Date.now() } = {}) => ({
    id, updatedAt, revision: db.id(), state, settings: fields
  });

  function captureSettings() {
    const before = { ...settings };
    return () => { settings = before; };
  }

  function initialize(prepare) {
    if (initialization) return initialization;
    initialization = db.transaction([STORE, ...db.LIBRARY_STORES], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore("settings");
      db.receive(store.get(LEGACY_MIGRATION), completed => {
        if (completed) { done(null); return; }
        db.readLibraryFrom(tx, library => {
          const migration = prepare();
          if (library.value === null && migration.library !== null) db.writeLibraryIn(tx, library, migration.library);
          if (migration.state) {
            const record = createRecord(migration.state, migration.settings);
            tx.objectStore(STORE).add(record);
          }
          store.put(true, LEGACY_MIGRATION);
          done(migration);
        }, abort);
      }, abort);
    }).then(result => {
      started = true;
      return result;
    }).catch(error => {
      initialization = null;
      throw error;
    });
    return initialization;
  }

  const ready = () => started;
  const getActive = () => active;
  const getRoute = () => new URL(location.href).searchParams.get(ROUTE);
  const list = () => db.transaction([STORE], "readonly", (tx, done, abort) =>
    db.receive(tx.objectStore(STORE).getAll(), done, abort));
  const get = id => db.transaction([STORE], "readonly", (tx, done, abort) =>
    db.receive(tx.objectStore(STORE).get(id), done, abort));

  function navigate(id, { quick = false } = {}) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.delete("quickCharacter");
    if (id) url.searchParams.set(ROUTE, id);
    else url.searchParams.delete(ROUTE);
    if (quick) url.searchParams.set("quickCharacter", "1");
    location.assign(url.href);
  }

  function consumeQuickStart() {
    const url = new URL(location.href);
    if (url.searchParams.get("quickCharacter") !== "1") return false;
    url.searchParams.delete("quickCharacter");
    history.replaceState(history.state, "", url.href);
    return true;
  }

  function openRecord(record, { schedule } = {}) {
    active = record;
    settings = { ...record?.settings };
    globalScope.dndStorage.setCharacterScope?.({
      read(key) {
        return scopedKeys.has(key) ? settings[key] ?? null : undefined;
      },
      write(key, value) {
        if (!scopedKeys.has(key)) return undefined;
        if (!active) return false;
        if ((settings[key] ?? null) === value) return true;
        if (value === null) delete settings[key];
        else settings[key] = value;
        schedule?.();
        return true;
      }
    });
  }

  function create(state) {
    return db.transaction([STORE], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore(STORE);
      db.receive(store.count(), count => {
        if (count >= db.LIMITS.characters) throw db.issue("capacity", "這台裝置的角色卡已達 32 張。");
        const record = createRecord(state);
        store.add(record);
        done(record);
      }, abort);
    });
  }

  function editRecord(id, expected, update) {
    return db.transaction([STORE], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore(STORE);
      db.receive(store.get(id), current => {
        if (!current || current.revision !== expected) throw db.issue("conflict", "這張角色卡已在其他分頁變更。");
        const next = update(current);
        if (next) store.put(next);
        else store.delete(id);
        done(next);
      }, abort);
    });
  }

  function save(state) {
    if (!active) return Promise.reject(db.issue("storage", "沒有已開啟的角色卡。"));
    const target = active.id;
    const fields = { ...settings };
    const request = saveQueue.catch(() => {}).then(async () => {
      if (active?.id !== target) throw db.issue("conflict", "已切換到另一張角色卡。");
      if (JSON.stringify(active.state) === JSON.stringify(state) && JSON.stringify(active.settings) === JSON.stringify(fields)) return active;
      active = await editRecord(target, active.revision, () => createRecord(state, fields, { id: target }));
      return active;
    });
    saveQueue = request;
    return request;
  }

  async function removeActive() {
    if (!active) return;
    await saveQueue.catch(() => {});
    await editRecord(active.id, active.revision, () => null);
    active = null;
  }

  globalScope.WorkspaceCharacters = Object.freeze({
    SETTINGS, initialize, ready, getRoute, getActive, createRecord, captureSettings, openRecord,
    list, get, create, save, removeActive, navigate, consumeQuickStart
  });
})(window);
