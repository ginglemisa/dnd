// 先 npm run build，再執行 node validate-custom-class-stored-spell.js。
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");

const CLASS = {
  id: "user-cl-store001", name: "霧刻師", shortName: { medium: "霧刻", narrow: "刻", pdf: "刻" },
  hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"],
  skills: { choose: 2, from: ["察覺", "求生", "運動"] }, proficiencies: {}, multiclass: {}, subclassLevels: [],
  spellcasting: { progression: "full", ability: "int", list: "wizard", cantrips: [{ level: 1, value: 2 }], prepared: [{ level: 1, value: 5 }] },
  featureSeq: 1, features: [{ n: 1, level: 1, name: "裝入霧紋", text: "物品可以留下術文。",
    spellStorage: { target: "weaponOrFocus", maxLevel: 2, castingTime: "action", uses: 2 } }]
};
const FEATURE = CLASS.id + "-f1";
const DICE = "dnd.diceRollHistory.v1";

async function ready(page) {
  await page.waitForFunction(() => document.getElementById("alignment").dataset.autosaveBound === "true" && autosaveLockState !== "starting");
}

async function open(page, url) {
  await page.goto(url);
  const home = page.locator("#workspace-home");
  const add = home.getByRole("button", { name: "新增角色", exact: true });
  await add.waitFor();
  const existing = home.locator(".workspace-character").first();
  if (await existing.count()) await existing.click();
  else {
    await add.click();
    await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
  }
  await page.waitForURL(next => next.searchParams.has("character"));
  await ready(page);
  const close = page.locator("#legal-close-btn");
  if (await close.isVisible()) await close.click();
}

async function runCore(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const castDialog = page.locator('[data-variant="stored-spell-cast"]');
  const itemDialog = page.locator('[data-variant="inventory-item"]');
  const openItem = uid => page.evaluate(value => InventoryUI.openItemDialog(value), uid);
  const beginCast = async uid => {
    await openItem(uid);
    await itemDialog.locator('[data-item-spell="stored-spell"]').getByRole("button", { name: /^從.*施放/u }).click();
    await castDialog.waitFor();
    const label = await page.evaluate(id => Inventory.getLabel(Inventory.getEntry(id)), uid);
    assert.equal(await castDialog.locator(".app-dialog__header .dialog-header-note").innerText(), `使用「${label}」儲存的法術`);
    assert.match(await castDialog.locator(".tabletop-spell-detail__source").first().innerText(), /^剩餘 \d+／\d+ 次/u);
  };
  const read = (target = page) => target.evaluate(async dice => ({
    items: Inventory.getState().items, concentration: TabletopMode.getConcentrationSpellId(),
    slots: collectStateObject().__spellSlotsUsed || {}, saved: (await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id)).state,
    dice: localStorage.getItem(dice)
  }), DICE);
  try {
    await open(page, url);
    const setup = await page.evaluate(async ({ record, feature }) => {
      const result = await UserContent.replaceLibrary({ version: 2, classes: [record] });
      if (!result.ok) throw new Error(JSON.stringify(result));
      applyStateObject({ __saveVersion: 7, class: record.id, level: "3", race: "human", background: "soldier",
        "spellcasting-ability": "int", int: "18", wis: "12", hp: "22", "hp-display": "22", __multiclass: { enabled: true,
          classes: [{ classId: "wizard", level: 2, options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }] } });
      const add = (spellId, spellClass) => {
        if (!SpellManagement.addPlayerSpell(spellId, { spellClass })) throw new Error("無法準備" + spellId + "/" + spellClass);
      };
      add("burning-hands", record.id);
      add("burning-hands", "wizard");
      add("fog-cloud", record.id);
      add("shield", record.id);
      add("light", record.id);
      Inventory.add({ itemId: "長劍", quantity: 1 }, { newStack: true });
      Inventory.add({ itemId: "長劍", quantity: 1 }, { newStack: true });
      Inventory.add({ itemId: "長劍", quantity: 2 }, { newStack: true });
      Inventory.add({ itemId: "背包", quantity: 1 }, { newStack: true });
      Inventory.add({ magic: { id: "staff-of-fire" }, itemId: "長棍" }, { newStack: true });
      const [ordinary, target] = Inventory.entries().filter(entry => entry.itemId === "長劍" && !entry.magic && entry.quantity === 1).map(item => item.uid);
      const magic = Inventory.entries().find(entry => entry.magic?.id === "staff-of-fire").uid;
      Inventory.setCharges(magic, "charges", 3);
      const available = TabletopMode.getSpellStorageContext(feature);
      const choice = available.spells.find(item => item.record.spellId === "burning-hands" && item.record.source.classId === record.id);
      const preview = TabletopMode.getSpellStoragePreview(available, choice.key, target);
      const stored = await TabletopMode.commitSpellStorage(feature, choice.key, target, preview.token);
      if (!stored.ok) throw new Error(JSON.stringify(stored));
      return { ordinary, target, magic, spells: available.spells, targets: available.targets.map(item => item.entry.uid) };
    }, { record: CLASS, feature: FEATURE });
    const burning = setup.spells.filter(item => item.record.spellId === "burning-hands");
    assert.deepEqual(burning.map(item => item.record.source.classId).sort(), [CLASS.id, "wizard"]);
    assert.notEqual(burning[0].key, burning[1].key);
    assert.notEqual(burning[0].record.stats.saveDc, burning[1].record.stats.saveDc);
    assert.equal(setup.spells.some(item => ["shield", "light"].includes(item.record.spellId)), false);
    assert.deepEqual(setup.targets.sort(), [setup.ordinary, setup.target, setup.magic].sort());
    const first = await read();
    assert.equal(first.items.find(item => item.uid === setup.ordinary).storedSpell, undefined);
    assert.equal(first.items.find(item => item.uid === setup.target).storedSpell.stats.saveDc, 15);
    assert.equal(first.saved.__saveVersion, 12);
    assert.equal(first.saved.__inventory.items.find(item => item.uid === setup.target).storedSpell.stats.saveDc, 15);
    assert.equal(await page.evaluate(() => localStorage.getItem("dndchar_autosave_protected_v1")), null);

    await page.evaluate(async uid => {
      const int = document.getElementById("int");
      int.value = "10";
      int.dispatchEvent(new Event("input", { bubbles: true }));
      const hand = document.getElementById("mainHand");
      hand.value = "長劍";
      const e = new Event("change", { bubbles: true });
      e.inventoryEquipmentUid = uid;
      hand.dispatchEvent(e);
      if (!await saveAllFields()) throw new Error("無法儲存穿戴實例");
      DiceRoller.setEnabled(true);
    }, setup.target);
    await open(page, url);
    assert.equal(await page.evaluate(() => Inventory.getState().equipped.mainHand), setup.target);
    const expressions = await page.evaluate(uid => {
      const numbers = Inventory.getEntry(uid).storedSpell.stats;
      return ["ray-of-sickness", "cure-wounds"].map(spellId => {
        const spell = SpellCatalog.getSpell(spellId);
        return TabletopSpells.logic.buildRollEntries({ spellId, spell }, { storedSpell: true, effectiveLevel: 1, numbers })[0].expression;
      });
    }, setup.target);
    assert.deepEqual(expressions, ["1d20+7", "2d8+4"], "roll attack and spellcasting modifiers come from the saved source");
    const beforeCancel = await read();
    await beginCast(setup.target);
    assert.match(await castDialog.innerText(), /消耗\s*1 次儲存的法術（2 → 1）/u);
    assert.match(await castDialog.innerText(), /豁免 DC 15/u);
    await castDialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await read(), beforeCancel);
    await itemDialog.getByRole("button", { name: "關閉訊息", exact: true }).click();

    await beginCast(setup.target);
    await castDialog.getByRole("button", { name: "施放", exact: true }).click();
    await page.waitForFunction(({ uid, key }) => Inventory.getEntry(uid).storedSpell.used === 1 && !!localStorage.getItem(key),
      { uid: setup.target, key: DICE });
    assert.deepEqual((await read()).slots, beforeCancel.slots);
    const rolled = await read();
    assert.match(rolled.dice, /3d6/u);
    await page.locator("#dice-roller-stage .dice-roller-automated-result__detail").getByText(/豁免 DC 15/u).waitFor();
    await page.locator("#dice-roller-close").click();

    const overwritten = await page.evaluate(({ uid, feature }) => {
      const context = TabletopMode.getSpellStorageContext(feature);
      const choice = context.spells.find(item => item.record.spellId === "fog-cloud");
      const preview = TabletopMode.getSpellStoragePreview(context, choice.key, uid);
      return TabletopMode.commitSpellStorage(feature, choice.key, uid, preview.token);
    }, { uid: setup.target, feature: FEATURE });
    assert.equal(overwritten.ok, true);
    assert.equal(overwritten.previous.used, 1);
    const beforeError = await read();
    await beginCast(setup.target);
    assert.match(await castDialog.innerText(), /法術效果請依說明自行處理/u);
    await page.evaluate(() => {
      window.restoreStorageWriteForTest = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "characters") throw new DOMException("test", "QuotaExceededError");
        return window.restoreStorageWriteForTest.apply(this, args);
      };
    });
    await castDialog.getByRole("button", { name: "施放", exact: true }).click();
    await castDialog.getByRole("alert").getByText("無法儲存這次施放，未消耗次數。", { exact: true }).waitFor();
    assert.deepEqual(await read(), beforeError);
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.restoreStorageWriteForTest; });
    await castDialog.getByRole("button", { name: "施放", exact: true }).click();
    await page.waitForFunction(uid => Inventory.getEntry(uid).storedSpell.used === 1 && TabletopMode.getConcentrationSpellId() === "fog-cloud", setup.target);
    const fog = await read();
    assert.equal(fog.dice, beforeError.dice, "manual casting does not roll");
    assert.equal(fog.saved.concentrationSpellId, "fog-cloud", "the charge and concentration persist in the same write");
    assert.deepEqual(fog.slots, beforeCancel.slots);

    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    const card = page.locator('[data-spell-source-key="stored-spell:' + setup.target + '"]');
    await card.click();
    await page.getByRole("dialog", { name: "雲霧術", exact: true }).getByRole("button", { name: "施放", exact: true }).click();
    await castDialog.getByRole("button", { name: "施放", exact: true }).evaluate(button => {
      button.click();
      button.click();
    });
    await page.waitForFunction(uid => Inventory.getEntry(uid).storedSpell.used === 2, setup.target);
    await openItem(setup.target);
    await itemDialog.getByText("此物品儲存的法術已無剩餘次數。", { exact: false }).waitFor();
    assert.equal(await itemDialog.getByRole("button", { name: /^從.*施放/u }).isDisabled(), true);
    await itemDialog.getByRole("button", { name: "關閉訊息", exact: true }).click();

    const validations = await page.evaluate(uid => {
      const base = collectStateObject();
      const reject = adjust => {
        const changed = JSON.parse(JSON.stringify(base));
        const item = changed.__inventory.items.find(item => item.uid === uid);
        adjust(item, changed.__inventory);
        try { validateCharacterState(changed); return false; } catch { return true; }
      };
      return [
        reject(item => { item.quantity = 2; }), reject(item => { item.storedSpell.used = 3; }),
        reject(item => { item.storedSpell.level = 0; }), reject(item => { item.storedSpell.stats.saveDc = "15"; }),
        reject(item => { item.storedSpell.statOverride = {}; }), reject(item => { item.storedSpell.source.key = ""; }),
        reject(item => { item.storedSpell.source.key = "合法" + String.fromCharCode(0) + "來源"; }),
        reject(item => { item.storedSpell.source.key = " 來源@2"; }),
        reject((item, inventory) => { inventory.items.push({ ...item }); }),
        !reject(item => { item.storedSpell.source.key = "惠賜法術-專長@2"; })
      ];
    }, setup.target);
    assert.deepEqual(validations, Array(10).fill(true));

    const share = await page.evaluate(async () => {
      const body = collectShareState();
      return { body, hash: await encodeStateToHash(body) };
    });
    assert.equal(share.body.__inventory.items.find(item => item.uid === setup.target).storedSpell.used, undefined);
    const viewer = await context.newPage();
    await viewer.goto(url + share.hash);
    await viewer.waitForFunction(uid => SHARE_MODE && Inventory.getEntry(uid)?.storedSpell, setup.target);
    await viewer.evaluate(uid => InventoryUI.openItemDialog(uid), setup.target);
    const sharedItem = viewer.locator('[data-variant="inventory-item"]');
    assert.equal(await sharedItem.getByText("儲存法術：雲霧術；可施放 2 次", { exact: true }).isVisible(), true);
    assert.equal(await sharedItem.getByRole("button", { name: /^從.*施放/u }).count(), 0);
    assert.equal(await viewer.evaluate(uid => Inventory.spendStoredSpell(uid, Inventory.getEntry(uid).storedSpell), setup.target), false);
    assert.equal((await read()).items.find(item => item.uid === setup.target).storedSpell.used, 2);
    await viewer.close();

    const backup = await page.evaluate(() => collectStateObject());
    // 匯入另一台裝置時只保留一般職業、儲法物品與已用次數，原職業作品不在資料庫。
    backup.class = "fighter";
    delete backup.__multiclass;
    backup.__userContent = { version: 2 };
    backup.__spellManagement = { version: 2, manual: false, entries: [] };
    backup.__inventory.items.find(item => item.uid === setup.target).storedSpell.used = 1;
    const other = await browser.newPage();
    try {
      await other.goto(url);
      await other.locator("#workspace-home").waitFor();
      assert.equal(await other.evaluate(async () => (await WorkspaceCharacters.list()).length), 0);
      await other.locator("#import-json-file").setInputFiles({ name: "stored-spell.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
      await other.getByRole("button", { name: "合併並匯入", exact: true }).click();
      await other.waitForFunction(uid => window.Inventory?.getEntry(uid)?.storedSpell?.used === 1, setup.target);
      assert.equal(await other.evaluate(() => Inventory.getState().equipped.mainHand), setup.target);
      assert.equal(await other.evaluate(async () => (await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id)).state.__saveVersion), 12);
      assert.equal(await other.evaluate(id => UserContent.getClassRecord(id), CLASS.id), null);
      await other.evaluate(uid => InventoryUI.openItemDialog(uid), setup.target);
      await other.locator('[data-variant="inventory-item"]').getByRole("button", { name: /^從.*施放/u }).click();
      await other.locator('[data-variant="stored-spell-cast"]').getByRole("button", { name: "施放", exact: true }).click();
      await other.waitForFunction(uid => Inventory.getEntry(uid)?.storedSpell?.used === 2, setup.target);
    } finally {
      await other.close();
    }

    const inventoryAndDrop = await page.evaluate(async ({ uid, feature }) => {
      const context = TabletopMode.getSpellStorageContext(feature);
      const choice = context.spells.find(item => item.record.spellId === "fog-cloud");
      const preview = TabletopMode.getSpellStoragePreview(context, choice.key, uid);
      if (!(await TabletopMode.commitSpellStorage(feature, choice.key, uid, preview.token)).ok) throw new Error("無法將法術存進火焰法杖");
      const row = () => TabletopSpells.getStoredSpellEntry(Inventory.getEntry(uid));
      const blocked = () => TabletopSpells.logic.getItemSpellState(row()).blocked;
      const before = blocked();
      Inventory.setAttuned(uid, true);
      const hand = document.getElementById("mainHand");
      hand.value = Inventory.getEquipmentValue(Inventory.getEntry(uid));
      const equip = new Event("change", { bubbles: true });
      equip.inventoryEquipmentUid = uid;
      hand.dispatchEvent(equip);
      TabletopMode.stopConcentration();
      const damage = await TabletopMode.applyLifeOperation("damage", Number(document.getElementById("hp").value));
      if (!damage.ok) throw new Error(JSON.stringify(damage));
      const atDrop = blocked();
      const dropped = TabletopMode.collectState().droppedHands;
      document.getElementById("hp-display").value = "22";
      const healed = TabletopMode.restoreHitPoints(1);
      if (!healed.ok) throw new Error(JSON.stringify(healed));
      const picked = TabletopMode.pickUpDroppedHands();
      return { before, atDrop, after: blocked(), dropped, picked, equipped: Inventory.getState().equipped };
    }, { uid: setup.magic, feature: FEATURE });
    assert.equal(inventoryAndDrop.before, "請先同調這件物品。");
    assert.equal(inventoryAndDrop.atDrop, "這件物品不在身上，無法使用儲存的法術。");
    assert.deepEqual(inventoryAndDrop.dropped.uids, { mainHand: setup.magic });
    assert.equal(inventoryAndDrop.after, "");
    assert.equal(inventoryAndDrop.picked.restored.length, 1);
    assert.deepEqual(inventoryAndDrop.equipped, { mainHand: setup.magic });

    await page.setViewportSize({ width: 375, height: 820 });
    await openItem(setup.magic);
    const row = itemDialog.locator('[data-item-spell="stored-spell"]');
    await row.getByRole("button", { name: "法術說明", exact: true }).click();
    const detail = page.getByRole("dialog", { name: "雲霧術", exact: true });
    await detail.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await itemDialog.getByRole("button", { name: "移除儲存法術", exact: true }).count(), 1);
    await row.getByRole("button", { name: /^從.*施放/u }).click();
    await castDialog.getByRole("button", { name: "施放", exact: true }).click();
    await page.waitForFunction(uid => Inventory.getEntry(uid).storedSpell.used === 1, setup.magic);
    const passive = page.locator('.app-toast[data-variant="stored-spell-cast"]');
    assert.equal(await passive.evaluate(toast => getComputedStyle(toast).pointerEvents), "none");
    await openItem(setup.magic);
    await itemDialog.getByRole("button", { name: "移除儲存法術", exact: true }).click();
    const remove = page.getByRole("alertdialog", { name: /移除火焰法杖.*上的雲霧術？/u });
    assert.match(await remove.innerText(), /物品會保留，雲霧術及剩餘 1 次施放會消失/u);
    await remove.getByRole("button", { name: "取消", exact: true }).click();
    const beforeClear = await page.evaluate(uid => Inventory.getEntry(uid), setup.magic);
    await itemDialog.getByRole("button", { name: "移除儲存法術", exact: true }).click();
    await remove.getByRole("button", { name: "移除儲存法術", exact: true }).click();
    await page.waitForFunction(uid => !Inventory.getEntry(uid).storedSpell, setup.magic);
    const { storedSpell, ...originalItem } = beforeClear;
    assert.deepEqual(await page.evaluate(uid => Inventory.getEntry(uid), setup.magic), originalItem, "clearing keeps the item and its equipped UID");
    assert.equal(await page.evaluate(uid => Inventory.getCharges(Inventory.getEntry(uid))[0].left, setup.magic), 3, "casting and clearing the stored spell leave the template charge pool intact");
    assert.equal(await page.evaluate(() => Inventory.setTextOnly(true)), null, "the other sword still has a stored spell");

    const customSpell = { spellId: "custom-spell-stored-mist", nameZh: "織霧", level: 1, school: "塑能", castingTime: "action",
      ritual: false, rangeType: "touch", rangeFeet: 10, verbal: true, somatic: true, material: false, duration: "instant",
      concentration: false, description: "霧在物品四周擴散。", classes: [CLASS.id] };
    await page.evaluate(async ({ spell, author, feature, uid }) => {
      const known = await UserContent.replaceLibrary({ version: 2, classes: [author], spells: [spell] });
      if (!known.ok || !SpellManagement.addPlayerSpell(spell.spellId, { spellClass: author.id })) throw new Error("無法掛自創法術");
      const context = TabletopMode.getSpellStorageContext(feature);
      const choice = context.spells.find(item => item.record.spellId === spell.spellId);
      const preview = TabletopMode.getSpellStoragePreview(context, choice.key, uid);
      const wrote = await TabletopMode.commitSpellStorage(feature, choice.key, uid, preview.token);
      if (!wrote.ok) throw new Error(JSON.stringify(wrote));
      const stored = Inventory.getEntry(uid).storedSpell;
      window.removedWorkForTest = UserContent.replaceLibrary({ version: 2, classes: [author] }).then(removed =>
        ({ removed, stored, current: Inventory.getEntry(uid).storedSpell,
          blocked: TabletopSpells.logic.getItemSpellState(TabletopSpells.getStoredSpellEntry(Inventory.getEntry(uid))).blocked }));
    }, { spell: customSpell, author: CLASS, feature: FEATURE, uid: setup.magic });
    await page.getByRole("button", { name: "移除作品", exact: true }).click();
    const missing = await page.evaluate(() => window.removedWorkForTest);
    assert.equal(missing.removed.ok, true);
    assert.deepEqual(missing.current, missing.stored);
    assert.equal(missing.blocked, "找不到這個自創法術，無法使用儲存的法術。");
    assert.equal(await page.evaluate(async ({ uid, author, spell }) => {
      await UserContent.replaceLibrary({ version: 2, classes: [author], spells: [spell] });
      return TabletopSpells.logic.getItemSpellState(TabletopSpells.getStoredSpellEntry(Inventory.getEntry(uid))).blocked;
    }, { uid: setup.magic, author: CLASS, spell: customSpell }), "");
    assert.equal(await page.evaluate(id => collectShareState().__userContent.spells.some(spell => spell.spellId === id), customSpell.spellId), true);
    const mapped = await page.evaluate(({ uid, original, classId }) => {
      const record = { ...Inventory.getEntry(uid).storedSpell, source: { key: "legacy-custom:" + original, classId } };
      const data = { __inventory: { version: 1, items: [{ uid, itemId: "長劍", quantity: 1, storedSpell: record }] } };
      const maps = [{ kind: "spells", sourceId: original, id: "custom-spell-stored-rename" }, { kind: "classes", sourceId: classId, id: "user-cl-renamed1" }];
      return { imported: remapImportedStoredSpells(data, maps).__inventory.items[0].storedSpell, live: Inventory.getEntry(uid).storedSpell };
    }, { uid: setup.magic, original: customSpell.spellId, classId: CLASS.id });
    assert.equal(mapped.imported.spellId, "custom-spell-stored-rename");
    assert.equal(mapped.imported.featureId, "user-cl-renamed1-f1");
    assert.deepEqual(mapped.imported.source, { key: "legacy-custom:custom-spell-stored-rename", classId: "user-cl-renamed1" });
    assert.equal(mapped.live.spellId, customSpell.spellId);
    const mappedTemplate = await page.evaluate(async uid => {
      const candidate = { id: "user-item-shiftarm", kind: "base", name: "回音劍", base: "長劍", rarity: "common", text: "刀身傳來遠方風聲。" };
      const library = UserContent.getLibrary();
      if (!(await UserContent.replaceLibrary({ ...library, items: [...(library.items || []), candidate] })).ok) throw new Error("Expected the renamed template.");
      const entry = { uid, itemId: "長劍", magic: { id: "user-item-oldblade" }, quantity: 1, storedSpell: Inventory.getEntry(uid).storedSpell };
      const source = { mainHand: "舊劍", __inventory: { version: 1, items: [entry], equipped: { mainHand: uid } } };
      const result = remapImportedStoredSpells(source, [{ kind: "items", sourceId: "user-item-oldblade", id: candidate.id }]);
      return { id: result.__inventory.items[0].magic.id, uid: result.__inventory.equipped.mainHand,
        name: result.mainHand, expected: MagicItemCatalog.getDisplayName(candidate.id), source: source.mainHand };
    }, setup.magic);
    assert.deepEqual(mappedTemplate, { id: "user-item-shiftarm", uid: setup.magic, name: mappedTemplate.expected,
      expected: mappedTemplate.expected, source: "舊劍" });

    await itemDialog.getByRole("button", { name: "關閉訊息", exact: true }).click();
    await beginCast(setup.magic);
    assert.match(await castDialog.innerText(), /織霧/u);
    assert.match(await castDialog.innerText(), /法術效果請依說明自行處理/u);
    const beforeCustom = await read();
    await castDialog.getByRole("button", { name: "施放", exact: true }).click();
    await page.waitForFunction(uid => Inventory.getEntry(uid).storedSpell.used === 1, setup.magic);
    assert.equal((await read()).dice, beforeCustom.dice);
    const craftedOnly = await page.evaluate(async ({ author, feature, spell, existing }) => {
      const rule = { ...author, features: author.features.map(item => ({
        ...item, spellStorage: { ...item.spellStorage, target: "crafted" }
      })) };
      const library = UserContent.getLibrary();
      if (!(await UserContent.replaceLibrary({ ...library, classes: [rule], spells: [spell] })).ok) throw new Error("無法更新成品限定能力");
      const make = classId => {
        const source = { classId, featureId: classId + "-f1", optionId: classId + "-f1-o1", expiry: "keep" };
        return Inventory.commitCraftedPlan(Inventory.planCraftedItem({ itemId: "短劍" }, source)).created.uid;
      };
      const own = make(author.id);
      const foreign = make("user-cl-other001");
      const context = TabletopMode.getSpellStorageContext(feature);
      const choice = context.spells.find(item => item.record.spellId === "fog-cloud");
      const preview = TabletopMode.getSpellStoragePreview(context, choice.key, own);
      const stored = await TabletopMode.commitSpellStorage(feature, choice.key, own, preview.token);
      const edited = { ...stored.record, stats: { ...stored.record.stats, saveDc: 98 } };
      return { own, foreign, targets: context.targets.map(target => target.entry.uid), saved: stored.ok,
        forged: Inventory.setStoredSpell(own, edited), ordinary: Inventory.getEntry(existing).storedSpell.used };
    }, { author: CLASS, feature: FEATURE, spell: customSpell, existing: setup.target });
    assert.deepEqual(craftedOnly.targets, [craftedOnly.own]);
    assert.equal(craftedOnly.saved, true);
    assert.equal(craftedOnly.forged, false);
    assert.equal(craftedOnly.ordinary, 2);
  } finally {
    await context.close();
  }
}

async function verifyProficiencySnapshot(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await open(page, url);
    const resolution = [{ effect: { kind: "damage", fixed: 1, add: { source: "proficiency" } } }];
    const spell = { spellId: "custom-spell-stored-proficiency", nameZh: "凝霧刺", level: 1, school: "塑能", castingTime: "action",
      ritual: false, rangeType: "touch", rangeFeet: 10, verbal: true, somatic: true, material: false, duration: "instant",
      concentration: false, description: "你凝聚一枚霧刺。", classes: [CLASS.id], resolution };
    const author = { ...CLASS, features: CLASS.features.map(feature => ({ ...feature,
      actionSeq: 1, actions: [{ n: 1, level: 1, mode: "action", label: "霧刺練習", resolution }] })) };
    const setup = await page.evaluate(async ({ author, feature, spell }) => {
      const heal = { ...spell, spellId: "custom-spell-stored-heal", nameZh: "霧中療癒",
        resolution: [{ effect: { kind: "healing", amountFormula: "1d6+{智力}", target: "display" } }] };
      const burst = { ...spell, spellId: "custom-spell-stored-burst", nameZh: "凝霧爆",
        resolution: [{ effect: { kind: "damage", amountFormula: "1+{熟練}" } }] };
      const spells = [spell, heal, burst];
      const saved = await UserContent.replaceLibrary({ version: UserContent.VERSION, classes: [author], spells });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      applyStateObject({ __saveVersion: 9, class: author.id, level: "4", race: "human", background: "soldier", int: "16", "spellcasting-ability": "int" });
      for (const item of spells) if (!SpellManagement.addPlayerSpell(item.spellId, { spellClass: author.id })) throw new Error("無法準備自創法術");
      Inventory.add({ itemId: "長劍", quantity: 1 });
      const uid = Inventory.entries().find(entry => entry.itemId === "長劍").uid;
      const available = TabletopMode.getSpellStorageContext(feature);
      const choice = available.spells.find(item => item.record.spellId === spell.spellId);
      const preview = TabletopMode.getSpellStoragePreview(available, choice.key, uid);
      if (!(await TabletopMode.commitSpellStorage(feature, choice.key, uid, preview.token)).ok) throw new Error("無法儲存自創法術");
      DiceRoller.setEnabled(false);
      return { uid, bonus: Inventory.getEntry(uid).storedSpell.stats.proficiencyBonus, heal, burst };
    }, { author, feature: FEATURE, spell });
    assert.equal(setup.bonus, 2);
    await page.locator("#level").selectOption("5");
    assert.equal(await page.evaluate(() => getProficiencyBonus()), 3);

    const itemDialog = page.locator('[data-variant="inventory-item"]');
    await page.evaluate(uid => InventoryUI.openItemDialog(uid), setup.uid);
    await itemDialog.locator('[data-item-spell="stored-spell"]').getByRole("button", { name: /^從.*施放/u }).click();
    await page.locator('[data-variant="stored-spell-cast"]').getByRole("button", { name: "施放", exact: true }).click();
    const spellResult = page.getByRole("dialog", { name: `${spell.nameZh}施法結果`, exact: true });
    assert.equal(await spellResult.locator("li").innerText(), "傷害 3", "儲法結算用物品上的 +2 快照");
    assert.equal(await page.evaluate(uid => Inventory.getEntry(uid).storedSpell.used, setup.uid), 1);
    await spellResult.getByRole("button", { name: "完成", exact: true }).click();

    const rejected = await page.evaluate(async ({ feature, uid, heal }) => {
      const before = Inventory.getEntry(uid).storedSpell;
      document.getElementById("int").value = "18";
      const context = TabletopMode.getSpellStorageContext(feature);
      const choice = context.spells.find(item => item.record.spellId === heal.spellId);
      const preview = TabletopMode.getSpellStoragePreview(context, choice.key, uid);
      const commit = await TabletopMode.commitSpellStorage(feature, choice.key, uid, preview.token);
      const direct = Inventory.setStoredSpell(uid, { ...choice.record, featureId: feature, maxUses: context.feature.uses });
      return { before, after: Inventory.getEntry(uid).storedSpell, preview, committed: commit.ok, direct,
        cast: TabletopSpells.getCustomCastAmmoBlocker(heal, { effectiveLevel: 1 }, { spellId: heal.spellId, spellClass: context.feature.classId }),
        release: TabletopSpells.getCustomCastAmmoBlocker(heal, { effectiveLevel: 1, storedSpell: true, numbers: choice.record.stats }) };
    }, { ...setup, feature: FEATURE });
    assert.equal(rejected.cast, "", "一般施法可以使用目前的智力");
    assert.match(rejected.release, /缺少「\{智力\}」/u, "釋放時不能借用目前的智力");
    assert.match(rejected.preview.reason, /儲法快照.*缺少「\{智力\}」/u);
    assert.deepEqual([rejected.preview.ok, rejected.committed, rejected.direct], [false, false, false]);
    assert.deepEqual(rejected.after, rejected.before, "未覆蓋舊法術與已用次數");

    await page.evaluate(async ({ feature, uid, burst }) => {
      const context = TabletopMode.getSpellStorageContext(feature);
      const choice = context.spells.find(item => item.record.spellId === burst.spellId);
      const preview = TabletopMode.getSpellStoragePreview(context, choice.key, uid);
      if (!(await TabletopMode.commitSpellStorage(feature, choice.key, uid, preview.token)).ok) throw new Error("可從快照計算的法術應能儲入");
    }, { ...setup, feature: FEATURE });
    await page.locator("#level").selectOption("4");
    await page.evaluate(uid => InventoryUI.openItemDialog(uid), setup.uid);
    await itemDialog.locator('[data-item-spell="stored-spell"]').getByRole("button", { name: /^從.*施放/u }).click();
    await page.locator('[data-variant="stored-spell-cast"]').getByRole("button", { name: "施放", exact: true }).click();
    const burstResult = page.getByRole("dialog", { name: `${setup.burst.nameZh}施法結果`, exact: true });
    assert.equal(await burstResult.locator("li").innerText(), "傷害 4", "結算公式使用儲入時的熟練 +3");
    await burstResult.getByRole("button", { name: "完成", exact: true }).click();
    await page.locator("#level").selectOption("5");

    await page.evaluate(() => {
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
    });
    await page.locator(`#tabletop-selected-spells button[data-spell-id="${spell.spellId}"][data-spell-source-key=""]`).click();
    await page.getByRole("dialog", { name: spell.nameZh, exact: true }).getByRole("button", { name: "施法", exact: true }).click();
    await page.getByRole("dialog", { name: `施放${spell.nameZh}`, exact: true }).getByRole("button", { name: "施法", exact: true }).click();
    assert.equal(await spellResult.locator("li").innerText(), "傷害 4", "直接施法仍用目前的 +3");
    await spellResult.getByRole("button", { name: "完成", exact: true }).click();

    await page.evaluate(() => {
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("action");
    });
    const panel = page.locator("#tabletop-action-panel-action");
    const action = `${FEATURE}-a1`;
    await panel.locator(`[data-action-option-key="${action}"]`).click();
    await panel.locator(`[data-action-resolution="${action}"]`).click();
    const actionResult = page.getByRole("dialog", { name: "霧刺練習", exact: true });
    assert.equal(await actionResult.locator("li").innerText(), "傷害 4", "沒有施法快照的動作仍用目前的 +3");
  } finally {
    await context.close();
  }
}

async function verifyStoredSummon(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  try {
    await open(page, url);
    const { uid, stats } = await page.evaluate(async author => {
      author.features[0].spellStorage.maxLevel = 5;
      if (!(await UserContent.replaceLibrary({ version: 3, classes: [author] })).ok) throw new Error("無法載入儲法職業");
      applyStateObject({ class: author.id, level: "9", race: "human", background: "soldier", int: "18", "spellcasting-ability": "int" });
      if (!SpellManagement.addPlayerSpell("summon-dragon", { spellClass: author.id })) throw new Error("無法準備龍族喚靈術");
      Inventory.add({ itemId: "長劍", quantity: 1 });
      const uid = Inventory.entries().find(entry => entry.itemId === "長劍").uid;
      const feature = author.id + "-f1";
      const context = TabletopMode.getSpellStorageContext(feature);
      const { key } = context.spells.find(item => item.record.spellId === "summon-dragon");
      const preview = TabletopMode.getSpellStoragePreview(context, key, uid);
      if (!(await TabletopMode.commitSpellStorage(feature, key, uid, preview.token)).ok) throw new Error("無法儲存召喚法術");
      DiceRoller.setEnabled(false);
      return { uid, stats: Inventory.getEntry(uid).storedSpell.stats };
    }, CLASS);
    assert.deepEqual([stats.attackBonus, stats.saveDc], [8, 16]);
    await page.locator("#level").selectOption("13");
    assert.equal(await page.evaluate(() => getProficiencyBonus()), 5);
    await page.evaluate(uid => InventoryUI.openItemDialog(uid), uid);
    await page.locator('[data-item-spell="stored-spell"]').getByRole("button", { name: /^從.*施放/u }).click();
    const cast = page.locator('[data-variant="stored-spell-cast"]');
    await cast.getByLabel("吐息傷害類型").selectOption("cold");
    const inspect = async dialog => {
      await dialog.locator('[data-beast="draconic_spirit"]').click();
      const card = page.locator('.beast-card[data-beast="draconic_spirit"]');
      assert.match(await card.locator('[data-bestiary-entry="breath"]').innerText(), /DC 16.*2d6.*冷凍傷害/u);
      assert.match(await card.innerText(), /攻擊檢定：?\s*\+8/u, "擲骰關閉時命中只留文字，仍用儲法當時的數值");
      assert.equal(await card.locator("[data-bestiary-hit]").count(), 0);
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "detached" });
    };
    const stored = () => page.evaluate(uid => Inventory.getEntry(uid).storedSpell, uid);
    const before = await stored();
    assert.equal(before.used ?? 0, 0);
    assert.equal(await cast.locator('[data-beast="draconic_spirit"]').count(), 1, "確認視窗只留帶有儲法快照的連結");
    await inspect(cast);
    assert.deepEqual(await stored(), before);
    await cast.getByRole("button", { name: "施放", exact: true }).click();
    await inspect(page.getByRole("dialog", { name: "龍族喚靈術施法結果", exact: true }));
    assert.deepEqual(await stored(), { ...before, used: 1 });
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
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(await fs.readFile(file));
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const url = "http://127.0.0.1:" + server.address().port + "/index.html?analytics=owner";
    await verifyProficiencySnapshot(browser, url);
    await verifyStoredSummon(browser, url);
    await runCore(browser, url);
    console.log("物品儲法：來源、UID、快照、取消、配額、原子專注、物品與跑團施放、耗盡、舊檔與分享通過。");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
