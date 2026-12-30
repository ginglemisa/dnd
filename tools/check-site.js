// 部署前的開頁檢查：node tools/check-site.js _site
// 用本機伺服器照 GitHub Pages 的路徑開發布目錄（壓縮後的檔案），確認角色卡開得起來：沒有 console error／pageerror、
// 本站的資源都載得到、主要全域物件都在、能切到法術頁與跑團模式、延遲載入的資料（怪物、魔法物品說明、法術 SRD 版）讀得到，
// 其他自己的頁面（ddals1.html）也開得起來。有問題就結束代碼 1，workflow 失敗、不部署。
// 瀏覽器：預設 Playwright 的 Chromium；設 DND_BROWSER_CHANNEL=chrome 改用電腦上的 Chrome（GitHub 的 ubuntu runner 內建，不必另外下載）。
"use strict";
const { gotoWorkspaceSheet, clickMenuEntry } = require("./regression-workspace");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png",
  ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".otf": "font/otf", ".ttf": "font/ttf",
  ".woff2": "font/woff2", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8"
};

function serve(root) {
  const server = http.createServer((req, res) => {
    let pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname.endsWith("/")) pathname += "index.html";
    const file = path.join(root, pathname);
    if (!file.startsWith(root + path.sep)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    fs.readFile(file, (error, data) => {
      if (error) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function watchPage(page, origin, problems) {
  page.on("pageerror", error => problems.push(`pageerror：${error.message}`));
  page.on("console", message => { if (message.type() === "error") problems.push(`console error：${message.text()}`); });
  page.on("requestfailed", request => { if (request.url().startsWith(origin)) problems.push(`載入失敗：${request.url()}`); });
  page.on("response", response => { if (response.url().startsWith(origin) && response.status() >= 400) problems.push(`HTTP ${response.status()}：${response.url()}`); });
}

async function checkCharacterSheet(context, origin, problems) {
  const page = await context.newPage();
  watchPage(page, origin, problems);
  // 第一次進跑團模式會先開說明視窗：當成看過，直接切換。
  await page.addInitScript(() => { try { localStorage.setItem("dnd.tabletopIntroSeen.v1", "1"); } catch {} });
  // 所有測試網址都要帶 analytics=owner（AGENTS.md「驗證與交付」）。
  await gotoWorkspaceSheet(page, `${origin}/?analytics=owner`, { waitUntil: "load" });
  await page.waitForFunction(() => document.readyState === "complete" && window.SpellCatalog && window.TabletopMode, null, { timeout: 30000 });
  await page.evaluate(() => document.getElementById("legal-close-btn")?.click());
  const missing = await page.evaluate(() => {
    const required = ["dndStorage", "CoreRules", "ReferenceData", "CharacterFields", "AppDialog", "DiceRoller", "SpellCatalog", "BestiaryCatalog", "BestiaryViewer", "MagicItemCatalog", "RuleReferences", "ReferenceReader", "DeityInfo", "AdventurersLeagueRules", "ScrollButtons",
      "UserContent", "Transformation", "TabletopMode", "TabletopStates", "CreatureDialog", "Inventory", "InventoryUI", "Spellbook", "SpellManagement", "ClassOptionMemory",
      "ToolProficiencyCatalog", "getClassRules", "getFeatRules", "getBackgroundRules", "getRaceRules", "showTab",
      "saveAllFields", "applyStateObject", "collectStateObject", "encodeStateToHash", "Twd20Data", "WorkspaceBackup", "SubclassControl"];
    return required.filter(name => {
      try { return !(window[name] ?? globalThis.eval(`typeof ${name} === "undefined" ? undefined : ${name}`)); } catch { return true; }
    });
  });
  if (missing.length) problems.push(`缺少全域物件：${missing.join("、")}`);
  await page.locator("#spells-tab-button").click();
  if (await page.locator("#tab-spells").isHidden()) problems.push("切不到法術頁");
  await clickMenuEntry(page, "#tabletop-mode-toggle");
  await page.waitForFunction(() => document.documentElement.dataset.viewMode === "tabletop", null, { timeout: 10000 })
    .catch(() => problems.push("切不到跑團模式"));
  const lazy = await page.evaluate(async () => {
    const failed = [];
    const attempt = async (label, run) => { try { if (!(await run())) failed.push(label); } catch (error) { failed.push(`${label}（${error.message}）`); } };
    await attempt("怪物資料", async () => { await BestiaryCatalog.load(); return BestiaryCatalog.get("owlbear"); });
    await attempt("魔法物品說明", async () => Boolean(await MagicItemCatalog.loadText()));
    await attempt("資料查閱", async () => (await ReferenceReader.loadBook()).length > 0);
    await attempt("法術 SRD 版", async () => Boolean((await SpellCatalog.loadSrdText("fireball"))?.en?.html));
    return failed;
  });
  if (lazy.length) problems.push(`延遲載入失敗：${lazy.join("、")}`);
  await page.close();
}

async function checkOtherPages(context, origin, root, problems) {
  for (const name of ["ddals1.html"]) {
    if (!fs.existsSync(path.join(root, name))) continue;
    const page = await context.newPage();
    watchPage(page, origin, problems);
    await page.goto(`${origin}/${name}?analytics=owner`, { waitUntil: "load" });
    await page.close();
  }
}

async function main() {
  if (!process.argv[2]) throw new Error("請指定發布目錄，例如 node tools/check-site.js _site");
  const root = path.resolve(process.argv[2]);
  const server = await serve(root);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
  const problems = [];
  const started = Date.now();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await checkCharacterSheet(context, origin, problems);
    await checkOtherPages(context, origin, root, problems);
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }
  if (problems.length) {
    for (const problem of problems) console.log(`::error::${problem}`);
    throw new Error(`開頁檢查沒有通過（${problems.length} 項）`);
  }
  console.log(`開頁檢查通過（${((Date.now() - started) / 1000).toFixed(1)} 秒）：角色卡、法術頁、跑團模式、延遲載入的資料與其他頁面都正常。`);
}

module.exports = { TYPES };

if (require.main === module) main().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
