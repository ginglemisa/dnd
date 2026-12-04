/* Local workspace persistence. A transaction resolves only after IndexedDB commits. */
(function (globalScope) {
  "use strict";

  const DATABASE = "twd20-workspace";
  const LIBRARY_STORES = Object.freeze(["settings", "works"]);
  const JOURNAL_STORES = Object.freeze(["journalMeta", "journalPages"]);
  const LIMITS = Object.freeze({
    characters: 32,
    characterBytes: 2 * 1024 * 1024,
    libraryBytes: 16 * 1024 * 1024,
    backupBytes: 128 * 1024 * 1024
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

  function publish(topic) {
    deliver(topic);
    notifyChannel()?.postMessage(topic);
  }

  function subscribe(callback) {
    notifyChannel();
    topics.add(callback);
    return () => topics.delete(callback);
  }

  function issue(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function open() {
    if (connection) return connection;
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(issue("blocked", "請關閉其他開著 twD20 的分頁，再重新整理。"));
      };
      request.onupgradeneeded = () => {
        if (blocked) { request.transaction.abort(); return; }
        const db = request.result;
        db.createObjectStore("characters", { keyPath: "id" });
        db.createObjectStore("settings");
        db.createObjectStore("works", { keyPath: "key" });
        db.createObjectStore("journalMeta");
        db.createObjectStore("journalPages", { keyPath: "id" });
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
    DATABASE, LIMITS, LIBRARY_STORES, JOURNAL_STORES, open, transaction, receive,
    readLibraryFrom, writeLibraryIn, readLibrary, changeLibrary, publish, subscribe, id, bytes, issue
  });
})(window);
