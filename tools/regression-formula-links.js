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
module.exports = { verifyFormulaLinks };
