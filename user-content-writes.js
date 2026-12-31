"use strict";

// 各種作品的新增、修改與刪除經共用交易提交，再通知角色卡。
const createUserContentWrites = ({
  globalScope,
  session,
  store: { stableJson, writeLibrary, afterLibraryWrite },
  kinds: {
    ADD_LIMITS, EXTRA_LIMIT, SPELL_KEYS, SUBCLASS_LIMITS, CLASS_RESOURCE_KEY_PATTERN, isUserClassId,
    isUserBackgroundId, CLASS_OPTION_ADD_LIMITS
  },
  common: { copyState, extrasOf },
  classValidation: { classSubclassResource, subclassActionUseValid, classCanCast, normalizeClass },
  validation: { isBuiltInSpellName, normalizeSpell, optionLibraryClassReferenceProblem },
  ids: { createSpellId },
  characterClasses: { builtinClassEntries },
  catalogs: { setTransientBackgrounds },
  options: { afterClassOptionChange, afterLibraryChange }
}) => {
  function saveClass(value, { previous } = {}) {
    const record = normalizeClass(value);
    if (!record) return { ok: false, reason: "invalid" };
    return writeClass(record.id, record, previous);
  }

  function removeClass(id, { previous } = {}) {
    if (!isUserClassId(id)) return { ok: false, reason: "invalid" };
    return writeClass(id, null, previous);
  }

  function classResourceConflicts(library, record) {
    const children = library.subclasses.filter(item => item.class === record.id);
    const conflicts = children.flatMap(subclass => subclass.features.flatMap(feature => {
      const referenced = [...(feature.actions || []), { use: feature.state?.start?.use, level: feature.level }]
        .filter(action => action.use?.from === "class" && !subclassActionUseValid(subclass, feature, action, record));
      return [...new Set(referenced.map(action => action.use.key))].map(key => ({
        kind: "subclasses", name: subclass.name, detail: feature.name, key
      }));
    }));
    const byClass = new Map([[record.id, record]]);
    library.optionLibraries.forEach(option => {
      const key = option.spend?.key;
      if (option.spend?.from === "class" && CLASS_RESOURCE_KEY_PATTERN.exec(key)?.[1] === record.id
        && optionLibraryClassReferenceProblem(option, byClass, children)) {
        conflicts.push({ kind: "optionLibraries", name: option.name, key });
      }
    });
    return conflicts;
  }

  function writeClass(id, record, previous) {
    const result = writeLibrary(current => {
      const existing = current.classes.find(item => item.id === id) || null;
      if (previous !== undefined && stableJson(previous) !== stableJson(existing)) {
        return { fail: { reason: "changed", current: existing } };
      }
      const classes = current.classes.filter(item => item.id !== id);
      if (record) {
        if (!existing && classes.length >= ADD_LIMITS.classes) return { fail: { reason: "limit", kind: "classes", limit: ADD_LIMITS.classes } };
        const others = new Set([...classes.map(item => item.name), ...builtinClassEntries().map(([, rules]) => rules.name)]);
        if (record.name !== existing?.name && others.has(record.name)) return { fail: { reason: "name" } };
        const conflicts = current.subclasses.filter(item => item.class === id)
          .map(item => ({ id: item.id, name: item.name, features: item.features
            .filter(feature => !record.subclassLevels.includes(feature.level))
            .map(({ name, level }) => ({ name, level })) }))
          .filter(item => item.features.length);
        if (conflicts.length) return { fail: { reason: "subclassLevels", conflicts } };
        const castingConflicts = classCanCast(record)
          ? current.subclasses.filter(item => item.class === id && item.spellcasting).map(item => ({ id: item.id, name: item.name, kind: "subclasses" }))
          : current.spells.filter(item => item.classes.includes(id)).map(item => ({ id: item.spellId, name: item.nameZh, kind: "spells" }));
        if (castingConflicts.length) return { fail: { reason: "spellcastingInUse", conflicts: castingConflicts } };
        const resourceConflicts = classResourceConflicts(current, record);
        if (resourceConflicts.length) {
          return { fail: { reason: "resourceInUse", conflicts: resourceConflicts.map(entry => ({
            ...entry, resource: (classSubclassResource(id, entry.key, existing) || classSubclassResource(id, entry.key, record))?.label || ""
          })) } };
        }
        return { next: { ...current, classes: existing ? current.classes.map(item => item.id === id ? record : item) : [...classes, record] } };
      }
      return { next: { ...current, classes } };
    });
    return afterLibraryWrite(result, saved => {
      if (saved.ok) {
        refreshSubclassSheet({ classChanged: true });
        globalScope.saveAllFields?.();
        session.activeOverview?.refresh();
      }
      return saved;
    });
  }

  // 內容庫改動之後（本頁儲存、其他分頁改了）：重列專長選單、自訂背景頁（起源專長的名稱）與提醒。
  function refreshSheet() {
    if (typeof document === "undefined") return;
    globalScope.refreshFeatMenusForContentChange?.();
    if (isUserBackgroundId(document.getElementById("background")?.value || "")) globalScope.updateBackgroundFeature?.();
    // 依自訂內容的提醒（選項不在清單、精通、技能名額）立刻重算，不必重新整理。
    globalScope.updateClassFeatureChoiceReminder?.();
    // 自創法術：法術頁、準備視窗、跑團、商店與搜尋的清單重畫（SpellManagement 轉發 spellmanagementchange）。
    globalScope.SpellManagement?.notifyCatalogChange?.();
    // 自訂職業選項（4d）：職業頁魔能祈喚、超魔法清單最後的卡片與計數。
    globalScope.renderUserClassOptionViews?.();
  }

  /**
   * 編輯視窗：把一個專長寫進內容庫（新增，或取代同 ID 的那一筆；remove 時刪掉），先重讀那一格、只改這一筆。
   * 寫入成功後重列選單並立刻存角色（例如刪除時清掉的選擇）。回傳 writeLibrary 的結果。
   */
  async function commitFeat(feat, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.feats.some(work => work.id === feat.id
        && stableJson(work) !== stableJson(feat))) return { fail: { reason: "stale" } };
      const exists = current.feats.some(item => item.id === feat.id);
      const feats = remove ? current.feats.filter(item => item.id !== feat.id)
        : exists ? current.feats.map(item => item.id === feat.id ? feat : item) : [...current.feats, feat];
      if (!remove && !exists && feats.length > ADD_LIMITS.feats) return { fail: { reason: "limit", kind: "feats", limit: ADD_LIMITS.feats, over: feats.length - ADD_LIMITS.feats } };
      return { next: { ...current, feats } };
    }, { expectedRevision });
    if (result.ok) {
      refreshSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  /**
   * 自創法術的編輯視窗（tabletop-custom-spells.js）：把 values 寫進內容庫（spellId 省略是新增，給的話取代同編號那一筆）。
   * 名稱不能和內建法術或內容庫裡其他自創法術相同。回傳 { ok: true, spell } 或 { ok: false, reason }；
   * reason：duplicate（同名自創法術）、builtin（和內建法術同名）、not-found、invalid，與 writeLibrary 的原因。
   */
  // restore：另一個分頁剛刪了這一筆、玩家選「存回去」時，用原編號加回去。
  function saveSpell(values, spellId = "", { restore = false, expected } = {}) {
    if (session.writesLocked || globalScope.SHARE_MODE === true) return { ok: false, reason: "locked" };
    let saved = null;
    const result = writeLibrary(current => {
      const previous = current.spells.find(spell => spell.spellId === spellId) || null;
      const exists = Boolean(previous);
      if (expected !== undefined && stableJson(expected) !== stableJson(previous)) return { fail: { reason: "stale" } };
      if (spellId && !exists && !restore) return { fail: { reason: "not-found" } };
      if (!exists && current.spells.length >= ADD_LIMITS.spells) return { fail: { reason: "limit", kind: "spells", limit: ADD_LIMITS.spells, over: current.spells.length + 1 - ADD_LIMITS.spells } };
      const id = spellId || createSpellId(new Set(current.spells.map(spell => spell.spellId)));
      // 編輯時保留這一版不認得的欄位（之後的版本新增的）。
      const spell = normalizeSpell({ ...extrasOf(previous, SPELL_KEYS), resolution: previous?.resolution, ...values, spellId: id },
        { left: EXTRA_LIMIT }, new Map(current.classes.map(record => [record.id, record])));
      if (!spell) return { fail: { reason: "invalid" } };
      if (isBuiltInSpellName(spell.nameZh)) return { fail: { reason: "builtin" } };
      if (current.spells.some(item => item.spellId !== id && item.nameZh === spell.nameZh)) return { fail: { reason: "duplicate" } };
      saved = spell;
      return { next: { ...current, spells: exists ? current.spells.map(item => item.spellId === id ? spell : item) : [...current.spells, spell] } };
    });
    return afterLibraryWrite(result, written => {
      if (!written.ok) return written;
      refreshSheet();
      session.activeOverview?.refresh();
      return { ok: true, spell: copyState(saved) };
    });
  }

  /** 刪除自創法術（確認視窗與清掉目前角色的選擇在 tabletop-custom-spells.js）：只改內容庫那一筆。 */
  function removeSpell(spellId, { expected } = {}) {
    if (session.writesLocked || globalScope.SHARE_MODE === true) return { ok: false, reason: "locked" };
    const result = writeLibrary(current => {
      const previous = current.spells.find(spell => spell.spellId === spellId);
      if (!previous) return { fail: { reason: "not-found" } };
      if (expected && stableJson(expected) !== stableJson(previous)) return { fail: { reason: "stale" } };
      return { next: { ...current, spells: current.spells.filter(spell => spell.spellId !== spellId) } };
    });
    return afterLibraryWrite(result, saved => {
      if (saved.ok) {
        refreshSheet();
        session.activeOverview?.refresh();
      }
      return saved;
    });
  }

  async function commitSubclass(subclass, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.subclasses.some(work => work.id === subclass.id
        && stableJson(work) !== stableJson(subclass))) return { fail: { reason: "stale" } };
      const list = current.subclasses || [];
      const exists = list.some(item => item.id === subclass.id);
      const subclasses = remove ? list.filter(item => item.id !== subclass.id)
        : exists ? list.map(item => item.id === subclass.id ? subclass : item) : [...list, subclass];
      if (!remove && !exists && subclasses.length > ADD_LIMITS.subclasses) return { fail: { reason: "limit", kind: "subclasses", limit: ADD_LIMITS.subclasses, over: subclasses.length - ADD_LIMITS.subclasses } };
      if (!remove && !exists && subclasses.filter(item => item.class === subclass.class).length > SUBCLASS_LIMITS.perClass) {
        return { fail: { reason: "limit", kind: "subclasses", limit: SUBCLASS_LIMITS.perClass, perClass: true } };
      }
      return { next: { ...current, subclasses } };
    }, { expectedRevision });
    if (result.ok) {
      refreshSubclassSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 子職改了（新增、編輯、刪除、其他分頁）：子職選單、職業頁、規則與提醒重算。
  function refreshSubclassSheet({ classChanged = false } = {}) {
    if (typeof document === "undefined") return;
    if (classChanged) {
      globalScope.updateHitDieLabel?.();
      globalScope.syncHitDiceCountToLevel?.({ preserveCurrent: true });
      globalScope.syncProficiencyUseChecks?.();
      globalScope.syncClassSaveProficiencies?.();
      globalScope.syncClassToolRows?.();
      globalScope.refreshWeaponSelections?.();
      globalScope.MulticlassUI?.render?.();
    }
    globalScope.applySubclassChange?.();
    refreshSheet();
    globalScope.TabletopMode?.refresh?.();
  }

  async function commitRace(race, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.races.some(work => work.id === race.id
        && stableJson(work) !== stableJson(race))) return { fail: { reason: "stale" } };
      const list = current.races || [];
      const exists = list.some(item => item.id === race.id);
      const races = remove ? list.filter(item => item.id !== race.id) : exists ? list.map(item => item.id === race.id ? race : item) : [...list, race];
      if (!remove && !exists && races.length > ADD_LIMITS.races) return { fail: { reason: "limit", kind: "races", limit: ADD_LIMITS.races, over: races.length - ADD_LIMITS.races } };
      return { next: { ...current, races } };
    }, { expectedRevision });
    if (result.ok) {
      refreshRaceSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 種族改了（新增、編輯、刪除、其他分頁）：種族選單、種族頁、速度、體型、資源與提醒重算（index.html 的 applyUserRaceChange）。
  function refreshRaceSheet() {
    if (typeof document === "undefined") return;
    globalScope.applyUserRaceChange?.();
    refreshSheet();
  }

  async function commitBackground(background, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.backgrounds.some(work => work.id === background.id
        && stableJson(work) !== stableJson(background))) return { fail: { reason: "stale" } };
      const list = current.backgrounds || [];
      const exists = list.some(item => item.id === background.id);
      const backgrounds = remove ? list.filter(item => item.id !== background.id) : exists ? list.map(item => item.id === background.id ? background : item) : [...list, background];
      if (!remove && !exists && backgrounds.length > ADD_LIMITS.backgrounds) {
        return { fail: { reason: "limit", kind: "backgrounds", limit: ADD_LIMITS.backgrounds, over: backgrounds.length - ADD_LIMITS.backgrounds } };
      }
      return { next: { ...current, backgrounds } };
    }, { expectedRevision });
    if (result.ok) {
      // 寫進內容庫之後，同 ID 的暫時背景（本機搬家沒寫進去的）就不需要了。
      if (session.transientBackgrounds.some(item => item.id === background.id)) setTransientBackgrounds(session.transientBackgrounds.filter(item => item.id !== background.id));
      refreshBackgroundSheet();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 背景改了（新增、編輯、刪除、其他分頁）：背景選單、背景頁、專長列、工具列與提醒重算（index.html 的 applyUserBackgroundChange）。
  function refreshBackgroundSheet() {
    if (typeof document === "undefined") return;
    globalScope.applyUserBackgroundChange?.();
    refreshSheet();
  }

  async function commitClassOption(option, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.classOptions.some(work => work.id === option.id
        && stableJson(work) !== stableJson(option))) return { fail: { reason: "stale" } };
      const list = current.classOptions || [];
      const exists = list.some(item => item.id === option.id);
      const classOptions = remove ? list.filter(item => item.id !== option.id)
        : exists ? list.map(item => item.id === option.id ? option : item) : [...list, option];
      const sameKind = classOptions.filter(item => item.kind === option.kind).length;
      if (!remove && !exists && sameKind > CLASS_OPTION_ADD_LIMITS[option.kind]) {
        return { fail: { reason: "limit", kind: "classOptions", optionKind: option.kind, limit: CLASS_OPTION_ADD_LIMITS[option.kind], over: sameKind - CLASS_OPTION_ADD_LIMITS[option.kind] } };
      }
      return { next: { ...current, classOptions } };
    }, { expectedRevision });
    if (result.ok) {
      afterClassOptionChange();
      refreshSheet();
    }
    return result;
  }

  async function commitOptionLibrary(library, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.optionLibraries.some(work => work.id === library.id
        && stableJson(work) !== stableJson(library))) return { fail: { reason: "stale" } };
      const list = current.optionLibraries || [];
      const exists = list.some(item => item.id === library.id);
      const optionLibraries = remove ? list.filter(item => item.id !== library.id)
        : exists ? list.map(item => item.id === library.id ? library : item) : [...list, library];
      if (!remove && !exists && optionLibraries.length > ADD_LIMITS.optionLibraries) {
        return { fail: { reason: "limit", kind: "optionLibraries", limit: ADD_LIMITS.optionLibraries, over: optionLibraries.length - ADD_LIMITS.optionLibraries } };
      }
      return { next: { ...current, optionLibraries } };
    }, { expectedRevision });
    if (result.ok) {
      afterLibraryChange();
      refreshSheet();
    }
    return result;
  }

  // 生物改了（新增、編輯、刪除、其他分頁）：專長說明（{生物名稱} 的連結）、異獸夥伴區塊與提醒、開著的怪物資料視窗。
  function refreshCreatureViews() {
    if (typeof document === "undefined") return;
    refreshSheet();
    globalScope.syncBeastCompanionBlocks?.();
    globalScope.updateClassFeatureChoiceReminder?.();
    globalScope.BestiaryViewer?.refresh?.();
    // 德魯伊荒野形態（5e）：自創野獸改了、刪了，清單與目前形態跟著換。
    if (globalScope.TabletopMode?.getMode?.() === "tabletop") globalScope.TabletopMode.refresh?.();
    globalScope.TabletopDruid?.render?.();
  }

  async function commitCreature(creature, { remove = false, expectedRevision } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.creatures.some(work => work.id === creature.id
        && stableJson(work) !== stableJson(creature))) return { fail: { reason: "stale" } };
      const list = current.creatures || [];
      const exists = list.some(item => item.id === creature.id);
      const creatures = remove ? list.filter(item => item.id !== creature.id) : exists ? list.map(item => item.id === creature.id ? creature : item) : [...list, creature];
      if (!remove && !exists && creatures.length > ADD_LIMITS.creatures) return { fail: { reason: "limit", kind: "creatures", limit: ADD_LIMITS.creatures, over: creatures.length - ADD_LIMITS.creatures } };
      return { next: { ...current, creatures } };
    }, { expectedRevision });
    if (result.ok) {
      refreshCreatureViews();
      globalScope.saveAllFields?.();
    }
    return result;
  }

  // 寫進內容庫；renames（[[舊目錄名稱, 新目錄名稱]]）交給 sheet-attacks.js 的 afterUserItemsChange()，同一批更新目前角色的裝備欄位再對應物品欄（規劃 22.6 第 3 點）。
  let pendingItemRenames = [];
  async function commitItem(item, { remove = false, expectedRevision, renames = [] } = {}) {
    const result = await writeLibrary(current => {
      if (session.workspaceOptions && remove && current.items.some(work => work.id === item.id
        && stableJson(work) !== stableJson(item))) return { fail: { reason: "stale" } };
      const list = current.items || [];
      const exists = list.some(entry => entry.id === item.id);
      const items = remove ? list.filter(entry => entry.id !== item.id) : exists ? list.map(entry => entry.id === item.id ? item : entry) : [...list, item];
      if (!remove && !exists && items.length > ADD_LIMITS.items) return { fail: { reason: "limit", kind: "items", limit: ADD_LIMITS.items, over: items.length - ADD_LIMITS.items } };
      return { next: { ...current, items } };
    }, {
      expectedRevision,
      beforeAdopt() {
        pendingItemRenames = renames;
        // 武器改名也要換掉目前角色按名稱保存的武器精通，交易失敗時保留原值。
        renames.forEach(([from, to]) => Object.values(session.subclassPicks).forEach(picks => {
          if (Array.isArray(picks?.mastery)) picks.mastery = picks.mastery.map(value => value === from ? to : value);
        }));
      }
    });
    if (result.ok) globalScope.saveAllFields?.();
    return result;
  }

  // 掛上自訂物品之後（開頁、儲存、刪除、其他分頁改了內容庫）：通知 index.html 重畫裝備下拉與物品欄、重算效果。
  function notifyItemsChange() {
    const renames = pendingItemRenames;
    pendingItemRenames = [];
    globalScope.afterUserItemsChange?.(renames);
  }

  return Object.freeze({
    saveClass, removeClass, refreshSheet, commitFeat, saveSpell, removeSpell, commitSubclass, refreshSubclassSheet,
    commitRace, refreshRaceSheet, commitBackground, refreshBackgroundSheet, commitClassOption, commitOptionLibrary,
    refreshCreatureViews, commitCreature, commitItem, notifyItemsChange
  });
};
