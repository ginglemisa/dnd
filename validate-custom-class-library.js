"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadUserContent } = require("./tools/user-content-scripts");
const { loadDiceTemplateParser, isUserTextName } = require("./tools/content/site-sources");
const { makeWorkspaceLibrary, makeSummonLibrary } = require("./tools/workspace-library-fixture");
const { verifyUserValidation } = require("./tools/regression-user-validation");

// 直接跑網站的資料與規則 API。存檔失敗由儲存介面回傳，角色互動另由瀏覽器回歸驗證。
let stored = null;
let failWrite = false;
const context = vm.createContext({
  console,
  TextEncoder,
  dndStorage: {
    getItem: () => stored,
    setItem(_key, value) {
      if (failWrite) return false;
      stored = value;
      return true;
    }
  }
});
context.window = context;
for (const file of ["core-rules.generated.js", "class-content.generated.js", "spell-content.generated.js", "spell-list.js", "character-rules.js",
  "bestiary-index.generated.js", "bestiary.js", "tabletop-resolution.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, file), "utf8"), context, { filename: file });
}
const api = loadUserContent(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "workspace-data.js"), "utf8"), context, { filename: "workspace-data.js" });
const own = value => JSON.parse(JSON.stringify(value));
const inside = value => vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`, context);

// 內容建置在沒有 DOM 和產生檔的 VM 驗證作者文字，應與角色卡讀取同一套骰式。
for (const expression of ["{熟練}d6", "1d8+{力量}", "不合法"]) {
  assert.deepEqual(own(loadDiceTemplateParser()(expression)), own(api.parseDiceTemplate(expression)));
}
assert.equal(isUserTextName("熟練"), true);

const ownerId = "user-cl-tide0001";
const subclassId = "user-sc-tide0001";
const libraryId = "user-ol-tide0001";
const resourceKey = `${ownerId}-f1-r`;
const record = {
  id: ownerId, name: "聽潮師", shortName: { medium: "聽潮", narrow: "潮", pdf: "潮" }, hitDie: 8,
  primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生", "運動"] },
  proficiencies: { weapons: { categories: ["simple"] }, armor: ["light"] },
  multiclass: { proficiencies: { armor: ["light"] } }, subclassLevels: [3, 5, 9, 15], spellcasting: { progression: "none" },
  featureSeq: 2, features: [
    { n: 1, level: 1, name: "聽潮辨位", text: "你能從潮聲辨認方向。",
      resource: { uses: { kind: "fixed", count: 2 }, recover: { short: 1 }, shareWithSubclass: true },
      actionSeq: 1, actions: [{ n: 1, level: 1, mode: "action", label: "指出方位", use: { from: "self" } }] },
    { n: 2, level: 5, name: "連擊", text: "執行攻擊動作時可攻擊兩次。", extraAttack: { attacks: 2 } }
  ]
};
const subclass = {
  id: subclassId, class: ownerId, name: "潮聲巡守", shortName: "巡守", featureSeq: 1,
  features: [{ n: 1, level: 3, name: "回聲", text: "藉著回聲指路。", actionSeq: 1,
    actions: [{ n: 1, level: 3, mode: "action", label: "指路", use: { from: "class", key: resourceKey } }] }]
};
const optionLibrary = {
  id: libraryId, name: "潮音換位", shortName: "潮音", attach: { kind: "subclass", id: subclassId },
  picks: [{ level: 3, value: 1 }], spend: { from: "class", key: resourceKey }, optionSeq: 1, options: [{ n: 1, name: "辨音", text: "依聲判斷方位。" }]
};
const inspect = data => own(api.inspectLibrary(inside(data)));
const replace = data => own(api.replaceLibrary(inside(data)));
const merge = data => own(api.mergeLibrary(inside(data)));

const casterId = "user-cl-lens0001";
const craftedSpellId = "custom-spell-lens-echo";
const unusedSpellId = "custom-spell-lens-flash";
const caster = {
  ...record, id: casterId, name: "折光匠", shortName: { medium: "折光", narrow: "光", pdf: "光" },
  spellcasting: { progression: "half", ability: "int", list: "wizard", spells: ["light", craftedSpellId, unusedSpellId],
    cantrips: [{ level: 1, value: 0 }, { level: 3, value: 2 }], prepared: [{ level: 1, value: 2 }, { level: 3, value: 4 }] }
};
const craftedSpell = {
  spellId: craftedSpellId, nameZh: "亮面回音", level: 1, school: "幻術", castingTime: "action", ritual: false, rangeType: "self",
  rangeFeet: 1, verbal: true, somatic: false, material: false, duration: "instant", concentration: false,
  description: "你讓指尖發出一聲短促的回音。", classes: [casterId]
};
const unusedSpell = { ...craftedSpell, spellId: unusedSpellId, nameZh: "亮面閃爍" };

{
  // 只有前置作品內容不同。後續作品與本機同 ID、同內容，仍須跟著本次匯入的版本。
  function verifyCollision(local, incoming) {
    const before = inspect(local).library;
    assert.ok(before);
    const source = inside(incoming);
    const first = own(api.planMerge(inside(local), source));
    assert.equal(first.ok, true, JSON.stringify(first.reason));
    assert.deepEqual(own(source), incoming);
    const moved = new Map(first.referenceRemaps.map(move => [move.sourceId, move.id]));
    const copy = (kind, work) => {
      assert.ok(moved.has(work.id), work.id + " 應有獨立副本");
      return first.library[kind].find(item => item.id === moved.get(work.id));
    };
    for (const kind of api.KINDS) {
      assert.deepEqual(first.library[kind].slice(0, before[kind].length), before[kind]);
    }
    const again = own(api.planMerge(inside(first.library), source));
    assert.equal(again.ok, true);
    assert.deepEqual(again.added, []);
    assert.deepEqual(again.referenceRemaps, first.referenceRemaps);
    assert.deepEqual(again.library, first.library);
    return copy;
  }

  const first = { id: "user-feat-bell0001", name: "聽鐘", type: "general", effects: [{ name: "辨聲", text: "辨識鐘聲。" }] };
  const next = { ...first, id: "user-feat-bell0002", name: "和鳴",
    prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: first.id }] } };
  const start = { id: "user-co-bell0001", kind: "invocation", name: "初響", text: "鐘聲響起。" };
  const middle = { ...start, id: "user-co-bell0002", name: "重奏", prereq: { invocation: start.id } };
  const last = { ...start, id: "user-co-bell0003", name: "尾音", prereq: { invocation: middle.id } };
  for (const reverse of [false, true]) {
    const order = (...list) => reverse ? list.reverse() : list;
    const chain = { version: api.VERSION, feats: order(first, next), classOptions: order(start, middle, last) };
    const copy = verifyCollision({ ...chain, feats: order({ ...first, repeatable: true }, next),
      classOptions: order({ ...start, text: "舊版鐘聲。" }, middle, last) }, chain);
    assert.equal(copy("feats", next).prerequisite.conditions[0].feat, copy("feats", first).id);
    assert.equal(copy("classOptions", last).prereq.invocation, copy("classOptions", middle).id);
    assert.equal(copy("classOptions", middle).prereq.invocation, copy("classOptions", start).id);
  }

  const armor = { id: "user-item-bell0001", kind: "armor", name: "鐘罩", rarity: "common", armor: { category: "special", ac: 12, dex: "full" } };
  const mallet = { id: "user-item-bell0002", kind: "weapon", name: "鐘槌", rarity: "common",
    weapon: { category: "special", kind: "melee", damage: { dice: "1d4", type: "bludgeoning" }, properties: [] } };
  const grants = { armorItems: [armor.id], weapons: { items: [mallet.id, "user-item-missing1"] } };
  const optionSet = { mode: "single", changeOn: "rest", itemSeq: 2, items: [
    { n: 1, name: "鳴鐘", text: "使用鐘具。", grants }, { n: 2, name: "靜默", text: "收起鐘具。" }
  ] };
  const healing = classId => ({ effect: { kind: "healing", fixed: 1, add: { source: "class-level", classId } } });
  const resolution = [healing(ownerId), healing("wizard"), healing(casterId), { effect: { kind: "manual", text: ownerId } }];
  const action = { n: 1, label: "回音", mode: "action", resolution };
  const features = { actionSeq: 1, actions: [action], grants };
  const source = { version: api.VERSION, items: [armor, mallet],
    classes: [{ ...record, features: [{ ...record.features[0], optionSet, actions: [{ ...action, level: 1 }] }] }],
    subclasses: [{ ...subclass, features: [{ ...subclass.features[0], grants, optionSet, actions: [{ ...action, level: 3 }] }] }],
    feats: [{ ...first, grants, optionSet, actionSeq: 1, actions: [{ ...action, level: 1 }], n: { toString: 1 }, future: { grants, resolution } }],
    races: [{ id: "user-race-bell0001", name: "鐘靈", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
      traits: [{ n: 1, level: 1, name: "回聲", text: "回音繞梁。", optionSet, ...features }] }],
    classOptions: [{ ...start, ...features }, { id: "user-co-bell0004", kind: "metamagic", name: "延響", text: "持續鳴響。", cost: 1, resolution }],
    optionLibraries: [{ ...optionLibrary, options: [{ ...optionLibrary.options[0], ...features, use: { resolution } }] }]
  };
  const copy = verifyCollision({ ...source, classes: [{ ...source.classes[0], hitDie: 6 }],
    items: source.items.map(item => ({ ...item, rarity: "rare" })) }, source);
  const expectedGrants = { armorItems: [copy("items", armor).id], weapons: { items: [copy("items", mallet).id, "user-item-missing1"] } };
  const expectedResolution = [healing(copy("classes", record).id), ...resolution.slice(1)];
  const feat = copy("feats", first);
  const option = copy("optionLibraries", optionLibrary).options[0];
  const withOptions = [feat, copy("races", source.races[0]).traits[0], copy("subclasses", subclass).features[0]];
  const feature = copy("classes", record).features[0];
  const withGrants = [...withOptions, copy("classOptions", start), option];
  for (const holder of withGrants) assert.deepEqual(holder.grants, expectedGrants);
  for (const holder of [...withOptions, feature]) assert.deepEqual(holder.optionSet.items[0].grants, expectedGrants);
  for (const holder of [...withGrants, feature]) assert.deepEqual(holder.actions[0].resolution, expectedResolution);
  assert.deepEqual(feat.n, { toString: 1 });
  assert.deepEqual(feat.future, { grants, resolution });
  assert.deepEqual(option.use.resolution, expectedResolution);
  assert.deepEqual(copy("classOptions", source.classOptions[1]).resolution, expectedResolution);
}

{
  const library = inside({ version: api.VERSION, spells: [craftedSpell] });
  const dependencies = id => own(api.getBackupDependencies(inside({ activeStates: [{ id: "ws:" + id }] }), library));
  assert.deepEqual(dependencies(craftedSpellId).spells, [craftedSpell]);
  assert.deepEqual(dependencies("custom-spell-other-" + craftedSpellId).spells, []);
}

{
  const grantor = (id, name, target) => ({ ...record, id, name, features: [{ ...record.features[0],
    spells: [{ n: 1, spell: "shield", use: "resource", resourceKey: target + "-f1-r", resourceCost: 1 }], spellSeq: 1 }] });
  const firstId = "user-cl-test0001", secondId = "user-cl-test0002";
  const cycle = [grantor(firstId, "聽潮師", secondId), grantor(secondId, "回聲者", firstId)];
  const self = [grantor(firstId, "聽潮師", firstId)];
  for (const works of [cycle, self]) {
    const source = { version: api.VERSION, classes: works };
    const before = { ...source, classes: works.map(work => ({ ...work,
      features: [{ ...work.features[0], text: "本機版本。" }] })) };
    const first = own(api.planMerge(inside(before), inside(source)));
    assert.equal(first.ok, true);
    const moved = new Map(first.referenceRemaps.map(move => [move.sourceId, move.id]));
    for (const work of works) {
      const copy = first.library.classes.find(entry => entry.id === moved.get(work.id));
      const target = work.features[0].spells[0].resourceKey.slice(0, -5);
      assert.equal(copy.features[0].spells[0].resourceKey, moved.get(target) + "-f1-r");
    }
    const full = { ...first.library, classes: [...first.library.classes,
      ...Array.from({ length: api.ADD_LIMITS.classes - first.library.classes.length }, (_, index) => ({
        ...record, id: "user-cl-fill000" + index, name: "測試" + index
      }))] };
    const again = own(api.planMerge(inside(full), inside(source)));
    assert.equal(again.ok, true);
    assert.deepEqual(again.referenceRemaps, first.referenceRemaps);
    assert.deepEqual(again.added, []);
  }
}

{
  const spell = { ...craftedSpell, classes: ["wizard"] };
  const item = { id: "user-item-lantern1", kind: "wondrous", name: "潮音燈", rarity: "common", use: "carried",
    actionSeq: 1, spells: [{ n: 1, spell: spell.spellId, cost: 0 }] };
  const maker = { ...record, equipment: { A: { items: [{ kind: "magic", id: item.id, quantity: 1 }], gold: 0 }, B: { gold: 10 } } };
  const source = { version: 4, items: [item], classes: [maker], spells: [spell] };
  const before = { ...source, spells: [{ ...spell, description: "本機版本的說明。" }] };
  const first = own(api.planMerge(inside(before), inside(source)));
  assert.equal(first.ok, true);
  const newSpell = first.library.spells.find(work => work.spellId !== spell.spellId);
  const newItem = first.library.items.find(work => work.id !== item.id);
  const newClass = first.library.classes.find(work => work.id !== maker.id);
  assert.equal(newItem.spells[0].spell, newSpell.spellId);
  assert.equal(newClass.equipment.A.items[0].id, newItem.id);
  const full = { ...first.library, items: [...first.library.items, ...Array.from({ length: api.ADD_LIMITS.items - 2 }, (_, i) => ({
    ...item, id: "user-item-fill" + String(i).padStart(4, "0"), name: "測試燈" + i
  }))] };
  const again = own(api.planMerge(inside(full), inside(source)));
  assert.equal(again.ok, true);
  assert.deepEqual(again.added, []);
}

{
  const setUse = (work, use) => ({ ...work, features: work.features.map((feature, index) => index ? feature : {
    ...feature, actions: [{ ...feature.actions[0], use }]
  }) });
  const use = { from: "spellSlot", minLevel: 2 };
  const library = { version: 4, classes: [setUse(record, use)], subclasses: [setUse(subclass, use)] };
  assert.deepEqual(inspect(library).library.classes[0].features[0].actions[0].use, use);
  assert.deepEqual(inspect(library).library.subclasses[0].features[0].actions[0].use, use);
  for (const invalid of [{ from: "spellSlot" }, { ...use, minLevel: 0 }, { ...use, minLevel: 10 }, { ...use, minLevel: "2" }, { ...use, cost: 2 }]) {
    assert.equal(inspect({ ...library, classes: [setUse(record, invalid)] }).status, "invalid");
    assert.equal(inspect({ ...library, subclasses: [setUse(subclass, invalid)] }).status, "invalid");
  }
  const id = "user-feat-tidemark";
  const feat = { id, name: "潮痕之姿", type: "general", effects: [{ name: "潮痕", text: "潮痕效果。", hint: { panels: ["overview"], while: id } }],
    state: { label: "潮痕" }, stateGrants: [{ state: id, grants: { acBonus: { value: 2 } } }] };
  const featLibrary = { version: 4, feats: [feat] };
  assert.deepEqual(inspect(featLibrary).library.feats, [feat]);
  for (const state of [{ label: "" }, { ...feat.state, start: { use } }, { ...feat.state, temporaryHp: { kind: "classLevel" } }]) {
    assert.equal(inspect({ ...featLibrary, feats: [{ ...feat, state }] }).status, "invalid");
  }
  const local = { ...featLibrary, feats: [{ ...feat, name: "其他潮痕" }] };
  const merged = own(api.planMerge(inside(local), inside(featLibrary)));
  assert.equal(merged.ok, true);
  const added = merged.library.feats[1];
  assert.notEqual(added.id, id);
  assert.equal(added.stateGrants[0].state, added.id);
  assert.equal(added.effects[0].hint.while, added.id);
  assert.equal(own(api.planMerge(inside(merged.library), inside(featLibrary))).added.length, 0);
}

{
  const steps = [
    { check: { kind: "target-save", abilities: ["str", "dex"], dc: { source: "ability", ability: "str" } }, effect: { kind: "manual", text: "失敗時受到束縛。" } },
    { when: { step: 0, result: "failure" }, effect: { kind: "damage", formula: "2d6", damageType: "cold" } },
    { effect: { kind: "healing", fixed: 3, target: "choice" } }
  ];
  const customized = {
    ...record,
    features: record.features.map((feature, index) => index ? feature : {
      ...feature, actions: [{ ...feature.actions[0], dice: "1d6", resolution: steps, importedNote: "留著" }]
    })
  };
  const spell = { ...craftedSpell, classes: ["wizard"], resolution: steps };
  const migrated = inspect({ version: 2, classes: [record] });
  assert.equal(migrated.library.version, api.VERSION);
  assert.deepEqual(migrated.library.classes[0].features[0].actions, record.features[0].actions, "v2 actions stay unclassified");
  const library = inspect({ version: 3, classes: [customized], spells: [spell] }).library;
  assert.deepEqual(library.classes[0].features[0].actions[0], customized.features[0].actions[0]);
  assert.deepEqual(library.spells[0].resolution, steps);
  for (const resolution of [null, [{ when: { step: 0, result: "success" }, effect: { kind: "healing", fixed: 3 } }],
    [{ effect: { kind: "damage", formula: "2d600" } }], [{ effect: { kind: "temporary-hp", fixed: 1, target: "choice" } }]]) {
    assert.equal(inspect({ version: 3, spells: [{ ...spell, resolution }] }).status, "invalid", "malformed resolution rejects the whole library");
  }
}

{
  const spell = { ...craftedSpell, classes: ["wizard"] };
  const resolve = (resolution, level, effectiveLevel, characterLevel) => own(context.TabletopResolution.resolveSpellSteps(
    inside(resolution), { spellLevel: level, effectiveLevel, characterLevel }));
  const ray = { check: { kind: "attack", attack: "spell" }, effect: { kind: "damage", formula: "1d10" },
    scaling: { tiers: { 5: { formula: "2d10", repeat: 2 }, 17: { formula: "4d10", repeat: 3 } } } };
  const followUp = { when: { step: 0, result: "hit" }, effect: { kind: "manual", text: "推開 5 呎" },
    scaling: { tiers: { 11: { text: "推開 10 呎" } } } };
  const cantrip = { ...spell, level: 0, resolution: [ray, followUp] };
  assert.deepEqual(inspect({ version: 3, spells: [cantrip] }).library.spells[0].resolution, cantrip.resolution);
  for (const [level, repeat, dice, text] of [[4, 1, "1d10", "推開 5 呎"], [5, 2, "2d10", "推開 5 呎"],
    [11, 2, "2d10", "推開 10 呎"], [17, 3, "4d10", "推開 10 呎"]]) {
    const steps = resolve(cantrip.resolution, 0, 0, level);
    assert.deepEqual(steps.slice(0, repeat).map(step => step.effect.formula), Array(repeat).fill(dice));
    assert.deepEqual(steps.slice(repeat).map(step => [step.when.step, step.effect.text]), Array.from({ length: repeat }, (_, index) => [index, text]));
  }
  const blast = { effect: { kind: "damage", fixed: 5 }, scaling: { perSlot: { dice: "1d6", fixed: 2, repeat: 1 } } };
  assert.deepEqual(inspect({ version: 3, spells: [{ ...spell, resolution: [blast] }] }).library.spells[0].resolution, [blast]);
  assert.equal(resolve([blast], 1, 1, 17)[0].effect.fixed, 5);
  assert.deepEqual(resolve([blast], 1, 3, 17).map(step => step.effect.formula), Array(3).fill("2d6+5+4"));
  assert.deepEqual(resolve([{ ...blast, scaling: { perSlot: { fixed: 2 } } }], 1, 3, 17).map(step => step.effect.fixed), [9]);
  for (const wrong of [
    { ...spell, resolution: [ray] },
    { ...cantrip, resolution: [blast] },
    { ...spell, resolution: [{ ...blast, scaling: { perSlot: { dice: "13d6" } } }] },
    { ...spell, resolution: [{ ...blast, scaling: { perSlot: { repeat: 3 } } }] },
    { ...cantrip, resolution: [{ ...ray, scaling: { tiers: { 6: { formula: "2d10" } } } }] },
    { ...spell, resolution: [{ effect: { kind: "value", fixed: 20, target: "self" } }] }
  ]) {
    assert.equal(inspect({ version: 3, spells: [wrong] }).status, "invalid");
  }
  assert.equal(context.TabletopResolution.normalize(inside([ray])), null, "scaling belongs to spells");
}

{
  const data = { version: 2, spells: [craftedSpell, unusedSpell], classes: [caster] };
  assert.equal(inspect(data).status, "ok");
  assert.equal(inspect({ ...data, classes: [] }).status, "ok", "刪職後法術作品保留孤兒職業 ID");
  const notCaster = { ...caster, spellcasting: { progression: "none" } };
  assert.equal(inspect({ ...data, classes: [notCaster] }).path, "spells[0]");
  const cast = spellcasting => inspect({ version: 2, classes: [{ ...caster, spellcasting: { ...caster.spellcasting, ...spellcasting } }] });
  assert.equal(cast({ progression: "pact" }).path, "classes[0]");
  assert.equal(cast({ list: casterId }).path, "classes[0]");
  for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
    const result = cast({ ability });
    assert.equal(result.status, "ok", ability);
    assert.equal(result.library.classes[0].spellcasting.ability, ability);
  }
  const invalidAbility = cast({ ability: "luck" });
  assert.equal(invalidAbility.status, "invalid");
  assert.equal(invalidAbility.path, "classes[0]");
  assert.equal(cast({ cantrips: [], prepared: [{ level: 2, value: 3 }] }).status, "ok", "可從 2 級以後才開始施法");
  assert.equal(cast({ prepared: [] }).path, "classes[0]");
  assert.equal(cast({ prepared: [{ level: 1, value: 3 }, { level: 2, value: 2 }] }).path, "classes[0]");
  assert.equal(cast({ cantrips: [{ level: 1, value: 7 }] }).path, "classes[0]");
  assert.equal(cast({ spells: ["light", "light"] }).path, "classes[0]");
  const catalog = context.SpellCatalog;
  context.SpellCatalog = { ...catalog, getReferenceSpell: id => id === "reference-only" ? { playable: false } : catalog.getReferenceSpell(id) };
  assert.equal(cast({ spells: ["reference-only"] }).path, "classes[0]");
  assert.equal(cast({ spells: ["unavailable-spell", "custom-spell-missing"] }).status, "ok");
  context.SpellCatalog = catalog;
  const thirdCaster = {
    ...subclass, id: "user-sc-lens0001", class: casterId, features: [{ n: 1, level: 3, name: "折射", text: "學會折射光線。" }],
    spellcasting: { progression: "third", list: "wizard", ability: "int", cantrips: [], prepared: [{ level: 3, value: 2 }] }
  };
  assert.equal(inspect({ version: 2, classes: [notCaster], subclasses: [thirdCaster] }).status, "ok");
  assert.equal(inspect({ version: 2, classes: [caster], subclasses: [thirdCaster] }).path, "subclasses[0]");
  assert.equal(replace({ version: 2, classes: [notCaster], subclasses: [thirdCaster] }).ok, true);
  const entryAt = level => inside({ classId: casterId, level, subclassId: thirdCaster.id });
  assert.equal(context.getClassEntryCasterLevel(entryAt(2)), 0);
  assert.deepEqual(own(context.getSpellSlotCounts(entryAt(2))).slice(0, 2), [0, 0]);
  assert.equal(context.getPreparedSpellLimit(entryAt(2)), null);
  assert.equal(context.getClassEntryCasterLevel(entryAt(3)), 1);
  assert.deepEqual(own(context.getSpellSlotCounts(entryAt(3))).slice(0, 2), [2, 0]);
  assert.equal(context.getPreparedSpellLimit(entryAt(3)), 2);
  assert.equal(context.getClassBaseSpellListId(casterId, thirdCaster.id), "wizard");
  assert.equal(context.getClassEntryCasterLevel(entryAt(4), { multiclass: true }), 1);
  assert.equal(context.getClassEntryCasterLevel(entryAt(4)), 2);

  assert.equal(replace(data).ok, true);
  const projected = context.getClassRules(casterId);
  assert.equal(projected.spellcasting, "half");
  assert.equal(projected.spellcastingAbility, "int");
  assert.deepEqual(own(projected.spellcastingRules), { list: "wizard", spells: ["light", craftedSpellId, unusedSpellId] });
  assert.deepEqual(own(context.getSpellSlotCounts(casterId, 3)).slice(0, 3), [3, 0, 0]);
  assert.equal(context.getClassCantripLimit(casterId, 1), 0);
  assert.equal(context.getClassCantripLimit(casterId, 3), 2);
  assert.equal(context.getPreparedSpellLimit(casterId, 3), 4);
  assert.equal(context.getPreparedSpellLimit(casterId, 20), 4);
  assert.equal(context.classCanAccessSpellLevel(casterId, 3, 2), false);
  const multiclass = { class: casterId, level: "3", __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 2 }] } };
  assert.deepEqual(own(context.getCharacterSpellSlots(inside(multiclass))).slots.slice(0, 3), [4, 3, 0]);
  const pact = { ...multiclass, __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 2 }] } };
  assert.deepEqual(own(context.getCharacterSpellSlots(inside(pact))).pact, { level: 1, count: 2 });
  assert.equal(context.SpellCatalog.getSpellIds(casterId, 1).includes("magic-missile"), true, "借用法師法表");
  assert.equal(context.SpellCatalog.getSpellIds(casterId, 1).includes(craftedSpellId), true, "同時讀入自創法術");
  assert.equal(context.SpellCatalog.getSpellIds(casterId, 0).filter(id => id === "light").length, 1, "顯式法表與借用法表去重");
  assert.equal(context.SpellCatalog.getSpellIds(casterId, 1, { includeUser: false }).length, 0, "快速創角略過自創職業及法術");
  assert.deepEqual(own(api.getSpellClassOptions()).at(-1), { id: casterId, name: caster.name, source: "user" });
  assert.equal(api.saveClass(inside(notCaster)).reason, "spellcastingInUse");
  assert.equal(inspect({ version: 2, classes: [notCaster], spells: [craftedSpell] }).status, "invalid");

  const share = own(api.getShareState(inside({ class: casterId, __spellManagement: { entries: [{ spellId: craftedSpellId, spellClass: casterId }] } })));
  assert.deepEqual(share.classes.map(item => item.id), [casterId]);
  assert.deepEqual(share.spells.map(item => item.spellId), [craftedSpellId]);
  assert.equal(share.classes[0].spellcasting.spells.includes(unusedSpellId), true);
  assert.equal(inspect(share).status, "ok");
  assert.equal(api.removeClass(casterId).ok, true);
  assert.deepEqual(own(api.getSpellRecord(craftedSpellId).classes), [casterId]);
  assert.equal(api.getSpellClassOptions().some(item => item.id === casterId), false);
  assert.equal(context.SpellCatalog.getClassIds(craftedSpellId).includes(casterId), false);
  assert.equal(api.saveClass(inside(caster)).ok, true);
  assert.equal(context.SpellCatalog.getClassIds(craftedSpellId).includes(casterId), true);
  assert.equal(api.removeSpell(craftedSpellId).ok, true);
  assert.equal(api.getClassRecord(casterId).spellcasting.spells.includes(craftedSpellId), true);
  assert.equal(replace({ ...data, classes: [{ ...caster, spellcasting: { ...caster.spellcasting, progression: "full" } }] }).ok, true);
  assert.equal(context.getSpellSlotCounts(casterId, 17)[8], 1);
}

verifyUserValidation({ api, inside, own, readStored: () => stored });
require("./tools/regression-library-formats").verifyLibraryFormats({ api, context, inside, own, record, caster });
require("./tools/regression-formula-links").verifyFormulaLinks({ api, context, own, inside, inspect, replace, record, subclass, optionLibrary });

// 編號可能比名稱長。新增、補回主職和合併都必須先驗證整庫實際寫入的值，失敗不得改動原庫。
{
  const sum = (name, count) => Array(count).fill("〔" + name + "〕").join("+");
  const star = { n: 1, name: "星", expr: "1", shared: true };
  const owner = count => ({ ...record, formulaSeq: 2, formulas: [star, { n: 2, name: "光", expr: sum("星", count) }] });
  const parent = { ...record, formulaSeq: 999, formulas: [{ ...star, n: 999 }] };
  const child = count => ({ ...subclass, formulaSeq: 1, formulas: [{ n: 1, name: "光", expr: sum("主職・星", count) }] });
  const incoming = { version: api.VERSION, classes: [parent] };
  const pending = { version: api.VERSION, subclasses: [child(14)] };
  const reread = () => {
    const saved = JSON.parse(stored);
    assert.deepEqual(inspect(saved).library, saved);
    assert.equal(api.load(), "ok");
    assert.deepEqual(own(api.getLibrary()), saved);
    return saved;
  };
  const reject = (operation, reason = "invalid") => {
    const before = stored;
    assert.equal(operation().reason, reason);
    assert.equal(stored, before);
    assert.deepEqual(own(api.getLibrary()), JSON.parse(before));
  };
  assert.equal(replace(null).ok, true);
  reject(() => api.saveClass(inside(owner(30))));
  const tips = owner(1);
  tips.features = [{ ...record.features[0], summary: "〔星〕".repeat(31) }];
  reject(() => api.saveClass(inside(tips)));
  const feat = { id: "user-feat-star0001", name: "星光", type: "general", formulaSeq: 1, formulas: [{ n: 1, name: "星", expr: "1" }],
    effects: ["甲", "乙", "丙"].map(name => ({ name, text: "〔星〕".repeat(400) })) };
  reject(() => replace({ version: api.VERSION, feats: [feat] }));
  assert.equal(api.saveClass(inside(owner(24))).ok, true);
  assert.equal(reread().classes[0].formulas[1].expr, sum("#1", 24));
  assert.equal(replace(pending).ok, true);
  assert.equal(reread().subclasses[0].formulas[0].expr, sum("主職・星", 14));
  reject(() => api.saveClass(inside(parent)));
  reject(() => merge(incoming));
  assert.equal(api.planMerge(inside(incoming), inside(pending)).reason, "invalid");
  assert.equal(replace({ ...pending, subclasses: [child(12)] }).ok, true);
  assert.equal(merge(incoming).ok, true);
  assert.equal(reread().subclasses[0].formulas[0].expr, sum("主職・#999", 12));

  const data = context.Twd20Data;
  const ascii = owner(24);
  ascii.formulas[0] = { ...star, name: "A" };
  ascii.formulas[1].expr = sum("A", 24);
  const encoded = inspect({ version: api.VERSION, classes: [ascii] }).library;
  const limit = data.bytes(encoded) - 1;
  assert.equal(replace(null).ok, true);
  try {
    context.Twd20Data = { ...data, LIMITS: { ...data.LIMITS, libraryBytes: limit } };
    reject(() => api.saveClass(inside(ascii)), "bytes");
    assert.equal(api.planMerge(null, inside({ version: api.VERSION, classes: [ascii] })).reason, "bytes");
  } finally {
    context.Twd20Data = data;
  }
}

// 額外資料只占保留欄位的額度，不能當成公式、表格或作品編號。
{
  const extra = { amountFormula: "請保留", dice: "〔不啟用〕", future: { kind: "formula", formula: "請保留" },
    options: [{ text: "〔星〕" }], effect: { amountFormula: "請保留" } };
  const legacy = { ...record, features: [{ ...record.features[0], ...extra }] };
  const spell = { ...craftedSpell, id: 42, classes: ["wizard"], resolution: [{ effect: { kind: "healing", formula: "1d6" } }],
    table: [{ n: 1, label: "假表", kind: "number", values: [{ level: 1, value: 5 }] }], class: ownerId };
  assert.equal(replace({ version: 10, classes: [legacy], spells: [spell] }).ok, true);
  const decorated = { ...legacy, formulaSeq: 1, formulas: [{ n: 1, name: "星", expr: "1" }] };
  assert.equal(api.saveClass(inside(decorated)).ok, true);
  const edit = { ...spell, formulaSeq: 1, formulas: [{ n: 1, name: "星", expr: "2" }], description: "亮度〔星〕" };
  assert.equal(api.saveSpell(inside(edit), spell.spellId).ok, true);
  assert.equal(api.load(), "ok");
  const exported = own(api.getExportState());
  for (const [key, value] of Object.entries(extra)) assert.deepEqual(exported.classes[0].features[0][key], value);
  assert.equal(exported.spells[0].id, 42);
  assert.deepEqual(exported.spells[0].table, spell.table);
  assert.equal(exported.spells[0].description, "亮度〔#1〕");
  assert.equal(api.renderFormulaText("〔#1〕", spell.spellId), "2");
  assert.deepEqual(inspect(exported).library, exported);
  for (const expr of ["{假表}", "〔主職・星〕", "〔找不到〕"]) {
    const invalid = { ...edit, resolution: [{ effect: { kind: "healing", amountFormula: expr } }] };
    assert.equal(inspect({ ...exported, spells: [invalid] }).status, "invalid");
  }
}

// 生物連結只取自敘述。表格序號、未啟用欄位與自訂按鈕標題不能把其他資料卡帶入分享或備份。
{
  const [guard] = makeSummonLibrary().creatures;
  const bird = { ...guard, name: "星渡燕" };
  const privateCard = { ...guard, id: "user-creature-private1", name: "#1", intro: "不相干的介紹" };
  const owner = { ...record, formulaSeq: 1, formulas: [{ n: 1, name: "星", expr: "{星距}+1" }],
    tableSeq: 1, table: [{ n: 1, label: "星距", kind: "number", values: [{ level: 1, value: 2 }] }],
    features: [{ ...record.features[0], name: "引星燕", text: "距離〔星〕，召來{星渡燕}。", future: { text: "{#1}" } }] };
  const item = { id: "user-item-lantern1", kind: "wondrous", name: "潮音燈", rarity: "common", use: "carried",
    actionSeq: 1, uses: [{ n: 1, name: "招引", type: "action", cost: 0, text: "引來{星渡燕}。" }] };
  const spell = { ...craftedSpell, classes: ["wizard"], description: "召來{星渡燕}。",
    resolution: [{ effect: { kind: "manual", text: "手動記錄 {#1}" } }] };
  assert.equal(replace({ version: api.VERSION, classes: [owner], creatures: [bird, privateCard], items: [item], spells: [spell] }).ok, true);
  assert.equal(api.getLibrary().classes[0].formulas[0].expr, "{#1}+1");
  assert.equal(context.BestiaryCatalog.findByName("#1"), privateCard.id);
  const preferences = { customActions: [{ label: "{#1}", description: "叫來{星渡燕}" }] };
  const role = { class: ownerId, level: "3" };
  const action = { __tabletopActionPreferences: preferences };
  for (const state of [role, action, { __inventory: { items: [{ magic: { id: item.id } }] } }, { spell: spell.spellId }]) {
    const shared = own(api.getShareState(inside(state)));
    const backup = own(api.getBackupDependencies(inside(state)));
    for (const library of [shared, backup]) assert.deepEqual(library.creatures.map(row => row.id), [bird.id]);
  }
  const settings = { "dnd.tabletopActionPreferences.v1": JSON.stringify(preferences) };
  assert.deepEqual(own(api.getBackupDependencies(inside({}), undefined, { settings })).creatures.map(row => row.id), [bird.id]);
  assert.deepEqual(own(api.creatureNameReferences("#1")), []);
}

{
  const types = ["origin", "general"];
  const feature = { n: 1, level: 4, name: "屬性值提升", text: "選擇一個專長。", feat: types };
  assert.equal(replace({ version: api.VERSION, classes: [{ ...record, features: [feature] }] }).ok, true);
  assert.equal(api.getClassFeatSlots(ownerId, 3).length, 0);
  const slots = api.getClassFeatSlots(ownerId, 4);
  assert.deepEqual(own(slots), [{ key: ownerId + "-f1", label: feature.name, type: types, level: 4 }]);
  slots[0].type.pop();
  context.getClassRules(ownerId).features[0].feat.pop();
  assert.deepEqual(own(api.getClassRecord(ownerId).features[0].feat), types, "專長選單與職業規則不能改寫共用作品");
}

// 匯入問題要指回原始 JSON。即使單筆 hints 轉成 hint、專長各效果的提示合併檢查，也不改寫位置。
{
  const sample = makeWorkspaceLibrary();
  const single = { panels: ["overview"] };
  const mode = { feature: 1, options: [99] };
  const set = { mode: "single", changeOn: "levelUp", itemSeq: 2,
    items: [1, 2].map(n => ({ n, name: "潮向" + n, text: "潮向說明" })) };
  const check = (kind, work, field, message) => {
    const result = inspect({ version: 10, [kind]: [work] });
    assert.equal(result.status, "invalid");
    assert.equal(result.path, kind + "[0]");
    assert.deepEqual(result.issues.map(issue => issue.field), [field]);
    assert.match(result.issues[0].message, message);
  };
  const sub = sample.subclasses[0];
  sub.features[0].optionSet = set;
  for (const [bad, field, message] of [
    [{ panels: ["other"] }, "panels", /overview/u],
    [{ text: "字".repeat(121) }, "text", /120/u],
    [{ while: "x", unless: "x" }, "unless", /while/u],
    [{ modeCondition: { feature: 99, options: [1] } }, "modeCondition.feature", /來源/u],
    [{ modeCondition: mode }, "modeCondition.options", /序號/u]
  ]) {
    sub.features[1].hints = [single, { ...single, ...bad }];
    check("subclasses", sub, "features[1].hints[1]." + field, message);
  }
  const feat = sample.feats[0];
  feat.optionSet = set;
  feat.effects[0].hint = single;
  feat.effects[1].hints = [{ ...single, modeCondition: mode }];
  check("feats", feat, "effects[1].hints[0].modeCondition.options", /序號/u);
  for (const [kind, rows] of [["classes", "features"], ["races", "traits"], ["optionLibraries", "options"], ["classOptions"], ["items"]]) {
    const work = sample[kind][0];
    const target = rows ? work[rows][1] : work;
    target.hint = { ...single, while: "missing" };
    check(kind, work, (rows ? rows + "[1]." : "") + "hint.while", /狀態/u);
  }
}

{
  const original = stored;
  const mounted = own(api.getLibrary());
  const read = context.dndStorage.getItem;
  for (const failedRead of [() => { throw new Error("storage unavailable"); }, () => undefined]) {
    context.dndStorage.getItem = failedRead;
    assert.equal(api.load(), "invalid", "讀取失敗不能卸下現有作品、改掛空庫");
    assert.equal(api.getExportState(), null);
    assert.equal(replace({ version: api.VERSION }).reason, "invalid");
    assert.equal(merge({ version: api.VERSION, classes: [record] }).reason, "invalid");
    assert.equal(api.mergeLegacyState(inside({ version: api.VERSION, classes: [record] })).reason, "skipped");
    assert.equal(stored, original, "只有讀取失敗、仍可寫入時也須保留原始資料");
    assert.deepEqual(own(api.getLibrary()), mounted);
  }
  context.dndStorage.getItem = read;
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(api.getExportState()), mounted);
}

{
  const spellcasting = { ...caster.spellcasting, spells: [craftedSpellId] };
  const native = { ...caster, spellcasting, features: caster.features.map(feature => feature.n === 1
    ? { ...feature, spellSeq: 1, spells: [{ n: 1, spell: craftedSpellId, use: "shortRest" }] } : feature) };
  const source = { version: 2, classes: [native], spells: [craftedSpell] };
  const local = { ...source, spells: [{ ...craftedSpell, description: "這是裝置上原本不同的作品。" }] };
  assert.equal(replace(local).ok, true);
  const result = merge(source);
  assert.equal(result.ok, true);
  const [addedClass, addedSpell] = result.added;
  assert.equal(addedClass.kind, "classes");
  assert.equal(addedSpell.kind, "spells");
  assert.notEqual(addedClass.id, casterId);
  assert.notEqual(addedSpell.id, craftedSpellId);
  assert.deepEqual(result.library.classes[0].spellcasting.spells, [craftedSpellId]);
  assert.equal(result.library.classes[0].features[0].spells[0].spell, craftedSpellId);
  assert.deepEqual(result.library.spells[0].classes, [casterId]);
  assert.deepEqual(result.library.classes[1].spellcasting.spells, [addedSpell.id]);
  assert.equal(result.library.classes[1].features[0].spells[0].spell, addedSpell.id);
  assert.deepEqual(result.library.spells[1].classes, [addedClass.id]);
  assert.deepEqual(merge(source).added, []);
  assert.equal(api.removeClass(casterId).ok, true);
  assert.equal(api.removeSpell(craftedSpellId).ok, true);
  assert.equal(merge(source).skipped, 2);

  // 主職的內容撞號就算原法術本身沒有改字，也要為新主職保存自己的法術作品。
  assert.equal(replace({ ...source, classes: [{ ...native, hitDie: 6 }] }).ok, true);
  const parentCollision = merge(source);
  assert.equal(parentCollision.ok, true);
  assert.equal(parentCollision.added.length, 2);
  assert.deepEqual(parentCollision.library.spells[1].classes, [parentCollision.added[0].id]);
  assert.deepEqual(merge(source).added, []);
  stored = null;
}

{
  const classLevel = classId => ({ effect: { kind: "healing", fixed: 1, add: { source: "class-level", classId } } });
  const resolution = [classLevel(casterId), classLevel("wizard"), classLevel(ownerId),
    { effect: { kind: "manual", text: `備註：${casterId}` } }];
  const spell = { ...craftedSpell, resolution };
  const native = { ...caster, spellcasting: { ...caster.spellcasting, spells: [craftedSpellId] } };
  const local = { version: 3, classes: [{ ...native, hitDie: 6 }], spells: [spell] };
  const source = { ...local, classes: [native] };
  assert.equal(replace(local).ok, true);
  const merged = merge(source);
  assert.equal(merged.ok, true);
  const [classCopy, spellCopy] = merged.added;
  assert.equal(classCopy.kind, "classes");
  assert.equal(spellCopy.kind, "spells");
  assert.deepEqual(merged.library.classes[1].spellcasting.spells, [spellCopy.id]);
  assert.deepEqual(merged.library.spells[0].resolution, resolution, "保留本機原法術的結算");
  assert.deepEqual(merged.library.spells[1].classes, [classCopy.id]);
  assert.deepEqual(merged.library.spells[1].resolution, [classLevel(classCopy.id), ...resolution.slice(1)]);
  const again = merge(source);
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.referenceRemaps, merged.referenceRemaps);

  const external = { ...craftedSpell, classes: ["wizard"], resolution: [classLevel(ownerId)] };
  const localExternal = { version: 3, classes: [{ ...record, hitDie: 6 }], spells: [external] };
  assert.equal(replace(localExternal).ok, true);
  const prior = merge({ version: 3, classes: [record] });
  assert.equal(prior.ok, true);
  const [ownerCopy] = prior.added;
  const externalPack = { ...localExternal, classes: [record] };
  const externalMerge = merge(externalPack);
  assert.equal(externalMerge.ok, true);
  assert.deepEqual(externalMerge.added.map(item => item.kind), ["spells"]);
  assert.deepEqual(externalMerge.library.spells[0].resolution, external.resolution);
  assert.deepEqual(externalMerge.library.spells[1].classes, ["wizard"]);
  assert.deepEqual(externalMerge.library.spells[1].resolution, [classLevel(ownerCopy.id)], "結算可引用不在法術職業清單的既有副本");
  const repeat = merge(externalPack);
  assert.deepEqual(repeat.added, []);
  assert.deepEqual(repeat.referenceRemaps, externalMerge.referenceRemaps);
  stored = null;
}

{
  const remainingId = "custom-spell-lens-veil";
  const remainingSpell = { ...craftedSpell, spellId: remainingId, nameZh: "亮面薄幕" };
  const spellKey = `${casterId}-f1`;
  const ability = { n: 1, level: 3, name: "折光遁術", text: "折光能引出古老的咒語。",
    spellSeq: 3, spellAbility: { kind: "choose", from: ["int", "wis"] },
    spells: [
      { n: 1, spell: craftedSpellId, use: "shortRest" },
      { n: 2, level: 4, pick: { ring: 1 }, use: "proficiency" },
      { n: 3, level: 5, spell: remainingId, use: "longRest" }
    ] };
  const classWithGrants = { ...caster, features: [ability, caster.features[1]] };
  const selected = { [spellKey]: { spell2: [unusedSpellId], spellAbility: ["wis"] } };
  const pack = { version: 2, classes: [classWithGrants], spells: [
    { ...craftedSpell, description: "目標投擲難度為 {法術DC} 的豁免。" }, unusedSpell, remainingSpell
  ] };
  assert.equal(replace(pack).ok, true);
  assert.equal(api.isValidPickState(inside({ __userContentPicks: selected })), true);
  assert.equal(api.isValidPickState(inside({ __userContentPicks: { [`${casterId}-f0`]: selected[spellKey] } })), false);
  const bad = mutate => {
    const candidate = own(pack);
    mutate(candidate.classes[0].features[0]);
    return inspect(candidate);
  };
  assert.equal(bad(feature => { feature.spells[0].level = 2; }).path, "classes[0]");
  assert.equal(bad(feature => { feature.spells[1].n = 1; }).path, "classes[0]");
  assert.equal(bad(feature => { feature.spellSeq = 2; }).path, "classes[0]");
  assert.equal(bad(feature => { feature.spells[0].pick = { ring: 1 }; }).path, "classes[0]");
  assert.equal(bad(feature => { feature.spells[0].use = "alwaysFree"; }).path, "classes[0]");
  api.setContentPicksState(inside(selected));
  const getCharacterClassEntries = context.getCharacterClassEntries;
  const character = { class: "fighter", level: "9", __multiclass: { enabled: true, classes: [{ classId: casterId, level: 2 }] },
    __userContentPicks: selected };
  context.getCharacterClassEntries = (state, options) => getCharacterClassEntries(state || inside(character), options);
  try {
    const grants = () => own(api.getActiveGrantedSpells());
    const advance = level => { character.__multiclass.classes[0].level = level; api.invalidateGrants(); };
    const selectionInShare = () => own(api.getShareState(inside(character)))?.spells?.map(spell => spell.spellId) || [];
    assert.deepEqual(grants(), [], "主職等級未達，即使總等級已足也不給法術");
    assert.deepEqual(selectionInShare(), []);
    advance(3);
    assert.deepEqual(grants(), [{ key: `${spellKey}-s1`, spellId: craftedSpellId, use: "shortRest", ability: "wis", kind: "class",
      name: ability.name, owner: caster.name, classId: casterId }]);
    assert.deepEqual(selectionInShare(), [craftedSpellId]);
    advance(4);
    assert.deepEqual(grants().map(grant => [grant.key, grant.spellId, grant.use, grant.classId]),
      [[`${spellKey}-s1`, craftedSpellId, "shortRest", casterId], [`${spellKey}-s2`, unusedSpellId, "proficiency", casterId]]);
    assert.deepEqual(selectionInShare(), [craftedSpellId, unusedSpellId]);
    advance(2);
    assert.deepEqual(grants(), []);
    assert.deepEqual(own(api.getContentPicksState()), selected);
    advance(4);
    assert.equal(api.removeSpell(craftedSpellId).ok, true);
    assert.deepEqual(grants().map(grant => grant.spellId), [unusedSpellId]);
    assert.equal(api.getActiveGrantedSpells({ includeMissing: true }).some(grant => grant.key === `${spellKey}-s1` && grant.missing), true);
    assert.equal(api.removeClass(casterId).ok, true);
    assert.deepEqual(grants(), []);
    assert.deepEqual(own(api.getContentPicksState()), selected);
    assert.equal(replace(pack).ok, true);
    assert.deepEqual(grants().map(grant => grant.spellId), [craftedSpellId, unusedSpellId]);
    assert.equal(api.getClassRecord(casterId).features[0].spellSeq, 3);
    advance(5);
    assert.deepEqual(selectionInShare(), [craftedSpellId, unusedSpellId, remainingId]);
  } finally {
    context.getCharacterClassEntries = getCharacterClassEntries;
    api.setContentPicksState({});
    stored = null;
  }
}

{
  const otherId = "user-cl-tide0002";
  const oldSubclassId = "user-sc-tideold1";
  const featureId = (classId, n) => classId + "-f" + n;
  const optionId = (classId, feature, n) => featureId(classId, feature) + "-o" + n;
  const cold = { n: 1, name: "寒潮", text: "承受寒潮。", grants: { resistances: ["cold"] } };
  const ember = { n: 4, name: "暖潮", text: "潮音的強度是 {職業等級}。", grants: { hitPoints: { perLevel: 1 } } };
  const group = { mode: "single", changeOn: "rest", itemSeq: 4, items: [cold, ember] };
  const ability = (n, optionSet) => ({ n, level: 3, name: "研習潮音", text: "辨識不同潮音。", optionSet });
  const tables = [{ n: 2, label: "潮音", kind: "number", values: [{ level: 3, value: 1 }, { level: 5, value: 2 }] }];
  const learn = { mode: "learn", count: { column: 2 }, itemSeq: 4, items: [cold, ember] };
  const features = [ability(1, group), ability(2, learn), ability(3, { ...group, changeOn: "longRest" }), ability(4, { ...group, changeOn: "never" })];
  const classWithOptions = { ...record, featureSeq: 4, features, tableSeq: 2, table: tables };
  const other = { ...classWithOptions, id: otherId, featureSeq: 1, features: [ability(1, group)] };
  const oldSubclass = { id: oldSubclassId, class: "fighter", name: "舊式研習", shortName: "舊式", featureSeq: 1,
    features: [ability(1, group)] };
  const pack = { version: 2, classes: [classWithOptions, other], subclasses: [oldSubclass] };
  assert.equal(replace(pack).ok, true);
  assert.deepEqual(own(api.getClassRecord(ownerId)).features[1].optionSet, learn);
  assert.deepEqual(own(context.getClassRules(ownerId).features.find(feature => feature.id === featureId(ownerId, 4)).userOptionSet),
    { mode: "single", changeOn: "never", items: group.items.map(item => ({ id: optionId(ownerId, 4, item.n), name: item.name })) });

  const bad = mutation => {
    const candidate = own(pack);
    mutation(candidate.classes[0].features);
    assert.equal(inspect(candidate).path, "classes[0]");
  };
  bad(features => { features[0].optionSet.items[1].n = 1; });
  bad(features => { features[0].optionSet.items[0].spells = [{ n: 1, spell: "light", use: "prepared" }]; });
  bad(features => { features[0].optionSet.items[0].playerChoice = { kind: "cantrips", list: "fighter" }; });
  bad(features => { features[0].optionSet.items[0].playerChoice = { kind: "style", list: "cleric" }; });
  bad(features => { features[1].optionSet.items[0].playerChoice = { kind: "style" }; });
  const training = own(classWithOptions);
  training.intro = "潮聲引路。\r\n循浪而行。";
  const trainingItems = training.features[0].optionSet.items;
  trainingItems[0].playerChoice = { kind: "style" };
  trainingItems[1].playerChoice = { kind: "cantrips", list: "cleric" };
  const normalized = inspect({ version: 3, classes: [training] }).library.classes[0];
  assert.equal(normalized.intro, "潮聲引路。\n循浪而行。");
  assert.deepEqual(normalized.features[0].optionSet.items, trainingItems);
  assert.equal(inspect({ version: 3, classes: [{ ...training, intro: "潮".repeat(601) }] }).status, "invalid");
  const optionPicks = value => api.isValidPickState(inside({ __userContentPicks: { [optionId(ownerId, 1, 4)]: value } }));
  assert.equal(optionPicks({ spell1: ["light"], spell2: ["guidance"] }), true);
  assert.equal(optionPicks({ spell1: ["light"], spell2: ["light"] }), false);
  assert.equal(optionPicks({ spell3: ["light"] }), false);
  bad(features => { features[0].optionSet.items[0].grants = { skills: { choose: 1 } }; });
  bad(features => { features[0].optionSet.items[0].grants = { abilityIncrease: { choose: 1 } }; });
  bad(features => { features[0].optionSet.items[0].grants = { wildShapeMaxCr: { cr: "1" } }; });
  bad(features => { features[0].optionSet.items[0].grants = { resistances: { choose: 1 } }; });
  bad(features => { features[0].optionSetSeq = 4; });
  bad(features => { delete features[0].optionSet; features[0].optionSetSeq = 1000; });
  bad(features => { features[0].optionSet.count = 1; });
  bad(features => { features[1].optionSet.count = { column: 1 }; });
  bad(features => { features[1].optionSet.changeOn = "rest"; });
  bad(features => {
    const items = Array.from({ length: 13 }, (_, index) => ({ n: index + 1, name: "長選項", text: "字".repeat(1000) }));
    features[0].optionSet = { mode: "learn", count: 1, itemSeq: 13, items };
  });

  const learned = [optionId(ownerId, 2, 4), optionId(ownerId, 2, 1)];
  const selected = {
    [featureId(ownerId, 1)]: { options: [optionId(ownerId, 1, 1)] },
    [featureId(ownerId, 2)]: { options: learned, spellAbility: ["wis"] },
    [featureId(otherId, 1)]: { options: [optionId(otherId, 1, 4)] },
    [featureId(oldSubclassId, 1)]: { options: [optionId(oldSubclassId, 1, 1)] }
  };
  assert.equal(api.isValidPickState(inside({ __userContentPicks: selected })), true);
  const invalidPicks = options => api.isValidPickState(inside({ __userContentPicks: { [featureId(ownerId, 2)]: { options } } }));
  assert.equal(invalidPicks([optionId(otherId, 2, 1)]), false);
  assert.equal(invalidPicks([learned[0], learned[0]]), false);
  assert.equal(invalidPicks([optionId(ownerId, 2, 9)]), true, "舊選項 ID 不在作品裡也能還原");
  api.setContentPicksState(inside(selected));
  const getCharacterClassEntries = context.getCharacterClassEntries;
  const multiclass = { enabled: true, classes: [{ classId: ownerId, level: 2 }, { classId: otherId, level: 5 }] };
  const character = { class: "fighter", level: "9", subclass: oldSubclassId, __multiclass: multiclass, __userContentPicks: selected };
  context.getCharacterClassEntries = (state, options) => getCharacterClassEntries(state || inside(character), options);
  try {
    const sources = () => own(context.getActiveEffectSources());
    const ids = () => sources().map(entry => entry.source.id);
    const advance = level => { multiclass.classes[0].level = level; api.invalidateGrants(); };
    const shared = () => own(api.getShareContentPicks(inside(character)));
    const ownCold = optionId(ownerId, 1, 1);
    const rivalEmber = optionId(otherId, 1, 4);
    const oldCold = optionId(oldSubclassId, 1, 1);
    assert.deepEqual(ids(), [oldCold, rivalEmber], "累計等級和另一個同名職業的等級不會讓主職能力提早生效");
    assert.deepEqual(shared(), {
      [featureId(ownerId, 2)]: { spellAbility: ["wis"] },
      [featureId(otherId, 1)]: selected[featureId(otherId, 1)],
      [featureId(oldSubclassId, 1)]: selected[featureId(oldSubclassId, 1)]
    });
    advance(3);
    assert.deepEqual(ids(), [oldCold, ownCold, learned[0], rivalEmber], "照角色勾選先後選出前 N 項");
    assert.deepEqual(shared()[featureId(ownerId, 2)], { options: [learned[0]], spellAbility: ["wis"] });
    context.document = { getElementById: key => typeof character[key] === "string" ? { value: character[key] } : null };
    context.restoreCharacterMulticlassState(inside(character));
    assert.deepEqual(own(context.getActiveEffectHitPoints(inside(sources()))).map(({ classLevel }) => classLevel), [3, 5]);
    context.restoreCharacterMulticlassState(null);
    delete context.document;
    advance(5);
    assert.deepEqual(ids(), [oldCold, ownCold, learned[1], learned[0], rivalEmber]);
    assert.deepEqual(shared(), selected);

    context.document = { getElementById: () => null, querySelectorAll: () => [] };
    context.ActionPanel = { LIST_BULLET: "•" };
    assert.deepEqual(own(api.getRestOptionGroups()).map(({ key, when }) => [key, when]), [
      [featureId(ownerId, 1), "either"], [featureId(ownerId, 3), "longRest"], [featureId(otherId, 1), "either"], [featureId(oldSubclassId, 1), "either"]
    ]);
    assert.equal(api.getSubclassFeatureLabel(featureId(ownerId, 1)), "研習潮音（寒潮）");
    assert.match(api.renderUserFeatureTabletopText(featureId(ownerId, 2), "潮音", inside({ overview: true })), /已選：寒潮、暖潮/);
    assert.match(api.renderUserFeatureTabletopText(featureId(ownerId, 2), "潮音"), /潮音的強度是 5/);
    assert.equal(api.setRestOptionChoice(featureId(ownerId, 1), [optionId(ownerId, 1, 4)]), true);
    assert.equal(api.getSubclassFeatureLabel(featureId(ownerId, 1)), "研習潮音（暖潮）");
    assert.equal(api.getSubclassFeatureLabel(featureId(otherId, 1)), "研習潮音（暖潮）");
    assert.deepEqual(own(api.getContentPicksState())[featureId(oldSubclassId, 1)].options, [oldCold]);
    delete context.document;
    delete context.ActionPanel;

    api.setContentPicksState(inside(selected));
    advance(2);
    assert.deepEqual(ids(), [oldCold, rivalEmber]);
    assert.deepEqual(own(api.getContentPicksState()), selected);
    advance(5);
    assert.equal(api.removeClass(ownerId).ok, true);
    assert.deepEqual(ids(), [oldCold, rivalEmber]);
    assert.deepEqual(own(api.getContentPicksState()), selected);
    assert.equal(replace(pack).ok, true);
    assert.deepEqual(ids(), [oldCold, ownCold, learned[1], learned[0], rivalEmber]);
    const removed = own(pack);
    const edited = removed.classes[0].features[0];
    delete edited.optionSet;
    edited.optionSetSeq = 4;
    assert.equal(replace(removed).ok, true);
    assert.equal(api.getClassRecord(ownerId).features[0].optionSetSeq, 4);
    assert.deepEqual(ids(), [oldCold, learned[1], learned[0], rivalEmber]);
    const rebuilt = own(pack);
    rebuilt.classes[0].features[0].optionSet = { ...group, itemSeq: 6, items: [{ ...cold, n: 5 }, { ...ember, n: 6 }] };
    assert.equal(replace(rebuilt).ok, true);
    assert.deepEqual(ids(), [oldCold, learned[1], learned[0], rivalEmber], "重建清單時保留的舊選擇不會指到新項目");
    assert.deepEqual(own(api.getContentPicksState()), selected);
  } finally {
    delete context.document;
    delete context.ActionPanel;
    context.getCharacterClassEntries = getCharacterClassEntries;
    api.setContentPicksState({});
    stored = null;
  }
}

{
  const id = `${ownerId}-f2`;
  const languageOptions = context.getGrantLanguageOptions;
  context.getGrantLanguageOptions = () => [
    { value: "dwarvish", label: "矮人語" }, { value: "elvish", label: "精靈語" }, { value: "draconic", label: "龍語" }
  ];
  const grants = {
    saves: { fixed: ["con"], choose: 1, from: ["wis", "cha"] },
    languages: { fixed: ["dwarvish"], choose: 1, from: ["elvish", "draconic"] },
    resistances: { fixed: ["cold"], choose: 1, from: ["fire", "thunder"] },
    armor: ["medium"], weapons: { categories: ["martial"], items: ["長劍"] },
    acBonus: { value: 1 }, speedBonus: { value: 10, condition: "unarmored" }, hitPoints: { perLevel: 2 },
    futureGrant: { note: "保留" }
  };
  const feature = { ...record.features[1], level: 3, text: "獲得{抗性}。", grants, hideGrantLine: true };
  const pack = { version: 2, classes: [{ ...record, features: [record.features[0], feature] }] };
  const saved = { [id]: { saves: ["wis"], languages: ["elvish"], resistances: ["thunder"] } };
  const character = { class: "fighter", level: "5", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2 }] },
    __userContentPicks: saved };
  const getCharacterClassEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = (state, options) => getCharacterClassEntries(state || inside(character), options);
  try {
    for (const illegal of [
      { grants: { saves: { choose: 2, from: ["wis"] } } }, { grants: { resistances: ["unknown"] } },
      { grants: { wildShapeMaxCr: { cr: "1" } } }, { grants: { wildShapeAc: 13 } },
      { grants: { abilityScore: { value: 20 } } }, { grants: { abilityIncrease: { choose: 1 } } }, { grants: { tools: 1 } },
      { grants: { weapons: { items: ["user-item-testing1"] } } }, { grants: { armorItems: ["user-item-testing1"] } },
      { grants: { hitPoints: { fixed: 5, perLevel: 1 } } }, { hideGrantLine: "true" }, { stateGrants: [{}] }
    ]) {
      const edited = { ...pack.classes[0], features: [record.features[0], { ...feature, ...illegal }] };
      assert.equal(inspect({ ...pack, classes: [edited] }).path, "classes[0]", JSON.stringify(illegal));
    }
    assert.equal(replace(pack).ok, true);
    assert.equal(api.load(), "ok");
    const storedFeature = own(api.getExportState()).classes[0].features[1];
    assert.deepEqual(storedFeature.grants, grants);
    assert.equal(storedFeature.hideGrantLine, true);
    assert.equal(api.isValidPickState(inside(character)), true);
    assert.equal(api.isValidPickState(inside({ __userContentPicks: { [id]: { languages: ["elvish", "elvish"] } } })), false);
    api.setContentPicksState(inside(saved));

    const direct = () => own(context.getActiveEffectSources().filter(entry => entry.source.id === id));
    const advance = level => { character.__multiclass.classes[0].level = level; api.invalidateGrants(); };
    const readHp = () => {
      context.document = { getElementById: key => typeof character[key] === "string" ? { value: character[key] } : null };
      context.restoreCharacterMulticlassState(inside(character));
      try {
        return own(context.getActiveEffectHitPoints(inside(direct())));
      } finally {
        delete context.document;
        context.restoreCharacterMulticlassState(null);
      }
    };
    assert.equal(context.getCharacterTotalLevel(inside(character)), 7);
    assert.deepEqual(direct(), [], "總等級 7、所屬職業 2 級時沒有 3 級給予");
    assert.deepEqual(own(api.getShareContentPicks(inside(character))), saved);
    advance(3);
    assert.deepEqual(direct().map(entry => entry.source), [{ kind: "class", id, label: feature.name, classId: ownerId }]);
    const summary = own(context.getActiveEffectSummary());
    assert.deepEqual(summary.saves, ["con", "wis"]);
    assert.deepEqual(summary.armor, ["medium"]);
    assert.equal(summary.weaponCategories.includes("martial"), true);
    assert.deepEqual(own(context.getActiveEffectValues("languages")).map(entry => entry.value), ["dwarvish", "elvish"]);
    assert.deepEqual(own(context.getActiveEffectValues("resistances")).map(entry => entry.value).sort(), ["cold", "thunder"]);
    const acBonuses = context.getActiveEffectBonusList("acBonus");
    const speedBonuses = context.getActiveEffectBonusList("speedBonus");
    assert.deepEqual(own(acBonuses).map(({ value, kindLabel }) => [value, kindLabel]), [[1, "職業"]]);
    assert.deepEqual(own(speedBonuses).map(({ value, condition }) => [value, condition]), [[10, "unarmored"]]);
    assert.deepEqual(readHp(), [{ name: feature.name, kindLabel: "職業", perLevel: 2, classLevel: 3, classLabel: record.name }]);
    context.ActionPanel = { LIST_BULLET: "•" };
    context.document = { getElementById: () => null };
    assert.equal(api.renderUserFeatureTabletopText(id, feature.text), "獲得冷凍、雷鳴。");
    delete context.document;

    const shared = own(api.getShareState(inside(character)));
    assert.deepEqual(shared.classes[0].features[1].grants, grants);
    const sharedPicks = own(api.getShareContentPicks(inside(character)));
    assert.deepEqual(sharedPicks, saved);
    api.setContentPicksState({});
    assert.deepEqual(direct()[0].effects.saves, ["con"]);
    assert.equal(replace(shared).ok, true);
    api.setContentPicksState(inside(sharedPicks));
    assert.deepEqual(direct()[0].effects.saves, ["con", "wis"]);
    advance(2);
    assert.deepEqual(direct(), []);
    assert.deepEqual(own(api.getContentPicksState()), saved);
    advance(3);
    assert.equal(api.removeClass(ownerId).ok, true);
    assert.deepEqual(direct(), []);
    assert.deepEqual(own(api.getContentPicksState()), saved);
    const renamed = { ...feature, name: "潮音連擊" };
    assert.equal(replace({ ...pack, classes: [{ ...pack.classes[0], features: [renamed, record.features[0]] }] }).ok, true);
    assert.deepEqual(direct()[0].effects.saves, ["con", "wis"]);
    character.class = ownerId;
    character.level = "3";
    delete character.__multiclass;
    api.invalidateGrants();
    assert.equal(direct()[0].source.label, renamed.name);
    assert.equal(readHp()[0].classLevel, 3);
    character.level = "2";
    api.invalidateGrants();
    assert.deepEqual(direct(), []);
  } finally {
    delete context.document;
    delete context.ActionPanel;
    context.getCharacterClassEntries = getCharacterClassEntries;
    context.getGrantLanguageOptions = languageOptions;
    api.setContentPicksState({});
    stored = null;
  }
}

{
  const stateId = ownerId + "-f2";
  const childStateId = subclassId + "-f1";
  const poolOwner = { ...record.features[0], resource: { ...record.features[0].resource, pool: true } };
  const state = { label: "潮膜", start: { use: { from: "feature", n: 1, cost: 2, futureUse: true } },
    endsOn: ["shortRest"], blocksCasting: true, temporaryHp: { kind: "classLevel", multiplier: 2 }, futureState: { note: "保留" } };
  const aura = { ...record.features[1], level: 3, state, stateGrants: [{ state: stateId, grants: { acBonus: { value: 1, futureBonus: "保留" } } }],
    hint: { panels: ["overview"], while: stateId, futureHint: true }, actionSeq: 1,
    actions: [{ n: 1, mode: "reaction", level: 3, label: "擋潮", while: stateId, futureAction: true }] };
  const simpleState = { n: 3, name: "平潮", text: "令潮水安靜。", level: 4, state: { label: "平潮" } };
  const stateful = { ...record, featureSeq: 3, features: [poolOwner, aura, simpleState] };
  const childAura = { ...subclass.features[0],
    state: { label: "回潮", start: { use: { from: "class", key: resourceKey, cost: 1 } }, endsOn: ["unconscious"] },
    stateGrants: [{ state: childStateId, grants: { resistances: ["cold"] } }] };
  const child = { ...subclass, features: [childAura] };
  const pack = { version: 2, classes: [stateful], subclasses: [child] };
  const bad = features => assert.equal(inspect({ version: 2, classes: [{ ...stateful, featureSeq: 5, features }] }).path, "classes[0]");
  const invalidState = change => bad([poolOwner, { ...aura, state: { ...state, ...change } }]);
  invalidState({ label: "" });
  invalidState({ label: "這是一個太長的狀態名稱" });
  invalidState({ blocksCasting: "true" });
  invalidState({ endsOn: ["shortRest", "shortRest"] });
  invalidState({ temporaryHp: { kind: "classLevel", multiplier: 6 } });
  invalidState({ start: { use: { from: "class", key: resourceKey } } });
  invalidState({ start: { use: { from: "feature", n: 2, cost: 1 } } });
  invalidState({ start: { use: { from: "feature", n: 9 } } });
  invalidState({ start: { use: { from: "feature", n: 1, cost: 0 } } });
  invalidState({ start: { use: { from: "feature", n: 1, cost: 100 } } });
  assert.equal(inspect({ ...pack, classes: [{ ...stateful, features: [poolOwner, { ...aura,
    state: { ...state, start: { use: { from: "feature", n: 1, cost: 99 } } } }, simpleState] }] }).status, "ok");
  bad([{ ...poolOwner, level: 4 }, aura]);
  bad([record.features[0], aura]);
  bad([poolOwner, { ...aura, hint: { ...aura.hint, while: childStateId } }]);
  bad([poolOwner, { ...aura, actions: [{ ...aura.actions[0], while: childStateId }] }]);
  bad([poolOwner, { ...aura, stateGrants: [{ state: childStateId, grants: { resistances: ["cold"] } }] }]);
  bad([poolOwner, { ...aura, stateGrants: [{ state: stateId, grants: { resistances: { choose: 1 } } }] }]);
  bad([poolOwner, { ...aura, stateGrants: Array(3).fill(aura.stateGrants[0]) }]);
  bad([poolOwner, aura, simpleState, { ...simpleState, n: 4 }, { ...simpleState, n: 5 }]);
  const ownUse = from => ({ ...aura, resource: record.features[0].resource, state: { label: "潮膜", start: { use: { from } } } });
  assert.equal(inspect({ version: 2, classes: [{ ...stateful, features: [poolOwner, ownUse("self")] }] }).status, "ok");

  assert.equal(replace(pack).ok, true);
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(api.getClassRecord(ownerId)).features[1], aura);
  assert.deepEqual(own(api.getExportState()).subclasses[0].features[0], childAura);

  const character = { class: "fighter", level: "5", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2, subclassId }] } };
  const getCharacterClassEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = (data, options) => getCharacterClassEntries(data || inside(character), options);
  try {
    const advance = level => { character.__multiclass.classes[0].level = level; api.invalidateGrants(); };
    const definitions = () => {
      context.document = { getElementById: () => null };
      try {
        return own(api.getStateDefinitions());
      } finally {
        delete context.document;
      }
    };
    assert.deepEqual(definitions(), [], "總等級不啟用主職與子職的 3 級狀態");
    advance(3);
    assert.deepEqual(definitions().map(({ id, owner }) => [id, owner.kind]), [[childStateId, "user-subclass"], [stateId, "user-class"]]);
    const definition = definitions().find(entry => entry.id === stateId);
    assert.equal(definition.activeLabel, "潮膜中");
    assert.deepEqual(definition.start, { resource: resourceKey, resourceLabel: poolOwner.name, cost: 2, temporaryHp: 6 });
    assert.deepEqual(definition.endsOn, ["shortRest"]);
    assert.equal(definition.blocksCasting && definition.endsConcentration, true);
    assert.equal(api.getToggleStateLabel(stateId), "潮膜中");
    assert.equal(api.getToggleStateLabel(childStateId), "回潮中");
    assert.deepEqual(own(context.getActiveEffectSources()), []);
    const effects = () => own(context.getActiveEffectSources(inside({ states: [stateId, childStateId] })));
    assert.deepEqual(effects().map(({ source, state }) => [source.kind, state]), [["subclass", childStateId], ["class", stateId]]);
    const activeEffects = effects();
    const secondAc = { ...activeEffects[1], source: { ...activeEffects[1].source, id: stateId + "-other", label: "護盾" } };
    assert.deepEqual(own(api.formatStateGrantSummary(inside([...activeEffects, { effects: {} }, secondAc]))),
      ["回聲　傷害抗性：冷凍", "連擊　AC 加值：+1", "護盾　AC 加值：+1"]);
    assert.equal(api.getShareState(inside(character)).classes[0].features[1].state.label, "潮膜");
    advance(4);
    assert.deepEqual(definitions().find(entry => entry.label === "平潮").start, {});
    advance(2);
    assert.deepEqual(definitions(), []);
    assert.deepEqual(effects(), []);
  } finally {
    context.getCharacterClassEntries = getCharacterClassEntries;
  }

  assert.equal(replace({ version: 2, classes: [record] }).ok, true);
  const first = merge(pack);
  assert.equal(first.ok, true);
  const copy = own(api.getClasses()).find(entry => entry.id !== ownerId);
  assert.ok(copy);
  const copiedId = copy.id + "-f2";
  assert.equal(copy.features[1].hint.while, copiedId);
  assert.equal(copy.features[1].actions[0].while, copiedId);
  assert.equal(copy.features[1].stateGrants[0].state, copiedId);
  assert.deepEqual(copy.features[1].state, state);
  const copiedChild = own(api.getSubclasses())[0];
  assert.equal(copiedChild.class, copy.id);
  assert.equal(copiedChild.features[0].state.start.use.key, copy.id + "-f1-r");
  assert.equal(copiedChild.features[0].stateGrants[0].state, childStateId);
  const again = merge(pack);
  assert.equal(again.ok, true);
  assert.deepEqual(again.added, []);
  assert.equal(api.load(), "ok");
  stored = null;
}

{
  const countColumn = { n: 2, label: "潮紋次數", kind: "number", values: [
    { level: 3, value: 2, futureRow: { note: "保留三等備註" } }, { level: 6, value: 3 }, { level: 8, value: 0 }
  ], futureColumn: { note: "保留次數欄備註" } };
  const diceColumn = { n: 4, label: "潮鳴骰", kind: "dice", values: [
    { level: 1, value: "d6", futureRow: true }, { level: 6, value: "2d6" }
  ], futureColumn: true };
  const set = { mode: "learn", count: { column: 2 }, itemSeq: 3, items: [
    { n: 1, name: "淺潮", text: "聆聽近處的海浪。", grants: { resistances: ["cold"] } },
    { n: 2, name: "回潮", text: "聆聽腳下的潮音。", grants: { darkvision: 30 } },
    { n: 3, name: "暮潮", text: "聆聽日落後的潮音。", grants: { deathSaveMinimum: 4 } }
  ] };
  const features = [
    { n: 1, name: "引潮", level: 1, text: "潮鳴投出 {潮鳴骰}。",
      resource: { uses: { kind: "table", column: 2 }, recover: { short: 1, byLevel: [{ level: 6, short: "all" }] },
        pool: true, shareWithSubclass: true } },
    { n: 2, name: "識潮", level: 3, text: "依潮紋分辨來向。", optionSet: set },
    { n: 3, name: "遠潮", level: 3, text: "消耗一次潮音。",
      state: { label: "遠潮", start: { use: { from: "feature", n: 1, cost: 1 } }, endsOn: ["shortRest"] } },
    { n: 4, name: "聞潮", level: 1, text: "潮音來自角色屬性。",
      resource: { uses: { kind: "ability", ability: "wis" }, recover: { short: "all" }, futureResource: true } }
  ];
  const withTables = { ...record, tableSeq: 4, table: [countColumn, diceColumn], featureSeq: 4, features };
  const resourcePack = uses => ({ version: 7, classes: [{ ...withTables, features: features.map((feature, index) =>
    index ? feature : { ...feature, resource: { ...feature.resource, uses } }) }] });
  const fixed = { kind: "abilityFixed", ability: "wis", bonus: 2, minimum: 1 };
  const tableRule = { kind: "abilityTable", ability: "wis", column: 2, minimum: 1 };
  const maximum = (wis, level) => context.getCharacterResourceSpecs(inside({ level: 15, classEntries: [{ classId: ownerId, level }],
    abilityScores: { wis } })).find(spec => spec.key === resourceKey)?.maximum;
  assert.equal(replace(resourcePack(fixed)).ok, true);
  assert.deepEqual([18, 8, 4].map(wis => maximum(wis, 5)), [6, 1, 1]);
  assert.equal(replace(resourcePack(tableRule)).ok, true);
  assert.deepEqual([2, 3, 5, 6, 8].map(level => maximum(18, level)), [4, 6, 6, 7, 4]);
  assert.equal(maximum(6, 6), 1, "minimum is applied to the sum, including a negative modifier");
  assert.deepEqual(own(api.getLibrary().classes[0].features[0].resource.uses), tableRule, "the stored work retains its rule after using two characters");
  for (const invalid of [{ ...fixed, bonus: 1.5 }, { ...fixed, minimum: -1 }, { ...tableRule, column: 4 }, { ...tableRule, column: 99 }]) {
    assert.equal(inspect(resourcePack(invalid)).status, "invalid");
  }
  const full = { version: 2, classes: [withTables] };
  assert.equal(replace(full).ok, true);
  assert.deepEqual(own(api.getClassRecord(ownerId)).table, withTables.table);
  assert.deepEqual(own(api.getClassRecord(ownerId)).features[3].resource, features[3].resource);
  const key = ownerId + "-f1-r";
  const keySet = ownerId + "-f2";
  const keyState = ownerId + "-f3";
  const picks = { [keySet]: { options: [keySet + "-o1", keySet + "-o2", keySet + "-o3"] } };
  const charter = level => ({ class: "fighter", level: "8", __multiclass: { enabled: true, classes: [{ classId: ownerId, level }] },
    __userContentPicks: picks });
  const classEntries = level => context.getCharacterClassEntries(inside(charter(level)));
  const resource = level => own(context.getCharacterResourceSpecs(inside({ classEntries: own(classEntries(level)), level: 8 + level,
    abilityScores: { wis: 16 } }))).find(entry => entry.key === key);
  const optionCount = level => api.getShareContentPicks(inside(charter(level)))[keySet]?.options.length || 0;
  assert.deepEqual([1, 3, 5, 6, 5, 1, 8].map(level => resource(level)?.maximum ?? null), [null, 2, 2, 3, 2, null, null]);
  assert.deepEqual([1, 3, 5, 6, 5, 1, 8].map(optionCount), [0, 2, 2, 3, 2, 0, 0]);
  assert.deepEqual(resource(6).recovery, { shortRest: "all", longRest: "all" });
  assert.deepEqual(resource(5).recovery, { shortRest: 1, longRest: "all" });
  assert.equal(resource(5).classId, ownerId);
  const entries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = () => entries(inside(charter(3)));
  try {
    context.document = { getElementById: () => null };
    assert.deepEqual(own(api.getStateDefinitions().find(state => state.id === keyState).start),
      { resource: key, resourceLabel: "引潮", cost: 1 });
  } finally {
    delete context.document;
    context.getCharacterClassEntries = entries;
  }

  const invalid = mutate => {
    const candidate = own(full);
    mutate(candidate.classes[0]);
    return inspect(candidate).path;
  };
  assert.equal(invalid(item => item.table.shift()), "classes[0]", "刪掉次數及選項數仍引用的數字欄會被拒絕");
  assert.equal(invalid(item => {
    item.table[0].kind = "die";
    item.table[0].values = [{ level: 3, value: "d6" }];
  }), "classes[0]");
  assert.equal(invalid(item => { item.table[0].values[0].value = "d6"; }), "classes[0]");
  assert.equal(invalid(item => { item.table[0].values[0].value = 100; }), "classes[0]");
  assert.equal(invalid(item => { item.table[0].values[0].level = 21; }), "classes[0]");
  assert.equal(invalid(item => { item.table[0].n = 5; }), "classes[0]");

  const edited = own(api.getClassRecord(ownerId));
  edited.table[0].label = "聽潮次數";
  edited.table[0].values[0].value = 1;
  edited.table[1].values[1].value = "3d6";
  assert.equal(api.saveClass(inside(edited)).ok, true);
  api.load();
  assert.deepEqual(own(api.getClassRecord(ownerId)).table, edited.table, "欄和列未知鍵須經儲存重開保留");
  assert.equal(resource(3).maximum, 1);
  assert.equal(resource(6).maximum, 3);
  assert.equal(optionCount(3), 1);
  const shared = own(api.getShareState(inside(charter(6))));
  assert.deepEqual(shared.classes[0].table, edited.table);
  assert.deepEqual(shared.classes[0].features[0].resource.uses, { kind: "table", column: 2 });
  edited.table = edited.table.slice(0, 1);
  assert.equal(api.saveClass(inside(edited)).ok, true);
  api.load();
  assert.equal(api.getClassRecord(ownerId).tableSeq, 4, "移除第二欄不重用 n=4");
  stored = null;
}

{
  const stateId = ownerId + "-f2";
  const table = [{ n: 1, label: "潮數", kind: "number", values: [{ level: 3, value: 4 }, { level: 9, value: 6 }] }];
  const pool = { ...record.features[0], level: 3, actionSeq: 9, resource: {
    uses: { kind: "table", column: 1 }, label: "潮點", pool: true, shareWithSubclass: true,
    recover: { short: 0, byLevel: [{ level: 5, short: 1, originNote: "保留" }, { level: 9, short: "all" }, { level: 15, short: 0 }] }
  }, actions: [{ ...record.features[0].actions[0], level: 3 }] };
  const technique = { ...record.features[1], level: 3, state: { label: "潮律" }, summary: "以等級 {職業等級} 的潮聲回應。",
    hint: { panels: ["spells"], group: "defense", while: stateId, extensionTag: true }, actionSeq: 7, actions: [
      { n: 2, mode: "reaction", label: "回潮", level: 3, dice: "1d6+{職業等級}+{潮數}", while: stateId,
        use: { from: "feature", n: 1, cost: 2, extensionTag: "保留" } },
      { n: 5, mode: "movement", label: "踏潮", level: 3 },
      { n: 7, mode: "bonus", label: "高鳴", level: 5, extensionTag: "保留" }
    ] };
  const authored = { ...record, features: [pool, technique], tableSeq: 1, table };
  const library = { version: 2, classes: [authored] };
  assert.equal(replace(library).ok, true);
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(api.getExportState()).classes[0].features, authored.features);
  const [projectedPool, projectedAction] = context.getClassRules(ownerId).features;
  assert.equal(projectedPool.actions[0].key, ownerId + "-f1-a1");
  assert.deepEqual(own(projectedAction.actions).filter(action => !action.key.endsWith("-extra-attack"))
    .map(({ key, level, mode, resource, resourceCost, while: state }) => [key, level, mode, resource || "", resourceCost || 0, state || ""]), [
    [ownerId + "-f2-a2", 3, "reaction", resourceKey, 2, stateId],
    [ownerId + "-f2-a5", 3, "movement", "", 0, ""],
    [ownerId + "-f2-a7", 5, "bonus", "", 0, ""]
  ]);
  const specs = level => own(context.getCharacterResourceSpecs(inside({ level: 17, classEntries: [{ classId: ownerId, level }] }))).find(entry => entry.key === resourceKey);
  assert.equal(specs(2), undefined);
  assert.deepEqual([3, 5, 9, 15].map(level => {
    const resource = specs(level);
    return [resource.kind, resource.maximum, resource.recovery.shortRest, resource.recovery.longRest];
  }), [["points", 4, null, "all"], ["points", 4, 1, "all"], ["points", 6, "all", "all"], ["points", 6, null, "all"]]);

  const edit = mutation => {
    const changed = own(library);
    mutation(changed.classes[0].features);
    return inspect(changed);
  };
  for (const uses of [{ kind: "fixed", count: 1 }, { kind: "proficiency" }, { kind: "ability", ability: "wis" }]) {
    assert.equal(edit(features => { features[0].resource.uses = uses; }).status, "ok");
  }
  assert.equal(edit(features => { features[0].resource.uses = { kind: "formula", value: "{職業等級}" }; }).path, "classes[0]");
  assert.equal(edit(features => { features[0].resource.recover.byLevel.push({ level: 17, short: "all" }); }).path, "classes[0]");
  assert.equal(edit(features => { features[0].level = 4; }).path, "classes[0]");
  assert.equal(edit(features => { features[1].actions[0].use.cost = 99; }).status, "ok");
  assert.equal(edit(features => { features[1].actions[0].use.cost = 100; }).path, "classes[0]");
  assert.equal(edit(features => { features[1].actions[0].dice = "{職業等級}d6+20d6+20d6+20d6+20d6+20d6"; }).path, "classes[0]");
  assert.equal(edit(features => { features[1].actions.push({ n: 6, level: 3, mode: "action", label: "第四個" }); }).path, "classes[0]");
  assert.equal(edit(features => { delete features[0].actions; }).library.classes[0].features[0].actionSeq, 9);
  stored = null;
}

{
  const secondId = "user-cl-rift0001";
  const alternate = { id: "user-sc-rift0001", class: "rogue", name: "走隙者", shortName: "走隙",
    featureSeq: 1, features: [{ n: 1, level: 3, name: "步隙", text: "踏入影隙。" }] };
  const abilities = [4, 5, 6].map((attunementLimit, index) => ({
    n: index + 1, level: [1, 5, 8][index], name: "調律", text: "可和更多魔法物品同調。", attunementLimit
  }));
  const first = { ...record, featureSeq: 3, features: abilities };
  const second = { ...record, id: secondId, name: "時隙匠", featureSeq: 1, features: [{ ...abilities[1], n: 1, level: 3 }] };
  const pack = { version: 2, classes: [first, second], subclasses: [alternate] };
  for (const invalid of [0, 3, 7, 4.5, "5", true, null, { value: 6 }]) {
    const candidate = own(pack);
    candidate.classes[0].features[0].attunementLimit = invalid;
    assert.equal(inspect(candidate).path, "classes[0]");
  }
  assert.equal(replace(pack).ok, true);
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(context.getClassRules(ownerId).features).map(feature => feature.attunementLimit), [4, 5, 6]);
  assert.deepEqual(own(api.getExportState()).classes[0].features, abilities);
  assert.equal(context.ATTUNEMENT_LIMIT_MAX, 6);
  assert.equal(context.getCharacterAttunementLimit(), 3);

  function limit(classId, level, subclass, entries = []) {
    const character = { class: classId, level: String(level), subclass, __multiclass: { enabled: !!entries.length, classes: entries } };
    context.document = { getElementById: id => typeof character[id] === "string" ? { value: character[id] } : null };
    context.restoreCharacterMulticlassState(inside(character));
    return context.getCharacterAttunementLimit();
  }
  const entry = (classId, level, subclassId) => ({ classId, level, ...(subclassId ? { subclassId } : {}) });
  try {
    assert.equal(limit(ownerId, ""), 3);
    assert.deepEqual([1, 4, 5, 7, 8, 20].map(level => limit(ownerId, level)), [4, 4, 5, 5, 6, 6]);
    assert.deepEqual([1, 4, 5, 7, 8].map(level => limit("fighter", 12, "", [entry(ownerId, level)])), [4, 4, 5, 5, 6]);
    assert.equal(limit("rogue", 12, "thief"), 3);
    assert.equal(limit("rogue", 13, "thief"), 4);
    assert.equal(context.getAttunementLimit("rogue", 13, alternate.id), 3);
    assert.equal(limit("rogue", 13, alternate.id), 3);
    assert.equal(context.getAttunementLimit("rogue", 13, "thief"), 4);
    assert.equal(limit("fighter", 6, "", [entry("rogue", 13, "thief")]), 4);
    assert.equal(limit("fighter", 6, "", [entry("rogue", 13, alternate.id)]), 3);
    assert.equal(limit("fighter", 6, "", [entry("rogue", 13, "user-sc-missing1")]), 3);
    assert.equal(limit("rogue", 13, "thief", [entry(ownerId, 1), entry(secondId, 3)]), 5);
    assert.equal(limit(ownerId, 8, "", [entry(secondId, 3)]), 6);
  } finally {
    delete context.document;
    context.restoreCharacterMulticlassState(null);
  }
  const shared = own(api.getShareState(inside({ class: "rogue", level: "13", subclass: "thief",
    __multiclass: { enabled: true, classes: [entry(ownerId, 1), entry(secondId, 3)] } })));
  assert.deepEqual(shared.classes.map(item => item.features.map(feature => feature.attunementLimit)), [[4, 5, 6], [5]]);
  assert.equal(replace(shared).ok, true);
  try {
    assert.equal(limit("rogue", 13, "thief", [entry(ownerId, 1), entry(secondId, 3)]), 5);
  } finally {
    delete context.document;
    context.restoreCharacterMulticlassState(null);
    stored = null;
  }
}

{
  const unrelated = { ...record, id: "user-cl-dock0001", name: "港務員" };
  const existingSubclass = { ...subclass, features: [{ ...subclass.features[0], chargeConversion: { legacyNote: "原樣保留" } }] };
  const first = { ...record.features[0], level: 1 };
  const second = { ...record.features[1], level: 3, chargeConversion: { bank: "ordinary", minLevel: 1, amount: 10 } };
  const third = { n: 3, level: 5, name: "引契潮", text: "用契約法術位補充充能。", chargeConversion: { bank: "pact", minLevel: 9, amount: 1 } };
  const fourth = { n: 4, level: 7, name: "合兩潮", text: "可用一般或契約法術位。", chargeConversion: { bank: "either", minLevel: 2, amount: 4 } };
  const authored = { ...record, featureSeq: 4, features: [first, second, third, fourth] };
  const pack = { version: 2, classes: [authored, unrelated], subclasses: [existingSubclass] };
  for (const invalid of [null, [], {}, { ...second.chargeConversion, bank: ["ordinary"] }, { ...second.chargeConversion, bank: "created" },
    { ...second.chargeConversion, extra: true }, { ...second.chargeConversion, minLevel: 0 }, { ...second.chargeConversion, minLevel: 10 },
    { ...second.chargeConversion, minLevel: "1" }, { ...second.chargeConversion, amount: 0 }, { ...second.chargeConversion, amount: 11 },
    { ...second.chargeConversion, amount: 1.5 }, { ...second.chargeConversion, amount: "2" }]) {
    const candidate = own(pack);
    candidate.classes[0].features[1].chargeConversion = invalid;
    assert.equal(inspect(candidate).path, "classes[0]", JSON.stringify(invalid));
  }
  assert.equal(replace(pack).ok, true);
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(api.getExportState()).classes.map(({ features }) => features), [authored.features, unrelated.features]);
  assert.deepEqual(own(api.getExportState()).subclasses[0].features, existingSubclass.features);
  assert.equal(api.getLibrary().version, api.VERSION);

  let character = { class: ownerId, level: "2", subclass: subclassId };
  const getCharacterClassEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = (state, options) => getCharacterClassEntries(state || inside(character), options);
  try {
    const features = () => own(api.getChargeConversionFeatures());
    const expected = (feature, name = authored.name) => ({ classId: ownerId, className: name, featureId: ownerId + "-f" + feature.n,
      featureName: feature.name, ...feature.chargeConversion });
    assert.deepEqual(features(), []);
    character.level = "3";
    assert.deepEqual(features(), [expected(second)], "此職業沒有施法或成品能力也能定義轉換");
    character = { class: "warlock", level: "9", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2, subclassId }] } };
    assert.deepEqual(features(), [], "契約術士及總等級不會提前取得另一個職業的轉換能力");
    character.__multiclass.classes[0].level = 5;
    assert.deepEqual(features(), [expected(second), expected(third)]);
    character.__multiclass.classes[0].level = 7;
    assert.deepEqual(features(), [expected(second), expected(third), expected(fourth)]);
    api.getChargeConversionFeatures()[0].amount = 1;
    assert.deepEqual(features(), [expected(second), expected(third), expected(fourth)]);

    const shared = own(api.getShareState(inside(character)));
    assert.deepEqual(shared.classes.map(({ id }) => id), [ownerId]);
    assert.deepEqual(shared.classes[0].features, authored.features);
    const saved = own(api.getClassRecord(ownerId));
    const unrelatedSaved = own(api.getClassRecord(unrelated.id));
    const edit = own(saved);
    const updated = { ...third, name: "換契潮", chargeConversion: { ...third.chargeConversion, amount: 2 } };
    edit.features[2] = updated;
    delete edit.features[3].chargeConversion;
    const result = api.saveClass(inside(edit), { previous: inside(saved) });
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(features(), [expected(second), expected(updated)]);
    assert.deepEqual(own(api.getClassRecord(unrelated.id)), unrelatedSaved);
    assert.deepEqual(own(api.getSubclasses())[0], existingSubclass);
    character.__multiclass.classes[0].level = 2;
    assert.deepEqual(features(), []);
    assert.deepEqual(own(api.getClassRecord(ownerId)).features, edit.features);
    character.__multiclass.classes[0].level = 7;
    assert.deepEqual(features(), [expected(second), expected(updated)]);
    assert.equal(api.removeClass(ownerId).ok, true);
    assert.deepEqual(features(), []);
    assert.equal(replace(shared).ok, true);
    assert.deepEqual(features(), [expected(second), expected(third), expected(fourth)], "分享定義按永久能力 ID 重建");
  } finally {
    context.getCharacterClassEntries = getCharacterClassEntries;
    stored = null;
  }
}

{
  const earlier = { ...record.features[0], level: 3, actions: record.features[0].actions.map(action => ({ ...action, level: 3 })),
    spellStorage: { target: "crafted", maxLevel: 1, castingTime: "action", uses: 99 } };
  const later = { ...record.features[1], level: 7, spellStorage: { target: "weaponOrFocus", maxLevel: 9, castingTime: "any", uses: 1 } };
  const authored = { ...record, features: [earlier, later], spellcasting: { progression: "none" } };
  const pack = { version: 2, classes: [authored, caster], spells: [craftedSpell, unusedSpell] };
  for (const invalid of [null, [], {}, { target: "crafted", maxLevel: 1, uses: 2 },
    { ...earlier.spellStorage, unknown: true }, { ...earlier.spellStorage, target: "equipped" }, { ...earlier.spellStorage, target: ["crafted"] },
    { ...earlier.spellStorage, maxLevel: 0 }, { ...earlier.spellStorage, maxLevel: 10 }, { ...earlier.spellStorage, maxLevel: "1" },
    { ...earlier.spellStorage, castingTime: "bonus" }, { ...earlier.spellStorage, castingTime: ["action"] },
    { ...earlier.spellStorage, uses: 0 }, { ...earlier.spellStorage, uses: 100 }, { ...earlier.spellStorage, uses: 1.5 }, { ...earlier.spellStorage, uses: "2" }]) {
    const candidate = own(pack);
    candidate.classes[0].features[0].spellStorage = invalid;
    assert.equal(inspect(candidate).path, "classes[0]", JSON.stringify(invalid));
  }
  assert.equal(replace(pack).ok, true);
  assert.equal(api.load(), "ok");
  assert.equal(api.getLibrary().version, api.VERSION);
  assert.deepEqual(own(api.getExportState()).classes[0].features, authored.features);

  let character = { class: ownerId, level: "2" };
  const getCharacterClassEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = (state, options) => getCharacterClassEntries(state || inside(character), options);
  try {
    const features = () => own(api.getSpellStorageFeatures());
    const expected = feature => ({ classId: ownerId, className: authored.name, featureId: ownerId + "-f" + feature.n,
      featureName: feature.name, ...feature.spellStorage });
    assert.deepEqual(features(), []);
    character.level = "3";
    assert.deepEqual(features(), [expected(earlier)], "未施法的主職也能定義儲法，角色可經兼職取得可用法術");
    character = { class: "wizard", level: "8", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2 }] } };
    assert.deepEqual(features(), []);
    character.__multiclass.classes[0].level = 3;
    assert.deepEqual(features(), [expected(earlier)]);
    character.__multiclass.classes[0].level = 7;
    assert.deepEqual(features(), [expected(earlier), expected(later)]);
    api.getSpellStorageFeatures()[0].uses = 1;
    assert.deepEqual(features(), [expected(earlier), expected(later)]);

    const shareInput = { ...character, __inventory: { items: [{ uid: "stored-weapon", itemId: "長劍",
      storedSpell: { spellId: craftedSpellId, source: { classId: casterId } } }] } };
    const shared = own(api.getShareState(inside(shareInput)));
    assert.deepEqual(shared.spells.map(spell => spell.spellId), [craftedSpellId], "只從物品巢狀欄位引用的自創法術也要分享");
    assert.deepEqual(shared.classes.map(item => item.id), [ownerId], "歷史施法職業只作顯示，不另外分享作品");

    const saved = own(api.getClassRecord(ownerId));
    const otherClass = own(api.getClassRecord(casterId));
    const edit = own(saved);
    const updated = { ...later, spellStorage: { ...later.spellStorage, uses: 5 } };
    delete edit.features[0].spellStorage;
    edit.features[1] = updated;
    const result = api.saveClass(inside(edit), { previous: inside(saved) });
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(features(), [expected(updated)]);
    assert.deepEqual(own(api.getClassRecord(casterId)), otherClass);

    assert.equal(replace(shared).ok, true);
    assert.deepEqual(features(), [expected(earlier), expected(later)]);
    assert.equal(api.getClassRecord(casterId), null);
  } finally {
    context.getCharacterClassEntries = getCharacterClassEntries;
    stored = null;
  }
}

{
  const early = { n: 1, level: 3, name: "回魂", text: "以成品救回瀕死者。", dyingRescue: { items: 1, hp: 1 } };
  const late = { n: 2, level: 5, name: "再起", text: "以更多成品提高恢復的 HP。", dyingRescue: { items: 3, hp: 20 } };
  const author = { ...record, features: [early, late] };
  const pack = { version: 2, classes: [author, caster] };
  for (const invalid of [null, [], {}, { hp: 2 }, { items: 2 }, { items: 1, hp: 1, extra: true },
    { items: 0, hp: 1 }, { items: 4, hp: 1 }, { items: 1.5, hp: 1 }, { items: "1", hp: 1 }, { items: [1], hp: 1 },
    { items: 1, hp: 0 }, { items: 1, hp: 21 }, { items: 1, hp: 1.5 }, { items: 1, hp: "1" }, { items: 1, hp: true }]) {
    const edited = own(pack);
    edited.classes[0].features[0].dyingRescue = invalid;
    assert.equal(inspect(edited).path, "classes[0]", JSON.stringify(invalid));
  }
  assert.equal(replace(pack).ok, true, "作品沒有製作方案也可以定義瀕死救援");
  assert.equal(api.load(), "ok");
  assert.equal(api.getLibrary().version, api.VERSION);
  assert.deepEqual(own(api.getExportState()).classes[0].features, author.features);
  let character = { class: ownerId, level: "2" };
  const originalEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = (state, options) => originalEntries(state || inside(character), options);
  try {
    const features = () => own(api.getDyingRescueFeatures());
    const project = feature => ({ classId: ownerId, className: author.name, featureId: ownerId + "-f" + feature.n,
      featureName: feature.name, ...feature.dyingRescue });
    assert.deepEqual(features(), []);
    character.level = "3";
    assert.deepEqual(features(), [project(early)]);
    character = { class: "fighter", level: "10", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2 }] } };
    assert.deepEqual(features(), [], "總等級不讓兼職提早取得瀕死救援");
    character.__multiclass.classes[0].level = 3;
    assert.deepEqual(features(), [project(early)]);
    character.__multiclass.classes[0].level = 5;
    assert.deepEqual(features(), [project(early), project(late)]);
    api.getDyingRescueFeatures()[0].items = 3;
    assert.deepEqual(features(), [project(early), project(late)]);

    const saved = own(api.getClassRecord(ownerId));
    const draft = own(saved);
    const changed = { ...late, dyingRescue: { items: 2, hp: 12 } };
    delete draft.features[0].dyingRescue;
    draft.features[1] = changed;
    assert.deepEqual(own(api.getClassRecord(ownerId)), saved, "改草稿但未儲存不會更新作品");
    const result = api.saveClass(inside(draft), { previous: inside(saved) });
    assert.equal(result.ok, true, result.reason);
    assert.deepEqual(features(), [project(changed)]);
    assert.deepEqual(own(api.getClassRecord(casterId)).features, caster.features);
    assert.equal(api.getClassRecord(ownerId).features[0].text, early.text);
    const shared = own(api.getShareState(inside(character)));
    assert.deepEqual(shared.classes[0].features[1].dyingRescue, changed.dyingRescue);
    assert.equal(replace(shared).ok, true);
    assert.deepEqual(features(), [project(changed)]);
  } finally {
    context.getCharacterClassEntries = originalEntries;
    stored = null;
  }
}

{
  const modes = [
    { n: 1, name: "冰甲", text: "護甲隨潮結霜。", grants: { resistances: ["cold"], acBonus: { value: 2 } } },
    { n: 4, name: "火甲", text: "護甲擋下熱浪。", grants: { resistances: ["fire"] } }
  ];
  const group = { mode: "single", changeOn: "rest", itemSeq: 4, items: modes };
  const ability = (n, target, changeOn = "rest") => ({ n, level: 3, name: "甲紋", text: "切換護甲的模式。",
    ...(target ? { armorMode: { target } } : {}), optionSet: { ...group, changeOn } });
  const authored = { ...record, featureSeq: 4, features: [
    ability(1, "worn"), ability(2, "crafted", "longRest"), ability(3, "worn", "never"), ability(4)
  ] };
  const pack = { version: 2, classes: [authored] };
  const malformed = mutate => {
    const bad = own(pack);
    mutate(bad.classes[0].features[0]);
    assert.equal(inspect(bad).path, "classes[0]");
  };
  malformed(feature => { feature.armorMode = {}; });
  malformed(feature => { feature.armorMode = { target: ["worn"] }; });
  malformed(feature => { feature.armorMode.target = "held"; });
  malformed(feature => { feature.armorMode.extra = true; });
  malformed(feature => { delete feature.optionSet; });
  malformed(feature => { feature.optionSet.changeOn = "shortRest"; });
  malformed(feature => { feature.optionSet.items[0].playerChoice = { kind: "style" }; });
  malformed(feature => { feature.optionSet.items.pop(); });
  malformed(feature => { feature.optionSet.items.push(...[5, 6, 7].map(n => ({ ...modes[0], n }))); feature.optionSet.itemSeq = 7; });
  malformed(feature => { feature.optionSet = { mode: "learn", count: 1, itemSeq: 4, items: modes }; });
  malformed(feature => {
    feature.optionSet.items[0].template = { kind: "gear", id: "皮甲" };
    feature.crafting = { limit: 1, expiry: "keep" };
  });
  assert.equal(replace(pack).ok, true);
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(api.getExportState()).classes[0].features, authored.features);

  const featureId = n => `${ownerId}-f${n}`;
  const optionId = (n, option) => `${featureId(n)}-o${option}`;
  const armorA = { uid: "armor-a", itemId: "皮甲", qty: 1, slot: "armor" };
  const armorB = { ...armorA, uid: "armor-b", crafted: { classId: ownerId, featureId: featureId(4) } };
  let wearing = armorA;
  let druidWear = null;
  const originalEntries = context.getCharacterClassEntries;
  const originalInventory = context.Inventory;
  const originalTabletop = context.TabletopMode;
  let character = { class: ownerId, level: "2" };
  context.getCharacterClassEntries = (state, options) => originalEntries(state || inside(character), options);
  context.Inventory = { getArmorModeTarget: (target, classId) => target === "worn" || wearing?.crafted?.classId === classId ? wearing : null };
  context.TabletopMode = { getWildShapeEquipmentWear: () => druidWear };
  const choose = (n, armor, option, restKind = "") => api.setArmorModeChoice(featureId(n), armor.uid, optionId(n, option), { restKind });
  const effects = () => own(context.getActiveEffectSources()).map(({ source, effects }) => [source.id, effects]);
  const choices = () => own(api.getContentPicksState());
  const share = (items = [armorA, armorB]) => own(api.getShareContentPicks(inside({ ...character, __userContentPicks: choices(), __inventory: {
    items: items.map(({ slot, ...item }) => item), ...(wearing ? { equipped: { armor: wearing.uid } } : {})
  } })));
  const isValid = (key, pick) => api.isValidPickState(inside({ __userContentPicks: { [key]: { armorMode: pick } } }));
  try {
    const first = { uid: armorA.uid, optionId: optionId(1, 1) };
    assert.equal(isValid(featureId(1), first), true);
    assert.equal(isValid(featureId(1), { ...first, optionId: optionId(1, 99) }), true, "刪掉的永久選項仍可讀");
    assert.equal(isValid(featureId(1), { ...first, optionId: optionId(2, 1) }), false);
    assert.equal(isValid(subclassId + "-f1", { ...first, optionId: subclassId + "-f1-o1" }), false);
    assert.equal(isValid(featureId(1), { ...first, uid: "x".repeat(25) }), false);
    assert.equal(isValid(featureId(1), { ...first, uid: "armor.a" }), false);
    assert.equal(isValid(featureId(1), { ...first, uid: "" }), false);
    assert.equal(isValid(featureId(1), { ...first, slot: "armor" }), false);
    api.setContentPicksState(inside({ [featureId(1)]: { options: [optionId(1, 4)] },
      [featureId(4)]: { options: [optionId(4, 1)] } }));
    assert.deepEqual(own(api.getArmorModeFeatures()), []);
    assert.equal(choose(1, armorA, 1), false);
    character = { class: "fighter", level: "8", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2 }] } };
    assert.deepEqual(own(api.getArmorModeFeatures()), []);
    character.__multiclass.classes[0].level = 3;
    assert.deepEqual(own(api.getArmorModeFeatures()).map(entry => [entry.featureId, entry.target, entry.changeOn]), [
      [featureId(1), "worn", "rest"], [featureId(2), "crafted", "longRest"], [featureId(3), "worn", "never"]
    ]);
    assert.ok(api.getArmorModeFeatures()[0].modes[0].effects.some(text => text.includes("+2")));
    assert.equal(api.getSubclassFeatureLabel(featureId(1)), null);
    assert.equal(api.getSubclassFeatureLabel(featureId(4)), "甲紋（冰甲）");
    assert.equal(context.getClassRules(ownerId).features[0].userOptionSet, undefined);
    assert.deepEqual(effects().map(([id]) => id), [optionId(4, 1)]);
    assert.equal(api.setRestOptionChoice(featureId(1), [optionId(1, 1)]), false);
    context.document = { getElementById: () => null };
    assert.deepEqual(own(api.getRestOptionGroups()).map(entry => entry.key), [featureId(4)]);
    delete context.document;
    assert.equal(choose(4, armorA, 1), false);
    assert.equal(choose(2, armorA, 1), false, "不是本職業製作的護甲");
    assert.equal(choose(1, armorB, 1), false, "同品名的另一件目前沒穿");
    assert.equal(choose(1, armorA, 1), true);
    assert.deepEqual(own(api.getArmorModeChoice(featureId(1))), first);
    assert.equal(api.isArmorModeBoundUid(armorA.uid), true);
    assert.equal(api.isArmorModeBoundUid(armorB.uid), false);
    assert.deepEqual(effects().find(([id]) => id === optionId(1, 1)), [optionId(1, 1), modes[0].grants]);
    assert.deepEqual(choices()[featureId(1)], { options: [optionId(1, 4)], armorMode: first });
    assert.deepEqual(share()[featureId(1)], { armorMode: first });
    assert.equal(share([armorB])[featureId(1)], undefined, "分享找不到綁定的實例時，不帶有效模式");
    druidWear = { armor: false };
    assert.deepEqual(effects().map(([id]) => id), [optionId(4, 1)]);
    assert.equal(choose(1, armorA, 4, "shortRest"), false);
    druidWear.armor = true;
    assert.ok(effects().some(([id]) => id === optionId(1, 1)));
    druidWear = null;

    wearing = armorB;
    assert.equal(share()[featureId(1)], undefined);
    assert.deepEqual(own(api.getArmorModeChoice(featureId(1))), first);
    assert.equal(choose(1, armorB, 4), false);
    assert.equal(choose(1, armorB, 4, "shortRest"), true);
    assert.equal(choose(2, armorB, 1), true, "成品可來自同職業的另一項能力");
    assert.equal(choose(2, armorB, 4, "shortRest"), false);
    assert.equal(choose(2, armorB, 4, "longRest"), true);
    assert.equal(choose(3, armorB, 1), true);
    assert.equal(choose(3, armorB, 4, "longRest"), false);
    context.SHARE_MODE = true;
    assert.equal(choose(1, armorB, 1, "longRest"), false);
    delete context.SHARE_MODE;
    const saved = choices();
    assert.deepEqual(share()[featureId(2)].armorMode, saved[featureId(2)].armorMode);
    character.__multiclass.classes[0].level = 2;
    assert.deepEqual(effects(), []);
    assert.deepEqual(share(), {});
    assert.deepEqual(choices(), saved);
    api.setContentPicksState(null);
    api.setContentPicksState(inside(saved));
    assert.deepEqual(choices(), saved);
    character = { class: ownerId, level: "3" };
    assert.ok(effects().some(([id]) => id === optionId(1, 4)));

    const edited = own(pack);
    const firstGroup = edited.classes[0].features[0].optionSet;
    firstGroup.itemSeq = 5;
    firstGroup.items[1] = { ...firstGroup.items[1], n: 5 };
    assert.equal(replace(edited).ok, true);
    assert.equal(api.getArmorModeFeatures()[0].modes[1].id, optionId(1, 5));
    assert.equal(effects().some(([id]) => id === optionId(1, 4) || id === optionId(1, 5)), false);
    assert.deepEqual(choices()[featureId(1)], saved[featureId(1)]);
    assert.equal(share()[featureId(1)], undefined);
    assert.equal(api.removeClass(ownerId).ok, true);
    assert.equal(api.isArmorModeBoundUid(armorB.uid), true, "暫缺整項作品仍可辨識已綁的護甲 UID");
    assert.deepEqual(choices(), saved);
    assert.equal(replace(pack).ok, true);
    assert.ok(effects().some(([id]) => id === optionId(1, 4)));
  } finally {
    context.getCharacterClassEntries = originalEntries;
    context.Inventory = originalInventory;
    context.TabletopMode = originalTabletop;
    delete context.document;
    delete context.SHARE_MODE;
    api.setContentPicksState(null);
    stored = null;
  }
}

{
  const template = (token, name) => ({
    id: "user-creature-" + token, name, size: "small", type: "construct", alignment: "unaligned", cr: "1/2",
    ac: 13, initiative: 1, hp: { dice: "2d6+2" }, speed: { walk: 15 },
    abilities: { str: 8, dex: 12, con: 12, int: 3, wis: 10, cha: 5 }, passivePerception: 10,
    actions: [{ id: "e1", name: "發射", text: "砲台發出一道火光。" }], entrySeq: 1
  });
  const first = template("turret01", "赤銅砲台");
  const later = template("turret02", "藍銅砲台");
  const other = template("turret03", "石紋砲台");
  const deployable = { kind: "turret", creatureId: first.id, limit: 2, expiry: "longRest", deployCost: 1, commandMode: "bonus", commandCost: 0 };
  const growth = { hpPerLevel: 20, armor: "proficiency", attack: "template", commandUses: 99 };
  const feature = (n, level, settings) => ({ n, level, name: "輕型砲台", text: "部署一座砲台。", deployable: { ...deployable, ...settings } });
  const early = { ...feature(1, 3), resource: { uses: { kind: "fixed", count: 4 }, recover: { short: 1 } } };
  const late = { ...feature(2, 5, { kind: "companion", creatureId: later.id, limit: 3, expiry: "keep", deployCost: 5, commandCost: 2, commandMode: "reaction", growth }),
    resource: { ...early.resource, pool: true } };
  const author = { ...record, features: [early, late] };
  const pack = { version: 2, classes: [author], creatures: [first, later, other] };
  const revise = (patch, mutate = () => {}) => {
    const edited = own(pack);
    const ability = edited.classes[0].features[0];
    Object.assign(ability.deployable, patch);
    mutate(ability);
    return inspect(edited);
  };
  const summon = context.BestiaryCatalog.list({ includeSummons: true }).find(row => row.summon);
  assert.ok(summon);
  assert.equal(revise({ creatureId: "wolf" }).status, "ok");
  assert.equal(revise({ creatureId: "user-creature-missing1" }).status, "ok");
  for (const invalid of [{ kind: "companion" }, { creatureId: "missing-creature" }, { creatureId: summon.id },
    { creatureId: [] }, { limit: 0 }, { limit: 4 }, { limit: "2" }, { expiry: "shortRest" }, { expiry: ["keep"] },
    { deployCost: 2 }, { deployCost: -1 }, { commandCost: 2 }, { commandCost: 0.5 }, { commandCost: "1" },
    { commandMode: "move" }, { commandMode: ["action"] }, { extension: true }]) {
    assert.equal(revise(invalid).path, "classes[0]", JSON.stringify(invalid));
  }
  assert.equal(revise({}, ability => { delete ability.deployable.expiry; }).path, "classes[0]");
  assert.equal(revise({}, ability => { delete ability.resource; }).path, "classes[0]");
  assert.equal(revise({ deployCost: 0 }, ability => { delete ability.resource; }).status, "ok");
  assert.equal(revise({ deployCost: 99, commandCost: 99 }, ability => { ability.resource.pool = true; }).status, "ok");
  assert.equal(revise({ deployCost: 100 }, ability => { ability.resource.pool = true; }).path, "classes[0]");
  assert.equal(revise({ commandCost: 100 }, ability => { ability.resource.pool = true; }).path, "classes[0]");
  assert.equal(revise({ growth }).path, "classes[0]", "舊砲台形狀不接受成長欄");
  assert.equal(revise({ kind: "companion", growth: { hpPerLevel: 0, armor: "template", attack: "template" } }).status, "ok");
  assert.equal(revise({ kind: "companion", growth: { ...growth, commandUses: 1, attack: "proficiency" } }).status, "ok");
  for (const invalid of [undefined, null, [], {}, { ...growth, extra: true }, { ...growth, hpPerLevel: -1 }, { ...growth, hpPerLevel: 21 },
    { ...growth, hpPerLevel: 1.5 }, { ...growth, hpPerLevel: "20" }, { ...growth, armor: "fixed" }, { ...growth, attack: ["template"] },
    { ...growth, commandUses: 0 }, { ...growth, commandUses: 100 }, { ...growth, commandUses: 1.5 }, { ...growth, commandUses: "1" }]) {
    assert.equal(revise({ kind: "companion", growth: invalid }).path, "classes[0]", JSON.stringify(invalid));
  }
  assert.equal(revise({ kind: "companion", growth: { ...growth, armor: undefined } }).path, "classes[0]");

  assert.equal(replace(pack).ok, true);
  assert.equal(api.load(), "ok");
  assert.deepEqual(own(api.getExportState()).classes[0].features, author.features);
  let character = { class: ownerId, level: "2" };
  const originalEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = (state, options) => originalEntries(state || inside(character), options);
  try {
    const features = () => own(api.getClassEntityFeatures());
    const expected = feature => ({ classId: ownerId, className: author.name, featureId: ownerId + "-f" + feature.n,
      featureName: feature.name, ...feature.deployable });
    const shared = data => own(api.getShareState(inside({ ...character, ...data })));
    assert.deepEqual(features(), []);
    assert.equal(shared().creatures, undefined);
    character.level = "3";
    assert.deepEqual(features(), [expected(early)]);
    assert.deepEqual(shared().creatures.map(item => item.id), [first.id]);
    character = { class: "fighter", level: "8", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2 }] } };
    assert.deepEqual(features(), []);
    assert.deepEqual(shared({ userClassEntities: [{ templateId: later.id }] }).creatures.map(item => item.id), [later.id]);
    character.__multiclass.classes[0].level = 3;
    assert.deepEqual(features(), [expected(early)]);
    assert.deepEqual(shared({ userClassEntities: [{ templateId: later.id }] }).creatures.map(item => item.id), [first.id, later.id]);
    character.__multiclass.classes[0].level = 5;
    assert.deepEqual(features(), [expected(early), expected(late)]);
    api.getClassEntityFeatures()[0].limit = 1;
    api.getClassEntityFeatures()[1].growth.hpPerLevel = 0;
    assert.deepEqual(features(), [expected(early), expected(late)]);
    assert.equal(replace({ ...pack, creatures: [later] }).ok, true);
    assert.deepEqual(features(), [expected(early), expected(late)], "缺模板時保留原作品 ID");
    assert.equal(context.BestiaryCatalog.has(first.id), false);
    assert.deepEqual(shared().creatures.map(item => item.id), [later.id]);

    const local = { ...pack, creatures: [{ ...first, ac: first.ac + 1 }, later] };
    assert.equal(replace(local).ok, true);
    const incoming = { version: 2, classes: [author], creatures: [first, later] };
    const merged = merge(incoming);
    assert.equal(merged.ok, true);
    const movedCreature = merged.renamed.find(item => item.kind === "creatures" && item.sourceId === first.id);
    const movedClass = merged.renamed.find(item => item.kind === "classes" && item.sourceId === ownerId);
    assert.ok(movedCreature && movedClass, "同一檔案的主職跟到匯入的新模板副本");
    assert.equal(api.getClassRecord(ownerId).features[0].deployable.creatureId, first.id);
    assert.equal(api.getClassRecord(movedClass.id).features[0].deployable.creatureId, movedCreature.id);
    assert.equal(api.getClassRecord(movedClass.id).features[1].deployable.creatureId, later.id);
    assert.equal(api.getCreatures().find(item => item.id === first.id).ac, first.ac + 1);
    assert.equal(api.getCreatures().find(item => item.id === movedCreature.id).ac, first.ac);
    const remaps = [
      { kind: "classes", sourceId: ownerId, id: movedClass.id },
      { kind: "creatures", sourceId: first.id, id: movedCreature.id }
    ];
    assert.deepEqual(merged.referenceRemaps, remaps);
    const repeated = api.mergeLibrary(inside(incoming));
    assert.equal(repeated.ok, true);
    assert.deepEqual(own(repeated.added), [], "重複加入辨識同一對主職和模板副本");
    assert.deepEqual(own(repeated.renamed), [], "既有副本不算本次換名或改號");
    assert.equal(repeated.skipped, 3);
    assert.deepEqual(own(repeated.referenceRemaps), remaps, "同一包稍後匯入角色時仍可重寫舊主職與模板 ID");
    assert.equal(Object.isFrozen(repeated.referenceRemaps), true);
    assert.equal(repeated.referenceRemaps.every(Object.isFrozen), true);

    assert.equal(replace({ ...pack, creatures: [first, { ...later, ac: later.ac + 1 }] }).ok, true);
    const mergedCompanion = merge(incoming);
    assert.equal(mergedCompanion.ok, true);
    const newOwner = mergedCompanion.referenceRemaps.find(item => item.kind === "classes").id;
    const newTemplate = mergedCompanion.referenceRemaps.find(item => item.kind === "creatures").id;
    assert.equal(api.getClassRecord(newOwner).features[0].deployable.creatureId, first.id);
    assert.deepEqual(own(api.getClassRecord(newOwner).features[1].deployable), { ...late.deployable, creatureId: newTemplate });
    character = { class: newOwner, level: "5" };
    assert.deepEqual(shared().creatures.map(item => item.id), [first.id, newTemplate], "分享只附着所選主職的砲台和成長型夥伴模板");
  } finally {
    context.getCharacterClassEntries = originalEntries;
    stored = null;
  }
}

{
  const id = "user-race-tidefolk";
  const trait = { n: 1, level: 1, name: "潮痕", text: "潮痕。",
    resource: { uses: { kind: "fixed", count: 2 }, recover: { short: 0 } },
    state: { label: "潮痕", start: { use: { from: "self" } }, endsOn: ["shortRest"], blocksCasting: true, temporaryHp: { kind: "level", multiplier: 2 } },
    stateGrants: [{ state: id + "-t1", grants: { acBonus: { value: 2 } } }] };
  const race = { id, name: "潮裔", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1, traits: [trait] };
  const library = traits => ({ version: 5, races: [{ ...race, traits }] });
  assert.equal(inspect(library([trait])).status, "ok");
  for (const [damage, status] of [["1d12", "ok"], ["2d3", "ok"], ["3d20", "ok"], ["4d6", "invalid"], ["3d100", "invalid"]]) {
    const stateGrants = [{ state: id + "-t1", grants: { attackBonus: { damage } } }];
    assert.equal(inspect({ version: api.VERSION, races: [{ ...race, traits: [{ ...trait, stateGrants }] }] }).status, status);
  }
  for (const invalid of [{ ...trait, resource: undefined }, { ...trait, state: { label: "" } },
    { ...trait, state: { label: "潮痕", temporaryHp: { kind: "classLevel" } } },
    { ...trait, stateGrants: [{ state: id + "-t2", grants: { acBonus: { value: 2 } } }] }]) {
    assert.equal(inspect(library([invalid])).status, "invalid", "種族狀態的資源、名稱、臨時 HP 和引用需完整驗證");
  }
}

{
  const migrated = inspect({ version: 1, annotation: "留存的備註", futureWorks: [{ "origin.note": "保留" }] });
  assert.equal(migrated.status, "ok");
  assert.equal(migrated.library.version, api.VERSION);
  assert.deepEqual(migrated.library.classes, []);
  assert.deepEqual(migrated.library.futureWorks, [{ "origin.note": "保留" }]);
  assert.equal(migrated.library.annotation, "留存的備註");
  assert.equal(inspect({ version: 1, classes: [record] }).status, "ok");
  assert.equal(inspect({ version: 1, classes: [{ id: record.id }] }).status, "invalid");
  assert.equal(inspect({ version: api.VERSION + 1, classes: [] }).status, "newer");
  const legacyAttachment = { ...optionLibrary, attach: { kind: "class", id: "user-cl-demo" } };
  delete legacyAttachment.spend;
  const legacy = inspect({ version: 1, optionLibraries: [legacyAttachment] });
  assert.equal(legacy.status, "ok");
  assert.equal(inspect(legacy.library).status, "ok");
  assert.equal(legacy.library.optionLibraries[0].attach.id, "user-cl-demo");
}

const bundle = { version: 2, optionLibraries: [optionLibrary], subclasses: [subclass], classes: [record] };
{
  assert.equal(inspect(bundle).status, "ok");
  assert.equal(inspect({ version: 2, classes: [record] }).status, "ok");
  assert.equal(inspect({ version: 2, subclasses: [subclass], optionLibraries: [optionLibrary] }).status, "ok");
  assert.equal(inspect({ version: 2, classes: [{ ...record, subclassLevels: [], features: [], featureSeq: 0 }] }).status, "ok");
  assert.equal(inspect({ version: 2, classes: [record, { ...record, id: "user-cl-tide0002" }] }).status, "ok");
  assert.equal(inspect({ version: 2, classes: [record, record] }).path, "classes[1]");
  assert.equal(inspect({ ...bundle, classes: [{ ...record, subclassLevels: [] }] }).path, "subclasses[0]");
  assert.equal(inspect({ ...bundle, classes: [{ ...record, subclassLevels: [5, 3] }] }).path, "classes[0]");
  const badRecord = own(record);
  badRecord.features[0].actions[0].use = { from: "feature", n: 2 };
  assert.equal(inspect({ ...bundle, classes: [badRecord] }).path, "classes[0]");
  assert.equal(inspect({ ...bundle, optionLibraries: [{ ...optionLibrary, spend: { from: "class", key: "user-cl-other001-f1-r" } }] }).path, "optionLibraries[0].spend.key");
  assert.equal(inspect({ ...bundle, optionLibraries: [{ ...optionLibrary, attach: { kind: "subclass", id: ownerId } }] }).path, "optionLibraries[0].attach.id");
}

{
  assert.equal(replace(bundle).ok, true);
  const previous = stored;
  const changed = own(record);
  delete changed.features[0].resource.shareWithSubclass;
  const update = own(api.saveClass(inside(changed)));
  assert.equal(update.reason, "resourceInUse");
  assert.deepEqual(update.conflicts.map(item => [item.kind, item.name, item.resource]), [
    ["subclasses", subclass.name, "聽潮辨位"], ["optionLibraries", optionLibrary.name, "聽潮辨位"]
  ]);
  assert.equal(stored, previous);
  assert.equal(replace({ ...bundle, subclasses: [] }).ok, true);
  const orphaned = own(api.saveClass(inside(changed)));
  assert.equal(orphaned.reason, "resourceInUse");
  assert.deepEqual(orphaned.conflicts.map(item => item.name), [optionLibrary.name]);
  assert.equal(inspect({ ...bundle, classes: [changed], subclasses: [] }).path, "optionLibraries[0].spend.key");
  assert.equal(replace(bundle).ok, true, "a child and its library can be restored without altering the parent's resource");
  const pointClass = own(record);
  pointClass.features[0].resource.pool = true;
  const pointLibrary = { ...optionLibrary, options: [{ ...optionLibrary.options[0], use: { cost: 99 } }] };
  const pointBundle = { ...bundle, classes: [pointClass], optionLibraries: [pointLibrary] };
  assert.equal(replace(pointBundle).ok, true);
  const incompatible = own(api.saveClass(inside(record)));
  assert.equal(incompatible.reason, "resourceInUse");
  assert.deepEqual(incompatible.conflicts.map(item => item.name), [optionLibrary.name]);
  assert.equal(inspect({ ...pointBundle, classes: [record] }).path, "optionLibraries[0].spend.key");
}

{
  // 子職只在兌換時引用主職，不讓按鈕或狀態的引用掩蓋漏查的 restoreUse。
  const once = { uses: { kind: "fixed", count: 1 }, recover: { short: 0 } };
  const exchange = (restoreUse, classId = ownerId) => ({ version: api.VERSION, subclasses: [{ ...subclass, class: classId,
    features: [{ n: 1, level: 3, name: "潮息", text: "恢復一次。", resource: { ...once, restoreUse } }] }] });
  const count = { from: "class", key: resourceKey };
  const points = { ...count, cost: 7, future: "保留" };
  const sorcery = { from: "class", key: "sorcerer-sorcery-points" };
  const inspiration = { from: "class", key: "bard-inspiration" };
  assert.equal(inspect(exchange({ ...sorcery, cost: 99 }, "sorcerer")).status, "ok");
  assert.equal(inspect(exchange(inspiration, "bard")).status, "ok");
  for (const use of [sorcery, { ...sorcery, cost: 0 }, { ...sorcery, cost: 100 }, { ...sorcery, maxCost: 7 },
    inspiration, { from: "self" }, { from: "feature", n: 1 }, { from: "feature", n: 2 }]) {
    assert.equal(inspect(exchange(use, "sorcerer")).path, "subclasses[0]", JSON.stringify(use));
  }
  assert.equal(inspect(exchange({ ...inspiration, cost: 1 }, "bard")).status, "invalid");
  assert.equal(inspect(exchange({ ...count, key: "user-cl-other001-f1-r" })).status, "invalid", "暫缺主職仍須對應所屬職業");
  const local = exchange({ from: "feature", n: 2 }, "bard");
  local.subclasses[0].featureSeq = 2;
  local.subclasses[0].features.push({ n: 2, level: 3, name: "潮歌", text: "消耗一次。", resource: once });
  assert.equal(inspect(local).status, "ok", "同一作品的兩個次數資源可以一換一");
  const [target, source] = local.subclasses[0].features;
  source.level = 6;
  assert.equal(inspect(local).status, "invalid", "不得引用尚未取得的能力");
  source.level = 3;
  source.resource = { ...once, pool: true };
  assert.equal(inspect(local).status, "invalid", "點數來源不可省略 cost");
  target.resource.restoreUse.cost = 1;
  assert.equal(inspect(local).status, "ok", "保留同一作品原有的點數兌換");
  target.resource.pool = true;
  assert.equal(inspect(local).status, "invalid", "兌換只能恢復次數");

  const pointClass = own(record);
  pointClass.features[0].resource.pool = true;
  for (const [use, parent, wrongType] of [[count, record, pointClass], [points, pointClass, record]]) {
    const missing = exchange(use);
    assert.equal(replace(missing).ok, true);
    assert.deepEqual(own(api.getLibrary()).subclasses, missing.subclasses, "主職暫缺時保留來源、費用及額外資料");
    assert.equal(api.saveClass(inside(parent)).ok, true);
    const renamed = own(parent);
    renamed.features[0].name = "迴潮";
    assert.equal(api.saveClass(inside(renamed)).ok, true);
    assert.deepEqual(own(api.getLibrary()).subclasses, missing.subclasses, "來源改名仍沿用原編號");
    const privateSource = own(renamed);
    delete privateSource.features[0].resource.shareWithSubclass;
    const before = stored;
    for (const changed of [wrongType, privateSource]) {
      assert.equal(inspect({ ...missing, classes: [changed] }).path, "subclasses[0]");
      const failed = own(api.saveClass(inside(changed)));
      assert.equal(failed.reason, "resourceInUse");
      assert.deepEqual(failed.conflicts.map(row => [row.name, row.key]), [[subclass.name, resourceKey]]);
      assert.equal(stored, before);
    }
  }

  const incoming = { ...exchange(points), classes: [pointClass] };
  const plan = own(api.planMerge(inside({ ...incoming, classes: [{ ...pointClass, hitDie: 10 }] }), inside(incoming)));
  assert.equal(plan.ok, true);
  const copy = plan.library.subclasses.find(item => item.class !== ownerId);
  assert.ok(copy, "主職撞號時須建立對應的子職副本");
  assert.deepEqual(copy.features[0].resource.restoreUse, { ...points, key: copy.class + "-f1-r" }, "撞號時只改寫副本的主職來源");
  assert.deepEqual(plan.library.subclasses.find(item => item.id === subclassId).features[0].resource.restoreUse, points);
  assert.equal(inspect(plan.library).status, "ok");

  const legacy = { ...optionLibrary, spend: { from: "library" }, resource: { ...once, label: "潮音" },
    options: [{ ...optionLibrary.options[0], use: { cost: 5 } }] };
  const options = () => inspect({ ...bundle, optionLibraries: [legacy] });
  assert.equal(options().library.optionLibraries[0].options[0].use.cost, 5, "保留舊選項庫已有的固定消耗");
  legacy.options[0].use.cost = 6;
  assert.equal(options().path, "optionLibraries[0].spend.from", "新上限只適用點數池");
  legacy.resource.pool = true;
  assert.equal(options().status, "ok");
}

{
  assert.equal(replace({ ...bundle, classes: [{ ...record, subclassLevels: [3] }] }).ok, true);
  const brokenCandidate = { ...bundle, classes: [{ ...record, subclassLevels: [5] }] };
  assert.equal(inspect(brokenCandidate).status, "invalid");
  assert.equal(inspect(bundle).status, "ok");
  assert.deepEqual(own(api.subclassFeatureLevels(ownerId)), [3]);
  const rule = context.getClassRules(ownerId);
  assert.equal(rule.source, "user");
  assert.equal(rule.features[0].resource.key, resourceKey);
  assert.equal(rule.features[0].actions[0].resource, resourceKey);
  assert.equal(rule.features[1].extraAttack.attacks, 2);
  // 同一批規則可反覆讀取，呼叫端改動回傳值、切換子職或重新掛載作品都不應污染下一次查詢。
  const features = () => context.getClassFeatureRules(ownerId, subclassId);
  const rows = features();
  assert.deepEqual(own(rows).map(row => row.name), ["聽潮辨位", "回聲", "連擊"]);
  rows[0].name = "暫時顯示";
  rows.pop();
  assert.deepEqual(own(features()).map(row => row.name), ["聽潮辨位", "回聲", "連擊"]);
  assert.equal(context.hasClassFeature(ownerId, rule.features[1].id, 4, subclassId), false);
  assert.equal(context.hasClassFeature(ownerId, rule.features[1].id, 5, subclassId), true);
  assert.equal(context.getClassFeatureRules(ownerId).some(row => row.subclass), false);
  assert.equal(features()[1].subclass, subclassId);
  const resources = context.getCharacterResourceSpecs(inside({ classEntries: [{ classId: ownerId, level: 1 }], level: 1 }));
  assert.equal(resources.some(resource => resource.key === resourceKey && resource.maximum === 2 && resource.recovery.shortRest === 1), true);
  assert.equal(api.load(), "ok");
  assert.equal(context.getClassRules(ownerId).features.length, 2);
  const original = api.getClassRecord(ownerId);
  assert.equal(api.saveClass(inside({ ...record, subclassLevels: [5] }), { previous: original }).reason, "subclassLevels");
  assert.equal(api.saveClass(inside({ ...record, name: "遠潮師" }), { previous: original }).ok, true);
  assert.equal(api.saveClass(inside(record), { previous: original }).reason, "changed");
  assert.equal(api.removeClass(ownerId).ok, true);
  assert.equal(context.getClassRules(ownerId), null);
  assert.equal(features().length, 0);
  assert.equal(api.getLibrary().subclasses[0].id, subclassId);
  assert.equal(api.saveClass(inside(record), { previous: null }).ok, true);
  assert.equal(context.getClassRules(ownerId).features.length, 2);
  assert.equal(features()[1].subclass, subclassId);
  assert.equal(own(api.getShareState(inside({ class: "fighter", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 3, subclassId }] } })))
    .optionLibraries[0].attach.id, subclassId);
  assert.equal(own(api.getShareState(inside({ class: ownerId, level: 2, subclass: subclassId }))).optionLibraries, undefined);
  assert.equal(api.getShareState(inside({ class: "fighter" })), null);
}

{
  const local = own(bundle);
  local.classes[0].hitDie = 10;
  local.subclasses[0].features[0].text = "以振音問路。";
  assert.equal(replace(local).ok, true);
  const result = merge(bundle);
  assert.equal(result.ok, true);
  assert.deepEqual(result.added.map(item => item.kind), ["classes", "subclasses", "optionLibraries"]);
  const [parent, child, library] = result.added;
  assert.notEqual(parent.id, ownerId);
  assert.notEqual(child.id, subclassId);
  assert.notEqual(library.id, libraryId);
  assert.equal(result.library.subclasses[1].class, parent.id);
  assert.equal(result.library.subclasses[1].features[0].actions[0].use.key, `${parent.id}-f1-r`);
  assert.equal(result.library.optionLibraries[1].attach.id, child.id);
  assert.equal(result.library.optionLibraries[1].spend.key, `${parent.id}-f1-r`);
  assert.equal(context.getClassRules(parent.id).subclasses[0].features[0].actions[0].resource, `${parent.id}-f1-r`);
  const again = merge(bundle);
  assert.equal(again.ok, true);
  assert.equal(again.skipped, 3);
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.library, result.library);

  // 刪本機原職後，先前撞號另存的整包仍保留。再次加入同一份檔案時要沿用它的 ID。
  assert.equal(api.removeClass(ownerId).ok, true);
  const afterDelete = own(api.getLibrary());
  const afterReimport = merge(bundle);
  assert.equal(afterReimport.ok, true);
  assert.equal(afterReimport.skipped, 3);
  assert.deepEqual(afterReimport.added, []);
  assert.deepEqual(afterReimport.library, afterDelete);
  assert.equal(afterReimport.library.subclasses[1].class, parent.id);
  assert.equal(afterReimport.library.optionLibraries[1].attach.id, child.id);

  assert.equal(replace(result.library).ok, true);

  const third = { ...record, id: "user-cl-tide0003" };
  assert.equal(merge({ version: 2, classes: [third] }).ok, true);
  assert.equal(merge({ version: 2, classes: [third] }).skipped, 1);
  const more = [4, 5, 6].map(index => ({ ...record, id: "user-cl-tide000" + index }));
  assert.equal(merge({ version: 2, classes: more }).ok, true);
  const before = stored;
  assert.equal(merge({ version: 2, classes: [{ ...record, id: "user-cl-tide0007" }] }).reason, "limit");
  failWrite = true;
  assert.equal(api.removeClass(ownerId).reason, "storage");
  assert.equal(stored, before);
  assert.equal(context.getClassRules(ownerId).hitDie, 10);
  failWrite = false;
  stored = JSON.stringify({ version: api.VERSION + 1, classes: [] });
  assert.equal(api.load(), "newer");
  assert.equal(api.removeClass(ownerId).reason, "newer");
  assert.equal(stored, JSON.stringify({ version: api.VERSION + 1, classes: [] }));
  assert.equal(context.getClassRules(ownerId).hitDie, 10);
}

{
  // A 撞號時，與 A 的來源同內容、同名稱的 B 仍是另一件作品，B 自己在同一份匯入檔都有一筆。
  stored = null;
  const other = { ...record, id: "user-cl-tide0002" };
  const local = { version: 2, classes: [{ ...record, hitDie: 10 }, other] };
  assert.equal(replace(local).ok, true);
  const source = { ...bundle, classes: [record, other] };
  const result = merge(source);
  assert.equal(result.ok, true);
  assert.equal(result.skipped, 1);
  assert.equal(result.library.classes.length, 3);
  const parent = result.added.find(item => item.kind === "classes");
  assert.notEqual(parent.id, ownerId);
  assert.notEqual(parent.id, other.id);
  assert.equal(result.library.classes.find(item => item.id === other.id).name, other.name);
  assert.equal(result.library.subclasses[0].class, parent.id);
  assert.equal(result.library.optionLibraries[0].spend.key, `${parent.id}-f1-r`);
  const again = merge({ ...source, classes: [other, record] });
  assert.equal(again.ok, true);
  assert.equal(again.skipped, 4);
  assert.deepEqual(again.library, result.library);
}

{
  const oldSpells = Array.from({ length: 50 }, (_, index) => ({
    spellId: `custom-spell-capacity${index}`, nameZh: `試算法術${index + 1}`, level: 1, school: "防護",
    castingTime: "action", ritual: false, rangeType: "self", rangeFeet: 1, verbal: true, somatic: false, material: false,
    duration: "instant", concentration: false, description: "字".repeat(6000), classes: ["wizard"]
  }));
  const oldFeats = Array.from({ length: 30 }, (_, index) => ({
    id: `user-feat-p${String(index).padStart(7, "0")}`, name: `試算專長${index + 1}`, type: "general",
    effects: [{ name: "效果", text: "字".repeat(1000) }]
  }));
  const oldSubclasses = ["fighter", "wizard", "rogue", "bard"].flatMap(classId =>
    Array.from({ length: 6 }, (_, index) => ({
      id: `user-sc-${classId.slice(0, 3)}${String(index).padStart(5, "0")}`, class: classId, name: `試算子職${index + 1}`, shortName: "試算", featureSeq: 4,
      features: Array.from({ length: 4 }, (_, feature) => ({
        n: feature + 1, level: context.getClassRules(classId).subclassLevel, name: `試算能力${feature + 1}`, text: "字".repeat(1000)
      }))
    })));
  const classes = Array.from({ length: 3 }, (_, index) => ({
    ...record, id: `user-cl-p${String(index).padStart(7, "0")}`, name: `試算職業${index + 1}`, featureSeq: 40,
    features: Array.from({ length: 40 }, (_, feature) => ({
      n: feature + 1, level: (feature % 20) + 1, name: `試算能力${feature + 1}`, text: "字".repeat(300)
    }))
  }));
  const oldLibrary = inspect({ version: 1, spells: oldSpells, feats: oldFeats, subclasses: oldSubclasses });
  assert.equal(oldLibrary.status, "ok");
  const full = inspect({ ...oldLibrary.library, classes });
  assert.equal(full.status, "ok");
  const serializedBytes = library => Buffer.byteLength(JSON.stringify({
    __userContent: library, __saveVersion: 8, class: classes[0].id, level: "5"
  }, null, 2));
  const addedBytes = serializedBytes(full.library) - serializedBytes(oldLibrary.library);
  const max = 2 * 1024 * 1024;
  const remaining = max - serializedBytes(full.library);
  // 這份舊庫的三類作品到舊上限，再加三職與最大說明字數；剩餘是角色欄位與兩份法術書的容量。
  assert.ok(remaining > 512 * 1024);
  console.log(`容量抽樣：三個滿說明字數的自創職業增加 ${addedBytes} bytes；距 2 MiB 還有 ${remaining} bytes。`);
}


{
  const templateId = "user-item-pinch001";
  const spareId = "user-item-pinch002";
  const template = { kind: "magic", id: templateId };
  const spareTemplate = { kind: "magic", id: spareId };
  const item = { id: templateId, kind: "wondrous", use: "carried", rarity: "common", name: "潮汐夾", text: "用來標記潮線。" };
  const spare = { ...item, id: spareId, name: "潮線尺" };
  const featureId = ownerId + "-f2";
  const optionId = n => featureId + "-o" + n;
  const crafting = { limit: 2, expiry: "nextLongRest" };
  const feature = {
    ...record.features[1], name: "濱岸製作", level: 3, crafting,
    optionSet: { mode: "learn", count: 1, itemSeq: 4, items: [
      { n: 1, name: "潮夾", text: "夾在潮石上。", template, futureOption: { kept: true } },
      { n: 2, name: "暗潮夾", text: "用於潮水較深處。", template },
      { n: 3, name: "潮尺", text: "量測潮線。", template: spareTemplate },
      { n: 4, name: "讀潮", text: "辨識潮汐的方向。" }
    ] }
  };
  const crafter = { ...record, features: [record.features[0], feature] };
  const pack = { version: 2, items: [item, spare], classes: [crafter] };
  const gear = [{ id: "背包", label: "背包", container: true }, { id: "工具套組", pack: ["背包"] },
    { id: "法術卷軸" }, { id: "任一裝備", generic: true }];
  const builtinMagic = [
    { id: "lasting-carving", name: "刻物", options: [] },
    { id: "choose-carving", name: "擇形刻物", options: [{ id: "shape" }] }
  ];
  let projectedItems = [];
  context.Inventory = { getCatalog: () => gear, getCatalogItem: id => gear.find(entry => entry.id === id) };
  context.MagicItemCatalog = {
    get: id => [...builtinMagic, ...projectedItems].find(entry => entry.id === id),
    getAll: ({ includeUser } = {}) => includeUser ? [...builtinMagic, ...projectedItems] : builtinMagic,
    getShownName: name => name.replace("(自訂)", ""),
    setUserItems: items => { projectedItems = items; }
  };
  const getCharacterClassEntries = context.getCharacterClassEntries;
  try {
    assert.equal(inspect(pack).status, "ok");
    assert.equal(inspect({ ...pack, items: [] }).status, "ok", "缺少自訂模板作品仍可讀檔");
    assert.deepEqual(inspect(pack).library.classes[0].features[1], feature);
    const change = edit => {
      const updated = own(pack);
      edit(updated.classes[0].features[1], updated);
      return inspect(updated);
    };
    for (const badExpiry of ["rest", ["keep"], "constructor", true, null]) {
      assert.equal(change(value => { value.crafting.expiry = badExpiry; }).status, "invalid");
    }
    for (const badLimit of [0, 21, 1.5, "2", -1]) {
      assert.equal(change(value => { value.crafting.limit = badLimit; }).status, "invalid");
    }
    assert.equal(change(value => { value.crafting.expiry = "keep"; value.crafting.limit = 20; }).status, "ok");
    assert.equal(change(value => { value.crafting.execute = "other"; }).status, "invalid");
    assert.equal(change(value => { delete value.crafting; }).status, "invalid");
    assert.equal(change(value => { delete value.optionSet; }).status, "invalid");
    assert.equal(change(value => value.optionSet.items.forEach(option => delete option.template)).status, "invalid");
    const alchemy = { bank: "either", minLevel: 2 };
    for (const valid of [{ bank: "none" }, { bank: "ordinary", minLevel: 1 }, { bank: "pact", minLevel: 9 }, alchemy]) {
      assert.equal(change(value => { value.alchemy = valid; }).status, "ok");
    }
    for (const invalid of [null, [], {}, { bank: "both", minLevel: 1 }, { bank: ["none"] }, { bank: "none", minLevel: 1 },
      { bank: "none", other: true }, { bank: "ordinary" }, { bank: "ordinary", minLevel: 0 }, { bank: "ordinary", minLevel: 10 },
      { bank: "pact", minLevel: 1.5 }, { bank: "pact", minLevel: "1" }, { ...alchemy, other: true }]) {
      assert.equal(change(value => { value.alchemy = invalid; }).status, "invalid", JSON.stringify(invalid));
    }
    assert.equal(change(value => {
      value.alchemy = { bank: "none" };
      delete value.crafting;
      value.optionSet.items.forEach(option => delete option.template);
    }).status, "invalid", "調製須仍有一個已配置的成品模板");
    assert.equal(change((_value, updated) => { updated.classes[0].features[0].alchemy = alchemy; }).status, "invalid", "成品模板須屬於本能力");
    for (const invalidTemplate of [
      { kind: "gear", id: templateId }, { kind: "magic", id: "背包" }, { kind: "magic", id: "choose-carving" },
      { kind: "gear", id: "工具套組" }, { kind: "gear", id: "法術卷軸" }, { kind: "gear", id: "任一裝備" },
      { kind: "magic", id: "nonexistent" }, { ...template, quantity: 1 }, null
    ]) assert.equal(change(value => { value.optionSet.items[0].template = invalidTemplate; }).status, "invalid");
    assert.equal(change(value => { value.optionSet.items[0].template = { kind: "gear", id: "背包" }; }).status, "ok");
    assert.equal(change(value => { value.optionSet.items[0].template = { kind: "magic", id: "lasting-carving" }; }).status, "ok");
    assert.equal(change((_value, updated) => { updated.items[0].kind = "not-an-item"; }).status, "invalid");
    const realGet = context.MagicItemCatalog.get;
    context.MagicItemCatalog.get = id => id === templateId ? builtinMagic[1] : realGet(id);
    assert.equal(inspect(pack).status, "ok", "候選合法模板不受同 ID 已掛載的非固定款影響");
    assert.equal(inspect({ ...pack, items: [] }).status, "ok", "候選缺件時不靠已掛載目錄補判定");
    context.MagicItemCatalog.get = realGet;

    assert.equal(replace(pack).ok, true);
    assert.equal(api.saveClass(inside(crafter), { previous: api.getClassRecord(ownerId) }).ok, true);
    assert.deepEqual(own(api.getClassCraftingChoices()).map(({ id }) => id), ["背包", "lasting-carving", templateId, spareId]);
    const picks = { [featureId]: { options: [optionId(2), optionId(3)] } };
    const character = { class: "fighter", level: "8", __multiclass: { enabled: true, classes: [{ classId: ownerId, level: 2 }] },
      __userContentPicks: picks };
    context.getCharacterClassEntries = (data, options) => getCharacterClassEntries(data || inside(character), options);
    api.setContentPicksState(inside(picks));
    assert.deepEqual(own(api.getCraftingFeatures()), [], "角色總等級不啟用較低等級兼職的能力");
    character.__multiclass.classes[0].level = 3;
    const features = () => own(api.getCraftingFeatures());
    assert.deepEqual(features(), [{
      classId: ownerId, className: record.name, featureId, featureName: feature.name, ...crafting,
      options: [{ optionId: optionId(2), name: "暗潮夾", template, templateName: item.name, available: true }]
    }]);
    api.getCraftingFeatures()[0].options[0].template.id = "changed";
    assert.deepEqual(features()[0].options[0].template, template, "查詢的結果不直接引用作品資料");
    const shared = () => own(api.getShareState(inside(character)));
    assert.deepEqual(shared().items.map(entry => entry.id), [templateId], "超過學習數量的方案不附模板作品");
    assert.deepEqual(shared().classes[0].features[1].optionSet.items[2].template, spareTemplate, "分享保留合法缺件參照");
    character.__inventory = { version: 1, items: [{ uid: "i1", quantity: 1, magic: { id: spareId } }] };
    assert.deepEqual(shared().items.map(entry => entry.id), [templateId, spareId], "實際持有的模板隨物品列分享");
    delete character.__inventory;
    character.__multiclass.classes[0].level = 2;
    assert.equal(shared().items, undefined);
    character.__multiclass.classes[0].level = 3;
    assert.equal(replace({ ...pack, items: [spare] }).ok, true);
    assert.equal(features()[0].options[0].available, false);
    assert.equal(replace(pack).ok, true);
    assert.equal(features()[0].options[0].available, true);
    const normal = features()[0];
    const alchemistPack = own(pack);
    alchemistPack.classes[0].features[1].alchemy = alchemy;
    assert.ok(replace(alchemistPack).ok);
    assert.equal(api.load(), "ok");
    assert.deepEqual(features(), [{ ...normal, alchemy }]);
    api.getCraftingFeatures()[0].alchemy.minLevel = 8;
    assert.deepEqual(features()[0].alchemy, alchemy);
    assert.deepEqual(shared().items.map(entry => entry.id), [templateId]);
    assert.deepEqual(shared().classes[0].features[1].alchemy, alchemy);
    assert.ok(replace({ ...alchemistPack, items: [spare] }).ok);
    assert.deepEqual(features()[0].alchemy, alchemy);
    assert.deepEqual(features()[0].options[0].template, template, "缺件保留自訂模板 ID");
    assert.equal(features()[0].options[0].available, false);
    assert.ok(replace(pack).ok);
    assert.deepEqual(features(), [normal], "原先一般製作的投影仍沒有 alchemy");
    assert.equal(replace({ ...pack, classes: [] }).ok, true);
    assert.deepEqual(features(), []);
    assert.deepEqual(own(api.getContentPicksState()), picks, "作品暫缺仍保留角色所選的 ID");
    api.setContentPicksState(inside({ [featureId]: { options: [optionId(4)] } }));
    assert.equal(replace(pack).ok, true);
    assert.deepEqual(features()[0].options, [], "學到純文字選項仍無法製作");
    assert.deepEqual(own(api.getCraftingFeatures()), features());

    const source = own(pack);
    source.classes[0].features[1].alchemy = alchemy;
    source.classes[0].equipment = { A: { items: [{ ...template, quantity: 1 }], gold: 0 }, B: { gold: 50 } };
    const local = own(source);
    local.items[0].text = "同編號，本機不同的潮汐夾。";
    assert.equal(replace(local).ok, true);
    const first = merge(source);
    assert.equal(first.ok, true);
    const classCopy = first.library.classes.find(entry => entry.id !== ownerId);
    const itemCopy = first.library.items.find(entry => entry.id !== templateId && entry.id !== spareId);
    assert.ok(classCopy && itemCopy);
    assert.equal(classCopy.equipment.A.items[0].id, itemCopy.id);
    assert.deepEqual(classCopy.features[1].optionSet.items.slice(0, 2).map(option => option.template.id), [itemCopy.id, itemCopy.id]);
    assert.deepEqual(classCopy.features[1].alchemy, alchemy);
    assert.deepEqual(first.library.classes[0].features[1].optionSet.items[0].template, template);
    assert.deepEqual(first.library.items[0], local.items[0], "同 ID 本機物品不被覆寫");
    const again = merge(source);
    assert.deepEqual(again.added, []);
    assert.equal(again.skipped, 3);
    const survivors = { ...first.library, items: first.library.items.filter(entry => entry.id !== templateId),
      classes: first.library.classes.filter(entry => entry.id !== ownerId) };
    assert.equal(replace(survivors).ok, true);
    const restoredCopy = merge(source);
    assert.deepEqual(restoredCopy.added, []);
    assert.equal(restoredCopy.skipped, 3);
  } finally {
    context.getCharacterClassEntries = getCharacterClassEntries;
    api.setContentPicksState(inside({}));
    delete context.Inventory;
    delete context.MagicItemCatalog;
    stored = null;
  }
}

{
  const authored = inspect(makeWorkspaceLibrary());
  assert.equal(authored.status, "ok");
  const counts = Object.fromEntries(Object.entries(authored.library).filter(([, value]) => Array.isArray(value))
    .map(([kind, works]) => [kind, works.length]));
  assert.deepEqual(counts, own(api.ADD_LIMITS));
  const maxBytes = context.Twd20Data.LIMITS.libraryBytes;
  assert.ok(maxBytes >= 16 * 1024 ** 2);
  const full = inspect(makeWorkspaceLibrary({ targetBytes: maxBytes - 4096 }));
  assert.equal(full.status, "ok");
  const bytes = Buffer.byteLength(JSON.stringify(full.library));
  assert.ok(bytes >= maxBytes - 4100 && bytes < maxBytes);
  const prepared = own(api.planMerge(null, inside(full.library)));
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.library, full.library);
  const reimport = own(api.planMerge(inside(full.library), inside(full.library)));
  assert.equal(reimport.ok, true);
  assert.equal(reimport.added.length, 0);
  const overCap = makeWorkspaceLibrary({ targetBytes: maxBytes + 1024 });
  assert.equal(inspect(overCap).status, "ok", "a structurally valid library may still exceed its live UTF-8 byte cap");
  assert.equal(api.planMerge(null, inside(overCap)).reason, "bytes");

  const [primary, second] = authored.library.classes;
  const subclass = authored.library.subclasses[0];
  const background = authored.library.backgrounds[0];
  const role = { class: primary.id, subclass: subclass.id, background: background.id,
    __multiclass: { enabled: true, classes: [{ classId: second.id, level: 1 }] } };
  const deps = own(api.getBackupDependencies(inside(role), inside(authored.library)));
  assert.equal(deps.classes.length, 6, "all six spell authors are referenced by the role's custom spell list");
  assert.equal(deps.spells.length, 80);
  assert.deepEqual(deps.subclasses.map(work => work.id), [subclass.id]);
  assert.deepEqual(deps.backgrounds.map(work => work.id), [background.id]);
  assert.deepEqual(deps.feats.map(work => work.id), [background.feat.id]);
  assert.equal(deps.optionLibraries[0].options.length, 40, "a character backup carries the entire applicable option library");
  assert.equal(inspect(deps).status, "ok");
  assert.ok(Buffer.byteLength(JSON.stringify(authored.library)) < bytes);

  const current = {
    version: 2, races: [authored.library.races[0]], backgrounds: [background],
    classOptions: [authored.library.classOptions[0]],
    optionLibraries: [{ ...authored.library.optionLibraries[0], attach: { kind: "race", id: authored.library.races[0].id } }]
  };
  const incoming = {
    ...current,
    races: [{ ...current.races[0], name: "外來種族" }],
    backgrounds: [{ ...background, name: "外來背景" }],
    classOptions: [{ ...current.classOptions[0], name: "外來選項" }],
    optionLibraries: [{ ...current.optionLibraries[0], name: "外來選項庫" }]
  };
  const first = own(api.planMerge(inside(current), inside(incoming)));
  assert.equal(first.ok, true);
  assert.deepEqual(new Set(first.referenceRemaps.map(move => move.kind)),
    new Set(["races", "backgrounds", "classOptions", "optionLibraries"]));
  const nextRace = first.referenceRemaps.find(move => move.kind === "races").id;
  assert.equal(first.library.optionLibraries[1].attach.id, nextRace);
  const secondMerge = own(api.planMerge(inside(first.library), inside(incoming)));
  assert.equal(secondMerge.ok, true);
  assert.deepEqual(secondMerge.added, []);
  assert.deepEqual(secondMerge.referenceRemaps, first.referenceRemaps);

  console.log("新上限容量：" + Buffer.byteLength(JSON.stringify(authored.library)) + " bytes（274 件正式作品）、" + bytes + " bytes（含相容欄位）。");
}

// 從實際掛載的生物與法術驗證引用。公式本身不能把未使用的施法數值加入這張資料卡。
{
  const pack = makeSummonLibrary();
  pack.version = api.VERSION;
  const [guard] = pack.creatures;
  const [spell] = pack.spells;
  Object.assign(guard, { formulaSeq: 4, formulas: [
    { n: 1, name: "結霜", expr: "{法術環階}" },
    { n: 2, name: "寒氣", expr: "〔結霜〕d6+1d8-{熟練}" },
    { n: 3, name: "冰甲", expr: "11+〔結霜〕" },
    { n: 4, name: "未用", expr: "{智力}" }
  ], ac: "〔冰甲〕", hp: { value: "30+10*(〔結霜〕-3)" } });
  guard.actions[0].multiattack[0].count = "ceil(〔結霜〕/2)";
  guard.actions[1].hit[0].dice = "〔寒氣〕";
  guard.actions[2].save.failure[0] = { type: "cold", fixed: "2*〔結霜〕" };
  Object.assign(spell, { formulaSeq: 1, formulas: [{ n: 1, name: "召喚環階", expr: "{法術環階}" }],
    description: "以〔召喚環階〕環召來{霧中守衛}。" });
  assert.equal(replace(pack).ok, true);
  const original = own(api.getLibrary());
  assert.equal(original.creatures[0].ac, "〔#3〕");
  assert.equal(original.creatures[0].actions[1].hit[0].dice, "〔#2〕");
  assert.equal(original.spells[0].description, "以〔#1〕環召來{霧中守衛}。");
  assert.deepEqual(own(api.decodeFormulaWork(api.getLibrary().creatures[0])), guard);
  assert.deepEqual(inspect(original).library, original);
  const values = inside({ 法術環階: 5, 熟練: 3, 法術命中: 7, 法術DC: 15 });
  assert.equal(api.renderFormulaText(original.spells[0].description, spell.spellId, values, { snapshot: true }), "以5環召來{霧中守衛}。");
  assert.match(context.SpellCatalog.getSpell(spell.spellId).desc, /〔召喚環階〕/u);
  const catalog = context.BestiaryCatalog;
  assert.deepEqual(new Set(catalog.get(guard.id).castNames), new Set(["法術環階", "法術命中", "法術DC", "熟練"]));
  assert.match(catalog.renderCard(guard.id), /〔冰甲〕/u);
  const rendered = catalog.renderCard(guard.id, values);
  assert.match(rendered, /data-bestiary-roll="5d6\+1d8-3"/u);
  assert.match(rendered, /19（<button/u);
  assert.doesNotMatch(rendered, /〔#|〔結霜〕/u);
  assert.equal(api.resolveCreatureNumber("〔#3〕", "ac", inside({ 法術環階: 0 }), guard), 11);
  assert.equal(api.resolveCreatureNumber("〔#3〕", "ac", inside({ 法術環階: 10 }), guard), null);
  assert.equal(api.resolveCreatureNumber("〔#3〕+15", "ac", values, guard), null);
  assert.equal(inspect({ ...pack, creatures: [{ ...guard, ac: "〔寒氣〕" }] }).status, "invalid");
  assert.equal(inspect({ ...pack, creatures: [{ ...guard, hp: { dice: "〔結霜〕" } }] }).status, "invalid");
  const fixed = { ...guard, cr: "1/2", initiative: 1, ac: 13, hp: { value: 20 }, passivePerception: 12,
    saves: {}, skills: [], actions: [{ id: "e1", name: "霜痕", text: "霜痕有〔結霜〕道。" }] };
  const proseOnly = api.toCreatureCard(inside(fixed));
  assert.equal(proseOnly.summon, undefined);
  assert.deepEqual(own(proseOnly.castNames), ["法術環階"]);
  assert.equal(api.toCreatureCard(inside({ ...fixed, actions: [] })).castNames, undefined);
  assert.deepEqual(own(api.getLibrary()), original, "試算與顯示不改寫原式");
}

// 儲存的法術只能使用當時的快照。這個 VM 不提供角色卡欄位，預檢也不得回讀目前角色。
{
  for (const file of ["tabletop-custom-spells.js", "tabletop-spells.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, file), "utf8"), context, { filename: file });
  }
  const cast = inside({ storedSpell: true, effectiveLevel: 5, numbers: { characterLevel: 11, proficiencyBonus: 4, saveDc: 16, attackBonus: 8 } });
  const checkCast = expr => context.TabletopSpells.getCustomCastAmmoBlocker(inside({ ...craftedSpell, formulaSeq: 1,
    formulas: [{ n: 1, name: "回音", expr }], resolution: [{ check: { kind: "target-save", abilities: ["wis"], dcFormula: "{法術DC}" },
      effect: { kind: "damage", damageType: "cold", amountFormula: "〔#1〕" } }] }), cast);
  assert.equal(checkCast("{法術環階}d6+{熟練}+{法術攻擊}+{等級}"), "");
  assert.match(checkCast("{智力}"), /缺少.*智力/u);
  assert.match(checkCast("1/({法術環階}-5)"), /除數/u);
  assert.match(checkCast("({等級}*10)d6"), /骰數/u);
}

// 選項庫讀取主職分享的公式，分開使用職業等級與角色熟練加值。
{
  const resource = formula => ({ uses: { kind: "formula", formula }, recover: { short: 0 } });
  const owner = { ...record, formulaSeq: 1, formulas: [{ n: 1, name: "潮力", expr: "{職業等級}+1", shared: true }] };
  const library = { ...optionLibrary, attach: { kind: "class", id: ownerId }, resource: { ...resource("〔主職・潮力〕+{熟練}"), label: "潮汐" } };
  const pack = { version: api.VERSION, classes: [owner], optionLibraries: [library] };
  const originalEntries = context.getCharacterClassEntries;
  context.getCharacterClassEntries = () => inside([{ classId: ownerId, level: 3 }]);
  try {
    assert.equal(replace(pack).ok, true);
    const maximum = () => context.getCharacterResourceSpecs(inside({ level: 11, classEntries: context.getCharacterClassEntries(),
      proficiencyBonus: 5 })).find(item => item.key === library.id + "-r")?.maximum;
    assert.equal(maximum(), 9);
    const updated = expr => ({ ...pack, optionLibraries: [{ ...library, resource: { ...resource(expr), label: "潮汐" } }] });
    for (const expr of ["{法術DC}", "1000", "0", "-1"]) {
      assert.equal(replace(updated(expr)).ok, true);
      assert.equal(maximum(), undefined, "缺值或無可用次數時不建立資源列");
    }
    for (const expr of ["1d8", "〔找不到〕", "{法術環階}"]) assert.equal(inspect(updated(expr)).status, "invalid");
  } finally {
    context.getCharacterClassEntries = originalEntries;
  }
}

console.log("自創職業內容庫通過遷移、候選庫驗證、孤兒還原、碰撞重映射、重複加入、儲存失敗、依賴與新容量檢查。");

// npm test 後可用 node validate-custom-class-library.js --workspace-editors 驗證實際 IndexedDB 編輯流程。
if (process.argv.includes("--workspace-editors")) {
  verifyWorkspaceEditors().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

async function verifyWorkspaceEditors() {
  const http = require("node:http");
  const { once } = require("node:events");
  const { chromium } = require("playwright");
  require("./tools/regression-legal-notice");
  const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    const file = path.resolve(__dirname, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(__dirname + path.sep)) { response.writeHead(403).end(); return; }
    fs.readFile(file, (error, contents) => {
      if (error) { response.writeHead(404).end(); return; }
      response.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
      response.end(contents);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let browser;
  try {
    browser = await chromium.launch();
    const local = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await local.newPage();
    const peer = await local.newPage();
    await peer.setViewportSize({ width: 1280, height: 900 });
    const errors = [];
    for (const tab of [page, peer]) tab.on("pageerror", error => errors.push(error.message));
    const url = "http://127.0.0.1:" + server.address().port + "/?analytics=owner";
    const isolated = await browser.newPage();
    try {
      await isolated.goto(url);
      await isolated.locator("#workspace-home").waitFor();
      const result = await isolated.evaluate(async ({ owner, guard }) => {
        const bird = { ...guard, name: "星渡燕" };
        const other = { ...guard, id: "user-creature-private1", name: "#1", intro: "不相干的介紹" };
        const initial = await UserContent.replaceLibrary({ version: UserContent.VERSION, creatures: [bird, other] });
        const before = await Twd20Data.readLibrary();
        const star = { n: 1, name: "星", expr: "{星距}+1" };
        owner.tableSeq = 1;
        owner.table = [{ n: 1, label: "星距", kind: "number", values: [{ level: 1, value: 2 }] }];
        owner.features[0].text = "距離〔星〕，召來{星渡燕}。";
        const oversized = await UserContent.saveClass({ ...owner, formulaSeq: 2, formulas: [
          star, { n: 2, name: "光", expr: Array(30).fill("〔星〕").join("+") }
        ] });
        const after = await Twd20Data.readLibrary();
        const saved = await UserContent.saveClass({ ...owner, formulaSeq: 1, formulas: [star] });
        const { value } = await Twd20Data.readLibrary();
        const role = { class: owner.id, level: "3" };
        return [initial.ok, oversized.reason, before.revision === after.revision, saved.ok,
          UserContent.inspectLibrary(value).status, value.classes[0].formulas[0].expr,
          UserContent.getShareState(role).creatures.map(item => item.name),
          UserContent.getBackupDependencies(role).creatures.map(item => item.name)];
      }, { owner: record, guard: makeSummonLibrary().creatures[0] });
      assert.deepEqual(result, [true, "invalid", true, true, "ok", "{#1}+1", ["星渡燕"], ["星渡燕"]]);
    } finally {
      await isolated.close();
    }
    await Promise.all([page.goto(url), peer.goto(url)]);
    await Promise.all([page.locator("#workspace-home").waitFor(), peer.locator("#workspace-home").waitFor()]);
    const button = (name, surface = page) => surface.getByRole("button", { name, exact: true });
    await button("自創房規資料庫").click();
    const guide = page.locator(".user-library-storage");
    await guide.getByText("備份與分享房規", { exact: true }).click();
    await guide.getByText("你的房規存在目前使用的瀏覽器裡。清除瀏覽資料前，記得先備份。", { exact: true }).waitFor();
    assert.deepEqual(await guide.locator("dt, dd").allTextContents(), [
      "備份全部房規", "到選角頁面按「匯出 JSON」，再選「自創房規資料庫」。",
      "換裝置或改用離線版", "在新裝置或離線版打開「自創房規資料庫」，按「從檔案加入房規」，選擇 JSON 備份或朋友分享的房規檔。原有房規會保留，角色卡也不會被取代。",
      "分享角色卡", "角色連結只附上這個角色用到的房規。"
    ]);
    await guide.getByText(/已用空間\s+0／16 MiB/u).waitFor();
    for (const [width, height] of [[1280, 900], [320, 568], [390, 844]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await guide.evaluate(node => node.scrollWidth <= node.clientWidth), `房規說明在 ${width}px 應完整換行`);
    }
    await button("＋新增自創專長").click();
    const title = page.locator("#user-feat-name");
    await title.fill("跨頁房規測試專長");
    await page.locator("input[id^=user-feat-effect-name]").first().fill("精準記錄");
    await page.locator("textarea[id^=user-feat-effect-text]").first().fill("可以作為完整角色備份的依賴。");
    await button("儲存專長").click();
    await peer.waitForFunction(() => UserContent.getFeats().length === 1);
    const storedFeat = await page.evaluate(async () => (await Twd20Data.readLibrary()).value.feats[0]);
    assert.equal(storedFeat.name, "跨頁房規測試專長");
    assert.equal(await page.evaluate(() => localStorage.getItem("dnd.userContentLibrary.v1")), null);

    await button("編輯跨頁房規測試專長").click();
    await title.fill("失敗保留原稿");
    await page.evaluate(() => {
      const nativePut = IDBObjectStore.prototype.put;
      window.restorePut = () => { IDBObjectStore.prototype.put = nativePut; };
      IDBObjectStore.prototype.put = function injectedFailure(...args) {
        if (this.name === "works") throw new DOMException("故障注入", "QuotaExceededError");
        return nativePut.apply(this, args);
      };
    });
    await button("儲存專長").click();
    await page.getByText(/原設定已保留/).waitFor();
    assert.equal(await title.inputValue(), "失敗保留原稿");
    assert.equal(await peer.evaluate(async () => (await Twd20Data.readLibrary()).value.feats[0].name), storedFeat.name);
    await page.evaluate(() => restorePut());
    await button("儲存專長").click();
    await peer.waitForFunction(() => UserContent.getFeats()[0]?.name === "失敗保留原稿");

    await page.evaluate(async id => {
      await WorkspaceCharacters.create({ __saveVersion: 8, characterName: "房規影響驗收角色",
        class: "fighter", level: "4", "feat-choice-fighter-level-4": id });
    }, storedFeat.id);
    const requestRemoval = async () => {
      await button("編輯失敗保留原稿").click();
      await button("刪除這個專長").click();
      await button("刪除", page.getByRole("alertdialog")).click();
      const impact = page.getByRole("alertdialog", { name: "移除「失敗保留原稿」？", exact: true });
      await impact.getByText("房規影響驗收角色", { exact: true }).waitFor();
      return impact;
    };
    await button("取消", await requestRemoval()).click();
    assert.equal(await peer.evaluate(async () => (await Twd20Data.readLibrary()).value.feats.length), 1);
    await button("移除作品", await requestRemoval()).click();
    await peer.waitForFunction(() => UserContent.getFeats().length === 0);
    assert.equal(await peer.evaluate(async () => (await WorkspaceCharacters.list())[0].state["feat-choice-fighter-level-4"]), storedFeat.id);
    const { gotoWorkspaceSheet, clickMenuEntry } = require("./tools/regression-workspace");
    await gotoWorkspaceSheet(page, url);
    await clickMenuEntry(page, "#user-library-btn");
    await page.getByLabel("房規類型", { exact: true }).selectOption("items");
    await button("＋新增自創物品").click();
    await button("武器").click();
    await button("儲存物品").click();
    assert.equal(await page.locator("#user-item-name-message").innerText(), "請填寫物品名稱。");
    await page.locator("#user-item-name").fill("巡橋短刃");
    await button("儲存物品").click();
    await page.getByText("已儲存「巡橋短刃」", { exact: true }).waitFor();
    await button("加入目前角色的物品欄…").click();
    assert.equal(await page.getByRole("radio", { name: /巡橋短刃/ }).isChecked(), true);
    await button("加入").click();
    await page.waitForFunction(() => document.activeElement?.id === "mainHand");
    await page.locator("#mainHand").selectOption("巡橋短刃(自訂)");
    await clickMenuEntry(page, "#user-library-btn");
    await page.getByRole("searchbox", { name: "搜尋房規" }).fill("巡橋");
    await page.getByText(/目前角色：物品欄 1 件.*裝備於主手/).waitFor();
    await button("編輯巡橋短刃").click();
    await page.locator("#user-item-name").fill("取消的改名");
    await button("取消").click();
    await button("放棄修改").click();
    assert.equal(await page.getByRole("searchbox").inputValue(), "巡橋");
    await button("編輯巡橋短刃").waitFor();
    await page.getByRole("searchbox").fill("");
    await button("＋新增自創專長").click();
    await page.locator("#user-feat-name").fill("守夜人的耳力");
    await button("編寫玩家閱讀的規則").click();
    const rules = page.getByRole("region", { name: "專長說明" });
    await rules.getByLabel("小標題（必填）").fill("守夜");
    await rules.getByRole("textbox", { name: "說明內容（必填）", exact: true }).fill("測試內文寫著先攻 +7。");
    await button("設定自動套用的效果").click();
    const grants = page.getByRole("group", { name: "自動套用的效果（選填）", exact: true });
    assert.equal(await grants.evaluate(el => el.closest("details") === document.activeElement && el.closest("details").open), true);
    await grants.locator("#user-feat-grant-add").selectOption({ label: "先攻加值" });
    await grants.getByRole("combobox", { name: "先攻加值", exact: true }).selectOption({ label: "+2" });
    await grants.getByLabel("在角色卡顯示效果摘要").uncheck();
    await button("儲存專長").click();
    await page.getByText("已儲存「守夜人的耳力」", { exact: true }).waitFor();
    await button("到角色卡查看專長欄").click();
    await page.waitForFunction(() => document.activeElement?.id === "feat-management-section");
    await page.locator("#dex").fill("10");
    await page.locator("#dex").blur();
    const featChoice = page.locator("#derived-feat-fighter-level-4");
    const feat = await featChoice.locator("option").filter({ hasText: "守夜人的耳力" }).getAttribute("value");
    await featChoice.selectOption(feat);
    await page.getByText(/守夜：測試內文寫著先攻 \+7。/).first().waitFor();
    assert.equal(await page.locator("#initiative-input").inputValue(), "+2");
    assert.deepEqual(errors, []);
    console.log("自創專長：玩家讀到說明內容，隱藏效果摘要後先攻仍採用設定的 +2。");
    console.log("自創武器：必填提示、儲存回饋、從庫加入指定武器、主手裝備、搜尋與取消修改通過。");
    console.log("房規庫瀏覽器：新增、另一分頁同步、交易失敗保留資料及草稿、重試、移除影響與取消均通過。");
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
}
