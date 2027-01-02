"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

// 不提供 window、DOM、擲骰器或亂數。編譯、試算及重複引用都不應有副作用。
const api = vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../user-content-formulas.js"), "utf8")
  + "\nUserFormulas", { Math: Object.freeze({ max: Math.max }) });
const plain = value => JSON.parse(JSON.stringify(value));
const values = { 職業等級: 11, 等級: 14, 智力: 4, 熟練: 4, 法術環階: 0 };
const names = Object.fromEntries(Object.keys(values).map(key => [key, {}]));
const work = { formulaSeq: 6, formulas: [
  { n: 1, name: "星力上限", expr: "{職業等級}+{智力}" },
  { n: 2, name: "星術DC", expr: "8+{熟練}+{智力}" },
  { n: 3, name: "護盾值", expr: "〔星力上限〕/2" },
  { n: 4, name: "星爆骰數", expr: "ceil({職業等級}/4)" },
  { n: 5, name: "星爆傷害", expr: "〔#4〕d6+{智力}" },
  { n: 6, name: "半等級", expr: "｛職業等級｝÷２" }
] };
function check(expr, value, options = {}) {
  assert.deepEqual(plain(api.evaluate(expr, { work, names, values, ...options })),
    { ok: true, kind: typeof value === "number" ? "number" : "dice", value }, expr);
}
function reject(expr, options = {}, error = /./u) {
  const result = api.evaluate(expr, { work, names, values, ...options });
  assert.equal(result.ok, false, expr);
  assert.match(result.error, error, expr);
  return result;
}

test("職業及角色等級分開，完整算式與每條具名公式各取整一次", () => {
  assert.equal(api.validate(work, { names }), "");
  for (const [expr, expected] of [
    ["〔星力上限〕", 15], ["〔星術DC〕", 16], ["〔護盾值〕", 7], ["〔星爆骰數〕", 3], ["〔星爆傷害〕", "3d6+4"],
    ["{職業等級}/2*2", 11], ["〔半等級〕*2", 10], ["{等級}-{職業等級}", 3], ["{法術環階}", 0],
    ["（－１．５）", -2], ["ceil(-1.5)", -1], ["floor(-5/2)", -3], ["29/100*100", 29],
    ["max(−２，min(８, ４×２+１), 3)", 8], ["2/(-3)", -1], ["10-2*3", 4], ["{熟練}/(2-4)", -2]
  ]) check(expr, expected);
});

test("骰式只產生規格，組合與重複引用各保留骰數和正負號", () => {
  check("〔星爆傷害〕+〔星爆傷害〕-1d4", "3d6+3d6-1d4+8");
  check("２ｄ６－（１Ｄ４＋｛智力｝）", "2d6-1d4-4");
  check("〔星爆傷害〕-〔星爆傷害〕", "3d6-3d6");
  check("1d6+11/2", "1d6+5");
  check("{武藝骰}+{智力}", "1d8+4", { values: { ...values, 武藝骰: { count: 1, sides: 8 } }, names: { ...names, 武藝骰: { kind: "dice" } } });
  check("100d3+999", "100d3+999");
  for (const expr of ["1d7", "0d6", "100d6+1d6", "(11/2)d4", "1d8-1000", "1-1d6", "2*1d8", "max(1d6,2)", "〔星爆傷害〕d6"]) reject(expr);
  reject("〔星爆傷害〕", { kind: "number", checkOnly: true, values: {} }, /數字/u);
  reject("〔護盾值〕", { kind: "dice" }, /骰式/u);
});

test("一次性算式與舊骰式按語法及動作消耗設定分流", () => {
  for (const expr of ["1d6+11/2", "1d6+(2+3)", "１ｄ６＋（２＋３）", "1d6+2.5×2", "1d6+5.9"]) {
    assert.equal(api.isFormulaDice(expr), true, expr);
    check(expr, "1d6+5");
  }
  for (const expr of ["1d6+{智力}", "2{本次消耗}", "{本次消耗}d6+1d4", "｛本次消耗｝ｄ６"]) {
    assert.equal(api.isFormulaDice(expr), false, expr);
  }
  assert.equal(api.isFormulaDice("{本次消耗}d6", true), true);
  assert.equal(api.isFormulaDice("｛ 本次消耗 ｝ｄ６", true), true);
  assert.equal(api.isFormulaDice("{智力}d6+1d4", true), false);
});

test("暫缺的來源可能提供正骰組，仍檢查獨立的語法、型別和常數錯誤", () => {
  const parent = { formulaSeq: 1, formulas: [{ n: 1, name: "星爆", shared: true, expr: "3d6" }] };
  const child = { formulaSeq: 2, formulas: [{ n: 1, name: "借骰", expr: "〔主職・#1〕" },
    { n: 2, name: "抵消", expr: "〔#1〕-1d4" }] };
  const pending = { work: child, allowParent: true };
  assert.equal(api.validate(child, pending), "");
  assert.equal(api.evaluate("〔#1〕", { ...pending, checkOnly: true }).kind, "unknown");
  assert.equal(api.evaluate("〔#2〕", { ...pending, checkOnly: true, kind: "dice" }).ok, true);
  assert.equal(reject("〔#2〕", pending, /主職暫缺/u).missing, true);
  check("〔#2〕", "3d6-1d4", { ...pending, parent });
  parent.formulas[0].expr = "3";
  reject("〔#2〕", { ...pending, parent }, /正的骰子/u);
  for (const expr of ["〔#1〕+", "〔#1〕/0", "〔#1〕-1d7", "ceil(〔#1〕)-1d4", "〔#1〕*2-1d4", "〔#2〕+1d6*2"]) {
    reject(expr, { ...pending, checkOnly: true });
  }
  reject("〔#2〕", { ...pending, checkOnly: true, kind: "number" }, /數字/u);
  for (const field of ["{#子職1}", "{潮骰}"]) {
    const options = { missingSubclass: true, names };
    assert.equal(api.evaluate(field + "-1d4", { ...options, checkOnly: true, kind: "dice" }).ok, true);
    assert.equal(reject(field + "-1d4", options, /子職暫缺/u).missing, true);
    reject(field + "-1d4");
  }
  reject("{#子職0}", { missingSubclass: true });
});

test("欄位白名單與結果範圍沿相依鏈生效，缺值仍檢查完整語法", () => {
  check("〔護盾值〕", 7, { min: 7, max: 7 });
  reject("〔護盾值〕", { min: 8 });
  reject("〔護盾值〕", { max: 6 });
  reject("〔護盾值〕", { names: { 智力: {} } }, /職業等級/u);
  const empty = { values: { 智力: null } };
  assert.equal(reject("〔護盾值〕", empty, /職業等級/u).missing, true);
  assert.equal(reject("〔星爆傷害〕", empty).missing, true);
  assert.deepEqual(plain(api.evaluate("〔星爆傷害〕", { work, names, checkOnly: true })), { ok: true, kind: "dice" });
  assert.equal(reject("{智力}+", empty).missing, undefined);
  reject("{智力}/(1-1)", empty, /除數/u);
  reject("1/{法術環階}", {}, /除數/u);
  for (const expr of ["{錯字}", "{constructor}", "{__proto__}", "〔#20〕", "〔主職・#1〕", "1**2", "alert(1)", "0/0",
    "{智力}.valueOf()", "(1", "1)", "min()", "floor(2,1)", "1 2", "1\n+1", "9".repeat(100), "(".repeat(17) + "1" + ")".repeat(17)]) reject(expr);
});

test("引用依穩定序號解析，主職私有相依可供開放公式使用，父子同名欄互不覆蓋", () => {
  const table = [{ n: 2, label: "星階", kind: "number", values: [{ level: 1, value: 3 }, { level: 12, value: 6 }] }];
  const parent = { formulaSeq: 4, table, formulas: [
    { n: 3, name: "力量源", expr: "{#2}+{熟練}" },
    { n: 4, name: "護盾值", expr: "〔#3〕+1", shared: true }
  ] };
  const child = { formulaSeq: 3, table, formulas: [{ n: 3, name: "護盾值", expr: "{#2}+〔主職・#4〕" }] };
  const options = { parent, work: child, values: { ...values, 星階: 10 } };
  const source = "〔護盾值〕 + 〔主職・護盾值〕、{星階}、{狼}、〔未知〕";
  const encoded = "〔#3〕 + 〔主職・#4〕、{#2}、{狼}、〔未知〕";
  assert.equal(api.encode(source, child, parent), encoded);
  assert.equal(api.decode(encoded, child, parent), source);
  assert.equal(api.decode("〔主職・#4〕", child), "〔主職・#4〕");
  assert.equal(api.validate(child, { names, parent }), "");
  assert.equal(api.validate(child, { names, allowParent: true }), "");
  assert.equal(reject("〔#3〕", { work: child, allowParent: true }).missing, true);
  reject("〔主職・#3〕", options, /開放/u);
  reject("〔主職・#4〕", { ...options, allowParent: false }, /不能/u);
  check("〔#3〕", 18, options);
  check("〔#3〕", 20, { ...options, parentValues: { ...values, 星階: 5 } });
  parent.formulas.reverse()[0].name = "新名字";
  assert.equal(api.decode("〔主職・#4〕", child, parent), "〔主職・新名字〕");
  check("〔#3〕", 18, options);
  assert.deepEqual(plain(api.dependencies("最多〔#3〕、〔主職・#4〕", options)), ["星階", "熟練"]);
  assert.equal(api.isExpression("〔主職・新名字〕"), true);
  assert.equal(api.isExpression("{#2}"), true);
  assert.equal(api.isExpression("{法術環階}d6+{熟練}"), false);
});

test("名稱較長時以存檔的編號計算字數，原文另設上限", () => {
  const long = { formulaSeq: 2, formulas: [
    { n: 1, name: "十二字長的共用公式名稱喔", expr: "1" },
    { n: 2, name: "星", expr: "1" }
  ] };
  const sum = (token, times) => Array(times).fill(token).join("+");
  const own = sum("〔十二字長的共用公式名稱喔〕", 24);
  assert.deepEqual([own.length, api.encode(own, long).length], [359, 119]);
  check(own, 24, { work: long });
  reject(own + "+10", { work: long }, /最多 120 字/u);
  // 主職公式、成長表欄名，以及巢狀公式各用所屬作品的編號。
  const parent = { formulaSeq: 1, table: [{ n: 1, label: "潮汐強度", kind: "number", values: [{ level: 1, value: 2 }] }],
    formulas: [{ n: 1, name: "主職開放的長名公式喔", shared: true, expr: sum("{潮汐強度}", 24) }] };
  const child = { ...long, formulas: [...long.formulas, { n: 3, name: "合計", expr: sum("〔主職・主職開放的長名公式喔〕", 15) }], formulaSeq: 3 };
  assert.ok(parent.formulas[0].expr.length > 120 && child.formulas[2].expr.length > 120);
  assert.equal(api.validate(child, { names, parent }), "");
  check("〔合計〕", 720, { work: child, parent });
  // 顯示較短、存檔較長的反向情況，轉成編號後仍要擋下。
  const short = sum("〔星〕", 30);
  assert.deepEqual([short.length, api.encode(short, long).length], [119, 149]);
  reject(api.encode(short, long), { work: long }, /最多 120 字/u);
  // 沒有可換成編號的引用時，上限仍是 120 字。
  check("1" + "+1".repeat(59), 60);
  reject("1" + "+1".repeat(60), {}, /最多 120 字/u);
  reject(" ".repeat(api.limits.source) + "1", {}, /最多/u);
  assert.throws(() => api.classValue("1" + "+1".repeat(60), () => 1), /最多 120 字/u);
});

test("工作草稿重名、錯號、循環與過深引用要指出原因，不受排列和快取影響", () => {
  const chain = length => ({ formulaSeq: length, formulas: Array.from({ length }, (_, i) => ({
    n: i + 1, name: "值" + (i + 1), expr: i ? "〔#" + i + "〕 + 1" : "0"
  })) });
  const bad = chain(2);
  bad.formulas[0].expr = "〔值2〕";
  assert.match(api.validate(bad), /值1 → 值2 → 值1/u);
  assert.deepEqual(plain(api.dependencies("〔值1〕", { work: bad })), []);
  bad.formulas[0].name = "值2";
  assert.match(api.validate(bad), /重名/u);
  bad.formulas[0].n = 2;
  assert.match(api.validate(bad), /編號/u);
  const deep = chain(api.limits.depth + 1);
  assert.match(api.validate(deep), /最多/u);
  check("〔#16〕", 15, { work: deep });
  reject("〔#16〕+〔#17〕", { work: deep }, /最多/u);
  assert.match(api.validate(chain(api.limits.count + 1)), /最多/u);
  const wide = chain(16);
  for (const item of wide.formulas.slice(1)) item.expr = ("〔#" + (item.n - 1) + "〕+").repeat(15) + "0";
  check("〔#16〕", 0, { work: wide });
});
