"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { chromium, webkit } = require("playwright");
const { makeWorkspaceLibrary } = require("./tools/workspace-library-fixture");
const { verifyReferenceReader, verifyReferenceWindow } = require("./tools/regression-reference");
const { clickMenuEntry, reloadAsOwner } = require("./tools/regression-workspace");
require("./tools/regression-legal-notice");

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const format = { format: "twd20-backup", version: 1 };
const journalFixture = (notes = "日誌原文", id = "journal-1") => ({ kind: "twd20-adventure-journal", version: 1, entries: [{ id,
  characterName: "潮汐守衛", classLevel: "3", race: "", adventureDate: "2026-12-04", adventureName: "開場",
  dmName: "", notes, gold: null, downtime: null, magicItems: "" }] });
const classId = "user-cl-00000001";
const subId = "user-sc-00000001";
const limit = 16 * 1024 * 1024;

function serve() {
  return http.createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(__dirname, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(__dirname + path.sep) || /(?:^|[\\/])(?:private|node_modules)(?:[\\/]|$)/i.test(file)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const content = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" }).end(content);
    }
    catch (_error) {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
}

async function enterHome(page, url) {
  await page.goto(url);
  await page.locator("#workspace-home .workspace-home__actions").waitFor();
}

async function waitCard(page) {
  await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("alignment")?.dataset.autosaveBound === "true");
}

function roleUrl(url, id) {
  const next = new URL(url);
  next.searchParams.set("character", id);
  return next.href;
}

async function createCard(page) {
  await page.locator("#workspace-home").getByRole("button", { name: "新增角色", exact: true }).click();
  await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
  await waitCard(page);
}

async function changeName(page, name) {
  return page.evaluate(async value => {
    TabletopMode.setCharacterName(value);
    return await saveAllFields();
  }, name);
}

async function exportFile(page, label) {
  if (await page.locator("#workspace-home").isVisible()) {
    await page.locator("#workspace-home").getByRole("button", { name: "匯出 JSON", exact: true }).click();
  } else {
    await clickMenuEntry(page, "#export-json-btn");
  }
  const dialog = page.getByRole("dialog", { name: "匯出 JSON", exact: true });
  const [download] = await Promise.all([
    page.waitForEvent("download"), dialog.getByRole("button", { name: label, exact: true }).click()
  ]);
  return JSON.parse(await fs.readFile(await download.path(), "utf-8"));
}

async function importFile(page, value, { confirm = true } = {}) {
  await page.locator("#import-json-file").setInputFiles({
    name: "twd20-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value))
  });
  if (!confirm) return;
  await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
}

async function openJournal(page) {
  await clickMenuEntry(page, "#adventure-journal-btn");
  const journal = page.locator("#adventure-journal");
  await journal.locator('[data-journal-action="export"]').waitFor();
  await page.waitForFunction(() => document.getElementById("adventure-journal")?.getAttribute("aria-busy") === "false");
  return journal;
}

async function importJournal(page, value) {
  const journal = await openJournal(page);
  await page.evaluate(() => AppDialog.dismissToasts({}));
  await journal.locator("#journal-import-file").setInputFiles({ name: "journal.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) });
  await page.getByRole("button", { name: "加在頁末", exact: true }).click();
  await page.getByRole("dialog", { name: "如何匯入冒險日誌？", exact: true }).waitFor({ state: "hidden" });
  await page.getByText("已完成匯入。", { exact: true }).first().waitFor();
  await page.waitForFunction(() => document.getElementById("adventure-journal")?.getAttribute("aria-busy") === "false");
  return journal;
}

async function exportJournal(page, journal) {
  const [download] = await Promise.all([page.waitForEvent("download"), journal.locator('[data-journal-action="export"]').click()]);
  return JSON.parse(await fs.readFile(await download.path(), "utf-8"));
}

function sample() {
  const authored = makeWorkspaceLibrary();
  const original = authored.classes[0];
  const spells = authored.spells.filter(spell => spell.classes.includes(classId)).slice(0, 3);
  const record = { ...original, spellcasting: { ...original.spellcasting, spells: spells.map(spell => spell.spellId) } };
  return { version: 2, classes: [record], subclasses: authored.subclasses.slice(0, 1),
    spells, optionLibraries: authored.optionLibraries.slice(0, 1) };
}

async function verifyLegacyMigrationRetry(browser, url) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const state = { __saveVersion: 4, class: "wizard", level: "1", int: "16", background: "custom", characterName: "舊版守衛",
      __spellManagement: { version: 2, manual: false, entries: [] },
      __customBackground: { 名稱: "夜巡人", 屬性: "力量,敏捷,體質", 專長: "警覺", 技能熟練: "運動,隱匿", 工具熟練: "里拉琴", 裝備A: "長棍", 描述: "巡夜。" } };
    const preferences = { version: 1, customActions: [], hiddenKeys: [], notes: "保留跑團筆記", customSpells: [
      { version: 1, spellId: "custom-spell-old-tide", nameZh: "過去的潮水", level: 1, school: "塑能",
        castingTime: "action", castingTimeText: "", ritual: true, rangeType: "60", rangeFeet: 10, rangeText: "", verbal: true, somatic: true,
        material: true, materials: "水晶", duration: "minute", durationText: "", concentration: true, hidden: false,
        description: "過去的法術效果。", showOnSheet: true, countsAsPrepared: true }
    ] };
    const legacyBook = journalFixture("舊版本跟著角色搬遷");
    await page.addInitScript(({ state, preferences, legacyBook }) => {
      if (!sessionStorage.getItem("seeded-legacy-migration")) {
        sessionStorage.setItem("seeded-legacy-migration", "yes");
        sessionStorage.setItem("fail-legacy-migration", "yes");
        localStorage.setItem("dndchar_autosave_v1", JSON.stringify(state));
        localStorage.setItem("dnd.tabletopActionPreferences.v1", JSON.stringify(preferences));
        localStorage.setItem("dnd.adventureJournal.v1", JSON.stringify(legacyBook));
        localStorage.setItem("dnd.classFeaturePromptDisabled.v1", "true");
      }
      if (sessionStorage.getItem("fail-legacy-migration")) {
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (...args) {
          if (this.name === "characters") throw new DOMException("Synthetic quota", "QuotaExceededError");
          return add.apply(this, args);
        };
      }
    }, { state, preferences, legacyBook });
    await page.goto(url);
    await page.getByRole("heading", { name: "無法開啟本機資料", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "繼續使用選角頁面", exact: true }).count(), 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.raw.getItem("dndchar_autosave_v1"))), state);
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.raw.getItem("dnd.tabletopActionPreferences.v1"))), preferences);
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.raw.getItem("dnd.adventureJournal.v1"))), legacyBook);
    assert.deepEqual(await page.evaluate(() => WorkspaceCharacters.list()), []);
    assert.equal(await page.evaluate(() => Twd20Data.readLibrary().then(item => item.value)), null);
    await page.evaluate(() => sessionStorage.removeItem("fail-legacy-migration"));
    await enterHome(page, url);
    await page.getByRole("button", { name: /舊版守衛/ }).click();
    await waitCard(page);
    const migrated = await page.evaluate(async () => ({
      state: WorkspaceCharacters.getActive().state,
      library: UserContent.getLibrary(),
      preferences: JSON.parse(dndStorage.getItem("dnd.tabletopActionPreferences.v1")),
      count: (await WorkspaceCharacters.list()).length
    }));
    assert.equal(migrated.count, 1);
    assert.equal(await page.evaluate(() => dndStorage.getItem(CLASS_FEATURE_PROMPT_DISABLED_KEY)), "true", "the original character keeps the disabled prompt");
    assert(await page.evaluate(() => isFieldDetailsIntroSeen()), "legacy migration skips the new-card guide");
    assert.equal(migrated.state.__saveVersion, 12);
    assert.equal(migrated.state.background, migrated.library.backgrounds[0].id);
    assert.equal(migrated.library.backgrounds[0].name, "夜巡人");
    assert.equal(migrated.library.spells[0].spellId, "custom-spell-old-tide");
    assert.ok(migrated.state.__spellManagement.entries.some(entry => entry.spellId === "custom-spell-old-tide"));
    assert.equal(migrated.preferences.notes, "保留跑團筆記");
    assert.equal(Object.hasOwn(migrated.preferences, "customSpells"), false);
    assert.deepEqual((await exportFile(page, "角色備份")).journal.entries.map(({ id, notes }) => ({ id, notes })),
      legacyBook.entries.map(({ id, notes }) => ({ id, notes })), "the original journal migrates with its first character");
    await reloadAsOwner(page);
    await waitCard(page);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.list().then(roles => roles.length)), 1);
    console.log("Workspace: v4 background and old tabletop spells migrate together; injected transaction failure keeps both legacy stores and retries once.");
  } finally { await context.close(); }
}

async function verifyLegacyLibraryReadFailure(browser, url) {
  const page = await browser.newPage();
  const library = sample();
  const key = "dnd.userContentLibrary.v1";
  try {
    await page.addInitScript(({ key, library }) => {
      if (sessionStorage.getItem("seeded-library")) return;
      sessionStorage.setItem("seeded-library", "yes");
      localStorage.setItem(key, JSON.stringify(library));
      localStorage.setItem("dndchar_autosave_v1", JSON.stringify({ __saveVersion: 9, class: library.classes[0].id, level: "3" }));
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (name) {
        if (this === localStorage && name === key) throw new DOMException("Synthetic read failure", "SecurityError");
        return read.call(this, name);
      };
    }, { key, library });
    await page.goto(url);
    const home = page.locator("#workspace-home");
    await home.getByRole("heading", { name: "無法開啟本機資料", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => Twd20Data.readLibrary().then(item => item.value)), null, "房規讀取失敗不得遷入空庫");
    assert.deepEqual(await page.evaluate(() => WorkspaceCharacters.list()), []);
    assert.equal(await page.evaluate(() => UserContent.replaceLibrary({ version: UserContent.VERSION }).reason), "invalid");
    await enterHome(page, url);
    assert.deepEqual(await page.evaluate(key => JSON.parse(dndStorage.raw.getItem(key)), key), library);
    assert.deepEqual(await page.evaluate(() => WorkspaceCharacters.list().then(roles => roles.map(role => role.state.class))), [classId]);
    assert.deepEqual(await page.evaluate(() => UserContent.getLibrary().classes.map(item => item.id)), [classId]);
  } finally { await page.close(); }
}

async function verifyDamagedLegacyAutosave(browser, url) {
  const saveKey = "dndchar_autosave_v1";
  const protectedKey = "dndchar_autosave_protected_v1";
  const marker = JSON.stringify({ __saveVersion: 9, __autosaveProtected: true });
  const recovered = { __saveVersion: 9, characterName: "復原後匯入的角色" };
  const oldJournal = journalFixture("與損毀角色分開保留");
  const library = sample();
  const unicodeText = "潮".repeat(240000);
  const oversized = JSON.stringify({ ...recovered, notes: unicodeText, personality: unicodeText, ideals: unicodeText });
  for (const { width, saved, guarded, message, useImport } of [
    { width: 320, saved: marker, guarded: '{"__saveVersion":9,"characterName":', message: /舊角色存檔的格式無法讀取/u, useImport: true },
    { width: 1280, saved: marker, guarded: null, message: /缺少實際存檔/u, useImport: false },
    { width: 390, saved: oversized, guarded: null, message: /角色資料超過 2 MiB 安全限制/u, useImport: true }
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    try {
      const page = await context.newPage();
      const source = { [saveKey]: saved, [protectedKey]: guarded };
      await page.addInitScript(({ source, library, oldJournal }) => {
        if (sessionStorage.getItem("test-damaged-autosave")) return;
        sessionStorage.setItem("test-damaged-autosave", "1");
        for (const [key, value] of Object.entries(source)) if (value !== null) localStorage.setItem(key, value);
        localStorage.setItem("dnd.tabletopActionPreferences.v1", JSON.stringify({ version: 1, notes: "舊角色的備註" }));
        localStorage.setItem("dnd.adventureJournal.v1", JSON.stringify(oldJournal));
        localStorage.setItem("dnd.userContentLibrary.v1", JSON.stringify(library));
      }, { source, library, oldJournal });
      if (width === 320) {
        const share = new URL(url);
        share.hash = "#s=" + Buffer.from(JSON.stringify({ __saveVersion: 9, characterName: "唯讀的角色" })).toString("base64");
        await page.goto(share.href);
        await page.locator("#save-shared-character-btn").click();
        const error = page.getByRole("dialog", { name: "無法另存角色", exact: true });
        await error.getByText(/舊角色存檔的格式無法讀取/u).waitFor();
        await error.getByRole("button", { name: "回選角頁面", exact: true }).click();
        await page.waitForURL(next => !next.hash);
      } else {
        await page.goto(url);
      }
      const home = page.locator("#workspace-home");
      await home.getByText(message).waitFor();
      const continueButton = home.getByRole("button", { name: "繼續使用選角頁面", exact: true });
      const downloadButton = home.getByRole("button", { name: "匯出舊角色原始資料", exact: true });
      for (const button of [continueButton, downloadButton]) {
        const box = await button.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.height >= 44, `recovery button fits at ${width}px`);
      }
      assert.equal(await home.evaluate(node => node.scrollWidth <= window.innerWidth), true);
      const [download] = await Promise.all([page.waitForEvent("download"), downloadButton.click()]);
      assert.deepEqual(JSON.parse(await fs.readFile(await download.path(), "utf-8")), source);
      assert.equal(await page.evaluate(() => WorkspaceCharacters.ready()), false);
      await continueButton.click();
      await home.getByRole("heading", { name: "還沒有角色", exact: true }).waitFor();
      await home.getByText("有一本舊冒險日誌待分配（1 頁）。", { exact: true }).waitFor();
      const migrated = await inspectCurrent(page);
      assert.deepEqual(migrated.roles, [], "settings for the damaged character do not create a second blank role");
      assert.equal(migrated.library.classes[0].id, classId);
      assert.equal(migrated.journals[0][1].entries[0].notes, oldJournal.entries[0].notes);
      await enterHome(page, url);
      await downloadButton.waitFor();
      if (useImport) {
        await home.getByRole("button", { name: "匯入 JSON", exact: true }).click();
        await importFile(page, recovered);
        await waitCard(page);
        assert.equal(await page.locator("#character-name-display").textContent(), recovered.characterName);
      } else {
        await createCard(page);
        assert.equal(await changeName(page, "復原後建立的角色"), true);
      }
      assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, dndStorage.raw.getItem(key)])), Object.keys(source)), source);
      assert.equal(await page.evaluate(() => JSON.parse(dndStorage.raw.getItem("dnd.tabletopActionPreferences.v1")).notes), "舊角色的備註");
    } finally { await context.close(); }
  }

  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addInitScript(({ saveKey, protectedKey }) => {
      localStorage.setItem(saveKey, '{"__saveVersion":99,"characterName":"較新版本的角色"}');
      localStorage.setItem(protectedKey, '{"__saveVersion":');
    }, { saveKey, protectedKey });
    await page.goto(url);
    await page.getByText(/這份角色資料是較新版本的網站存的/u).waitFor();
    assert.equal(await page.getByRole("button", { name: "繼續使用選角頁面", exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.ready()), false);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.list().then(items => items.length)), 0);
  } finally { await context.close(); }
  console.log("Workspace: damaged autosave, a lone protection marker and oversized UTF-8 saves allow import and creation at mobile and desktop widths. Newer saves and interrupted transactions still require retry.");
}

async function verifySharedFirstMigration(browser, url) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const oldRole = { __saveVersion: 9, class: "fighter", level: "1", characterName: "我的舊角色" };
    const oldBook = journalFixture("首次另存時搬遷的舊日誌");
    const sharedRole = { ...oldRole, characterName: "分享給我的角色" };
    await page.addInitScript(({ oldRole, oldBook }) => {
      localStorage.setItem("dndchar_autosave_v1", JSON.stringify(oldRole));
      localStorage.setItem("dnd.adventureJournal.v1", JSON.stringify(oldBook));
      const opened = window.openedMigrationDatabases = [];
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...args) {
        if (["twd20-workspace", "twd20-adventure-journal"].includes(name)) opened.push(name);
        return open.call(this, name, ...args);
      };
    }, { oldRole, oldBook });
    const short = new URL(url);
    short.hash = "#share=AbCd123";
    await context.route("https://twd20-url.ginglemisa.workers.dev/api/share/AbCd123", route => route.fulfill({
      contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(sharedRole)
    }));
    await page.goto(short.href);
    const save = page.locator("#save-shared-character-btn");
    await save.waitFor();
    assert.equal(await page.locator(".reader-toggle").count(), 0);
    assert.equal(await page.evaluate(() => window.ReferenceBook), undefined);
    assert.equal(await page.locator("#character-name-display").textContent(), sharedRole.characterName);
    assert.deepEqual(await page.evaluate(() => window.openedMigrationDatabases), []);
    assert.equal(await page.evaluate(() => dndStorage.getItem("dnd.adventureJournal.v1")), null);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.ready()), false);
    await save.click();
    await page.getByRole("button", { name: "另存新角色", exact: true }).click();
    await page.waitForURL(next => next.searchParams.has("character") && !next.hash);
    await waitCard(page);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.getActive().state.characterName), sharedRole.characterName);
    const current = await inspectCurrent(page);
    assert.equal(current.roles.length, 2);
    const local = current.roles.find(role => role.state.characterName === oldRole.characterName);
    const copied = current.roles.find(role => role.state.characterName === sharedRole.characterName);
    assert.ok(local && copied);
    const journals = new Map(current.journals);
    assert.equal(journals.get(local.id).entries[0].notes, oldBook.entries[0].notes);
    assert.equal(journals.get(copied.id)?.entries.length ?? 0, 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.raw.getItem("dnd.adventureJournal.v1"))), oldBook);
    console.log("Workspace: shares open without local databases. First save migrates old LocalStorage journals into the original role.");
  } finally { await context.close(); }
}

async function verifyWorkspace(browser, url) {
  const current = { __saveVersion: 8, class: classId, subclass: subId, level: "3", characterName: "潮汐守衛",
    __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 2 }] },
    __hitDiceUsed: { [classId]: 1 }, __userContentPicks: { [classId + "-f1"]: { options: [classId + "-f1-o1"] } } };
  const library = sample();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.addInitScript(({ state, works }) => {
      document.addEventListener("DOMContentLoaded", () => {
        window.initialSheetStyles = [".site-header", "#main-content", ".site-footer"].map(selector => {
          const style = getComputedStyle(document.querySelector(selector));
          return { selector, display: style.display, visibility: style.visibility };
        });
      }, { once: true, capture: true });
      if (localStorage.getItem("test-seeded")) return;
      localStorage.setItem("test-seeded", "yes");
      localStorage.setItem("dndchar_autosave_v1", JSON.stringify({ __saveVersion: 8, __autosaveProtected: true }));
      localStorage.setItem("dndchar_autosave_protected_v1", JSON.stringify(state));
      localStorage.setItem("dnd.userContentLibrary.v1", JSON.stringify(works));
    }, { state: current, works: library });
    await enterHome(page, url);
    for (const { selector, visibility, display } of await page.evaluate(() => window.initialSheetStyles)) {
      assert.equal(visibility, "hidden", `${selector} must be hidden while preparing the home route`);
      assert.notEqual(display, "none", `${selector} should still participate in the initial layout`);
    }
    assert.equal(await page.locator("#main-content").evaluate(node => getComputedStyle(node).display), "none");
    const title = page.getByRole("heading", { name: "選角頁面", exact: true });
    assert.equal((await title.innerText()).trim(), "", "the home masthead shows only the logo");
    assert.equal(await page.locator(".workspace-home__caption").textContent(), "角色資料會自動儲存於此瀏覽器，建議定期備份。");
    for (const width of [320, 360, 414, 520, 521, 720, 768, 1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const logo = await page.locator("#workspace-home .legal-modal-logo:visible").boundingBox();
      const reader = await page.getByRole("button", { name: "資料查閱", exact: true }).boundingBox();
      const intro = await page.getByRole("heading", { name: "我的角色", exact: true }).boundingBox();
      const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      const preferredWidth = Math.max(15 * rem, Math.min(width * 0.42, 25.5 * rem));
      const availableWidth = reader.x - logo.x - 0.5 * rem;
      assert(Math.abs(logo.width - Math.min(preferredWidth, availableWidth)) <= 1, "the logo leaves space for the reader button");
      assert(reader.height >= 44 && reader.x + reader.width <= width, "the reader button retains its touch target");
      assert(Math.abs(logo.x - intro.x) <= 1 && logo.x + logo.width <= width, "the logo aligns with the roster and fits the viewport");
      assert.equal(await title.evaluate(node => getComputedStyle(node).outlineStyle), "none");
      assert.equal(await page.locator("#spell-search-fab, #equipment-search-fab").filter({ visible: true }).count(), 0);
      // 可以安裝時多一個「加入主畫面」，只留名稱。窄螢幕換列，不超出清單也不蓋到角色。
      const tools = page.getByRole("navigation", { name: "選角頁面工具" }).locator("button, a").filter({ visible: true });
      await page.evaluate(() => { document.getElementById("pwa-menu-btn").hidden = false; });
      assert.deepEqual(await tools.allInnerTexts(), ["匯出 JSON", "自創房規資料庫", "加入主畫面", "授權聲明"]);
      const [frame, installable] = await Promise.all([page.locator(".workspace-home__roles").boundingBox(),
        tools.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))]);
      assert(installable.every(link => link.height >= 44 && link.left >= frame.x - 1 && link.right <= frame.x + frame.width + 1 && link.bottom <= frame.y), `install link fits at ${width}px`);
      await page.evaluate(() => { document.getElementById("pwa-menu-btn").hidden = true; });
      assert.deepEqual(await tools.allInnerTexts(), ["匯出 JSON", "自創房規資料庫", "授權聲明"]);
      const actions = await page.locator(".workspace-home__actions").boundingBox();
      const links = await tools.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      const roles = await page.locator(".workspace-home__roles").boundingBox();
      const guide = page.locator("#workspace-home").getByRole("button", { name: "使用說明", exact: true });
      const target = await guide.boundingBox();
      const label = await guide.locator(".workspace-home__guide-label").boundingBox();
      assert(target.height >= 44 && label.height < target.height, "the guide keeps its touch target");
      assert(await guide.locator("svg").isVisible(), "the guide retains its book icon");
      assert(Math.abs(target.y + target.height / 2 - (intro.y + intro.height / 2)) <= 1, "guide aligns with the title");
      const guideRight = target.x + target.width;
      assert(Math.abs(guideRight - (reader.x + reader.width)) <= 1, "guide aligns with the reader button");
      assert(Math.abs(guideRight - (roles.x + roles.width)) <= 1, "guide stays at the right edge of the roster");
      assert(links.every(link => link.y === links[0].y && link.y >= actions.y + actions.height && link.bottom <= roles.y));
      assert(Math.abs(links[2].right - (roles.x + roles.width)) <= 1, "tools align to the right edge of the roster");
    }
    await page.getByRole("button", { name: "新增角色", exact: true }).click();
    await page.getByText("一步步建立 1 級角色，適合新手。", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /潮汐守衛/ }).click();
    await waitCard(page);
    for (const { selector, display } of await page.evaluate(() => window.initialSheetStyles)) {
      assert.equal(display, "none", `${selector} must stay out of the layout until character restoration`);
    }
    assert.equal(await page.locator("#main-content").isVisible(), true, "opening a character reveals the sheet");
    const firstUrl = page.url();
    const firstId = new URL(firstUrl).searchParams.get("character");
    assert.equal(await page.locator("#class").inputValue(), classId);
    const resolution = [
      { effect: { kind: "healing", formula: "1d8", target: "choice" } },
      { effect: { kind: "manual", text: "記下本次回復量。" } }
    ];
    const created = await page.evaluate(steps => {
      const result = TabletopMode.addCustomTabletopAction({
        mode: "action", label: "潮汐急救", description: "依擲骰結果回復生命值。", resolution: steps
      });
      DiceRoller.setEnabled(false);
      document.getElementById("hp-display").value = "20";
      document.getElementById("hp").value = "4";
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("action");
      return result;
    }, resolution);
    assert.equal(created.ok, true);
    const actionId = `custom:${created.action.id}`;
    const actionPanel = page.locator("#tabletop-action-panel-action");
    await actionPanel.locator(`[data-action-option-key="${actionId}"]`).click();
    await actionPanel.locator(`[data-action-resolution="${actionId}"]`).click();
    await page.getByRole("dialog", { name: "潮汐急救" }).getByRole("button", { name: "自己", exact: true }).click();
    const manual = page.getByRole("dialog", { name: "潮汐急救" });
    await manual.getByLabel("手動擲骰總值").fill("7");
    await manual.getByRole("button", { name: "確定", exact: true }).click();
    await manual.getByText(/記下本次回復量/u).waitFor();
    assert.equal(await page.inputValue("#hp"), "11");
    await manual.getByRole("button", { name: "完成", exact: true }).click();
    assert.equal(await page.evaluate(async () => {
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("sheet");
      return await saveAllFields();
    }), true);
    const single = await exportFile(page, "角色備份");
    assert.equal(single.type, "character");
    assert.equal(single.character.state.__saveVersion, 12);
    assert.equal(single.character.state.__multiclass.classes[0].classId, "wizard");
    assert.equal(single.library.classes[0].id, classId);
    assert.equal(single.library.subclasses[0].id, subId);
    const prefsKey = "dnd.tabletopActionPreferences.v1";
    assert.deepEqual(JSON.parse(single.character.settings[prefsKey]).customActions[0].resolution, resolution);
    const beforeOlderPage = await page.evaluate(id => WorkspaceCharacters.get(id), firstId);
    assert.deepEqual(JSON.parse(beforeOlderPage.settings[prefsKey]).customActions[0].resolution, resolution);

    // 在獨立工作區建立同一份含自訂動作的未來版本，讓未修改的讀取端實際拒絕它。
    const reader = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await enterHome(reader, url);
      const future = await reader.evaluate(async ({ state, settings }) => {
        const copy = await WorkspaceCharacters.create(state);
        WorkspaceCharacters.openRecord({ ...copy, settings });
        return WorkspaceCharacters.save({ ...state, __saveVersion: CHARACTER_STATE_VERSION + 1 });
      }, beforeOlderPage);
      assert.deepEqual(future.settings, beforeOlderPage.settings);
      await reader.goto(roleUrl(url, future.id));
      await reader.getByText(/這份角色資料是較新版本/u).waitFor();
      assert.deepEqual(await reader.evaluate(id => WorkspaceCharacters.get(id), future.id), future,
        "a previous reader leaves the saved role and its resolution intact");
    } finally { await reader.close(); }

    const other = await context.newPage();
    await enterHome(other, url);
    await createCard(other);
    const secondId = new URL(other.url()).searchParams.get("character");
    assert.notEqual(firstId, secondId);
    assert.equal(await changeName(page, "潮汐守衛甲"), true);
    assert.equal(await changeName(other, "深林斥候乙"), true);
    assert.equal(await page.evaluate(id => WorkspaceCharacters.get(id).then(card => card.state.characterName), secondId), "深林斥候乙");

    const same = await context.newPage();
    await same.goto(roleUrl(url, firstId));
    await waitCard(same);
    assert.equal(await changeName(page, "潮汐守衛更新"), true);
    assert.equal(await changeName(same, "尚未儲存的修改"), false);
    await same.locator("#tab-lock-bar").waitFor();
    assert.equal(await same.evaluate(() => collectStateObject().characterName), "尚未儲存的修改");
    await same.close();
    assert.equal(await changeName(other, "另一張角色仍可儲存"), true);

    const collided = structuredClone(single);
    collided.library.classes[0].features[0].text = "撞號的新作品";
    Object.assign(collided.library.subclasses[0].features[0], {
      actionSeq: 1, actions: [{ n: 1, mode: "action", label: "碰撞的子職動作", level: 3 }]
    });
    collided.character.state.characterName = "從 JSON 匯入的自創角色";
    const incomingPreferences = JSON.parse(collided.character.settings[prefsKey]);
    incomingPreferences.notes = `筆記保留 ${classId} 與 ${subId}`;
    incomingPreferences.customActions.push({ id: classId, mode: "action", label: `自訂 ${classId}`, description: `說明保留 ${subId}`,
      resolution: [{ label: classId, detail: subId, effect: { kind: "damage", fixed: 1, damageType: classId, text: subId,
        add: { source: "class-level", classId } } }] });
    incomingPreferences.hiddenKeys = [`official:action:${subId}-f1-a1`, `custom:${classId}`, "official:action:dash"];
    incomingPreferences.order = { action: ["official:basic:attack", ...incomingPreferences.hiddenKeys] };
    incomingPreferences.favorites = [...incomingPreferences.hiddenKeys];
    collided.character.settings[prefsKey] = JSON.stringify(incomingPreferences);
    await importFile(page, collided);
    await page.waitForURL(next => next.searchParams.get("character") !== firstId);
    await waitCard(page);
    const importedRole = await page.evaluate(() => WorkspaceCharacters.getActive());
    const remapped = importedRole.state;
    assert.notEqual(remapped.class, classId);
    assert.notEqual(remapped.subclass, subId);
    assert.equal(remapped.__hitDiceUsed[remapped.class], 1);
    assert.equal(await page.evaluate(id => UserContent.getClassRecord(id).features[0].text, remapped.class), "撞號的新作品");
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().customActions[0].resolution), resolution);
    const remappedActionKey = `${remapped.subclass}-f1-a1`;
    const expectedPreferences = structuredClone(incomingPreferences);
    expectedPreferences.customActions[1].resolution[0].effect.add.classId = remapped.class;
    expectedPreferences.hiddenKeys[0] = `official:action:${remappedActionKey}`;
    expectedPreferences.order.action[1] = expectedPreferences.hiddenKeys[0];
    expectedPreferences.favorites[0] = expectedPreferences.hiddenKeys[0];
    assert.deepEqual(JSON.parse(importedRole.settings[prefsKey]), expectedPreferences);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences()), expectedPreferences);
    assert.equal(await page.evaluate(key => ActionPanel.getTabletopOptions("action").some(action => action.key === key), remappedActionKey), true);
    assert.equal((await page.evaluate(id => WorkspaceCharacters.get(id), firstId)).settings[prefsKey], beforeOlderPage.settings[prefsKey]);

    const journal = await importJournal(page, journalFixture());
    const book = await exportJournal(page, journal);
    assert.equal(book.entries[0].id, "journal-1");
    assert.equal(book.entries[0].notes, "日誌原文");
    await journal.locator('[data-journal-action="close"]').click();
    const differentJournal = await importJournal(other, journalFixture("另一角色同頁 ID 的獨立內容"));
    assert.equal((await exportJournal(other, differentJournal)).entries[0].notes, "另一角色同頁 ID 的獨立內容");
    await differentJournal.locator('[data-journal-action="close"]').click();
    assert.deepEqual((await exportFile(page, "角色備份")).journal, book);
    const works = await exportFile(page, "自創房規資料庫");
    const full = await exportFile(page, "全部");
    assert.equal(full.characters.length, 3);
    assert.deepEqual(full.library, works.library);
    const roleId = new URL(page.url()).searchParams.get("character");
    assert.deepEqual(full.journals.find(entry => entry.roleId === roleId).book, book);
    assert.equal(full.journals.find(entry => entry.roleId === secondId).book.entries[0].notes, "另一角色同頁 ID 的獨立內容");

    const shared = await page.evaluate(() => collectShareState());
    assert.equal(JSON.stringify(shared).includes("日誌原文"), false);
    const short = new URL(url);
    short.hash = "#share=AbCd123";
    await context.route("https://twd20-url.ginglemisa.workers.dev/api/share/AbCd123", route => route.fulfill({
      contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(shared)
    }));
    const viewer = await context.newPage();
    await viewer.addInitScript(() => { window.DecompressionStream = undefined; });
    await viewer.goto(short.href);
    await viewer.locator("#save-shared-character-btn").waitFor();
    assert.equal(await viewer.locator("#class").inputValue(), remapped.class);
    assert.equal(await viewer.locator("#class").isDisabled(), true);
    assert.equal(await viewer.evaluate(() => WorkspaceCharacters.ready()), false);
    assert.deepEqual(await viewer.evaluate(() => TabletopMode.getTabletopActionPreferences().customActions[0].resolution), resolution);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.list().then(items => items.length)), 3);
    await viewer.locator("#save-shared-character-btn").click();
    await viewer.getByRole("button", { name: "另存新角色", exact: true }).click();
    await viewer.waitForURL(next => next.searchParams.has("character") && !next.hash);
    await waitCard(viewer);
    assert.equal(await viewer.evaluate(() => WorkspaceCharacters.list().then(items => items.length)), 4);
    console.log("Workspace: v8 migration, character-only dependencies, collision remapping, distinct and same-card tabs, three backup options, standalone journals and readonly shortcode passed.");
    return { single, works, book, full, roleId };
  } finally { await context.close(); }
}

async function inspectCurrent(page) {
  return page.evaluate(async () => {
    const [roles, library, journals] = await Promise.all([
      WorkspaceCharacters.list(), Twd20Data.readLibrary(),
      Twd20Data.transaction(Twd20Data.JOURNAL_STORES, "readonly", AdventureJournal.readAllFrom)
    ]);
    return { roles, library: library.value, journals: [...journals].map(([owner, state]) => [owner, state.book]) };
  });
}

async function verifyEquipmentRemaps(browser, url) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const sword = "星劍(自訂)";
    const dagger = "星匕(自訂)";
    const swordId = "user-item-00000001";
    const localDaggerId = "user-item-00000002";
    const incomingDaggerId = "user-item-00000003";
    const weapon = (id, name, dice) => ({ id, kind: "weapon", name, rarity: "common", weapon: {
      category: "simple", kind: "melee", damage: { dice, type: "slashing" }, properties: ["light"], mastery: "迅切"
    } });
    const inventory = daggerId => ({ version: 1, equipped: { mainHand: "sword", offHand: "dagger" }, items: [
      { uid: "sword", itemId: sword, magic: { id: swordId }, quantity: 1 },
      { uid: "dagger", itemId: dagger, magic: { id: daggerId }, quantity: 1 },
      { uid: "note", name: dagger, desc: sword, quantity: 1 },
      { uid: "other", itemId: "長劍", quantity: 1 }
    ] });
    const roleId = "equipment-collision";
    const state = { __saveVersion: 9, characterName: sword, class: "fighter", level: "1", mainHand: sword, offHand: dagger,
      "fighter-weapon-mastery-pick-1": sword, __inventory: inventory(localDaggerId) };
    const backup = { ...format, version: 2, type: "character", character: { id: roleId, updatedAt: 1, state, settings: {} },
      library: { version: 3, items: [weapon(swordId, "星劍", "1d8"), weapon(localDaggerId, "星匕", "1d4")] } };
    await enterHome(page, url);
    await importFile(page, backup);
    await page.waitForURL(next => next.searchParams.get("character") === roleId);
    await waitCard(page);
    await enterHome(page, url);
    const [localRole] = (await inspectCurrent(page)).roles;

    const incoming = { ...backup,
      character: { ...backup.character, state: { ...state, __inventory: inventory(incomingDaggerId) } },
      library: { version: 3, items: [weapon(swordId, "星劍", "1d12"), weapon(incomingDaggerId, "星匕", "1d6")] } };
    const copiedRoleId = `${roleId}-import-1`;
    // 保持在選角頁面，重複匯入前瀏覽器沒有機會將頁面的預設選項存進匯入的角色。
    const combined = { ...format, version: 2, type: "all", characters: [incoming.character], library: incoming.library, journals: [] };
    await importFile(page, combined, { confirm: false });
    const preview = page.getByRole("dialog", { name: "匯入預覽", exact: true });
    for (const name of ["星劍(2)", "星匕(2)"]) await preview.getByText(name, { exact: true }).waitFor();
    await preview.getByRole("button", { name: "合併並匯入", exact: true }).click();
    await page.getByText("已完成匯入。", { exact: true }).first().waitFor();
    const beforeRepeat = await inspectCurrent(page);
    await page.evaluate(() => AppDialog.dismissToasts({}));
    await importFile(page, incoming);
    await page.waitForURL(next => next.searchParams.get("character") === copiedRoleId);
    await waitCard(page);
    const afterRepeat = await inspectCurrent(page);
    assert.deepEqual(afterRepeat.roles.map(role => role.id), beforeRepeat.roles.map(role => role.id));
    assert.deepEqual(afterRepeat.library, beforeRepeat.library, "repeating the same role backup reuses both equipment copies");
    assert.deepEqual(await page.evaluate(id => WorkspaceCharacters.get(id), roleId), localRole);
    const copies = await page.evaluate(() => UserContent.getItems().filter(item => ["1d12", "1d6"].includes(item.weapon?.damage.dice)));
    const swordCopy = copies.find(item => item.weapon.damage.dice === "1d12").name + "(自訂)";
    const daggerCopy = copies.find(item => item.weapon.damage.dice === "1d6").name + "(自訂)";
    const copyNames = copies.map(item => item.name).sort();
    assert.equal(swordCopy, "星劍(2)(自訂)");
    assert.equal(daggerCopy, "星匕(2)(自訂)");
    const current = await page.evaluate(() => WorkspaceCharacters.getActive().state);
    assert.equal(current.characterName, sword);
    assert.equal(current.mainHand, swordCopy);
    assert.equal(current.offHand, daggerCopy);
    assert.equal(current["fighter-weapon-mastery-pick-1"], swordCopy);
    assert.deepEqual(current.__inventory.equipped, incoming.character.state.__inventory.equipped);
    assert.deepEqual(current.__inventory.items.slice(2), incoming.character.state.__inventory.items.slice(2));
    assert.notEqual(current.__inventory.items[0].magic.id, swordId);
    assert.equal(current.__inventory.items[0].itemId, swordCopy);
    assert.equal(current.__inventory.items[1].magic.id, incomingDaggerId);
    assert.equal(current.__inventory.items[1].itemId, daggerCopy);
    assert.equal(await page.locator("#mainHand").inputValue(), swordCopy);
    assert.equal(await page.evaluate(() => getWeaponDefinition(document.getElementById("mainHand").value).damage.dice), "1d12");
    assert.deepEqual(await page.evaluate(() => collectShareState().__userContent.items.map(item => item.name).sort()), copyNames);

    await enterHome(page, url);
    await importFile(page, { __saveVersion: 8, characterName: "舊版裝備選擇", class: "fighter", level: "1", mainHand: sword,
      droppedHands: { offHand: dagger }, __userContent: incoming.library });
    await page.waitForURL(next => next.searchParams.has("character"));
    await waitCard(page);
    const legacy = await page.evaluate(() => WorkspaceCharacters.getActive().state);
    assert.equal(legacy.mainHand, swordCopy);
    assert.equal(legacy.droppedHands.offHand, daggerCopy);
    assert.equal(await page.locator("#mainHand").inputValue(), swordCopy);
    assert.deepEqual((await exportFile(page, "角色備份")).library.items.map(item => item.name).sort(), copyNames);
    console.log("Workspace: new and legacy equipment references follow renamed works, repeated imports reuse both copies, and existing roles stay intact.");
  } finally { await context.close(); }
}

async function dismissImportFailure(page) {
  const error = page.getByRole("dialog", { name: "匯入失敗", exact: true });
  await error.waitFor();
  const content = await error.textContent();
  await error.getByRole("button", { name: "知道了", exact: true }).click();
  return content;
}

async function verifyJsonImportErrors(browser, url) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  try {
    await enterHome(page, url);
    const before = await inspectCurrent(page);
    const upload = text => ({ name: "data.json", mimeType: "application/json", buffer: Buffer.from(text) });
    const syntax = page.getByRole("dialog", { name: "無法讀取這份 JSON", exact: true });
    for (const [text, hint] of [
      [" ", /沒有 JSON/u], ["```json\n{}\n```", /Markdown/u],
      ['{\r\n  "private-note": [1,\r\n  ]}', /第 3 行第 3 欄.*逗號/su],
      ['{"private-note": [1}', /括號不成對.*\]/su],
      ['{"private-note": ["}\\"["', /尚未關閉.*\] \}/su],
      ['{"private-note": "abc', /結尾雙引號/u],
      ['{ "version" 9, "feats":[] }', /第 1 行第 13 欄.*缺少冒號/su],
      ['{"a": [1 2]}', /第 1 行第 10 欄.*缺少逗號/su],
      ['{"a": 1 "private-note": 2}', /逗號/u],
      ['{"a": 1} private-note', /結尾還有其他內容/u]
    ]) {
      await page.locator("#import-json-file").setInputFiles(upload(text));
      const message = await syntax.textContent();
      assert.match(message, hint);
      assert.doesNotMatch(message, /private-note/u);
      await syntax.getByRole("button", { name: "取消", exact: true }).click();
    }
    const version = await page.evaluate(() => UserContent.VERSION);
    const library = { version, subclasses: [{ id: "invalid-code", name: "霧谷觀察者", nameEn: "Watcher", source: "private-note",
      classId: "barbarian", features: [3, 6, 10, 14].map(level => ({ level, name: "觀察", nameEn: "Watch", text: "private-note" })) }] };
    for (const [data, reason] of [
      [[], /最外層.*物件/u], [{ library }, /format.*twd20-backup/u],
      [{ ...format, type: "library", version: 99, library }, /最外層 version/u],
      [{ ...format, type: "library", library: [] }, /library.*物件/u],
      [{ version, subclasses: {} }, /subclasses.*陣列/u],
      [{ version, feats: [{ id: "user-feat-hint0001", type: "origin", name: "觀潮", effects: [
        { name: "潮聲", text: "private-note", hints: [{ panels: ["overview"] },
          { panels: ["skills"], modeCondition: { feature: 1, options: [1] } }] }
      ] }] }, /feats\[0\].*effects\[0\]\.hints\[1\]\.modeCondition\.feature.*單選/su],
      [{ __userContent: { version, feats: [{ id: "invalid-code" }] } }, /__userContent\.feats\[0\].*user-feat-/su],
      [library, /請檢查 subclasses\[0\].*user-sc-/su]
    ]) {
      await importFile(page, data, { confirm: false });
      const message = await dismissImportFailure(page);
      assert.match(message, reason);
      assert.doesNotMatch(message, /private-note|invalid-code/u);
    }
    await page.getByRole("button", { name: "自創房規資料庫", exact: true }).click();
    const [picker] = await Promise.all([page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "從檔案加入房規", exact: true }).click()]);
    await picker.setFiles(upload(JSON.stringify({ ...format, type: "library", library })));
    const body = page.getByRole("dialog", { name: "匯入失敗" }).locator(".app-dialog__body");
    assert.equal(await body.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    const message = await dismissImportFailure(page);
    assert.match(message, /library\.subclasses\[0\]/u);
    for (const field of ["user-sc-", "classId", "shortName", "featureSeq", ...library.subclasses[0].features.map((_, i) => `features[${i}].n`)]) {
      assert.ok(message.includes(field), field);
    }
    assert.doesNotMatch(message, /private-note|invalid-code|霧谷觀察者/u);
    assert.deepEqual(await inspectCurrent(page), before, "拒絕匯入後工作區保持原樣");
    assert.equal(await page.getByRole("dialog", { name: "匯入預覽" }).count(), 0);
  } finally { await page.close(); }
}

async function verifyHomeLibraryImport(browser, url, full) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await enterHome(page, url);
    assert.equal(await page.locator("[data-autosave-bound=true]").count(), 0, "home has no blank character autosave");
    await page.getByRole("button", { name: "自創房規資料庫", exact: true }).click();
    const [picker] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "從檔案加入房規", exact: true }).click()
    ]);
    await picker.setFiles({ name: "full.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(full)) });
    await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
    await page.waitForFunction(id => !!UserContent.getClassRecord(id), classId);
    const stored = await inspectCurrent(page);
    assert.deepEqual(stored.library, full.library);
    assert.deepEqual(stored.roles, []);
    assert.deepEqual(stored.journals, []);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

// 攔下統計物件，只在測試程序裡記錄。
async function verifyHomebrewUsageEvents(browser, url, { full, single, roleId }) {
  const feats = count => ({ ...format, type: "library", library: { version: 1, feats: Array.from({ length: count }, (_, i) => ({
    id: `user-feat-usage00${i}`, name: `統計${i}`, type: "general", effects: [{ name: "效果", text: "說明" }] })) } });
  const open = async () => {
    const context = await browser.newContext();
    const events = [];
    await context.exposeBinding("recordUsage", (_source, args) => { events.push(args); });
    await context.addInitScript(() => {
      const seen = new Set();
      const track = (...args) => { void window.recordUsage(args); return true; };
      const api = { track, trackOnce: (...args) => !seen.has(args[0]) && Boolean(seen.add(args[0])) && track(...args),
        observeHp() {}, suspendHpTracking: () => () => {} };
      Object.defineProperty(window, "twAnalytics", { get: () => api, set() {} });
    });
    const page = await context.newPage();
    // 每步只比對新增的事件，多等一次讀取確認沒有多送。
    const expectEvents = async (names, message) => {
      for (let i = 0; i < 100 && events.length < names.length; i++) await page.waitForTimeout(50);
      await page.evaluate(() => WorkspaceCharacters.list());
      await page.waitForTimeout(200);
      assert.deepEqual(events.splice(0).sort(), names.map(name => [name]).sort(), message);
    };
    await enterHome(page, url);
    return { context, page, expectEvents };
  };

  const home = await open();
  try {
    const { page, expectEvents } = home;
    await expectEvents([], "沒有房規時不送");
    await importFile(page, feats(4));
    await expectEvents(["homebrew_json_import"], "4 筆還不算大量自創");
    await enterHome(page, url);
    await expectEvents([], "回選角頁不重報匯入");
    await importFile(page, feats(5));
    await expectEvents(["homebrew_json_import", "homebrew_library_5"], "第 5 筆起回報，沒有角色使用");
    await exportFile(page, "全部");
    await expectEvents([], "全部備份不計");
    await exportFile(page, "自創房規資料庫");
    await expectEvents(["homebrew_json_export"]);
    await importFile(page, full);
    await page.waitForFunction(id => WorkspaceCharacters.list().then(items => items.some(item => item.id === id)), roleId);
    await expectEvents(["homebrew_in_use", "homebrew_class_in_use"], "角色使用自創職業，只送事件名稱");
    await enterHome(page, url);
    await expectEvents(["homebrew_library_5", "homebrew_in_use", "homebrew_class_in_use"], "下次回選角頁再回報目前狀態");
  } finally { await home.context.close(); }

  const card = await open();
  try {
    const { page, expectEvents } = card;
    await importFile(page, single);
    await waitCard(page);
    await expectEvents(["character_json_import"], "匯入角色");
    await exportFile(page, "角色備份");
    await expectEvents(["character_json_export"], "角色頁匯出角色");
    await clickMenuEntry(page, "#user-library-btn");
    const [picker] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "從檔案加入房規", exact: true }).click()
    ]);
    await picker.setFiles({ name: "works.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(feats(1))) });
    await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
    await expectEvents(["homebrew_json_import"], "角色頁匯入房規");
  } finally { await card.context.close(); }
  console.log("Workspace: homebrew and character file usage events, threshold and in-use detection passed.");
}

async function verifyBackupTransactions(browser, url, { full, single, works, book, roleId }) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await enterHome(page, url);
    await importFile(page, full);
    await page.waitForFunction(() => WorkspaceCharacters.list().then(items => items.length === 3));
    assert.deepEqual(await exportFile(page, "全部"), full);
    await importFile(page, works);
    await page.getByRole("dialog", { name: "匯入預覽" }).waitFor({ state: "hidden" });
    assert.deepEqual(await exportFile(page, "自創房規資料庫"), works);
    await page.goto(roleUrl(url, roleId));
    await waitCard(page);
    const journal = await importJournal(page, book);
    assert.deepEqual(await exportJournal(page, journal), book);
    const selectBook = async value => {
      await page.evaluate(() => AppDialog.dismissToasts({}));
      const [picker] = await Promise.all([page.waitForEvent("filechooser"), journal.locator('[data-journal-action="import"]').click()]);
      await picker.setFiles({ name: "journal.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) });
      return page.getByRole("dialog", { name: "如何匯入冒險日誌？", exact: true });
    };
    const extra = journalFixture("另一場冒險", "extra-page");
    const previewJournal = await selectBook(extra);
    await previewJournal.getByRole("button", { name: "加在頁末", exact: true }).click();
    await page.getByText("已完成匯入。", { exact: true }).waitFor();
    const appended = await exportJournal(page, journal);
    assert.deepEqual(appended.entries.map(entry => entry.id), [...book.entries.map(entry => entry.id), "extra-page"]);
    const others = (await inspectCurrent(page)).journals.filter(([id]) => id !== roleId);
    const replace = async () => {
      const preview = await selectBook(book);
      await preview.getByRole("button", { name: "取代整本日誌…", exact: true }).click();
      return page.getByRole("alertdialog", { name: "取代整本冒險日誌？", exact: true });
    };
    const confirmation = await replace();
    await confirmation.getByText(`目前角色的冒險日誌 · ${appended.entries.length} 頁 → ${book.entries.length} 頁`, { exact: true }).waitFor();
    assert.equal(await confirmation.getByRole("button", { name: "取代冒險日誌", exact: true }).isDisabled(), true);
    await confirmation.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await exportJournal(page, journal), appended);
    const confirmed = await replace();
    await confirmed.getByLabel("略過備份，繼續取代").check();
    await confirmed.getByRole("button", { name: "取代冒險日誌", exact: true }).click();
    await page.getByText("已完成匯入。", { exact: true }).waitFor();
    assert.deepEqual(await exportJournal(page, journal), book);
    assert.deepEqual((await inspectCurrent(page)).journals.filter(([id]) => id !== roleId), others);
    await journal.locator('[data-journal-action="close"]').click();
    await enterHome(page, url);
    const before = await inspectCurrent(page);

    // Fail after writes to earlier stores have already been queued in the same transaction.
    const changed = structuredClone(full);
    changed.characters = [{ ...single.character, id: "transaction-new", state: { ...single.character.state, characterName: "必須回滾" } }];
    changed.library.feats.push(makeWorkspaceLibrary().feats[0]);
    changed.journals = [{ roleId: "transaction-new", book: journalFixture("寫入失敗的日誌", "journal-after-failure") }];
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.put;
      window.undoWorkspaceFailure = () => { IDBObjectStore.prototype.put = original; };
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "journalMeta") throw new DOMException("Synthetic disk quota", "QuotaExceededError");
        return original.apply(this, args);
      };
    });
    await importFile(page, changed);
    assert.match(await dismissImportFailure(page), /儲存空間不足/);
    await page.evaluate(() => window.undoWorkspaceFailure());
    assert.deepEqual(await inspectCurrent(page), before, "an injected journal write failure aborts the roles and works already queued");

    const replacement = { ...format, version: 2, type: "all", library: { version: 2 },
      characters: Array.from({ length: 32 }, (_, i) => ({ id: "replacement-" + i, updatedAt: i,
        state: { __saveVersion: 8, characterName: "取代角色 " + i }, settings: {} })),
      journals: [{ roleId: "replacement-1", book: journalFixture("現有日誌將被明確取代") },
        { roleId: "replacement-3", book: journalFixture("舊角色檔未附日誌，這頁應保留") }] };
    const openReplacement = async () => {
      await importFile(page, replacement, { confirm: false });
      await page.getByRole("button", { name: "查看取代影響", exact: true }).click();
      const dialog = page.getByRole("alertdialog");
      await dialog.waitFor();
      const confirm = dialog.getByRole("button", { name: "取代全部資料", exact: true });
      assert.equal(await confirm.isDisabled(), true);
      await dialog.getByRole("checkbox", { name: /略過備份/ }).check();
      assert.equal(await confirm.isEnabled(), true);
      return { dialog, confirm };
    };
    let approval = await openReplacement();
    await approval.dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await inspectCurrent(page), before);

    approval = await openReplacement();
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.add;
      window.undoWorkspaceFailure = () => { IDBObjectStore.prototype.add = original; };
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === "characters" && args[0]?.id === "replacement-1") throw new DOMException("Synthetic disk failure", "UnknownError");
        return original.apply(this, args);
      };
    });
    await approval.confirm.click();
    await dismissImportFailure(page);
    await page.evaluate(() => window.undoWorkspaceFailure());
    assert.deepEqual(await inspectCurrent(page), before, "a failed full replacement rolls back the character store clear");

    approval = await openReplacement();
    await approval.confirm.click();
    await page.waitForFunction(() => WorkspaceCharacters.list().then(roles => roles.length === 32));
    const after = await inspectCurrent(page);
    assert.ok(after.roles.every(role => role.id.startsWith("replacement-")));
    assert.equal(after.library.classes.length, 0);
    assert.equal(after.journals.filter(([, journal]) => journal.entries.length).length, 2);

    await importFile(page, single, { confirm: false });
    await page.getByRole("button", { name: "查看取代影響", exact: true }).click();
    const pick = page.getByRole("alertdialog", { name: "取代一張角色卡？", exact: true });
    const replaceOne = pick.getByRole("button", { name: "取代角色並匯入", exact: true });
    await pick.getByRole("checkbox", { name: /略過備份/ }).check();
    assert.equal(await replaceOne.isDisabled(), true, "a backup decision alone does not select a card");
    await pick.getByRole("combobox", { name: "選擇要取代的角色卡" }).selectOption("replacement-1");
    await replaceOne.click();
    await page.waitForURL(next => Boolean(next.searchParams.get("character")));
    await waitCard(page);
    const afterOne = await inspectCurrent(page);
    assert.equal(afterOne.roles.length, 32);
    assert.equal(afterOne.roles.some(role => role.id === "replacement-1"), false);
    assert.equal(afterOne.roles.some(role => role.id === "replacement-2"), true);
    assert.equal(afterOne.library.classes[0].id, classId);
    assert.equal(afterOne.journals.some(([id]) => id === "replacement-1"), false);

    const largerLibrary = makeWorkspaceLibrary();
    assert.equal(await page.evaluate(async value => (await UserContent.replaceLibrary(value)).ok, largerLibrary), true);
    const newVersion = structuredClone(single);
    newVersion.library.classes[0].features[0].text = "與已滿的資料庫不同的版本";
    const oldRoute = page.url();
    await importFile(page, newVersion, { confirm: false });
    await page.getByRole("button", { name: "查看取代影響", exact: true }).click();
    const both = page.getByRole("alertdialog", { name: "取代角色卡與房規庫？", exact: true });
    await both.getByRole("combobox", { name: "選擇要取代的角色卡" }).selectOption("replacement-2");
    await both.getByRole("checkbox", { name: /略過備份/ }).check();
    await both.getByRole("button", { name: "取代角色與房規並匯入", exact: true }).click();
    await page.waitForURL(next => next.href !== oldRoute);
    await waitCard(page);
    const afterBoth = await inspectCurrent(page);
    assert.equal(afterBoth.roles.length, 32);
    assert.equal(afterBoth.roles.some(role => role.id === "replacement-2"), false);
    assert.equal(afterBoth.roles.some(role => role.id === "replacement-3"), true);
    assert.equal(afterBoth.library.classes.length, 1);
    assert.equal(afterBoth.library.classes[0].features[0].text, "與已滿的資料庫不同的版本");
    const oldRoleFile = { ...format, type: "character", library: { version: 3 }, character: {
      id: "old-character-only", updatedAt: 0, state: { __saveVersion: 8, characterName: "只有角色的備份" }, settings: {} } };
    await importFile(page, oldRoleFile, { confirm: false });
    await page.getByRole("button", { name: "查看取代影響", exact: true }).click();
    const preserve = page.getByRole("alertdialog", { name: "取代一張角色卡？", exact: true });
    await preserve.getByRole("combobox").selectOption("replacement-3");
    await preserve.getByText(/原有的冒險日誌會保留/u).waitFor();
    await preserve.getByRole("checkbox", { name: /略過備份/ }).check();
    await preserve.getByRole("button", { name: "取代角色並匯入", exact: true }).click();
    await page.waitForURL(next => next.searchParams.get("character") === "old-character-only");
    await waitCard(page);
    assert.equal((await exportFile(page, "角色備份")).journal.entries[0].notes, "舊角色檔未附日誌，這頁應保留");
    console.log("Workspace: all/library/journal reimport, replacement confirmation and cancellation, quota rollback and successful atomic replacement passed.");
  } finally { await context.close(); }
}

async function verifyCapacity(browser, url) {
  const context = await browser.newContext();
  const targetBytes = limit - 4096;
  const library = makeWorkspaceLibrary({ targetBytes });
  const initial = { ...format, type: "library", library };
  try {
    const page = await context.newPage();
    await enterHome(page, url);
    await importFile(page, initial);
    await page.waitForFunction(() => UserContent.getLibrary().classes.length === 6);
    const file = await exportFile(page, "自創房規資料庫");
    const bytes = Buffer.byteLength(JSON.stringify(file.library));
    assert.ok(bytes > targetBytes - 1024 && bytes < limit, "the exported normalized library is near the UTF-8 limit");
    assert.deepEqual(file.library, { ...library, version: 11 });
    const clean = await browser.newContext();
    try {
      const target = await clean.newPage();
      await enterHome(target, url);
      await importFile(target, file);
      await target.waitForFunction(() => UserContent.getLibrary().classes.length === 6);
      assert.deepEqual(await exportFile(target, "自創房規資料庫"), file);
    } finally { await clean.close(); }
    console.log("Workspace: near-limit " + bytes + " UTF-8 bytes and six large custom classes round-trip passed.");
  } finally { await context.close(); }
}

async function verifyJournalAssignmentAndDeletion(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const oldBook = journalFixture("只有舊日誌，等玩家選擇角色");
  try {
    const page = await context.newPage();
    await page.addInitScript(book => {
      if (sessionStorage.getItem("unassigned-seeded")) return;
      sessionStorage.setItem("unassigned-seeded", "yes");
      localStorage.setItem("dnd.adventureJournal.v1", JSON.stringify(book));
    }, oldBook);
    await enterHome(page, url);
    const oldExport = page.getByRole("button", { name: "匯出舊日誌", exact: true });
    const [download] = await Promise.all([page.waitForEvent("download"), oldExport.click()]);
    assert.equal(JSON.parse(await fs.readFile(await download.path(), "utf-8")).entries[0].notes, oldBook.entries[0].notes);
    await createCard(page);
    const firstUrl = page.url();
    const firstId = new URL(firstUrl).searchParams.get("character");
    const offer = page.getByRole("dialog", { name: /舊日誌/u });
    await offer.getByRole("button", { name: "稍後", exact: true }).click();
    await changeName(page, "保留日誌角色");
    await enterHome(page, url);
    await page.getByRole("button", { name: "分配舊日誌", exact: true }).click();
    const assignment = page.getByRole("dialog", { name: /分配舊日誌/u });
    await assignment.getByRole("combobox").selectOption(firstId);
    await assignment.getByRole("button", { name: "分配日誌", exact: true }).click();
    await oldExport.waitFor({ state: "hidden" });
    await createCard(page);
    const secondId = new URL(page.url()).searchParams.get("character");
    await changeName(page, "要刪除的角色");
    const journal = await importJournal(page, journalFixture("要刪的是這本"));
    await journal.locator('[data-journal-action="close"]').click();
    const stale = await context.newPage();
    await stale.goto(roleUrl(url, secondId));
    await waitCard(stale);
    const staleJournal = await openJournal(stale);
    await staleJournal.locator('[data-journal-action="edit"]').click();
    await staleJournal.locator("#journal-notes").fill("另一分頁尚未保存");
    await clickMenuEntry(page, "#clear-storage-btn");
    const deletion = page.getByRole("alertdialog", { name: "刪除角色？", exact: true });
    await deletion.getByText(/要刪除的角色.*冒險日誌/u).waitFor();
    const [backup] = await Promise.all([page.waitForEvent("download"), deletion.getByRole("button", { name: "匯出角色備份", exact: true }).click()]);
    const saved = JSON.parse(await fs.readFile(await backup.path(), "utf-8"));
    assert.equal(saved.character.id, secondId);
    assert.equal(saved.journal.entries[0].notes, "要刪的是這本");
    await deletion.getByRole("button", { name: "刪除角色", exact: true }).click();
    await page.getByRole("button", { name: /保留日誌角色/u }).waitFor();
    const orphanFile = { name: "journal.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(journalFixture("不能匯入已刪除的角色"))) };
    await staleJournal.locator("#journal-import-file").setInputFiles(orphanFile);
    await stale.getByRole("dialog", { name: "如何匯入冒險日誌？", exact: true }).getByRole("button", { name: "加在頁末", exact: true }).click();
    assert.match(await dismissImportFailure(stale), /這張角色卡已刪除或取代/u);
    await staleJournal.locator('[data-journal-action="save"]').click();
    await stale.getByText(/原存檔已保留|其他分頁已更新|角色.*刪除/u).last().waitFor();
    assert.equal(await staleJournal.locator("#journal-notes").inputValue(), "另一分頁尚未保存");
    const after = await inspectCurrent(page);
    assert.deepEqual(after.roles.map(role => role.id), [firstId]);
    assert.deepEqual(after.journals.map(([id, book]) => [id, book.entries[0].notes]), [[firstId, oldBook.entries[0].notes]]);
    await stale.close();

    await createCard(page);
    const emptyId = new URL(page.url()).searchParams.get("character");
    const oldPage = await context.newPage();
    await oldPage.goto(roleUrl(url, emptyId));
    await waitCard(oldPage);
    const emptyJournal = await openJournal(oldPage);
    await emptyJournal.getByRole("button", { name: "新增一頁", exact: true }).click();
    await emptyJournal.locator("#journal-notes").fill("被刪角色尚未提交的首頁");
    await emptyJournal.locator("#journal-import-file").setInputFiles(orphanFile);
    const preview = oldPage.getByRole("dialog", { name: "如何匯入冒險日誌？", exact: true });
    await preview.waitFor();
    await clickMenuEntry(page, "#clear-storage-btn");
    await page.getByRole("alertdialog", { name: "刪除角色？", exact: true }).getByRole("button", { name: "刪除角色", exact: true }).click();
    await page.locator("#workspace-home .workspace-home__actions").waitFor();
    await preview.getByRole("button", { name: "加在頁末", exact: true }).click();
    assert.match(await dismissImportFailure(oldPage), /這張角色卡已刪除或取代/u);
    assert.equal((await inspectCurrent(page)).journals.some(([id]) => id === emptyId), false);
    await importFile(page, { ...format, type: "character", library: { version: 3 },
      character: { id: emptyId, updatedAt: 0, state: { __saveVersion: 9, characterName: "同 ID 重建的角色" }, settings: {} } });
    await page.waitForURL(next => next.searchParams.get("character") === emptyId);
    await waitCard(page);
    await emptyJournal.locator('[data-journal-action="save"]').click();
    await oldPage.getByText(/其他分頁已更新日誌/u).last().waitFor();
    assert.equal(await emptyJournal.locator("#journal-notes").inputValue(), "被刪角色尚未提交的首頁");
    assert.deepEqual((await exportFile(page, "角色備份")).journal.entries, [], "reusing a deleted ID cannot resurrect an unsaved empty-book draft");
    console.log("Workspace: unassigned journal export and assignment, per-card deletion and backup, stale standalone imports and independent identical page IDs passed.");
  } finally { await context.close(); }
}

async function verifyJournalCapacity(browser, url) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await enterHome(page, url);
    const roles = Array.from({ length: 4 }, (_, index) => ({ id: `large-journal-${index}`, updatedAt: index,
      state: { __saveVersion: 9, characterName: `大型日誌 ${index}` }, settings: {} }));
    const payload = "團".repeat(2600000);
    const fixture = { ...format, version: 2, type: "all", characters: roles,
      library: makeWorkspaceLibrary({ targetBytes: limit - 4096 }),
      journals: roles.slice(0, 3).map(({ id }, index) => ({ roleId: id, book: journalFixture(index + payload) })) };
    await importFile(page, fixture);
    await page.waitForFunction(() => WorkspaceCharacters.list().then(roles => roles.length === 4));
    await page.goto(roleUrl(url, roles[3].id));
    await waitCard(page);
    await page.locator("#import-json-file").setInputFiles({ name: "over-journal-cap.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(journalFixture("團".repeat(700000)))) });
    await page.getByRole("dialog", { name: "這份檔案超過上限", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    const file = await exportFile(page, "全部");
    assert.equal(file.journals.filter(({ book }) => book.entries.length > 0).length, 3);
    assert.ok(Buffer.byteLength(JSON.stringify(file)) > 38 * 1024 * 1024);
    const clean = await browser.newContext();
    try {
      const target = await clean.newPage();
      await enterHome(target, url);
      await importFile(target, file);
      await target.waitForFunction(() => WorkspaceCharacters.list().then(roles => roles.length === 4));
      assert.deepEqual(await exportFile(target, "全部"), file);
    } finally { await clean.close(); }
    console.log("Workspace: multi-megabyte character journals and a near-limit library round-trip. Aggregate overflow leaves the existing books intact.");
  } finally { await context.close(); }
}

async function verifyGuideSettings(browser, url) {
  const page = await browser.newPage();
  const intro = "dnd.fieldDetailsIntroSeen.v1";
  const prompt = "dnd.classFeaturePromptDisabled.v1";
  const settings = () => page.evaluate(([a, b]) => [dndStorage.getItem(a), dndStorage.getItem(b)], [intro, prompt]);
  try {
    await page.addInitScript(([a, b]) => {
      localStorage.setItem(a, "1");
      localStorage.setItem(b, "true");
    }, [intro, prompt]);
    await enterHome(page, url);
    assert.equal(await page.locator(".workspace-character").count(), 0, "old device preferences alone never create a role");
    await createCard(page);
    assert.deepEqual(await settings(), ["0", null], "device preferences do not override new characters");
    await page.evaluate(async () => {
      markFieldDetailsIntroSeen();
      dndStorage.setItem(CLASS_FEATURE_PROMPT_DISABLED_KEY, "true");
      await flushPendingAutosave();
    });
    const saved = await exportFile(page, "角色備份");
    assert.deepEqual([saved.character.settings[intro], saved.character.settings[prompt]], ["1", "true"]);
    const share = await page.evaluate(() => JSON.stringify(collectShareState()));
    assert(!share.includes(intro) && !share.includes(prompt));
    await enterHome(page, url);
    await createCard(page);
    assert.deepEqual(await settings(), ["0", null]);
    await enterHome(page, url);
    saved.character.id = "imported-guides";
    await importFile(page, saved);
    await waitCard(page);
    assert.deepEqual(await settings(), ["1", "true"], "backup preserves the two per-character preferences");
    await enterHome(page, url);
    saved.character.id = "older-backup";
    delete saved.character.settings[intro];
    delete saved.character.settings[prompt];
    await importFile(page, saved);
    await waitCard(page);
    assert.deepEqual(await settings(), [null, null]);
    assert(await page.evaluate(() => isFieldDetailsIntroSeen()), "a pre-update backup skips the intro");
  } finally { await page.close(); }
  console.log("Workspace: independent guide settings, legacy defaults, backup and share boundaries passed.");
}

function verifyRuleIdBaseline() {
  const { checkRuleIdBaseline } = require("./tools/content/rule-ids");
  const { readYamlFile } = require("./tools/content/yaml");
  const read = name => readYamlFile(path.join(__dirname, "content/srd", name));
  const reference = require("./tools/reference-data").loadReferenceData();
  const core = read("rules/core.yaml");
  const quickBuild = read("quick-build.yaml");
  assert.deepEqual(checkRuleIdBaseline(reference, core, quickBuild), []);
  for (const field of ["conditions", "hazards"]) {
    const [first, ...rest] = reference[field];
    const changed = { ...reference, [field]: [{ ...first, key: first.key + "2" }, ...rest] };
    const problems = checkRuleIdBaseline(changed, core, quickBuild);
    assert.equal(problems.length, 2, field + " rename must report both the lost and the new key");
    assert.ok(problems.some(message => message.includes(first.key) && !message.includes(first.key + "2")));
  }
  const moved = structuredClone(reference);
  const { basic, bonus } = moved.actions.options;
  const action = basic.shift();
  bonus.push(action);
  const problems = checkRuleIdBaseline(moved, core, quickBuild);
  assert.equal(problems.length, 2, "moving an action changes its saved preference key");
  assert.ok(problems.some(message => message.includes("basic:" + action.key)));
  assert.ok(problems.some(message => message.includes("bonus:" + action.key)));
  const hidden = structuredClone(reference);
  const movement = hidden.actions.options.movement;
  const climbing = movement.find(item => item.key === "climbing");
  hidden.actions.options.movement = movement.filter(item => item !== climbing);
  hidden.actions.tabletop.movement.push({ ...climbing, buttonTag: "移動" });
  const missing = checkRuleIdBaseline(hidden, core, quickBuild);
  assert.ok(missing.some(message => message.includes("通用動作") && message.includes("movement:climbing")),
    "a tabletop-only key cannot stand in for a referenced sheet action");
}

async function verifyRebuiltCharacterFields(browser, url) {
  verifyRuleIdBaseline();
  const page = await browser.newPage();
  try {
    await enterHome(page, url);
    await createCard(page);
    const initial = await page.evaluate(async () => {
      applyStateObject({ __saveVersion: 12, class: "fighter", level: "6", background: "soldier",
        "point-buy-background": "criminal", activeConditions: ["blinded", "burning"], "prof-運動": true });
      const draft = document.getElementById("point-buy-background").value;
      const change = (id, value) => {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
      };
      change("class", "ranger");
      change("level", "3");
      // 先提交職業與等級，確保只有新下拉選單的 change 會觸發下一次存檔。
      if (!await saveAllFields()) throw new Error("initial save failed");
      change("language-extra-2", "common-sign");
      return { draft, dirty: autosaveDirty };
    });
    assert.equal(initial.dirty, true, "a rebuilt language choice schedules its own autosave");
    assert.equal(initial.draft, "", "old point buy drafts are ignored");
    await page.waitForFunction(() => !autosaveDirty, null, { polling: 250, timeout: 25000 });
    assert.equal(await page.evaluate(async () => {
      const card = await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id);
      return card.state["language-extra-2"];
    }), "common-sign", "the language is committed before pagehide can flush it");
    await reloadAsOwner(page);
    await waitCard(page);
    const { state, shared } = await page.evaluate(() => ({ state: collectStateObject(), shared: collectShareState() }));
    for (const data of [state, shared]) {
      assert.equal(data["language-extra-2"], "common-sign");
      assert.equal(data.background, "soldier");
      assert.equal(Object.hasOwn(data, "point-buy-background"), false);
      assert.equal(data["prof-運動"], true);
    }
    assert.deepEqual(state.activeConditions, ["blinded", "burning"]);
  } finally { await page.close(); }
  console.log("Workspace: rebuilt language autosave, legacy fields, conditions and hazards passed.");
}

async function main() {
  const server = serve();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/?analytics=owner";
  const engine = process.argv.includes("--webkit") ? webkit : chromium;
  const browser = await engine.launch();
  try {
    if (!process.argv.includes("--capacity-only")) {
      await verifyReferenceReader(browser, url);
      await verifyReferenceWindow(browser, url);
      if (process.argv.includes("--reference-only")) return;
      await verifyJsonImportErrors(browser, url);
      await verifyRebuiltCharacterFields(browser, url);
      await verifyGuideSettings(browser, url);
      await verifyLegacyMigrationRetry(browser, url);
      await verifyLegacyLibraryReadFailure(browser, url);
      await verifyDamagedLegacyAutosave(browser, url);
      await verifySharedFirstMigration(browser, url);
      await verifyEquipmentRemaps(browser, url);
      const examples = await verifyWorkspace(browser, url);
      await verifyHomeLibraryImport(browser, url, examples.full);
      await verifyHomebrewUsageEvents(browser, url, examples);
      await verifyBackupTransactions(browser, url, examples);
      await verifyJournalAssignmentAndDeletion(browser, url);
    }
    if (!process.argv.includes("--no-capacity")) {
      await verifyCapacity(browser, url);
      await verifyJournalCapacity(browser, url);
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
