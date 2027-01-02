"use strict";

const assert = require("node:assert/strict");
const { makeWorkspaceLibrary, makeSummonLibrary } = require("./workspace-library-fixture");

// 沿用 validate-custom-class-library.js 的網站 VM 與已掛載的非空內容庫。
// inside 把 JSON 轉入該環境，own 取回可用 strict 斷言比對的資料。
function verifyUserValidation({ api, inside, own, readStored }) {
  const stored = readStored();
  assert.ok(stored);
  const mounted = own(api.getLibrary());
  assert.ok(api.KINDS.some(kind => mounted[kind].length > 0), "拒絕匯入前須有已掛載的作品");
  assert.deepEqual(own(api.inspectLibrarySnapshot(stored)), { status: "ok", library: mounted });
  const unchanged = label => {
    assert.equal(readStored(), stored, label + " 不應改寫存檔");
    assert.deepEqual(own(api.getLibrary()), mounted, label + " 不應更動已掛載作品");
  };

  // 共用容量樣本各取一筆。預期值以原始作品為準，讓某類作品或欄位消失時能定位。
  const sample = makeWorkspaceLibrary();
  const kinds = Object.keys(sample).filter(key => Array.isArray(sample[key]));
  assert.deepEqual(new Set(api.KINDS), new Set(kinds), "樣本與公開作品種類必須一致");
  const works = { version: sample.version };
  for (const kind of kinds) works[kind] = [sample[kind][0]];
  const [feat] = works.feats;
  feat.choices = [{ id: "g0001", label: "棲地", kind: "list", count: 1, items: ["海岸", "森林"] }];
  feat.effects[0].future = { tags: ["尚未支援"] };
  // 舊背景仍可讀取到原有額度，不受新編輯器較小的輸入上限影響。
  works.backgrounds[0].intro = "文".repeat(2000);
  works.backgrounds[0].equipmentA = "物".repeat(500);
  const legacy = { ...works, feats: [{ ...feat, name: " " + feat.name + " ",
    proficiencies: { skills: 1, tools: 1 }, grants: { skills: { choose: 2 } } }] };
  const expected = { ...works, version: api.VERSION,
    feats: [{ ...feat, grants: { skills: { choose: 2 }, tools: 1 } }] };
  const input = inside(legacy);
  const inspected = api.inspectLibrary(input);
  assert.equal(inspected.status, "ok");
  assert.deepEqual(own(inspected.library), expected, "舊熟練轉為給予，同欄位採用較新設定並保留其他作品");
  assert.deepEqual(own(api.normalizeLibrary(inspected.library)), expected, "正規化後再次讀取不改變作品");
  assert.deepEqual(own(api.inspectLibrarySnapshot(JSON.stringify(legacy)).library), expected, "舊字串快照與物件讀取結果一致");
  const plan = api.planMerge(null, input);
  assert.equal(plan.ok, true);
  assert.deepEqual(own(plan.library), expected);
  inspected.library.feats[0].effects[0].future.tags.push("測試修改");
  plan.library.backgrounds[0].feat.id = "user-feat-edited01";
  assert.deepEqual(own(input), legacy, "正規化與預演都產生獨立複本");
  unchanged("預演");

  function reject(value, label, reason = "invalid") {
    const candidate = inside(value);
    const result = api.inspectLibrary(candidate);
    assert.equal(result.status, reason, label);
    assert.equal(result.library, null, label);
    assert.equal(api.normalizeLibrary(candidate), null, label);
    for (const result of [api.checkMerge(candidate), api.mergeLibrary(candidate)]) {
      assert.equal(result.ok, false, label);
      assert.equal(result.reason, reason, label);
    }
    assert.equal(api.replaceLibrary(candidate).ok, false, label);
    assert.deepEqual(own(candidate), value, label + " 不應修改來源");
    unchanged(label);
    return own(result);
  }

  const classWithSlot = feat => ({ version: api.VERSION, classes: [{ ...works.classes[0],
    features: [{ n: 1, level: 4, name: "屬性值提升", text: "選擇一個專長。", feat }] }] });
  for (const types of ["general", "origin", ["origin", "general"], ["style", "epic"]]) {
    const data = classWithSlot(types);
    assert.deepEqual(own(api.inspectLibrarySnapshot(JSON.stringify(data)).library.classes), data.classes);
  }
  for (const invalid of [[], ["general", "general"], ["origin", "level"], ["general", null], "orig"]) {
    reject(classWithSlot(invalid), "自創職業的專長格須指定有效且不重複的類別");
  }

  // 公式只在有情境時求值。預演、重讀和匯出一律保留作者的公式與骰式。
  const summon = makeSummonLibrary();
  const [guard] = summon.creatures;
  const preview = api.planMerge(null, inside(summon));
  assert.equal(preview.ok, true);
  assert.equal(preview.library.version, api.VERSION);
  assert.deepEqual(own(preview.library.creatures), [guard]);
  assert.deepEqual(own(api.inspectLibrarySnapshot(JSON.stringify(preview.library)).library), own(preview.library));
  const sameName = structuredClone(summon);
  sameName.creatures[0].ac = 11;
  const summonCollision = api.planMerge(inside(sameName), inside(summon));
  assert.equal(summonCollision.ok, true);
  assert.equal(summonCollision.library.spells.length, 2);
  assert.equal(summonCollision.library.spells[0].description, sameName.spells[0].description);
  assert.equal(summonCollision.library.spells[1].description, summon.spells[0].description.replace("{霧中守衛}", "{霧中守衛(2)}"));
  assert.equal(summonCollision.library.creatures[1].ac, guard.ac);
  const repeatedSummon = api.planMerge(summonCollision.library, inside(summon));
  assert.equal(repeatedSummon.ok, true);
  assert.equal(repeatedSummon.skipped, 2, "重複加入已改名的召喚物及法術時，連結仍有效且不再新增副本");
  const values = inside({ 法術環階: 5, 法術命中: 7, 法術DC: 15, 熟練: 3 });
  for (const [formula, value] of [[guard.ac, 16], [guard.hp.value, 50], ["{法術環階}/2", 2], ["３＋２×（｛法術環階｝－１）", 11],
    ["{法術環階}/2*2", 5], ["(2-{法術環階})/2", -2], ["{法術命中}+{熟練}", 10], ["{法術DC}", 15]]) {
    const result = api.parseCreatureFormula(formula, values);
    assert.equal(result.ok, true, formula);
    assert.equal(result.value, value, formula);
  }
  for (const level of [null, -1, 10, 1.5]) {
    assert.equal(api.parseCreatureFormula(guard.ac, inside({ 法術環階: level })).value, null, "缺少或無效環階不當作 0");
  }
  assert.equal(api.resolveCreatureNumber(guard.ac, "ac", inside({ 法術環階: 0 })), 11, "戲法環階為 0");
  assert.equal(api.resolveCreatureNumber("30+{法術環階}", "ac", values), null, "公式超出欄位範圍不可當有效 AC");
  assert.equal(api.resolveCreatureNumber("30+{法術環階}", "hp", values), 35);
  assert.equal(api.resolveCreatureNumber("{法術環階}/2", "count", inside({ 法術環階: 1 })), null);
  assert.equal(api.substituteUserText("{法術環階}d8", values, api.castingContext), "5d8");
  assert.equal(api.substituteUserText("{法術環階}d8", values), "{法術環階}d8", "一般作品保留原有的同名填空");
  const namedFeat = { ...feat, choices: [{ ...feat.choices[0], label: "法術環階" }] };
  assert.equal(api.inspectLibrary(inside({ version: 10, feats: [namedFeat] })).status, "ok", "同名選項仍可匯入");
  const dice = api.parseCreatureDice("{法術環階}d6+{熟練}");
  assert.equal(dice.ok, true);
  assert.equal(api.resolveDiceTemplate(dice.terms, values).expression, "5d6+3");
  assert.equal(api.resolveDiceTemplate(dice.terms, inside({ 熟練: 3 })).reason, "missing");
  const mixedDice = api.resolveDiceTemplate(api.parseCreatureDice("1d8+{法術環階}d6-{熟練}").terms, values);
  assert.deepEqual([mixedDice.expression, mixedDice.average], ["1d8+5d6-3", 19], "加總各組後才向下取整");
  for (const hp of [{ value: 40 }, { dice: "{法術環階}d8+{熟練}" }, { dice: "99d20+999" }]) {
    assert.deepEqual(own(api.normalizeCreature(inside({ ...guard, hp }))).hp, hp, "固定 HP、新舊骰式皆可重讀");
  }
  for (const fixed of [0, 999, "2*{法術環階}"]) {
    const card = structuredClone(guard);
    card.actions[1].hit = [{ fixed, type: "cold" }];
    card.actions[2].save.failure = [{ fixed, type: "cold" }];
    assert.deepEqual(own(api.normalizeCreature(inside(card))), card, "固定傷害可用在攻擊與豁免");
  }
  unchanged("召喚物預演");
  const rejectGuard = (change, label) => {
    const invalid = structuredClone(summon);
    change(invalid.creatures[0]);
    reject(invalid, label);
  };
  for (const ac of ["{法術環階}+alert(1)", "{constructor}", "{__proto__}", "{未知}", "1d8+{熟練}", "{熟練}**2",
    "{法術環階}/0", "{法術環階}/{熟練}", "{熟練}+10000", "(".repeat(9) + "{熟練}" + ")".repeat(9),
    "{熟練}" + "+1".repeat(40), ["{熟練}"]]) {
    rejectGuard(card => { card.ac = ac; }, "拒絕無效公式 " + ac);
  }
  for (const hp of [{ value: 0 }, { value: 10000 }, { value: 30, dice: "1d8" }, { dice: "{熟練}d7" }]) {
    rejectGuard(card => { card.hp = hp; }, "拒絕無效 HP " + JSON.stringify(hp));
  }
  rejectGuard(card => { card.actions[0].multiattack[0].count = "{法術環階}/"; }, "多重攻擊公式不完整");
  for (const amount of [{}, { fixed: -1 }, { fixed: 1000 }, { fixed: "2*{未知}" }, { fixed: 5, dice: "1d6" }]) {
    rejectGuard(card => { card.actions[1].hit = [{ ...amount, type: "cold" }]; }, "拒絕無效傷害 " + JSON.stringify(amount));
  }
  rejectGuard(card => { card.actions[1].hit[0].dice = "{法術命中}d6+{法術命中}d6+{法術命中}d6+{法術命中}d6"; }, "超過 100 顆骰");
  rejectGuard(card => { card.actions[2].save.dc = "{法術DC}.valueOf()"; }, "豁免 DC 不能執行程式");

  // 同一份選擇能同時限制某個能力、個別動作與不同等級的法術。
  const set = { mode: "single", changeOn: "levelUp", itemSeq: 4, sheet: true, sheetLabel: "流派",
    items: [1, 2, 3, 4].map(n => ({ n, name: "選項" + n, text: "效果" + n })) };
  const condition = { feature: 1, options: [2, 4] };
  const spell = { n: 1, spell: "misty-step", use: "prepared", modeCondition: condition };
  const modes = { version: api.VERSION, classes: [{ ...works.classes[0], features: [
    { n: 1, level: 1, name: "流派", text: "選擇流派", optionSet: set, spellSeq: 24,
      spells: Array.from({ length: 24 }, (_, index) => ({ ...spell, n: index + 1 })) },
    { n: 2, level: 3, name: "分支", text: "分支效果", modeCondition: condition, actionSeq: 1,
      actions: [{ n: 1, mode: "action", label: "施展", level: 3, modeCondition: condition }] }
  ] }] };
  const original = inside(modes);
  const normalized = api.normalizeLibrary(original);
  assert.deepEqual(own(normalized.classes), modes.classes);
  normalized.classes[0].features[1].modeCondition.options.pop();
  assert.deepEqual(own(original), modes, "預演不與匯入資料共用條件陣列");
  function rejectMode(change, label) {
    const invalid = structuredClone(modes);
    change(...invalid.classes[0].features);
    reject(invalid, label);
  }

  // 提示共用同一套單選與狀態來源。低等級能力可依較晚才取得的狀態切換，但不能提前取用選項。
  const hinted = structuredClone(modes);
  const [source, target] = hinted.classes[0].features;
  const state = hinted.classes[0].id + "-f2";
  target.state = { label: "合流" };
  source.summary = "一般摘要";
  source.hints = [
    { panels: ["overview", "weapons"], group: "defense", text: "選定的流派", modeCondition: condition, unless: state, future: { note: "保留" } },
    { panels: ["spells"], while: state }
  ];
  const checked = api.inspectLibrary(inside(hinted));
  assert.equal(checked.status, "ok");
  assert.deepEqual(own(checked.library.classes), hinted.classes);
  assert.deepEqual(own(api.normalizeLibrary(checked.library)), own(checked.library));
  const collision = api.planMerge(inside(modes), inside(hinted));
  assert.equal(collision.ok, true);
  const copy = collision.library.classes[1];
  assert.notEqual(copy.id, hinted.classes[0].id);
  assert.deepEqual(own(copy.features[0].hints), [
    { ...source.hints[0], unless: copy.id + "-f2" }, { ...source.hints[1], while: copy.id + "-f2" }
  ]);
  assert.equal(api.planMerge(collision.library, inside(hinted)).library.classes.length, 2, "再匯入不新增相同副本");
  const single = { panels: ["overview"] };
  const legacyHint = structuredClone(modes);
  legacyHint.version = 9;
  legacyHint.classes[0].features[0].hint = single;
  assert.deepEqual(own(api.inspectLibrary(inside(legacyHint)).library.classes), legacyHint.classes);
  // 9 版的同名額外欄位可能與新版不相容。只搬動出錯的那一項，單筆舊設定照常顯示。
  const oldHint = (fields, rest = {}) => ({ version: 9, feats: [{ id: feat.id, name: "潮間帶", type: "origin",
    effects: [{ name: "觀潮", text: "辨認潮向。", ...fields }, { name: "聽潮", text: "聆聽。", ...rest }] }] });
  const readable = { hints: [{ ...single, unless: "barbarian-rage" }, { ...single, text: "狂暴時", while: "barbarian-rage" }] };
  const longText = "字".repeat(121);
  const mixed = oldHint({ hint: { ...single, text: longText, TEXT: "先前的值", unless: "未知", group: "defense" }, hints: [] }, readable);
  const raw = inside(mixed);
  const restored = api.inspectLibrary(raw);
  assert.equal(restored.status, "ok");
  assert.deepEqual(own(restored.library.feats[0].effects[0]), { name: "觀潮", text: "辨認潮向。",
    hint: { ...single, Text: longText, TEXT: "先前的值", UNLESS: "未知", group: "defense" }, HINTS: [] });
  assert.deepEqual(own(restored.library.feats[0].effects[1].hints), readable.hints);
  assert.deepEqual(own(raw), mixed);
  assert.deepEqual(own(api.normalizeLibrary(restored.library)), own(restored.library));
  assert.deepEqual(own(api.planMerge(null, raw).library), own(restored.library));
  reject({ ...mixed, version: api.VERSION }, "新版不套用舊提示的相容處理");
  const brokenMode = { feature: 42, options: [7] };
  const oldModes = oldHint({ hint: { ...single, modeCondition: brokenMode } }, { hints: { note: "舊註記" } });
  oldModes.items = [{ ...works.items[0], hint: { ...single, while: "未知" } }];
  const migrated = own(api.inspectLibrary(inside(oldModes)).library);
  assert.deepEqual(migrated.feats[0].effects[0].hint, { ...single, MODECONDITION: brokenMode });
  assert.deepEqual(migrated.feats[0].effects[1].HINTS, { note: "舊註記" });
  assert.deepEqual(migrated.items[0].hint, { ...single, WHILE: "未知" });
  const unsupported = { version: 9,
    subclasses: [{ id: works.subclasses[0].id, class: "fighter", name: "潮衛", shortName: "潮衛", featureSeq: 2,
      features: [{ n: 1, level: 3, name: "看潮", text: "觀察。" }, { n: 2, level: 3, name: "", text: "補充。", hints: [single] }] }],
    classOptions: [{ id: works.classOptions[0].id, kind: "metamagic", name: "潮音", text: "共鳴。", cost: 1, hints: [single] }] };
  const inactive = own(api.inspectLibrary(inside(unsupported)).library);
  for (const row of [inactive.subclasses[0].features[1], inactive.classOptions[0]]) {
    assert.deepEqual(row.HINTS, [single]);
    assert.equal(row.hint, undefined);
    assert.equal(row.hints, undefined);
  }
  const full = "字".repeat(8000 - JSON.stringify({ text: "" }).length);
  assert.equal(api.inspectLibrary(inside(oldHint({ hint: { ...single, text: full } }))).status, "ok");
  reject(oldHint({ hint: { ...single, text: full + "字" } }), "舊提示額外欄位不得超額");
  reject(oldHint({ hints: { constructor: {} } }), "舊提示不得藏危險鍵");
  reject(oldHint({ hint: { ...single, while: "未知", unless: "未知" } }), "專長的 while 在舊版也須有效");
  reject(oldHint({ hint: { panels: [], text: longText } }), "舊提示仍須指定頁面");
  const otherError = reject(oldHint({ hints: [] }, { name: "" }), "提示以外的無效欄位照常拒絕");
  assert.deepEqual(otherError.issues.map(issue => issue.field), ["effects[1].name"]);
  for (const hints of [[], null, {}, [null], Array(9).fill(single), [{ panels: [] }], [{ panels: ["overview", "overview"] }],
    [{ panels: ["actions"] }], [{ ...single, group: "x" }], [{ ...single, text: " " }], [{ ...single, text: "字".repeat(121) }],
    [{ ...single, unless: "missing" }], [{ ...single, while: state, unless: state }], [{ ...single, future: "x".repeat(8100) }],
    ...[null, { feature: 1, options: [] }, { feature: 1, options: [4, 4] }, { feature: 1, options: [5] },
      { feature: 2, options: [1] }].map(modeCondition => [{ ...single, modeCondition }])]) {
    const bad = structuredClone(hinted);
    bad.classes[0].features[0].hints = hints;
    reject(bad, "無效的提示 " + JSON.stringify(hints).slice(0, 120));
  }
  rejectMode(first => { first.hint = single; first.hints = [single]; }, "不混用單筆與多筆");
  rejectMode((first, other) => {
    other.optionSet = set;
    delete other.modeCondition;
    first.hint = { ...single, level: 20, modeCondition: { feature: other.n, options: [1] } };
  }, "提示不能靠未知等級欄位越級取用選項");
  const allHints = structuredClone(works);
  allHints.version = api.VERSION;
  const targets = [allHints.items[0], allHints.classOptions[0], allHints.optionLibraries[0].options[0]];
  for (const item of targets) {
    item.hints = [{ ...single, unless: "barbarian-rage" }, { panels: ["skills"], text: "提示", while: "barbarian-rage" }];
    assert.equal(api.inspectLibrary(inside(allHints)).status, "ok");
    item.hints[0].modeCondition = condition;
    reject(allHints, "沒有單選來源不可設定提示的選項條件");
    delete item.hints[0].modeCondition;
  }
  const race = allHints.races[0];
  const talent = allHints.feats[0];
  race.traits[0].optionSet = set;
  talent.optionSet = set;
  for (const item of [race.traits[1], talent.effects[0]]) {
    item.hints = [{ ...single, modeCondition: condition }, { panels: ["skills"], text: "提示" }];
    assert.equal(api.inspectLibrary(inside(allHints)).status, "ok");
    item.hints[0].modeCondition = { feature: 1, options: [5] };
    reject(allHints, "特質與專長效果都須檢查選項序號");
    item.hints[0].modeCondition = condition;
  }
  // 專長與特質以自己的狀態 ID 成對切換。重新編號只改副本內的引用。
  const pair = id => [{ ...single, unless: id }, { ...single, while: id }];
  const custom = { version: api.VERSION,
    feats: [{ ...talent, state: { label: "滿潮" }, effects: [{ name: "觀潮", text: "辨認潮向。", hints: pair(talent.id) }] }],
    races: [{ ...race, traits: [{ ...race.traits[0], state: { label: "滿潮" }, hints: pair(race.id + "-t1") }] }]
  };
  const merged = api.planMerge(inside(works), inside(custom));
  assert.equal(merged.ok, true);
  const [, addedFeat] = merged.library.feats;
  const [, addedRace] = merged.library.races;
  assert.notEqual(addedFeat.id, talent.id);
  assert.notEqual(addedRace.id, race.id);
  assert.deepEqual(own(addedFeat.effects[0].hints), pair(addedFeat.id));
  assert.deepEqual(own(addedRace.traits[0].hints), pair(addedRace.id + "-t1"));
  assert.deepEqual(own(api.planMerge(merged.library, inside(custom)).added), []);
  unchanged("提示預演");

  // 升級只改當前按鈕的部分欄位，不重編序號。未來欄位仍須通過整庫與匯入預演。
  const leveled = structuredClone(modes);
  const feature = leveled.classes[0].features[1];
  feature.resource = { uses: { kind: "fixed", count: 4 }, recover: { short: 0 }, pool: true };
  const stages = [{ level: 5, text: "追加效果", append: true, cost: 99, future: { value: 3 } },
    { level: 11, label: "強化施展", dice: "2d8+{職業等級}" }];
  Object.assign(feature.actions[0], { use: { from: "self" }, upgrades: stages.slice().reverse() });
  const upgraded = api.planMerge(null, inside(leveled));
  assert.equal(upgraded.ok, true);
  assert.deepEqual(own(upgraded.library.classes[0].features[1].actions[0]), { ...feature.actions[0], upgrades: stages });
  unchanged("按鈕強化預演");
  for (const rows of [[], [null], [{ level: 5 }], [{ level: 3, label: "太早" }], [{ level: 21, cost: 1 }],
    [stages[0], stages[0]], [{ level: 5, cost: 0 }], [{ level: 5, cost: 100 }], [{ level: 5, append: true }],
    [{ level: 5, dice: "2d777" }], [{ level: 5, text: " " }], [{ level: 5, text: "說明", append: "false" }]]) {
    const bad = structuredClone(leveled);
    bad.classes[0].features[1].actions[0].upgrades = rows;
    reject(bad, "無效的按鈕強化 " + JSON.stringify(rows));
  }
  delete feature.resource.pool;
  reject(leveled, "次數資源不能設定點數消耗");
  delete feature.actions[0].use;
  reject(leveled, "沒有使用資源的按鈕不能設定點數消耗");
  rejectMode((_, second) => { second.actions[0].upgrades = [{ level: 6, dice: "1d6", extra: "x".repeat(8100) }]; }, "升級的未知欄位計入預算");
  rejectMode(source => { source.modeCondition = condition; }, "能力不可依自己的選項生效");
  rejectMode(source => { source.spells[0].modeCondition = { feature: 2, options: [1] }; }, "不可連動未取得的能力");
  rejectMode((source, target) => { target.modeCondition = { feature: 1, options: [] }; }, "不能指定空條件");
  rejectMode((source, target) => { target.actions[0].modeCondition = { feature: 1, options: [5] }; }, "動作引用不存在的選項");
  rejectMode(source => { source.optionSet.sheet = 1; }, "捷徑顯示設定需為布林值");
  rejectMode(source => { source.optionSet.sheetLabel = "字".repeat(17); }, "自訂捷徑欄名過長");
  rejectMode(source => { source.spells.push({ ...spell, n: 25 }); source.spellSeq++; }, "連動法術最多 24 列");
  rejectMode(source => { source.spells.forEach(row => delete row.modeCondition); }, "普通能力仍限制 10 列法術");

  for (const kind of kinds) {
    const [work] = works[kind];
    const name = kind === "spells" ? "nameZh" : "name";
    const renamed = { ...work, [name]: "另一件" };
    assert.equal(api.inspectLibrary(inside({ ...works, [kind]: [renamed] })).status, "ok", kind + " 改名後仍是有效作品");
    const id = kind === "spells" ? "spellId" : "id";
    const duplicate = reject({ ...works, [kind]: [work, renamed] }, kind + " 異名同 ID 仍拒絕整庫");
    assert.equal(duplicate.path, kind + "[1]");
    assert.equal(duplicate.issues[0].field, id);
    assert.match(duplicate.issues[0].message, /重複/u);
    for (const field of [id, name]) {
      const invalid = { ...work };
      delete invalid[field];
      const problem = reject({ ...works, [kind]: [invalid] }, kind + " 缺少 " + field);
      assert.equal(problem.path, kind + "[0]");
      assert.equal(problem.issues[0].field, field, kind);
    }
    const list = reject({ ...works, [kind]: work }, kind + " 必須為陣列");
    assert.equal(list.path, kind);
    assert.match(list.issues[0].message, /陣列/u);
  }
  const broken = { id: "not-a-work", name: "水紋", classId: works.classes[0].id, source: "舊備註",
    features: works.classes[0].subclassLevels.map(level => ({ level, name: "觀測", nameEn: "Look", text: "說明" })) };
  const pack = { version: api.VERSION, classes: works.classes, subclasses: [broken] };
  const report = reject(pack, "子職基本欄位錯誤一次列出");
  assert.equal(report.path, "subclasses[0]");
  assert.deepEqual(report.issues.map(issue => issue.field),
    ["id", "class", "shortName", "featureSeq", ...broken.features.map((_, index) => `features[${index}].n`)]);
  const repaired = { ...broken, id: "user-sc-ripple01", class: broken.classId, shortName: "紋", featureSeq: broken.features.length,
    features: broken.features.map((item, index) => ({ ...item, n: index + 1 })) };
  assert.deepEqual(own(api.inspectLibrary(inside({ ...pack, subclasses: [repaired] })).library.subclasses), [repaired],
    "通過驗證的額外欄位仍照常保留");
  const badFeatures = repaired.features.map((row, i) => i === 1 ? { ...row, level: 0, n: 1, text: "" } : row);
  const rows = reject({ ...pack, subclasses: [{ ...repaired, features: badFeatures }] }, "同列多個問題");
  assert.deepEqual(rows.issues.map(issue => issue.field), ["features[1].n", "features[1].level", "features[1].text"]);
  const [background] = works.backgrounds;
  for (const key of ["intro", "equipmentA"]) {
    reject({ ...works, backgrounds: [{ ...background, [key]: background[key] + "字" }] }, "舊背景 " + key + " 超過可讀範圍");
  }
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const effect = { ...feat.effects[0], future: { [key]: "危險鍵" } };
    reject({ ...works, feats: [{ ...feat, effects: [effect] }] }, "未知欄位含 " + key);
  }
  reject({ ...works, version: api.VERSION + 1 }, "較新版本", "newer");

  // 尚未有內容庫與「讀不懂」是兩種情況，後者無論在預演哪一端都不能視為空庫。
  const empty = { version: api.VERSION, ...Object.fromEntries(kinds.map(kind => [kind, []])) };
  assert.deepEqual(own(api.inspectLibrarySnapshot(null)), { status: "ok", library: empty });
  for (const raw of ["", "{", "null", "[]", JSON.stringify({ version: "1" })]) {
    assert.deepEqual(own(api.inspectLibrarySnapshot(raw)), { status: "invalid", library: null });
    for (const pair of [[raw, input], [input, raw]]) {
      assert.equal(api.planMerge(...pair).reason, "invalid");
      assert.equal(api.compareLibraries(...pair), null);
    }
  }
  unchanged("快照檢查");
}

module.exports = { verifyUserValidation };
