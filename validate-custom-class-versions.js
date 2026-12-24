// 先 npm run build，再執行 node validate-custom-class-versions.js。
// 從 Git 取出上線前的實際 v7/v1 網頁並建置公開內容，兩版共用臨時瀏覽器的來源。
// 舊紀錄的保護標記、毀損與搬遷失敗由 validate-workspace.js 核對。
// Windows 請從 PowerShell 執行，Git Bash 的 tar 無法辨識磁碟代號。
"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet } = require("./tools/regression-workspace");

const LEGACY_REVISION = "9e53ea5afe7f020498b43ee82018be28787a9aab";
const AUTOSAVE = "dndchar_autosave_v1";
const PROTECTED_AUTOSAVE = "dndchar_autosave_protected_v1";
const LIBRARY = "dnd.userContentLibrary.v1";
const STORAGE_KEYS = [AUTOSAVE, LIBRARY, PROTECTED_AUTOSAVE];
const CUSTOM_CLASS = {
  id: "user-cl-tide0001", name: "聽潮師", shortName: { medium: "聽潮", narrow: "潮", pdf: "潮" },
  hitDie: 8, primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"],
  skills: { choose: 2, from: ["察覺", "求生", "運動"] },
  proficiencies: { weapons: { categories: ["simple"] }, armor: ["light"] },
  multiclass: { proficiencies: { armor: ["light"] } },
  subclassLevels: [3, 5, 9, 15], spellcasting: { progression: "none" }, featureSeq: 1,
  features: [{ n: 1, level: 1, name: "聽潮辨位", text: "你能從潮聲辨認方向。" }]
};

function buildLegacySite(tempDir) {
  const oldRoot = path.join(tempDir, "legacy");
  const archive = path.join(tempDir, "legacy.tar");
  fs.mkdirSync(oldRoot);
  const entries = execFileSync("git", ["ls-tree", "-z", "--name-only", LEGACY_REVISION], { cwd: __dirname, encoding: "utf8" }).split("\0");
  const rootFiles = entries.filter(name => /\.(?:js|json|webmanifest)$/.test(name) && !name.startsWith("validate-"));
  execFileSync("git", ["archive", "--format=tar", "--output", archive, LEGACY_REVISION, "--",
    "index.html", "css", "images", "tools", "content", ...rootFiles], { cwd: __dirname });
  execFileSync("tar", ["-xf", archive, "-C", oldRoot]);
  execFileSync(process.execPath, ["tools/build.js", "--public-only"], {
    cwd: oldRoot,
    env: { ...process.env, NODE_PATH: path.join(__dirname, "node_modules") },
    stdio: "inherit"
  });
  return oldRoot;
}

function serveSites(oldRoot) {
  const roots = { "/legacy/": oldRoot, "/current/": __dirname };
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg" };
  return http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const prefix = Object.keys(roots).find(key => pathname.startsWith(key));
    if (!prefix) return response.writeHead(404).end();
    const root = roots[prefix];
    const relative = pathname.slice(prefix.length);
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) || !types[path.extname(file)] || /(?:^|[\\/])(?:private|node_modules)(?:[\\/]|$)|\.private\./i.test(relative)) {
      return response.writeHead(404).end();
    }
    fs.readFile(file, (error, data) => {
      if (error) return response.writeHead(404).end();
      response.writeHead(200, { "Content-Type": types[path.extname(file)], "Cache-Control": "no-store" });
      response.end(data);
    });
  });
}

const readStorage = page => page.evaluate(keys => keys.map(key => localStorage.getItem(key)), STORAGE_KEYS);

function openLegacy(page, previous) {
  return page.goto(previous).then(() => page.waitForFunction(() =>
    document.getElementById("alignment").dataset.autosaveBound === "true" && autosaveLockState !== "starting"));
}

// 新版的角色與房規都在工作區，直接讀已提交的資料。
const readWorkspace = page => page.evaluate(async () => ({
  roles: (await WorkspaceCharacters.list()).map(({ state }) => state), library: UserContent.getExportState()
}));

async function saveCurrent(page, state) {
  await page.evaluate(async state => {
    await applyStateObject(state);
    if (!await saveAllFields()) throw new Error("新版無法存檔");
  }, state);
}

const addCustomClass = page => page.evaluate(async record => {
  const result = await UserContent.replaceLibrary({ ...UserContent.getExportState(), classes: [record] });
  if (!result.ok) throw new Error(`無法寫入自創職業：${result.reason}`);
}, CUSTOM_CLASS);

// 舊版 v7 角色與 v1 房規搬進工作區，之後兩版各用各的存檔。舊版讀到新版匯出的 JSON 與分享時都要拒絕。
async function verifyVersions(page, previous, current) {
  await openLegacy(page, previous);
  const old = await page.evaluate(({ id, keys }) => {
    const feat = { id: "user-feat-migrate1", name: "潮潯旅人", type: "general", effects: [{ name: "效果", text: "說明" }] };
    if (!UserContent.replaceLibrary({ version: 1, feats: [feat] }).ok) throw new Error("無法寫入舊版測試內容庫");
    const builtIn = { __saveVersion: 7, class: "fighter", level: "5", race: "human", background: "soldier", con: "14",
      __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 3, subclassId: "user-sc-gone0000" }] },
      __hitDiceUsed: { fighter: 2, rogue: 1 } };
    // 實際舊頁把版本改成它認得的 7 後，仍會清空陌生的起始職業。
    applyStateObject({ ...builtIn, class: id });
    if (!saveAllFields()) throw new Error("舊頁沒有存回測試角色");
    const lostId = JSON.parse(localStorage.getItem(keys[0])).class;
    applyStateObject(builtIn);
    if (!saveAllFields()) throw new Error("無法寫入舊版的正常角色");
    return { lostId, state: collectStateObject(), library: JSON.parse(localStorage.getItem(keys[1])) };
  }, { id: CUSTOM_CLASS.id, keys: STORAGE_KEYS });
  assert.equal(old.lostId, "", "沒有版本檢查時，實際的 v7 頁面存檔會清空新的職業 ID");
  assert.deepEqual([old.state.__saveVersion, old.library.version], [7, 1]);
  const legacy = await readStorage(page);

  await gotoWorkspaceSheet(page, current);
  const versions = await page.evaluate(() => ({ save: CHARACTER_STATE_VERSION, library: UserContent.VERSION }));
  assert.ok(versions.save > 7 && versions.library > 1);
  const upgraded = await readWorkspace(page);
  assert.equal(upgraded.roles.length, 1);
  // 魔法物品改為預設開啟，搬遷時一併打開。其餘欄位原樣保留。
  assert.deepEqual(upgraded.roles[0], { ...old.state, __saveVersion: versions.save, "magic-item-acquire": true }, "搬遷保留舊角色的每個欄位");
  assert.equal(upgraded.library.version, versions.library);
  assert.deepEqual(upgraded.library.feats, old.library.feats, "搬遷保留舊版房規");
  assert.deepEqual(await readStorage(page), legacy, "搬遷不改動舊版紀錄");

  await addCustomClass(page);
  await saveCurrent(page, { class: CUSTOM_CLASS.id, level: "3", race: "human", background: "soldier" });
  const written = await page.evaluate(async () => {
    const shared = collectShareState();
    return { shared, hash: await encodeStateToHash(shared), exported: JSON.parse(collectJsonExportText().text) };
  });
  const saved = await readWorkspace(page);
  assert.deepEqual([saved.roles.map(role => role.class), saved.library.classes.map(({ id }) => id)], [[CUSTOM_CLASS.id], [CUSTOM_CLASS.id]]);
  assert.deepEqual([written.exported.__saveVersion, written.exported.class, written.exported.__userContent.classes[0].id],
    [versions.save, CUSTOM_CLASS.id, CUSTOM_CLASS.id], "JSON 備份帶著同一個自創職業");
  assert.deepEqual([written.shared.__saveVersion, written.shared.__shareStateVersion, written.shared.class, written.shared.__userContent?.classes?.[0]?.id],
    [versions.save, 1, CUSTOM_CLASS.id, CUSTOM_CLASS.id], "分享帶著選用的職業，分享格式仍是 v1");
  assert.deepEqual(await readStorage(page), legacy, "新版存檔不寫入舊版的格子");

  await page.goto(current + written.hash);
  await page.waitForFunction(id => window.SHARE_MODE === true && document.getElementById("class").value === id, CUSTOM_CLASS.id);
  assert.deepEqual(await readStorage(page), legacy, "分享頁不寫入本機紀錄");

  // 回到舊版：仍讀到自己的角色，拒絕新版的備份與分享。
  await openLegacy(page, previous);
  assert.equal(await page.locator("#class").inputValue(), "fighter");
  for (const version of [versions.save, 7]) {
    const input = { ...written.exported, __saveVersion: version };
    await page.locator("#import-json-file").setInputFiles({ name: `v${version}.json`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(input)) });
    const rejectedImport = page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true });
    assert.match(await rejectedImport.textContent(), /較新版本/u);
    assert.deepEqual(await readStorage(page), legacy, "角色或房規任一版本較新，都拒絕匯入並保留原紀錄");
    await rejectedImport.getByRole("button", { name: "關閉", exact: true }).click();
  }
  await page.goto(previous + written.hash);
  const rejectedShare = page.getByRole("dialog", { name: "分享連結讀取失敗", exact: true });
  assert.match(await rejectedShare.textContent(), /較新版本/u);
  assert.equal(await page.locator("#class").inputValue(), "");
  assert.deepEqual(await readStorage(page), legacy, "舊版分享頁不改動原紀錄");

  await gotoWorkspaceSheet(page, current);
  assert.deepEqual(await readWorkspace(page), saved, "舊版的操作不影響工作區");
}

// 更新網站時舊分頁可能還開著。它只能寫自己的格子，新版重新開啟時也不能再搬一次。
async function verifyOpenLegacyTab(browser, previous, current, useLocks) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    if (!useLocks) await context.addInitScript(() => Object.defineProperty(navigator, "locks", { configurable: true, value: undefined }));
    const oldPage = await context.newPage();
    const newPage = await context.newPage();
    await openLegacy(oldPage, previous);
    assert.equal(await oldPage.evaluate(() => {
      applyStateObject({ class: "fighter", level: "3" });
      return saveAllFields();
    }), true);

    await gotoWorkspaceSheet(newPage, current);
    await addCustomClass(newPage);
    // 換回內建職業後，仍保留自創職業的選擇與用量。
    const featureId = `${CUSTOM_CLASS.id}-f1`;
    const kept = { __userContentPicks: { [featureId]: { resistances: ["cold"] } }, builtInResourceUsage: { [featureId + "-r"]: 1 } };
    for (const state of [{ class: CUSTOM_CLASS.id, level: "3" }, { class: "rogue", level: "4", ...kept }]) {
      await saveCurrent(newPage, state);
      const saved = await readWorkspace(newPage);
      assert.deepEqual([saved.roles.length, saved.roles[0].class], [1, state.class]);

      const before = await readStorage(oldPage);
      await oldPage.locator("#alignment").selectOption(state.class === "rogue" ? "CG" : "LG");
      assert.equal(await oldPage.evaluate(() => saveAllFields()), true);
      const after = await readStorage(oldPage);
      assert.notEqual(after[0], before[0], "舊分頁確實寫入了自己的紀錄");
      assert.deepEqual([JSON.parse(after[0]).__saveVersion, JSON.parse(after[0]).class], [7, "fighter"]);

      await gotoWorkspaceSheet(newPage, current);
      assert.deepEqual(await readWorkspace(newPage), saved, "舊分頁存檔不影響新版的角色與房規，也不會再次搬遷");
      assert.equal(await newPage.locator("#class").inputValue(), state.class);
    }
    const [role] = (await readWorkspace(newPage)).roles;
    assert.deepEqual([role.__userContentPicks, role.builtInResourceUsage], [kept.__userContentPicks, kept.builtInResourceUsage]);
  } finally {
    await context.close();
  }
}

async function main() {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const tempDir = fs.mkdtempSync(path.join(tempRoot, "twd20-class-versions-"));
  let server;
  let browser;
  try {
    server = serveSites(buildLegacySite(tempDir));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const previous = `${origin}/legacy/index.html?analytics=owner`;
    const current = `${origin}/current/index.html?analytics=owner`;
    await verifyVersions(page, previous, current);
    assert.deepEqual(errors, [], "neither page throws an unhandled error");
    await verifyOpenLegacyTab(browser, previous, current, false);
    await verifyOpenLegacyTab(browser, previous, current, true);
    console.log("Custom class versions: v7/v1 upgrade, old JSON/share rejection, active old tabs with and without Web Locks and retained class choices passed.");
  } finally {
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    if (path.dirname(fs.realpathSync(tempDir)) === tempRoot) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
