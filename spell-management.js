(function attachSpellManagement(globalScope) {
  "use strict";
  const VERSION = 2;
  const MEMORY_KEY = "dnd.spellManagementMemories.v1";
  const NOTICE_KEY = "dnd.spellManagementClassNoticeDisabled.v1";
  const CLASS_IDS = new Set(["barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"]);
  const isUserClassId = id => globalScope.UserContent?.isUserClassId?.(id) === true;
  const isCharacterClassId = id => CLASS_IDS.has(id) || isUserClassId(id);
  let manual = false, players = [], sources = [], freeUses = {}, memories = null;
  // 手動清單只留每種法術一筆；有自創職業時，另外保存自動準備的逐職歸屬。
  let automaticPreparations = null;
  // 舊資料的「額外法術」（__spellManagement.legacyCustomSpellIds）：跑團偏好時代不占名額的自創法術，存檔第 5 版轉換時寫進來。
  // 不占名額、只能移除不能新增；不進職業記憶，換職業、切換手動管理都保留。
  let legacy = [];
  const LEGACY_LIMIT = 50;
  const LEGACY_SOURCE = "legacy-custom";
  const LEGACY_ID_PATTERN = /^custom-spell-[A-Za-z0-9_.:-]{1,80}$/;
  const normalizeLegacyIds = value => [...new Set((Array.isArray(value) ? value : [])
    .filter(id => typeof id === "string" && LEGACY_ID_PATTERN.test(id)))].slice(0, LEGACY_LIMIT);
  let ownerClass = "", activeClass = "", activeLevel = "", activeBackground = "", activeRace = "";
  let switching = false, replaying = false, restoring = false, batchDepth = 0;
  let pendingData = null, migrationPending = false, migrationNotice = false, hooks = {};
  let restoreGeneration = 0;
  const clone = value => JSON.parse(JSON.stringify(value));
  const field = id => document.getElementById(id);
  // 控制項的原值：職業記憶與「換職業／等級」的偵測用（畫面，C2 重做職業區塊時一起改）。算規則的地方經 castingEntry()。
  const currentClass = () => field("class")?.value || "";
  const currentLevel = () => field("level")?.value || "";
  // 兼職預備（A3）：準備法術的職業那一筆（現在是起始職業，兼職時每個法術屬於某個職業，C6）；等級未填時 0 級，沒選職業時 null。
  const castingEntry = () => globalScope.getCharacterStartingClassEntry?.(null, { blank: 0 }) || null;
  // 兼職（C6）：每個準備的法術屬於某個職業（spellClass，空字串＝起始職業）。開了兼職時，spellClass 是起始職業以外的職業的那幾筆
  // 照那個職業算（名額、法術清單、環階）；角色沒有那個職業時保留、不能用。沒開兼職時照舊全部當起始職業。
  const multiclassOn = () => globalScope.isCharacterMulticlassEnabled?.() === true;
  const classEntryOf = classId => (globalScope.getCharacterClassEntries?.(null, { blank: 0 }) || []).find(entry => entry.classId === classId) || null;
  const isOtherClassEntry = (entry, startingClass = currentClass()) => multiclassOn()
    && Boolean(entry?.spellClass) && entry.spellClass !== startingClass && isCharacterClassId(entry.spellClass);
  const spellClassOf = entry => multiclassOn() && entry?.spellClass ? entry.spellClass : (castingEntry()?.classId || "");
  const inShareMode = () => globalScope.SHARE_MODE === true;
  const isRestoring = () => restoring || batchDepth > 0 || hooks.isRestoring?.() === true;
  const catalog = () => globalScope.SpellCatalog;
  // 子職讓職業施法（B2）時的名稱：{ subclass: 子職名稱, list: 清單的職業名稱 }；查不到名稱時 null。
  function subclassCasterLabels(classId, subclassId, listId) {
    const subclass = (globalScope.getClassRules?.(classId)?.subclasses || []).find(item => item.id === subclassId);
    const list = globalScope.getClassRules?.(listId)?.name;
    return subclass?.name && list ? { subclass: subclass.name, list } : null;
  }
  const sourceKeyOf = entry => String(entry?.sourceKey || entry?.key || "");
  const isUserClassGrant = entry => entry?.spellSource === "granted" && isUserClassId(entry.spellClass)
    && sourceKeyOf(entry).startsWith(`${entry.spellClass}-f`);
  const finiteGrantUses = new Set(["longRest", "shortRest", "proficiency", "shortRestProficiency"]);
  const safeKey = value => String(value).replace(/[^A-Za-z0-9_-]/g, char => `u${char.codePointAt(0).toString(16)}`);
  const freeUseId = (key, index) => `free-spell-use-${safeKey(key)}-${Number(index) + 1}`;
  const entryKey = entry => `${entry?.spellId || ""}\u0000${sourceKeyOf(entry)}\u0000${entry?.spellClass || ""}`;

  function normalizeEntry(value) {
    if (!value || typeof value !== "object") return null;
    let spellId = String(value.spellId ?? value.spellValue ?? "");
    if (!spellId) return null;
    spellId = catalog()?.getSpell(spellId) ? spellId : catalog()?.resolveSpellId?.(spellId) || spellId;
    const spell = catalog()?.getSpell(spellId);
    const rawLevel = value.ring === "cantrips" || value.level === "cantrips" ? 0 : Number(value.level ?? value.ring ?? spell?.level ?? 0);
    const retained = clone(value);
    delete retained.unavailable;
    return { ...retained, spellId, spellClass: String(value.spellClass ?? value.classValue ?? ""),
      level: spell?.level ?? (Number.isInteger(rawLevel) && rawLevel >= 0 ? rawLevel : 0),
      spellSource: String(value.spellSource ?? value.source ?? ""), sourceKey: sourceKeyOf(value),
      sourceLabel: String(value.sourceLabel ?? value.label ?? ""), spellUse: String(value.spellUse ?? value.castMode ?? "") };
  }
  const normalizeEntries = value => {
    const entries = Array.isArray(value) ? value : [];
    globalScope.validateCharacterState?.({ __spellManagement: { entries } });
    return entries.map(normalizeEntry).filter(Boolean);
  };

  function uniqueSpells(entries) {
    const seen = new Set();
    return normalizeEntries(entries).filter(entry => {
      if (entry.spellSource) hooks.refreshSavedSpellSourceLabel?.(entry);
      if (seen.has(entry.spellId)) return false;
      seen.add(entry.spellId); return true;
    });
  }
  function restoreNeedsManual(data, entries) {
    const saved = data.__spellManagement;
    if (saved?.version >= VERSION && saved.manual === true) return true;
    if ((!saved || Number(saved.version) < VERSION) && entries.some(entry => !entry.spellSource
      && (!catalog()?.getSpell(entry.spellId) || !catalog().getClassIds(entry.spellId).includes(data.class)
        || (entry.spellClass && entry.spellClass !== data.class)))) return true;
    const book = data.__wizardSpellbook;
    return Boolean(book && !(book.version >= 2) && Array.isArray(book.spellIds) && book.spellIds.some(id => {
      const spell = catalog()?.getSpell(id);
      return data.class !== "wizard" || !spell || spell.level < 1 || spell.level > 4
        || !catalog().getClassIds(id).includes("wizard");
    }));
  }

  // options.classId（兼職，C6）：那個職業的名額（職業等級、子職照角色卡）；不給時照舊是起始職業（或 className／level）。
  function getLimits(options = {}) {
    const live = options.classId ? classEntryOf(options.classId) || { classId: options.classId, level: 0, subclassId: "" } : castingEntry();
    const className = options.className ?? options.class ?? (live?.classId || "");
    const level = Number(options.level ?? (live?.level ?? 0));
    const accessible = globalScope.CharacterRules?.classCanAccessSpellLevel || globalScope.classCanAccessSpellLevel;
    // 最高可準備環階：職業法術位開放的環階（職業＋子職），以角色可用法術的最高環階為上限（法術有網站版才算）。
    const spellcaster = { classId: className, level, subclassId: className === live?.classId ? live.subclassId : "" };
    let maxLevel = 0;
    const topRing = catalog()?.getMaxLevel?.() || 0;
    for (let ring = 1; ring <= topRing; ring += 1) if (accessible?.(spellcaster, ring)) maxLevel = ring;
    const getPrepared = globalScope.CharacterRules?.getPreparedSpellLimit || globalScope.getPreparedSpellLimit;
    return { cantrips: globalScope.getClassCantripLimit?.(spellcaster) || 0,
      prepared: getPrepared?.(spellcaster) ?? 0, maxLevel };
  }
  // 會施法的職業各自的名額 [{ classId, cantrips, prepared, maxLevel }]（起始職業在前）。
  function getLimitsByClass() {
    return (globalScope.getCharacterCasterEntries?.(null, { blank: 0 }) || []).map(entry => ({ classId: entry.classId, ...getLimits({ classId: entry.classId }) }));
  }
  const canManage = () => ["class", "level", "background", "race"].every(id => Boolean(field(id)?.value));
  // 職業記憶只需職業與等級；準備法術等完整管理仍需 canManage。
  const hasClassAndLevel = () => ["class", "level"].every(id => Boolean(field(id)?.value));
  const isRaceSpell = entry => entry.spellSource === "race" || (entry.spellSource === "granted"
    && (sourceKeyOf(entry).startsWith("user-race-") || Boolean(globalScope.UserContent?.isRaceLibrarySource?.(sourceKeyOf(entry)))));
  function getBlockingSpellSources(spellId, { classId = castingEntry()?.classId, entries = sources, excludeRace = false } = {}) {
    return entries.filter(entry => {
      if (!entry.spellSource || entry.spellId !== spellId) return false;
      if (excludeRace && isRaceSpell(entry)) return false;
      // 個別來源的資源、免費次數或隨意施法與職業準備分別提供施法方式。
      if (entry.resourceKey || ["resource", "resource-or-slot", "free-only", "ritual-only", "at-will", "at-will-with-slots"].includes(entry.castMode || entry.spellUse)) return false;
      // 自創主職的能力給予與同職業的準備互斥，其他職業的準備仍各自有效。
      if (isUserClassGrant(entry)) return entry.spellClass === classId;
      const racial = entry.spellSource === "race" || (entry.spellSource === "granted" && sourceKeyOf(entry).startsWith("user-race-"));
      return !(isUserClassId(classId) && racial && entry.freeUses);
    });
  }
  function getBlockingSpellPreparations(spellId, { classId = castingEntry()?.classId, entries = players, otherOnly = false } = {}) {
    return entries.filter(entry => {
      if (entry.spellSource || entry.spellId !== spellId) return false;
      const owner = spellClassOf(entry);
      if (owner === classId) return !otherOnly;
      return manual || !multiclassOn() || (!isUserClassId(classId) && !isUserClassId(owner));
    });
  }
  function getAvailabilityReason(value, options = {}) {
    const entry = normalizeEntry(value);
    if (!entry) return "尚未選擇法術。";
    const state = options.state;
    const mode = state ? (state.__spellManagement ? state.__spellManagement.manual === true : state["manual-spell-management"] === true)
      : !options.automaticSources && manual;
    const spell = catalog()?.getSpell(entry.spellId);
    if (!spell) return "找不到此法術的資料，已保留原法術編號。";
    if (options.excludeRace && isRaceSpell(entry)) return "荒野形態期間不能使用種族特質施法。";
    if (mode || entry.spellSource) return "";
    // 存檔資料（state）照舊只看它的職業與等級；角色卡看準備法術的職業那一筆（法術位看職業＋子職）。
    const live = castingEntry();
    // 兼職（C6）：法術屬於起始職業以外的職業時，照角色那個職業那一筆；開了兼職而角色沒有那個職業時保留、不能用。
    const startingClass = state?.class ?? (live?.classId || "");
    const stateMulticlass = state ? globalScope.isCharacterMulticlassEnabled?.(state) === true : multiclassOn();
    const otherClass = stateMulticlass && entry.spellClass && entry.spellClass !== startingClass ? entry.spellClass : "";
    let other = null;
    if (otherClass) {
      other = (globalScope.getCharacterClassEntries?.(state || null, { blank: 0 }) || []).find(item => item.classId === otherClass) || null;
      if (!other && isCharacterClassId(otherClass)) return `角色目前沒有${globalScope.getClassRules?.(otherClass)?.name || otherClass}這個職業。`;
    }
    const cls = other ? other.classId : startingClass, level = other ? other.level : Number(state?.level ?? (live?.level ?? 0));
    const automatic = state?.__spellManagement?.entries || options.automaticSources || sources;
    if (getBlockingSpellSources(entry.spellId, { classId: cls, entries: automatic, excludeRace: options.excludeRace }).length) return "已由來源準備此法術；原玩家選擇仍保留。";
    // 存檔資料只在職業本身不會施法時看它的子職（子職讓職業施法，B2）；其他職業照舊不看子職。
    const stateSubclass = state && globalScope.getSubclassSpellcastingRules?.(cls, state.subclass || "") ? String(state.subclass) : "";
    const subclassId = other ? other.subclassId
      : cls === live?.classId && (state?.class === undefined || state?.class === null) ? live.subclassId : stateSubclass;
    // 一環以上可用 extraSpellLists 的法表（吟遊詩人「魔法奧祕」）；戲法只看自己的法術清單（子職讓職業施法時是子職選的清單）。
    const baseList = globalScope.getClassBaseSpellListId?.(cls, subclassId) || cls;
    const lists = spell.level > 0 ? globalScope.getClassSpellListIds?.(cls, level, subclassId || undefined) || [baseList] : [baseList];
    if (!catalog().getClassIds(entry.spellId).some(id => lists.includes(id))
      && !globalScope.Spellbook?.classBookAllowsPreparation(cls, spell, state)) {
      const caster = baseList !== cls ? subclassCasterLabels(cls, subclassId, baseList) : null;
      return caster ? `${caster.subclass}使用${caster.list}的法術清單，其中不包含這個法術。` : "目前職業法表不包含此法術。";
    }
    const accessible = globalScope.CharacterRules?.classCanAccessSpellLevel || globalScope.classCanAccessSpellLevel;
    if (!level || !accessible?.({ classId: cls, level, subclassId }, spell.level)) return "目前等級尚未開放此法術環階。";
    return "";
  }
  const isEntryAvailable = (entry, options = {}) => Boolean(entry?.spellId) && !getAvailabilityReason(entry, options);
  function getEntries(options = {}) {
    const entries = manual ? players : [...sources, ...players];
    return clone(options.availableOnly ? entries.filter(entry => isEntryAvailable(entry, options)) : entries);
  }

  // 額外法術（舊資料）的項目：和來源法術同形狀（spellSource、sourceKey、sourceLabel、sourceTag），不占名額。
  // availableOnly 時只列內容庫還找得到的（找不到的只在準備法術視窗顯示，可以移除；不算施法、不進 PDF）。
  function getLegacyEntries(options = {}) {
    return legacy.flatMap(spellId => {
      const spell = catalog()?.getSpell(spellId);
      if (options.availableOnly && !spell) return [];
      return [{ spellId, level: spell?.level ?? 0, spellClass: "", spellSource: LEGACY_SOURCE, sourceKey: `${LEGACY_SOURCE}:${spellId}`,
        sourceLabel: "額外法術（舊資料）", sourceTag: "額外法術（舊資料）", legacyCustomSpell: true }];
    });
  }
  const getSheetEntries = (options = {}) => [...getEntries(options), ...getLegacyEntries(options)];
  // options.classId（兼職，C6）：只數屬於那個職業的（spellClass 空字串＝起始職業）。
  function getPreparationCounts(entries = players, options = {}) {
    const counted = entries.filter(entry => !entry.spellSource && isEntryAvailable(entry, options)
      && (!options.classId || spellClassOf(entry) === options.classId));
    return { cantrips: counted.filter(entry => Number(entry.level) === 0).length,
      prepared: counted.filter(entry => Number(entry.level) > 0).length };
  }
  // 移除額外法術（準備法術視窗取消勾選後儲存、刪除自創法術時）：ids 是要留下的；分享模式照職業表不能換時擋下。
  function setLegacySpellIds(ids, options = {}) {
    const next = normalizeLegacyIds(ids).filter(id => legacy.includes(id));
    if (next.length === legacy.length) return true;
    if (shareBlocksSpellChange(1)) return false;
    legacy = next;
    if (options.sync !== false) changed({ players: true });
    return true;
  }

  function readMemories() {
    if (memories) return memories;
    memories = { version: 1, classes: {}, manual: null };
    if (inShareMode()) return memories;
    try {
      const raw = globalScope.dndStorage?.getItem(MEMORY_KEY);
      const saved = raw ? globalScope.parseCharacterStateJson(raw) : null;
      if (saved?.version === 1) {
        Object.entries(saved.classes || {}).forEach(([cls, record]) => {
          if (isCharacterClassId(cls) && record && Array.isArray(record.entries)) memories.classes[cls] = {
            initialized: true, level: Number(record.level) || 0, entries: normalizeEntries(record.entries).filter(entry => !entry.spellSource) };
        });
        if (saved.manual && Array.isArray(saved.manual.entries)) memories.manual = {
          initialized: true, entries: uniqueSpells(saved.manual.entries), freeUses: clone(saved.manual.freeUses || {}) };
      }
    } catch (_error) { /* Retain the original data until a deliberate user change. */ }
    return memories;
  }
  globalScope.addEventListener?.("workspace:character-scope", () => { memories = null; });
  function writeMemories(next) {
    if (inShareMode()) return true;
    if (hooks.isPersistenceBlocked?.()) return false;
    const success = globalScope.dndStorage?.setItem(MEMORY_KEY, JSON.stringify(next)) === true;
    if (success) memories = next;
    return success;
  }
  function rememberCurrent() {
    if (inShareMode() || isRestoring() || !hasClassAndLevel()) return true;
    const next = clone(readMemories());
    if (manual) next.manual = { initialized: true, entries: clone(players), freeUses: currentFreeUses() };
    // 兼職職業準備的不進職業記憶（存在角色的清單裡，C6 的 C2）。
    else if (isCharacterClassId(ownerClass)) next.classes[ownerClass] = {
      initialized: true, level: Number(currentLevel()) || next.classes[ownerClass]?.level || 0, entries: clone(players.filter(entry => !isOtherClassEntry(entry, ownerClass))) };
    else return true;
    const persisted = writeMemories(next);
    if (persisted && migrationPending) {
      migrationPending = false;
      saveMigration({ deferred: false });
    }
    return persisted;
  }

  function syncFreeUsesFromControls() {
    if (isRestoring() || manual) return;
    (manual ? players : [...sources, ...players]).forEach(entry => {
      const key = sourceKeyOf(entry);
      if (!key) return;
      const prefix = `free-spell-use-${safeKey(key)}-`;
      document.querySelectorAll(".free-spell-use-check[id]").forEach(box => {
        if (!box.id.startsWith(prefix)) return;
        const index = Number(box.id.slice(prefix.length)) - 1;
        if (Number.isInteger(index) && index >= 0) (freeUses[key] ||= [])[index] = box.checked === true;
      });
    });
  }
  function automaticFreeUseKeys(candidates) {
    const keys = new Set([...sources, ...players].map(sourceKeyOf).filter(Boolean));
    // 法術作品暫缺或剛補回時，來源列可能還沒重畫。持續有效的給予仍保留已用次數。
    const unlisted = candidates.filter(([key]) => !keys.has(key));
    if (unlisted.length) {
      globalScope.UserContent?.getActiveGrantedSpells?.({ includeMissing: true })?.forEach(entry => {
        if (finiteGrantUses.has(entry.use)) keys.add(entry.key);
      });
      const multiclass = globalScope.getCharacterMulticlassState?.() || {};
      const missing = new Set([currentClass(), ...(multiclass.classes || []).map(entry => entry.classId)]
        .filter(id => isUserClassId(id) && !globalScope.getClassRules?.(id)));
      const prefixes = (globalScope.getMissingSubclassSources?.() || []).map(entry => "subclass-" + entry.classId + "-");
      for (const [key] of unlisted) {
        if (prefixes.some(prefix => key.startsWith(prefix))) keys.add(key);
        const source = /^(user-cl-[a-z0-9]{8})-f[1-9][0-9]{0,2}-s[1-9][0-9]{0,2}$/u.exec(key);
        if (source && missing.has(source[1])) keys.add(key);
      }
    }
    return keys;
  }
  function currentFreeUses() {
    if (manual) return clone(freeUses);
    syncFreeUsesFromControls();
    const uses = Object.entries(freeUses);
    const keys = automaticFreeUseKeys(uses);
    return Object.fromEntries(uses.filter(([key]) => keys.has(key)).map(([key, values]) => [key, clone(values)]));
  }
  function applyFreeUsesToControls() {
    if (manual) return;
    (manual ? players : [...sources, ...players]).forEach(entry => {
      const key = sourceKeyOf(entry);
      (freeUses[key] || []).forEach((checked, index) => {
        const control = field(freeUseId(key, index));
        if (control && "checked" in control) control.checked = checked === true;
      });
    });
  }
  function getFreeUse(key, index) {
    const box = field(freeUseId(key, index));
    if (!manual && !isRestoring() && box && "checked" in box) (freeUses[key] ||= [])[index] = box.checked === true;
    return freeUses[key]?.[index] === true;
  }
  function setFreeUse(key, index, checked, options = {}) {
    if (manual) return false;
    if (!key || !Number.isInteger(Number(index)) || Number(index) < 0) return false;
    (freeUses[key] ||= [])[Number(index)] = checked === true;
    const box = field(freeUseId(key, index));
    if (box && "checked" in box) box.checked = checked === true;
    if (!options.silent) changed({ resources: true });
    return true;
  }
  function changed(detail = {}) {
    refreshVisibility();
    if (isRestoring()) return;
    rememberCurrent();
    hooks.onChange?.(detail);
    globalScope.dispatchEvent(new CustomEvent("spellmanagementchange", { detail }));
  }
  // 分享模式的角色能力鎖定：載入中照常還原，之後換法術依 ShareReadonly 的職業表。
  const shareBlocksSpellChange = (level, classId) => inShareMode() && !isRestoring()
    && globalScope.ShareReadonly?.canChangeSpell(level, classId) !== true;
  function setPlayerEntries(entries, options = {}) {
    if (shareBlocksSpellChange(1)) return clone(players);
    const next = manual ? uniqueSpells(entries) : normalizeEntries(entries).filter(entry => !entry.spellSource);
    if (inShareMode() && !isRestoring()) {
      const locked = list => list.filter(entry => isUserClassId(spellClassOf(entry)));
      if (JSON.stringify(locked(next)) !== JSON.stringify(locked(players))) return clone(players);
    }
    players = next;
    if (!manual && !ownerClass && isCharacterClassId(currentClass())) ownerClass = currentClass();
    if (options.sync !== false) changed({ players: true });
    return clone(players);
  }
  function uniqueSources(entries) {
    const seen = new Set();
    return normalizeEntries(entries).filter(entry => {
      if (!entry.spellSource) return false;
      const key = entryKey(entry);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  function replaceSources(entries, options = {}) {
    if (manual) return;
    syncFreeUsesFromControls();
    sources = uniqueSources(entries);
    if (options.sync !== false && !isRestoring()) globalScope.dispatchEvent(new CustomEvent("spellmanagementchange", { detail: { sources: true } }));
  }
  function addPlayerSpell(spellId, options = {}) {
    if (!canManage()) return false;
    const entry = normalizeEntry({ ...options, spellId, spellClass: options.spellClass || castingEntry()?.classId || "" });
    if (!entry || !catalog()?.getSpell(entry.spellId)) return false;
    const owner = spellClassOf(entry);
    if (inShareMode() && !isRestoring() && globalScope.ShareReadonly?.canPrepareSpell(spellId, owner) !== true) return false;
    if (getBlockingSpellPreparations(entry.spellId, { classId: owner }).length
      || (manual && players.some(item => item.spellId === entry.spellId))) return false;
    if (!manual) {
      if (!isEntryAvailable(entry)) return false;
      // 兼職（C6）：名額看那個法術屬於的職業。
      const scope = multiclassOn() ? { classId: spellClassOf(entry) } : {};
      const limits = getLimits(scope);
      const count = getPreparationCounts(players, scope)[entry.level === 0 ? "cantrips" : "prepared"];
      if (count >= (entry.level === 0 ? limits.cantrips : limits.prepared)) return false;
    }
    players.push(entry); changed({ players: true }); return true;
  }
  function removePlayerSpell(value) {
    const index = typeof value === "string" ? players.findIndex(entry => entry.spellId === value)
      : players.findIndex(entry => entryKey(entry) === entryKey(normalizeEntry(value)));
    if (index < 0 || shareBlocksSpellChange(players[index].level, spellClassOf(players[index]))) return false;
    players.splice(index, 1); changed({ players: true }); return true;
  }

  function replayChange(input, userChange = false) {
    replaying = true;
    try {
      const event = new Event("change", { bubbles: true });
      event.dndCharacterSelectionCommitted = userChange;
      input.dispatchEvent(event);
    }
    finally { replaying = false; }
  }
  function changeCharacterSelection(event) {
    const input = event.target;
    if (!input || !["class", "level", "background", "race"].includes(input.id) || replaying || isRestoring()) return;
    const previous = { class: activeClass, level: activeLevel, background: activeBackground, race: activeRace };
    const oldValue = previous[input.id], nextValue = input.value;
    if (nextValue === oldValue) return;
    event.stopImmediatePropagation();
    syncFreeUsesFromControls(); rememberCurrent();
    const nextClass = input.id === "class" ? nextValue : activeClass, nextLevel = input.id === "level" ? nextValue : activeLevel;
    const memory = readMemories(), isNewClass = input.id === "class" && isCharacterClassId(nextClass) && !memory.classes[nextClass];
    const nextBackground = input.id === "background" ? nextValue : field("background")?.value;
    const nextRace = input.id === "race" ? nextValue : field("race")?.value;
    if (isNewClass) {
      const nextMemory = clone(memory);
      nextMemory.classes[nextClass] = { initialized: true, level: Number(nextLevel) || 0, entries: [] };
      if (!writeMemories(nextMemory) && !inShareMode()) {
        memories = nextMemory;
        globalScope.AppDialog.notify("瀏覽器無法保存職業法術記憶；目前清單仍保留在本頁。", { tone: "warning" });
      }
    }
    // 等級、背景、種族改變只重算可用性；換起始職業才切換該職的準備清單。
    if (!manual && input.id === "class" && nextClass) {
      const target = isCharacterClassId(nextClass) ? memory.classes[nextClass]?.entries || [] : players;
      const kept = players.filter(entry => isOtherClassEntry(entry, activeClass) && entry.spellClass !== nextClass);
      players = [...normalizeEntries(target).filter(entry => !isOtherClassEntry(entry, nextClass)), ...kept];
      ownerClass = nextClass;
    }
    activeClass = nextClass; activeLevel = nextLevel; activeBackground = nextBackground; activeRace = nextRace;
    replayChange(input, event.isTrusted || event.dndCharacterSelectionCommitted === true); changed({ character: true });
  }
  // 啟用手動管理的提醒視窗；準備法術視窗勾選時也使用，確認後仍待儲存才切換。
  function confirmManual(options = {}) {
    return globalScope.AppDialog.requestDecision({
      title: "啟用手動法術管理",
      variant: "manual-spell-management",
      message: "啟用後，你可以自行決定角色擁有哪些法術，不限制法表、環階與準備數量。",
      renderContent(body) {
        const heading = document.createElement("p");
        heading.className = "manual-spell-management__heading";
        heading.textContent = "啟用後會有以下改變：";

        const list = document.createElement("ul");
        list.className = "manual-spell-management__changes";
        [
          ["✅", `可自由選擇網站支援的戲法及一至${["一", "二", "三", "四", "五", "六", "七", "八", "九"][Math.max(1, catalog()?.getMaxLevel?.() || 1) - 1]}環法術。`],
          ["✅", "目前的法術會保留，不必重新輸入。"],
          ["❗", "網站不再依職業、種族等條件自動管理法術。"],
          ["❗", "免費施法次數與法術來源需要自行記錄。"]
        ].forEach(([icon, message]) => {
          const item = document.createElement("li");
          const marker = document.createElement("span");
          marker.className = "manual-spell-management__marker";
          marker.textContent = icon;
          marker.setAttribute("aria-hidden", "true");
          item.append(marker, document.createTextNode(message));
          list.appendChild(item);
        });
        body.append(heading, list);
      },
      confirmLabel: "啟用手動管理", cancelLabel: "取消", trigger: options.trigger
    });
  }
  function captureAutomaticPreparations() {
    const classId = currentClass();
    if (inShareMode() || !isCharacterClassId(classId)) return null;
    const hasUserClass = isUserClassId(classId) || players.some(entry => isUserClassId(entry.spellClass))
      || (globalScope.getCharacterClassEntries?.() || []).some(entry => isUserClassId(entry.classId));
    return hasUserClass ? { classId, entries: clone(players) } : null;
  }

  // previewMode 供準備法術視窗預覽。手動中的自動備份遇到換起始職業時，只從職業記憶換那一職的清單，保留其他職的逐筆準備。
  function modeTarget(next, initial = getEntries()) {
    const memory = readMemories();
    if (next) return memory.manual?.entries || initial;
    const classId = currentClass();
    if (!classId) return [];
    if (automaticPreparations?.classId === classId) return automaticPreparations.entries;
    const carried = automaticPreparations
      ? automaticPreparations.entries.filter(entry => isOtherClassEntry(entry, automaticPreparations.classId) && entry.spellClass !== classId)
      : initial.filter(entry => !entry.spellSource && isOtherClassEntry(entry));
    return [...(memory.classes[classId]?.entries || []).filter(entry => !isOtherClassEntry(entry)), ...carried];
  }
  function previewMode(next) {
    next = next === true;
    if (next === manual) return { players: clone(players), sources: manual ? [] : clone(sources) };
    const target = modeTarget(next);
    return { players: clone(next ? uniqueSpells(target) : normalizeEntries(target)),
      sources: next ? [] : clone(uniqueSources(hooks.getSourceEntries?.({ players: target }) || [])) };
  }
  async function setManual(next, options = {}) {
    next = next === true;
    if (switching || next === manual) { refreshVisibility(); return next === manual; }
    switching = true;
    try {
      if (options.confirm !== false) {
        const confirmed = next ? await confirmManual(options) : await globalScope.AppDialog.requestDecision({
          title: "恢復自動法術管理", message: "將載入目前職業自己的準備清單，並依角色選項重新計算來源法術。手動清單與法術書都會保留，之後可再切回手動管理。",
          confirmLabel: "恢復自動管理", cancelLabel: "繼續手動管理", trigger: options.trigger
        });
        if (!confirmed) return false;
      }
      syncFreeUsesFromControls();
      const initial = getEntries(); rememberCurrent(); const memory = readMemories();
      const target = modeTarget(next, initial);
      automaticPreparations = next ? captureAutomaticPreparations() : null;
      const manualUses = next ? Object.entries(memory.manual?.freeUses || {}) : [];
      // 有自動準備備份時，自動來源的目前用量優先，連沒有花掉任何次數的來源也不套舊手動用量。
      const currentKeys = automaticPreparations ? automaticFreeUseKeys(manualUses) : null;
      manual = next; players = manual ? uniqueSpells(target) : normalizeEntries(target); ownerClass = isCharacterClassId(currentClass()) ? currentClass() : "";
      if (manualUses.length) {
        const extra = currentKeys ? manualUses.filter(([key]) => !currentKeys.has(key)) : manualUses;
        freeUses = { ...freeUses, ...clone(Object.fromEntries(extra)) };
        applyFreeUsesToControls();
      }
      changed({ mode: true }); return true;
    } finally { switching = false; refreshVisibility(); }
  }

  function sourceChoiceArea() {
    let area = field("spell-source-use-state");
    if (!area) { area = document.createElement("div"); area.id = "spell-source-use-state"; area.hidden = true; field("tab-spells")?.appendChild(area); }
    return area;
  }
  function getClassFeatureCantripControl(key, { restore = false } = {}) {
    // 選項給的自選戲法，以及能力自選法術（內容檔 spellChoices，例如法師爐火純青）的存檔鍵。
    // 缺少內容包時只還原符合存檔格式的引用。實際給予法術仍需現行職業規則。
    if (!/^class-(?:paladin-blessed|ranger-druidic)-warrior-cantrip-[12]$/.test(key)
      && !(globalScope.getClassSpellChoiceKeys?.() || []).includes(key)
      && !(restore && /^class-[a-z][a-z0-9]*(?:-[a-z0-9]+)*-[1-9][0-9]*$/.test(key))) return null;
    const area = sourceChoiceArea();
    let input = Array.from(area.querySelectorAll("[data-class-cantrip-key]")).find(candidate => candidate.dataset.classCantripKey === key);
    if (!input) {
      input = document.createElement("input"); input.type = "hidden"; input.dataset.classCantripKey = key; input.dataset.stateTransient = "true";
      input.addEventListener("change", () => { hooks.onSourceChoiceChange?.(key, input.value); changed({ sourceChoice: true }); }); area.appendChild(input);
    }
    return input;
  }
  const collectClassFeatureCantrips = () => Object.fromEntries(Array.from(sourceChoiceArea().querySelectorAll("[data-class-cantrip-key]"), input => [input.dataset.classCantripKey, input.value]));
  function applyClassFeatureChoices(choices) {
    sourceChoiceArea().querySelectorAll("[data-class-cantrip-key]").forEach(input => input.remove());
    Object.entries(choices || {}).forEach(([key, value]) => {
      if (typeof value !== "string") return;
      const input = getClassFeatureCantripControl(key, { restore: true });
      if (input) input.value = value;
    });
  }
  function beforeApplyState(data = {}) {
    restoreGeneration++;
    restoring = true; pendingData = data; migrationPending = !data.__spellManagement || Number(data.__spellManagement.version) < VERSION;
    document.querySelectorAll(".free-spell-use-check").forEach(control => control.remove());
    const saved = data.__spellManagement;
    manual = saved?.version >= VERSION ? saved.manual === true : false;
    players = saved?.version >= VERSION ? normalizeEntries(saved.entries).filter(entry => manual || !entry.spellSource) : normalizeEntries(hooks.parseLegacyEntries?.(data) || []);
    // 存檔每個來源只記已用次數，這裡換回逐格的勾選狀態（從第一格填起）；第 1 版以前的布林陣列照用。
    sources = []; freeUses = saved?.freeUses && typeof saved.freeUses === "object" ? Object.fromEntries(Object.entries(saved.freeUses)
      .map(([key, uses]) => [key, Array.isArray(uses) ? clone(uses) : Array.from({ length: Math.max(0, Math.min(64, Number(uses) || 0)) }, () => true)])) : {};
    applyClassFeatureChoices(saved?.classFeatureCantrips || data.__classFeatureCantrips || {});
    legacy = normalizeLegacyIds(saved?.legacyCustomSpellIds);
    (Array.isArray(data.__retainedSpells) ? data.__retainedSpells : []).forEach(item => {
      const input = getClassFeatureCantripControl(item?.key);
      if (input && !input.value && Number.isInteger(item.index)) input.value = String(data[`${item.areaId}-spell-${item.index}`] || "");
    });
    refreshVisibility();
  }
  function restoreState(data = pendingData || {}) {
    const saved = data.__spellManagement;
    const legacy = !saved || Number(saved.version) < VERSION;
    const incoming = normalizeEntries(legacy ? (hooks.parseLegacyEntries?.(data) || players) : saved.entries);
    manual = restoreNeedsManual(data, incoming);
    // Retained source records that cannot be rebuilt must remain editable.
    if (legacy && incoming.some(entry => entry.spellSource && !sources.some(source =>
      source.sourceKey === entry.sourceKey && source.spellId === entry.spellId))) manual = true;
    const automatic = saved?.automaticPreparations;
    automaticPreparations = !inShareMode() && !legacy && manual && isCharacterClassId(automatic?.classId) && Array.isArray(automatic.entries)
      ? { classId: automatic.classId, entries: normalizeEntries(automatic.entries).filter(entry => !entry.spellSource) } : null;
    migrationPending ||= legacy || manual !== (saved?.manual === true);
    if (legacy) {
      const full = normalizeEntries(hooks.parseLegacyEntries?.(data) || players);
      sources.forEach(entry => {
        const index = full.findIndex(item => item.spellSource && item.sourceKey === entry.sourceKey && item.spellId === entry.spellId);
        if (index < 0) full.push(entry);
        else full[index] = { ...full[index], ...entry };
      });
      const tome = data.__pactTomeSpellSelection;
      if (manual && tome) [...(tome.cantrips || []), ...(tome.rituals || [])].forEach(spellId => {
        if (!full.some(entry => entry.spellId === spellId)) full.push(normalizeEntry({ spellId, spellClass: "warlock" }));
      });
      players = manual ? uniqueSpells(full) : uniqueSpells(incoming.filter(entry => !entry.spellSource));
    } else players = manual ? uniqueSpells([...incoming, ...sources]) : incoming.filter(entry => !entry.spellSource);
    getEntries().forEach(entry => {
      const key = sourceKeyOf(entry); if (!key) return;
      const prefix = `free-spell-use-${safeKey(key)}-`;
      Object.entries(data).forEach(([id, checked]) => {
        if (!id.startsWith(prefix)) return;
        const index = Number(id.slice(prefix.length)) - 1;
        if (Number.isInteger(index) && index >= 0) (freeUses[key] ||= [])[index] = checked === true;
      });
    });
    if (!saved || Number(saved.version) < VERSION) players.forEach(entry => {
      if (entry.sourceKey && !entry.freeUses && freeUses[entry.sourceKey]?.length) {
        entry.freeUses = freeUses[entry.sourceKey].length;
        entry.castMode ||= "free-or-slot";
      }
    });
    applyFreeUsesToControls();
    ownerClass = isCharacterClassId(currentClass()) ? currentClass() : ""; syncActiveSelection();
    const next = clone(readMemories());
    if (manual) next.manual = { initialized: true, entries: clone(players), freeUses: currentFreeUses() };
    else if (ownerClass) next.classes[ownerClass] = { initialized: true, level: Number(currentLevel()) || 0, entries: clone(players.filter(entry => !isOtherClassEntry(entry, ownerClass))) };
    const persisted = inShareMode() || writeMemories(next), legacyMigrated = migrationPending && persisted;
    migrationNotice = legacyMigrated;
    if (persisted) migrationPending = false;
    pendingData = null; refreshVisibility(); return { legacyMigrated, persisted };
  }
  function finishRestore() {
    restoring = false; syncActiveSelection(); refreshVisibility();
    globalScope.dispatchEvent(new CustomEvent("spellmanagementchange", { detail: { restored: true } }));
    if (migrationNotice) {
      migrationNotice = false;
      saveMigration({ deferred: hooks.deferMigrationNotice?.(), warn: true });
    }
  }
  function saveMigration({ deferred, warn = false }) {
    const generation = restoreGeneration;
    const wasManual = manual;
    const settle = saved => {
      if (generation !== restoreGeneration) return;
      if (saved === false) {
        migrationPending = true;
        if (warn) globalScope.AppDialog.notify("舊版法術已保留在本頁，但瀏覽器無法保存遷移結果；原本的本機存檔仍保留。", { tone: "warning" });
        return;
      }
      if (!deferred && wasManual) showMigrationNotice();
    };
    const saved = inShareMode() ? true : globalScope.saveAllFields?.();
    if (saved && typeof saved.then === "function") void saved.then(settle);
    else settle(saved);
  }
  function showMigrationNotice() {
    if (!manual) return;
    void globalScope.AppDialog.showContent({ title: "舊版法術資料已轉為手動管理",
      message: "新版法術系統已支援自動管理，並會分別保存不同職業的法術清單。",
      renderContent(body) {
        ["您的舊版法術資料包含不同職業或特殊來源，無法安全轉換為自動管理。因此，系統已啟用「手動管理」，盡可能保留原有法術。",
          "同名法術會合併，法術來源與免費施法次數請自行確認。"].forEach(text => {
          const paragraph = document.createElement("p");
          paragraph.textContent = text;
          body.appendChild(paragraph);
        });
        const recommendation = document.createElement("p");
        const label = document.createElement("strong");
        label.textContent = "建議：";
        recommendation.append(label, " 先匯出 JSON 備份。您可以直接繼續使用手動管理；若想啟用自動管理法術，請先記下角色選項，再清除紀錄並重新創角。");
        body.appendChild(recommendation);
      },
      confirmLabel: "知道了", dismissOnBackdrop: false });
  }
  function getState() {
    syncFreeUsesFromControls();
    return { version: VERSION, manual, entries: getEntries().map(entry => ({ ...entry, unavailable: !isEntryAvailable(entry) })),
      // 已用次數（0 省略）；頁面上與本機職業記憶仍是逐格的勾選狀態。
      freeUses: Object.fromEntries(Object.entries(currentFreeUses()).map(([key, uses]) => [key, uses.filter(used => used === true).length]).filter(([, used]) => used > 0)),
      classFeatureCantrips: collectClassFeatureCantrips(),
      ...(manual && automaticPreparations ? { automaticPreparations: clone(automaticPreparations) } : {}),
      // 空的時候不寫。
      ...(legacy.length ? { legacyCustomSpellIds: [...legacy] } : {}) };
  }
  function refreshVisibility() {
    globalScope.syncManualSpellSourceControls?.();
  }
  function clearMemories(options = {}) {
    if (inShareMode()) return;
    // memoriesOnly 只清職業／手動法術記憶本體，保留舊版遷移備份與提醒偏好。
    (options.memoriesOnly ? [MEMORY_KEY] : [MEMORY_KEY, NOTICE_KEY, "dnd.spellManagementBackup.v1"])
      .forEach(key => globalScope.dndStorage?.removeItem(key));
    memories = { version: 1, classes: {}, manual: null };
  }
  function beginRestoreBatch() { batchDepth += 1; }
  function syncActiveSelection() {
    activeClass = currentClass(); activeLevel = currentLevel(); activeBackground = field("background")?.value || ""; activeRace = field("race")?.value || "";
  }
  function endRestoreBatch() {
    batchDepth = Math.max(0, batchDepth - 1);
    if (!batchDepth) { syncActiveSelection(); ownerClass = isCharacterClassId(activeClass) ? activeClass : ""; }
  }
  function withRestoreBatch(callback) {
    beginRestoreBatch();
    try { const result = callback(); if (result?.then) return result.finally(endRestoreBatch); endRestoreBatch(); return result; }
    catch (error) { endRestoreBatch(); throw error; }
  }
  globalScope.SpellManagement = Object.freeze({ version: VERSION, storageKeys: Object.freeze([MEMORY_KEY, NOTICE_KEY]),
    configure(options = {}) { hooks = { ...hooks, ...options }; }, isManual: () => manual, isSwitching: () => switching, canManage, getLimits, getLimitsByClass, spellClassOf,
    normalizeEntry, normalizeEntries, entryKey, getEntries, getLegacyEntries, getSheetEntries, getPreparationCounts,
    getLegacySpellIds: () => [...legacy], setLegacySpellIds, legacySource: LEGACY_SOURCE,
    // 法術目錄的自創法術換了（內容庫寫入、其他分頁改了內容庫）：法術頁、準備視窗、跑團等聽 spellmanagementchange 重畫。
    notifyCatalogChange() {
      hooks.onChange?.({ customSpells: true });
      globalScope.dispatchEvent(new CustomEvent("spellmanagementchange", { detail: { customSpells: true } }));
    },
    getPlayerEntries: () => clone(players), getSourceEntries: () => manual ? [] : clone(sources),
    getBlockingSpellSources, getBlockingSpellPreparations, isUserClassGrant, isRaceSpell,
    setPlayerEntries, replaceSources, addPlayerSpell, removePlayerSpell, getAvailabilityReason, isEntryAvailable, getFreeUse, setFreeUse, getFreeUseFlags: () => currentFreeUses(),
    getState, beforeApplyState, restoreState, finishRestore, clearMemories, setManual, confirmManual, previewMode, showMigrationNotice,
    canPersistCurrentState: () => !migrationPending,
    beginRestoreBatch, endRestoreBatch, withRestoreBatch, collectClassFeatureCantrips, getClassFeatureCantripControl, refreshVisibility });
  document.addEventListener("change", changeCharacterSelection, true);
  document.addEventListener("DOMContentLoaded", () => {
    syncActiveSelection(); if (!ownerClass && isCharacterClassId(activeClass)) ownerClass = activeClass;
    refreshVisibility();
  });
})(window);
