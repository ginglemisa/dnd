(function (globalScope) {
  "use strict";

  const db = globalScope.Twd20Data;
  const characters = globalScope.WorkspaceCharacters;
  const FORMAT = "twd20-backup";
  const scopes = {
    character: ["characters", "library"], library: ["characters", "library"],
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

  function validateSettings(settings) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
      Object.entries(settings).some(([key, value]) => !characters.SETTINGS.includes(key) || typeof value !== "string") ||
      db.bytes(settings) > settingsLimit) throw new Error("角色的圖片或設定格式不正確，或超過容量。");
    const avatar = settings["dnd.tabletopAvatar.v1"];
    if (avatar !== undefined) hooks.validate({ __tabletopAvatar: avatar });
    const preferences = settings["dnd.tabletopActionPreferences.v1"];
    if (preferences !== undefined) hooks.validate({ __tabletopActionPreferences: JSON.parse(preferences) });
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

  function readLibrary(value) {
    const inspected = user().inspectLibrary(value);
    if (!inspected.library) throw new Error(inspected.status === "newer"
      ? "自創房規資料庫來自較新版本的網站。" : "自創房規資料庫的格式不正確，或有作品超過上限。");
    if (db.bytes(inspected.library) > db.LIMITS.libraryBytes) {
      throw db.issue("capacity", "檔案中的自創房規超過 " + miB(db.LIMITS.libraryBytes) + "。");
    }
    return inspected.library;
  }

  const emptyLibrary = () => user().normalizeLibrary({ version: user().VERSION });

  function fromLegacyCharacter(value) {
    const { __userContent: original, ...core } = value;
    const legacyWorks = original === undefined ? undefined : readLibrary(original);
    hooks.validate(core, { library: legacyWorks });
    const moved = hooks.migrate(legacyWorks === undefined ? core : { ...core, __userContent: legacyWorks });
    const { __userContent: works, __tabletopAvatar: avatar, __tabletopActionPreferences: preferences, ...state } = moved;
    const settings = {};
    if (avatar !== undefined) settings["dnd.tabletopAvatar.v1"] = avatar;
    if (preferences !== undefined) settings["dnd.tabletopActionPreferences.v1"] = JSON.stringify(preferences);
    const library = works === undefined ? null : readLibrary(works);
    return { type: "character", roles: [normalizeRole(characters.createRecord(state, settings), library)], library };
  }

  function parse(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("請選擇 twD20 匯出的 JSON 檔案。");
    if (value.kind === "twd20-adventure-journal") return { type: "journal", book: journal().validate(value) };
    if (value.format === FORMAT) {
      if (value.version !== 1 || !["character", "library", "all"].includes(value.type)) throw new Error("這個版本的備份無法讀取。");
      const library = readLibrary(value.library);
      if (value.type === "library") return { type: "library", library };
      if (value.type === "character") return { type: "character", roles: [normalizeRole(value.character, library)], library };
      if (!Array.isArray(value.characters) || value.characters.length > db.LIMITS.characters) {
        throw db.issue("capacity", "檔案中的角色卡超過 32 張，或角色清單格式不正確。");
      }
      const roles = value.characters.map(role => normalizeRole(role, library));
      if (new Set(roles.map(item => item.id)).size !== roles.length) throw new Error("備份中有重複的角色卡 ID。");
      return { type: "all", roles, library, book: journal().validate(value.journal) };
    }
    if (Number.isInteger(value.version) && user().KINDS.some(kind => Array.isArray(value[kind]))) {
      return { type: "library", library: readLibrary(value) };
    }
    if (["__saveVersion", "class", "level", "characterName", "__userContent"].some(key => Object.hasOwn(value, key))) {
      return fromLegacyCharacter(value);
    }
    throw new Error("請選擇 twD20 匯出的 JSON 檔案。");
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
    if (parts.includes("journal")) journal().readFrom(tx, value => keep("journal", value), abort);
  }

  async function snapshot(parts) {
    if (parts.includes("journal")) await journal().ready();
    return db.transaction(storesFor(parts), "readonly", (tx, done, abort) => readFrom(tx, parts, done, abort));
  }

  function inspectStored(record) {
    const value = record?.value;
    if (value === null || value === undefined) return emptyLibrary();
    if (typeof value === "string") throw new Error("這台裝置的自創房規資料庫無法讀取。");
    return readLibrary(value);
  }

  function workReferences(value, remaps) {
    if (!remaps.length) return value;
    const ids = new Map(remaps.filter(item => item.sourceId && item.id !== item.sourceId).map(item => [item.sourceId, item.id]));
    if (!ids.size) return value;
    const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp("(^|[^a-zA-Z0-9])(" +
      [...ids.keys()].sort((a, b) => b.length - a.length).map(escape).join("|") + ")(?=$|[^a-zA-Z0-9])", "g");
    const replace = text => text.replace(pattern, (_match, prefix, key) => prefix + ids.get(key));
    const prose = new Set(["characterName", "notes", "description", "text", "label", "name", "__tabletopAvatar"]);
    const visit = (input, key) => {
      if (typeof input === "string") return prose.has(key) ? input : replace(input);
      if (Array.isArray(input)) return input.map(item => visit(item, key));
      if (!input || typeof input !== "object") return input;
      return Object.fromEntries(Object.entries(input).map(([field, item]) => [replace(field), visit(item, field)]));
    };
    return visit(value);
  }

  function mergeRoles(current, incoming, remaps, type, library) {
    const existing = new Map(current.map(role => [role.id, role]));
    return (incoming || []).flatMap(role => {
      const state = workReferences(role.state, remaps);
      const settings = Object.fromEntries(Object.entries(role.settings).map(([key, raw]) => {
        if (!key.endsWith("Memories.v1") && key !== "dnd.spellManagementBackup.v1") return [key, raw];
        try { return [key, JSON.stringify(workReferences(JSON.parse(raw), remaps))]; }
        catch (_error) { return [key, raw]; }
      }));
      const old = existing.get(role.id);
      if (type === "all" && old && stable(old.state) === stable(state) && stable(old.settings) === stable(settings)) return [];
      const id = type === "all" && !old ? role.id : db.id();
      return [characters.createRecord(normalizeRole({ ...role, state, settings }, library).state, settings, { id, updatedAt: role.updatedAt })];
    });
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

  function plan(current, incoming) {
    const { type } = incoming;
    const local = current.library ? inspectStored(current.library) : null;
    const problems = [];
    let mergeWorks = null;
    let remaps = [];
    let addedWorks = 0;
    let libraryTooLarge = false;
    if (incoming.library) {
      const outcome = user().planMerge(local, incoming.library, { limits: "file" });
      if (!outcome.ok) {
        if (!["limit", "capacity", "bytes"].includes(outcome.reason)) throw new Error(capacityText(outcome));
        problems.push(capacityText(outcome));
        libraryTooLarge = true;
      } else {
        mergeWorks = outcome.library;
        addedWorks = outcome.added?.length || 0;
        remaps = [...(outcome.renamed || []), ...(outcome.referenceRemaps || [])];
        if (db.bytes(mergeWorks) > db.LIMITS.libraryBytes) {
          problems.push("合併後的自創房規超過 " + miB(db.LIMITS.libraryBytes) + "。");
          libraryTooLarge = true;
        }
      }
    }
    const roles = mergeRoles(current.roles || [], incoming.roles, remaps, type, mergeWorks || incoming.library);
    const roleCount = (current.roles?.length || 0) + roles.length;
    if (roleCount > db.LIMITS.characters) problems.push("合併後有 " + roleCount + " 張角色卡，上限是 32 張。");
    const mergedJournal = incoming.book ? journal().mergeBooks(current.journal.book, incoming.book) : null;
    if (mergedJournal && db.bytes(mergedJournal.book) > db.LIMITS.backupBytes) problems.push("合併後的冒險日誌超過 " + miB(db.LIMITS.backupBytes) + "。");
    const wholesale = type === "all";
    const roleChoices = type === "character" && roleCount > db.LIMITS.characters
      ? current.roles.map(role => hooks.describeCharacter(role, local)) : [];
    const replaceLibrary = Boolean(incoming.library && (wholesale || type === "library" || libraryTooLarge));
    const changes = replaceLibrary ? user().compareLibraries(local, incoming.library) : null;
    const exports = [
      ...(incoming.roles ? [{ label: "新增角色卡", value: roles.length + " 張" }] : []),
      ...(mergeWorks ? [{ label: "新增自創房規", value: addedWorks + " 筆" }] : []),
      ...(incoming.library ? [{ label: "自創房規容量", value: miB(db.bytes(local)) + " → " + miB(db.bytes(mergeWorks || incoming.library)) }] : []),
      ...(incoming.book ? [{ label: "新增冒險日誌", value: mergedJournal.added.length + " 頁" }] : [])
    ];
    const canReplace = problems.length > 0 && (wholesale || incoming.book || roleChoices.length || replaceLibrary);
    const replacementChanges = [
      ...(wholesale ? ["角色卡 · " + current.roles.length + " 張 → " + incoming.roles.length + " 張"] : []),
      ...(replaceLibrary ? ["自創房規資料庫 · " + Object.values(user().countLibrary(local)).reduce((sum, n) => sum + n, 0)
        + " 筆 → " + Object.values(user().countLibrary(incoming.library)).reduce((sum, n) => sum + n, 0) + " 筆"] : []),
      ...(incoming.book ? ["冒險日誌 · " + current.journal.book.entries.length + " 頁 → " + incoming.book.entries.length + " 頁"] : []),
      ...((changes?.removed || []).map(work => "移除 " + work.name)),
      ...((changes?.changed || []).map(work => "取代 " + work.name))
    ];
    const affected = affectedRoles(current.roles || [], local, [...(changes?.removed || []), ...(changes?.changed || [])]);
    const replacement = canReplace ? {
      title: wholesale ? "取代全部備份資料？" : type === "journal" ? "取代整本冒險日誌？"
        : roleChoices.length ? (replaceLibrary ? "取代角色卡與房規庫？" : "取代一張角色卡？") : "取代自創房規資料庫？",
      description: roleChoices.length
        ? "這個瀏覽器已存 " + current.roles.length + " 張角色卡。請選擇一張要移除的角色卡，再匯入檔案中的角色。"
        : "下列現有資料將換成檔案中的版本。請先匯出目前資料的備份。",
      changes: replacementChanges,
      roleChoices,
      consequence: roleChoices.length && replaceLibrary
        ? "其他角色卡會保留。移除的作品會停止套用，換版的作品會改用檔案版本。" : "",
      affectedCharacters: wholesale ? current.roles.map(role => stateName(role.state))
        : roleChoices.length ? affected.map(role => hooks.describeCharacter(role, local)) : affected.map(role => stateName(role.state)),
      confirmLabel: wholesale ? "取代全部資料" : type === "journal" ? "取代冒險日誌"
        : roleChoices.length ? (replaceLibrary ? "取代角色與房規並匯入" : "取代角色並匯入") : "取代自創房規資料庫"
    } : null;
    return { roles, mergeWorks, mergedJournal, problems, summary: exports, replacement, replaceLibrary };
  }

  function unchanged(before, after) {
    const roles = snapshot => snapshot.roles?.map(({ id, revision }) => [id, revision]);
    return stable(roles(before)) === stable(roles(after))
      && before.library?.revision === after.library?.revision && before.journal?.revision === after.journal?.revision;
  }

  function commit(parts, before, incoming, preview, mode, roleId) {
    return db.transaction(storesFor(parts), "readwrite", (tx, done, abort) => {
      readFrom(tx, parts, latest => {
        if (!unchanged(before, latest)) throw db.issue("conflict", "預覽後有資料在其他分頁變更。請重新選取檔案。");
        const replacing = mode === "replace";
        const wholesale = replacing && incoming.type === "all";
        const target = latest.roles ? tx.objectStore("characters") : null;
        const replaceWorks = replacing && preview.replaceLibrary;
        const roles = wholesale || replaceWorks
          ? mergeRoles(wholesale ? [] : latest.roles || [], incoming.roles, [], incoming.type, incoming.library) : preview.roles;
        if (wholesale) target.clear();
        if (replacing && preview.replacement.roleChoices.length) {
          if (!preview.replacement.roleChoices.some(role => role.id === roleId)) throw new Error("請選擇要取代的角色卡。");
          target.delete(roleId);
        }
        roles.forEach(role => target.add(role));
        const library = replaceWorks ? incoming.library : preview.mergeWorks;
        if (library && stable(library) !== stable(latest.library.value)) db.writeLibraryIn(tx, latest.library, library);
        const finish = () => done({ roles, library: Boolean(library), journal: Boolean(incoming.book) });
        if (!incoming.book) { finish(); return; }
        if (replacing) journal().replaceIn(tx, latest.journal.revision, incoming.book, finish, abort);
        else if (preview.mergedJournal.added.length) {
          journal().appendTo(tx, latest.journal.revision, preview.mergedJournal.added, finish, abort);
        } else finish();
      }, abort);
    });
  }

  function serialize(type, supplied) {
    if (type === "journal") return supplied.book;
    const envelope = { format: FORMAT, version: 1, type, library: supplied.library };
    if (type === "character") envelope.character = supplied.role;
    if (type === "all") { envelope.characters = supplied.roles; envelope.journal = supplied.book; }
    return envelope;
  }

  async function download(type, { trigger } = {}) {
    try {
      let supplied;
      if (type === "character") {
        const { role, library } = await hooks.currentCharacter();
        supplied = { role: normalizeRole(role, library),
          library: user().getBackupDependencies(role.state, library, { settings: role.settings }) || emptyLibrary() };
      } else {
        if (type !== "journal" && !await hooks.flush()) return false;
        const parts = scopes[type].filter(part => type !== "library" || part !== "characters");
        const current = await snapshot(parts);
        const library = current.library ? inspectStored(current.library) : null;
        supplied = { roles: current.roles?.map(role => normalizeRole(role, library)), library, book: current.journal?.book };
      }
      const value = serialize(type, supplied);
      parse(value);
      const text = JSON.stringify(value);
      if (db.bytes(text) > db.LIMITS.backupBytes) throw db.issue("capacity", "這份備份超過 " + miB(db.LIMITS.backupBytes) + "。");
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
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

  async function importData(value, { trigger, fileName = "", allowedKinds, fromShare = false, chooseAnother } = {}) {
    try {
      const incoming = parse(value);
      if (allowedKinds && !allowedKinds.includes(incoming.type)) throw new Error("這個入口無法匯入這一種備份。");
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
          : incoming.type === "character" ? { description: "匯入完成後會開啟新角色卡。" } : {})
      }, {
        trigger,
        onBackup: backupTrigger => download(backupType, { trigger: backupTrigger }),
        onChooseAnother: chooseAnother || (() => hooks.chooseFile(trigger))
      });
      const mode = typeof choice === "string" ? choice : choice?.mode;
      if (mode !== "merge" && mode !== "replace") return false;
      if (mode === "replace" && !preview.replacement || mode === "merge" && preview.problems.length) return false;
      const result = await commit(parts, current, incoming, preview, mode, choice?.roleId);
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

  async function importFile(file, options = {}) {
    if (!file) return false;
    try {
      if (file.size > db.LIMITS.backupBytes) throw db.issue("capacity", "這份檔案超過 " + miB(db.LIMITS.backupBytes) + "。");
      let value = JSON.parse(await file.text());
      if (options.libraryOnly) {
        const { library } = parse(value);
        if (!library) throw new Error("這份備份沒有自創房規資料。");
        value = { format: FORMAT, version: 1, type: "library", library };
      }
      return await importData(value, { ...options, fileName: file.name });
    } catch (error) {
      if (error instanceof SyntaxError) {
        await globalScope.WorkspaceUI.showError({
          title: "無法讀取這份 JSON", message: "請確認檔案下載完整，或重新匯出備份。",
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
    download, importFile, importData, affectedCharacters, parse, workReferences
  });
})(window);
