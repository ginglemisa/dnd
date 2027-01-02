"use strict";

// 整理角色備份與分享所需的作品。兩者保留的範圍不同。
const createUserContentBackup = ({
  globalScope,
  session,
  format: { isPlainObject, VERSION },
  store: { getExportState },
  kinds: {
    KINDS, isUserClassId, itemId, USER_CLASS_FEATURE_ID_PATTERN, USER_CLASS_OPTION_ID_PATTERN, isClassPickSource,
    isUserClassOptionId, isUserCreatureId, isUserBackgroundId
  },
  common: { copyState },
  effects: { resolveGrantedRow },
  characterClasses: {
    activeUserClassFeatures, classChoiceSources, subclassOptionState, effectiveSubclassOptions,
    eligibleArmorModeArmor, armorModeOption
  },
  catalogs: {
    shownBackgrounds, userRuleReferenceIds, referencedCreatureIds, itemCatalogName, itemBaseItemId
  },
  options: { classOptionById, parseLibraryPickId, libraryAppliesTo }
}) => {
  // 資料裡用到的自訂作品 ID：任何一個字串值剛好是作品 ID（專長選單、自行管理列、自訂背景的起源專長；法術選擇、卷軸）。
  // 只看值、不看鍵（免費次數的鍵是格子，不帶法術 ID）。
  function collectUsedIds(data, ids) {
    const used = new Set();
    const pending = [data];
    let nodes = 0;
    while (pending.length && nodes < 50000) {
      const value = pending.pop();
      nodes += 1;
      if (typeof value === "string") {
        if (ids.has(value)) used.add(value);
      } else if (value && typeof value === "object") {
        Object.entries(value).forEach(([key, child]) => { if (key !== "__userContent") pending.push(child); });
      }
    }
    return used;
  }

  const backupEquipmentFields = ["mainHand", "offHand", "armor", "main2WeaponItem", "main2ShieldItem"];
  const backupMasteryFields = classId => new Set((globalScope.getClassPicks?.(classId, 20, { kind: "weaponMastery" }) || [])
    .flatMap(({ pick }) => pick.fields));

  function mapBackupMasteryFields(values, classId, rename) {
    const fields = backupMasteryFields(classId);
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key,
      fields.has(key) || /^derived-feat-.+-user-mastery-[1-9]$/u.test(key) ? rename(value) : value]));
  }

  // 工作區合併的 ID 對照也可能指向上次加入的副本。用兩份資料庫取得實際目錄名稱，並只更新存裝備名稱的欄位。
  function planBackupEquipmentRemaps(source, library, remaps) {
    const itemIds = new Map(remaps.filter(move => move.kind === "items").map(({ sourceId, id }) => [sourceId, id]));
    const targetItems = new Map((library?.items || []).map(item => [item.id, item]));
    const names = new Map();
    const weapons = new Map();
    const bases = new Map();
    const basesByName = new Map();
    for (const item of source?.items || []) {
      const target = targetItems.get(itemIds.get(item.id) || item.id);
      if (!target || item.name === target.name) continue;
      const from = itemCatalogName(item);
      const to = itemCatalogName(target);
      names.set(from, to);
      if (item.kind === "weapon") weapons.set(from, to);
      const base = itemBaseItemId(item);
      const nextBase = itemBaseItemId(target);
      if (base && nextBase && base !== nextBase) {
        bases.set(item.id, { from: base, to: nextBase });
        basesByName.set(base, nextBase);
      }
    }
    if (!names.size) return null;
    const renameWeapon = name => weapons.get(name) ?? name;
    const renameEquipment = record => Object.fromEntries(backupEquipmentFields.filter(key => Object.hasOwn(record, key))
      .map(key => [key, names.get(record[key]) ?? record[key]]));
    return {
      character(state) {
        const next = { ...(weapons.size ? mapBackupMasteryFields(state, state.class, renameWeapon) : state), ...renameEquipment(state) };
        if (isPlainObject(state.droppedHands)) next.droppedHands = { ...state.droppedHands, ...renameEquipment(state.droppedHands) };
        if (Array.isArray(state.__inventory?.items) && bases.size) {
          const items = state.__inventory.items.map(item => {
            if (item.magic) {
              const base = bases.get(item.magic.id);
              return base && (!item.itemId || item.itemId === base.from) ? { ...item, itemId: base.to } : item;
            }
            const itemId = basesByName.get(item.itemId);
            return itemId && itemId !== item.itemId ? { ...item, itemId } : item;
          });
          next.__inventory = { ...state.__inventory, items };
        }
        if (!weapons.size) return next;
        if (Array.isArray(state.__multiclass?.classes)) next.__multiclass = { ...state.__multiclass, classes: state.__multiclass.classes.map(entry =>
          entry.options?.values ? { ...entry, options: { ...entry.options, values: mapBackupMasteryFields(entry.options.values, entry.classId, renameWeapon) } } : entry) };
        if (Array.isArray(state.__managedFeatRows)) next.__managedFeatRows = state.__managedFeatRows.map(entry =>
          Array.isArray(entry?.userMasteries) ? { ...entry, userMasteries: entry.userMasteries.map(renameWeapon) } : entry);
        if (isPlainObject(state.__userContentPicks)) next.__userContentPicks = Object.fromEntries(Object.entries(state.__userContentPicks)
          .map(([id, picks]) => [id, Array.isArray(picks?.mastery) ? { ...picks, mastery: picks.mastery.map(renameWeapon) } : picks]));
        return next;
      },
      classMemories(memory) {
        if (!weapons.size || !isPlainObject(memory?.classes)) return memory;
        return { ...memory, classes: Object.fromEntries(Object.entries(memory.classes).map(([id, entry]) => [id,
          isPlainObject(entry?.values) ? { ...entry, values: mapBackupMasteryFields(entry.values, id, renameWeapon) } : entry])) };
      }
    };
  }

  const actionDescriptions = preferences => Array.isArray(preferences?.customActions)
    ? preferences.customActions.map(action => action?.description).filter(value => typeof value === "string") : [];

  // 純角色備份帶上作品的完整定義。從存檔的值和衍生 ID 找直接參照，再沿作品參照找間接依賴。
  function getBackupDependencies(character, library = getExportState(), { includeAvailable = true, settings = {} } = {}) {
    if (!library) return null;
    const works = new Map(KINDS.flatMap(kind => (library[kind] || []).map(work => [itemId(kind, work), { kind, work }])));
    const ruleReferenceIds = userRuleReferenceIds(library);
    const creaturesByName = new Map((library.creatures || []).map(work => [work.name, work.id]));
    const used = new Set();
    const queue = [];
    const attachments = new Set();
    const attachmentIds = new Set((library.optionLibraries || []).map(optionLibrary => optionLibrary.attach?.id));
    const spellIds = (library.spells || []).map(work => work.spellId);
    const add = id => {
      if (!works.has(id) || used.has(id)) return;
      used.add(id);
      queue.push(works.get(id));
    };
    const scan = value => {
      if (typeof value === "string") {
        if (value.startsWith("ws:")) {
          add(value.slice(3));
          return;
        }
        if (attachmentIds.has(value)) attachments.add(value);
        add(value);
        for (const match of value.matchAll(/(?:^|[^a-z0-9])(user-(?:cl|sc|feat|race|bg|co|ol|item|creature)-[a-z0-9]{8})(?=$|[^a-z0-9])/gu)) {
          add(match[1]);
        }
        if (value.includes("custom-spell-") && !works.has(value)) {
          spellIds.forEach(id => { if (value.endsWith(id)) add(id); });
        }
        if (value.includes("{")) ruleReferenceIds(value).forEach(add);
      } else if (Array.isArray(value)) value.forEach(scan);
      else if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
          if (key === "__userContent" || key === "mergeSourceId" || key === "nameEn") continue;
          scan(key);
          scan(child);
        }
      }
    };
    // 背景的自選語言按作品 ID 保存。只有目前選用的背景算相依，之前選過的不帶。
    scan(character?.__userContentPicks ? { ...character, __userContentPicks: Object.fromEntries(Object.entries(character.__userContentPicks)
      .filter(([id]) => !isUserBackgroundId(id) || id === character.background)) } : character);
    // 大括號也用於表格編號及骰式。只在會連結生物的說明文字中解析名稱。
    const addCreatures = texts => referencedCreatureIds(texts, creaturesByName).forEach(add);
    addCreatures(actionDescriptions(character?.__tabletopActionPreferences));
    for (const key of ["dnd.tabletopActionPreferences.v1", "dnd.spellManagementMemories.v1",
      "dnd.spellManagementBackup.v1", "dnd.classOptionMemories.v1"]) {
      if (!settings[key]) continue;
      try {
        const preferences = JSON.parse(settings[key]);
        scan(preferences);
        if (key === "dnd.tabletopActionPreferences.v1") addCreatures(actionDescriptions(preferences));
      } catch (_error) { /* 角色設定的驗證與還原由其模組處理。 */ }
    }
    // 舊存檔的穿戴名稱可能沒有綁定物品 UID。
    const equippedNames = new Set(backupEquipmentFields.flatMap(key => [character?.[key], character?.droppedHands?.[key]]).filter(Boolean));
    (library.items || []).forEach(item => {
      if (equippedNames.has(item.name) || equippedNames.has(itemCatalogName(item))) add(item.id);
    });
    const characterClasses = new Set([character?.class, ...(character?.__multiclass?.classes || []).map(entry => entry.classId)]);
    const usesCustomClass = id => characterClasses.has(id) && isUserClassId(id);
    if (includeAvailable) {
      (library.spells || []).forEach(spell => { if (spell.classes.some(usesCustomClass)) add(spell.spellId); });
    }
    for (let cursor = 0; cursor <= queue.length; cursor += 1) {
      if (includeAvailable) {
        (library.optionLibraries || []).forEach(optionLibrary => {
          if (attachments.has(optionLibrary.attach?.id) || used.has(optionLibrary.attach?.id)) add(optionLibrary.id);
        });
      }
      if (cursor < queue.length) {
        const { kind, work } = queue[cursor];
        scan(work);
        addCreatures(UserFormulaLinks.referenceTexts(work, kind));
      }
    }
    return { version: VERSION, ...Object.fromEntries(KINDS.map(kind => [kind,
      copyState((library[kind] || []).filter(work => used.has(itemId(kind, work))))])) };
  }

  // 分享只帶主職能力目前生效的選項與能還原穿戴 UID 的護甲模式。JSON 和自動存檔保留所有選擇。
  function getShareContentPicks(data) {
    const stored = isPlainObject(data?.__userContentPicks) ? data.__userContentPicks : {};
    // 自創背景只帶目前選用而且找得到的那一個的自選語言。
    const picks = Object.fromEntries(Object.entries(stored).filter(([id]) => !isUserBackgroundId(id)
      || (id === data.background && shownBackgrounds().some(background => background.id === id))));
    if (!Object.keys(picks).some(isClassPickSource)) return picks;
    const active = new Map(classChoiceSources(activeUserClassFeatures(globalScope.getCharacterClassEntries?.(data, { blank: 0 }) || [], picks), picks)
      .map(entry => [entry.id, entry]));
    return Object.fromEntries(Object.entries(picks).flatMap(([id, stored]) => {
      if (USER_CLASS_OPTION_ID_PATTERN.test(id)) {
        const choice = active.get(id)?.feature;
        const keys = choice?.feat ? ["feat"] : choice?.spells ? ["spell1", "spell2"] : [];
        const selected = Object.fromEntries(keys.filter(key => stored[key]).map(key => [key, stored[key]]));
        return Object.keys(selected).length ? [[id, selected]] : [];
      }
      if (!USER_CLASS_FEATURE_ID_PATTERN.test(id)) return [[id, stored]];
      const { options, armorMode, ...other } = stored;
      const entry = active.get(id);
      if (!entry?.feature.feat) delete other.feat;
      if (entry && options) {
        const { record, feature, level } = entry;
        const effective = subclassOptionState(record, feature, id, level, options).effective;
        if (effective.length) other.options = effective;
      }
      if (entry && armorMode && data.__inventory?.equipped?.armor === armorMode.uid
        && data.__inventory.items?.some(item => item.uid === armorMode.uid)
        && eligibleArmorModeArmor(entry)?.uid === armorMode.uid && armorModeOption(entry, armorMode.optionId)) {
        other.armorMode = { ...armorMode };
      }
      return Object.keys(other).length ? [[id, other]] : [];
    }));
  }

  /**
   * 分享用：只帶分享資料（data，已去掉不分享的欄位）裡有用到的自訂作品；都沒用到時回傳 null。
   * 還沒實作、不認得的種類與頂層不認得的欄位不帶（這一版不知道角色用了哪些）。
   */
  function getShareState(data) {
    const contentPicks = isPlainObject(data?.__userContentPicks) ? data.__userContentPicks : {};
    const otherPicks = Object.fromEntries(Object.entries(contentPicks).filter(([id]) => !isClassPickSource(id)));
    const { userClassEntities, ...shareData } = data || {};
    const used = collectUsedIds({ ...shareData, __userContentPicks: otherPicks }, new Set([...session.state.feats.map(feat => feat.id), ...(session.state.subclasses || []).map(subclass => subclass.id), ...(session.state.races || []).map(race => race.id),
      ...(session.state.spells || []).map(spell => spell.spellId), ...(session.state.classOptions || []).map(option => option.id), ...(session.state.creatures || []).map(creature => creature.id),
      ...(session.state.items || []).map(item => item.id), ...shownBackgrounds().map(background => background.id)]));
    if (Array.isArray(userClassEntities)) userClassEntities.forEach(entry => {
      if (isUserCreatureId(entry?.templateId)) used.add(entry.templateId);
    });
    const otherClasses = data?.__multiclass?.enabled === true && Array.isArray(data.__multiclass.classes) ? data.__multiclass.classes : [];
    const characterClasses = new Set([data?.class, ...otherClasses.map(entry => entry.classId)]);
    const activeClassFeatures = classChoiceSources(activeUserClassFeatures(globalScope.getCharacterClassEntries?.(data, { blank: 0 }) || [], contentPicks), contentPicks);
    activeClassFeatures.forEach(({ record, feature, id, level }) => {
      if (feature.feat && contentPicks[id]?.feat?.[0]) used.add(contentPicks[id].feat[0]);
      if (isUserCreatureId(feature.deployable?.creatureId)) used.add(feature.deployable.creatureId);
      if (feature.crafting) {
        const savedOptions = contentPicks[id]?.options;
        const selected = subclassOptionState(record, feature, id, level, Array.isArray(savedOptions) ? savedOptions : []);
        effectiveSubclassOptions(selected).forEach(({ item }) => {
          if (item.template?.kind === "magic") used.add(item.template.id);
        });
      }
    });
    // 自訂背景（第 8 步）：角色的背景欄（#background）的值（含本機搬家還沒寫進內容庫的）；起源專長是自創專長時一起帶，分享頁才給得出背景專長。
    const backgrounds = shownBackgrounds().filter(background => used.has(background.id));
    backgrounds.forEach(background => { if (background.feat) used.add(background.feat.id); });
    const feats = session.state.feats.filter(feat => used.has(feat.id));
    // 自訂子職：角色的子職欄（#subclass）的值。
    const subclasses = (session.state.subclasses || []).filter(subclass => used.has(subclass.id));
    // 分享仍帶職業與原有能力說明，但不把指向私人卡的部署設定交給觀看者。
    const classes = session.state.classes.filter(record => characterClasses.has(record.id) || subclasses.some(subclass => subclass.class === record.id))
      .map(record => ({ ...record, features: record.features.map(feature => {
        if (!globalScope.BestiaryCatalog?.isMMId?.(feature.deployable?.creatureId)) return feature;
        const { deployable, ...shared } = feature;
        return shared;
      }) }));
    classes.forEach(record => (record.equipment?.A.items || []).forEach(item => {
      if (item.kind === "magic") used.add(item.id);
    }));
    // 自訂種族：角色的種族欄（#race）的值。
    const races = (session.state.races || []).filter(race => used.has(race.id));
    // 自創法術：準備與法術書、能力自選欄位、物品欄的卷軸與儲法、舊資料的額外法術，都由 collectUsedIds 遞迴讀取。
    // 自訂職業選項：角色的 __userClassOptions（勾了的作品 ID）；先決條件指到的其他自訂祈喚也帶，分享頁才判斷得出條件。
    const usedOptions = new Set((session.state.classOptions || []).filter(option => used.has(option.id)).map(option => option.id));
    (session.state.classOptions || []).filter(option => usedOptions.has(option.id)).forEach(option => {
      if (isUserClassOptionId(option.prereq?.invocation) && classOptionById(option.prereq.invocation)) usedOptions.add(option.prereq.invocation);
    });
    const classOptions = (session.state.classOptions || []).filter(option => usedOptions.has(option.id));
    // 帶上的作品「指定」的自創法術（給予法術、祈喚的給予法術）也帶，分享頁才找得到（玩家選的自創法術是角色資料裡的值，上面已經算到）。
    [...feats, ...subclasses.flatMap(subclass => subclass.features), ...races.flatMap(race => race.traits)]
      .forEach(holder => (holder.spells || []).forEach(row => { if (row.spell) used.add(row.spell); }));
    classOptions.forEach(option => { if (option.spell?.id) used.add(option.spell.id); });
    // 選項庫（21.37）：掛在角色目前的職業、子職、專長、種族上的庫，只帶角色勾的選項（加上先決條件指到的）；
    // 掛的自訂子職、專長、種族本來就是角色用到的作品（上面已經算到）。
    const libraryPickLists = isPlainObject(data?.__userClassOptions?.libraries) ? data.__userClassOptions.libraries : {};
    activeClassFeatures.forEach(({ feature, id, level }) => {
      (feature.spells || []).filter(row => (row.level || 0) <= level).forEach(row => {
        const spell = row.spell || resolveGrantedRow(row, contentPicks[id]);
        if (spell) used.add(spell);
      });
    });
    const classEntries = globalScope.getCharacterClassEntries?.(data) || [];
    const optionLibraries = (session.state.optionLibraries || []).filter(library => libraryAppliesTo(library, classEntries)).map(library => {
      const picked = new Set((Array.isArray(libraryPickLists[library.id]) ? libraryPickLists[library.id] : []).map(pickId => parseLibraryPickId(pickId)?.n).filter(Boolean));
      for (let round = 0; round < 4; round += 1) {
        library.options.filter(option => picked.has(option.n) && option.prereq?.option !== undefined).forEach(option => picked.add(option.prereq.option));
      }
      return { ...library, options: library.options.filter(option => picked.has(option.n)) };
    });
    optionLibraries.forEach(library => library.options.forEach(option => (option.spells || []).forEach(row => { if (row.spell) used.add(row.spell); })));
    // 說明可連帶引用其他作品。先加入角色已有的物品、法術、生物，再沿引用查找，每件作品只掃一次。
    const referenceWorks = new Map(["spells", "items", "creatures"].flatMap(kind =>
      session.state[kind].map(work => [itemId(kind, work), { kind, work }])));
    const ruleReferenceIds = userRuleReferenceIds(session.state);
    const queued = new Set([...referenceWorks.keys()].filter(id => used.has(id)));
    const queue = Object.entries({ feats, classes, subclasses, races, classOptions, optionLibraries })
      .flatMap(([kind, works]) => works.map(work => ({ kind, work })));
    queue.push({ texts: actionDescriptions(data?.__tabletopActionPreferences) }, ...[...queued].map(id => referenceWorks.get(id)));
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const { kind, work, texts = UserFormulaLinks.referenceTexts(work, kind) } = queue[cursor];
      const itemSpells = kind === "items" ? (work.spells || []).map(row => row.spell) : [];
      const references = [...itemSpells, ...texts.flatMap(ruleReferenceIds), ...referencedCreatureIds(texts)];
      for (const id of references) {
        if (queued.has(id) || !referenceWorks.has(id)) continue;
        used.add(id);
        queued.add(id);
        queue.push(referenceWorks.get(id));
      }
    }
    const spells = session.state.spells.filter(spell => used.has(spell.spellId));
    const creatures = session.state.creatures.filter(creature => used.has(creature.id));
    const items = session.state.items.filter(item => used.has(item.id));
    return feats.length || classes.length || subclasses.length || races.length || spells.length || classOptions.length || creatures.length || items.length || backgrounds.length || optionLibraries.length
      ? copyState({ version: VERSION, feats, ...(classes.length ? { classes } : {}), ...(subclasses.length ? { subclasses } : {}), ...(races.length ? { races } : {}), ...(spells.length ? { spells } : {}),
        ...(items.length ? { items } : {}), ...(backgrounds.length ? { backgrounds } : {}), ...(classOptions.length ? { classOptions } : {}),
        ...(creatures.length ? { creatures } : {}), ...(optionLibraries.length ? { optionLibraries } : {}) }) : null;
  }

  return Object.freeze({ planBackupEquipmentRemaps, getBackupDependencies, getShareContentPicks, getShareState });
};
