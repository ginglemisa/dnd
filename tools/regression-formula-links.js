"use strict";

const assert = require("node:assert/strict");

// 沿用房規庫的真實驗證、掛載與備份流程。fixture 編號互相碰撞時，公式仍按掛載來源解析。
function verifyFormulaLinks({ api, context, own, inside, inspect, replace, record, subclass, optionLibrary }) {
  const parent = { ...own(record), formulaSeq: 5, formulas: [
    { n: 1, name: "星力", expr: "{職業等級}+{智力}", shared: true },
    { n: 2, name: "星爆", expr: "ceil({職業等級}/4)d6+{智力}", shared: true },
    { n: 3, name: "星術", expr: "8+{熟練}+{智力}" },
    { n: 4, name: "護甲", expr: "{熟練}/2" },
    { n: 5, name: "花費", expr: "{本次消耗}d6" }
  ] };
  const feature = parent.features[0];
  feature.text = "上限〔星力〕，另加 +〔護甲〕。";
  feature.grants = { acBonus: { value: { formula: "〔護甲〕" } }, speedBonus: { value: { formula: "5*〔護甲〕" } } };
  const step = { check: { kind: "target-save", abilities: ["dex"], dcFormula: "〔星術〕" },
    effect: { kind: "damage", amountFormula: "〔星爆〕" }, onSuccess: "half" };
  feature.actions[0].resolution = [step];
  feature.actions[0].dice = "ceil({職業等級}/4)d6+{智力}";
  const child = { ...own(subclass), formulaSeq: 1, formulas: [{ n: 1, name: "護盾", expr: "〔主職・星力〕/2" }] };
  child.features[0].text = "〔護盾〕 點";
  child.features[0].actions[0].dice = "〔主職・星爆〕";
  const options = own(optionLibrary);
  options.options[0].text = "傷害〔主職・星爆〕";
  const data = { version: api.VERSION, classes: [parent], subclasses: [child], optionLibraries: [options] };
  const result = inspect(data);
  assert.equal(result.status, "ok", JSON.stringify(result.issues));
  const canonical = result.library;
  assert.equal(canonical.subclasses[0].formulas[0].expr, "〔主職・#1〕/2");
  assert.equal(canonical.optionLibraries[0].options[0].text, "傷害〔主職・#2〕");
  assert.deepEqual(inspect(canonical).library, canonical);
  const old = inspect({ version: 10, classes: [{ ...record, formulas: ["保留"], formulaSeq: "未啟用" }] });
  assert.equal(old.status, "ok");
  assert.deepEqual(old.library.classes[0].FORMULAS, ["保留"]);
  assert.equal(old.library.classes[0].formulas, undefined);
  const invalid = change => {
    const copy = own(canonical);
    change(copy.classes[0], copy.subclasses[0]);
    assert.equal(inspect(copy).status, "invalid");
  };
  invalid(work => { delete work.formulas[0].shared; });
  invalid(work => { work.formulas[3].expr = "{法術DC}"; });
  invalid(work => { work.formulas[3].expr = "〔花費〕"; });
  invalid(work => { work.features[0].actions[0].resolution[0].check.dcFormula = "〔星爆〕"; });
  invalid(work => { work.features[0].actions[0].resolution[0].effect.fixed = 2; });
  invalid(work => { work.features[0].actions[0].dice = "〔花費〕"; });
  const renamed = own(canonical);
  renamed.classes[0].formulas[0].name = "改名";
  renamed.classes[0].formulas.reverse();
  const collision = own(api.planMerge(inside(canonical), inside(renamed)));
  assert.equal(collision.ok, true);
  const incoming = collision.library.classes.find(work => work.id !== parent.id);
  assert.ok(incoming);
  const branch = collision.library.subclasses.find(work => work.class === incoming.id);
  assert.equal(branch.formulas[0].expr, "〔主職・#1〕/2");
  assert.equal(collision.library.optionLibraries.find(lib => lib.attach.id === branch.id).options[0].text, "傷害〔主職・#2〕");
  assert.equal(own(api.planMerge(inside(collision.library), inside(renamed))).added.length, 0);
  const saved = own(api.getLibrary());
  const classes = context.getCharacterClassEntries;
  try {
    verifyActionDice({ api, own, inside, inspect, replace, record, subclass });
    assert.equal(replace(renamed).ok, true);
    assert.equal(api.load(), "ok");
    assert.equal(api.decodeFormulaWork(inside(canonical.subclasses[0])).formulas[0].expr, "〔主職・改名〕/2");
    const values = { 職業等級: 11, 等級: 15, 熟練: 4, 智力: 4 };
    assert.equal(api.renderFormulaText(canonical.classes[0].features[0].text, parent.id, values), "上限15，另加 +2。");
    assert.equal(api.renderFormulaText("〔#1〕", child.id, values), "7");
    assert.equal(api.renderFormulaText("〔主職・#2〕", options.id, values), "3d6+4");
    const dice = api.parseDiceTemplate(feature.actions[0].dice, { work: parent.id });
    assert.equal(api.resolveDiceTemplate(dice.terms, values).expression, "3d6+4");
    const steps = canonical.classes[0].features[0].actions[0].resolution;
    const resolved = api.resolveFormulaSteps(steps, parent.id, values);
    assert.equal(resolved.steps[0].check.dc, 16);
    assert.equal(resolved.steps[0].effect.formula, "3d6+4");
    assert.equal(api.resolveFormulaSteps(steps, parent.id, { ...values, 智力: null }).ok, false);
    assert.equal(api.resolveFormulaSteps(steps, parent.id, { ...values, 智力: 100 }).ok, false);
    assert.equal(api.resolveFormulaSteps(steps, parent.id, {}, { snapshot: true }).ok, false);
    assert.equal(api.evaluateFormula("{法術攻擊}", parent.id, { 法術命中: 6 }, { snapshot: true }).value, 6);
    assert.equal(api.evaluateFormula("〔#5〕", parent.id, { 本次消耗: 3 }).value, "3d6");
    context.getCharacterClassEntries = () => [{ classId: parent.id, level: 11, subclassId: child.id }];
    const source = { source: { kind: "class", id: parent.id + "-f1" }, effects: canonical.classes[0].features[0].grants };
    for (const [key, value] of [["acBonus", 2], ["speedBonus", 10]]) {
      const bonuses = context.getActiveEffectBonusList(key, { proficiencyBonus: 4 }, [source, source]);
      assert.deepEqual(own(bonuses).map(row => row.value), [value]);
    }
    const character = inside({ class: parent.id, level: "11", subclass: child.id });
    assert.deepEqual(own(api.getBackupDependencies(character)).classes[0].formulas, renamed.classes[0].formulas);
    assert.deepEqual(own(api.getShareState(character)).classes[0].formulas, renamed.classes[0].formulas);
    const pending = own(renamed);
    pending.classes = [];
    assert.equal(inspect(pending).status, "ok");
    assert.equal(replace(pending).ok, true);
    assert.equal(api.evaluateFormula("〔#1〕", child.id, values).missing, true);
    assert.equal(replace(renamed).ok, true);
    assert.equal(api.evaluateFormula("〔#1〕", child.id, values).value, 7);
  } finally {
    context.getCharacterClassEntries = classes;
    assert.equal(replace(saved).ok, true);
  }
}

function verifyActionDice({ api, own, inside, inspect, replace, record, subclass }) {
  for (const [kind, value, dice, expression] of [
    ["die", "d6", "2{本次消耗}", "2d6"], ["number", 0, "{本次消耗}d6+1d4", "1d4"]
  ]) {
    const work = { ...own(record), tableSeq: 1, table: [{ n: 1, label: "本次消耗", kind, values: [{ level: 1, value }] }] };
    const feature = work.features[0];
    const action = feature.actions[0];
    action.dice = dice;
    action.upgrades = [{ level: 2, dice, note: "舊欄位" }];
    action.use.maxCost = "舊的額外欄位";
    const legacy = inspect({ version: 10, classes: [work] });
    assert.equal(legacy.status, "ok", JSON.stringify(legacy.issues));
    const stored = legacy.library.classes[0].features[0].actions[0];
    assert.equal(stored.use.MAXCOST, action.use.maxCost);
    assert.equal(stored.dice, dice);
    assert.deepEqual(stored.upgrades, action.upgrades);
    assert.deepEqual(inspect(legacy.library).library, legacy.library);
    const ctx = api.subclassNameContext(work.id, inside(work.table), 1);
    const parsed = api.parseDiceTemplate(stored.dice, ctx);
    assert.equal(parsed.ok, true);
    const result = api.resolveDiceTemplate(parsed.terms, ctx.values);
    assert.equal(result.expression, expression);
    assert.equal(result.skipped.length, kind === "number" ? 1 : 0);
    feature.resource.pool = true;
    work.formulaSeq = 2;
    work.formulas = [{ n: 1, name: "耗骰", expr: "{本次消耗}d6", shared: true },
      { n: 2, name: "表值", expr: "{#1}" }];
    action.use = { from: "self", maxCost: 3 };
    action.dice = "{本次消耗}d6";
    action.upgrades[0].dice = "〔#1〕+1";
    const data = { version: api.VERSION, classes: [work] };
    const current = inspect(data);
    assert.equal(current.status, "ok", JSON.stringify(current.issues));
    assert.deepEqual(current.library.classes[0].features[0].actions[0], action);
    assert.deepEqual(current.library.classes[0].formulas, work.formulas);
    assert.deepEqual(own(api.decodeFormulaWork(inside(current.library.classes[0]))).formulas, work.formulas);
    assert.equal(replace(current.library).ok, true);
    const rolled = api.parseDiceTemplate(action.dice, { ...ctx, work: work.id }, true);
    assert.equal(api.resolveDiceTemplate(rolled.terms, { 本次消耗: 3 }).expression, "3d6");
    const level = { 職業等級: 1 };
    const spent = { ...level, 本次消耗: 3 };
    assert.equal(api.evaluateFormula(action.dice, work.id, level).missing, true);
    assert.equal(api.evaluateFormula("〔#1〕", work.id, level).missing, true);
    assert.equal(api.evaluateFormula(action.upgrades[0].dice, work.id, spent).value, "3d6+1");
    assert.equal(api.evaluateFormula("〔#2〕", work.id, spent).value, kind === "number" ? 0 : "1d6");
    assert.equal(api.evaluateFormula("〔主職・#1〕", inside(subclass), spent).value, "3d6");
    assert.equal(api.evaluateFormula("〔主職・#1〕", inside(subclass), level).missing, true);
    action.use.maxCost = { formula: "{本次消耗}+1" };
    assert.equal(inspect(data).status, "invalid");
    action.use = { from: "self" };
    action.dice = "〔#1〕";
    assert.equal(inspect(data).status, "invalid", "固定消耗不能間接使用耗骰");
  }
  const parent = { ...own(record), formulaSeq: 1, formulas: [{ n: 1, name: "星爆", expr: "3d6", shared: true }] };
  const child = { ...own(subclass), formulaSeq: 1, formulas: [{ n: 1, name: "星光", expr: "〔主職・#1〕-1d4" }] };
  child.features[0].actions[0].dice = "〔#1〕";
  const full = { version: api.VERSION, classes: [parent], subclasses: [child] };
  assert.equal(replace(full).ok, true);
  assert.equal(replace({ ...full, classes: [] }).ok, true);
  assert.equal(api.evaluateFormula("〔#1〕", child.id).missing, true);
  assert.deepEqual(own(api.getLibrary()).subclasses[0].formulas, child.formulas);
  assert.equal(replace(full).ok, true);
  assert.equal(api.evaluateFormula("〔#1〕", child.id).value, "3d6-1d4");
  parent.formulas[0].expr = "3";
  assert.equal(inspect(full).status, "invalid");
}
module.exports = { verifyFormulaLinks };
