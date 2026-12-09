// 對比檢查自身的正反案例：無資料不能通過，候選低對比必須讓實際 CLI 失敗。
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { installColorHelpers, readCheckSamples, checkResult, settleContrastSample } = require("./contrast-audit");

const ROOT = path.resolve(__dirname, "..");
const AUDIT = path.join(__dirname, "contrast-audit.js");
const SAMPLE = { label: "測試本文", selector: "#sample" };
const FIXTURE = `<!doctype html><html data-ui-theme="classic" data-theme="light"><style>
  :root { --surface-strong: white; --overlay: black; --text-body: black; --text-muted: black;
    --on-accent: white; --accent-strong: black; --accent-gradient: black; }
  html { background: white; } body { margin: 0; } #sample { color: black; }
</style><p id="sample">可讀文字</p>`;

async function main() {
  const run = args => spawnSync(process.execPath, [AUDIT, ...args], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  for (const flag of ["--tokens-only", "--external"]) {
    const result = run(["--check", flag]);
    assert.equal(result.status, 1, `${flag} 不能縮減或改變 --check 的範圍`);
    assert.match(result.stderr, /不能搭配/);
  }

  const browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
  try {
    const page = await browser.newPage();
    const reset = async () => { await page.setContent(FIXTURE); await page.evaluate(installColorHelpers); };
    const read = () => page.evaluate(readCheckSamples, { samples: [SAMPLE], theme: "classic", mode: "light" });
    await reset();
    const [good] = await read();
    assert.equal(checkResult(good).ratio, 21, "黑字白底可通過");

    await page.evaluate(() => { document.documentElement.dataset.uiTheme = "warm"; });
    await assert.rejects(read, /外觀未正確套用/, "不能把同一預設外觀誤報為四種外觀都通過");
    await reset();

    await page.locator("#sample").evaluate(element => { element.style.color = "white"; });
    assert.equal(checkResult((await read())[0]).ratio, 1, "同色文字不能通過");

    await reset();
    await page.locator("#sample").evaluate(element => { element.style.display = "none"; });
    await assert.rejects(read, /沒有可量測的可見文字/);
    await reset();
    await page.locator("#sample").evaluate(element => element.remove());
    await assert.rejects(read, /找到 0 個/);
    await reset();
    await page.locator("#sample").evaluate(element => { element.textContent = ""; });
    await assert.rejects(read, /沒有可量測的可見文字/);

    await reset();
    await page.evaluate(() => document.documentElement.style.setProperty("--text-body", "initial"));
    await assert.rejects(read, /必要 token 缺值：--text-body/);
    await reset();
    await page.evaluate(() => document.documentElement.style.setProperty("--text-body", "not-a-color"));
    await assert.rejects(read, /--text-body.*無法解析顏色/);

    // 半透明背景必須合成；不能直接把 rgba 的 RGB 當成實色。
    await reset();
    await page.locator("#sample").evaluate(element => { element.style.background = "rgba(0,0,0,.5)"; });
    const [translucent] = await read();
    assert.deepEqual(translucent.low, [127.5, 127.5, 127.5]);
    assert.deepEqual(translucent.high, translucent.low);

    // 混色中間可能與文字同亮，不能只取兩個色標的最小對比而放行。
    await reset();
    await page.locator("#sample").evaluate(element => {
      element.style.color = "#777";
      element.style.background = "linear-gradient(black, white)";
    });
    assert.equal(checkResult((await read())[0]).ratio, 1, "漸層亮度跨過文字時不能保證對比");
    await reset();
    await page.locator("#sample").evaluate(element => { element.style.background = "radial-gradient(black, white)"; });
    assert.equal(checkResult((await read())[0]).ratio, 1, "未支援的背景不能靜默通過");

    await reset();
    await page.mouse.move(700, 500);
    await page.addStyleTag({ content: "#sample { background: white; transition: background-color 10s linear; } #sample:hover { background: black; }" });
    await page.evaluate(settleContrastSample, "#sample");
    await page.locator("#sample").hover();
    await page.evaluate(settleContrastSample, "#sample");
    assert.equal(checkResult((await read())[0]).ratio, 1, "懸停應量到動畫終態，不能因中間色對比足夠而通過");
  } finally {
    await browser.close();
  }

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "twd20-contrast-check-"));
  try {
    const candidate = path.join(temporary, "low-contrast.json");
    fs.writeFileSync(candidate, JSON.stringify({ light: { warm: "--text-body:#FFF9EF;" } }));
    const result = run(["--check", "--theme", "warm", "--mode", "light", "--candidates", candidate]);
    assert.ifError(result.error);
    assert.equal(result.status, 1, `低對比候選必須讓 CLI 失敗：\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /✔ 視窗本文/, "原外觀的同一項目應先通過");
    assert.match(result.stdout, /✘ 視窗本文：1\.00:1.*低於 4\.5:1/, "失敗原因必須是候選配色不足，不能用瀏覽器錯誤冒充");
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  console.log("對比檢查正反案例通過（缺樣本、缺 token、無效顏色、背景合成與低對比 CLI）。");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
