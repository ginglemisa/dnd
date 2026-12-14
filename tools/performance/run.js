"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual, parseArgs } = require("node:util");
const { chromium } = require("playwright");
require("../regression-legal-notice");
const { disableClassPrompts } = require("../regression-workspace");
const { serve } = require("./server");
const { runWorkspace } = require("./workspace");
const { runActions, runCycle, painted } = require("./actions");
const { compare, formatReport } = require("./report");

const root = path.resolve(__dirname, "../..");
const timings = {
  startup: "首次載入至選角可用", openCharacter: "開啟角色", switchCharacter: "經選角頁切換角色",
  changeClass: "變更職業", changeLevel: "變更等級", spellLibrary: "開啟法術資料庫",
  tabletop: "進入跑團模式", damage: "扣血", heal: "治療", inventory: "開啟百件物品欄"
};
const heap = { heapStart: "循環前 JS 堆積", heapEnd: "循環後 JS 堆積", heapGrowth: "JS 堆積增量" };
const round = value => Number(value.toFixed(3));

function settings(smoke) {
  // 只識別量測程式，網站重構後仍可和原始資料比較。
  const hash = createHash("sha256");
  for (const file of ["run.js", "server.js", "workspace.js", "actions.js", "../regression-workspace.js", "../regression-legal-notice.js"]) {
    hash.update(fs.readFileSync(path.join(__dirname, file), "utf8").replace(/\r\n/g, "\n"));
  }
  return {
    workload: hash.digest("hex"), rounds: smoke ? 1 : 20, memoryRounds: smoke ? 1 : 3,
    checkpoints: smoke ? [0, 2] : [0, 10, 30, 60],
    context: {
      viewport: { width: 390, height: 844 }, locale: "zh-TW", timezoneId: "Asia/Taipei",
      reducedMotion: "reduce", serviceWorkers: "block"
    }
  };
}

function source() {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return { revision: git("rev-parse", "HEAD"), dirty: Boolean(git("status", "--porcelain")) };
  } catch { return { revision: null, dirty: null }; }
}

async function traceMemory(page, checkpoints) {
  const session = await page.context().newCDPSession(page);
  const trace = [];
  try {
    await runCycle(page);
    const start = performance.now();
    for (let cycles = 0; cycles <= checkpoints.at(-1); cycles++) {
      if (cycles) await runCycle(page);
      if (!checkpoints.includes(cycles)) continue;
      if (!await page.evaluate(() => flushPendingAutosave())) throw new Error("記憶體取樣前存檔失敗");
      await painted(page);
      await session.send("HeapProfiler.collectGarbage");
      const { usedSize } = await session.send("Runtime.getHeapUsage");
      trace.push({ cycles, elapsedMs: round(performance.now() - start), heapMiB: round(usedSize / 2 ** 20) });
    }
    return trace;
  } finally {
    await session.detach();
  }
}

async function runRound(browser, url, config, withMemory) {
  const context = await browser.newContext(config.context);
  try {
    const page = await context.newPage();
    await disableClassPrompts(page);
    const errors = [];
    page.on("domcontentloaded", async () => {
      try {
        if (!await page.evaluate(() => window.twAnalyticsDisabled)) errors.push("分析追蹤未停用");
      } catch (error) { errors.push(error.message); }
    });
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      if (response.status() >= 400) errors.push(response.status() + " " + response.url());
    });
    page.on("requestfailed", request => {
      const reason = request.failure()?.errorText;
      if (reason !== "net::ERR_ABORTED") errors.push(reason + " " + request.url());
    });
    const values = {};
    async function measure(id, action) {
      if (!Object.hasOwn(timings, id) || Object.hasOwn(values, id)) throw new Error("無效或重複的指標 " + id);
      if (id !== "startup") await painted(page);
      const start = performance.now();
      await action();
      await painted(page);
      values[id] = round(performance.now() - start);
    }
    await runWorkspace({ page, url, measure });
    await runActions({ page, measure });
    const trace = withMemory ? await traceMemory(page, config.checkpoints) : null;
    if (trace) {
      values.heapStart = trace[0].heapMiB;
      values.heapEnd = trace.at(-1).heapMiB;
      values.heapGrowth = round(values.heapEnd - values.heapStart);
    }
    if (errors.length) throw new Error(errors.join("\n"));
    for (const id of Object.keys(withMemory ? { ...timings, ...heap } : timings)) {
      if (!Number.isFinite(values[id])) throw new Error("缺少有效樣本 " + id);
    }
    return { values, trace };
  } finally {
    await context.close();
  }
}

async function benchmark(smoke, baseline) {
  const config = settings(smoke);
  if (baseline && !isDeepStrictEqual(config, baseline.config)) {
    throw new Error("場景設定與基準不同，請用相同量測程式重新建立基準");
  }
  console.log("建置本站並啟動 Chromium…");
  execFileSync(process.execPath, ["tools/build.js"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  const server = await serve();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const cpus = os.cpus();
    const report = {
      version: 1, startedAt: new Date().toISOString(), source: source(),
      environment: {
        platform: process.platform, release: os.release(), arch: process.arch, cpu: cpus[0]?.model,
        logicalCpus: cpus.length, node: process.version,
        playwright: require("playwright/package.json").version, chromium: browser.version()
      },
      config, metrics: {}, memoryTraces: []
    };
    for (const [id, label] of Object.entries({ ...timings, ...heap })) {
      report.metrics[id] = { label, unit: Object.hasOwn(heap, id) ? "MiB" : "ms", samples: [] };
    }
    if (!smoke) {
      console.log("暖機一輪，排除於統計之外…");
      await runRound(browser, server.url, config, false);
    }
    for (let i = 1; i <= config.rounds; i++) {
      const withMemory = i > config.rounds - config.memoryRounds;
      console.log(`量測 ${i}/${config.rounds}` + (withMemory ? "，含記憶體循環" : ""));
      const { values, trace } = await runRound(browser, server.url, config, withMemory);
      for (const [id, value] of Object.entries(values)) report.metrics[id].samples.push(value);
      if (trace) report.memoryTraces.push(trace);
    }
    return report;
  } finally {
    server.close();
    await browser?.close();
  }
}

async function main() {
  const { values: args } = parseArgs({ options: {
    smoke: { type: "boolean" }, record: { type: "boolean" }, strict: { type: "boolean" },
    input: { type: "string" }, baseline: { type: "string" }
  } });
  if ((args.smoke || args.record) && ((args.smoke && args.record) || args.input || args.baseline || args.strict)) {
    throw new Error("--smoke 與 --record 只能單獨使用");
  }
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const baseline = args.smoke || args.record ? null : read(args.baseline ?? path.join(root, "docs/performance-baseline.json"));
  if (!args.smoke && !args.record) formatReport(baseline);
  const current = args.input ? read(args.input) : await benchmark(args.smoke, baseline);
  const table = formatReport(current, baseline);
  if (!args.input) {
    const dir = path.join(root, ".performance");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, args.smoke ? "smoke.json" : "latest.json");
    fs.writeFileSync(file, JSON.stringify(current, null, 2) + "\n");
    console.log(path.relative(root, file));
  }
  console.log(table);
  if (args.strict && compare(baseline, current).some(row => row.status === "regression")) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
