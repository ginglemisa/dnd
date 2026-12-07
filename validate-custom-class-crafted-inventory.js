// 先 npm run build，再執行 node validate-custom-class-crafted-inventory.js。
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet } = require("./tools/regression-workspace");

const ORIGIN = { classId: "user-cl-craft001", featureId: "user-cl-craft001-f1", optionId: "user-cl-craft001-f1-o1", expiry: "nextLongRest" };
const ROLE = { __saveVersion: 7, class: "fighter", level: "4", race: "human", background: "soldier",
  __spellManagement: { version: 2, manual: false, entries: [] } };
const PROTECTED = "dndchar_autosave_protected_v1";
const LEGACY = "dndchar_autosave_v1";

async function open(page, url) {
  await gotoWorkspaceSheet(page, url);
  await page.waitForFunction(() => document.getElementById("alignment").dataset.autosaveBound === "true");
  const close = page.locator("#legal-close-btn");
  if (await close.isVisible()) await close.click();
}

async function verifyCraftedEquipment(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  try {
    await page.addInitScript(({ key, role }) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(role));
    }, { key: LEGACY, role: ROLE });
    await open(page, url);
    const boot = await page.evaluate(async ({ source, legacy, protectedKey }) => {
      const migrated = JSON.parse(getStoredCharacterAutosave());
      const request = InventoryUI.getCraftingItemRequest({ kind: "magic", id: "sun-blade" });
      if (!Inventory.add([request])) throw new Error("無法新增普通的陽炎劍");
      const normal = Inventory.entries().find(item => item.magic?.id === "sun-blade").uid;
      if (!Inventory.setAttuned(normal, true) || !await saveAllFields()) throw new Error("無法保存普通的陽炎劍");
      const saved = JSON.parse(getStoredCharacterAutosave());
      const beforePlan = JSON.stringify(Inventory.getState());
      const plan = Inventory.planCraftedItem(request, source);
      const previewUnchanged = beforePlan === JSON.stringify(Inventory.getState());
      if (!plan.ok) throw new Error(JSON.stringify(plan));
      const made = await runCraftedInventoryTransaction(() => Inventory.commitCraftedPlan(plan));
      if (!made.ok) throw new Error(JSON.stringify(made));
      return { normal, crafted: made.created.uid, migrated, saved, previewUnchanged,
        legacySeed: JSON.parse(localStorage.getItem(legacy)), legacyProtected: localStorage.getItem(protectedKey) };
    }, { source: ORIGIN, legacy: LEGACY, protectedKey: PROTECTED });
    assert.deepEqual(boot.migrated, { ...ROLE, __saveVersion: 12, "magic-item-acquire": true });
    assert.deepEqual(boot.legacySeed, ROLE, "搬遷之後保留原始第七版 autosave，成品也不覆寫它");
    assert.equal(boot.legacyProtected, null, "成品存到角色資料庫，不另開舊保護格");
    assert.equal(boot.saved.__saveVersion, 12);
    assert.equal(boot.saved.__inventory.equipped, undefined);
    assert.equal(boot.previewUnchanged, true);
    assert.notEqual(boot.normal, boot.crafted);

    await page.evaluate(uid => InventoryUI.openItemDialog(uid), boot.crafted);
    await page.locator('[data-variant="inventory-item"]').getByRole("button", { name: /^裝備陽炎劍/ }).click();
    await page.locator('[data-variant="inventory-equip"]').getByRole("button", { name: "主手", exact: true }).click();
    const saved = await page.evaluate(async ({ normal, crafted }) => {
      const invalid = mutations => mutations.map(mutate => {
        const state = collectStateObject();
        mutate(state.__inventory, state.__inventory.items.find(entry => entry.uid === crafted));
        try { validateCharacterState(state); return false; } catch { return true; }
      });
      return {
        rejected: invalid([
          (_, item) => { item.quantity = 2; },
          (_, item) => { item.crafted.featureId = "user-cl-other000-f1"; },
          (_, item) => { item.crafted.optionId = "user-cl-craft001-f2-o1"; },
          (_, item) => { item.crafted.expiry = 1; },
          (_, item) => { item.crafted.extra = "junk"; },
          (_, item) => { item.uid = normal; },
          inventory => { inventory.equipped.mainHand = "absent"; },
          inventory => { inventory.equipped.offHand = inventory.equipped.mainHand; },
          inventory => { inventory.textOnly = true; }
        ]),
        writes: await saveAllFields(),
        inventory: JSON.parse(getStoredCharacterAutosave()).__inventory,
        effects: Inventory.getEntry(crafted).attuned === true,
        canChangeQuantity: Inventory.update(crafted, { quantity: 2 }),
        canWash: Inventory.replaceEntry(crafted, { name: "陽炎劍" }),
        canForge: Inventory.replaceEntry(normal, { itemId: "長劍", crafted: Inventory.getEntry(crafted).crafted }),
        canConvert: Inventory.setTextOnly(true)
      };
    }, { normal: boot.normal, crafted: boot.crafted });
    assert.deepEqual(saved.rejected, Array(9).fill(true));
    assert.equal(saved.writes, true);
    assert.deepEqual(saved.inventory.equipped, { mainHand: boot.crafted });
    assert.deepEqual(saved.inventory.items.find(item => item.uid === boot.crafted).crafted, ORIGIN);
    assert.deepEqual([saved.effects, saved.canChangeQuantity, saved.canWash, saved.canForge, saved.canConvert], [false, false, false, false, null]);

    await open(page, url);
    const restored = await page.evaluate(({ normal, crafted }) => {
      const before = Inventory.getState();
      const plain = Inventory.getEntry(normal);
      const timed = Inventory.getEntry(crafted);
      const drop = dropHeldEquipment();
      const picked = restoreHeldEquipment(drop.saved);
      const after = Inventory.getState();
      return { before, after, plain, timed, drop, picked };
    }, boot);
    assert.deepEqual(restored.before, saved.inventory);
    assert.deepEqual(restored.after, saved.inventory);
    assert.equal(restored.plain.attuned, true);
    assert.equal(restored.plain.slot, undefined);
    assert.equal(restored.timed.slot, "mainHand");
    assert.deepEqual(restored.drop.saved.uids, { mainHand: boot.crafted });
    assert.equal(restored.picked.restored.length, 1);

    const recovery = await page.evaluate(async ({ protectedKey, legacy, normal, crafted, origin }) => {
      Inventory.add({ itemId: "長劍", magic: { id: "defender" }, quantity: 1 }, { newStack: true });
      const defender = Inventory.entries().find(item => item.magic?.id === "defender").uid;
      Inventory.setAttuned(defender, true);
      const alternate = document.getElementById("offHandAsMain");
      alternate.checked = true;
      alternate.dispatchEvent(new Event("change", { bubbles: true }));
      const offHand = document.getElementById("offHand");
      offHand.value = MagicItemCatalog.getDisplayName("defender", { base: "長劍" });
      offHand.dispatchEvent(new Event("change", { bubbles: true }));
      if (!Inventory.setBonusTransfer(defender, 2)) throw new Error("無法設定防禦者的 AC 加值");
      if (!await saveAllFields()) throw new Error("無法儲存配額測試的快照");
      const keys = [legacy, protectedKey];
      const roleId = WorkspaceCharacters.getActive().id;
      const stored = async () => JSON.stringify([await WorkspaceCharacters.get(roleId), keys.map(key => localStorage.getItem(key))]);
      const read = () => JSON.stringify(collectStateObject());
      const before = read();
      const bytes = await stored();
      const nativePut = IDBObjectStore.prototype.put;
      const failure = new DOMException("test quota reached", "QuotaExceededError");
      let failedWrites = 0;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "characters") {
          failedWrites++;
          throw failure;
        }
        return nativePut.apply(this, args);
      };
      let failed;
      try {
        failed = await runCraftedInventoryTransaction(() => Inventory.commitCraftedPlan(Inventory.planCraftedExpiration()));
      } finally {
        IDBObjectStore.prototype.put = nativePut;
      }
      const rollback = read() === before && bytes === await stored();
      const defenderAfterRollback = Inventory.getBonusTransfer(defender);
      const expired = await runCraftedInventoryTransaction(() => Inventory.commitCraftedPlan(Inventory.planCraftedExpiration()));
      const expiredSlot = document.getElementById("mainHand").value;
      const request = InventoryUI.getCraftingItemRequest({ kind: "magic", id: "sun-blade" });
      const next = await runCraftedInventoryTransaction(() => Inventory.commitCraftedPlan(Inventory.planCraftedItem(request, origin)));
      const left = Inventory.getEntry(normal);
      const stale = Inventory.planCraftedExpiration();
      Inventory.update(next.created.uid, { in: "" });
      Inventory.add({ itemId: "短劍" });
      return { failed, failedWrites, rollback, defenderAfterRollback, expired, expiredSlot, next, left,
        stale: Inventory.commitCraftedPlan(stale), oldGone: !Inventory.getEntry(crafted) };
    }, { normal: boot.normal, crafted: boot.crafted, origin: ORIGIN, protectedKey: PROTECTED, legacy: LEGACY });
    assert.deepEqual(recovery.failed, { ok: false, reason: "storage" });
    assert.ok(recovery.failedWrites > 0, "確實攔截角色資料庫的寫入");
    assert.equal(recovery.rollback, true);
    assert.deepEqual(recovery.defenderAfterRollback, { value: 2, max: 3 });
    assert.deepEqual(recovery.expired.removed.map(item => item.uid), [boot.crafted]);
    assert.equal(recovery.expiredSlot, "");
    assert.equal(recovery.left.attuned, true);
    assert.equal(recovery.oldGone, true);
    assert.equal(recovery.next.ok, true);
    assert.notEqual(recovery.next.created.uid, boot.crafted);
    assert.deepEqual(recovery.stale, { ok: false, reason: "stale" });

    const hands = await page.evaluate(async source => {
      Inventory.add({ itemId: "盾牌" });
      Inventory.add({ itemId: "巨劍" });
      const ordinary = Inventory.entries().find(item => item.itemId === "巨劍").uid;
      const plan = Inventory.planCraftedItem({ itemId: "巨劍" }, source);
      const created = await runCraftedInventoryTransaction(() => Inventory.commitCraftedPlan(plan));
      if (!created.ok) throw new Error(JSON.stringify(created));
      const shield = document.getElementById("main2Shield");
      if (shield.disabled) throw new Error("無法配置雙手武器確認測試的盾牌");
      shield.checked = true;
      shield.dispatchEvent(new Event("change", { bubbles: true }));
      return { ordinary, created: created.created.uid, before: Inventory.getState().equipped };
    }, ORIGIN);
    const askToEquip = async () => {
      await page.evaluate(uid => InventoryUI.openItemDialog(uid), hands.created);
      await page.locator('[data-variant="inventory-item"]').getByRole("button", { name: "裝備巨劍", exact: true }).click();
      await page.locator('[data-variant="inventory-equip"]').getByRole("button", { name: "主手", exact: true }).click();
    };
    const decision = page.getByRole("alertdialog", { name: "卸下盾牌？" });
    await askToEquip();
    await decision.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => Inventory.getState().equipped), hands.before);
    await askToEquip();
    await decision.getByRole("button", { name: "繼續", exact: true }).click();
    const afterBothHands = await page.evaluate(uid => ({ slots: Inventory.getState().equipped, ordinary: Inventory.getEntry(uid) }), hands.ordinary);
    assert.deepEqual(afterBothHands.slots, { mainHand: hands.created, offHand: hands.before.offHand });
    assert.equal(afterBothHands.ordinary.slot, undefined);

    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const sharing = await page.context().newPage();
    await gotoWorkspaceSheet(sharing, url + hash);
    await sharing.waitForFunction(() => window.SHARE_MODE === true && Inventory.getState().items.some(item => item.crafted));
    const readonly = await sharing.evaluate(source => {
      const before = JSON.stringify(Inventory.getState());
      const request = InventoryUI.getCraftingItemRequest({ kind: "magic", id: "sun-blade" });
      const denied = [Inventory.planCraftedItem(request, source), Inventory.planCraftedExpiration(), Inventory.commitCraftedPlan({})];
      return { denied, unchanged: before === JSON.stringify(Inventory.getState()) };
    }, ORIGIN);
    assert.deepEqual(readonly.denied, Array(3).fill({ ok: false, reason: "readonly" }));
    assert.equal(readonly.unchanged, true);
    await sharing.close();
  } finally {
    await context.close();
  }
}

async function verifyTemplatesAndContents(browser, url) {
  const page = await browser.newPage();
  try {
    await open(page, url);
    const single = await page.evaluate(role => {
      applyStateObject(role);
      Inventory.add({ itemId: "長劍" });
      return Inventory.entries().find(entry => entry.itemId === "長劍").uid;
    }, ROLE);
    const chooseHand = async (action, hand) => {
      await page.evaluate(uid => InventoryUI.openItemDialog(uid), single);
      await page.locator('[data-variant="inventory-item"]').getByRole("button", { name: action, exact: true }).click();
      await page.locator('[data-variant="inventory-equip"]').getByRole("button", { name: hand, exact: true }).click();
    };
    await chooseHand("裝備長劍", "主手");
    await chooseHand("換手長劍", "副手");
    assert.equal(await page.evaluate(uid => Inventory.getEntry(uid).slot, single), "offHand");
    await page.evaluate(() => Inventory.add({ itemId: "長劍" }));
    await chooseHand("換手長劍", "主手");
    const ordinaryHands = await page.evaluate(() => Inventory.entries().filter(entry => entry.itemId === "長劍")
      .map(entry => [entry.uid, entry.slot]));
    assert.equal(ordinaryHands.find(([uid]) => uid === single)[1], "offHand");
    assert.ok(ordinaryHands.some(([uid, slot]) => uid !== single && slot === "mainHand"));

    const beforeRemoval = await page.evaluate(async ({ role, origin }) => {
      applyStateObject({ ...role, characterName: "模板測試角色" });
      const item = { id: "user-item-newblade", kind: "weapon", name: "試作鏈刃", rarity: "common",
        weapon: { category: "martial", kind: "melee", damage: { dice: "1d8", type: "slashing" }, properties: ["finesse"], mastery: "失衡", weight: "3 磅" } };
      const write = await UserContent.replaceLibrary({ version: 2, items: [item] });
      if (!write.ok) throw new Error(JSON.stringify(write));
      const request = InventoryUI.getCraftingItemRequest({ kind: "magic", id: item.id });
      const weaponPlan = Inventory.planCraftedItem(request, { ...origin, expiry: "keep" });
      if (!weaponPlan.ok) throw new Error(JSON.stringify({ weaponPlan, request }));
      const blade = Inventory.commitCraftedPlan(weaponPlan).created;
      const expected = Inventory.getEquipmentValue(blade);
      const excluded = Inventory.planCraftedItem({ ...request, itemId: "長劍" }, origin);
      const gear = InventoryUI.getCraftingItemRequest({ kind: "gear", id: "背包" });
      Inventory.add({ name: "外箱", container: true });
      const outer = Inventory.entries().find(entry => entry.name === "外箱").uid;
      const first = Inventory.commitCraftedPlan(Inventory.planCraftedItem(gear, origin)).created;
      const replace = Inventory.planCraftedItem(gear, origin, { replaceUid: first.uid });
      const replacement = Inventory.commitCraftedPlan(replace).created;
      const nested = Inventory.commitCraftedPlan(Inventory.planCraftedItem(gear, origin)).created;
      Inventory.move(replacement.uid, { into: outer });
      Inventory.move(nested.uid, { into: replacement.uid });
      Inventory.add({ itemId: "短劍" }, { into: nested.uid });
      const oldContent = Inventory.entries().find(entry => entry.itemId === "短劍").uid;
      const expiration = Inventory.planCraftedExpiration();
      const expired = Inventory.commitCraftedPlan(expiration);
      const newContents = Inventory.getEntry(oldContent).in;
      const undid = Inventory.rollbackCraftedPlan(expired);
      const originalContents = Inventory.getEntry(oldContent).in;
      const mainHand = document.getElementById("mainHand");
      mainHand.value = expected;
      const change = new Event("change", { bubbles: true });
      change.inventoryEquipmentUid = blade.uid;
      mainHand.dispatchEvent(change);
      const stateBeforeRemove = JSON.parse(JSON.stringify(collectStateObject()));
      const original = Inventory.getEntry(blade.uid);
      if (!await saveAllFields()) throw new Error("無法儲存自創模板的裝備實例");
      window.pendingTemplateRemoval = UserContent.replaceLibrary({ version: 2 });
      return { blade, expected, excluded, replacement, first, nested, oldContent, expired, outer, newContents, undid, originalContents,
        original, stateBeforeRemove, item };
    }, { role: ROLE, origin: ORIGIN });
    const removal = page.getByRole("alertdialog", { name: "移除「試作鏈刃」？", exact: true });
    await removal.getByText("模板測試角色", { exact: true }).waitFor();
    await removal.getByRole("button", { name: "移除作品", exact: true }).click();
    const afterRemoval = await page.evaluate(async ({ stateBeforeRemove, blade, item }) => {
      const removedLibrary = await window.pendingTemplateRemoval;
      applyStateObject(stateBeforeRemove);
      const missing = Inventory.getEntry(blade.uid);
      const savedSelection = document.getElementById("mainHand").value;
      const unknown = MagicItemCatalog.get(item.id) === null;
      const repairedLibrary = await UserContent.replaceLibrary({ version: 2, items: [item] });
      const recoveredValue = Inventory.getEquipmentValue(Inventory.getEntry(blade.uid));
      return { removedLibrary, missing, savedSelection, unknown, repairedLibrary, recoveredValue };
    }, beforeRemoval);
    const result = { ...beforeRemoval, ...afterRemoval };
    assert.equal(result.blade.itemId, "試作鏈刃(自訂)");
    assert.equal(result.expected, result.blade.itemId);
    assert.deepEqual(result.excluded, { ok: false, reason: "template" });
    assert.notEqual(result.replacement.uid, result.first.uid);
    assert.deepEqual(result.expired.removed.map(item => item.uid), [result.replacement.uid, result.nested.uid]);
    assert.deepEqual(result.expired.relocated, [{ uid: result.oldContent, from: result.nested.uid, to: result.outer }]);
    assert.equal(result.newContents, result.outer);
    assert.equal(result.undid, true);
    assert.equal(result.originalContents, result.nested.uid);
    assert.equal(result.removedLibrary.ok, true);
    assert.equal(result.original.slot, "mainHand");
    assert.deepEqual(result.missing, result.original);
    assert.equal(result.savedSelection, result.expected);
    assert.equal(result.unknown, true);
    assert.equal(result.repairedLibrary.ok, true);
    assert.equal(result.recoveredValue, result.expected);
    await page.evaluate(uid => InventoryUI.openItemDialog(uid), result.blade.uid);
    await page.locator('[data-variant="inventory-item"]').getByRole("button", { name: "換手試作鏈刃", exact: true }).click();
    await page.locator('[data-variant="inventory-equip"]').getByRole("button", { name: "副手", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => Inventory.getState().equipped), { offHand: result.blade.uid });
  } finally {
    await page.close();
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
      const data = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const url = "http://127.0.0.1:" + server.address().port + "/index.html?analytics=owner";
    await verifyCraftedEquipment(browser, url);
    await verifyTemplatesAndContents(browser, url);
    console.log("製成品物品欄：舊存檔、普通武器換手、同名裝備實例、重整、掉落撿回、配額復原、容器與自創模板通過。");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
