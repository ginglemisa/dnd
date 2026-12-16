// 先 npm run build，再執行 node validate-custom-class-attunement.js。
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet } = require("./tools/regression-workspace");

const LEGACY = "dndchar_autosave_v1";
const PROTECTED = "dndchar_autosave_protected_v1";
const CLASS = {
  id: "user-cl-attune01", name: "織環師", shortName: { medium: "織環", narrow: "環", pdf: "環" },
  hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"],
  skills: { choose: 2, from: ["察覺", "求生", "運動"] }, proficiencies: {}, multiclass: {}, subclassLevels: [],
  spellcasting: { progression: "none" }, featureSeq: 3,
  features: [
    { n: 1, level: 3, name: "四環", text: "你可以同調第四件物品。", attunementLimit: 4 },
    { n: 2, level: 6, name: "五環", text: "你可以同調第五件物品。", attunementLimit: 5 },
    { n: 3, level: 8, name: "六環", text: "你可以同調第六件物品。", attunementLimit: 6 }
  ]
};
const ROLE = { class: CLASS.id, level: "2", race: "human", background: "soldier",
  __spellManagement: { version: 2, manual: false, entries: [] } };
const ITEM_IDS = ["ring-of-protection", "cloak-of-protection", "bracers-of-defense", "stone-of-good-luck",
  "periapt-of-wound-closure", "amulet-of-health"];
const ITEMS = ITEM_IDS.map((id, index) => ({ uid: "item-" + index, quantity: 1, magic: { id } }));
const STACK = { uid: "headbands", quantity: 2, magic: { id: "headband-of-intellect" } };
const DUPLICATE = { uid: "duplicate-ring", quantity: 2, magic: { id: "ring-of-protection" } };

async function ready(page) {
  await page.waitForFunction(() => document.getElementById("alignment").dataset.autosaveBound === "true" && autosaveLockState !== "starting");
}

async function open(page, url) {
  await gotoWorkspaceSheet(page, url);
  await ready(page);
  const close = page.locator("#legal-close-btn");
  if (await close.isVisible()) await close.click();
}

async function snapshot(page) {
  return page.evaluate(() => ({
    capacity: Inventory.getAttunement(), uids: Inventory.entries().filter(item => item.attuned).map(item => item.uid),
    button: document.getElementById("attunement-open").textContent,
    warning: document.getElementById("attunement-open").classList.contains("is-over-limit")
  }));
}

async function verifyAttuning(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await open(page, url);
    const limits = await page.evaluate(async ({ record, role, items, stack, duplicate }) => {
      const added = await UserContent.replaceLibrary({ version: 2, classes: [record] });
      if (!added.ok) throw new Error(JSON.stringify(added));
      applyStateObject({ ...role, __inventory: { version: 1, items: [...items, stack, duplicate] } });
      const level = document.getElementById("level");
      const go = value => {
        level.value = value;
        level.dispatchEvent(new Event("change", { bubbles: true }));
        return Inventory.getAttunement().max;
      };
      return [[Inventory.getAttunement().max, go("3"), go("6"), go("8")], items.map(item => Inventory.setAttuned(item.uid, true)),
        Inventory.setAttuned(stack.uid, true)];
    }, { record: CLASS, role: ROLE, items: ITEMS, stack: STACK, duplicate: DUPLICATE });
    assert.deepEqual(limits, [[3, 4, 5, 6], Array(6).fill("ok"), "stack"]);
    assert.deepEqual(await snapshot(page), { capacity: { count: 6, max: 6, needed: true, over: false },
      uids: ITEMS.map(item => item.uid), button: "同調 6/6", warning: false });

    const attunement = page.locator('[data-variant="attunement"]');
    const slots = attunement.getByRole("combobox");
    await page.evaluate(() => InventoryUI.openAttunementDialog(document.getElementById("attunement-open")));
    assert.equal(await slots.count(), 6);
    const limit = attunement.locator(".app-dialog__header").getByText("上限 6 件，選了立即生效。", { exact: true });
    await limit.waitFor();
    assert.equal(await limit.getAttribute("aria-live"), "polite");
    assert.equal(await slots.nth(1).locator('option[value="duplicate-ring"]').evaluate(option => option.disabled), true);
    const inventory = () => page.evaluate(() => Inventory.getState());
    const before = await inventory();
    await slots.nth(1).evaluate(select => {
      select.value = "duplicate-ring";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(await inventory(), before, "a forbidden duplicate cannot detach the old item or split the new stack");
    await attunement.getByRole("alert").getByText("同一種魔法物品只能同調 1 件。", { exact: true }).waitFor();
    await slots.nth(5).selectOption(STACK.uid);
    const replaced = await inventory();
    const newHeadband = replaced.items.find(item => item.magic.id === STACK.magic.id && item.attuned);
    assert.notEqual(newHeadband.uid, STACK.uid);
    assert.equal(replaced.items.find(item => item.uid === STACK.uid).quantity, 1);
    assert.deepEqual(replaced.items.filter(item => item.attuned).map(item => item.uid), [...ITEMS.slice(0, 5).map(item => item.uid), newHeadband.uid]);
    await attunement.getByRole("button", { name: "完成", exact: true }).click();

    await page.locator("#level").selectOption("3");
    assert.deepEqual((await snapshot(page)).capacity, { count: 6, max: 4, needed: true, over: true });
    await page.locator("#level").selectOption("8");
    assert.deepEqual((await snapshot(page)).capacity, { count: 6, max: 6, needed: true, over: false });
    // 改成一般職業，並用實際匯出建立另一個裝置的第一份角色。
    await page.locator("#class").selectOption("fighter");
    assert.deepEqual((await snapshot(page)).capacity, { count: 6, max: 3, needed: true, over: true });
    assert.equal(await page.evaluate(() => saveAllFields()), true, "儲存同調的六件物品");
    await page.locator("#utility-menu-toggle").click();
    await page.locator("#export-json-btn").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"), page.getByRole("button", { name: "角色備份", exact: true }).click()
    ]);
    const exported = JSON.parse(await fs.readFile(await download.path(), "utf8"));
    const exportedState = exported.character.state;
    assert.equal(exportedState.class, "fighter");
    assert.equal(exportedState.__inventory.items.filter(item => item.attuned).length, 6);
    await page.reload();
    await ready(page);
    assert.deepEqual(await inventory(), exportedState.__inventory);
    await page.evaluate(() => InventoryUI.openAttunementDialog(document.getElementById("attunement-open")));
    assert.equal(await slots.count(), 6);
    assert.equal(await attunement.locator(".attunement-over").textContent(), "目前已同調 6 件，超過上限 3 件。請先結束同調，騰出空位後才能新增。");
    const over = await inventory();
    await slots.nth(1).selectOption(ITEMS[5].uid);
    assert.deepEqual(await inventory(), over, "a failed over-limit replacement leaves the existing attunements intact");
    await slots.nth(5).selectOption("");
    assert.equal((await snapshot(page)).capacity.count, 5);
    await attunement.getByRole("button", { name: "完成", exact: true }).click();

    const boundary = await page.evaluate(({ role, items, stack, duplicate }) => {
      const full = [...items.map(item => ({ ...item, attuned: true })),
        { uid: "seventh", quantity: 1, attuned: true, itemId: "長劍", magic: { id: "defender" } }, stack, duplicate];
      while (full.length < Inventory.LIMITS.items) full.push({ uid: "note-" + full.length, name: "便條", quantity: 1 });
      applyStateObject({ ...role, level: "8", __inventory: { version: 1, items: full } });
      const before = JSON.stringify(Inventory.getState());
      const results = [Inventory.setAttunementSlot(items[0].uid, stack.uid), Inventory.setAttunementSlot(items[1].uid, duplicate.uid)];
      return { results, untouched: before === JSON.stringify(Inventory.getState()),
        ids: Inventory.entries().filter(item => item.attuned).map(item => item.uid) };
    }, { role: ROLE, items: ITEMS, stack: STACK, duplicate: DUPLICATE });
    assert.deepEqual(boundary, { results: [{ status: "full" }, { status: "duplicate" }], untouched: true, ids: ITEMS.map(item => item.uid) });

    await verifyImportAndShare(browser, url, exported);
  } finally {
    await page.close();
  }
}

async function verifyImportAndShare(browser, url, exported) {
  const context = await browser.newContext();
  try {
    const imported = await context.newPage();
    await imported.goto(url);
    await imported.locator("#workspace-home .workspace-home__actions").waitFor();
    const legacyKeys = () => imported.evaluate(keys => keys.map(key => localStorage.getItem(key)), [LEGACY, PROTECTED]);
    assert.deepEqual(await legacyKeys(), [null, null]);
    await imported.locator("#import-json-file").setInputFiles({
      name: "six-attunements.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported))
    });
    await imported.getByRole("button", { name: "合併並匯入", exact: true }).click();
    await imported.waitForURL(next => Boolean(next.searchParams.get("character")));
    await ready(imported);
    const saved = await imported.evaluate(() => WorkspaceCharacters.get(WorkspaceCharacters.getActive().id));
    assert.equal(saved.state.class, "fighter");
    assert.deepEqual(saved.state.__inventory, exported.character.state.__inventory);
    assert.deepEqual(await legacyKeys(), [null, null], "匯入角色不寫回舊的 autosave 格位");
    assert.deepEqual(await imported.evaluate(() => WorkspaceCharacters.list().then(roles => roles.map(role => role.id))), [saved.id]);
    const expected = { capacity: { count: 6, max: 3, needed: true, over: true }, button: "同調 6/3", warning: true,
      uids: exported.character.state.__inventory.items.filter(item => item.attuned).map(item => item.uid) };
    assert.deepEqual(await snapshot(imported), expected);
    await imported.reload();
    await ready(imported);
    assert.deepEqual(await snapshot(imported), expected);

    const hash = await imported.evaluate(() => encodeStateToHash(collectShareState()));
    const shared = await context.newPage();
    await gotoWorkspaceSheet(shared, url + hash);
    await shared.waitForFunction(() => window.SHARE_MODE === true && Inventory.getAttunement().count === 6);
    assert.deepEqual(await snapshot(shared), expected);
    await shared.evaluate(() => InventoryUI.openAttunementDialog(document.getElementById("attunement-open")));
    const dialog = shared.locator('[data-variant="attunement"]');
    await dialog.locator(".app-dialog__header").getByText("上限 3 件，僅供查看。", { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("combobox").count(), 0);
    assert.equal(await dialog.locator(".attunement-slot--readonly").count(), 6);
    assert.equal(await shared.evaluate(uid => Inventory.setAttuned(uid, false), expected.uids[0]), "unavailable");
    assert.deepEqual(await snapshot(imported), expected);
  } finally {
    await context.close();
  }
}

async function verifyLiveDialog(browser, url, width) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  try {
    const owner = await context.newPage();
    await open(owner, url);
    await owner.evaluate(async ({ role, record, items, stack }) => {
      const added = await UserContent.replaceLibrary({ version: 2, classes: [record] });
      if (!added.ok) throw new Error(JSON.stringify(added));
      applyStateObject({ ...role, level: "8", __inventory: { version: 1,
        items: [...items.map((item, index) => ({ ...item, attuned: index < 3 })), stack] } });
    }, { role: ROLE, record: CLASS, items: ITEMS, stack: STACK });
    const writer = await context.newPage();
    await writer.goto(url);
    await writer.locator("#workspace-home .workspace-home__actions").waitFor();
    const setLimit = max => writer.evaluate(async ({ record, max }) => {
      const features = record.features.map(({ attunementLimit, ...feature }) =>
        attunementLimit <= max ? { ...feature, attunementLimit } : feature);
      const write = await UserContent.replaceLibrary({ version: 2, classes: [{ ...record, features }] });
      if (!write.ok) throw new Error(JSON.stringify(write));
    }, { record: CLASS, max });

    await owner.evaluate(() => InventoryUI.openAttunementDialog(document.getElementById("attunement-open")));
    const dialog = owner.locator('[data-variant="attunement"]');
    const slots = dialog.getByRole("combobox");
    const awaitLimit = n => dialog.locator(".app-dialog__header").getByText(`上限 ${n} 件，選了立即生效。`, { exact: true }).waitFor();
    const focused = () => dialog.evaluate(element => [element.contains(document.activeElement),
      document.activeElement?.getAttribute("aria-label"), document.activeElement?.value]);
    await slots.nth(5).focus();
    await setLimit(4);
    await awaitLimit(4);
    assert.equal(await slots.count(), 4, "trailing empty slots contract after a separate tab edits the content");
    assert.deepEqual(await focused(), [true, "同調第 4 格", ""], "focus moves to the nearest remaining slot");

    await setLimit(6);
    await awaitLimit(6);
    assert.equal(await slots.count(), 6, "the same opened view expands if the other tab restores the limit");
    for (const index of [3, 4, 5]) await slots.nth(index).selectOption(ITEMS[index].uid);
    await slots.nth(5).focus();
    await setLimit(3);
    await awaitLimit(3);
    assert.equal(await slots.count(), 6, "already attuned items remain visible even after the live limit falls");
    assert.deepEqual(await focused(), [true, "同調第 6 格", ITEMS[5].uid]);

    await slots.nth(5).selectOption(STACK.uid);
    const error = dialog.getByRole("alert");
    await error.getByText("同時最多同調 3 件魔法物品，請先結束其他物品的同調。", { exact: true }).waitFor();
    assert.equal(await error.locator("..").getByRole("combobox").getAttribute("aria-label"), "同調第 6 格");
    assert.deepEqual(await focused(), [true, "同調第 6 格", ITEMS[5].uid], "rejecting a selection preserves the keyboard focus and the attunement");
    assert.equal(await owner.locator("#app-toast").getByText("同時最多同調 3 件魔法物品，請先結束其他物品的同調。", { exact: true }).count(), 0);
    const done = dialog.getByRole("button", { name: "完成", exact: true });
    assert.equal(await done.evaluate(button => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), true, "inline feedback does not cover the confirm button");
    await done.click();
    await dialog.waitFor({ state: "detached" });
  } finally {
    await context.close();
  }
}

async function main() {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp" };
  const server = http.createServer(async (req, res) => {
    const relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).slice(1);
    const file = path.resolve(__dirname, relative);
    const type = types[path.extname(file)];
    if (!file.startsWith(__dirname + path.sep) || !type
      || /(?:^|[\\/])(?:private|node_modules)(?:[\\/]|$)|\.private\./i.test(relative)) return res.writeHead(404).end();
    try {
      const bytes = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const url = "http://127.0.0.1:" + server.address().port + "/index.html?analytics=owner";
    await verifyAttuning(browser, url);
    await verifyLiveDialog(browser, url, 1100);
    await verifyLiveDialog(browser, url, 375);
    console.log("同調上限：3／4／5／6 件、原子換物、降級、完整 JSON、重整、分享與跨分頁開啟中的桌機及手機視窗通過。");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
