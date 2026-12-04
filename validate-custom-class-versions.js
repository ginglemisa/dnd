// 先 npm run build，再執行 node validate-custom-class-versions.js。
// 從 Git 取出上線前的實際 v7/v1 網頁並建置公開內容，兩版共用臨時瀏覽器的來源。
"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");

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

async function verifyVersions(page, previous, current) {
  const storage = () => readStorage(page);
  const ready = () => page.waitForFunction(() => document.getElementById("alignment").dataset.autosaveBound === "true");
  await page.goto(previous);
  await ready();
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
  assert.equal(old.lostId, "", "without a version gate, the actual v7 page loses the new class ID when it saves");
  assert.equal(old.state.__saveVersion, 7);
  assert.equal(old.library.version, 1);

  await page.goto(current);
  await ready();
  const upgraded = await page.evaluate(() => ({ state: collectStateObject(), library: UserContent.getExportState() }));
  assert.deepEqual(upgraded.state, { ...old.state, __saveVersion: 8 }, "v7→v8 preserves the collected character");
  assert.deepEqual(upgraded.library, { ...old.library, version: 2, classes: [] }, "v1→v2 preserves works and adds the empty class list");

  const written = await page.evaluate(async record => {
    const existing = UserContent.getExportState();
    const result = UserContent.replaceLibrary({ ...existing, classes: [record] });
    if (!result.ok) throw new Error(`無法寫入自創職業：${result.reason}`);
    applyStateObject({ class: record.id, level: "3", race: "human", background: "soldier" });
    if (!saveAllFields()) throw new Error("無法自動儲存自創職業角色");
    const shared = collectShareState();
    return { shared, hash: await encodeStateToHash(shared), exported: JSON.parse(collectJsonExportText().text) };
  }, CUSTOM_CLASS);
  const raw = await storage();
  assert.deepEqual([JSON.parse(raw[0]), JSON.parse(raw[1]).classes[0].id, JSON.parse(raw[2]).__saveVersion, JSON.parse(raw[2]).class],
    [{ __saveVersion: 8, __autosaveProtected: true }, CUSTOM_CLASS.id, 8, CUSTOM_CLASS.id],
    "v8 puts only the refusal marker in the legacy slot, and saves the actual class in the protected slot and the v2 library");
  assert.deepEqual([written.exported.__saveVersion, written.exported.class, written.exported.__userContent.classes[0].id],
    [8, CUSTOM_CLASS.id, CUSTOM_CLASS.id], "the backup contains the same custom class");
  assert.deepEqual([written.shared.__saveVersion, written.shared.__shareStateVersion, written.shared.class, written.shared.__userContent?.classes?.[0]?.id],
    [8, 1, CUSTOM_CLASS.id, CUSTOM_CLASS.id], "the share includes the selected class and still uses share format v1");

  await page.goto(current + written.hash);
  await page.waitForFunction(id => window.SHARE_MODE === true && document.getElementById("class").value === id, CUSTOM_CLASS.id);
  assert.deepEqual(await storage(), raw, "the current share page mounts its own library without a local write");

  await page.goto(previous);
  await ready();
  for (let load = 0; load < 2; load += 1) {
    await page.waitForFunction(() => autosaveRestoreBlocked && UserContent.getStatus().reason === "newer");
    assert.equal(await page.locator("#class").inputValue(), "", "the old page refuses the newer autosave");
    await page.locator("#alignment").selectOption("LG");
    assert.deepEqual(await page.evaluate(() => [autosaveDirty, flushPendingAutosave(), saveAllFields(), UserContent.replaceLibrary({ version: 1 }).reason]),
      [true, true, false, "newer"], "old-page edits trigger autosave, but both version gates stop the writes");
    assert.deepEqual(await storage(), raw, "the old page preserves the exact autosave and library bytes");
    if (!load) {
      await page.goto(previous);
      await ready();
    }
  }

  for (const version of [8, 7]) {
    const input = { ...written.exported, __saveVersion: version };
    await page.locator("#import-json-file").setInputFiles({ name: `v${version}.json`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(input)) });
    const rejectedImport = page.getByRole("dialog", { name: "JSON 匯入失敗", exact: true });
    assert.match(await rejectedImport.textContent(), /較新版本/u);
    assert.deepEqual(await storage(), raw, "either version gate rejects the backup and preserves both local records");
    await rejectedImport.getByRole("button", { name: "關閉", exact: true }).click();
  }

  await page.goto(previous + written.hash);
  const rejectedShare = page.getByRole("dialog", { name: "分享連結讀取失敗", exact: true });
  assert.match(await rejectedShare.textContent(), /較新版本/u);
  assert.equal(await page.locator("#class").inputValue(), "");
  assert.deepEqual(await storage(), raw, "the old share page leaves both local records untouched");
}

function readStorage(page) {
  return page.evaluate(keys => keys.map(key => localStorage.getItem(key)), STORAGE_KEYS);
}

function readyForAutosave(page) {
  return page.waitForFunction(() => document.getElementById("alignment").dataset.autosaveBound === "true" && autosaveLockState !== "starting");
}

function uploadCharacter(page, data) {
  return page.locator("#import-json-file").setInputFiles({ name: "character.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
}

async function verifyOpenLegacyTab(browser, previous, current, useLocks) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    if (!useLocks) await context.addInitScript(() => Object.defineProperty(navigator, "locks", { configurable: true, value: undefined }));
    const oldPage = await context.newPage();
    const newPage = await context.newPage();
    await oldPage.goto(previous);
    await readyForAutosave(oldPage);
    assert.equal(await oldPage.evaluate(() => {
      applyStateObject({ class: "fighter", level: "3" });
      return saveAllFields();
    }), true);
    await newPage.goto(current);
    await readyForAutosave(newPage);
    if (useLocks) {
      await newPage.locator("#tab-lock-primary").click();
      await newPage.waitForFunction(() => autosaveLockState === "owner");
    }
    const librarySaved = await newPage.evaluate(record => {
      const wrote = UserContent.replaceLibrary({ version: 2, classes: [record] });
      return wrote.ok;
    }, CUSTOM_CLASS);
    assert.equal(librarySaved, true);

    // 第一次存時任一格寫不進去都須留下原本可讀的角色。
    if (!useLocks) {
      const before = await readStorage(newPage);
      assert.equal(before[2], null, "the old built-in character does not use protected storage");
      for (const key of [PROTECTED_AUTOSAVE, AUTOSAVE]) {
        const saved = await newPage.evaluate(({ key, id }) => {
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (target, value) {
            if (this === localStorage && target === key) throw new DOMException("full", "QuotaExceededError");
            return write.call(this, target, value);
          };
          try {
            applyStateObject({ class: id, level: "3", __spellManagement: { version: 2, manual: false, entries: [] } });
            return saveAllFields();
          } finally { Storage.prototype.setItem = write; }
        }, { key, id: CUSTOM_CLASS.id });
        assert.equal(saved, false, `the first protected save reports failure for ${key}`);
        assert.deepEqual(await readStorage(newPage), before, "a failed first protected save preserves all previous storage bytes");
      }
    }
    assert.equal(await newPage.evaluate(id => {
      applyStateObject({ class: id, level: "3", __spellManagement: { version: 2, manual: false, entries: [] } });
      return saveAllFields();
    }, CUSTOM_CLASS.id), true);
    const initial = await readStorage(newPage);
    assert.equal(JSON.parse(initial[2]).class, CUSTOM_CLASS.id);

    await oldPage.locator("#alignment").focus();
    await oldPage.keyboard.press("ArrowDown");
    await oldPage.locator("#alignment").selectOption("LG");
    assert.equal(await oldPage.evaluate(() => flushPendingAutosave()), true);
    if (useLocks) {
      await oldPage.waitForFunction(() => autosaveLockState === "paused" && hasPausedEdits());
      await oldPage.locator("#tab-lock-primary").click();
      await oldPage.getByRole("button", { name: "用這個分頁的內容存檔", exact: true }).click();
      await oldPage.waitForFunction(() => autosaveLockState === "owner");
    }
    const overwritten = await readStorage(oldPage);
    assert.equal(JSON.parse(overwritten[0]).__saveVersion, 7, "the already-running v7 code can write its own legacy slot");
    assert.deepEqual(overwritten.slice(1), initial.slice(1), "the old tab cannot alter the actual v8 character or the v2 library");
    await newPage.goto(current);
    await newPage.waitForFunction(id => document.getElementById("class").value === id, CUSTOM_CLASS.id);

    if (!useLocks) {
      // The legacy tab can still write its own slot. Keep the later marker and rollback checks on one writer.
      await oldPage.close();
      await verifyProtectedImportAndClear(newPage, current);
    }
  } finally {
    await context.close();
  }
}

async function verifyProtectedImportAndClear(page, current) {
  const pending = "dnd.pendingJsonImport.v1";
  assert.equal(await page.evaluate(() => {
    document.getElementById("gear-extra").value = "a".repeat(40000);
    return saveAllFields();
  }), true);
  const original = await readStorage(page);
  const combinedLimit = original[1].length + original[2].length + 100;
  const library = JSON.parse(original[1]);
  library.feats.push({ id: "user-feat-quota001", name: "容量測試", type: "general", effects: [{ name: "說明", text: "b".repeat(1000) }] });
  const input = { __saveVersion: 8, class: "rogue", level: "4", "gear-extra": "c".repeat(46000), __userContent: library };
  await page.addInitScript(({ keys, limit, pending }) => {
    if (!sessionStorage.getItem("limitProtectedImport") || !sessionStorage.getItem(pending)) return;
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (target, value) {
      if (this === localStorage && keys.includes(target)) {
        const used = keys.reduce((sum, key) => sum + (key === target ? String(value).length : (localStorage.getItem(key)?.length || 0)), 0);
        if (used > limit) throw new DOMException("full", "QuotaExceededError");
      }
      return write.call(this, target, value);
    };
  }, { keys: [LIBRARY, PROTECTED_AUTOSAVE], limit: combinedLimit, pending });
  await page.evaluate(() => sessionStorage.setItem("limitProtectedImport", "yes"));
  await uploadCharacter(page, input);
  await page.waitForFunction(() => typeof autosaveRestoreBlocked !== "undefined" && autosaveRestoreBlocked);
  assert.deepEqual(await readStorage(page), original, "rollback frees the newly imported library before restoring the old protected character under the combined quota");
  await page.evaluate(() => sessionStorage.removeItem("limitProtectedImport"));
  await page.goto(current);
  await page.waitForFunction(key => document.getElementById("class")?.value === "rogue" && !sessionStorage.getItem(key), pending);
  const imported = await readStorage(page);
  assert.deepEqual([JSON.parse(imported[0]).__autosaveProtected, JSON.parse(imported[2]).class], [true, "rogue"],
    "retry replaces the whole role and keeps the protected storage for a built-in class");

  const future = JSON.stringify({ ...JSON.parse(imported[2]), __saveVersion: 9 });
  assert.equal(await page.evaluate(([key, value]) => {
    localStorage.setItem(key, value);
    return saveAllFields();
  }, [PROTECTED_AUTOSAVE, future]), false, "an already-open v8 tab refuses to overwrite a future protected save");
  assert.deepEqual(await readStorage(page), [imported[0], imported[1], future], "a future protected record remains byte for byte");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PROTECTED_AUTOSAVE, imported[2]]);
  await page.goto(current);
  await readyForAutosave(page);

  await page.locator("#utility-menu-toggle").click();
  await page.locator("#clear-storage-btn").click();
  const clear = page.getByRole("alertdialog", { name: "清除本機角色紀錄", exact: true });
  await clear.getByRole("button", { name: "清除紀錄", exact: true }).click();
  await page.waitForFunction(([legacy, protectedKey]) => document.getElementById("class")?.value === "" && localStorage.getItem(legacy) === null
    && localStorage.getItem(protectedKey) === null, [AUTOSAVE, PROTECTED_AUTOSAVE]);
  await readyForAutosave(page);
  assert.equal((await readStorage(page))[1], imported[1], "clearing both autosave slots keeps unselected library data");

  assert.equal(await page.evaluate(([legacy, marker]) => {
    localStorage.setItem(legacy, marker);
    return saveAllFields();
  }, [AUTOSAVE, imported[0]]), false, "an already-open v8 tab refuses to overwrite a marker with no protected data");
  assert.deepEqual(await readStorage(page), [imported[0], imported[1], null], "leaving the current page cannot flush a blank record over the marker");
  await page.goto(current);
  await page.waitForFunction(() => typeof autosaveRestoreBlocked !== "undefined" && autosaveRestoreBlocked);
  assert.equal(await page.evaluate(() => saveAllFields()), false, "a marker with no protected data stops normal autosave");
  assert.deepEqual(await readStorage(page), [imported[0], imported[1], null], "an orphan marker is preserved for recovery");

  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PROTECTED_AUTOSAVE, future]);
  await page.goto(current);
  await page.waitForFunction(() => typeof autosaveRestoreBlocked !== "undefined" && autosaveRestoreBlocked);
  assert.equal(await page.evaluate(() => saveAllFields()), false, "a future protected save stops autosave");
  assert.deepEqual(await readStorage(page), [imported[0], imported[1], future], "a future protected record remains byte for byte");
}

async function verifyRememberedCustomClass(browser, previous, current) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    await context.addInitScript(() => Object.defineProperty(navigator, "locks", { configurable: true, value: undefined }));
    const oldPage = await context.newPage();
    await oldPage.goto(previous);
    await readyForAutosave(oldPage);
    await oldPage.evaluate(() => applyStateObject({ class: "fighter", level: "3" }));
    const newPage = await context.newPage();
    await newPage.goto(current);
    await readyForAutosave(newPage);
    const featureId = `${CUSTOM_CLASS.id}-f1`;
    const picks = { [featureId]: { resistances: ["cold"] } };
    const resources = { [featureId + "-r"]: 1 };
    await uploadCharacter(newPage, { __saveVersion: 8, class: "rogue", level: "4", __userContentPicks: picks, builtInResourceUsage: resources,
      __userContent: { version: 2, classes: [CUSTOM_CLASS] } });
    await newPage.waitForFunction(() => document.getElementById("class")?.value === "rogue" && !sessionStorage.getItem("dnd.pendingJsonImport.v1"));
    const [marker, library, saved] = await readStorage(newPage);
    assert.equal(JSON.parse(marker).__autosaveProtected, true, "a current stock class still protects retained custom-class choices and usage");
    const data = JSON.parse(saved);
    assert.deepEqual([data.class, data.__userContentPicks, data.builtInResourceUsage], ["rogue", picks, resources]);
    await oldPage.locator("#alignment").selectOption("LG");
    await oldPage.evaluate(() => flushPendingAutosave());
    assert.deepEqual((await readStorage(oldPage)).slice(1), [library, saved]);
    await newPage.goto(current);
    await newPage.waitForFunction(() => document.getElementById("class")?.value === "rogue");
    assert.deepEqual(await newPage.evaluate(() => collectStateObject().__userContentPicks), picks);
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
    await verifyRememberedCustomClass(browser, previous, current);
    console.log("Custom class versions: v7/v1 upgrade, old JSON/share rejection, active old tabs with and without Web Locks, retained class choices, quota failure, rollback, retry and clear passed.");
  } finally {
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    if (path.dirname(fs.realpathSync(tempDir)) === tempRoot) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
