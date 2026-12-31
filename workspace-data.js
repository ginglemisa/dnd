/* Local workspace persistence. A transaction resolves only after IndexedDB commits. */
(function (globalScope) {
  "use strict";

  const DATABASE = "twd20-workspace";
  const LIBRARY_STORES = Object.freeze(["settings", "works"]);
  const JOURNAL_STORES = Object.freeze(["journalMeta", "journalPages"]);
  const JOURNAL_KIND = "twd20-adventure-journal";
  const PENDING_JOURNAL_OWNER = "\u0000pending-journal";
  const JOURNAL_COPIED_KEY = "workspace-journal-copied";
  const JOURNAL_INVALID_KEY = "workspace-journal-invalid-source";
  const LIMITS = Object.freeze({
    characters: 32,
    characterBytes: 2 * 1024 * 1024,
    libraryBytes: 16 * 1024 * 1024,
    journalBytes: 8 * 1024 * 1024,
    allJournalBytes: 24 * 1024 * 1024,
    backupBytes: 160 * 1024 * 1024
  });
  const encoder = new TextEncoder();
  const topics = new Set();
  let connection;
  let channel;

  function deliver(topic) {
    topics.forEach(callback => callback(topic));
  }

  function notifyChannel() {
    if (!channel && typeof BroadcastChannel === "function") {
      channel = new BroadcastChannel(DATABASE);
      channel.onmessage = event => { if (typeof event.data === "string") deliver(event.data); };
    }
    return channel;
  }

  function announce(topic) {
    notifyChannel()?.postMessage(topic);
  }

  function publish(topic) {
    deliver(topic);
    announce(topic);
  }

  function subscribe(callback) {
    notifyChannel();
    topics.add(callback);
    return () => topics.delete(callback);
  }

  function issue(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function upgradeJournals(tx) {
    const metadata = tx.objectStore("journalMeta");
    const pages = tx.objectStore("journalPages");
    const settings = tx.objectStore("settings");
    const oldMeta = metadata.get("main");
    receive(pages.getAll(), records => {
      const original = oldMeta.result;
      if (original === undefined && !records.length) return;
      const byId = new Map(records.map(record => [record.id, record]));
      let book;
      if (Array.isArray(original?.order) && original.order.length === byId.size
        && new Set(original.order).size === byId.size && original.order.every(id => byId.get(id)?.entry?.id === id)) {
        const incoming = { kind: JOURNAL_KIND, version: 1, entries: original.order.map(id => byId.get(id).entry) };
        try { book = globalScope.AdventureJournal?.validate(incoming) || incoming; } catch (_invalid) { /* Archive below. */ }
      }
      if (!book) settings.put({ meta: original, pages: records }, JOURNAL_INVALID_KEY);
      settings.put(true, JOURNAL_COPIED_KEY);
      pages.clear();
      metadata.delete("main");
      if (!book?.entries.length) return;
      const owner = PENDING_JOURNAL_OWNER;
      const revision = Number.isSafeInteger(original.revision) && original.revision >= 1 ? original.revision : 1;
      metadata.put({ owner, order: original.order, revision, generation: original.generation ?? id(), bytes: bytes(book) }, owner);
      book.entries.forEach(entry => {
        const previous = byId.get(entry.id).revision;
        const pageRevision = Number.isSafeInteger(previous) && previous >= 1 && previous <= revision ? previous : revision;
        pages.add({ id: [owner, entry.id], owner, revision: pageRevision, entry });
      });
    }, () => tx.abort());
  }

  function open() {
    if (connection) return connection;
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 2);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(issue("blocked", "請關閉其他開著 twD20 的分頁，再重新整理。"));
      };
      request.onupgradeneeded = event => {
        if (blocked) { request.transaction.abort(); return; }
        const db = request.result;
        const tx = request.transaction;
        if (event.oldVersion === 0) {
          db.createObjectStore("characters", { keyPath: "id" });
          db.createObjectStore("settings");
          db.createObjectStore("works", { keyPath: "key" });
          db.createObjectStore("journalMeta");
          db.createObjectStore("journalPages", { keyPath: "id" });
        }
        tx.objectStore("journalMeta").createIndex("bytes", "bytes");
        tx.objectStore("journalPages").createIndex("owner", "owner");
        if (event.oldVersion === 1) upgradeJournals(tx);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => { connection = null; db.close(); };
        db.onclose = () => { connection = null; };
        resolve(db);
      };
    }).catch(error => {
      connection = null;
      throw error;
    });
    return connection;
  }

  async function transaction(stores, mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      let failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || issue("storage", "資料無法儲存。"));
      const abort = error => {
        failure = error;
        try { tx.abort(); } catch (_error) { reject(failure); }
      };
      try { operation(tx, value => { result = value; }, abort); }
      catch (error) { abort(error); }
    });
  }

  function receive(request, callback, abort) {
    request.onsuccess = () => {
      try { callback(request.result); }
      catch (error) { abort(error); }
    };
  }

  function readLibraryFrom(tx, done, abort) {
    const metadata = tx.objectStore("settings").get("library");
    receive(metadata, record => {
      if (!record?.kinds) {
        done({ revision: record?.revision ?? null, value: record?.raw ?? null, works: [] });
        return;
      }
      receive(tx.objectStore("works").getAll(), works => {
        const value = { ...record.fields, ...Object.fromEntries(record.kinds.map(kind => [kind, []])) };
        works.sort((a, b) => a.order - b.order).forEach(work => {
          if (Object.hasOwn(value, work.kind)) value[work.kind].push(work.value);
        });
        done({ revision: record.revision, value, works });
      }, abort);
    }, abort);
  }

  function writeLibraryIn(tx, previous, value) {
    const store = tx.objectStore("works");
    const settings = tx.objectStore("settings");
    const revision = id();
    if (typeof value === "string") {
      store.clear();
      settings.put({ revision, raw: value }, "library");
      return revision;
    }
    const kinds = globalScope.UserContent.libraryKinds(value);
    const fields = Object.fromEntries(Object.entries(value).filter(([key]) => !kinds.includes(key)));
    const before = new Map(previous.works.map(row => [row.key, row]));
    for (const kind of kinds) {
      value[kind].forEach((work, order) => {
        const workId = work.id || work.spellId;
        let key = JSON.stringify([kind, workId || null]);
        if (!globalScope.UserContent.KINDS.includes(kind)) key = JSON.stringify([kind, workId || null, order]);
        const old = before.get(key);
        if (!old || old.order !== order || JSON.stringify(old.value) !== JSON.stringify(work)) {
          store.put({ key, kind, order, value: work });
        }
        before.delete(key);
      });
    }
    before.forEach(row => store.delete(row.key));
    settings.put({ revision, kinds, fields }, "library");
    return revision;
  }

  const readLibrary = () => transaction(LIBRARY_STORES, "readonly", readLibraryFrom);
  function changeLibrary(update) {
    return transaction(LIBRARY_STORES, "readwrite", (tx, done, abort) => {
      readLibraryFrom(tx, current => {
        const result = update(current);
        if (!result.next) { done(result); return; }
        const revision = writeLibraryIn(tx, current, result.next);
        done({ ...result, revision });
      }, abort);
    });
  }

  function id() {
    if (typeof globalScope.crypto?.randomUUID === "function") return globalScope.crypto.randomUUID();
    return Array.from(globalScope.crypto.getRandomValues(new Uint8Array(16)), byte =>
      byte.toString(16).padStart(2, "0")).join("");
  }

  const bytes = value => encoder.encode(typeof value === "string" ? value : JSON.stringify(value)).byteLength;

  globalScope.Twd20Data = Object.freeze({
    DATABASE, LIMITS, LIBRARY_STORES, JOURNAL_STORES, JOURNAL_KIND, PENDING_JOURNAL_OWNER,
    JOURNAL_COPIED_KEY, JOURNAL_INVALID_KEY, open, transaction, receive,
    readLibraryFrom, writeLibraryIn, readLibrary, changeLibrary, announce, publish, subscribe, id, bytes, issue
  });
})(window);
