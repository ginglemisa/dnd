"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet } = require("./tools/regression-workspace");

async function boot(page, url) {
  await gotoWorkspaceSheet(page, url);
  await page.waitForFunction(() => window.TabletopMode && window.UserContent && window.UserClassEditor);
  await page.evaluate(() => UserContent.useWorkspace({ onRemoval: () => true }));
  const close = page.locator("#legal-close-btn");
  if (await close.isVisible()) await close.click();
}

async function testSlotBanks(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    const caster = {
      id: "user-cl-bank0001", name: "繪灣人", shortName: { medium: "繪灣", narrow: "繪", pdf: "繪" }, hitDie: 8,
      primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生", "運動"] },
      proficiencies: {}, multiclass: {}, subclassLevels: [], featureSeq: 0, features: [],
      spellcasting: { progression: "half", ability: "wis", list: "druid", cantrips: [], prepared: [{ level: 1, value: 2 }] }
    };
    const warlock = { classId: "warlock", level: 2 };
    const wizard = { classId: "wizard", level: 2 };
    const used = (prefix, number, checked = true) => page.locator(`#${prefix}-${number}`).evaluate((box, value) => {
      if (box.disabled || box.style.display === "none") throw new Error(`${box.id} 暫時不能使用`);
      box.checked = value;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }, checked);
    const state = () => page.evaluate(() => {
      const data = collectStateObject();
      const slots = getCharacterSpellSlots();
      const checked = id => [...document.querySelectorAll(`#${id} input[id]`)].filter(box => box.checked && !box.disabled).length;
      return { ordinary: data.__spellSlotsUsed, pact: data.__pactSlotsUsed || 0, banks: data.__spellSlotBanks === true,
        folded: slots.slotsArePact, parked: data.__unavailableRegularSpellSlotsUsed || {}, capacity: slots.slots.slice(0, 2),
        usedVisible: [checked("spellslot1-row"), checked("spellslot2-row"), checked("pactslot-row")] };
    });
    const seed = (others, regular, pact = 0) => page.evaluate(async ([caster, others, regular, pact]) => {
      const result = await UserContent.replaceLibrary({ version: 2, classes: [caster] });
      if (!result.ok) throw new Error(JSON.stringify(result));
      applyStateObject({ class: caster.id, level: "3", background: "soldier", race: "human",
        __multiclass: { enabled: true, classes: others }, __spellSlotsUsed: regular,
        ...(pact ? { __pactSlotsUsed: pact } : {}), __spellManagement: { version: 2, manual: false, entries: [] } });
    }, [caster, others, regular, pact]);
    const remove = () => page.evaluate(async id => {
      const result = await UserContent.removeClass(id);
      if (!result.ok) throw new Error(JSON.stringify(result));
    }, caster.id);
    const repair = () => page.evaluate(async record => {
      const result = await UserContent.saveClass(record, { previous: null });
      if (!result.ok) throw new Error(JSON.stringify(result));
    }, caster);
    const save = () => page.evaluate(async () => {
      if (!await saveAllFields()) throw new Error("角色未儲存");
    });
    const reload = async () => {
      await boot(page, url);
      await page.waitForFunction(id => document.getElementById("class").value === id, caster.id);
    };
    const folded = (ordinary, pact) => ({ ordinary, pact, banks: true, folded: true, parked: ordinary, capacity: [2, 0], usedVisible: [pact, 0, 0] });
    const split = (ordinary, pact) => ({ ordinary: { 1: ordinary }, pact, banks: true, folded: false, parked: {}, capacity: [3, 0],
      usedVisible: [ordinary, 0, pact] });

    await seed([warlock], { 1: 2 }, 1);
    assert.deepEqual(await state(), split(2, 1));
    await save();
    await remove();
    assert.deepEqual(await state(), folded({ 1: 2 }, 1));
    await used("spellslot1", 2);
    await save();
    await reload();
    assert.deepEqual(await state(), folded({ 1: 2 }, 2));
    await repair();
    assert.deepEqual(await state(), split(2, 2));
    assert.deepEqual(await page.evaluate(() => {
      const shared = collectShareState();
      return ["__spellSlotBanks", "__spellSlotsUsed", "__pactSlotsUsed", "__unavailableRegularSpellSlotsUsed"].filter(key => Object.hasOwn(shared, key));
    }), []);
    assert.deepEqual(await page.evaluate(() => {
      const current = collectStateObject();
      return [
        { ...current, __spellSlotBanks: false },
        { ...current, __unavailableRegularSpellSlotsUsed: { 1: 3 } }
      ].map(input => {
        try { validateCharacterState(input); return false; } catch (_error) { return true; }
      });
    }), [true, true]);

    await seed([warlock], { 1: 2 });
    await save();
    await remove();
    assert.deepEqual(await state(), folded({ 1: 2 }, 0));
    await reload();
    assert.deepEqual(await state(), folded({ 1: 2 }, 0));
    await repair();
    assert.deepEqual(await state(), split(2, 0));

    await seed([wizard, warlock], { 1: 4, 2: 2 }, 1);
    await save();
    await remove();
    const partial = { ordinary: { 1: 4, 2: 2 }, pact: 1, banks: true, folded: false, parked: { 1: 1, 2: 2 },
      capacity: [3, 0], usedVisible: [3, 0, 1] };
    assert.deepEqual(await state(), partial);
    await used("spellslot1", 3, false);
    await save();
    await reload();
    assert.deepEqual(await state(), { ...partial, ordinary: { 1: 3, 2: 2 }, usedVisible: [2, 0, 1] });
    await repair();
    assert.deepEqual(await state(), { ...partial, ordinary: { 1: 3, 2: 2 }, parked: {}, capacity: [4, 3], usedVisible: [3, 2, 1] });
    await page.locator("#class").selectOption("fighter");
    assert.deepEqual(await state(), { ordinary: {}, pact: 0, banks: false, folded: false, parked: {}, capacity: [3, 0], usedVisible: [0, 0, 0] });

    // 舊檔只有同環的契約用量時沿用版面；有分開的契約用量時，環階欄仍是原本的普通法術位。
    await remove();
    await page.evaluate(id => {
      applyStateObject({ class: "warlock", level: "2", background: "soldier", race: "human",
        __multiclass: { enabled: true, classes: [{ classId: id, level: 1 }] }, __spellSlotsUsed: { 1: 1 },
        __spellManagement: { version: 2, manual: false, entries: [] } });
    }, caster.id);
    assert.deepEqual(await state(), folded({}, 1));
    await page.evaluate(id => {
      applyStateObject({ class: id, level: "3", background: "soldier", race: "human",
        __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 2 }] }, __spellSlotsUsed: { 1: 2 }, __pactSlotsUsed: 1,
        __spellManagement: { version: 2, manual: false, entries: [] } });
    }, caster.id);
    assert.deepEqual(await state(), folded({ 1: 2 }, 1));
    console.log("繪灣人：普通與契約分槽、缺職暫存、補回、正常換職、舊檔與分享通過。");
  } finally {
    await page.close();
  }
}

async function main() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(__dirname, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end();
      const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
      res.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const url = `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`;
    await testSlotBanks(browser, url);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
