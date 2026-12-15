(function (globalScope) {
  "use strict";

  const db = globalScope.Twd20Data;
  const characters = globalScope.WorkspaceCharacters;
  const FORMAT = "twd20-backup";
  const VERSION = 2;
  const actionPreferencesKey = "dnd.tabletopActionPreferences.v1";
  const scopes = {
    character: ["characters", "library", "journal"], library: ["characters", "library"],
    journal: ["journal"], all: ["characters", "library", "journal"]
  };
  const suffix = { character: "角色", library: "自創房規", journal: "冒險日誌", all: "全部備份" };
  const user = () => globalScope.UserContent;
  const journal = () => globalScope.AdventureJournal;
  let hooks;

  const stateName = state => state?.characterName?.trim() || "未命名角色";
  const miB = bytes => (bytes / (1024 * 1024)).toFixed(2) + " MiB";
  const quotas = error => error?.name === "QuotaExceededError";
  const settingsLimit = 1536 * 1024;
  const emptyBook = () => ({ kind: "twd20-adventure-journal", version: 1, entries: [] });
  const pendingOwner = () => journal().pendingOwner;
  const journalRecord = book => ({ book, bytes: book.entries.length ? db.bytes(book) : 0 });
  const readBook = value => journalRecord(journal().validate(value));

  function validateSettings(settings) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
      Object.entries(settings).some(([key, value]) => !characters.SETTINGS.includes(key) || typeof value !== "string") ||
      db.bytes(settings) > settingsLimit) throw new Error("角色的圖片或設定格式不正確，或超過容量。");
    const avatar = settings["dnd.tabletopAvatar.v1"];
    if (avatar !== undefined) hooks.validate({ __tabletopAvatar: avatar });
    const preferences = settings[actionPreferencesKey];
    if (preferences !== undefined) {
      let parsed;
      try { parsed = JSON.parse(preferences); }
      catch (_error) { throw new Error("角色 settings 裡的跑團按鈕設定無法解析，請重新匯出角色備份。"); }
      hooks.validate({ __tabletopActionPreferences: parsed });
    }
    return settings;
  }

  function normalizeRole(record, library) {
    const { id, updatedAt, state: original, settings = {} } = record || {};
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
      !Number.isSafeInteger(updatedAt) || updatedAt < 0 || updatedAt > 8640000000000000 ||
      !original || typeof original !== "object" || Array.isArray(original) || Object.hasOwn(original, "__userContent")) {
      throw new Error("角色卡備份的格式不正確。");
    }
    if (db.bytes(original) > db.LIMITS.characterBytes) throw new Error("有角色卡超過 2 MiB。");
    const state = hooks.migrate(hooks.validate(original, { library }));
    if (db.bytes(state) > db.LIMITS.characterBytes) throw new Error("有角色卡轉換後超過 2 MiB。");
    return { id, updatedAt, state, settings: validateSettings(settings) };
  }

  // 只顯示驗證器提供的位置和原因。多個欄位需要同一種修正時，一起列出。
  function libraryProblem(value, root, inspected) {
    const at = path => [root, path].filter(Boolean).join(".");
    const version = at("version");
    if (inspected.status === "newer") return `自創房規資料庫來自較新版本的網站（${version}）。請改用最新版網站或離線檔讀取。`;
    const title = "自創房規資料庫的格式不正確。\n";
    if (!value || typeof value !== "object" || Array.isArray(value)) return title + `請在 ${root} 放入包含 version 和作品清單的物件 { }。`;
    if (!Number.isInteger(value.version) || value.version < 1) {
      return title + `${version} 應為正整數。請核對原始房規版本，或重新匯出備份。`;
    }
    const groups = new Map();
    for (const { field, message } of inspected.issues || []) {
      if (!groups.has(message)) groups.set(message, []);
      if (field) groups.get(message).push(field);
    }
    const path = at(inspected.path);
    const location = path ? `請檢查 ${path}` : "請檢查房規資料庫";
    if (!groups.size) return title + location + " 的欄位、數值和容量限制。可對照本站匯出的同類備份。";
    return title + location + "\n\n" + [...groups].map(([message, fields]) =>
      fields.length ? `• ${fields.join("、")}\n${message}` : message).join("\n");
  }

  function readLibrary(value, root = "library") {
    const inspected = user().inspectLibrary(value);
    if (!inspected.library) throw new Error(libraryProblem(value, root, inspected));
    if (db.bytes(inspected.library) > db.LIMITS.libraryBytes) {
      throw db.issue("capacity", "檔案中的自創房規超過 " + miB(db.LIMITS.libraryBytes) + "。");
    }
    return inspected.library;
  }

  const emptyLibrary = () => user().normalizeLibrary({ version: user().VERSION });

  function fromLegacyCharacter(value) {
    const { __userContent: original, ...core } = value;
    const legacyWorks = original === undefined ? undefined : readLibrary(original, "__userContent");
    hooks.validate(core, { library: legacyWorks });
    const moved = hooks.migrate(legacyWorks === undefined ? core : { ...core, __userContent: legacyWorks });
    const { __userContent: works, __tabletopAvatar: avatar, __tabletopActionPreferences: preferences, ...state } = moved;
    const settings = {};
    if (avatar !== undefined) settings["dnd.tabletopAvatar.v1"] = avatar;
    if (preferences !== undefined) settings[actionPreferencesKey] = JSON.stringify(preferences);
    const library = works === undefined ? null : readLibrary(works, "__userContent");
    return { type: "character", roles: [normalizeRole(characters.createRecord(state, settings), library)], library, journals: new Map() };
  }

  function parse(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("JSON 最外層應為一個物件 { }。請選擇 twD20 匯出的完整備份，或含 version 和作品清單的房規資料庫。");
    }
    if (value.kind === "twd20-adventure-journal") return { type: "journal", journal: readBook(value) };
    if (value.format === FORMAT) {
      if (![1, VERSION].includes(value.version)) {
        throw new Error(`這個版本的備份無法讀取。最外層 version 支援 1 或 ${VERSION}，和 library.version 分開計算。請核對原檔或改用最新版網站。`);
      }
      if (!["character", "library", "all"].includes(value.type)) {
        throw new Error("備份的 type 應為 character（角色）、library（自創房規）或 all（全部備份）。");
      }
      const library = readLibrary(value.library);
      if (value.type === "library") return { type: "library", library };
      const journals = new Map();
      if (value.type === "character") {
        const role = normalizeRole(value.character, library);
        if (Object.hasOwn(value, "journal")) journals.set(role.id, readBook(value.journal));
        return { type: "character", roles: [role], library, journals };
      }
      if (!Array.isArray(value.characters) || value.characters.length > db.LIMITS.characters) {
        throw db.issue("capacity", "檔案中的角色卡超過 32 張，或角色清單格式不正確。");
      }
      const roles = value.characters.map(role => normalizeRole(role, library));
      const roleIds = new Set(roles.map(item => item.id));
      if (roleIds.size !== roles.length) throw new Error("備份中有重複的角色卡 ID。");
      if (value.version === 1) {
        const legacy = readBook(value.journal);
        if (legacy.book.entries.length) journals.set(roles.length === 1 ? roles[0].id : pendingOwner(), legacy);
      } else {
        if (!Array.isArray(value.journals) || value.journals.length > roleIds.size) {
          throw new Error("備份的角色日誌清單格式不正確。");
        }
        for (const item of value.journals) {
          if (!item || !roleIds.has(item.roleId) || journals.has(item.roleId)) {
            throw new Error("備份中的日誌必須屬於檔案內的角色，每張角色卡最多一本日誌。");
          }
          journals.set(item.roleId, readBook(item.book));
        }
        if (Object.hasOwn(value, "unassignedJournal")) {
          const unassigned = readBook(value.unassignedJournal);
          if (unassigned.book.entries.length) journals.set(pendingOwner(), unassigned);
        }
      }
      return { type: "all", roles, library, journals };
    }
    if (Number.isInteger(value.version) && user().KINDS.some(kind => Array.isArray(value[kind]))) {
      return { type: "library", library: readLibrary(value, "") };
    }
    if (["__saveVersion", "class", "level", "characterName", "__userContent"].some(key => Object.hasOwn(value, key))) {
      return fromLegacyCharacter(value);
    }
    if (Object.hasOwn(value, "library") || Object.hasOwn(value, "format")) {
      throw new Error(`備份的 format 應為 "${FORMAT}"。請選擇 twD20 匯出的完整 JSON 檔案。`);
    }
    const kind = user().KINDS.find(key => Object.hasOwn(value, key));
    if (kind) {
      if (!Number.isInteger(value.version)) throw new Error("房規資料庫最外層的 version 應為整數。請核對原始版本或重新匯出。");
      throw new Error(`房規資料庫的 ${kind} 應為陣列 [ ]，即使只有一件作品也要加上方括號。`);
    }
    throw new Error("無法辨識這份 JSON。請選擇 twD20 匯出的完整備份。單獨匯入房規時，最外層需包含 version 和作品清單，例如 feats 或 subclasses。");
  }

  function storesFor(parts) {
    return [
      ...(parts.includes("characters") ? ["characters"] : []),
      ...(parts.includes("library") ? db.LIBRARY_STORES : []),
      ...(parts.includes("journal") ? db.JOURNAL_STORES : [])
    ];
  }

  function readFrom(tx, parts, done, abort) {
    const snapshot = {};
    let left = parts.length;
    const keep = (key, value) => {
      snapshot[key] = value;
      if (--left === 0) done(snapshot);
    };
    if (parts.includes("characters")) db.receive(tx.objectStore("characters").getAll(), value => keep("roles", value), abort);
    if (parts.includes("library")) db.readLibraryFrom(tx, value => keep("library", value), abort);
    if (parts.includes("journal")) journal().readAllFrom(tx, value => keep("journals", value), abort);
  }

  function snapshot(parts) {
    return db.transaction(storesFor(parts), "readonly", (tx, done, abort) => readFrom(tx, parts, done, abort));
  }

  function inspectStored(record) {
    const value = record?.value;
    if (value === null || value === undefined) return emptyLibrary();
    if (typeof value === "string") throw new Error("這台裝置的自創房規資料庫無法讀取。");
    return readLibrary(value);
  }

  function workReferenceReplacer(remaps) {
    const ids = new Map(remaps.filter(item => item.sourceId && item.id !== item.sourceId).map(item => [item.sourceId, item.id]));
    if (!ids.size) return null;
    const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp("(^|[^a-zA-Z0-9])(" +
      [...ids.keys()].sort((a, b) => b.length - a.length).map(escape).join("|") + ")(?=$|[^a-zA-Z0-9])", "g");
    return text => {
      // 獨立狀態包含完整作品 ID。舊法術 ID 彼此可能只差一個帶連字號的尾碼。
      if (text.startsWith("ws:")) return "ws:" + (ids.get(text.slice(3)) || text.slice(3));
      return text.replace(pattern, (_match, prefix, key) => prefix + ids.get(key));
    };
  }

  function workReferences(value, remaps) {
    const replace = workReferenceReplacer(remaps);
    if (!replace) return value;
    const prose = new Set(["characterName", "notes", "description", "text", "label", "name", "__tabletopAvatar"]);
    const visit = (input, key) => {
      if (typeof input === "string") return prose.has(key) ? input : replace(input);
      if (Array.isArray(input)) return input.map(item => visit(item, key));
      if (!input || typeof input !== "object") return input;
      return Object.fromEntries(Object.entries(input).map(([field, item]) => [replace(field), visit(item, field)]));
    };
    return visit(value);
  }

  function remapActionPreferences(raw, remaps) {
    const replace = workReferenceReplacer(remaps);
    if (!replace) return raw;
    const preferences = JSON.parse(raw);
    const classIds = new Map(remaps.filter(item => item.kind === "classes").map(item => [item.sourceId, item.id]));
    let changed = false;
    if (Array.isArray(preferences.customActions)) {
      for (const action of preferences.customActions) {
        if (!Array.isArray(action?.resolution)) continue;
        for (const step of action.resolution) {
          const add = step.effect?.add;
          const id = add?.source === "class-level" && classIds.get(add.classId);
          if (!id || id === add.classId) continue;
          add.classId = id;
          changed = true;
        }
      }
    }
    function remapKeys(keys) {
      return keys.map(rawKey => {
        if (typeof rawKey !== "string") return rawKey;
        const key = rawKey.trim();
        const next = key.replace(/^(official:(?:basic|action|bonus|reaction|movement):)(.+)$/u,
          (_match, prefix, actionKey) => prefix + replace(actionKey));
        if (key === next) return rawKey;
        changed = true;
        return rawKey.replace(key, () => next);
      });
    }
    if (Array.isArray(preferences.hiddenKeys)) preferences.hiddenKeys = remapKeys(preferences.hiddenKeys);
    if (Array.isArray(preferences.favorites)) preferences.favorites = remapKeys(preferences.favorites);
    for (const [group, keys] of Object.entries(preferences.order || {})) {
      preferences.order[group] = remapKeys(keys);
    }
    return changed ? JSON.stringify(preferences) : raw;
  }

  function sameBook(first, second) {
    return (first?.book.entries.length || 0) === (second?.book.entries.length || 0)
      && (!first?.book.entries.length || JSON.stringify(first.book) === JSON.stringify(second.book));
  }

  function remappedId(id, suffix) {
    if (id.length <= 66) return `${id}-import-${suffix}`;
    const hash = [...id].reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619), 2166136261);
    return `${id.slice(0, 56)}-${(hash >>> 0).toString(36)}-import-${suffix}`;
  }

  function mergeRoles(current, incoming, remaps, library, { wholesale = false, forceNew = false } = {}) {
    const existing = new Map((wholesale ? [] : current.roles || []).map(role => [role.id, role]));
    const input = incoming.roles || [];
    const equipment = input.length ? user().planBackupEquipmentRemaps(incoming.library, library, remaps) : null;
    const reserved = new Set(input.map(role => role.id));
    const assignments = new Map();
    const roles = [];
    let existingRoleId;
    for (const role of input) {
      const state = workReferences(equipment ? equipment.character(role.state) : role.state, remaps);
      const settings = Object.fromEntries(Object.entries(role.settings).map(([key, raw]) => {
        if (key === actionPreferencesKey) return [key, remapActionPreferences(raw, remaps)];
        if (!key.endsWith("Memories.v1") && key !== "dnd.spellManagementBackup.v1") return [key, raw];
        try {
          const value = JSON.parse(raw);
          const remapped = equipment && key === "dnd.classOptionMemories.v1" ? equipment.classMemories(value) : value;
          return [key, JSON.stringify(workReferences(remapped, remaps))];
        }
        catch (_error) { return [key, raw]; }
      }));
      const normalized = normalizeRole({ ...role, state, settings }, library);
      const incomingBook = incoming.journals.get(role.id);
      const keepLocalBook = incoming.type === "character" && !incomingBook;
      const matches = old => !forceNew && stable(old.state) === stable(normalized.state)
        && stable(old.settings) === stable(settings)
        && (keepLocalBook || sameBook(current.journals?.get(old.id), incomingBook));
      let id = role.id;
      let suffix = 1;
      while (existing.has(id) || (id !== role.id && reserved.has(id))) {
        if ((id === role.id || !reserved.has(id)) && existing.has(id) && matches(existing.get(id))) break;
        id = remappedId(role.id, suffix++);
      }
      if (existing.has(id)) {
        if (incoming.type === "character") existingRoleId = id;
        continue;
      }
      const next = characters.createRecord(normalized.state, settings, { id, updatedAt: role.updatedAt });
      existing.set(id, next);
      roles.push(next);
      assignments.set(role.id, id);
    }
    return { roles, assignments, existingRoleId };
  }

  function stable(value) {
    if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
    if (value && typeof value === "object") return "{" + Object.keys(value).sort()
      .map(key => JSON.stringify(key) + ":" + stable(value[key])).join(",") + "}";
    return JSON.stringify(value);
  }

  function affectedRoles(roles, library, works) {
    const changed = new Set(works.map(work => work.id).filter(Boolean));
    if (!changed.size) return [];
    return roles.filter(role => {
      const deps = user().getBackupDependencies(role.state, library, { settings: role.settings });
      return deps && user().libraryKinds(deps).some(kind => deps[kind].some(work => changed.has(work.id || work.spellId)));
    });
  }
  const affectedCharacters = (roles, library, works) => affectedRoles(roles, library, works).map(role => stateName(role.state));

  function capacityText(outcome) {
    if (outcome.reason === "bytes") return "合併後的自創房規需要 " + miB(outcome.bytes)
      + "，上限是 " + miB(outcome.limit) + "。";
    if (outcome.reason === "limit") {
      const label = outcome.perClass ? outcome.perClass + "的子職"
        : { invocation: "魔能祈喚", metamagic: "超魔法" }[outcome.optionKind] || user().kindLabel(outcome.kind);
      return "合併後的「" + label + "」有 " + (outcome.limit + outcome.over) + " 筆，上限是 " + outcome.limit + " 筆。";
    }
    return "檔案中的自創房規無法與目前的作品完整合併。";
  }

  function planWorks(local, incoming) {
    const problems = [];
    let value = null;
    let remaps = [];
    let added = 0;
    let renamed = [];
    if (incoming) {
      const outcome = user().planMerge(local, incoming, { limits: "file" });
      if (!outcome.ok) {
        if (!["limit", "capacity", "bytes"].includes(outcome.reason)) throw new Error(capacityText(outcome));
        problems.push(capacityText(outcome));
      } else {
        value = outcome.library;
        added = outcome.added?.length || 0;
        renamed = (outcome.renamed || []).filter(work => work.from !== work.to);
        remaps = [...(outcome.renamed || []), ...(outcome.referenceRemaps || [])];
        if (db.bytes(value) > db.LIMITS.libraryBytes) {
          problems.push("合併後的自創房規超過 " + miB(db.LIMITS.libraryBytes) + "。");
        }
      }
    }
    return { value, remaps, added, renamed, problems };
  }

  const pages = record => record?.book.entries.length || 0;
  const journalBytes = record => record?.book.entries.length ? record.bytes ?? db.bytes(record.book) : 0;
  const total = (records, measure) => [...records].reduce((sum, item) => sum + measure(item), 0);

  function planJournalWrites(current, incoming, roles, { wholesale = false, selectedId, replaceJournal = false } = {}) {
    const previous = current.journals || new Map();
    const next = wholesale ? new Map() : new Map(previous);
    const changes = new Map();
    const inputs = new Map();
    const set = (owner, candidate, added) => {
      next.set(owner, candidate);
      changes.set(owner, { record: candidate, added });
    };
    const remove = owner => {
      next.delete(owner);
      if (previous.has(owner)) changes.set(owner, { record: null });
    };
    const merge = (owner, record) => {
      inputs.set(owner, record);
      const combined = journal().mergeBooks(previous.get(owner)?.book || emptyBook(), record.book);
      if (combined.added.length) set(owner, journalRecord(combined.book), combined.added);
    };
    const replace = (owner, record) => {
      inputs.set(owner, record);
      set(owner, record);
    };
    if (wholesale) {
      const retained = new Set(roles.roles.map(role => role.id));
      for (const owner of previous.keys()) if (!retained.has(owner)) remove(owner);
    }
    if (selectedId) remove(selectedId);
    for (const [source, destination] of roles.assignments) {
      const record = incoming.journals.get(source) || (selectedId ? previous.get(selectedId) : undefined);
      // An imported ID can match a formerly deleted role. Start a new generation even for an empty book.
      replace(destination, record || journalRecord(emptyBook()));
    }
    const pending = incoming.journals?.get(pendingOwner());
    if (pending) {
      if (wholesale) replace(pendingOwner(), pending);
      else merge(pendingOwner(), pending);
    }
    if (incoming.journal) {
      if (replaceJournal) replace(incoming.owner, incoming.journal);
      else merge(incoming.owner, incoming.journal);
    }
    return { next, changes, inputs };
  }

  function journalCapacity(current, incoming, planned) {
    const before = current.journals || new Map();
    const previousBytes = total(before.values(), journalBytes);
    const sourceBytes = incoming.journal ? journalBytes(incoming.journal)
      : total(incoming.journals?.values() || [], journalBytes);
    const nextBytes = total(planned.next.values(), journalBytes);
    // Restore oversized legacy books or keep existing ones without adding to the overage.
    const limit = Math.max(db.LIMITS.allJournalBytes, previousBytes, sourceBytes);
    const problems = [];
    if (nextBytes > limit) problems.push("合併後的冒險日誌共需要 " + miB(nextBytes) + "，可用上限是 " + miB(limit) + "。");
    for (const [owner, { record }] of planned.changes) {
      const bookLimit = Math.max(db.LIMITS.journalBytes, journalBytes(before.get(owner)), journalBytes(planned.inputs.get(owner)));
      if (journalBytes(record) > bookLimit) {
        const who = owner === pendingOwner() ? "待分配的冒險日誌" : "單本冒險日誌";
        problems.push("合併後的" + who + "需要 " + miB(journalBytes(record)) + "，可用上限是 " + miB(bookLimit) + "。");
      }
    }
    return problems;
  }

  function plan(current, incoming) {
    const { type } = incoming;
    const local = current.library ? inspectStored(current.library) : null;
    const works = planWorks(local, incoming.library);
    const mergedRoles = mergeRoles(current, incoming, works.remaps, works.value || incoming.library);
    const roleCount = (current.roles?.length || 0) + mergedRoles.roles.length;
    const tooManyRoles = roleCount > db.LIMITS.characters;
    const mergedJournals = planJournalWrites(current, incoming, mergedRoles);
    const journalProblems = journalCapacity(current, incoming, mergedJournals);
    const problems = [
      ...works.problems,
      ...(tooManyRoles ? ["合併後有 " + roleCount + " 張角色卡，上限是 32 張。"] : []),
      ...journalProblems
    ];
    const wholesale = type === "all";
    const roleChoices = [];
    const replacements = new Map();
    const replaceLibrary = Boolean(incoming.library && (wholesale || type === "library" || works.problems.length));
    const replaceRoles = type === "character" && (tooManyRoles || journalProblems.length > 0);
    if (type === "journal" || problems.length) {
      const replacementRoles = mergeRoles(current, incoming, replaceLibrary ? [] : works.remaps,
        replaceLibrary ? incoming.library : works.value, { wholesale, forceNew: replaceRoles });
      const candidates = replaceRoles ? current.roles.map(role => role.id) : [null];
      for (const selectedId of candidates) {
        const journals = planJournalWrites(current, incoming, replacementRoles, { wholesale, selectedId, replaceJournal: type === "journal" });
        const remaining = (wholesale ? 0 : current.roles?.length || 0) + replacementRoles.roles.length - (selectedId ? 1 : 0);
        if (remaining > db.LIMITS.characters || journalCapacity(current, incoming, journals).length) continue;
        replacements.set(selectedId, { ...replacementRoles, journals, library: replaceLibrary ? incoming.library : works.value, wholesale, selectedId });
        if (selectedId) {
          const role = current.roles.find(item => item.id === selectedId);
          roleChoices.push({ ...hooks.describeCharacter(role, local), journalPages: pages(current.journals.get(selectedId)) });
        }
      }
    }
    const changes = replaceLibrary ? user().compareLibraries(local, incoming.library) : null;
    const embeddedBook = type === "character" ? incoming.journals.get(incoming.roles[0].id) : null;
    const expectedPages = incoming.journals ? total(incoming.journals.values(), pages) : 0;
    const oldPages = current.journals ? total(current.journals.values(), pages) : 0;
    const addedPages = [...mergedJournals.changes.values()].reduce((sum, { record, added }) => sum + (added?.length ?? pages(record)), 0);
    const exports = [
      ...(incoming.roles ? [{ label: "新增角色卡", value: mergedRoles.roles.length + " 張" }] : []),
      ...(works.value ? [{ label: "新增自創房規", value: works.added + " 筆" }] : []),
      ...works.renamed.map(work => ({ label: user().kindLabel(work.kind) + "同名，將另存為", value: work.to })),
      ...(incoming.library ? [{ label: "自創房規容量", value: miB(db.bytes(local)) + " → " + miB(db.bytes(works.value || incoming.library)) }] : []),
      ...(embeddedBook ? [{ label: "隨附冒險日誌", value: pages(embeddedBook) + " 頁" }] : []),
      ...(type === "journal" ? [
        { label: "目前日誌", value: pages(current.journals.get(incoming.owner)) + " 頁" },
        { label: "匯入檔案", value: pages(incoming.journal) + " 頁" },
        { label: "加在頁末時新增", value: addedPages + " 頁" }
      ] : []),
      ...(wholesale ? [{ label: "新增冒險日誌", value: addedPages + " 頁" }] : []),
      ...(incoming.journals?.has(pendingOwner()) ? [{ label: "待分配的冒險日誌", value: pages(incoming.journals.get(pendingOwner())) + " 頁" }] : [])
    ];
    const replacementChanges = [
      ...(wholesale ? ["角色卡 · " + current.roles.length + " 張 → " + incoming.roles.length + " 張"] : []),
      ...(replaceLibrary ? ["自創房規資料庫 · " + Object.values(user().countLibrary(local)).reduce((sum, n) => sum + n, 0)
        + " 筆 → " + Object.values(user().countLibrary(incoming.library)).reduce((sum, n) => sum + n, 0) + " 筆"] : []),
      ...(type === "journal" ? ["目前角色的冒險日誌 · " + pages(current.journals.get(incoming.owner)) + " 頁 → " + pages(incoming.journal) + " 頁"] : []),
      ...(wholesale ? ["全部冒險日誌 · " + oldPages + " 頁 → " + expectedPages + " 頁（包含待分配的日誌）"] : []),
      ...((changes?.removed || []).map(work => "移除 " + work.name)),
      ...((changes?.changed || []).map(work => "取代 " + work.name))
    ];
    const affected = affectedRoles(current.roles || [], local, [...(changes?.removed || []), ...(changes?.changed || [])]);
    const replacement = replacements.size ? {
      title: wholesale ? "取代全部備份資料？" : type === "journal" ? "取代整本冒險日誌？"
        : roleChoices.length ? (replaceLibrary ? "取代角色卡與房規庫？" : "取代一張角色卡？") : "取代自創房規資料庫？",
      description: roleChoices.length
        ? "請選擇要取代的角色卡。確認後會匯入檔案中的角色。"
        : "下列現有資料將換成檔案中的版本。請先匯出目前資料的備份。",
      changes: replacementChanges,
      roleChoices,
      ...(roleChoices.length ? { journalEffect: embeddedBook ? "replace" : "preserve", journalPages: pages(embeddedBook) } : {}),
      consequence: roleChoices.length && replaceLibrary
        ? "其他角色卡會保留。移除的作品會停止套用，換版的作品會改用檔案版本。" : "",
      affectedCharacters: wholesale ? current.roles.map(role => stateName(role.state))
        : roleChoices.length ? affected.map(role => hooks.describeCharacter(role, local)) : affected.map(role => stateName(role.state)),
      confirmLabel: wholesale ? "取代全部資料" : type === "journal" ? "取代冒險日誌"
        : roleChoices.length ? (replaceLibrary ? "取代角色與房規並匯入" : "取代角色並匯入") : "取代自創房規資料庫"
    } : null;
    const merge = { ...mergedRoles, library: works.value, journals: mergedJournals };
    return { merge, problems, summary: exports, replacement, replacements };
  }

  function unchanged(before, after) {
    const roles = snapshot => snapshot.roles?.map(({ id, revision }) => [id, revision]);
    const journals = snapshot => snapshot.journals && [...snapshot.journals.entries()]
      .map(([owner, { revision, generation }]) => [owner, revision, generation]).sort();
    return stable(roles(before)) === stable(roles(after))
      && before.library?.revision === after.library?.revision
      && stable(journals(before)) === stable(journals(after));
  }

  function commit(parts, before, update, journalOwner) {
    const stores = storesFor(parts);
    if (journalOwner) stores.push("characters");
    return db.transaction(stores, "readwrite", (tx, done, abort) => {
      const apply = () => readFrom(tx, parts, latest => {
        if (!unchanged(before, latest)) throw db.issue("conflict", "預覽後有資料在其他分頁變更。請重新選取檔案。");
        const target = latest.roles ? tx.objectStore("characters") : null;
        const { roles, existingRoleId, journals, library, wholesale, selectedId } = update;
        if (wholesale) target.clear();
        if (selectedId) target.delete(selectedId);
        roles.forEach(role => target.add(role));
        if (library && stable(library) !== stable(latest.library.value)) db.writeLibraryIn(tx, latest.library, library);
        const operations = journals.changes.entries();
        const writeNext = () => {
          const operation = operations.next();
          if (operation.done) {
            done({ roles, existingRoleId, library: Boolean(library), journal: journals.changes.size > 0 });
            return;
          }
          const [owner, { record, added }] = operation.value;
          if (!record) { journal().removeIn(tx, owner, writeNext, abort); return; }
          const revision = latest.journals.get(owner)?.revision || 0;
          // The transaction compared every revision used by the group capacity preview.
          const options = { skipCapacity: true };
          if (added) journal().appendTo(tx, owner, revision, added, writeNext, abort, options);
          else journal().replaceIn(tx, owner, revision, record.book, writeNext, abort, options);
        };
        writeNext();
      }, abort);
      if (!journalOwner) { apply(); return; }
      db.receive(tx.objectStore("characters").getKey(journalOwner), owner => {
        if (owner === undefined) throw db.issue("journal-owner", "這張角色卡已刪除或取代。請回到選角頁面。");
        apply();
      }, abort);
    });
  }

  function serialize(type, supplied) {
    if (type === "journal") return supplied.book;
    const envelope = { format: FORMAT, version: type === "library" ? 1 : VERSION, type, library: supplied.library };
    if (type === "character") {
      envelope.character = supplied.role;
      if (supplied.book) envelope.journal = supplied.book;
    }
    if (type === "all") {
      envelope.characters = supplied.roles;
      envelope.journals = supplied.roles.flatMap(role => {
        const record = supplied.journals.get(role.id);
        return pages(record) ? [{ roleId: role.id, book: record.book }] : [];
      });
      const unassigned = supplied.journals.get(pendingOwner());
      if (pages(unassigned)) envelope.unassignedJournal = unassigned.book;
    }
    return envelope;
  }

  function readJournal(owner) {
    return db.transaction(db.JOURNAL_STORES, "readonly", (tx, done, abort) => journal().readFrom(tx, owner, done, abort));
  }

  async function download(type, { trigger, owner, includeJournal = true } = {}) {
    try {
      let supplied;
      if (type === "character") {
        const { role, library, book: sharedBook } = await hooks.currentCharacter();
        const sharing = typeof SHARE_MODE !== "undefined" && SHARE_MODE;
        const book = includeJournal ? sharing ? sharedBook : (await readJournal(role.id)).book : undefined;
        supplied = { role: normalizeRole(role, library),
          library: user().getBackupDependencies(role.state, library, { settings: role.settings }) || emptyLibrary(), book };
      } else if (type === "journal") {
        const target = owner || characters.getActive()?.id;
        if (!target) throw new Error("請先開啟要匯出的角色卡，再從該角色的冒險日誌匯出。");
        supplied = { book: (await readJournal(target)).book };
      } else {
        if (!await hooks.flush()) return false;
        const parts = scopes[type].filter(part => type !== "library" || part !== "characters");
        const current = await snapshot(parts);
        const library = current.library ? inspectStored(current.library) : null;
        supplied = { roles: current.roles?.map(role => normalizeRole(role, library)), library, journals: current.journals };
      }
      const value = serialize(type, supplied);
      parse(value);
      const blob = new Blob([JSON.stringify(value)], { type: "application/json" });
      if (blob.size > db.LIMITS.backupBytes) throw db.issue("capacity", "這份備份超過 " + miB(db.LIMITS.backupBytes) + "。");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "twD20-" + suffix[type] + "-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch (error) {
      await reportError("匯出失敗", error, trigger);
      return false;
    }
  }

  function reportError(title, error, trigger) {
    const message = quotas(error) ? "這台裝置的儲存空間不足。原有資料已保留。"
      : error instanceof DOMException || error?.code === "storage" ? "瀏覽器無法儲存這次操作。原有的角色卡、房規與日誌都已保留。"
        : error?.message || "無法完成操作。原有資料已保留，請稍後再試。";
    return globalScope.AppDialog.showMessage({ title, message, trigger, confirmLabel: "知道了" });
  }

  const verifiedFileSize = Symbol("verified backup size");

  async function importData(value, options = {}) {
    const { trigger, fileName = "", allowedKinds, fromShare = false, chooseAnother } = options;
    try {
      if (!options[verifiedFileSize] && db.bytes(value) > db.LIMITS.backupBytes) {
        throw db.issue("capacity", "這份檔案超過 " + miB(db.LIMITS.backupBytes) + "。");
      }
      const incoming = parse(value);
      if (allowedKinds && !allowedKinds.includes(incoming.type)) throw new Error("這個入口無法匯入這一種備份。");
      if (fromShare && incoming.type !== "character") throw new Error("分享只能另存一張角色卡。");
      if (incoming.type === "journal") {
        incoming.owner = characters.getActive()?.id;
        if (!incoming.owner) {
          await globalScope.WorkspaceUI.showError({ title: "請先開啟角色卡", trigger,
            message: "請先開啟要匯入的角色，再從該角色的冒險日誌匯入 JSON。" });
          return false;
        }
      }
      if (incoming.type !== "journal" && !await hooks.flush()) return false;
      const parts = scopes[incoming.type];
      const current = await snapshot(parts);
      const preview = plan(current, incoming);
      const backupType = incoming.type === "journal" ? "journal" : fromShare && !preview.replacement?.roleChoices.length ? "library" : "all";
      const backupLabels = { journal: "下載目前的冒險日誌備份", library: "下載目前的房規備份", all: "下載目前的全部備份" };
      const replacement = preview.replacement && { ...preview.replacement, backupLabel: backupLabels[backupType] };
      const choice = await globalScope.WorkspaceUI.reviewImport({
        kind: incoming.type, fromShare, fileName, summary: preview.summary, limits: preview.problems,
        canReplace: Boolean(replacement), replacement,
        ...(fromShare ? { title: "另存為我的角色", confirmLabel: "另存新角色" }
          : incoming.type === "character" && !preview.problems.length ? {
            description: preview.merge.existingRoleId ? "這份角色資料已在這台裝置，不會重複新增。" : "匯入完成後會開啟新角色卡。"
          } : {})
      }, {
        trigger,
        onBackup: backupTrigger => download(backupType, { trigger: backupTrigger, owner: incoming.owner }),
        onChooseAnother: chooseAnother || (() => hooks.chooseFile(trigger))
      });
      const mode = typeof choice === "string" ? choice : choice?.mode;
      if (mode !== "merge" && mode !== "replace") return false;
      const update = mode === "replace" ? preview.replacements.get(choice?.roleId || null)
        : preview.problems.length ? null : preview.merge;
      if (!update) return false;
      const result = await commit(parts, current, update, incoming.owner);
      if (result.library) db.publish("library");
      if (result.roles.length || (mode === "replace" && incoming.type === "all")) db.publish("characters");
      if (result.journal) db.publish("journal");
      globalScope.AppDialog.notify(fromShare ? "已另存為我的角色。" : "已完成匯入。", { tone: "success" });
      hooks.afterImport?.(result, incoming.type, mode);
      return true;
    } catch (error) {
      await reportError("匯入失敗", error, trigger);
      return false;
    }
  }

  // JSON.parse 失敗才定位常見筆誤。瀏覽器的錯誤常夾帶原文，只取數字位置。
  function syntaxHint(text, error) {
    const at = (offset, message) => {
      let line = 1, start = 0;
      for (let i = 0; i < offset; i++) {
        if (text[i] === "\r" || text[i] === "\n") {
          if (text[i] === "\r" && text[i + 1] === "\n") i++;
          line++;
          start = i + 1;
        }
      }
      return "第 " + line + " 行第 " + (offset - start + 1) + " 欄附近\n" + message;
    };
    if (!text.trim()) return "檔案裡沒有 JSON 內容。請確認檔案下載完整，或重新匯出備份。";
    const position = /\bposition (\d+)(?: \(line \d+ column \d+\))?$/u.exec(error.message);
    const offset = position ? Math.min(Number(position[1]), text.length) : text.length;
    const expected = [];
    let quoted = false, previous = "";
    for (let i = 0; i < text.length && i <= offset; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === "\\") i++;
        else if (ch === '"') quoted = false;
        else if (ch < " ") return at(i, "字串內不能直接換行或使用控制字元。換行請寫成 \\n。");
        continue;
      }
      if (/\s/u.test(ch)) continue;
      if (text.startsWith("```", i)) return at(i, "請移除 Markdown 程式碼區塊標記和說明文字，只保留 JSON。");
      if (!expected.length && previous) return at(i, "JSON 結尾還有其他內容。請只保留一份完整的 JSON。");
      if (ch === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) return at(i, "JSON 不支援註解，請移除註解。");
      if (ch === "'" || ch === "“" || ch === "”") return at(i, '欄位名稱與字串請用半形雙引號 " 包起來。');
      const object = expected[expected.length - 1] === "}";
      if (previous === "key" && ch !== ":") return at(i, "欄位名稱後缺少冒號，請用半形冒號分隔名稱和值。");
      if (previous === ":" && (ch === "," || ch === "}" || ch === "]")) return at(i, "冒號後缺少值，請填入完整的 JSON 值。");
      if (previous && !"{[:,".includes(previous) && ('"{['.includes(ch) ||
        (['"', "}", "]"].includes(previous) || /\s/u.test(text[i - 1])) && /[-0-9tfn]/u.test(ch))) {
        return at(i, "項目之間缺少逗號，請用半形逗號分隔。");
      }
      if (ch === "}" || ch === "]") {
        const close = expected.pop();
        if (ch !== close) return at(i, close ? "括號不成對。請檢查這一層是否應以 " + close + " 結束。" : "請移除多餘的結尾括號。");
        if (previous === ",") return at(i, "最後一項後面多了逗號，請移除結尾括號前的逗號。");
      } else if (ch === "{" || ch === "[") {
        if (expected.length >= 64) return at(i, "巢狀層數過多，請核對物件和陣列的括號。");
        expected.push(ch === "{" ? "}" : "]");
      } else if (ch === '"') {
        quoted = true;
        previous = object && (previous === "{" || previous === ",") ? "key" : ch;
        continue;
      } else if (object && (previous === "{" || previous === ",")) {
        return at(i, '欄位名稱請用半形雙引號 " 包起來。');
      } else if (!expected.length) break;
      previous = ch;
    }
    if (offset === text.length && quoted) return at(offset, "字串缺少結尾雙引號。請確認檔案下載完整。");
    if (offset === text.length && expected.length) {
      return at(offset, "括號尚未關閉，請依序檢查 " + expected.reverse().join(" ") + "。請確認檔案下載完整。");
    }
    const hint = "請確認檔案下載完整，並檢查雙引號、冒號、逗號和欄位值。";
    return position ? at(offset, hint) : hint;
  }

  async function importFile(file, options = {}) {
    if (!file) return false;
    let text;
    try {
      if (file.size > db.LIMITS.backupBytes) throw db.issue("capacity", "這份檔案超過 " + miB(db.LIMITS.backupBytes) + "。");
      text = await file.text();
      let value = JSON.parse(text);
      if (options.libraryOnly) {
        const { library } = parse(value);
        if (!library) throw new Error("這份備份沒有自創房規資料。");
        value = { format: FORMAT, version: 1, type: "library", library };
      }
      return await importData(value, { ...options, fileName: file.name, [verifiedFileSize]: true });
    } catch (error) {
      if (error instanceof SyntaxError && typeof text === "string") {
        await globalScope.WorkspaceUI.showError({
          title: "無法讀取這份 JSON", message: syntaxHint(text, error),
          trigger: options.trigger, actionLabel: "選擇其他檔案",
          onAction: options.chooseAnother || (() => hooks.chooseFile(options.trigger))
        });
        return false;
      }
      await reportError("匯入失敗", error, options.trigger);
      return false;
    }
  }

  globalScope.WorkspaceBackup = Object.freeze({
    configure: options => { hooks = options; },
    download, importFile, importData, affectedCharacters, parse, readJournal, workReferences
  });
})(window);
