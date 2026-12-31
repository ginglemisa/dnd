(function (globalScope) {
  "use strict";

  const db = globalScope.Twd20Data;
  const STORE = "characters";
  const ROUTE = "character";
  const LEGACY_MIGRATION = "legacy-character-imported";
  const JOURNAL_MIGRATION = "character-journals-migrated";
  const MAGIC_DEFAULT_MIGRATION = "magic-item-default-202612";
  const PROMPT_MIGRATION = "class-prompt-per-character";
  const journal = () => globalScope.AdventureJournal;
  const LEGACY_SETTINGS = Object.freeze([
    "activeTab", "dnd.quickBuildDraft.v1", "dnd.tabletopActionPreferences.v1",
    "dnd.tabletopAvatar.v1", "dnd.tabletopAvatarVisible.v1",
    "dnd.pointBuyLastApplied.v1", "dnd.abilityRollLast.v1",
    "dnd.spellManagementMemories.v1", "dnd.spellManagementBackup.v1", "dnd.classOptionMemories.v1"
  ]);
  const SETTINGS = Object.freeze([...LEGACY_SETTINGS, FIELD_DETAILS_INTRO_SEEN_KEY, CLASS_FEATURE_PROMPT_DISABLED_KEY]);
  const scopedKeys = new Set(SETTINGS);
  // 上次停在哪一頁跟著角色存，但不算修改：不換版本，別的分頁不會因此存不進去。
  const TAB_KEY = "activeTab";
  const contentOf = fields => JSON.stringify({ ...fields, [TAB_KEY]: undefined });
  const sameContent = (a, b) => JSON.stringify(a.state) === JSON.stringify(b.state) && contentOf(a.settings) === contentOf(b.settings);
  let active = null;
  let settings = {};
  let saveQueue = Promise.resolve();
  // 離開頁面時資料庫可能來不及寫完，先同步寫進 localStorage 留一份，下次開啟再補回。
  // 每張角色一格。bases 是這份修改接在哪些版本之後，資料庫還停在其中一版才代表那次沒存到。
  const EXIT_COPY_PREFIX = "dnd.characterExitCopy.v1:";
  let pendingRevisions = [];
  let exitRevision = "";
  // Safari 會把離開的頁面連同寫到一半的存檔一起凍結，下一頁就一直等不到資料庫。
  // 已留備份時先中止寫入，回到這頁再重寫。沒回來就由下一頁補回備份。
  let writing = null;
  let writingTab = false;
  let interrupted = null;
  let frozen = null;
  let initialization;
  let started = false;

  const createRecord = (state, fields = {}, { id = db.id(), updatedAt = Date.now(), revision = db.id() } = {}) => ({
    id, updatedAt, revision, state, settings: fields
  });

  const exitCopyStorage = () => globalScope.dndStorage.raw;
  const dropExitCopy = id => exitCopyStorage().removeItem(EXIT_COPY_PREFIX + id);

  // 讀不懂或較新版本的備份不套用，也不刪除。
  function readExitCopy(id) {
    try {
      const copy = JSON.parse(exitCopyStorage().getItem(EXIT_COPY_PREFIX + id));
      if (copy?.id !== id || typeof copy.revision !== "string" || !Array.isArray(copy.bases)) return null;
      if (!copy.settings || typeof copy.settings !== "object" || Array.isArray(copy.settings)) return null;
      validateCharacterState(copy.state);
      return copy;
    } catch (_error) { return null; }
  }

  // 要在讀取或搬遷角色之前執行，否則資料庫的版本會先變動。
  async function restoreExitCopies() {
    if (globalScope.SHARE_MODE === true) return;
    const ids = await db.transaction([STORE], "readonly", (tx, done, abort) =>
      db.receive(tx.objectStore(STORE).getAllKeys(), done, abort));
    const copies = ids.map(readExitCopy).filter(Boolean);
    if (!copies.length) return;
    const restored = await db.transaction([STORE], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore(STORE);
      copies.forEach(copy => db.receive(store.get(copy.id), current => {
        if (!current || !copy.bases.includes(current.revision)) return;
        store.put(createRecord(copy.state, copy.settings, copy));
        done(true);
      }, abort));
    });
    copies.forEach(copy => dropExitCopy(copy.id));
    if (restored) db.publish("characters");
  }

  function captureSettings() {
    const before = { ...settings };
    return () => { settings = before; };
  }

  async function legacyJournalSource() {
    const readSource = await db.transaction(["settings"], "readonly", (tx, done, abort) => {
      const store = tx.objectStore("settings");
      const finished = store.get(JOURNAL_MIGRATION);
      const copied = store.get(db.JOURNAL_COPIED_KEY);
      db.receive(store.getKey(db.JOURNAL_INVALID_KEY), invalid => {
        done(!finished.result && (!copied.result || invalid !== undefined));
      }, abort);
    });
    return readSource ? journal().readLegacyForMigration() : null;
  }

  function migrateJournalIn(tx, source, done, abort) {
    const settings = tx.objectStore("settings");
    const api = journal();
    const pendingOwner = api.pendingOwner;
    const finish = () => {
      settings.put({ invalid: Boolean(source?.invalid) }, JOURNAL_MIGRATION);
      done();
    };
    db.receive(settings.get(JOURNAL_MIGRATION), migrated => {
      if (migrated) { done(); return; }
      db.receive(tx.objectStore(STORE).getAllKeys(), roles => {
        api.readFrom(tx, pendingOwner, pending => {
          const book = pending.book.entries.length ? pending.book : source?.book;
          if (!book?.entries.length) { finish(); return; }
          const owner = roles.length === 1 ? roles[0] : pendingOwner;
          if (owner === pendingOwner) {
            if (pending.book.entries.length) finish();
            else api.replaceIn(tx, owner, pending.revision, book, finish, abort, { skipCapacity: true });
            return;
          }
          api.readFrom(tx, owner, current => {
            const merged = api.mergeBooks(current.book, book).book;
            api.replaceIn(tx, owner, current.revision, merged, () => {
              api.removeIn(tx, pendingOwner, finish, abort);
            }, abort, { skipCapacity: true });
          }, abort);
        }, abort);
      }, abort);
    }, abort);
  }

  function initialize(prepare) {
    if (initialization) return initialization;
    initialization = legacyJournalSource().then(source => db.transaction([STORE, ...db.LIBRARY_STORES, ...db.JOURNAL_STORES], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore("settings");
      db.receive(store.get(LEGACY_MIGRATION), completed => {
        if (completed) { migrateJournalIn(tx, source, () => done(null), abort); return; }
        db.readLibraryFrom(tx, library => {
          const migration = prepare();
          if (library.value === null && migration.library !== null) db.writeLibraryIn(tx, library, migration.library);
          if (migration.state) tx.objectStore(STORE).add(createRecord(migration.state, migration.settings));
          store.put(migration.skippedAutosave ? { skippedAutosave: true } : true, LEGACY_MIGRATION);
          migrateJournalIn(tx, source, () => done(migration), abort);
        }, abort);
      }, abort);
    })).then(async result => {
      // 舊資料先搬進工作區，再用同一筆交易更新所有可讀角色並記錄完成；其他分頁的舊修訂不能覆寫。
      const changed = await db.transaction([STORE, "settings"], "readwrite", (tx, done, abort) => {
        const settingsStore = tx.objectStore("settings");
        const magic = settingsStore.get(MAGIC_DEFAULT_MIGRATION);
        db.receive(settingsStore.get(PROMPT_MIGRATION), migrated => {
          // 舊裝置偏好只套用到升級當下已存在的角色，不影響之後新增或匯入的角色。
          const disabled = !migrated && globalScope.dndStorage.raw.getItem(CLASS_FEATURE_PROMPT_DISABLED_KEY) === "true";
          if (!migrated) settingsStore.put(true, PROMPT_MIGRATION);
          if (magic.result && !disabled) { done(false); return; }
          const roles = tx.objectStore(STORE);
          db.receive(roles.getAll(), records => {
            let updated = false;
            records.forEach(record => {
              const enableMagic = !magic.result && record.state?.["magic-item-acquire"] !== true;
              const disablePrompt = disabled && record.settings && typeof record.settings === "object"
                && !Array.isArray(record.settings) && !Object.hasOwn(record.settings, CLASS_FEATURE_PROMPT_DISABLED_KEY);
              if (!enableMagic && !disablePrompt) return;
              const state = enableMagic ? { ...record.state, "magic-item-acquire": true } : record.state;
              const settings = disablePrompt ? { ...record.settings, [CLASS_FEATURE_PROMPT_DISABLED_KEY]: "true" } : record.settings;
              try { validateCharacterState(record.state); validateCharacterState(state); }
              catch (_error) { return; } // 不修改損壞或較新版本的角色。
              roles.put({ ...record, state, settings, revision: db.id() });
              updated = true;
            });
            if (!magic.result) settingsStore.put(true, MAGIC_DEFAULT_MIGRATION);
            done(updated);
          }, abort);
        }, abort);
      });
      if (changed) db.publish("characters");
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
  const skippedLegacyAutosave = () => db.transaction(["settings"], "readonly", (tx, done, abort) =>
    db.receive(tx.objectStore("settings").get(LEGACY_MIGRATION), migration => done(migration?.skippedAutosave === true), abort));

  function navigate(id, { quick = false } = {}) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.delete("quickCharacter");
    if (id) url.searchParams.set(ROUTE, id);
    else url.searchParams.delete(ROUTE);
    if (quick) url.searchParams.set("quickCharacter", "1");
    if (globalScope.SHARE_MODE === true && url.search === location.search) {
      // Clearing just the share hash needs a fresh page to restore local storage access.
      history.replaceState(null, "", url.href);
      location.reload();
    } else location.assign(url.href);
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
        if (key === TAB_KEY) saveTab();
        else schedule?.();
        return true;
      }
    });
  }

  function create(state) {
    return db.transaction([STORE], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore(STORE);
      db.receive(store.count(), count => {
        if (count >= db.LIMITS.characters) throw db.issue("capacity", "這台裝置的角色卡已達 32 張。");
        const record = createRecord(state, { [FIELD_DETAILS_INTRO_SEEN_KEY]: "0" });
        store.add(record);
        done(record);
      }, abort);
    });
  }

  // clean：沒有未存的修改。有修改卻沒留成備份時不能暫停，讓寫入盡量完成。
  function pauseSaves({ clean = false } = {}) {
    if (frozen || (!exitRevision && !clean)) return;
    let resume;
    const promise = new Promise(resolve => { resume = resolve; });
    frozen = { promise, resume };
    if (!writing || (!exitRevision && !writingTab)) return;
    interrupted = writing;
    try { writing.abort(); } catch (_error) { /* 已經寫完，照常結束。 */ }
  }

  function resumeSaves() {
    frozen?.resume();
    frozen = null;
  }

  // 只改資料庫目前那筆的頁籤，不用這一頁可能已過時的角色資料。沒存到只是少記一次，不必提示。
  function saveTab() {
    const target = active.id;
    saveQueue = saveQueue.catch(() => {}).then(() => {
      if (active?.id !== target) return;
      const tab = settings[TAB_KEY];
      return writeRecord(tx => editTab(target, tab, tx), true);
    }).catch(error => console.warn("沒記住目前的頁籤：", error));
  }

  function editTab(id, tab, started) {
    return db.transaction([STORE], "readwrite", (tx, done, abort) => {
      started(tx);
      const store = tx.objectStore(STORE);
      db.receive(store.get(id), current => {
        if (!current || current.settings?.[TAB_KEY] === tab) return;
        const next = { ...current.settings, [TAB_KEY]: tab };
        if (tab === undefined) delete next[TAB_KEY];
        store.put({ ...current, settings: next });
      }, abort);
    });
  }

  async function writeRecord(write, tabOnly = false) {
    for (;;) {
      if (frozen) await frozen.promise;
      let current;
      try { return await write(tx => { current = writing = tx; writingTab = tabOnly; }); }
      catch (error) { if (!current || interrupted !== current) throw error; }
      finally { if (writing === current) writing = null; }
      interrupted = null;
    }
  }

  function editRecord(id, expected, next, started) {
    return db.transaction([STORE], "readwrite", (tx, done, abort) => {
      started(tx);
      const store = tx.objectStore(STORE);
      db.receive(store.get(id), current => {
        // 另一個分頁可能已替這個分頁補回離開時的備份，內容相同，不算衝突。
        if (current && (current.revision === expected || current.revision === exitRevision)) {
          store.put(next);
          done(next);
          return;
        }
        // 兩頁各自存了相同的內容（例如開頁時補上的預設值），沿用已存的那筆。
        if (!current || !sameContent(current, next)) throw db.issue("conflict", "這張角色卡已在其他分頁變更。");
        done(current);
      }, abort);
    });
  }

  function save(state, { leaving = false } = {}) {
    if (!active) return Promise.reject(db.issue("storage", "沒有已開啟的角色卡。"));
    const target = active.id;
    const fields = { ...settings };
    const revision = db.id();
    if (leaving) {
      const copy = { ...createRecord(state, fields, { id: target, revision }), bases: [active.revision, ...pendingRevisions] };
      if (exitCopyStorage().setItem(EXIT_COPY_PREFIX + target, JSON.stringify(copy))) exitRevision = revision;
    }
    pendingRevisions.push(revision);
    const request = saveQueue.catch(() => {}).then(async () => {
      if (active?.id !== target) throw db.issue("conflict", "已切換到另一張角色卡。");
      if (sameContent(active, { state, settings: fields })) return active;
      active = await writeRecord(started => editRecord(target, active.revision, createRecord(state, fields, { id: target, revision }), started));
      // 只告訴開著這張角色的其他分頁，選角頁不必跟著每次存檔重畫。
      if (active.revision === revision) db.announce(`character:${target}`);
      return active;
    }).finally(() => { pendingRevisions = pendingRevisions.filter(item => item !== revision); }).then(record => {
      // 資料庫已有這份或更新的內容，備份用不到了。
      if (exitRevision && !pendingRevisions.includes(exitRevision)) {
        dropExitCopy(target);
        exitRevision = "";
      }
      return record;
    });
    saveQueue = request;
    return request;
  }

  // 畫面上的角色是不是資料庫目前的版本。角色已刪除時不是。
  async function isLatest() {
    await saveQueue.catch(() => {});
    if (!active) return false;
    const current = await get(active.id);
    // 另一頁替這一頁補回離開時的備份，內容相同。
    return Boolean(current) && (current.revision === active.revision || current.revision === exitRevision);
  }

  async function removeActive(expectedJournalRevision) {
    if (!active) return;
    const id = active.id;
    await saveQueue.catch(() => {});
    const revision = active.revision;
    await db.transaction([STORE, ...db.JOURNAL_STORES], "readwrite", (tx, done, abort) => {
      const store = tx.objectStore(STORE);
      db.receive(store.get(id), current => {
        if (!current || current.revision !== revision) throw db.issue("conflict", "這張角色卡已在其他分頁變更。請重新開啟後再試。");
        journal().readFrom(tx, id, book => {
          if (book.revision !== expectedJournalRevision) throw db.issue("conflict", "這張角色卡的冒險日誌已更新。請重新確認後再刪除。");
          journal().removeIn(tx, id, () => { store.delete(id); done(); }, abort);
        }, abort);
      }, abort);
    });
    dropExitCopy(id);
    active = null;
  }

  globalScope.WorkspaceCharacters = Object.freeze({
    SETTINGS, LEGACY_SETTINGS, JOURNAL_MIGRATION, initialize, restoreExitCopies, ready, getRoute, getActive, createRecord, captureSettings, openRecord, skippedLegacyAutosave,
    list, get, create, save, pauseSaves, resumeSaves, isLatest, removeActive, navigate, consumeQuickStart
  });
})(window);
