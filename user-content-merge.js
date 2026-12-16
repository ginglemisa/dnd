"use strict";

// 規劃內容庫合併、重複作品比對、撞號改編與相依重寫。寫入由內容庫統一提交。
const createUserContentMerge = ({
  globalScope,
  store: { stableJson, inspectLibrarySnapshot, readStoredLibrary, checkLibrarySize },
  kinds: {
    ADD_LIMITS, SPELL_ID_PATTERN, FEAT_ID_PATTERN, SUBCLASS_LIMITS, CLASS_RESOURCE_KEY_PATTERN, isUserClassId, isUserClassOptionId, isUserItemId,
    CLASS_OPTION_ADD_LIMITS, OFFICIAL_LIBRARY_NAMES, rawKindLimit, libraryKinds, topLevelExtrasOf, rawItemId,
    itemId, itemName, IMPLEMENTED_KINDS, READ_COUNT_LIMITS, subclassFeatureId
  },
  common: { nameBase, classLabel, copyState, tabletopHints },
  classValidation: { classCraftingTemplates },
  creatureValidation: { creatureNameProblem },
  itemValidation: { isBuiltinItemName },
  validation: { isBuiltInSpellName, spellClassesInOrder, inspectLibrary },
  ids: {
    createWorkId, createFeatId, createSpellId, createSubclassId, createRaceId, createBackgroundId,
    createClassOptionId, createCreatureId, createItemId
  },
  characterClasses: { builtinClassEntries },
  catalogs: { builtinBackgroundNameList, toCreatureCard },
  options: { builtinClassOptionNames }
}) => {
  // 同名時名稱加遞增的編號「(2)」「(3)」，不疊成「(2)(2)」。
  function numberedName(name, taken, reserved = () => false) {
    const base = nameBase(name);
    for (let number = 2; number < 1000; number += 1) {
      const candidate = `${base}(${number})`;
      if (!taken.has(candidate) && !reserved(candidate)) return candidate;
    }
    return null;
  }

  // 把 source 併進 current（15.4）：同 ID 同內容略過；同 ID 不同內容換新 ID（兩筆都留）；名稱和既有的相同時加編號；超過上限整份拒絕。
  // 還沒實作或不認得的種類：相同的略過，其他加在後面；編號相同、內容不同時這一版不知道怎麼改，整份拒絕（unsupported）。
  // 超過上限的失敗帶 { kind, limit, over（超過幾筆）, current（本機原有幾筆） }。
  // 同一份檔案加入兩次不多東西：上一次另存的那筆（換了編號或名稱加了「(2)」，其他都一樣）也算已經有了。
  // 只在檔案這一筆的編號已經被本機另一筆用掉時才這樣比（否則它照原編號加入，角色的引用才對得上）。
  function remapHintStates(value, states) {
    for (const hint of tabletopHints(value)) {
      for (const key of ["while", "unless"]) {
        if (states.has(hint[key])) hint[key] = states.get(hint[key]);
      }
    }
  }

  function copyWorkWithId(work, id) {
    const copy = copyState(work);
    if (copy.id === id) return copy;
    const states = new Map(copy.features.filter(feature => feature.state)
      .map(feature => [subclassFeatureId(copy, feature), subclassFeatureId({ id }, feature)]));
    copy.id = id;
    const move = (entry, key) => {
      if (states.has(entry?.[key])) entry[key] = states.get(entry[key]);
    };
    copy.features.forEach(feature => {
      (feature.stateGrants || []).forEach(entry => move(entry, "state"));
      remapHintStates(feature, states);
      (feature.actions || []).forEach(action => move(action, "while"));
    });
    return copy;
  }

  function copyRaceWithId(race, id) {
    const copy = copyState(race);
    if (copy.id === id) return copy;
    copy.id = id;
    copy.traits.forEach(trait => {
      const oldId = `${race.id}-t${trait.n}`, newId = `${id}-t${trait.n}`;
      (trait.stateGrants || []).forEach(grant => { if (grant.state === oldId) grant.state = newId; });
      remapHintStates(trait, new Map([[oldId, newId]]));
    });
    return copy;
  }

  function copyFeatWithId(feat, id) {
    const copy = copyState(feat);
    copy.id = id;
    if (feat.state && feat.id !== id) {
      for (const grant of copy.stateGrants || []) if (grant.state === feat.id) grant.state = id;
      const states = new Map([[feat.id, id]]);
      for (const effect of copy.effects) remapHintStates(effect, states);
    }
    return copy;
  }

  function remapClassResource(key, classes) {
    const match = CLASS_RESOURCE_KEY_PATTERN.exec(key);
    const id = match && classes.get(match[1]);
    return id ? `${id}-f${match[2]}-r` : key;
  }

  function remapSubclassClass(subclass, classes) {
    const classId = classes.get(subclass.class);
    if (!classId || classId === subclass.class) return subclass;
    const copy = { ...copyState(subclass), class: classId };
    const remapUse = use => {
      if (use?.from === "class") use.key = remapClassResource(use.key, classes);
    };
    copy.features.forEach(feature => {
      (feature.actions || []).forEach(action => remapUse(action.use));
      remapUse(feature.state?.start?.use);
    });
    return copy;
  }

  const sameWorkExceptCopy = (existing, incoming) => nameBase(existing.name) === nameBase(incoming.name)
    && stableJson({ ...existing, id: incoming.id, name: incoming.name }) === stableJson(incoming);
  const withoutMergeSource = ({ mergeSourceId, ...record }) => record;

  // 撞號副本只對應原始作品 ID。保留同一份檔案的所有直接 ID，避免把同名、同內容的另一件作品拿來當副本。
  function findMergedWork(incoming, direct, current, sourceIds, claimed, { copyWithId = item => item, legacy = false } = {}) {
    const value = withoutMergeSource(incoming);
    const same = item => sameWorkExceptCopy(withoutMergeSource(copyWithId(item, incoming.id)), value);
    if (direct && same(direct)) return direct;
    const available = item => !sourceIds.has(item.id) && !claimed.has(item.id);
    return current.find(item => item.mergeSourceId === incoming.id && available(item) && same(item))
      || (legacy && direct ? current.find(item => !item.mergeSourceId && available(item) && same(item)) : null);
  }

  const sameSpellExceptCopy = (existing, incoming) => nameBase(existing.nameZh) === nameBase(incoming.nameZh)
    && stableJson({ ...existing, spellId: incoming.spellId, nameZh: incoming.nameZh }) === stableJson(incoming);

  function remapGrantedSpellIds(holder, remap) {
    if (!holder.spells?.some(row => row.spell)) return holder;
    return { ...holder, spells: holder.spells.map(row => row.spell ? { ...row, spell: remap(row.spell) } : row) };
  }

  const classSpellReferenceIds = record => [...(record.spellcasting.spells || []),
    ...record.features.flatMap(feature => (feature.spells || []).map(row => row.spell).filter(Boolean))];

  function remapClassSpellIds(record, remap) {
    const casting = record.spellcasting;
    const spellcasting = casting.spells ? { ...casting, spells: casting.spells.map(remap) } : casting;
    return { ...record, spellcasting, features: record.features.map(feature => remapGrantedSpellIds(feature, remap)) };
  }

  function remapSpellClassIds(spell, classes) {
    const resolution = spell.resolution?.map(step => {
      const add = step.effect?.add;
      const classId = add?.source === "class-level" ? classes.get(add.classId) : null;
      if (!classId || classId === add.classId) return step;
      return { ...step, effect: { ...step.effect, add: { ...add, classId } } };
    });
    return { ...spell, classes: spellClassesInOrder(spell.classes.map(id => classes.get(id) || id)),
      ...(resolution ? { resolution } : {}) };
  }

  // 法表與能力可指自創法術，法術的職業清單與結算也可引用自創主職。先規劃兩類的 ID，再比對改寫後的內容與本機副本。
  // 主職最多三件，逐一考慮同編號、之前的撞號副本或新作品。定下主職 ID 後即可唯一比對法術，不必排列法術的組合。
  function planClassSpellMerge(current, source, mode, copyId) {
    const sourceClassIds = new Set(source.classes.map(record => record.id));
    const sourceSpellIds = new Set(source.spells.map(spell => spell.spellId));
    const takenClassIds = new Set([...current.classes.map(record => record.id), ...sourceClassIds]);
    const takenSpellIds = new Set([...current.spells.map(spell => spell.spellId), ...sourceSpellIds]);
    const referencedSpells = new Set(source.classes.flatMap(classSpellReferenceIds));
    const withoutSpellIds = record => remapClassSpellIds(withoutMergeSource(copyWorkWithId(record, "")), () => "");
    const choices = source.classes.map(record => {
      const direct = current.classes.find(item => item.id === record.id);
      const prior = current.classes.filter(item => !sourceClassIds.has(item.id) && item.mergeSourceId === record.id);
      const matches = [direct, ...prior].filter(item => item && sameWorkExceptCopy(withoutSpellIds(item), withoutSpellIds(record)));
      const alternative = direct ? copyId(record.id, () => createWorkId("user-cl-", takenClassIds)) : record.id;
      takenClassIds.add(alternative);
      return matches.map(existing => ({ record, id: existing.id, existing })).concat({ record, id: alternative, existing: null });
    });
    const spellCopies = new Map();
    function planSpells(movedClasses, requiredSpells) {
      const claimed = new Set();
      return source.spells.map(record => {
        const spell = remapSpellClassIds(record, movedClasses);
        const direct = current.spells.find(item => item.spellId === spell.spellId);
        const available = item => !sourceSpellIds.has(item.spellId) && !claimed.has(item.spellId);
        const same = item => sameSpellExceptCopy(withoutMergeSource(item), withoutMergeSource(spell));
        const prior = current.spells.filter(item => item.mergeSourceId === spell.spellId && available(item) && same(item));
        const legacy = direct && !referencedSpells.has(spell.spellId) && !spell.classes.some(isUserClassId)
          ? current.spells.find(item => !item.mergeSourceId && available(item) && same(item)) : null;
        const matches = [...(direct && same(direct) ? [direct] : []), ...prior, ...(legacy ? [legacy] : [])];
        const required = requiredSpells.get(spell.spellId);
        const existing = required ? matches.find(item => item.spellId === required) : matches[0];
        if (existing) {
          claimed.add(existing.spellId);
          return { record: spell, id: existing.spellId, existing };
        }
        if (!direct) return { record: spell, id: spell.spellId, existing: null };
        if (!spellCopies.has(spell.spellId)) {
          const id = copyId(spell.spellId, () => createSpellId(takenSpellIds));
          takenSpellIds.add(id);
          spellCopies.set(spell.spellId, id);
        }
        return { record: spell, id: spellCopies.get(spell.spellId), existing: null };
      });
    }
    let best = null;
    function evaluate(selected) {
      const movedClasses = new Map(selected.map(({ record, id }) => [record.id, id]));
      const requiredSpells = new Map();
      for (const { record, existing } of selected) {
        if (!existing) continue;
        const from = classSpellReferenceIds(record);
        const to = classSpellReferenceIds(existing);
        if (from.length !== to.length) return;
        for (const [index, id] of from.entries()) {
          if (!sourceSpellIds.has(id) && id !== to[index]) return;
          if (requiredSpells.has(id) && requiredSpells.get(id) !== to[index]) return;
          requiredSpells.set(id, to[index]);
        }
      }
      const spells = planSpells(movedClasses, requiredSpells);
      const movedSpells = new Map(spells.map(({ record, id }) => [record.spellId, id]));
      const classes = selected.map(choice => ({ ...choice, record: remapClassSpellIds(choice.record, id => movedSpells.get(id) || id) }));
      if (classes.some(({ record, existing }) => existing
        && !sameWorkExceptCopy(withoutMergeSource(existing), withoutMergeSource(copyWorkWithId(record, existing.id))))) return;
      const addedClasses = classes.filter(item => !item.existing);
      const addedSpells = spells.filter(item => !item.existing);
      const next = { classes: [...current.classes, ...addedClasses], spells: [...current.spells, ...addedSpells] };
      const fail = mergeLimitFailure("classes", current, next, source, mode) || mergeLimitFailure("spells", current, next, source, mode);
      const count = addedClasses.length + addedSpells.length;
      if (!best || (best.fail && !fail) || (Boolean(best.fail) === Boolean(fail) && count < best.count)) {
        best = { classes, spells, movedClasses, movedSpells, count, fail };
      }
    }
    function select(index, selected) {
      if (best?.count === 0 && !best.fail) return;
      if (index === choices.length) evaluate(selected);
      else choices[index].forEach(choice => select(index + 1, [...selected, choice]));
    }
    select(0, []);
    return best;
  }

  const RESOLVE_MERGE_REFERENCES = Symbol("resolve merge references");
  function mergeLimitFailure(kind, current, next, source, mode) {
    if (mode === RESOLVE_MERGE_REFERENCES) return null;
    const before = (current[kind] || []).length;
    const after = (next[kind] || []).length;
    if (after <= before) return null;
    const limit = mode === "keep" ? READ_COUNT_LIMITS()[kind]
      : mode === "file" ? Math.max(ADD_LIMITS[kind], (source[kind] || []).length) : ADD_LIMITS[kind];
    return after > limit ? { fail: { reason: "limit", kind, limit, over: after - limit, current: before } } : null;
  }
  // 官方庫的自創選項各種類的上限（魔能祈喚 10、超魔法 5；21.37）：只在那一種真的多了作品時檢查，讀檔上限照舊是兩種合計 40。
  function classOptionKindLimitFailure(current, next, source, mode) {
    if (mode === "keep" || mode === RESOLVE_MERGE_REFERENCES) return null;
    for (const kind of Object.keys(CLASS_OPTION_ADD_LIMITS)) {
      const count = list => (list || []).filter(option => option.kind === kind).length;
      const before = count(current.classOptions);
      const after = count(next.classOptions);
      if (after <= before) continue;
      const limit = mode === "file" ? Math.max(CLASS_OPTION_ADD_LIMITS[kind], count(source.classOptions)) : CLASS_OPTION_ADD_LIMITS[kind];
      if (after > limit) return { fail: { reason: "limit", kind: "classOptions", optionKind: kind, limit, over: after - limit, current: before } };
    }
    return null;
  }

  // 先定物品副本的編號，主職的套裝才能用改寫後的內容比對之前的副本。
  function planClassEquipmentItems(current, source, mode, copyId) {
    const items = [...current.items];
    const sourceIds = new Set(source.items.map(item => item.id));
    const takenIds = new Set([...items.map(item => item.id), ...sourceIds]);
    const claimed = new Set();
    const moved = new Map();
    const added = [];
    const renamed = [];
    const referenced = new Set(source.classes.flatMap(record => [...(record.equipment?.A.items || []), ...classCraftingTemplates(record)])
      .filter(item => item.kind === "magic").map(item => item.id));
    let skipped = 0;
    for (const item of source.items) {
      const direct = current.items.find(entry => entry.id === item.id);
      const same = findMergedWork(item, direct, current.items, sourceIds, claimed, { legacy: !referenced.has(item.id) });
      if (same) {
        claimed.add(same.id);
        moved.set(item.id, same.id);
        skipped += 1;
        continue;
      }
      const copy = copyState(item);
      if (direct) {
        copy.id = copyId(item.id, () => createItemId(takenIds));
        copy.mergeSourceId = item.id;
      }
      const taken = new Set(items.map(entry => entry.name));
      if (taken.has(copy.name) || isBuiltinItemName(copy.name)) {
        copy.name = numberedName(copy.name, taken, isBuiltinItemName);
      }
      if (!copy.name) return { fail: { reason: "invalid" } };
      takenIds.add(copy.id);
      moved.set(item.id, copy.id);
      items.push(copy);
      added.push({ kind: "items", id: copy.id, name: copy.name });
      if (copy.id !== item.id || copy.name !== item.name) renamed.push({ kind: "items", id: copy.id, sourceId: item.id, from: item.name, to: copy.name });
    }
    const limit = mergeLimitFailure("items", current, { items }, source, mode);
    return limit || { items, moved, added, renamed, skipped };
  }

  function planClassEntityCreatures(current, source, mode) {
    const creatures = [...current.creatures];
    const sourceIds = new Set(source.creatures.map(creature => creature.id));
    const takenIds = new Set([...creatures.map(creature => creature.id), ...sourceIds]);
    const claimed = new Set();
    const moved = new Map();
    const added = [];
    const renamed = [];
    let skipped = 0;
    for (const creature of source.creatures) {
      const direct = current.creatures.find(item => item.id === creature.id);
      const same = findMergedWork(creature, direct, current.creatures, sourceIds, claimed, { legacy: true });
      if (same) {
        claimed.add(same.id);
        moved.set(creature.id, same.id);
        skipped += 1;
        continue;
      }
      const copy = copyState(creature);
      if (direct) {
        copy.id = createCreatureId(takenIds);
        copy.mergeSourceId = creature.id;
      }
      const library = { creatures };
      if (creatureNameProblem(copy.name, copy.id, library)) {
        const takenNames = new Set(creatures.map(item => item.name));
        let candidate = copy.name;
        for (let attempt = 0; attempt < 50 && candidate && creatureNameProblem(candidate, copy.id, library); attempt += 1) {
          candidate = numberedName(candidate, takenNames);
          if (candidate) takenNames.add(candidate);
        }
        copy.name = candidate && !creatureNameProblem(candidate, copy.id, library) ? candidate : null;
      }
      if (!copy.name) return { fail: { reason: "invalid" } };
      takenIds.add(copy.id);
      moved.set(creature.id, copy.id);
      creatures.push(copy);
      added.push({ kind: "creatures", id: copy.id, name: copy.name });
      if (copy.id !== creature.id || copy.name !== creature.name) renamed.push({ kind: "creatures", id: copy.id, sourceId: creature.id, from: creature.name, to: copy.name });
    }
    return mergeLimitFailure("creatures", current, { creatures }, source, mode) || { creatures, moved, added, renamed, skipped };
  }

  // 同檔的召喚物若已另存，匯入的法術須連到那個副本。重新加入時也先換名再比對法術。
  // 不改本機已有的法術、數值名稱、內建生物或來源檔中無法唯一辨認的名稱。
  function linkImportedSummons(source, plan) {
    const moved = new Map();
    for (const { name, id } of source.creatures) {
      const target = plan.creatures.find(item => item.id === plan.moved.get(id));
      if (!target || target.name === name || source.creatures.filter(item => item.name === name).length !== 1) continue;
      if (creatureNameProblem(name, "", { creatures: [] })) continue;
      const card = toCreatureCard(target);
      if (card.summon || card.castNames?.length) moved.set(name, target.name);
    }
    if (!moved.size) return source.spells;
    return source.spells.map(spell => ({
      ...spell, description: spell.description.replace(/\{([^{}\n]{1,17})\}/gu, (token, name) => moved.has(name) ? `{${moved.get(name)}}` : token)
    }));
  }

  function mergeInto(current, source, report, mode, copyId) {
    const next = copyState(current);
    let itemPlan = planClassEquipmentItems(current, source, mode, copyId);
    if (itemPlan.fail) return { fail: itemPlan.fail };
    // 先得知生物撞號後的 ID，同檔的職業才可指向匯入的砲台模板並比對上次加入的副本。
    const creaturePlan = planClassEntityCreatures(current, source, mode);
    if (creaturePlan.fail) return { fail: creaturePlan.fail };
    const remapTemplate = item => item.kind === "magic" && itemPlan.moved.has(item.id)
      ? { ...item, id: itemPlan.moved.get(item.id) } : item;
    const classes = source.classes.map(record => ({
      ...record,
      ...(record.equipment ? { equipment: { ...record.equipment, A: { ...record.equipment.A, items: record.equipment.A.items.map(remapTemplate) } } } : {}),
      features: record.features.map(feature => {
        const creatureId = creaturePlan.moved.get(feature.deployable?.creatureId);
        return { ...feature,
          ...(creatureId ? { deployable: { ...feature.deployable, creatureId } } : {}),
          ...(feature.crafting ? { optionSet: {
            ...feature.optionSet, items: feature.optionSet.items.map(item => item.template ? { ...item, template: remapTemplate(item.template) } : item)
          } } : {})
        };
      })
    }));
    const plan = planClassSpellMerge(current, { ...source, classes, spells: linkImportedSummons(source, creaturePlan) }, mode, copyId);
    if (plan.fail) return plan.fail;
    const { movedClasses, movedSpells } = plan;
    const remapGrantedSpells = holder => remapGrantedSpellIds(holder, id => movedSpells.get(id) || id);
    const classNames = new Set([...next.classes.map(record => record.name), ...builtinClassEntries().map(([, rules]) => rules.name)]);
    for (const { record, id, existing } of plan.classes) {
      if (existing) {
        report.skipped += 1;
        continue;
      }
      const copy = copyWorkWithId(record, id);
      if (id !== record.id) copy.mergeSourceId = record.id;
      if (classNames.has(copy.name)) copy.name = numberedName(copy.name, classNames);
      if (!copy.name) return { fail: { reason: "invalid" } };
      classNames.add(copy.name);
      next.classes.push(copy);
      report.added.push({ kind: "classes", id: copy.id, name: copy.name });
      if (copy.id !== record.id || copy.name !== record.name) {
        report.renamed.push({ kind: "classes", id: copy.id, sourceId: record.id, from: record.name, to: copy.name });
      }
    }
    const ids = new Set([...next.feats, ...source.feats].map(feat => feat.id));
    const names = new Set(next.feats.map(feat => feat.name));
    const movedIds = new Map();
    for (const original of source.feats) {
      const feat = remapGrantedSpells(original);
      const existing = next.feats.find(item => item.id === feat.id);
      const same = existing && (stableJson(existing) === stableJson(feat) ? existing
        : next.feats.find(item => sameWorkExceptCopy(copyFeatWithId(item, feat.id), feat)));
      if (same) {
        if (same.id !== feat.id) movedIds.set(feat.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyFeatWithId(feat, existing ? copyId(feat.id, () => createFeatId(ids)) : feat.id);
      if (existing) {
        movedIds.set(feat.id, copy.id);
      }
      if (names.has(copy.name)) copy.name = numberedName(copy.name, names);
      if (!copy.name) return { fail: { reason: "invalid" } };
      ids.add(copy.id);
      names.add(copy.name);
      next.feats.push(copy);
      report.added.push({ kind: "feats", id: copy.id, name: copy.name });
      if (copy.id !== feat.id || copy.name !== feat.name) report.renamed.push({ kind: "feats", id: copy.id, sourceId: feat.id, from: feat.name, to: copy.name });
    }
    const featLimit = mergeLimitFailure("feats", current, next, source, mode);
    if (featLimit) return featLimit;
    // 自訂子職：同專長（能力 ID 由子職 ID 推出，換 ID 時跟著換）；名稱和同職業的內建子職相同時也加編號。
    const sourceSubclassIds = new Set(source.subclasses.map(subclass => subclass.id));
    const subclassIds = new Set([...next.subclasses.map(subclass => subclass.id), ...sourceSubclassIds]);
    const subclassNames = new Set(next.subclasses.map(subclass => subclass.name));
    const movedSubclasses = new Map();
    const claimedSubclasses = new Set();
    for (const original of source.subclasses || []) {
      const remapped = remapSubclassClass(original, movedClasses);
      const subclass = { ...remapped, features: remapped.features.map(remapGrantedSpells) };
      const existing = next.subclasses.find(item => item.id === subclass.id);
      const same = findMergedWork(subclass, existing, current.subclasses, sourceSubclassIds, claimedSubclasses,
        { copyWithId: copyWorkWithId, legacy: !isUserClassId(subclass.class) });
      if (same) {
        movedSubclasses.set(subclass.id, same.id);
        claimedSubclasses.add(same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyWorkWithId(subclass, existing ? copyId(subclass.id, () => createSubclassId(subclassIds)) : subclass.id);
      if (existing) copy.mergeSourceId = subclass.id;
      const builtinNames = new Set((globalScope.getClassRules?.(copy.class)?.subclasses || []).filter(item => item.source !== "user").map(item => item.name));
      if (subclassNames.has(copy.name) || builtinNames.has(copy.name)) copy.name = numberedName(copy.name, new Set([...subclassNames, ...builtinNames]));
      if (!copy.name) return { fail: { reason: "invalid" } };
      subclassIds.add(copy.id);
      subclassNames.add(copy.name);
      movedSubclasses.set(subclass.id, copy.id);
      next.subclasses.push(copy);
      report.added.push({ kind: "subclasses", id: copy.id, name: copy.name });
      if (copy.id !== subclass.id || copy.name !== subclass.name) report.renamed.push({ kind: "subclasses", id: copy.id, sourceId: subclass.id, from: subclass.name, to: copy.name });
    }
    const subclassLimit = mergeLimitFailure("subclasses", current, next, source, mode);
    if (subclassLimit) return subclassLimit;
    // 同一職業的上限：只看這次多了作品的職業。
    const fullClass = [...new Set(next.subclasses.map(subclass => subclass.class))].find(classId => next.subclasses.filter(subclass => subclass.class === classId).length > SUBCLASS_LIMITS.perClass
      && next.subclasses.filter(subclass => subclass.class === classId).length > current.subclasses.filter(subclass => subclass.class === classId).length);
    if (fullClass && mode !== RESOLVE_MERGE_REFERENCES) {
      const count = next.subclasses.filter(subclass => subclass.class === fullClass).length;
      return { fail: { reason: "limit", kind: "subclasses", limit: SUBCLASS_LIMITS.perClass, over: count - SUBCLASS_LIMITS.perClass,
        current: current.subclasses.filter(subclass => subclass.class === fullClass).length, perClass: classLabel(fullClass) } };
    }
    // 自訂種族：同子職；名稱和內建種族或其他自訂種族相同時加編號（4 字不含編號）。
    const raceIds = new Set([...next.races, ...source.races].map(race => race.id));
    const movedRaces = new Map();
    const builtinRaceNames = Object.values(globalScope.getAllRaceRules?.() || {}).filter(rules => rules.source !== "user").map(rules => rules.name);
    next.races = next.races || [];
    for (const original of source.races || []) {
      const race = { ...original, traits: original.traits.map(remapGrantedSpells) };
      const existing = next.races.find(item => item.id === race.id);
      const same = existing && (stableJson(existing) === stableJson(race) ? existing : current.races.find(item => sameWorkExceptCopy(copyRaceWithId(item, race.id), race)));
      if (same) {
        movedRaces.set(race.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyRaceWithId(race, existing ? copyId(race.id, () => createRaceId(raceIds)) : race.id);
      movedRaces.set(race.id, copy.id);
      const taken = new Set([...next.races.map(item => item.name), ...builtinRaceNames]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      raceIds.add(copy.id);
      next.races.push(copy);
      report.added.push({ kind: "races", id: copy.id, name: copy.name });
      if (copy.id !== race.id || copy.name !== race.name) report.renamed.push({ kind: "races", id: copy.id, sourceId: race.id, from: race.name, to: copy.name });
    }
    const raceLimit = mergeLimitFailure("races", current, next, source, mode);
    if (raceLimit) return raceLimit;
    // 自訂背景（第 8 步）：同種族；名稱和內建背景或其他自訂背景相同時加編號（4 字不含編號）。
    // 起源專長指到同一份檔案裡換了 ID 的自訂專長時跟著換（同先決條件「已有某專長」）。
    next.backgrounds = next.backgrounds || [];
    const backgroundIds = new Set([...next.backgrounds, ...source.backgrounds].map(background => background.id));
    const movedBackgrounds = new Map();
    const builtinBackgroundNames = builtinBackgroundNameList();
    for (const background of source.backgrounds || []) {
      const incoming = movedIds.has(background.feat.id) ? { ...background, feat: { ...background.feat, id: movedIds.get(background.feat.id) } } : background;
      const existing = next.backgrounds.find(item => item.id === incoming.id);
      const same = existing && (stableJson(existing) === stableJson(incoming) ? existing : current.backgrounds.find(item => sameWorkExceptCopy(item, incoming)));
      if (same) {
        movedBackgrounds.set(background.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyState(incoming);
      if (existing) copy.id = createBackgroundId(backgroundIds);
      movedBackgrounds.set(background.id, copy.id);
      const taken = new Set([...next.backgrounds.map(item => item.name), ...builtinBackgroundNames]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      backgroundIds.add(copy.id);
      next.backgrounds.push(copy);
      report.added.push({ kind: "backgrounds", id: copy.id, name: copy.name });
      if (copy.id !== background.id || copy.name !== background.name) report.renamed.push({ kind: "backgrounds", id: copy.id, sourceId: background.id, from: background.name, to: copy.name });
    }
    const backgroundLimit = mergeLimitFailure("backgrounds", current, next, source, mode);
    if (backgroundLimit) return backgroundLimit;
    // 自創法術：同上；名稱和內建法術相同時也加編號（依名稱找法術的地方才不會對錯）。
    const spellNames = new Set(next.spells.map(spell => spell.nameZh));
    for (const { record: spell, id, existing } of plan.spells) {
      if (existing) {
        report.skipped += 1;
        continue;
      }
      const copy = { ...copyState(spell), spellId: id };
      if (id !== spell.spellId) copy.mergeSourceId = spell.spellId;
      if (spellNames.has(copy.nameZh) || isBuiltInSpellName(copy.nameZh)) copy.nameZh = numberedName(copy.nameZh, spellNames);
      if (!copy.nameZh) return { fail: { reason: "invalid" } };
      spellNames.add(copy.nameZh);
      next.spells.push(copy);
      report.added.push({ kind: "spells", id: copy.spellId, name: copy.nameZh });
      if (copy.spellId !== spell.spellId || copy.nameZh !== spell.nameZh) report.renamed.push({ kind: "spells", id: copy.spellId, sourceId: spell.spellId, from: spell.nameZh, to: copy.nameZh });
    }
    // 自訂職業選項：同子職；名稱和同種類的內建（祈喚、超魔法）或自訂相同時加編號。
    const optionIds = new Set([...next.classOptions, ...source.classOptions].map(option => option.id));
    const movedOptionIds = new Map();
    for (const original of source.classOptions || []) {
      const spell = original.spell;
      const option = spell && movedSpells.has(spell.id) ? { ...original, spell: { ...spell, id: movedSpells.get(spell.id) } } : original;
      const existing = next.classOptions.find(item => item.id === option.id);
      if (existing && (stableJson(existing) === stableJson(option) || next.classOptions.some(item => sameWorkExceptCopy(item, option)))) {
        const same = stableJson(existing) === stableJson(option) ? existing : next.classOptions.find(item => sameWorkExceptCopy(item, option));
        if (same.id !== option.id) movedOptionIds.set(option.id, same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyState(option);
      if (existing) {
        copy.id = copyId(option.id, () => createClassOptionId(optionIds));
        movedOptionIds.set(option.id, copy.id);
      }
      const taken = new Set([...next.classOptions.filter(item => item.kind === copy.kind).map(item => item.name), ...builtinClassOptionNames(copy.kind)]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      optionIds.add(copy.id);
      next.classOptions.push(copy);
      report.added.push({ kind: "classOptions", id: copy.id, name: copy.name });
      if (copy.id !== option.id || copy.name !== option.name) report.renamed.push({ kind: "classOptions", id: copy.id, sourceId: option.id, from: option.name, to: copy.name });
    }
    const classOptionLimit = mergeLimitFailure("classOptions", current, next, source, mode) || classOptionKindLimitFailure(current, next, source, mode);
    if (classOptionLimit) return classOptionLimit;
    const movedTransformationOwners = new Map([...movedClasses, ...movedSubclasses]);
    const remappedItems = source.items.map(item => {
      const boost = item.transformationCr;
      if (!boost) return item;
      const owner = boost.target.replace(/-f[1-9][0-9]{0,2}$/u, "");
      const mapped = movedTransformationOwners.get(owner);
      return mapped && mapped !== owner ? { ...item, transformationCr: { ...boost, target: mapped + boost.target.slice(owner.length) } } : item;
    });
    if (remappedItems.some((item, index) => item !== source.items[index])) {
      const remappedPlan = planClassEquipmentItems(current, { ...source, items: remappedItems }, mode, copyId);
      if (remappedPlan.fail) return { fail: remappedPlan.fail };
      const changed = new Map([...itemPlan.moved].flatMap(([oldId, id]) => {
        const mapped = remappedPlan.moved.get(oldId);
        return mapped && mapped !== id ? [[id, mapped]] : [];
      }));
      const remap = item => item?.kind === "magic" && changed.has(item.id) ? { ...item, id: changed.get(item.id) } : item;
      const newClasses = new Set(plan.classes.filter(entry => !entry.existing).map(entry => entry.id));
      next.classes = next.classes.map(record => newClasses.has(record.id) ? {
        ...record,
        ...(record.equipment ? { equipment: { ...record.equipment, A: { ...record.equipment.A, items: record.equipment.A.items.map(remap) } } } : {}),
        features: record.features.map(feature => feature.crafting ? { ...feature, optionSet: {
          ...feature.optionSet, items: feature.optionSet.items.map(item => item.template ? { ...item, template: remap(item.template) } : item)
        } } : feature)
      } : record);
      itemPlan = remappedPlan;
    }
    next.items = itemPlan.items;
    report.added.push(...itemPlan.added);
    report.renamed.push(...itemPlan.renamed);
    report.skipped += itemPlan.skipped;
    next.creatures = creaturePlan.creatures;
    report.added.push(...creaturePlan.added);
    report.renamed.push(...creaturePlan.renamed);
    report.skipped += creaturePlan.skipped;
    // 選項庫（21.37）：同子職（選項 ID 由庫 ID 推出，換 ID 時跟著換）；名稱和其他庫、「魔能祈喚」「超魔法」相同時加編號。
    // 掛的自訂專長、子職、種族在同一份檔案裡換了 ID 時跟著換。
    const movedWorks = new Map([...movedClasses, ...movedSubclasses, ...movedIds, ...movedRaces]);
    next.optionLibraries = next.optionLibraries || [];
    const sourceLibraryIds = new Set(source.optionLibraries.map(item => item.id));
    const libraryIds = new Set([...next.optionLibraries.map(item => item.id), ...sourceLibraryIds]);
    const claimedLibraries = new Set();
    const movedLibraries = new Map();
    for (const item of source.optionLibraries || []) {
      const incoming = { ...item, options: item.options.map(remapGrantedSpells) };
      if (movedWorks.has(item.attach.id)) incoming.attach = { ...item.attach, id: movedWorks.get(item.attach.id) };
      if (item.spend?.from === "class") incoming.spend = { ...item.spend, key: remapClassResource(item.spend.key, movedClasses) };
      const existing = next.optionLibraries.find(entry => entry.id === incoming.id);
      const { attach, spend } = incoming;
      const customClass = (attach.kind === "class" && isUserClassId(attach.id)) || (attach.kind === "subclass"
        && next.subclasses.some(subclass => subclass.id === attach.id && isUserClassId(subclass.class))) || CLASS_RESOURCE_KEY_PATTERN.test(spend?.key);
      const same = findMergedWork(incoming, existing, current.optionLibraries, sourceLibraryIds, claimedLibraries, { legacy: !customClass });
      if (same) {
        movedLibraries.set(item.id, same.id);
        claimedLibraries.add(same.id);
        report.skipped += 1;
        continue;
      }
      const copy = copyState(incoming);
      if (existing) {
        copy.id = copyId(item.id, () => createWorkId("user-ol-", libraryIds));
        copy.mergeSourceId = incoming.id;
      }
      movedLibraries.set(item.id, copy.id);
      const taken = new Set([...next.optionLibraries.map(entry => entry.name), ...OFFICIAL_LIBRARY_NAMES]);
      if (taken.has(copy.name)) copy.name = numberedName(copy.name, taken);
      if (!copy.name) return { fail: { reason: "invalid" } };
      libraryIds.add(copy.id);
      next.optionLibraries.push(copy);
      report.added.push({ kind: "optionLibraries", id: copy.id, name: copy.name });
      if (copy.id !== item.id || copy.name !== item.name) report.renamed.push({ kind: "optionLibraries", id: copy.id, sourceId: item.id, from: item.name, to: copy.name });
    }
    const optionLibraryLimit = mergeLimitFailure("optionLibraries", current, next, source, mode);
    if (optionLibraryLimit) return optionLibraryLimit;
    for (const kind of libraryKinds(source).filter(item => !IMPLEMENTED_KINDS.includes(item))) {
      if (!Array.isArray(next[kind])) next[kind] = [];
      const existingValues = new Set(next[kind].map(stableJson));
      const existingIds = new Set(next[kind].map(rawItemId).filter(Boolean));
      for (const item of source[kind]) {
        const json = stableJson(item);
        if (existingValues.has(json)) {
          report.skipped += 1;
          continue;
        }
        const id = rawItemId(item);
        if (id && existingIds.has(id)) return { fail: { reason: "unsupported", kind } };
        next[kind].push(copyState(item));
        existingValues.add(json);
        if (id) existingIds.add(id);
        report.added.push({ kind, id, name: itemName(kind, item) });
      }
      if (next[kind].length > rawKindLimit(kind)) {
        return { fail: { reason: "limit", kind, limit: rawKindLimit(kind), over: next[kind].length - rawKindLimit(kind), current: current[kind]?.length || 0 } };
      }
    }
    // 頂層不認得的欄位：本機已有的照留，沒有的才加。
    Object.entries(topLevelExtrasOf(source)).forEach(([key, value]) => { if (!Object.hasOwn(next, key)) next[key] = copyState(value); });
    // 角色匯入仍要重寫指向既有副本的 ID。renamed 只描述這次真的加入且換名或改號的作品。
    report.referenceRemaps = Object.freeze([
      ["classes", movedClasses], ["creatures", creaturePlan.moved], ["items", itemPlan.moved],
      ["spells", movedSpells], ["subclasses", movedSubclasses], ["feats", movedIds],
      ["races", movedRaces], ["backgrounds", movedBackgrounds], ["classOptions", movedOptionIds], ["optionLibraries", movedLibraries]
    ].flatMap(([kind, ids]) => [...ids].flatMap(([sourceId, id]) =>
      sourceId === id ? [] : [Object.freeze({ kind, sourceId, id })])));
    return { next };
  }

  // 先決條件等引用也參與作品比對。即使後續作品與本機同 ID、同內容，前置作品換號後仍須另存。
  function mergeReferenceRows(kind, work, incoming = false) {
    const result = new Map();
    const add = (key, row, field) => result.set(key, { row, field, owner: row[field], suffix: "" });
    if (kind === "feats") work.prerequisite?.conditions.forEach((condition, index) => {
      if (condition.kind === "feat" && FEAT_ID_PATTERN.test(condition.feat)) add("feat:" + index, condition, "feat");
    });
    if (kind === "classOptions" && isUserClassOptionId(work.prereq?.invocation)) add("invocation", work.prereq, "invocation");

    function addEquipment(grants, key) {
      for (const [name, list] of [["armor", grants?.armorItems], ["weapon", grants?.weapons?.items]]) {
        list?.forEach((id, index) => { if (isUserItemId(id)) add(key + ":" + name + ":" + index, list, index); });
      }
    }
    function addResolution(holder, key) {
      const steps = holder?.resolution;
      steps?.forEach(({ effect }, index) => {
        if (effect?.add?.source !== "class-level" || !isUserClassId(effect.add.classId)) return;
        // 結算步驟經驗證後會凍結，只複製匯入側要改寫的結算。
        if (incoming && holder.resolution === steps) holder.resolution = copyState(steps);
        add(key + ":" + index, holder.resolution[index].effect.add, "classId");
      });
    }
    const holders = kind === "classes" || kind === "subclasses" ? work.features
      : kind === "races" ? work.traits : kind === "optionLibraries" ? work.options : [work];
    for (const holder of holders) {
      const prefix = holder === work ? 0 : holder.n;
      if (kind === "classOptions" && work.kind === "metamagic") addResolution(work, "metamagic");
      else if (kind !== "items") {
        addEquipment(holder.grants, prefix);
        if (kind !== "classOptions" && kind !== "optionLibraries") {
          holder.optionSet?.items.forEach(item => addEquipment(item.grants, prefix + ":option:" + item.n));
        }
        if (kind === "optionLibraries") addResolution(holder.use, prefix + ":use");
        for (const action of holder.actions || []) addResolution(action, prefix + ":action:" + action.n);
      }
      const rows = kind === "classOptions" ? (holder.spell ? [holder.spell] : []) : holder.spells || [];
      for (const row of rows) {
        const key = prefix + ":" + (kind === "classOptions" ? 0 : row.n);
        if (kind === "items") {
          if (SPELL_ID_PATTERN.test(row.spell)) result.set(key, { row, field: "spell", owner: row.spell, suffix: "" });
        } else {
          const match = /^(user-(?:feat|cl|sc|race|ol)-[a-z0-9]{8})(-(?:[ft][1-9][0-9]*-)?r)$/u.exec(row.resourceKey);
          if (match) result.set(key, { row, field: "resourceKey", owner: match[1], suffix: match[2] });
        }
      }
    }
    return result;
  }

  function planMerge(current, incoming, { limits = "file" } = {}) {
    const before = inspectLibrarySnapshot(current);
    if (!before.library) return { ok: false, reason: before.status, path: before.path };
    const source = inspectLibrarySnapshot(incoming);
    if (!source.library) return { ok: false, reason: source.status, path: source.path };
    const grantors = new Map();
    const refs = [];
    for (const kind of ["feats", "classes", "subclasses", "races", "optionLibraries", "classOptions", "items"]) {
      for (const work of source.library[kind]) {
        const rows = mergeReferenceRows(kind, work, true);
        if (!rows.size) continue;
        grantors.set(work.id, { kind, work, rows });
        refs.push(...rows.values());
      }
    }
    const allocated = new Map();
    const copyId = (id, create) => {
      if (!allocated.has(id)) allocated.set(id, create());
      return allocated.get(id);
    };
    function applyReferences(moved) {
      let changed = false;
      for (const { row, field, owner, suffix } of refs) {
        const key = (moved.get(owner) || owner) + suffix;
        if (row[field] === key) continue;
        row[field] = key;
        changed = true;
      }
      return changed;
    }
    // 由相依作品的實際配對重新驗證引用；同一次預演的各次比對使用相同的新 ID。
    function resolveReferences() {
      for (let pass = 0; pass <= refs.length + 1; pass += 1) {
        const report = { added: [], renamed: [], skipped: 0 };
        const outcome = mergeInto(before.library, source.library, report, RESOLVE_MERGE_REFERENCES, copyId);
        if (outcome.fail) return outcome;
        const moved = new Map(report.referenceRemaps.map(({ sourceId, id }) => [sourceId, id]));
        if (!applyReferences(moved)) return { moved, added: new Set(report.added.map(item => item.id)) };
      }
      return { fail: { reason: "invalid" } };
    }
    if (refs.length) {
      let best = resolveReferences();
      if (best.fail) return { ok: false, ...best.fail };
      // 循環引用沒有可以先決定的新 ID。從之前的副本沿同一列的引用讀出整組候選 ID，
      // 交回完整作品比對；只有確實能沿用更多作品才採用，不會憑名稱或列號認定兩份作品相同。
      for (const [id, { kind, work }] of grantors) {
        if (!best.added.has(best.moved.get(id) || id)) continue;
        for (const candidate of before.library[kind]) {
          if (candidate.id === id || (candidate.mergeSourceId !== id && nameBase(candidate.name) !== nameBase(work.name))) continue;
          const pending = [[id, candidate]];
          const visited = new Set();
          const seed = new Map(best.moved);
          for (let index = 0; index < pending.length; index += 1) {
            const [sourceId, local] = pending[index];
            if (visited.has(sourceId)) continue;
            visited.add(sourceId);
            const sourceWork = grantors.get(sourceId);
            const localRows = mergeReferenceRows(sourceWork.kind, local);
            for (const [key, ref] of sourceWork.rows) {
              const target = localRows.get(key);
              if (!target || target.suffix !== ref.suffix) continue;
              seed.set(ref.owner, target.owner);
              const next = grantors.get(ref.owner);
              const localTarget = next && before.library[next.kind].find(item => item.id === target.owner);
              if (localTarget) pending.push([ref.owner, localTarget]);
            }
          }
          if (!applyReferences(seed)) continue;
          const trial = resolveReferences();
          if (!trial.fail && trial.added.size < best.added.size) best = trial;
          applyReferences(best.moved);
          if (!best.added.has(best.moved.get(id) || id)) break;
        }
      }
    }
    const report = { added: [], renamed: [], skipped: 0 };
    const outcome = mergeInto(before.library, source.library, report, limits, copyId);
    if (outcome?.fail) return { ok: false, ...outcome.fail };
    const { library, path } = inspectLibrary(outcome?.next);
    if (!library) return { ok: false, reason: "invalid", ...(path ? { path } : {}) };
    const capacity = checkLibrarySize(library, before.library);
    return capacity ? { ok: false, ...capacity } : { ok: true, library, ...report };
  }

  /** 先試試看 mergeLibrary 會不會成功（不寫入）：舊版檔案匯入前預檢，超過上限時在入口就說明（匯入要重新整理頁面才寫內容庫）。 */
  function checkMerge(incoming, { limits = "add" } = {}) {
    const current = readStoredLibrary();
    if (current.status !== "ok") return { ok: false, reason: current.status };
    const result = planMerge(current.library, incoming, { limits });
    return result.ok ? { ok: true } : result;
  }

  /**
   * 匯入確認視窗用：拿裝置上的內容庫和 incoming 比對（整塊取代時會怎樣）。
   * 回傳 { removed, changed }（各是 [{ kind, id, name }]）：removed 是本機有、檔案沒有的；changed 是同編號但內容不同、會變回檔案版本的。
   * 比對用整理過、鍵排序後的資料。內容庫或 incoming 讀不懂時回傳 null。
   */
  function compareLibrary(incoming) {
    const current = readStoredLibrary();
    return current.status === "ok" ? compareLibraries(current.library, incoming) : null;
  }

  function compareLibraries(current, incoming) {
    const before = inspectLibrarySnapshot(current).library;
    const after = inspectLibrarySnapshot(incoming).library;
    return before && after ? compareNormalizedLibraries(before, after) : null;
  }

  function compareNormalizedLibraries(current, source) {
    const removed = [];
    const changed = [];
    libraryKinds(current).forEach(kind => {
      const incomingList = source[kind] || [];
      current[kind].forEach(item => {
        const id = itemId(kind, item);
        const json = stableJson(item);
        const match = id ? incomingList.find(other => itemId(kind, other) === id) : incomingList.find(other => stableJson(other) === json);
        const entry = { kind, id, name: itemName(kind, item) };
        if (!match) removed.push(entry);
        else if (stableJson(match) !== json) changed.push(entry);
      });
    });
    return { removed, changed };
  }

  return Object.freeze({ planMerge, checkMerge, compareLibrary, compareLibraries, compareNormalizedLibraries });
};
