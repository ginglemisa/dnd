"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { summarize, compare, formatReport } = require("./report");

function report(samples, unit = "ms") {
  return {
    version: 1,
    environment: { browser: "Chromium" },
    config: { viewport: { width: 1280, height: 720 } },
    metrics: { load: { label: "載入", unit, samples } },
  };
}

test("摘要保留原始順序，偶數取中間兩數平均，p95 採最近秩", () => {
  const samples = Object.freeze(Array.from({ length: 20 }, (_, i) => 20 - i));
  assert.deepEqual(summarize(samples), { median: 10.5, p95: 19, min: 1, max: 20 });
  assert.deepEqual(summarize([-2]), { median: -2, p95: -2, min: -2, max: -2 });
});

test("缺少樣本、非數字與非有限值不可量測", () => {
  for (const samples of [null, [], Array(1), [NaN], [Infinity], [1, "2"], [[1]]]) {
    assert.throws(() => summarize(samples), /樣本/);
    assert.throws(() => compare(report([1]), report(samples)), /樣本/);
  }
});

test("計時與記憶體都要符合設定的輪數", () => {
  const data = report([20, 21]);
  data.config = { rounds: 2, memoryRounds: 1 };
  data.metrics.heap = { label: "記憶體", unit: "MiB", samples: [1] };
  assert.doesNotThrow(() => formatReport(data));
  data.metrics.heap.samples.push(2);
  assert.throws(() => formatReport(data), /樣本數/);
  data.metrics.heap.samples.pop();
  data.metrics.load.samples.pop();
  assert.throws(() => formatReport(data), /樣本數/);
});

test("比較中位數，必須同時超過相對和絕對門檻", () => {
  assert.deepEqual(compare(report([100, 88, 900]), report([122, 128])), [
    { id: "load", unit: "ms", before: 100, after: 125, delta: 25, percent: 25, status: "regression" },
  ]);
  for (const [before, after, unit] of [[100, 120, "ms"], [200, 170, "ms"], [10, 8, "MiB"], [100, 105, "MiB"]]) {
    assert.equal(compare(report([before], unit), report([after], unit))[0].status, "stable");
  }
});

test("負基準不反轉百分比方向，零基準沒有百分比", () => {
  const memory = value => report([value], "MiB");
  assert.deepEqual(compare(memory(-10), memory(-15)), [
    { id: "load", unit: "MiB", before: -10, after: -15, delta: -5, percent: -50, status: "improvement" },
  ]);
  assert.deepEqual(compare(memory(0), memory(3)), [
    { id: "load", unit: "MiB", before: 0, after: 3, delta: 3, percent: null, status: "regression" },
  ]);
  assert.match(formatReport(memory(3), memory(0)), /—/);
});

test("拒絕不合規或無法比較的報告", () => {
  const base = report([1]);
  for (const override of [
    { version: 2 }, { config: {} }, { environment: null }, { metrics: {} },
    { metrics: { other: base.metrics.load } }, report([1], "MiB"), report([1], "s"),
  ]) {
    const invalid = { ...base, ...override };
    assert.throws(() => compare(base, invalid));
    assert.throws(() => formatReport(base, invalid));
  }
});

test("以指標 ID 配對，環境不同時警告並列出比較結果", () => {
  const base = report([100]);
  base.metrics.heap = { label: "記憶體", unit: "MiB", samples: [5] };
  const current = report([125]);
  current.metrics = { heap: base.metrics.heap, ...current.metrics };
  current.environment.browser = "Chrome";
  const standalone = formatReport(current);
  assert.match(standalone, /median\s+p95/);
  assert.doesNotMatch(standalone, /警告|增減/);
  const output = formatReport(current, base);
  assert.match(output, /警告.*環境/);
  assert.match(output, /持平\s+記憶體/);
  assert.match(output, /\+25\.00\s+\+25\.0%\s+退步\s+載入/);
});
