"use strict";
const { isDeepStrictEqual } = require("node:util");

const thresholds = { ms: 20, MiB: 2 };
const statuses = { regression: "退步", improvement: "改善", stable: "持平" };

function summarize(samples) {
  const sorted = Array.isArray(samples) ? [...samples] : [];
  if (!sorted.length || !sorted.every(Number.isFinite)) throw new Error("樣本必須是非空的有限數字陣列");
  sorted.sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return {
    median: n % 2 ? sorted[mid] : sorted[mid - 1] / 2 + sorted[mid] / 2,
    p95: sorted[Math.ceil(n * 0.95) - 1],
    min: sorted[0],
    max: sorted[n - 1],
  };
}

function readMetrics(report) {
  if (report?.version !== 1) throw new Error("不支援的效能報告版本");
  for (const key of ["environment", "config", "metrics"]) {
    const value = report[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`報告的 ${key} 格式錯誤`);
  }
  const entries = Object.entries(report.metrics);
  if (!entries.length) throw new Error("報告缺少指標");
  return entries.map(([id, metric]) => {
    if (!id.trim() || typeof metric?.label !== "string" || !metric.label.trim()) throw new Error(`指標名稱無效：${id}`);
    const { label, unit, samples } = metric;
    if (typeof unit !== "string" || !Object.hasOwn(thresholds, unit)) throw new Error(`指標單位無效：${id}`);
    const row = { id, label, unit, ...summarize(samples), count: samples.length };
    const expected = unit === "ms" ? report.config.rounds : report.config.memoryRounds;
    if (expected !== undefined && row.count !== expected) throw new Error(`樣本數與設定不符：${id}`);
    return row;
  });
}

function compareMetrics(baseline, current, rows) {
  const previous = new Map(readMetrics(baseline).map(row => [row.id, row]));
  if (!isDeepStrictEqual(baseline.config, current.config)) throw new Error("場景設定不同，無法比較");
  if (previous.size !== rows.length || rows.some(row => !previous.has(row.id))) throw new Error("指標不同，無法比較");
  return rows.map(({ id, unit, median: after }) => {
    const { unit: oldUnit, median: before } = previous.get(id);
    if (unit !== oldUnit) throw new Error(`指標單位不同，無法比較：${id}`);
    const delta = after - before;
    // 記憶體增量可能是負數，變化方向一律以本次減基準為準。
    const percent = before === 0 ? null : delta / Math.abs(before) * 100;
    const changed = Math.abs(delta) > Math.max(thresholds[unit], Math.abs(before) * 0.15);
    const status = changed ? (delta > 0 ? "regression" : "improvement") : "stable";
    return { id, unit, before, after, delta, percent, status };
  });
}

function compare(baseline, current) {
  return compareMetrics(baseline, current, readMetrics(current));
}

function formatReport(current, baseline = null) {
  const rows = readMetrics(current);
  const changes = baseline === null ? null : compareMetrics(baseline, current, rows);
  const signed = (value, digits) => (value > 0 ? "+" : "") + value.toFixed(digits);
  const table = [["單位", "次數", "median", "p95", ...(changes ? ["基準中位數", "基準 p95", "增減", "變化率", "判讀"] : []), "指標"]];
  rows.forEach(({ unit, count, median, p95, label }, i) => {
    const cells = [unit, String(count), median.toFixed(2), p95.toFixed(2)];
    if (changes) {
      const { id, before, delta, percent, status } = changes[i];
      const oldP95 = summarize(baseline.metrics[id].samples).p95;
      cells.push(before.toFixed(2), oldP95.toFixed(2), signed(delta, 2), percent === null ? "—" : signed(percent, 1) + "%", statuses[status]);
    }
    table.push([...cells, label]);
  });
  const width = text => text.replace(/[\u4e00-\u9fff]/g, "  ").length;
  const widths = table[0].map((_, i) => Math.max(...table.map(row => width(row[i]))));
  const lines = table.map(row => row.map((cell, i) =>
    i === row.length - 1 ? cell : " ".repeat(widths[i] - width(cell)) + cell
  ).join("  "));
  if (changes && !isDeepStrictEqual(baseline.environment, current.environment)) {
    lines.unshift("警告：兩次量測環境不同，比較結果僅供參考。");
  }
  return lines.join("\n");
}

module.exports = { summarize, compare, formatReport };
