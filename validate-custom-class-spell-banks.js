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

async function testSpellAuthoring(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => applyStateObject({ class: "wizard", level: "5", race: "human", background: "sage",
      hp: "1", con: "14", int: "16", "spellcasting-ability": "int" }));
    assert.ok(Number(await page.locator("#hp-display").inputValue()) >= 5, "the healing fixture has a maximum HP");
    const legacy = {
      spellId: "custom-spell-old-river", nameZh: "舊式河唱", level: 0, school: "塑能", castingTime: "action", ritual: false,
      rangeType: "self", rangeFeet: 1, verbal: true, somatic: false, material: false, duration: "instant", concentration: false,
      description: "原來的擲骰 1d6", classes: ["wizard"], originNote: "舊物件保留的欄位"
    };
    const importFile = async (target, data) => {
      await target.locator("#import-json-file").setInputFiles({
        name: "spells.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data))
      });
      await target.getByRole("button", { name: "合併並匯入", exact: true }).click();
      await target.getByRole("dialog", { name: "匯入預覽", exact: true }).waitFor({ state: "hidden" });
    };
    await importFile(page, { version: 2, spells: [legacy] });
    await page.waitForFunction(id => window.UserContent?.getSpells().some(spell => spell.spellId === id), legacy.spellId);

    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    const group = overview.locator('.user-library-kind[data-kind="spells"]');
    const editor = page.locator('.app-dialog[data-variant="action-editor"]');
    const openOverview = async () => {
      await page.locator("#utility-menu-toggle").click();
      await page.locator("#user-library-btn").click();
      await overview.waitFor();
    };
    const openGroup = async () => {
      if (await group.getAttribute("open") === null) await group.locator("summary").click();
    };
    const edit = name => group.getByRole("button", { name: `編輯${name}`, exact: true }).click();
    const readSpell = (target, name) => target.evaluate(value => UserContent.getSpells().find(spell => spell.nameZh === value), name);
    await openOverview();
    await openGroup();
    await edit(legacy.nameZh);
    await editor.locator("#tabletop-custom-spell-description").fill("編輯後仍可擲骰 1d6");
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    await overview.waitFor();
    const editedLegacy = await readSpell(page, legacy.nameZh);
    assert.equal(editedLegacy.originNote, legacy.originNote);
    assert.equal(Object.hasOwn(editedLegacy, "resolution"), false, "an old spell remains text and clickable dice after edit");

    const spellName = "河霧恩澤";
    await openGroup();
    await group.getByRole("button", { name: "＋新增自創法術", exact: true }).click();
    await editor.locator("#tabletop-custom-spell-nameZh").fill(spellName);
    await editor.locator("#tabletop-custom-spell-description").fill("吹散水霧，賦予恩澤。");
    await editor.getByLabel("法師", { exact: true }).check();
    const editorSteps = editor.locator(".tabletop-resolution-editor");
    await editorSteps.locator("summary").click();
    const add = editorSteps.getByRole("button", { name: /新增結算步驟/ });
    await add.click();
    const healing = editorSteps.getByRole("group", { name: "步驟 1" });
    await healing.getByLabel("效果", { exact: true }).selectOption("healing");
    assert.equal(await healing.getByLabel("可以治療誰").inputValue(), "display");
    await healing.getByLabel("可以治療誰").selectOption("choice");
    await healing.getByLabel("數值", { exact: true }).selectOption("fixed");
    await healing.getByLabel("固定值", { exact: true }).fill("4");
    await add.click();
    const temporary = editorSteps.getByRole("group", { name: "步驟 2" });
    await temporary.getByLabel("效果", { exact: true }).selectOption("temporary-hp");
    await temporary.getByLabel("數值", { exact: true }).selectOption("fixed");
    await temporary.getByLabel("固定值", { exact: true }).fill("3");
    await temporary.getByLabel("臨時 HP 套用").selectOption("self");
    assert.match(await editorSteps.locator(".tabletop-resolution-editor__preview").innerText(), /治療量.*4[\s\S]*臨時 HP.*3/u);
    assert.equal(await editor.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, "the expanded mobile editor fits");
    await editor.getByRole("button", { name: "新增法術", exact: true }).click();
    await overview.waitFor();
    await openGroup();
    await edit(spellName);
    await editor.locator("#tabletop-custom-spell-description").fill("吹散兩片水霧，賦予恩澤。");
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    await overview.waitFor();
    const authored = await readSpell(page, spellName);
    const expected = [{ effect: { kind: "healing", fixed: 4, target: "choice" } },
      { effect: { kind: "temporary-hp", fixed: 3, target: "self" } }];
    assert.deepEqual(authored.resolution, expected);
    await overview.getByRole("button", { name: "關閉", exact: true }).click();

    await page.evaluate(ids => {
      for (const id of ids) if (!SpellManagement.addPlayerSpell(id)) throw new Error("無法準備測試法術");
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
    }, [legacy.spellId, authored.spellId]);
    const spellCard = page.locator(`#tabletop-selected-spells button[data-spell-id="${authored.spellId}"]`);
    const detail = page.getByRole("dialog", { name: spellName, exact: true });
    const castDialog = page.getByRole("dialog", { name: `施放${spellName}`, exact: true });
    const dice = page.locator("#dice-roller-modal");
    const cast = async target => {
      await spellCard.click();
      await detail.getByRole("button", { name: "施法", exact: true }).click();
      await castDialog.getByLabel("這次治療誰？").selectOption(target);
      await castDialog.getByRole("button", { name: "施法", exact: true }).click();
      await dice.getByText(/治療量/u).waitFor();
      await page.locator("#dice-roller-close").click();
    };
    await cast("display");
    assert.equal(await page.locator("#hp").inputValue(), "1", "telling another player their healing never writes the caster's HP");
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 3);
    await cast("self");
    assert.equal(await page.locator("#hp").inputValue(), "5");
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 3, "reapplying temporary HP keeps the higher number");

    await page.locator("#utility-menu-toggle").click();
    await page.locator("#export-json-btn").click();
    const [download] = await Promise.all([page.waitForEvent("download"),
      page.getByRole("dialog", { name: "匯出 JSON", exact: true }).getByRole("button", { name: "純角色資料", exact: true }).click()]);
    const backup = JSON.parse(await fs.promises.readFile(await download.path(), "utf8"));
    assert.equal(backup.library.version, 3);
    assert.deepEqual(backup.library.spells.find(spell => spell.spellId === authored.spellId).resolution, expected);
    assert.equal(backup.library.spells.find(spell => spell.spellId === legacy.spellId).originNote, legacy.originNote);

    const restorer = await browser.newPage();
    try {
      await gotoWorkspaceSheet(restorer, url);
      const previous = new URL(restorer.url()).searchParams.get("character");
      await importFile(restorer, backup);
      await restorer.waitForURL(next => next.searchParams.has("character") && next.searchParams.get("character") !== previous);
      await restorer.waitForFunction(id => window.WorkspaceCharacters?.getActive() &&
        window.UserContent?.getSpells().some(spell => spell.spellId === id), authored.spellId);
      assert.deepEqual((await readSpell(restorer, spellName)).resolution, expected);
      assert.equal((await readSpell(restorer, legacy.nameZh)).originNote, legacy.originNote);
    } finally {
      await restorer.close();
    }

    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await context.newPage();
    await viewer.goto(url + hash);
    await viewer.waitForFunction(id => window.SHARE_MODE && window.UserContent?.getSpells().some(spell => spell.spellId === id), authored.spellId);
    assert.deepEqual((await readSpell(viewer, spellName)).resolution, expected);
    assert.equal((await readSpell(viewer, legacy.nameZh)).originNote, legacy.originNote);
    assert.equal(await viewer.evaluate(() => UserContent.replaceLibrary({ version: 3 }).reason), "locked");
    assert.equal(await viewer.locator("#user-library-btn").isVisible(), false);
    assert.deepEqual(errors, []);
    console.log("自創法術：手機建立與更編兩段結算、舊說明、治療自己或他人、臨時 HP、JSON 往返及分享通過。");
  } finally {
    await context.close();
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
    await testSpellAuthoring(browser, url);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
