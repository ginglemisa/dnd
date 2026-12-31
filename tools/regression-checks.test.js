"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseCheckArgs, selectChecks, runChecks, MAX_CONSECUTIVE_FAILURES } = require("./regression-checks");

const named = (name, run = async () => {}) => Object.defineProperty(run, "name", { value: name });
const fail = name => named(name, async () => { throw new Error(`${name} 壞了`); });

// 收集輸出，並以假的瀏覽器記錄有沒有關掉留下的頁面。
async function run(t, checks, options = {}) {
  const lines = [];
  t.mock.method(console, "log", (...args) => lines.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => lines.push(args.join(" ")));
  let closed = 0;
  const browser = { isConnected: () => true, contexts: () => [{ close: async () => { closed++; } }] };
  const ok = await runChecks(checks, { browser, url: "http://localhost/", script: "validate-example.js", ...options });
  return { ok, closed, output: lines.join("\n") };
}

test("失敗後繼續跑，最後回報失敗並列出重跑指令", async t => {
  const ran = [];
  const track = name => named(name, async () => { ran.push(name); });
  const { ok, closed, output } = await run(t, [track("a"), fail("b"), track("c"), fail("d"), track("e")]);
  assert.equal(ok, false);
  assert.deepEqual(ran, ["a", "c", "e"]);
  assert.equal(closed, 2, "每次失敗後關掉留下的頁面");
  assert.match(output, /b 壞了/);
  assert.match(output, /npm run test:one -- validate-example\.js --only b,d/);
});

test("全部通過才算通過", async t => {
  assert.equal((await run(t, [named("a"), named("b")])).ok, true);
});

test("沒有丟出錯誤，但頁面發生錯誤也算那一段失敗", async t => {
  const errors = [];
  const { ok, output } = await run(t, [named("a"), named("b", async () => { errors.push("TypeError: x"); }), named("c")], { errors });
  assert.equal(ok, false);
  assert.match(output, /✘ b/);
  assert.match(output, /TypeError: x/);
  assert.match(output, /✔ c/);
});

test("丟出空值也算失敗", async t => {
  assert.equal((await run(t, [named("a", () => Promise.reject())])).ok, false);
});

test("卡住的檢查到上限就算失敗，關掉頁面後繼續跑下一段", async t => {
  const { ok, closed, output } = await run(t, [named("a", () => new Promise(() => {})), named("b")], { timeout: 20 });
  assert.equal(ok, false);
  assert.equal(closed, 1);
  assert.match(output, /✘ a/);
  assert.match(output, /還沒結束/);
  assert.match(output, /✔ b/);
});

test("連續失敗太多段就停下，並說明剩下幾段沒跑", async t => {
  const checks = Array.from({ length: MAX_CONSECUTIVE_FAILURES + 3 }, (_, index) => fail(`f${index}`));
  const { ok, closed, output } = await run(t, checks);
  assert.equal(ok, false);
  assert.equal(closed, MAX_CONSECUTIVE_FAILURES);
  assert.match(output, /剩下 3 段沒有執行/);
});

test("指定檢查：兩種寫法、名稱打錯與漏填都要報錯", () => {
  const checks = [named("a"), named("b"), named("c")];
  assert.deepEqual(parseCheckArgs(["--only", "a,c", "--webkit"]), { only: ["a", "c"], list: false, rest: ["--webkit"] });
  assert.deepEqual(parseCheckArgs(["--only=b", "--list"]), { only: ["b"], list: true, rest: [] });
  assert.deepEqual(parseCheckArgs(["--only", "a", "c", "--webkit"]), { only: ["a", "c"], list: false, rest: ["--webkit"] }, "PowerShell 拆開的寫法");
  assert.deepEqual(selectChecks(checks, ["c", "a"]).map(check => check.name), ["a", "c"], "沿用原本的執行順序");
  assert.equal(selectChecks(checks, null), checks);
  assert.throws(() => selectChecks(checks, ["a", "typo"]), /沒有這些檢查：typo/);
  assert.throws(() => parseCheckArgs(["--only"]), /要接檢查名稱/);
  assert.throws(() => parseCheckArgs(["--only", "--list"]), /要接檢查名稱/);
  assert.throws(() => selectChecks([named("a"), named("a")], null), /重複/);
});
