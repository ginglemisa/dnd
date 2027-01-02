"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet, targetPicker } = require("./tools/regression-workspace");
const { routeReferenceOnlySpells } = require("./tools/regression-reference-only-spells");

// Code moved out of index.html loads in place as local scripts without defer/async.
function getExtractedPageScriptFiles(html) {
  return [...html.matchAll(/<script\b(?![^>]*\b(?:defer|async)\b)[^>]*\bsrc="(?!https?:|\/\/|data:)([^"?#]+)[^"]*"[^>]*>\s*<\/script>/gi)].map(match => match[1]);
}

async function main() {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const searchScripts = [...html.matchAll(/<script\b[^>]*\bsrc="(search\.js(?:\?[^\"]*)?)"[^>]*>\s*<\/script>/gi)];
  assert.equal(searchScripts.length, 1, "load the extracted search module exactly once");
  assert.match(searchScripts[0][0], /\bdefer\b/, "search uses the existing deferred loading strategy");
  new vm.Script(fs.readFileSync(path.join(__dirname, "search.js"), "utf8"), { filename: "search.js" });
  new vm.Script(fs.readFileSync(path.join(__dirname, "equipment-shop.js"), "utf8"), { filename: "equipment-shop.js" });
  new vm.Script(fs.readFileSync(path.join(__dirname, "magic-item-shop.js"), "utf8"), { filename: "magic-item-shop.js" });
  for (const [index, match] of [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].entries()) {
    if (!/\bsrc\s*=|application\/ld\+json/i.test(match[1])) {
      new vm.Script(match[2], { filename: `index.html:inline-${index}` });
    }
  }
  for (const file of getExtractedPageScriptFiles(html)) {
    new vm.Script(fs.readFileSync(path.join(__dirname, file), "utf8"), { filename: file });
  }
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = path.resolve(__dirname, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.setHeader("Content-Type", { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" }[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    await page.addInitScript(() => { try { for (const key of ["dnd.diceSystemEnabled.v1", "dnd.inventoryWeightHidden.v1"]) if (localStorage.getItem(key) === null) localStorage.setItem(key, "false"); } catch {} });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(page, `http://127.0.0.1:${server.address().port}/?analytics=owner`);
    assert.deepEqual(await page.evaluate(() => [
      typeof window.searchAllSpells, typeof window.clearSpellSearchResults, typeof window.applyEquipmentFilter
    ]), ["function", "function", "function"], "toolbar and onboarding compatibility APIs are available");
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    if (process.argv.includes("--magic-device-only")) {
      await validateItemSpells(page, { magicDeviceOnly: true });
      assert.deepEqual(errors, [], "no browser errors");
      console.log("Thief magic item abilities, charges and scrolls passed.");
      return;
    }
    if (process.argv.includes("--resolution-only")) {
      await validateSpellResolution(page);
      await validateItemSpells(page);
      assert.deepEqual(errors, [], "no browser errors");
      console.log("Spell resolution passed.");
      return;
    }
    if (process.argv.includes("--equipment-only")) {
      await validateEquipmentSearch(page);
      assert.deepEqual(errors, [], "no browser errors");
      console.log("Equipment search passed: syntax, catalogs, details, rule links, keyboard/focus, desktop/narrow viewport, shop cart/checkout/spell scrolls, inventory tags/containers/weight/equipment selects and search state restoration.");
      return;
    }
    await page.locator('[aria-controls="tab-spells"]').click();
    await page.locator("#spell-search-fab").click();
    const beforeBrowse = await page.evaluate(() => JSON.stringify(collectStateObject()));
    const browse = page.locator("#spell-browse-button");
    for (const width of [1100, 320]) {
      await page.setViewportSize({ width, height: 850 });
      await browse.click();
      const dialog = page.getByRole("dialog", { name: "查閱法術", exact: true });
      assert.equal(await dialog.isVisible(), true);
      await dialog.locator("#spell-browse-class").selectOption("wizard");
      await dialog.locator("#spell-browse-ring").selectOption("4");
      await dialog.locator("#spell-browse-name").selectOption("ice-storm");
      assert.match(await dialog.locator(".spell-browser-detail").innerText(), /學派/);
      // 網站版｜SRD｜原文：每次先開網站版；SRD 版第一次切換才載入，唯讀、沒有按鈕，頁尾註明出處。
      const versionTabs = dialog.locator(".spell-browser-detail .spell-version__tab");
      assert.deepEqual(await versionTabs.allInnerTexts(), ["網站版", "SRD", "原文"], "spell detail offers 網站版｜SRD｜原文");
      assert.equal(await versionTabs.first().getAttribute("aria-pressed"), "true", "spell detail opens on 網站版");
      if (width === 1100) assert.equal(await page.evaluate(() => typeof globalThis.spellSrdText), "undefined", "SRD text loads lazily");
      await versionTabs.nth(1).click();
      const srdView = dialog.locator(".spell-browser-detail .spell-version__srd:visible");
      await srdView.locator(".spell-version__attribution").waitFor();
      assert.match(await srdView.innerText(), /^學派: 塑能\n施法時間: 動作\n射程: 300呎/u, "SRD 版 uses the shared header");
      assert.match(await srdView.innerText(), /譯自 SRD 5\.2\.1（CC BY 4\.0）$/u);
      assert.equal(await dialog.locator(".spell-browser-detail .spell-version__site").isVisible(), false, "SRD 版 replaces 網站版");
      assert.equal(await srdView.locator("button").count(), 0, "SRD 版 has no dice buttons");
      assert.equal(await versionTabs.nth(1).getAttribute("aria-pressed"), "true");
      await versionTabs.nth(2).click();
      await srdView.locator(".spell-version__attribution").waitFor();
      assert.equal(await srdView.getAttribute("lang"), "en");
      assert.match(await srdView.innerText(), /^School: Evocation\nCasting Time: Action\nRange: 300 feet/u);
      assert.match(await srdView.innerText(), /2d10 Bludgeoning damage and 4d6 Cold damage/u);
      assert.equal(await srdView.locator("button").count(), 0);
      await versionTabs.first().click();
      assert.equal(await dialog.locator(".spell-browser-detail .spell-version__site").isVisible(), true, "switching back shows 網站版");
      assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), beforeBrowse, "reading higher spells does not change character data");
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true);
      const ringValues = () => dialog.locator("#spell-browse-ring option").evaluateAll(options => options.map(option => option.value));
      // 環位只列所選職業有法術的環位（全部 SRD 法術；職業分類是網站法表與 SRD 職業清單的聯集）。
      await dialog.locator("#spell-browse-class").selectOption("paladin");
      assert.deepEqual(await ringValues(), ["", "1", "2", "3", "4", "5"], "paladin lists every SRD paladin level");
      assert.equal(await dialog.locator("#spell-browse-ring").inputValue(), "4", "valid fourth level survives switching to paladin");
      await dialog.locator("#spell-browse-ring").selectOption("3");
      const paladinThird = await dialog.locator("#spell-browse-name option").evaluateAll(options => options.map(option => option.value));
      assert.ok(paladinThird.includes("revivify") && paladinThird.includes("dispel-magic"), "paladin lookup includes third-level paladin spells");
      assert.equal(await dialog.locator("#spell-browse-name").isDisabled(), false, "paladin spells remain selectable");
      await dialog.locator("#spell-browse-ring").selectOption("1");
      await dialog.locator("#spell-browse-class").selectOption("ranger");
      assert.deepEqual(await ringValues(), ["", "1", "2", "3", "4", "5"], "ranger lists every SRD ranger level");
      assert.equal(await dialog.locator("#spell-browse-ring").inputValue(), "1", "valid first level survives switching classes");
      await dialog.locator("#spell-browse-ring").selectOption("2");
      await dialog.locator("#spell-browse-class").selectOption("paladin");
      assert.equal(await dialog.locator("#spell-browse-ring").inputValue(), "2", "valid second level survives switching classes");
      await dialog.locator("#spell-browse-class").selectOption("wizard");
      assert.deepEqual(await ringValues(), ["", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"], "wizard lists cantrips through ninth level");
      // 九環法術也有網站版：和其他法術一樣是「網站版｜SRD｜原文」，查閱不改角色資料（只供查閱的法術見 validateReferenceOnlySpells）。
      await dialog.locator("#spell-browse-ring").selectOption("9");
      await dialog.locator("#spell-browse-name").selectOption("wish");
      const wishDetail = dialog.locator(".spell-browser-detail");
      assert.deepEqual(await wishDetail.locator(".spell-version__tab").allInnerTexts(), ["網站版", "SRD", "原文"], "ninth-level spells offer 網站版｜SRD｜原文");
      assert.match(await wishDetail.locator(".spell-version__site").innerText(), /^學派: 咒法\n施法時間: 動作/u);
      assert.equal(await page.evaluate(() => SpellCatalog.getSpell("wish")?.level), 9, "ninth-level spells are playable");
      assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), beforeBrowse, "reading ninth-level spells does not change character data");
      await dialog.locator("#spell-browse-ring").selectOption("0");
      await dialog.locator("#spell-browse-class").selectOption("ranger");
      assert.equal(await dialog.locator("#spell-browse-ring").inputValue(), "", "invalid cantrip level clears on ranger switch");
      await dialog.locator(".app-dialog__close").click();
      assert.equal(await browse.evaluate(el => el === document.activeElement), true);
      await browse.click();
      await page.keyboard.press("Escape");
      assert.equal(await dialog.isVisible(), false);
      assert.equal(await browse.evaluate(el => el === document.activeElement), true);
    }
    await page.setViewportSize({ width: 1100, height: 850 });
    const input = page.locator("#spell-search");
    const results = page.locator("#spell-search-results");
    const buttons = page.locator("#spell-search-result-list button");
    assert.equal(await input.getAttribute("placeholder"), "ex:火球 牧師法術 法師三環");
    // 搜尋涵蓋全部 SRD 法術（只供查閱的法術只比對名稱）；職業分類是網站法表與 SRD 職業清單的聯集。
    const catalog = await page.evaluate(() => SpellCatalog.getAllReferenceSpells().map(spell => ({
      id: spell.spellId, level: spell.level, name: spell.nameEn, playable: spell.playable,
      display: `${spell.nameZh} ${spell.nameEn}`, classes: [...spell.classIds],
      text: `${spell.nameZh}\n${spell.nameEn}\n${spell.nameZh} ${spell.nameEn}\n${SpellCatalog.getSpell(spell.spellId)?.desc || ""}`.toLowerCase()
    })));
    assert.equal(catalog.length, 339, "search covers all SRD spells");
    assert.equal(catalog.filter(spell => spell.playable).length, 339, "every SRD spell has a website version");
    const classLists = Object.fromEntries(
      ["artificer", "bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"].map(id =>
        [id, Array.from({ length: 10 }, (_, level) => catalog.filter(spell => spell.level === level && spell.classes.includes(id)).map(spell => spell.id))])
    );
    assert.deepEqual(await page.evaluate(() => [0, 1, 2, 3, 4, 5].map(level => SpellCatalog.getSpellIds("wizard", level))),
      [0, 1, 2, 3, 4, 5].map(level => classLists.wizard[level]), "playable class lists match the lookup data");
    // 聖騎士、遊俠：查閱與網站法表（可準備）都是一至五環（開放到 20 級後，13 級起有四環、17 級起有五環法術位）。
    for (const classId of ["paladin", "ranger"]) {
      assert.deepEqual(classLists[classId].flatMap((ids, level) => ids.length ? [level] : []), [1, 2, 3, 4, 5], `${classId} lookup covers first through fifth level`);
      assert.deepEqual(await page.evaluate(id => [1, 2, 3, 4, 5].map(level => SpellCatalog.getSpellIds(id, level)), classId), classLists[classId].slice(1, 6), `${classId} site class list matches SRD through fifth level`);
    }
    assert.ok(classLists.paladin[4].includes("death-ward") && classLists.ranger[3].includes("revivify") && classLists.ranger[5].includes("tree-stride"));
    assert.equal(await page.evaluate(() => SpellCatalog.getClassIds("death-ward").join()), "cleric,paladin", "paladin can prepare fourth-level SRD paladin spells");
    const submit = async (query, keyboard = false) => {
      await input.fill(query);
      if (keyboard) await input.press("Enter");
      else await page.locator("#spell-search-button").click();
    };
    for (const query of ["御風而行", "御風而行 Wind Walk", "乘雲御風"]) {
      await submit(query, true);
      assert.deepEqual(await buttons.allTextContents(), ["乘雲御風 Wind Walk"], query);
    }
    const checkClass = async (query, classId, level = null) => {
      await submit(query, true);
      const actual = await buttons.allTextContents();
      const ids = level === null ? classLists[classId].flat() : classLists[classId][level];
      const expected = catalog.filter(spell => ids.includes(spell.id));
      assert.equal(actual.length, expected.length, query);
      assert.equal(new Set(actual).size, actual.length, `${query}: no duplicate spells`);
      assert.deepEqual([...actual].sort(), expected.map(spell => spell.display).sort(), `${query}: exact class membership`);
      const ordered = actual.map(name => catalog.find(spell => spell.display === name));
      for (let i = 1; i < ordered.length; i++) {
        const previous = ordered[i - 1], current = ordered[i];
        assert.ok(previous.level < current.level || (previous.level === current.level && previous.name.localeCompare(current.name, "en") <= 0), `${query}: level then English name`);
      }
      assert.equal(await page.locator("#spell-search-summary").textContent(), actual.length ? `找到 ${actual.length} 筆結果` : `找不到符合「${query}」的法術`);
      assert.equal(await results.isVisible(), true);
    };
    for (const [alias, classId] of Object.entries({
      "吟遊詩人": "bard", "詩人": "bard", "吟遊": "bard", "牧師": "cleric", "德魯伊": "druid", "小D": "druid", "小德": "druid",
      "聖騎士": "paladin", "聖騎": "paladin", "遊俠": "ranger", "術士": "sorcerer",
      "契術師": "warlock", "契術": "warlock", "法師": "wizard",
      "邪術": "warlock", "邪術師": "warlock", "魔導": "warlock", "魔導師": "warlock", "魔導士": "warlock",
      "奇械": "artificer", "奇械師": "artificer"
    })) {
      await checkClass(`${alias}法術`, classId);
      for (const [level, label] of ["戲法", "一環", "二環", "三環", "四環"].entries()) {
        await checkClass(`${alias}${label}`, classId, level);
      }
    }
    await checkClass("牧師一環法術", "cleric", 1);
    await checkClass("牧師1環", "cleric", 1);
    await checkClass("  牧師 一環  ", "cleric", 1);
    await checkClass("法師九環", "wizard", 9);
    await checkClass("牧師五環", "cleric", 5);
    // 九環法術有網站版，說明也一起搜尋（只供查閱的法術只比對名稱，見 validateReferenceOnlySpells）。
    for (const query of ["祈願術", "火球", "fIrEbAlL", "專注", "法師", "牧師法術不存在"]) {
      await submit(query);
      assert.deepEqual(await buttons.allTextContents(), catalog.filter(spell => spell.text.includes(query.toLowerCase())).map(spell => spell.display), `${query}: original full-text search`);
    }
    await submit("   ");
    assert.equal(await results.isVisible(), false);
    assert.equal(await buttons.count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await checkClass("法師戲法", "wizard", 0);
    await page.locator('[aria-controls="tab-basic"]').click();
    await page.locator('[aria-controls="tab-spells"]').click();
    assert.equal(await input.isVisible(), false, "switching tabs closes search");
    await page.locator("#spell-search-fab").click();
    assert.equal(await input.inputValue(), "", "reopening search starts empty");
    assert.equal(await results.isVisible(), false);
    await checkClass("法師戲法", "wizard", 0);
    const namesBeforeDetail = await buttons.allTextContents();
    const selectedBeforeDetail = await page.evaluate(() => SpellManagement.getEntries());
    await buttons.first().click();
    assert.equal(await page.locator("#quick-build-spell-detail").isVisible(), true);
    assert.ok((await page.locator("#quick-build-spell-detail-content").textContent()).includes(namesBeforeDetail[0]));
    await page.locator(".quick-build-spell-detail-close").click();
    assert.equal(await page.locator("#quick-build-spell-detail").isVisible(), false);
    assert.equal(await buttons.first().evaluate(el => el === document.activeElement), true, "detail close restores focus");
    assert.deepEqual(await buttons.allTextContents(), namesBeforeDetail, "detail close preserves results");
    assert.deepEqual(await page.evaluate(() => SpellManagement.getEntries()), selectedBeforeDetail, "viewing detail does not prepare spells");
    // Exercise the real tour start/stop lifecycle, which clears then restores search via the public APIs.
    await page.evaluate(() => window.onboardingTour.start());
    await page.locator("#tour-skip-btn").click();
    await page.waitForFunction(() => document.getElementById("spell-search").value === "法師戲法");
    assert.deepEqual(await buttons.allTextContents(), namesBeforeDetail, "tour restores spell search results");
    await validateEquipmentSearch(page);
    await validateArtificerCatalog(browser);
    await validateReferenceOnlySpells(browser, `http://127.0.0.1:${server.address().port}/?analytics=owner`);
    await validateCustomSpellSearchAndScrolls(browser, `http://127.0.0.1:${server.address().port}/?analytics=owner`);
    const resolutionPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    resolutionPage.on("pageerror", error => errors.push(String(error)));
    try {
      await resolutionPage.addInitScript(() => localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"));
      await gotoWorkspaceSheet(resolutionPage, `http://127.0.0.1:${server.address().port}/?analytics=owner`);
      await validateSpellResolution(resolutionPage);
    } finally {
      await resolutionPage.close();
    }
    assert.deepEqual(errors, [], "no browser errors");
    console.log("Search passed: search.js and inline syntax, compatibility APIs, class aliases including Warlock variants and Artificer (absent and fixture data), levels, ordering, full-text fallback, empty/clear, keyboard, narrow viewport, spell detail/focus, equipment catalogs/details/rule links/shop checkout and tour state restoration.");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function validateSpellResolution(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  const seed = (classId, spells, extra = {}) => page.evaluate(([classId, spells, extra]) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: classId, level: "5", str: "8", dex: "12", con: "14", int: "18", wis: "16", cha: "10", hp: "1",
      mainHand: "匕首", offHand: "", armor: "", "spellcasting-ability": classId === "wizard" ? "int" : "wis",
      "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
      __multiclass: { enabled: false, classes: [] }, activeStates: [],
      __spellSlotsUsed: {}, __inventory: { version: 1, items: [] },
      __spellManagement: { version: 2, manual: false, entries: spells.map(spellId => ({ spellId, spellClass: classId })) }, ...extra });
    DiceRoller.setEnabled(true);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  }, [classId, spells, extra]);
  const spellButton = name => page.locator("#tabletop-selected-spells").getByRole("button", { name: new RegExp("^" + name + " ") });
  const dialog = name => page.getByRole("dialog", { name, exact: true });
  const openCast = async name => {
    await spellButton(name).click();
    await dialog(name).getByRole("button", { name: "施法", exact: true }).click();
    return dialog(`施放${name}`);
  };
  const spent = ring => page.evaluate(ring => collectStateObject().__spellSlotsUsed?.[ring] || 0, ring);
  const hp = () => page.locator("#hp").inputValue().then(Number);
  const history = name => page.evaluate(name => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]")
    .filter(row => row.label.startsWith(name)), name);
  const complete = name => dialog(`${name}施法結果`).getByRole("button", { name: "完成", exact: true }).click();
  const diceResult = name => page.locator("#dice-roller-title").filter({ hasText: `${name}施法結果` }).waitFor();

  await seed("wizard", ["true-strike", "shield", "misty-step", "detect-magic"], {
    background: "sage", language1: "elvish", language2: "custom", "language2-custom": "鴉語"
  });
  const search = page.locator("#tabletop-spell-search");
  const timing = page.locator("#tabletop-spell-timing");
  const firstRing = page.locator('#tabletop-selected-spells [data-spell-group-toggle="1"]');
  const visibleIds = () => page.locator("#tabletop-selected-spells button[data-spell-id]:visible").evaluateAll(nodes => nodes.map(node => node.dataset.spellId));
  const characterData = () => page.evaluate(() => JSON.stringify([collectStateObject(), collectShareState()]));
  await firstRing.click();
  const beforeFilters = await characterData();
  await search.fill("  ShIeLD ");
  assert.deepEqual(await visibleIds(), ["shield"], "English search temporarily opens the matching ring");
  await firstRing.click();
  await firstRing.click();
  await timing.selectOption("bonus-action");
  assert.deepEqual(await visibleIds(), [], "timing and names filter together");
  assert.equal(await page.locator("#tabletop-spell-filter-status").innerText(), "沒有符合篩選的法術");
  await search.fill("");
  assert.deepEqual(await visibleIds(), ["misty-step"]);
  await timing.selectOption("ritual");
  assert.deepEqual(await visibleIds(), ["detect-magic"]);
  await timing.selectOption("reaction");
  assert.deepEqual(await visibleIds(), ["shield"]);
  await timing.selectOption("action");
  await search.fill("真擊");
  assert.deepEqual(await visibleIds(), ["true-strike"]);
  assert.equal(await characterData(), beforeFilters, "search does not change character or share data");
  await page.locator("#tabletop-spell-filter-clear").click();
  assert.equal(await firstRing.getAttribute("aria-expanded"), "false", "clearing restores the previous preference");
  await firstRing.click();
  await page.evaluate(() => TabletopMode.setPanel("skills"));
  assert.equal(await page.locator("#tabletop-skills-passive-perception").textContent(), await page.locator("#tabletop-passive-perception").textContent());
  await page.locator("#tabletop-proficiencies summary").click();
  await page.locator("#tabletop-languages").filter({ hasText: "鴉語" }).waitFor();
  assert.equal(await page.locator("#tabletop-languages").innerText(), "通用語、精靈語、鴉語");
  assert.equal(await page.locator("#tabletop-tools").innerText(), "書法工具");
  await page.locator("#tabletop-proficiencies summary").click();

  await seed("wizard", ["ice-knife", "true-strike", "false-life"]);
  const ice = await openCast("寒冰破片");
  await ice.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await spent(1), 0, "cancelling before confirmation spends nothing");
  await openCast("寒冰破片");
  const iceBefore = (await history("寒冰破片")).length;
  await ice.getByLabel("使用環位").selectOption("2");
  await ice.getByRole("button", { name: "施法", exact: true }).evaluate(button => {
    button.click();
    button.click();
  });
  await dialog("寒冰破片").getByRole("button", { name: "未命中", exact: true }).click();
  const iceResult = dialog("寒冰破片施法結果");
  await iceResult.waitFor();
  assert.match(await iceResult.innerText(), /敏捷豁免.*DC 15/u);
  const iceRolls = (await history("寒冰破片")).slice(0, -iceBefore || undefined);
  assert.deepEqual(iceRolls.map(roll => roll.expression), ["2d6+1d6", "1d20+7"], "miss skips piercing and still rolls one upcast blast");
  assert.equal(await spent(2), 1, "repeated confirmation spends one slot");
  await complete("寒冰破片");

  const trueStrike = await openCast("真擊術");
  await trueStrike.getByLabel("施法武器").selectOption("main");
  await trueStrike.getByLabel("本次攻擊方式").selectOption("ranged");
  await trueStrike.getByLabel("武器傷害類型").selectOption("radiant");
  const trueBefore = (await history("真擊術")).length;
  await trueStrike.getByRole("button", { name: "施法", exact: true }).click();
  const hit = page.getByRole("button", { name: "命中", exact: true });
  await hit.click();
  const trueResult = dialog("真擊術施法結果");
  await trueResult.waitFor();
  assert.match(await trueResult.innerText(), /遠程武器命中檢定 /u);
  assert.match(await trueResult.innerText(), /額外光耀傷害/u);
  assert.deepEqual((await history("真擊術")).slice(0, -trueBefore || undefined).map(roll => roll.expression),
    ["1d6", "1d4+4", "1d20+7"], "uses the dagger with Intelligence and its separate radiant die");
  await complete("真擊術");

  await page.evaluate(() => TabletopMode.grantTemporaryHitPoints(30));
  const falseLife = await openCast("虛假生命");
  await falseLife.getByRole("button", { name: "施法", exact: true }).click();
  await diceResult("虛假生命");
  assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 30, "False Life keeps the higher temporary HP");
  await page.locator("#dice-roller-close").click();

  await seed("wizard", ["true-strike"], { mainHand: "輕弩", __inventory: { version: 1, items: [
    { uid: "crossbow", itemId: "輕弩", quantity: 1 }, { uid: "bolts", itemId: "弩矢", quantity: 2 }
  ] } });
  const missWithCrossbow = async expected => {
    const beforeShot = (await history("真擊術")).length;
    const strike = await openCast("真擊術");
    await strike.getByRole("button", { name: "施法", exact: true }).click();
    await page.getByRole("button", { name: "未命中", exact: true }).click();
    await complete("真擊術");
    assert.equal((await history("真擊術")).length, beforeShot + 1, "the miss records only the attack roll");
    assert.equal(await page.evaluate(() => Inventory.getEntry("bolts").quantity), expected, "True Strike spends only equipped bolts");
  };
  await missWithCrossbow(2);
  await page.evaluate(() => Inventory.setAmmo("bolts", true));
  await missWithCrossbow(1);
  await missWithCrossbow(0);
  const beforeEmpty = (await history("真擊術")).length;
  const emptyStrike = await openCast("真擊術");
  await emptyStrike.getByRole("button", { name: "施法", exact: true }).click();
  await emptyStrike.getByText(/需要弩矢.*卸下/u).waitFor();
  assert.equal((await history("真擊術")).length, beforeEmpty, "an empty equipped stack still blocks True Strike");
  await emptyStrike.getByRole("button", { name: "取消", exact: true }).click();

  await seed("wizard", ["true-strike", "fire-bolt"], { dex: "16",
    activeStates: [{ id: "rogue-steady-aim" }],
    __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 5, subclassId: "thief" }] } });
  await openCast("火焰箭");
  await page.getByRole("button", { name: "優勢", exact: true }).click();
  await page.getByRole("button", { name: "未命中", exact: true }).click();
  await complete("火焰箭");
  assert.deepEqual((await history("火焰箭")).slice(0, 2).map(roll => roll.expression), ["2d10", "2d20 取高+8"],
    "塑能師的強力戲法在未命中後仍擲傷害，由結算減半");
  assert.equal(await page.evaluate(() => TabletopMode.getSteadyAim()?.ready), false, "法術攻擊未命中仍用掉穩定瞄準");
  const stealthStrike = await openCast("真擊術");
  await stealthStrike.getByLabel("施法武器").selectOption("main");
  await stealthStrike.getByLabel("武器傷害類型").selectOption("radiant");
  await stealthStrike.getByRole("button", { name: "施法", exact: true }).click();
  await page.getByRole("checkbox", { name: /^偷襲/u }).check();
  await page.getByRole("combobox", { name: /^靈巧打擊/u }).selectOption("摔絆");
  await page.getByLabel("重擊（傷害骰加倍）").check();
  await hit.click();
  await trueResult.waitFor();
  assert.match(await trueResult.innerText(), /武器傷害｜光耀.*額外光耀傷害｜光耀.*偷襲｜穿刺.*摔絆.*DC 15/su, "真擊術的兩筆光耀傷害與匕首的穿刺偷襲都在摔絆前結算");
  assert.equal((await history("偷襲｜穿刺"))[0].expression, "4d6", "偷襲維持匕首原本的傷害類型，扣骰後再重擊");
  await complete("真擊術");

  await seed("cleric", ["healing-word"], { level: "2" });
  const healing = await openCast("治癒真言");
  const healingChoice = targetPicker(healing, "這次治療誰？");
  await healing.getByRole("button", { name: "施法", exact: true }).click();
  await healing.getByText("請先選這次治療的對象。").waitFor();
  assert.equal(await spent(1), 0, "target choice is required before spending a slot");
  await healingChoice.choose("display");
  await healing.getByRole("button", { name: "施法", exact: true }).click();
  await diceResult("治癒真言");
  assert.equal(await hp(), 1, "healing someone else never changes caster HP");
  const other = await history("治癒真言");
  assert.equal(other[0].expression, "2d4+3");
  await page.locator("#dice-roller-close").click();
  await openCast("治癒真言");
  await healingChoice.choose("self");
  await healing.getByRole("button", { name: "施法", exact: true }).click();
  await diceResult("治癒真言");
  const self = await history("治癒真言");
  assert.equal(self[0].expression, other[0].expression);
  assert.equal(await hp(), 1 + self[0].total, "the same healing roll increases self HP");
  assert.equal(await spent(1), 2, "each target choice spends just one slot");
  await page.locator("#dice-roller-close").click();

  await seed("cleric", ["healing-word"], { level: "6", subclass: "life" });
  await openCast("治癒真言");
  assert.equal(await healing.getByRole("checkbox", { name: /神佑醫者/u }).count(), 0, "Blessed Healer uses the same choice");
  await healingChoice.choose("display");
  const beforeBlessed = (await history("治癒真言")).length;
  await healing.getByRole("button", { name: "施法", exact: true }).click();
  await diceResult("治癒真言");
  assert.equal(await hp(), 4, "only the 3 HP from Blessed Healer goes to the caster");
  const blessedHistory = await history("治癒真言");
  assert.equal(blessedHistory.length, beforeBlessed + 1);
  assert.equal(blessedHistory[0].expression, "2d4+3+3", "Disciple of Life applies once to the same roll");
  assert.equal(await spent(1), 1);
  await page.locator("#dice-roller-close").click();
  await page.evaluate(() => DiceRoller.setEnabled(false));
}

// 自創法術（16.2a）：搜尋與查閱列出（只有網站版，只寫名稱；查閱選單收在最後一組「自創法術」，搜尋排在同一環最後）；一般商店與魔法商店的法術卷軸可以買，
// 卷軸存 spellId、環階照法術、施法資格照職業清單；卷軸算這個角色用到（分享帶這個法術）；刪除作品後卷軸留著。
async function validateCustomSpellSearchAndScrolls(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    const spellId = await page.evaluate(async () => {
      applyStateObject({ class: "wizard", level: "3", race: "human", background: "sage", "spellcasting-ability": "int",
        __spellManagement: { version: 2, manual: false, entries: [] } });
      const result = await UserContent.saveSpell({ nameZh: "星火彈", level: 1, school: "塑能", castingTime: "action", castingTimeText: "", ritual: false,
        rangeType: "60", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "", duration: "instant", durationText: "",
        concentration: false, description: "星火造成 1d6 光耀傷害", classes: ["sorcerer", "wizard"] });
      return result.spell.spellId;
    });
    await page.locator('[aria-controls="tab-spells"]').click();
    await page.locator("#spell-search-fab").click();
    const search = async query => {
      await page.locator("#spell-search").fill(query);
      await page.locator("#spell-search").press("Enter");
      return page.locator("#spell-search-result-list > div").allInnerTexts();
    };
    assert.deepEqual(await search("星火"), ["(術法)一環-星火彈"], "keyword search lists the custom spell");
    assert.equal(await page.locator("#spell-search-summary").textContent(), "找到 1 筆結果");
    const firstRing = (await search("法師一環")).filter(text => text.includes("一環-"));
    assert.equal(firstRing.at(-1), "(術法)一環-星火彈", "class search puts custom spells last in their ring");
    // 查閱：照職業清單列在法師一環最後，只有網站版。
    await page.locator("#spell-browse-button").click();
    const dialog = page.getByRole("dialog", { name: "查閱法術", exact: true });
    await dialog.locator("#spell-browse-class").selectOption("wizard");
    await dialog.locator("#spell-browse-ring").selectOption("1");
    assert.deepEqual(await dialog.locator("#spell-browse-name option").last().evaluate(option => [option.textContent, option.parentElement.label]), ["星火彈", "自創法術"],
      "the browse list groups custom spells last under 自創法術 and shows only the name");
    await dialog.locator("#spell-browse-name").selectOption(spellId);
    assert.match(await dialog.locator(".spell-browser-detail").innerText(), /星火造成 1d6 光耀傷害/);
    assert.equal(await dialog.locator(".spell-browser-detail .spell-version__tab").count(), 0, "custom spells have no SRD version");
    await dialog.locator("#spell-browse-class").selectOption("cleric");
    assert.equal(await dialog.locator(`#spell-browse-name option[value="${spellId}"]`).count(), 0, "the class list decides where it appears");
    await page.keyboard.press("Escape");
    // 一般商店：卷軸的法術清單有它（排在最後，價格照環階）。
    assert.deepEqual(await page.evaluate(() => { const options = EquipmentShop.getSpellOptions(1); return [options.at(-1).spellId, options.at(-1).nameZh]; }), [spellId, "星火彈"]);
    // 魔法商店：選 1 環、選這個法術、獲得；物品欄存 spellId。
    await page.evaluate(() => { const box = document.getElementById("magic-item-acquire"); box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); EquipmentShop.open({}); });
    await page.locator(".equipment-shop__magic-toggle").click();
    await page.locator('[data-magic-item-id="spell-scroll"] button').click();
    const grant = page.locator('.app-dialog[data-variant="magic-item-grant"]');
    await grant.locator("select").first().selectOption({ label: "1環" });
    await grant.locator("select").nth(1).selectOption({ label: "星火彈" });
    await grant.getByRole("button", { name: "獲得", exact: true }).click();
    await grant.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    const scrollView = await page.evaluate(id => {
      const entry = Inventory.getState().items.find(item => item.spellId === id);
      return { entry: entry && { itemId: entry.itemId, name: entry.name, quantity: entry.quantity }, level: Inventory.getScrollSpellLevel(entry), scrollId: Inventory.getScrollSpellId(entry),
        wizard: getSpellScrollAccess(id).allowed, usage: TabletopCustomSpells.getUsageLabels(id),
        shared: (collectShareState().__userContent?.spells || []).map(spell => spell.spellId) };
    }, spellId);
    assert.deepEqual(scrollView, { entry: { itemId: "法術卷軸", name: "星火彈法術卷軸", quantity: 1 }, level: 1, scrollId: spellId, wizard: true,
      usage: ["卷軸 1 張"], shared: [spellId] }, "custom spell scrolls keep the spellId, level, class access and count as used");
    assert.equal(await page.evaluate(id => { applyStateObject({ ...collectStateObject(), class: "cleric" }); return getSpellScrollAccess(id).allowed; }, spellId), false,
      "scroll access follows the class list");
    // 刪除作品：卷軸留著（名稱照舊），對不到法術。
    assert.equal(await page.evaluate(() => saveAllFields()), true);
    await page.evaluate(id => { window.__spellRemoval = UserContent.removeSpell(id); }, spellId);
    const removal = page.getByRole("alertdialog", { name: "移除「星火彈」？", exact: true });
    await removal.getByRole("button", { name: "移除作品", exact: true }).click();
    assert.equal(await page.evaluate(async () => (await window.__spellRemoval).ok), true);
    assert.deepEqual(await page.evaluate(id => { const entry = Inventory.getState().items.find(item => item.spellId === id); return [Boolean(entry), Inventory.getScrollSpellId(entry)]; }, spellId),
      [true, ""], "deleting the work keeps the scroll");
    // 卷軸的名稱與詳情顯示「找不到的自創法術」；存檔的名稱、spellId、數量不變。
    assert.deepEqual(await page.evaluate(id => { const entry = Inventory.getState().items.find(item => item.spellId === id);
      return [Inventory.getLabel(entry), entry.name, entry.spellId, entry.quantity]; }, spellId),
      ["法術卷軸（找不到的自創法術）", "星火彈法術卷軸", spellId, 1], "a scroll whose custom spell is gone says so");
    await page.locator('[aria-controls="tab-equipment"]').click();
    const tag = page.locator("#inventory-tags .inventory-tag", { hasText: "找不到的自創法術" }).first();
    await tag.waitFor();
    await tag.click();
    const item = page.locator('.app-dialog[data-variant="inventory-item"]');
    await item.waitFor();
    assert.match(await item.locator(".inventory-item-note").first().innerText(), /找不到的自創法術.*不能施放/u);
    assert.equal(await item.getByRole("button", { name: /^施展/ }).count(), 0, "a scroll of a missing custom spell cannot be cast");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    console.log("Custom spells in search, lookup and scroll shops: keyword/class search, lookup by class list, normal and magic shop scrolls, scroll level and access, share and deletion passed.");
  } finally {
    await page.close();
  }
}

// 只供查閱（只有 SRD 版）的法術：目前內容檔沒有，用假資料把祈願術改成只供查閱，測這條保留的路徑。
// 查閱法術只開 SRD 版（沒有頁籤）；搜尋只比對名稱，結果只開詳情、不詢問是否準備；都不改角色資料。
async function validateReferenceOnlySpells(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  await routeReferenceOnlySpells(context, ["wish", "chain-lightning", "etherealness"]);
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    assert.deepEqual(await page.evaluate(() => [SpellCatalog.getSpell("wish"), SpellCatalog.getReferenceSpell("wish")?.playable, SpellCatalog.getMaxLevel()]),
      [undefined, false, 9], "the fixture turns Wish into a lookup-only spell");
    await page.locator('[aria-controls="tab-spells"]').click();
    await page.locator("#spell-search-fab").click();
    const before = await page.evaluate(() => JSON.stringify(collectStateObject()));
    await page.locator("#spell-browse-button").click();
    const dialog = page.getByRole("dialog", { name: "查閱法術", exact: true });
    await dialog.locator("#spell-browse-class").selectOption("wizard");
    await dialog.locator("#spell-browse-ring").selectOption("9");
    await dialog.locator("#spell-browse-name").selectOption("wish");
    const wishDetail = dialog.locator(".spell-browser-detail");
    await wishDetail.locator(".spell-version__attribution").waitFor();
    assert.equal(await wishDetail.locator(".spell-version__tab").count(), 0, "lookup-only spells show SRD 版 without tabs");
    assert.match(await wishDetail.innerText(), /^學派: 咒法\n施法時間: 動作/u);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    // 搜尋：只供查閱的祈願術只比對名稱；說明提到祈願術、有網站版的法術照常列出。
    const expected = await page.evaluate(() => SpellCatalog.getAllReferenceSpells()
      .filter(spell => spell.spellId === "wish" || SpellCatalog.getSpell(spell.spellId)?.desc.includes("祈願術"))
      .map(spell => `${spell.nameZh} ${spell.nameEn}`));
    assert.ok(expected.includes("祈願術 Wish") && expected.length > 1);
    await page.locator("#spell-search").fill("祈願術");
    await page.locator("#spell-search").press("Enter");
    const buttons = page.locator("#spell-search-result-list button");
    assert.deepEqual(await buttons.allTextContents(), expected);
    const prepared = await page.evaluate(() => SpellManagement.getEntries());
    await buttons.filter({ hasText: "祈願術 Wish" }).click();
    const lookupDetail = page.locator("#quick-build-spell-detail");
    await lookupDetail.locator(".spell-version__attribution").waitFor();
    assert.equal(await lookupDetail.locator(".quick-build-spell-prepare").isVisible(), false, "lookup-only spells never ask to prepare");
    assert.equal(await lookupDetail.locator(".spell-version__tab").count(), 0);
    await page.locator(".quick-build-spell-detail-close").click();
    assert.deepEqual(await page.evaluate(() => SpellManagement.getEntries()), prepared, "viewing lookup-only spells does not prepare them");
    assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), before, "looking up lookup-only spells does not change character data");
    // 法術卷軸：只有 SRD 版的法術不能施法（手動管理也一樣），只有「使用」。
    await page.evaluate(() => {
      applyStateObject({ class: "fighter", level: "5", __inventory: { version: 1, items: [] } });
      Inventory.add([{ itemId: "法術卷軸", name: "連鎖閃電法術卷軸", quantity: 1, spellId: "chain-lightning" }]);
      SpellManagement.setManual(true, { confirm: false });
    });
    await page.locator('[aria-controls="tab-equipment"]').click();
    await page.locator("#inventory-tags .inventory-tag", { hasText: "連鎖閃電法術卷軸" }).first().click();
    const item = page.locator('.app-dialog[data-variant="inventory-item"]');
    await item.waitFor();
    assert.equal(await item.getByRole("button", { name: "施展連鎖閃電法術卷軸" }).count(), 0, "SRD-only spells cannot be cast from a scroll");
    assert.equal(await item.getByRole("button", { name: "使用連鎖閃電法術卷軸" }).count(), 1, "SRD-only scrolls can still be used up");
    await page.keyboard.press("Escape");
    await item.waitFor({ state: "detached" });
    // 藥水與油的法術連結：只有 SRD 版的以太化只顯示 SRD 版、沒有施法按鈕。
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "5", __inventory: { version: 1, items: [{ uid: "oil", quantity: 1, magic: { id: "oil-of-etherealness" } }] } }));
    await page.locator('[data-inventory-uid="oil"]').click();
    await item.waitFor();
    await item.getByRole("button", { name: "查看以太化的法術內容" }).click();
    const detail = page.locator(".app-dialog").last();
    await detail.locator(".spell-version__attribution").waitFor();
    assert.deepEqual([await detail.locator(".spell-version__tab").count(), await detail.getByRole("button", { name: "施法", exact: true }).count()], [0, 0], "spell links show the SRD text without casting");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await item.waitFor({ state: "detached" });
    assert.deepEqual(errors, [], "no browser errors with lookup-only spells");
  } finally {
    await context.close();
  }
}

// Synthetic catalog verifies cross-project Artificer support without adding game rules or production spells.
async function validateArtificerCatalog(browser) {
  const page = await browser.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await page.setContent(`
      <form id="spell-search-form"><input id="spell-search"><button type="submit">搜尋</button></form>
      <section id="spell-search-results" class="is-hidden">
        <p id="spell-search-summary"></p><div id="spell-search-result-list"></div>
      </section>`);
    await page.evaluate(() => {
      const spells = [
        { spellId: "fixture-b", nameZh: "測試乙", nameEn: "Beta", level: 1, desc: "", classes: ["artificer", "wizard"] },
        { spellId: "fixture-cantrip", nameZh: "測試戲法", nameEn: "Cantrip", level: 0, desc: "", classes: ["artificer"] },
        { spellId: "fixture-decoy", nameZh: "測試對照", nameEn: "Decoy", level: 1, desc: "奇械法術 奇械師法術 奇械一環", classes: ["wizard"] },
        { spellId: "fixture-a", nameZh: "測試甲", nameEn: "Alpha", level: 1, desc: "", classes: ["artificer"] }
      ];
      const reference = spell => ({ spellId: spell.spellId, nameZh: spell.nameZh, nameEn: spell.nameEn, level: spell.level, playable: true, classIds: spell.classes });
      window.SpellCatalog = {
        getAllReferenceSpells: () => spells.map(reference),
        getReferenceSpell: id => spells.filter(spell => spell.spellId === id).map(reference)[0],
        getSpell: id => spells.find(spell => spell.spellId === id),
        getClassIds: id => spells.find(spell => spell.spellId === id).classes,
        getDisplayName: id => spells.find(spell => spell.spellId === id).nameZh
      };
      window.autoPrepareSpellFromFeature = (id, trigger) => {
        window.selectedFixture = { id, text: trigger.textContent };
      };
    });
    await page.addScriptTag({ path: path.join(__dirname, "search.js") });
    const input = page.locator("#spell-search");
    const rows = page.locator("#spell-search-result-list > div");
    for (const alias of ["奇械", "奇械師"]) {
      for (const [suffix, expected] of [
        ["法術", ["(奇)戲法-測試戲法", "(奇)一環-測試甲", "(奇法)一環-測試乙"]],
        ["一環", ["(奇)一環-測試甲", "(奇法)一環-測試乙"]],
        ["1環法術", ["(奇)一環-測試甲", "(奇法)一環-測試乙"]],
        ["戲法", ["(奇)戲法-測試戲法"]],
        ["二環", []]
      ]) {
        const query = alias + suffix;
        await input.fill(query);
        await input.press("Enter");
        assert.deepEqual(await rows.allTextContents(), expected, `${query}: class membership, level, order and labels`);
        assert.equal(await page.locator("#spell-search-summary").textContent(), expected.length
          ? `找到 ${expected.length} 筆結果` : `找不到符合「${query}」的法術`);
      }
    }
    await input.fill("奇械一環");
    await input.press("Enter");
    await rows.first().getByRole("button").click();
    assert.deepEqual(await page.evaluate(() => window.selectedFixture), { id: "fixture-a", text: "測試甲" }, "Artificer detail delegates to the host");
    assert.deepEqual(errors, [], "Artificer fixture has no browser errors");
  } finally {
    await page.close();
  }
}

async function validateToolProficiencyDetails(page) {
  const tab = name => page.locator(`[aria-controls="tab-${name}"]`).click();
  const list = page.locator("#tool-proficiency-list");
  const rowFor = id => list.locator(".tool-proficiency-row").filter({ has: page.locator(`#${id}`) });
  const detail = page.locator("#equipment-detail-modal");
  const view = async (id, title, closeWithButton = false) => {
    const row = rowFor(id);
    const button = row.locator(".tool-proficiency-view");
    assert.equal(await button.count(), 1, `${id}: one view button`);
    const selected = await row.locator("select").inputValue();
    await button.focus();
    await button.press("Enter");
    assert.equal(await detail.isVisible(), true, `${id}: opens shared detail`);
    assert.equal(await detail.locator("#equipment-detail-title").textContent(), title);
    assert.match(await detail.locator("#equipment-detail-content").textContent(), /使用：/u);
    if (closeWithButton) await detail.getByRole("button", { name: "關閉裝備詳情" }).click();
    else await page.keyboard.press("Escape");
    assert.equal(await detail.isVisible(), false);
    assert.equal(await button.evaluate(el => el === document.activeElement), true, `${id}: restores focus`);
    assert.equal(await row.locator("select").inputValue(), selected, `${id}: selection unchanged`);
  };
  const checkLayout = async () => {
    for (const width of [1100, 320]) {
      await page.setViewportSize({ width, height: 850 });
      const controls = await list.locator(".tool-proficiency-control").evaluateAll(nodes => nodes.map(node => {
        const select = node.querySelector("select").getBoundingClientRect();
        const button = node.querySelector(".tool-proficiency-view").getBoundingClientRect();
        return { selectRight: select.right, selectTop: select.top, buttonLeft: button.left, buttonTop: button.top, right: node.getBoundingClientRect().right, scroll: node.scrollWidth, width: node.clientWidth };
      }));
      controls.forEach(control => {
        assert.ok(control.buttonLeft >= control.selectRight, "view stays to the right of its select");
        assert.ok(Math.abs(control.selectTop - control.buttonTop) < 12, "view stays on the same line");
        assert.ok(control.scroll <= control.width + 1 && control.right <= width, "tool controls fit narrow viewport");
      });
    }
  };
  await tab("basic");
  await page.locator("#class").selectOption("bard");
  await page.locator("#background").selectOption("");
  await tab("skills");
  assert.equal(await rowFor("tool-proficiency-0").locator(".tool-proficiency-view").isDisabled(), true);
  assert.equal(await rowFor("bard-instrument-1").locator(".tool-proficiency-view").isDisabled(), true);
  await page.locator("#bard-instrument-1").selectOption("長笛");
  await view("bard-instrument-1", "樂器"); // Works before the first equipment search.
  await page.locator("#add-tool-proficiency").click();
  assert.equal(await rowFor("tool-proficiency-1").locator(".tool-proficiency-view").isDisabled(), true);
  await page.locator("#tool-proficiency-1").selectOption("煉金師工具");
  await view("tool-proficiency-1", "煉金師工具", true);
  await page.locator("#tool-proficiency-1").selectOption("紙牌");
  await view("tool-proficiency-1", "賭具");
  await tab("basic");
  await page.locator("#background").selectOption("sage");
  await tab("skills");
  assert.equal(await page.locator("#tool-proficiency-0").isDisabled(), true);
  await view("tool-proficiency-0", "書法工具");
  await checkLayout();
  await tab("basic");
  await page.locator("#class").selectOption("rogue");
  await page.locator("#background").selectOption("soldier");
  await tab("skills");
  assert.equal(await page.locator("#bard-instrument-1").count(), 0);
  assert.equal(await page.locator("#rogue-fixed-tool-proficiency").isDisabled(), true);
  await view("rogue-fixed-tool-proficiency", "盜賊工具");
  assert.equal(await rowFor("tool-proficiency-0").locator(".tool-proficiency-view").isDisabled(), true);
  await page.locator("#tool-proficiency-0").selectOption("骰子");
  await view("tool-proficiency-0", "賭具");
  await checkLayout();
  await rowFor("tool-proficiency-1").locator(".tool-proficiency-remove").click();
  await page.locator("#add-tool-proficiency").click();
  assert.equal(await rowFor("tool-proficiency-1").locator(".tool-proficiency-view").isDisabled(), true);
  await page.locator("#tool-proficiency-1").selectOption("草藥工具");
  await view("tool-proficiency-1", "草藥工具");
  await rowFor("tool-proficiency-1").locator(".tool-proficiency-remove").click();
  await tab("basic");
  await page.locator("#class").selectOption("druid");
  await page.locator("#background").selectOption("sage");
  await tab("skills");
  assert.equal(await page.locator("#rogue-fixed-tool-proficiency").count(), 0);
  assert.equal(await page.locator("#druid-fixed-tool-proficiency").inputValue(), "草藥工具");
  assert.equal(await page.locator("#druid-fixed-tool-proficiency").isDisabled(), true);
  assert.equal(await rowFor("druid-fixed-tool-proficiency").locator("label").textContent(), "職業提供 #1");
  await view("druid-fixed-tool-proficiency", "草藥工具");
  await tab("basic");
  await page.locator("#background").selectOption("seeker");
  await tab("skills");
  assert.equal(await page.locator("#tool-proficiency-0").inputValue(), "草藥工具");
  assert.equal(await page.locator("#druid-fixed-tool-proficiency").count(), 0, "fixed background and class tools stay unique");
  await tab("basic");
  await page.locator("#background").selectOption("sage");
  await page.locator("#class").selectOption("monk");
  await tab("skills");
  const monk = page.locator("#monk-tool-proficiency-1");
  assert.equal(await monk.isDisabled(), false);
  assert.deepEqual(await monk.locator("option").evaluateAll(options => options.filter(o => o.value).map(o => o.value)),
    await page.evaluate(() => [...ToolProficiencyCatalog.artisanTools, ...ToolProficiencyCatalog.instruments]));
  assert.equal(await monk.locator('option[value="書法工具"]').isDisabled(), true, "background tool excluded from other choices");
  await monk.selectOption("木匠工具");
  await view("monk-tool-proficiency-1", "木匠工具");
  await monk.selectOption("長笛");
  await view("monk-tool-proficiency-1", "樂器");
  await checkLayout();
  const state = await page.evaluate(() => collectStateObject());
  await page.evaluate(state => {
    applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter" });
    // 選項先於職業的 JSON 仍須還原；沿用舊手動工具欄位。
    applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, "monk-tool-proficiency-1": state["monk-tool-proficiency-1"], ...state,
      "tool-proficiency-list-count": 2, "tool-proficiency-1": "骰子" });
  }, state);
  assert.equal(await monk.inputValue(), "長笛", "JSON restores class choice regardless of key order");
  assert.equal(await page.locator("#tool-proficiency-1").inputValue(), "骰子", "legacy manual rows preserved");
  const shareUrl = new URL(await page.evaluate(async () => {
    const state = collectShareState();
    return new URL(await encodeStateToHash(state), location.href).href;
  }));
  shareUrl.searchParams.set("analytics", "owner");
  const shared = await page.context().browser().newPage();
  await shared.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  try {
    await gotoWorkspaceSheet(shared, shareUrl.href);
    await shared.waitForFunction(() => document.getElementById("monk-tool-proficiency-1")?.value === "長笛");
    assert.equal(await shared.locator("#tool-proficiency-1").inputValue(), "骰子");
  } finally { await shared.close(); }
  await page.evaluate(() => flushPendingAutosave());
  const reloadUrl = new URL(shareUrl.href);
  reloadUrl.hash = "";
  await gotoWorkspaceSheet(page, reloadUrl.href);
  await page.waitForFunction(() => document.getElementById("monk-tool-proficiency-1")?.value === "長笛");
  if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
  await tab("skills");
  assert.equal(await page.locator("#tool-proficiency-1").inputValue(), "骰子", "autosave restores tool rows");
  await page.evaluate(() => replaceToolProficiencies(["書法工具", "木匠工具", "骰子"]));
  assert.equal(await monk.inputValue(), "木匠工具", "quick build writes eligible class tool into its own slot");
  assert.equal(await page.locator("#tool-proficiency-1").inputValue(), "骰子");
  await tab("basic");
  await page.locator("#class").selectOption("fighter");
  await tab("skills");
  assert.equal(await list.locator('[data-tool-source="class"]').count(), 0, "class changes remove derived tools only");
  assert.equal(await page.locator("#tool-proficiency-1").inputValue(), "骰子");
  console.log("Tool details and automation passed: bard/rogue/druid/monk sources, allowed choices, deduplication, JSON/share/autosave/quick-build compatibility, keyboard/focus and desktop/narrow layout.");
}

// 使用同一份 YAML 編譯圖鑑、商店與物品欄。說明文字即使像商品或重量，也只能影響顯示。
function validateEquipmentSource() {
  const { loadEquipment, compileEquipment } = require("./tools/equipment-content/load");
  const { deriveShopItems } = require("./tools/equipment-content/shop-items");
  const { createSchemaValidators } = require("./tools/content/yaml");
  const { data, shopItems } = loadEquipment();
  const missing = structuredClone(data);
  delete missing.names.english.背包;
  assert.throws(() => compileEquipment(missing), /names\.yaml english.*背包/u);
  const extra = structuredClone(data);
  extra.names.english.不存在的商品 = "Unknown";
  assert.throws(() => compileEquipment(extra), /names\.yaml english.*不存在的商品/u);
  const invalidAmmo = structuredClone(data);
  invalidAmmo.weapons.weapons.flatMap(weapon => weapon.properties).find(property => property.ammunition).ammunition.ammo = "不存在的彈藥";
  assert.throws(() => compileEquipment(invalidAmmo), /weapons\.yaml.*ammo.*不存在的彈藥/u);
  const gear = data.notes.sections.冒險用品.items;
  const backpack = gear.find(entry => entry.name === "背包");
  backpack.description = "背包 (2 金幣)\n重量: 99 磅\n另一個品項（3 金幣）\n重量：1 磅";
  gear.find(entry => entry.name === "彈藥").tableHeader = "品項";
  assert.deepEqual(deriveShopItems(data), shopItems, "description punctuation and table labels cannot alter products");
  backpack.weight = 0;
  assert.equal(deriveShopItems(data).find(entry => entry.name === backpack.name).weight, 0, "zero is a valid weight");
  const schema = "equipment#/definitions/notesFile";
  const validate = createSchemaValidators([schema])[schema];
  assert.ok(validate(data.notes));
  delete backpack.weight;
  assert.ok(!validate(data.notes), "omitted weights fail validation");
}

async function validateEquipmentSearch(page) {
  validateEquipmentSource();
  await validateToolProficiencyDetails(page);
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.locator('[aria-controls="tab-equipment"]').click();
  const reference = page.locator("#equipment-notes-section > details");
  assert.equal(await reference.evaluate(node => node.open), false, "the equipment reference starts collapsed");
  await page.locator("#equipment-search-fab").click();
  assert.equal(await reference.evaluate(node => node.open), false, "search leaves the reference collapsed");
  const input = page.locator("#equipment-search");
  const results = page.locator("#equipment-search-results");
  const buttons = page.locator("#equipment-search-result-list button");
  const detail = page.locator("#equipment-detail-modal");
  const submit = async query => {
    await input.fill(query);
    await input.press("Enter");
  };
  for (const name of ["強酸", "煉金師工具", "樂器", "彈藥", "匕首", "皮甲", "盾牌", "油"]) {
    await submit(name);
    const button = buttons.filter({ hasText: new RegExp(`^${name}$`, "u") });
    assert.equal(await button.count(), 1, `${name}: indexed once from notes or structured catalog`);
    await button.click();
    assert.equal(await detail.isVisible(), true);
    assert.equal(await page.locator("#equipment-detail-title").textContent(), name);
    assert.ok((await page.locator("#equipment-detail-content").textContent()).trim(), `${name}: detail content`);
    if (name === "彈藥") {
      assert.ok(await detail.locator("table tbody tr").count(), "ammunition detail includes the variant table");
    }
    if (name === "油") {
      assert.match(await page.locator("#equipment-detail-content").textContent(), /潑灑、燃燒[\s\S]*潑灑地面[\s\S]*一瓶油可燃燒 6 小時/u, "multi-paragraph item detail is not cut at subheadings");
    }
    if (name === "樂器" || name === "彈藥") {
      assert.equal(await detail.locator(".equipment-detail-modal__actions select").count(), 1, "multiple purchase choices");
    }
    await page.keyboard.press("Escape");
    assert.equal(await detail.isVisible(), false);
    assert.equal(await button.evaluate(el => el === document.activeElement), true, "equipment detail restores focus");
  }
  // English names are searchable (including table rows and tool variants) and shown only beside the detail title.
  for (const [query, name, english, mastery] of [
    ["FLAIL", "連枷", "Flail", "Sap"],
    ["alchemist's supplies", "煉金師工具", "Alchemist's Supplies"],
    ["crystal", "奧術法器", "Arcane Focus"],
    ["lute", "樂器", "Musical Instrument"],
    ["chain mail", "鎖子甲", "Chain Mail"]
  ]) {
    await submit(query);
    const button = buttons.filter({ hasText: new RegExp(`^${name}$`, "u") });
    assert.equal(await button.count(), 1, `${query}: finds ${name}`);
    assert.doesNotMatch((await buttons.allTextContents()).join(""), /[A-Za-z]/u, "result names stay Chinese");
    await button.click();
    assert.equal(await page.locator("#equipment-detail-title").textContent(), name);
    assert.equal(await page.locator("#equipment-detail-title-en").textContent(), english);
    if (mastery) {
      assert.equal(await detail.locator(".equipment-detail-stats .equipment-detail-english").textContent(), mastery, "mastery English");
    }
    await page.keyboard.press("Escape");
  }
  // Table rows and tool variants are their own results; they open the shared detail with that item preselected.
  for (const [query, name, parent, english] of [["orb", "寶珠", "奧術法器", "Orb"], ["魯特琴", "魯特琴", "樂器", "Lute"]]) {
    await submit(query);
    const row = page.locator("#equipment-search-result-list .equipment-search-result-item")
      .filter({ has: page.locator(".equipment-search-result-name", { hasText: new RegExp(`^${name}$`, "u") }) });
    assert.equal(await row.count(), 1, `${query}: variant result`);
    assert.equal(await row.locator(".equipment-search-result-category").textContent(), parent);
    await row.getByRole("button").click();
    assert.equal(await page.locator("#equipment-detail-title").textContent(), parent);
    const select = detail.locator(".equipment-detail-modal__actions select");
    assert.match(await select.evaluate(el => el.selectedOptions[0].textContent), new RegExp(`^${name}，`, "u"), `${name}: preselected`);
    if (parent === "奧術法器") {
      assert.deepEqual(await detail.locator(".equipment-detail-table tbody td:first-child .equipment-detail-english").allTextContents(),
        ["Crystal", "Orb", "Rod", "Staff", "Wand"], "table item English");
    }
    assert.equal(await detail.locator(".equipment-detail-table .equipment-item-link").count(), 0, "detail tables show plain item names");
    await detail.getByRole("button", { name: "加入購物清單", exact: true }).click();
    assert.equal(await page.locator(`.app-dialog[data-variant="equipment-shop"] [data-shop-count="${name}"]`).textContent(), "已選 1", `${english}: selected variant added to cart`);
    await emptyCartAndCloseShop(page);
  }
  // Rule descriptions overlay the current detail without changing search or equipment state.
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 850 });
    for (const [name, rules] of [
      ["匕首", [["property", "靈巧"], ["property", "輕型"], ["property", "投擲"], ["property", "射程"], ["mastery", "迅切"]]],
      ["手槍", [["property", "彈藥"], ["property", "裝填"], ["mastery", "侵擾"]]],
      ["長棍", [["property", "兩用"]]],
      ["騎槍", [["property", "雙手"]]],
      ["鎖子甲", [["armor", "力量需求"], ["armor", "隱匿劣勢"]]]
    ]) {
      await submit(name);
      const namesBefore = await buttons.allTextContents();
      const result = buttons.filter({ hasText: new RegExp(`^${name}$`, "u") });
      await result.click();
      const contentBefore = await detail.locator("#equipment-detail-content").textContent();
      if (name === "匕首") assert.match(contentBefore, /投擲 \(射程 20\/60\)/u);
      if (name === "手槍") assert.match(contentBefore, /彈藥 \(射程 30\/90；子彈\)/u);
      if (name === "長棍") assert.match(contentBefore, /兩用 \(1d8\)/u);
      if (name === "騎槍") assert.match(contentBefore, /雙手（除非騎乘）/u);
      for (const [index, [kind, rule]] of rules.entries()) {
        const trigger = detail.locator(`[data-equipment-rule-kind="${kind}"][data-equipment-rule="${rule}"]`);
        if (index % 2) {
          await trigger.focus();
          await trigger.press("Enter");
        } else {
          await trigger.click();
        }
        const dialog = page.locator(".app-dialog");
        assert.equal(await dialog.isVisible(), true, `${name}/${rule}: rule opens`);
        assert.match(await dialog.locator("h2").textContent(), new RegExp(rule, "u"));
        assert.equal(await dialog.locator(".app-dialog__body").textContent(),
          await page.evaluate(({ kind, rule }) => WEAPON_RULE_DESCRIPTIONS[kind][rule], { kind, rule }), "uses canonical description");
        assert.equal(await detail.evaluate(el => el.inert), true, "detail is inert while rule dialog is open");
        await page.keyboard.press("Shift+Tab");
        assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, "focus stays inside rule dialog");
        if (index % 3 === 0) await page.keyboard.press("Escape");
        else if (index % 3 === 1) await dialog.getByRole("button", { name: "關閉訊息" }).click();
        else await dialog.getByRole("button", { name: "知道了" }).click();
        assert.equal(await dialog.count(), 0);
        assert.equal(await detail.isVisible(), true, "closing rule keeps equipment detail open");
        assert.equal(await detail.evaluate(el => el.inert), false);
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true, "closing rule restores keyword focus");
        assert.equal(await detail.locator("#equipment-detail-content").textContent(), contentBefore);
      }
      await page.keyboard.press("Escape");
      assert.equal(await detail.isVisible(), false);
      assert.equal(await result.evaluate(el => el === document.activeElement), true);
      assert.deepEqual(await buttons.allTextContents(), namesBefore);
      assert.equal(await input.inputValue(), name);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await submit("強酸");
  const names = await buttons.allTextContents();
  const acid = buttons.filter({ hasText: /^強酸$/u });
  await acid.click();
  await detail.getByRole("button", { name: "加入購物清單", exact: true }).click();
  const shop = page.locator('.app-dialog[data-variant="equipment-shop"]');
  assert.equal(await shop.isVisible(), true, "search detail opens the shop");
  assert.equal(await detail.isVisible(), false);
  assert.equal(await shop.locator(".equipment-shop__badge").textContent(), "1");
  await emptyCartAndCloseShop(page);
  assert.deepEqual(await buttons.allTextContents(), names, "closing the shop preserves results");
  assert.equal(await acid.evaluate(el => el === document.activeElement), true, "closing the shop restores result focus");

  await page.evaluate(() => window.onboardingTour.start());
  await page.locator("#tour-skip-btn").click();
  await page.waitForFunction(() => document.getElementById("equipment-search").value === "強酸");
  assert.deepEqual(await buttons.allTextContents(), names, "tour restores equipment search results");
  // Return to equipment and reopen the toolbar; tab changes intentionally clear search.
  await page.locator('[aria-controls="tab-equipment"]').click();
  await page.locator("#equipment-search-fab").click();
  await submit("不存在的裝備xyz");
  assert.equal(await buttons.count(), 0);
  assert.equal(await results.isVisible(), true);
  assert.match(await page.locator("#equipment-search-summary").textContent(), /找不到/u);
  await page.locator("#equipment-search-clear").click();
  assert.equal(await input.inputValue(), "");
  assert.equal(await results.isVisible(), false);
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  await submit("強酸");
  await page.locator('[aria-controls="tab-basic"]').click();
  await page.locator('[aria-controls="tab-equipment"]').click();
  await page.locator("#equipment-search-fab").click();
  assert.equal(await input.inputValue(), "", "switching tabs clears equipment search");
  assert.equal(await results.isVisible(), false);
  // 目錄測試要在說明第一次載入之前：治療藥水與法術卷軸的詳情也會載入魔法物品說明。
  await validateMagicItemCatalog(page);
  await validateEquipmentShop(page);
  await validateInventory(page);
  await validateMagicItemShop(page);
  await validateSpecialWeapons(page);
}

// 特殊武器（規劃 22.3、22.5）：鏈條（武器）只在熟練（鐵索使）時列在主手、副手下拉，裝備時拿物品欄那條冒險用品「鏈條」；
// 沒熟練時不列（鏈條照舊只能當臨時武器），物品欄照常顯示鏈條；已裝備後失去熟練時保留並標「鏈條（沒有熟練）」、不卸下；商店不賣「鏈條（武器）」。
async function validateSpecialWeapons(page) {
  await page.evaluate(() => { TabletopMode.setMode("sheet"); });
  const base = { class: "fighter", level: "4", race: "human", background: "soldier", str: "16", dex: "14", mainHand: "", offHand: "", armor: "",
    "weapon-attack-automation": true, __inventory: { version: 1, items: [{ uid: "chain", itemId: "鏈條", quantity: 1 }] } };
  const sheet = extra => page.evaluate(state => {
    applyStateObject(state);
    return { options: [...document.getElementById("mainHand").options].map(option => option.textContent), value: document.getElementById("mainHand").value,
      attack: ["name", "hit", "dmg"].map(key => document.getElementById(`atk-main-${key}`).value),
      held: Inventory.entries().map(entry => [entry.itemId, entry.slot || ""]), summary: document.getElementById("equipment-loadout-summary-content").textContent };
  }, { ...base, ...extra });
  const untrained = await sheet({});
  assert.deepEqual(untrained.options, ["-- 請選擇 --", "徒手", "臨時武器", "（物品欄沒有武器）"], "without proficiency the chain is not offered as a weapon");
  assert.deepEqual(untrained.held, [["鏈條", ""]], "the inventory still shows the chain");
  const trained = await sheet({ "feat-choice-fighter-level-4": "鐵索使" });
  assert.deepEqual(trained.options, ["-- 請選擇 --", "徒手", "臨時武器", "-- 特殊 --", "鏈條（武器）"], "Chain Handler lists the chain as a special weapon");
  const wielded = await sheet({ "feat-choice-fighter-level-4": "鐵索使", mainHand: "鏈條（武器）" });
  assert.deepEqual([wielded.attack, wielded.held], [["鏈條（武器）", "+5", "1d8+3鈍擊"], [["鏈條", "mainHand"]]],
    "the chain is finesse, proficient, and takes the adventuring-gear chain from the inventory");
  assert.match(wielded.summary, /鏈條（武器）：近戰、1d8 鈍擊、靈巧、觸及、雙手/u);
  const lost = await sheet({ "feat-choice-fighter-level-4": "強韌體魄", mainHand: "鏈條（武器）" });
  assert.deepEqual([lost.options.at(-1), lost.value, lost.attack[1], lost.held], ["鏈條（沒有熟練）", "鏈條（武器）", "+3", [["鏈條", "mainHand"]]],
    "losing the feat keeps the chain equipped, marked, without the proficiency bonus");
  assert.match(lost.summary, /警告：未熟練/u);
  assert.equal(await page.evaluate(() => EQUIPMENT_SHOP_ITEMS.some(item => item.name === "鏈條（武器）")), false, "the shop does not sell the special weapon");
  assert.equal(await page.evaluate(() => [getWeaponDefinition("鏈條（武器）")?.category, isRangedWeapon(getWeaponByName("鏈條（武器）")), isMonkWeapon(getWeaponByName("鏈條（武器）"))].join()),
    "special,false,false", "the definition layer knows the special weapon");
  await page.evaluate(state => applyStateObject(state), base);
}

// 魔法商店：切換按鈕與模式、分類與清單、取得視窗的基本款與選項、寫入物品欄的形狀，以及物品視窗的說明與使用。
async function validateMagicItemShop(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.evaluate(() => { TabletopMode.setMode("sheet"); });
  await page.locator('[aria-controls="tab-equipment"]').click();
  await page.evaluate(() => {
    applyStateObject({ ...collectStateObject(), "magic-item-acquire": false });
    document.getElementById("gear-notes").value = "";
    Inventory.restore({ version: 1, items: [] });
  });
  const shop = page.locator('.app-dialog[data-variant="equipment-shop"]');
  const grant = page.locator('.app-dialog[data-variant="magic-item-grant"]');
  const toggle = shop.locator(".equipment-shop__magic-toggle");
  const chrome = () => shop.evaluate(root => ({
    title: root.querySelector("h2").textContent,
    balance: root.querySelector(".equipment-shop__balance").textContent,
    pressed: root.querySelector(".equipment-shop__magic-toggle").getAttribute("aria-pressed"),
    cartDisabled: root.querySelector(".equipment-shop__cart-button").disabled,
    badge: root.querySelector(".equipment-shop__badge").textContent,
    footer: getComputedStyle(root.querySelector(".app-dialog__actions")).display !== "none"
  }));
  const row = id => shop.locator(`[data-magic-item-id="${id}"] button`);
  const openGrant = async (id) => {
    await row(id).click();
    await grant.locator(".magic-item-detail__text").getByText("載入說明中").waitFor({ state: "detached" });
  };
  const get = () => grant.getByRole("button", { name: "獲得", exact: true });
  const finishGrant = async () => {
    await get().click();
    await grant.waitFor({ state: "detached" });
  };

  // 先以關閉狀態驗證：商店沒有魔法物品按鈕；第一次打開也直接切換。
  const more = page.locator("#inventory-more");
  const magicSwitch = page.locator("#inventory-magic-toggle");
  const acquireState = () => page.evaluate(() => [document.getElementById("magic-item-acquire").checked,
    document.getElementById("inventory-magic-toggle").getAttribute("aria-pressed"), dndStorage.getItem("dnd.magicItemAcquireNoticeSeen.v1")]);
  const shopHasMagicButton = async () => {
    await page.evaluate(() => { EquipmentShop.open(); });
    const count = await toggle.count();
    await page.keyboard.press("Escape");
    await shop.waitFor({ state: "detached" });
    return count > 0;
  };
  assert.deepEqual(await acquireState(), [false, "false", null], "magic items start off without a notice marker");
  assert.equal(await shopHasMagicButton(), false, "the shop has no magic button while the switch is off");
  await more.click();
  assert.deepEqual(await page.locator("#inventory-more-panel button:not([hidden])").evaluateAll(buttons => buttons.map(button => button.id)).then(ids => ids.slice(ids.indexOf("inventory-coins-toggle"))),
    ["inventory-coins-toggle", "inventory-weight-toggle", "inventory-magic-toggle", "inventory-text-only"], "the switch sits with the coin and weight switches");
  const notice = page.getByRole("alertdialog", { name: "開啟魔法物品？" });
  await magicSwitch.click();
  assert.deepEqual([await notice.count(), ...await acquireState(), await more.getAttribute("aria-expanded")],
    [0, true, "true", null, "true"], "first switch-on is immediate, leaves the menu open and stores no notice");
  await magicSwitch.click();
  assert.deepEqual([...await acquireState(), await more.getAttribute("aria-expanded")], [false, "false", null, "true"], "switching off asks nothing and keeps the menu open");
  await magicSwitch.click();
  assert.deepEqual([await notice.count(), ...await acquireState()], [0, true, "true", null], "switching on again is immediate");
  await page.keyboard.press("Escape");

  // 從明確的品項開啟，上一段測試留下的分類與搜尋不影響這裡。
  await page.evaluate(() => { EquipmentShop.open({ focusName: "繩索" }); });
  assert.deepEqual(await shop.locator(".equipment-shop__header-actions button").evaluateAll(buttons => buttons.map(button => button.classList[button.classList.length - 1])),
    ["equipment-shop__magic-toggle", "equipment-shop__cart-button", "app-dialog__close"], "the magic toggle sits left of the cart");
  assert.equal(await toggle.locator("svg").getAttribute("viewBox"), "0 0 24 24", "the toggle is an inline SVG icon");
  await shop.locator(".equipment-shop__add").first().click();
  const normal = await chrome();
  assert.deepEqual([normal.title, normal.pressed, normal.cartDisabled, normal.footer], ["商店", "false", false, true], "shop starts in normal mode");

  await toggle.click();
  assert.deepEqual(await chrome(), { title: "魔法物品", balance: "點物品查看效果後獲得，不花費金幣", pressed: "true", cartDisabled: true, badge: normal.badge, footer: false }, "magic mode swaps the header and hides checkout, keeping the cart");
  assert.deepEqual(await shop.locator(".equipment-shop__category").allTextContents(), ["全部", "武器", "護甲", "藥水", "戒指", "卷軸", "權杖", "法杖", "魔杖", "奇物"]);
  // 按下後滑鼠還停在按鈕上：底色要維持按下狀態，否則淺色主題的圖示看不見。
  const toggleColors = () => toggle.evaluate((element) => {
    element.style.transition = "none";
    const { backgroundColor, color } = getComputedStyle(element);
    return [backgroundColor, color];
  });
  await toggle.hover();
  const hoveredColors = await toggleColors();
  await page.mouse.move(0, 0);
  assert.deepEqual(await toggleColors(), hoveredColors, "the pressed magic toggle keeps its colours while hovered");
  await toggle.evaluate((element) => { element.style.transition = ""; });
  assert.equal(await shop.locator(".equipment-shop__item--magic").count(), 258, "all magic items are listed");
  assert.equal(await shop.locator(".equipment-shop__price, .equipment-shop__add").count(), 0, "magic rows have no price or add button");
  // 依稀有度分段，同一段再依種類；隨選項變動的物品排在最低的那一段，範圍由低寫到高。
  const shopSections = () => shop.locator(".equipment-shop__section").evaluateAll(sections => sections.map(section => ({
    title: section.querySelector(".equipment-shop__section-title").textContent,
    groups: Array.from(section.querySelectorAll(".equipment-shop__group"), group => group.textContent),
    ids: Array.from(section.querySelectorAll("[data-magic-item-id]"), row => row.dataset.magicItemId)
  })));
  const RARITIES = ["常見", "非常見", "稀有", "極稀有", "傳說", "神器"];
  const KINDS = ["武器", "護甲", "藥水", "戒指", "卷軸", "權杖", "法杖", "魔杖", "奇物"];
  const allSections = await shopSections();
  assert.deepEqual(allSections.map(section => section.title), RARITIES, "magic items are grouped from common to artifact");
  allSections.forEach(({ title, groups }) => assert.deepEqual(groups, KINDS.filter(kind => groups.includes(kind)), `${title} lists its items by kind`));
  const sectionOf = id => allSections.find(section => section.ids.includes(id))?.title;
  assert.deepEqual([sectionOf("potions-of-healing"), sectionOf("weapon-plus"), sectionOf("armor-plus"), sectionOf("flame-tongue")], ["常見", "非常見", "稀有", "稀有"], "items with several rarities sit under the lowest one");
  const ranges = await shop.locator(".magic-shop__meta").evaluateAll(metas => metas.map(meta => meta.firstChild.textContent).filter(text => text.includes("～")));
  assert.ok(ranges.length > 0, "some rows show a rarity range");
  ranges.forEach((text) => {
    const [low, high] = text.split("～");
    assert.ok(RARITIES.indexOf(low) < RARITIES.indexOf(high), `${text} reads from low to high`);
  });
  const categoryToggle = shop.locator(".equipment-shop__category-toggle");
  const categoryMenu = shop.locator(".equipment-shop__categories");
  const chooseMagicCategory = async (name) => {
    await categoryToggle.click();
    await categoryMenu.getByRole("button", { name, exact: true }).click();
    await categoryToggle.click();
    await categoryMenu.waitFor({ state: "hidden" });
  };
  await chooseMagicCategory("武器");
  const weaponSections = await shopSections();
  assert.deepEqual(weaponSections.map(section => section.title), RARITIES.filter(rarity => weaponSections.some(section => section.title === rarity)), "one category keeps the rarity order");
  assert.ok(weaponSections.length > 0 && weaponSections.every(section => section.groups.every(group => ["可選基本款", "固定基本款"].includes(group))), "weapons keep their own subheadings");
  await chooseMagicCategory("奇物");
  assert.ok((await shopSections()).flatMap(section => section.groups).includes("穿戴"), "wondrous items keep their subheadings");
  await chooseMagicCategory("全部");
  assert.match(await row("flame-tongue").innerText(), /焰舌[\s\S]*稀有[\s\S]*需同調/u, "rows show rarity and attunement");
  assert.equal(await shop.locator(".equipment-shop__search").getAttribute("placeholder"), "搜尋中文或英文名稱");
  assert.equal(await row("flame-tongue").locator(".magic-shop__name-en").textContent(), "Flame Tongue");
  await shop.locator(".equipment-shop__search").fill("flame tongue");
  assert.deepEqual(await shop.locator(".magic-shop__name").allTextContents(), ["焰舌"], "search matches English names");
  await shop.locator(".equipment-shop__search").fill("焰舌");
  assert.deepEqual(await shop.locator(".magic-shop__name").allTextContents(), ["焰舌"], "search matches Chinese names");
  await page.evaluate(() => {
    window.privateMagicItemData = {
      rules: { "dmg-test-mixed": { name: "測試混合款", nameEn: "Tester’s Item", source: "dmg", category: "weapon", rarity: "rare",
        base: { any: ["melee-weapon", "ammunition"], label: "近戰武器或彈藥" },
        hints: [{ panel: "weapon", text: "測試命中提示。" }],
        pools: [{ id: "common", max: 1 }, { id: "red", max: 1, option: { color: "red" } }],
        options: [{ id: "color", label: "顏色", choices: [{ value: "red", label: "紅" }, { value: "blue", label: "藍" }] }] } },
      text: { "dmg-test-mixed": { html: "<p>測試物品正文。</p>" } },
      supplements: { "amulet-of-health": { name: "測試別稱", nameEn: "Test Alias", html: "<p>測試補充。</p>" } }
    };
  });
  const search = shop.locator(".equipment-shop__search");
  await search.fill("測試別稱");
  assert.deepEqual(await shop.locator(".magic-shop__name").allTextContents(), ["健康護符"]);
  await openGrant("amulet-of-health");
  assert.match(await grant.locator(".magic-item-detail__text").innerText(), /體質[\s\S]*DMG 補充[\s\S]*測試補充/u);
  await grant.getByRole("button", { name: "取消", exact: true }).click();
  await grant.waitFor({ state: "detached" });
  await search.fill("tester's item");
  const mixed = "dmg-test-mixed";
  await openGrant(mixed);
  assert.equal(await grant.locator(".magic-item-detail__text").innerText(), "測試物品正文。");
  const quantity = grant.locator(".inventory-stepper");
  assert.equal(await quantity.isVisible(), false);
  await grant.locator("select").selectOption("箭矢");
  assert.equal(await quantity.isVisible(), true);
  await grant.locator("select").selectOption("匕首");
  assert.equal(await quantity.isVisible(), false);
  await finishGrant();
  await openGrant(mixed);
  await grant.locator("select").selectOption("箭矢");
  await grant.locator(".magic-item-segmented__button", { hasText: "藍" }).click();
  await finishGrant();
  assert.deepEqual(await page.evaluate(() => Inventory.entries().map(entry =>
    [entry.itemId, entry.quantity, entry.magic.color, Inventory.getCharges(entry).map(pool => pool.id)])),
  [["匕首", 1, "red", ["common", "red"]], ["箭矢", 20, "blue", ["common"]]]);
  assert.deepEqual(await page.evaluate(() => {
    const arrow = Inventory.entries().find(entry => entry.itemId === "箭矢");
    const notes = () => {
      const { mainHand, offHand } = getActiveMagicEffects({ handBases: { mainHand: "長弓", offHand: "輕弩" } }).hands;
      return [mainHand.notes, offHand.notes];
    };
    const before = notes();
    Inventory.setAmmo(arrow.uid, true);
    const equipped = notes();
    Inventory.update(arrow.uid, { quantity: 0 });
    return [before, equipped, notes()];
  }), [[[], []], [["測試命中提示。"], []], [[], []]], "彈藥的提示只跟著使用該種彈藥的武器，數量為零時不顯示");
  assert.deepEqual(await page.evaluate(async id => {
    const catalog = MagicItemCatalog;
    const byName = () => [catalog.resolveEquipmentName("測試混合款（匕首、紅）")?.id, catalog.resolveAmmunitionName("測試混合款（箭矢、藍）")?.id];
    const original = byName();
    Inventory.restore({ version: 1, items: [] });
    window.SHARE_MODE = true;
    try {
      return [original, byName(), catalog.get(id), await catalog.getText(id), catalog.getAll().length,
        catalog.get("amulet-of-health").nameEn, (await catalog.getText("amulet-of-health")).html.includes("測試補充")];
    } finally {
      window.SHARE_MODE = false;
      delete window.privateMagicItemData;
    }
  }, mixed), [[mixed, mixed], [undefined, undefined], null, null, 258, "Amulet of Health", false]);
  await shop.locator(".equipment-shop__search").fill("");

  // 基本款沒選時提示且不關視窗；分段按鈕預設第一項。
  await openGrant("weapon-plus");
  assert.equal(await grant.locator("h2").textContent(), "武器+1／+2／+3");
  assert.equal(await grant.locator(".magic-item-detail__subtitle").textContent(), "武器（任意簡易或軍用武器），非常見（+1）、稀有（+2）或極稀有（+3）");
  assert.equal(await grant.locator(".magic-item-detail__manual").count(), 0, "items the sheet applies have no manual note");
  await get().click();
  assert.equal(await grant.locator(".starting-equipment-error").first().textContent(), "請先選擇基本款。");
  assert.equal(await grant.count(), 1, "a missing base keeps the dialog open");
  assert.deepEqual(await page.evaluate(() => Inventory.entries()), [], "a missing base writes nothing");
  await grant.locator("select").first().selectOption("長劍");
  assert.deepEqual(await grant.locator(".magic-item-segmented__button").evaluateAll(buttons => buttons.map(button => [button.textContent, button.getAttribute("aria-pressed")])),
    [["+1", "true"], ["+2", "false"], ["+3", "false"]], "up to four options use segmented buttons");
  await grant.locator(".magic-item-segmented__button", { hasText: "+2" }).click();
  await finishGrant();
  assert.equal(await shop.locator("h2").textContent(), "魔法物品", "getting an item keeps the magic shop open");
  assert.match(await page.locator(".app-toast__message").last().textContent(), /長劍\+2/u);

  // 沒有自訂項的物品只有效果與取消／獲得；需要手動處理的物品多一行提示。
  await openGrant("bag-of-holding");
  assert.equal(await grant.locator("select, .magic-item-segmented, .inventory-stepper").count(), 0, "no options means no controls");
  await finishGrant();
  // 速度之靴在第 5 步做成跑團按鈕、警示權杖在第 6 步接上法術，都不再提示；活化盾牌還沒有接，仍提示。
  await openGrant("animated-shield");
  assert.equal(await grant.locator(".magic-item-detail__manual").textContent(), "角色卡不會自動套用這項效果，請依說明處理");
  await grant.getByRole("button", { name: "取消", exact: true }).click();
  await grant.waitFor({ state: "detached" });
  // 健康護符的體質已自動計算（effects.abilities），不再有手動處理的提示。
  await openGrant("amulet-of-health");
  assert.equal(await grant.locator(".magic-item-detail__manual").count(), 0, "items whose ability score the sheet applies have no manual note");
  await finishGrant();

  // 治療藥水一般款與法術卷軸沿用既有寫法；高等是魔法物品。
  // 只有一般款有「網站版｜SRD 版」；按等級時切換鈕跟著出現或消失，高等以上直接顯示譯文。
  const potionTabs = grant.locator(".spell-version__tab");
  const choosePotency = label => grant.locator(".magic-item-segmented__button", { hasText: label }).click();
  const assertOrdinaryPotion = async (message) => {
    assert.deepEqual(await potionTabs.allTextContents(), ["網站版", "SRD 版"], message);
    assert.match(await grant.locator(".spell-version__site").innerText(), /50 金幣[\s\S]*飲用者恢復 2d4 \+ 2 生命值/u, `${message}: the website version is shown`);
    assert.equal(await grant.locator(".magic-item-detail__text").count(), 0, `${message}: no SRD-only text`);
  };
  const assertSrdOnlyPotion = async (message) => {
    assert.equal(await potionTabs.count(), 0, `${message}: no version tabs`);
    assert.equal(await grant.locator(".spell-version__site").count(), 0, `${message}: no website version`);
    await grant.locator(".magic-item-detail__text").getByText("恢復的生命值", { exact: true }).first().waitFor();
    const text = await grant.locator(".magic-item-detail").innerText();
    assert.match(text, /10d4 \+ 20/u, `${message}: the SRD translation is shown`);
    assert.equal(/飲用者恢復|50 金幣/u.test(text), false, `${message}: the old description and its price are gone`);
  };
  await openGrant("potions-of-healing");
  await assertOrdinaryPotion("the ordinary potion offers both versions");
  await finishGrant();
  await openGrant("potions-of-healing");
  for (const label of ["高等", "強效", "極效"]) {
    await choosePotency(label);
    await assertSrdOnlyPotion(`${label} potion`);
  }
  await choosePotency("一般");
  await assertOrdinaryPotion("going back to the ordinary potion brings the tabs back");
  await choosePotency("高等");
  await assertSrdOnlyPotion("switching to greater again");
  await finishGrant();
  await openGrant("spell-scroll");
  assert.deepEqual(await grant.locator("select").first().locator("option").allTextContents(), ["戲法", "1環", "2環", "3環", "4環", "5環", "6環", "7環", "8環", "9環"], "scrolls offer cantrips to 9th level");
  await get().click();
  assert.deepEqual(await grant.locator(".starting-equipment-error").allTextContents(), ["", "請先選擇法術。"], "a missing spell keeps the dialog open");
  // 卷軸的網站版只描述戲法與 1 環：選 2 環以上時切換鈕消失、直接顯示譯文，選回來時切換鈕也回來。
  await grant.locator("select").first().selectOption({ label: "3環" });
  assert.equal(await potionTabs.count(), 0, "a 3rd-level scroll has no version tabs");
  assert.equal(await grant.locator(".spell-version__site").count(), 0, "a 3rd-level scroll has no website version");
  await grant.locator(".magic-item-detail__text").getByText(/卷軸上寫有單一法術的文字/u).first().waitFor();
  await grant.locator("select").first().selectOption({ label: "1環" });
  assert.deepEqual(await potionTabs.allTextContents(), ["網站版", "SRD 版"], "going back to a 1st-level scroll brings the tabs back");
  await grant.locator("select").nth(1).selectOption({ label: "命令術" });
  await finishGrant();

  // 魔法彈藥多一個數量欄；超過 4 項的選項用下拉，沒選時提示。
  await openGrant("ammunition-plus");
  assert.equal(await grant.locator(".inventory-stepper__input").inputValue(), "20", "magic ammunition defaults to 20");
  await grant.locator("select").first().selectOption("箭矢");
  await finishGrant();
  await openGrant("ring-of-resistance");
  await get().click();
  assert.equal(await grant.locator(".starting-equipment-error").first().textContent(), "請先選擇傷害類型。", "long option lists use a select with a prompt");
  await page.keyboard.press("Escape");
  await grant.waitFor({ state: "detached" });

  const saved = await page.evaluate(() => Inventory.getState().items.map(({ uid, ...entry }) => entry));
  assert.deepEqual(saved, [
    { quantity: 1, itemId: "長劍", magic: { id: "weapon-plus", bonus: 2 } },
    { quantity: 1, magic: { id: "bag-of-holding" } },
    { quantity: 1, magic: { id: "amulet-of-health" } },
    { quantity: 1, itemId: "治療藥水" },
    { quantity: 1, magic: { id: "potions-of-healing", potency: "greater" } },
    { quantity: 1, itemId: "法術卷軸", name: "命令術法術卷軸", spellId: "command" },
    { quantity: 20, itemId: "箭矢", magic: { id: "ammunition-plus", bonus: 1 } }
  ], "granted items use the agreed inventory shape");

  // 切回一般商店時購物清單還在，關閉後恢復一般模式。
  await toggle.click();
  const back = await chrome();
  assert.deepEqual([back.title, back.pressed, back.cartDisabled, back.badge, back.footer], ["商店", "false", false, normal.badge, true], "returning to the shop keeps the cart");
  await toggle.click();
  await page.keyboard.press("Escape");
  await shop.waitFor({ state: "detached" });
  await page.locator("#equipment-shop-open").click();
  assert.equal((await chrome()).pressed, "false", "closing the shop leaves magic mode");
  await emptyCartAndCloseShop(page);
  await page.evaluate(() => { EquipmentShop.open({ wallet: { id: "validate:magic", readTotal: () => 100, purchaseItems: async () => false } }); });
  assert.equal(await toggle.count(), 0, "the temporary wallet has no magic mode");
  await page.keyboard.press("Escape");
  await shop.waitFor({ state: "detached" });

  // 物品欄的資料規則：標籤不是自訂物品，同 id 同選項同基本款才能合併，重量來自基本款或內容檔。
  assert.deepEqual(await page.evaluate(() => {
    const entries = Inventory.entries();
    const find = label => entries.find(entry => Inventory.getLabel(entry) === label);
    return {
      tags: [...document.querySelectorAll("button.inventory-tag")].map(tag => tag.textContent),
      custom: document.querySelectorAll("button.inventory-tag.is-custom").length,
      weights: ["長劍+2", "次元袋", "健康護符", "治療藥水（高等）", "箭矢+1"].map(label => Inventory.getUnitWeight(find(label)))
    };
  }), {
    // 次元袋是容器（第 9 步），排在最外層的「容器」分組。
    tags: ["長劍+2", "健康護符", "治療藥水", "治療藥水（高等）", "命令術法術卷軸", "箭矢+1 ×20", "次元袋"],
    custom: 0,
    weights: [3, 5, null, 0.5, 0.05]
  }, "magic items are labelled by the catalog and are not custom items");
  assert.deepEqual(await page.evaluate(() => {
    Inventory.restore({ version: 1, items: [
      { uid: "a", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } },
      { uid: "b", itemId: "長劍", quantity: 2, magic: { bonus: 1, id: "weapon-plus", base: "長劍" } },
      { uid: "c", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } },
      { uid: "d", itemId: "短劍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } },
      { uid: "e", itemId: "長劍", quantity: 1 },
      { uid: "f", quantity: 1, magic: { id: "no-such-item", foo: "bar" } }
    ] });
    Inventory.update("f", { name: "改名", weight: 9, desc: "x" });
    return {
      targets: ["a", "c", "d", "e"].map(uid => Inventory.getMergeTargets(uid).map(entry => entry.uid)),
      unknown: [Inventory.getLabel(Inventory.getEntry("f")), Inventory.getEntry("f")],
      merged: Inventory.merge("a", "b") && Inventory.getEntry("b").quantity
    };
  }), { targets: [["b"], [], [], []], unknown: ["未知魔法物品", { uid: "f", quantity: 1, magic: { id: "no-such-item", foo: "bar" } }], merged: 3 }, "stacking needs the same id, options and base; unknown items are kept");
  assert.deepEqual(await page.evaluate(() => [
    { quantity: 1, magic: { id: "weapon-plus", bonus: 1 } },
    { quantity: 1, magic: "weapon-plus" },
    { quantity: 1, magic: { id: "" } },
    { quantity: 1, magic: { id: "x".repeat(65) } },
    { quantity: 1, magic: { id: "weapon-plus", bonus: { value: 1 } } },
    { quantity: 1, magic: { id: "weapon-plus", note: "x".repeat(65) } }
  ].map(entry => isValidInventoryState({ version: 1, items: [entry] }))), [true, false, false, false, false, false], "the import preflight checks magic types and lengths");

  // 物品視窗：副標、說明、提示與使用；治療藥水有 getHeal() 時是飲用。
  await page.evaluate(() => Inventory.restore({ version: 1, items: [
    { uid: "scroll", itemId: "法術卷軸", name: "連鎖閃電法術卷軸", spellId: "chain-lightning", quantity: 1 },
    { uid: "scroll1", itemId: "法術卷軸", name: "命令術法術卷軸", spellId: "command", quantity: 1 },
    { uid: "greater", quantity: 2, magic: { id: "potions-of-healing", potency: "greater" } },
    { uid: "climbing", quantity: 2, magic: { id: "potion-of-climbing" } },
    { uid: "amulet", quantity: 1, magic: { id: "amulet-of-health" } },
    { uid: "lost", quantity: 1, magic: { id: "no-such-item" } },
    { uid: "bag", quantity: 1, magic: { id: "bag-of-holding" } }
  ] }));
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  const openItem = async (uid) => {
    await page.locator(`[data-inventory-uid="${uid}"]`).click();
    await item.waitFor();
  };
  const closeItem = async () => {
    await page.keyboard.press("Escape");
    await item.waitFor({ state: "detached" });
  };
  await openItem("amulet");
  assert.equal(await item.locator(".magic-item-detail__subtitle").textContent(), "奇物，稀有（需同調）");
  // 健康護符的體質已自動計算，物品視窗不再提示手動處理（提示本身由商店視窗的活化盾牌檢查）。
  assert.equal(await item.locator(".magic-item-detail__manual").count(), 0, "the inventory dialog has no manual note for an item the sheet applies");
  assert.deepEqual(await item.locator(".inventory-item-actions .inventory-action-button").allTextContents(), ["裝備", "開始同調"], "non-consumable items have no use button; wearable items that need attunement have the wear and attunement switches");
  assert.equal(await item.locator(".inventory-item-actions .inventory-action-row__text").textContent(), "需要穿戴並同調才會生效。");
  await closeItem();
  await openItem("bag");
  assert.equal(await item.locator(".inventory-item-actions .inventory-action-button").count(), 0, "non-consumable items without attunement have no buttons");
  await closeItem();
  await openItem("greater");
  assert.equal(await item.getByRole("button", { name: "飲用治療藥水（高等）" }).count(), 1, "potions with a heal roll use the drink flow");
  assert.equal(await item.locator(".spell-version__tab").count(), 0, "a greater potion in the inventory has no version tabs");
  await item.locator(".magic-item-detail__text").getByText("恢復的生命值", { exact: true }).first().waitFor();
  assert.equal((await item.locator(".magic-item-detail").innerText()).includes("飲用者恢復"), false, "a greater potion in the inventory shows only the SRD translation");
  await closeItem();
  await openItem("climbing");
  await item.getByRole("button", { name: "使用攀爬藥水" }).click();
  assert.equal(await page.evaluate(() => Inventory.getEntry("climbing").quantity), 1, "using a consumable takes one");
  await closeItem();
  await openItem("scroll1");
  assert.match(await item.locator(".spell-version__site").innerText(), /記載一個戲法或 1 環法術/u, "spell scrolls open on the website version");
  await item.locator('[data-spell-version="srd"]').click();
  assert.match(await item.locator(".spell-version__srd-body").innerText(), /卷軸上寫有單一法術的文字/u, "the SRD version shows the translation");
  await closeItem();
  await openItem("scroll");
  assert.equal(await item.locator(".spell-version__tab").count(), 0, "scrolls above 1st level have no version tabs");
  await item.locator(".magic-item-detail__text").getByText(/卷軸上寫有單一法術的文字/u).first().waitFor();
  // 六環的連鎖閃電有網站版，卷軸改成「施法」（只有 SRD 版的卷軸才只有「使用」，見 validateReferenceOnlySpells）。
  assert.deepEqual([await item.getByRole("button", { name: "施展連鎖閃電法術卷軸" }).count(), await item.getByRole("button", { name: "使用連鎖閃電法術卷軸" }).count()],
    [1, 0], "a 6th-level scroll offers casting instead of using it up");
  await closeItem();
  await openItem("climbing");
  await item.getByRole("button", { name: "使用攀爬藥水" }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => Inventory.getEntry("climbing")), null, "using the last one closes the dialog");
  await openItem("lost");
  assert.equal(await item.locator("h2").textContent(), "未知魔法物品");
  assert.match(await item.locator(".inventory-item-note").first().textContent(), /網站找不到這件魔法物品的資料/u);
  await closeItem();

  // 治療藥水與法術卷軸的詳情：裝備清單與商店名稱連結都先顯示網站版，切換後是譯文，一般商店的價格與重量不變。
  assert.deepEqual(await page.evaluate(() => {
    const pick = name => EQUIPMENT_SHOP_ITEMS.filter(entry => entry.name === name).map(entry => [entry.variant, entry.amount, entry.currency, entry.spellLevel ?? null, entry.weight]);
    return [pick("治療藥水"), pick("法術卷軸")];
  }), [[["", 50, "金幣", null, 0.5]], [["戲法", 30, "金幣", 0, 0], ["1 環", 50, "金幣", 1, 0]]], "shop prices, weights and scroll levels are unchanged");
  await page.locator("#equipment-notes-section details").evaluateAll(nodes => nodes.forEach(node => { node.open = true; }));
  await page.locator("#equipment-notes-section .equipment-item-link", { hasText: /^治療藥水$/u }).click();
  const detail = page.locator("#equipment-detail-modal");
  await detail.locator(".spell-version__site").getByText("飲用者恢復 2d4 + 2 生命值").waitFor();
  await detail.locator('[data-spell-version="srd"]').click();
  await detail.locator(".spell-version__srd-body").getByText("恢復的生命值", { exact: true }).first().waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(() => { EquipmentShop.open({ focusName: "治療藥水" }); });
  await shop.locator(".equipment-shop__detail", { hasText: /^治療藥水$/u }).first().click();
  const shopDetail = page.locator('.app-dialog[data-variant="equipment-detail"]');
  await shopDetail.locator(".spell-version__site").getByText("飲用者恢復 2d4 + 2 生命值").waitFor();
  await shopDetail.locator('[data-spell-version="srd"]').click();
  await shopDetail.locator(".spell-version__srd-body").getByText("恢復的生命值", { exact: true }).first().waitFor();
  await shopDetail.getByRole("button", { name: "關閉", exact: true }).click();
  await page.keyboard.press("Escape");
  await shop.waitFor({ state: "detached" });

  // 關掉開關只影響取得：已有的魔法物品照常顯示、同調與計算，同調按鈕不看開關；有魔法物品也不會自動打開。
  await page.evaluate(() => {
    document.getElementById("gear-notes").value = "";
    Inventory.restore({ version: 1, items: [{ uid: "ring", quantity: 1, magic: { id: "ring-of-protection" }, attuned: true, worn: true }] });
  });
  const ownedMagic = () => page.evaluate(() => [Inventory.getLabel(Inventory.getEntry("ring")), document.getElementById("inventory-attunement").hidden,
    document.getElementById("attunement-open").hidden, getActiveMagicEffects().ac]);
  const withSwitchOn = await ownedMagic();
  await more.click();
  await magicSwitch.click();
  await page.keyboard.press("Escape");
  assert.deepEqual(await ownedMagic(), withSwitchOn, "turning the switch off leaves owned magic items alone");
  assert.equal(withSwitchOn[1] || withSwitchOn[2], false, "attunement shows regardless of the switch");
  await page.evaluate(() => Inventory.restore(Inventory.getState()));
  assert.deepEqual(await acquireState(), [false, "false", null], "owning magic items does not turn the switch on");
  assert.equal(await shopHasMagicButton(), false, "the magic button disappears again when the switch is off");
  await more.click();
  await magicSwitch.click();
  await page.keyboard.press("Escape");

  // 只以文字管理物品：寫進攜帶物品文字，物品欄仍是空的；物品欄滿時提示且不寫入。
  await page.evaluate(() => {
    document.getElementById("gear-notes").value = "";
    Inventory.restore({ version: 1, textOnly: true, items: [] });
  });
  assert.deepEqual(await page.evaluate(() => [document.getElementById("inventory-magic-toggle").hidden, document.getElementById("inventory-magic-toggle").getAttribute("aria-pressed")]),
    [false, "true"], "text-only mode keeps the magic item switch");
  await page.locator("#equipment-shop-open").click();
  await toggle.click();
  await openGrant("bag-of-holding");
  await finishGrant();
  assert.deepEqual(await page.evaluate(() => [document.getElementById("gear-notes").value.trim(), Inventory.entries().length]), ["購買物品：次元袋", 0], "text-only mode writes the name into the notes");
  await page.keyboard.press("Escape");
  await shop.waitFor({ state: "detached" });
  await page.evaluate(() => Inventory.restore({ version: 1, items: Array.from({ length: 300 }, (_, index) => ({ uid: `full${index}`, name: `物品${index}`, quantity: 1 })) }));
  await page.locator("#equipment-shop-open").click();
  await toggle.click();
  await openGrant("bag-of-holding");
  await get().click();
  await page.locator(".app-toast__message", { hasText: "物品欄最多 300 筆" }).waitFor();
  assert.deepEqual([await grant.count(), await page.evaluate(() => Inventory.entries().length)], [1, 300], "a full inventory warns and writes nothing");
  await page.keyboard.press("Escape");
  await grant.waitFor({ state: "detached" });

  // 窄螢幕：商店與取得視窗不超出畫面。
  await page.setViewportSize({ width: 375, height: 760 });
  assert.equal(await shop.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "narrow magic shop fits");
  await openGrant("weapon-plus");
  assert.equal(await grant.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "narrow grant dialog fits");
  await page.keyboard.press("Escape");
  await grant.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await shop.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.evaluate(() => Inventory.restore({ version: 1, items: [] }));
}

// 魔法物品目錄：件數與基準檔、基本款對得上裝備資料、顯示名稱與固定數值、說明延遲載入。UI 由之後的階段接上。
async function validateMagicItemCatalog(page) {
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, "magic-item-id-baseline.json"), "utf8"));
  const result = await page.evaluate(async () => {
    const catalog = window.MagicItemCatalog;
    const all = catalog.getAll();
    const known = new Set(Inventory.getCatalog().map(item => item.id));
    const textBefore = typeof globalThis.magicItemText;
    const text = await catalog.loadText();
    return {
      ids: all.map(item => item.id).sort(),
      categories: catalog.getCategories().map(category => [category.id, category.count, category.groups.map(group => [group.id, group.count])]),
      badBases: all.flatMap(item => catalog.getBaseChoices(item.id).filter(name => !known.has(name)).map(name => `${item.id}:${name}`)),
      badLinks: all.filter(item => item.equipmentName && (!known.has(item.equipmentName) || catalog.getByEquipmentName(item.equipmentName)?.id !== item.id)).map(item => item.id),
      ammunition: [...known].filter(Inventory.getAmmunitionType),
      magicAmmunition: catalog.getBaseChoices("ammunition-plus"),
      missingBases: all.filter(item => ["weapon", "armor", "staff"].includes(item.category) && !catalog.getBaseChoices(item.id).length).map(item => item.id),
      textBefore,
      missingText: all.filter(item => !text[item.id]?.html).map(item => item.id),
      rawMarkup: Object.keys(text).filter(id => /\*\*|<script|&lt;/.test(text[id].html)),
      english: Object.keys(text).filter(id => /[A-Za-z]{4,}/.test(text[id].html.replace(/<[^>]*>/g, "").replace(/&[a-z]+;/g, ""))),
      unknownText: await catalog.getText("no-such-item"),
      sunBlade: (await catalog.getText("sun-blade")).html.includes("<em>光輝之刃。</em>"),
      names: [
        catalog.getDisplayName("weapon-plus", { base: "長劍", bonus: 1 }),
        catalog.getDisplayName("armor-plus", { base: "全身板甲", bonus: 3 }),
        catalog.getDisplayName("shield-plus", { base: "盾牌", bonus: 2 }),
        catalog.getDisplayName("wand-of-the-war-mage-plus", { bonus: 2 }),
        catalog.getDisplayName("potions-of-healing", { potency: "normal" }),
        catalog.getDisplayName("potions-of-healing", { potency: "greater" }),
        catalog.getDisplayName("flame-tongue", { base: "長劍" }),
        catalog.getDisplayName("sun-blade", { base: "長劍" }),
        catalog.getDisplayName("ring-of-resistance", { damageType: "fire" }),
        catalog.getDisplayName("weapon-plus", { bonus: 9 }),
        catalog.getDisplayName("no-such-item", {})
      ],
      effects: [
        catalog.getEffects("weapon-plus", { base: "長劍", bonus: 2 }),
        catalog.getEffects("weapon-plus", {}),
        catalog.getEffects("armor-plus", { base: "皮甲", bonus: 1 }),
        catalog.getEffects("mace-of-smiting", { base: "硬頭錘" }),
        catalog.getEffects("luck-blade", { base: "長劍" }),
        catalog.getEffects("bracers-of-defense"),
        catalog.getEffects("staff-of-power"),
        catalog.getEffects("ioun-stone", { kind: "protection" }),
        catalog.getEffects("ioun-stone", { kind: "agility" }),
        catalog.getEffects("arrow-catching-shield", { base: "盾牌" })
      ],
      bases: [
        catalog.getBaseChoices("sun-blade"),
        catalog.getBaseChoices("staff-of-power"),
        catalog.getBaseChoices("rod-of-lordly-might"),
        catalog.getBaseChoices("cloak-of-protection"),
        catalog.getBaseChoices("mithral-armor").includes("獸皮甲"),
        catalog.getBaseChoices("defender").includes("長弓")
      ],
      rarity: [catalog.getRarity("armor-plus", { bonus: 3 }), catalog.getRarity("potions-of-healing", {}), catalog.getRarity("sun-blade"), catalog.getRarityLabel("very-rare")],
      heal: [catalog.getHeal("potions-of-healing", { potency: "supreme" }), catalog.getHeal("potions-of-healing", {})],
      subtitles: [catalog.getSubtitle("defender"), catalog.getSubtitle("dwarven-plate"), catalog.getSubtitle("weapon-plus"), catalog.getSubtitle("staff-of-power"), catalog.getSubtitle("hat-of-many-spells")]
    };
  });
  assert.deepEqual(result.ids, baseline.items, "magic item ids match the baseline");
  assert.equal(result.ids.length, 258, "all SRD magic items are present");
  assert.deepEqual(result.categories, [
    ["weapon", 33, []], ["armor", 19, []], ["potion", 24, []], ["ring", 22, []], ["scroll", 1, []], ["rod", 7, []], ["staff", 12, []], ["wand", 13, []],
    ["wondrous", 127, [["wearable", 57], ["container", 11], ["consumable", 11], ["tool", 27], ["book", 7], ["curio", 14]]]
  ], "magic item categories and wondrous groups");
  assert.deepEqual(result.badBases, [], "magic item base names exist in equipment data");
  assert.deepEqual(result.badLinks, [], "ordinary equipment names identify exactly one linked magic item");
  assert.deepEqual(result.magicAmmunition, result.ammunition, "magic ammunition follows the complete inventory list in order");
  assert.deepEqual(result.missingBases, [], "weapons, armor and staves have a base item");
  assert.equal(result.textBefore, "undefined", "magic item text is loaded on demand");
  assert.deepEqual(result.missingText, [], "every magic item has text");
  assert.deepEqual(result.rawMarkup, [], "magic item text is rendered to HTML at build time");
  assert.deepEqual(result.english, [], "magic item text has no English body text");
  assert.equal(result.unknownText, null);
  assert.equal(result.sunBlade, true, "markdown emphasis becomes HTML");
  assert.deepEqual(result.names, ["長劍+1", "全身板甲+3", "盾牌+2", "戰法魔杖+2", "治療藥水", "治療藥水（高等）", "焰舌（長劍）", "陽炎劍", "抗性戒指（火焰）", "武器+1／+2／+3", ""], "magic item display names");
  assert.deepEqual(result.effects, [
    { attack: 2, damage: 2 }, {}, { ac: 1 }, { attack: 1, damage: 1 }, { attack: 1, damage: 1, saves: 1 }, { ac: 2, condition: "unarmored" },
    { attack: 2, damage: 2, ac: 2, saves: 2, spellAttack: 2, condition: "held" }, { ac: 1 }, { abilities: { dex: { bonus: 2, max: 20 } } }, {}
  ], "magic item fixed effects; conditional bonuses stay in the text");
  assert.deepEqual(result.bases, [["長劍"], ["長棍"], ["硬頭錘"], [], false, false], "magic item base choices");
  assert.deepEqual(result.rarity, ["legendary", null, "rare", "極稀有"]);
  assert.deepEqual(result.heal, ["10d4 + 20", null]);
  assert.deepEqual(result.subtitles, ["武器（任意近戰武器），傳說（需同調）", "護甲（半身板甲或全身板甲），極稀有", "武器（任意簡易或軍用武器），非常見（+1）、稀有（+2）或極稀有（+3）", "法杖，極稀有（需由術士、契術師或法師同調）", "奇物，極稀有（需由法師同調）"], "magic item subtitles");

  // 自訂物品（6a，規劃 22.6 第 4 點、21.32）：內容庫的作品掛進魔法物品目錄的使用者物品層。「查一件」與裝備欄位的枚舉認得，
  // 「列清單」（魔法商店、類別、快速創角、搜尋）不列；名稱結尾「(自訂)」，畫面上去掉；顯示名稱重複的內容庫整份拒絕。
  const userLayer = await page.evaluate(async () => {
    const catalog = window.MagicItemCatalog;
    const library = { version: 1, feats: [], items: [
      { id: "user-item-frost001", kind: "base", name: "霜嚙", rarity: "uncommon", base: "長劍", damageType: "cold" },
      { id: "user-item-owl00001", kind: "wondrous", name: "夜梟護符", rarity: "rare", use: "worn", attunement: true, weight: 0.5 },
      { id: "user-item-wand0001", kind: "wondrous", name: "橡木短杖", rarity: "common", use: "held" }
    ] };
    await window.UserContent.replaceLibrary(library);
    const out = {
      all: catalog.getAll().some(item => item.id.startsWith("user-item-")),
      allUser: catalog.getAll({ includeUser: true }).filter(item => item.id.startsWith("user-item-")).map(item => item.name),
      categories: catalog.getCategories().map(category => [category.id, category.count]),
      byEquipmentName: catalog.getByEquipmentName("霜嚙(自訂)"),
      variants: catalog.getEquipmentVariants().filter(variant => variant.id.startsWith("user-item-")).map(variant => [variant.name, variant.base]),
      resolved: catalog.resolveEquipmentName("霜嚙(自訂)")?.base,
      shown: [catalog.getShownName("霜嚙(自訂)"), catalog.getShownName("長劍+1"), catalog.isUserItemName("長劍+1")],
      subtitles: [catalog.getSubtitle("user-item-frost001"), catalog.getSubtitle("user-item-owl00001")],
      use: [catalog.getUse("user-item-owl00001"), catalog.isWearable("user-item-owl00001"), catalog.isHandHeld("user-item-wand0001")],
      effects: catalog.getEffects("user-item-frost001", { base: "長劍" }),
      text: null,
      duplicate: window.UserContent.normalizeLibrary({ version: 1, feats: [], items: [library.items[0], { ...library.items[1], name: "霜嚙" }] }),
      weaponKind: window.UserContent.normalizeLibrary({ version: 1, feats: [], items: [{ id: "user-item-chain001", kind: "weapon", name: "鏈刃", rarity: "common" }] }),
      ammoBase: window.UserContent.normalizeLibrary({ version: 1, feats: [], items: [{ ...library.items[0], base: "箭矢" }] }),
      suffixName: window.UserContent.normalizeLibrary({ version: 1, feats: [], items: [{ ...library.items[0], name: "霜嚙(自訂)" }] })
    };
    out.text = await catalog.getText("user-item-frost001");
    await window.UserContent.replaceLibrary(undefined);
    out.cleared = catalog.getEquipmentVariants().some(variant => variant.id.startsWith("user-item-"));
    return out;
  });
  assert.equal(userLayer.all, false, "custom items are not listed in the magic item lists (shop, categories, quick build, search)");
  assert.deepEqual(userLayer.allUser, ["霜嚙(自訂)", "夜梟護符(自訂)", "橡木短杖(自訂)"], "the equipment enumeration can include custom items");
  assert.deepEqual(userLayer.categories, result.categories.map(([id, count]) => [id, count]), "custom items do not change the shop categories");
  assert.equal(userLayer.byEquipmentName, null);
  assert.deepEqual(userLayer.variants, [["霜嚙(自訂)", "長劍"], ["橡木短杖(自訂)", ""]], "a base item and a held wondrous item can go into the equipment fields");
  assert.equal(userLayer.resolved, "長劍");
  assert.deepEqual(userLayer.shown, ["霜嚙", "長劍+1", false], "the name shown on the sheet drops (自訂)");
  assert.deepEqual(userLayer.subtitles, ["武器（長劍），非常見", "奇物，稀有（需同調）"], "custom item subtitles show the rarity");
  assert.deepEqual(userLayer.use, ["worn", true, true]);
  assert.deepEqual(userLayer.effects, { damageType: "cold" }, "a magic weapon only changes the damage type");
  assert.equal(userLayer.text, null, "custom item text does not go through the built-in HTML text");
  assert.deepEqual([userLayer.duplicate, userLayer.weaponKind, userLayer.ammoBase, userLayer.suffixName], [null, null, null, null],
    "duplicate display names, step-6b kinds, ammunition bases and names with (自訂) reject the whole library");
  assert.equal(userLayer.cleared, false, "replacing the library takes the custom items off the catalog");
}

// 物品欄：目錄 ID 與套組資料、舊文字整理、標籤與容器、新增／調整／刪除、負重，以及只列物品欄的裝備下拉。
async function validateInventory(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, "equipment-id-baseline.json"), "utf8")).items;
  const catalog = await page.evaluate(() => ({
    ids: Inventory.getCatalog().map(item => item.id),
    packs: Object.entries(EQUIPMENT_PACK_CONTENTS).map(([pack, contents]) => [pack, Inventory.getCatalogItem(pack)?.weight,
      contents.reduce((sum, [id, count]) => sum + (Inventory.getCatalogItem(id)?.weight ?? Number.NaN) * count, 0)]),
    containers: EQUIPMENT_CONTAINER_ITEMS.filter(id => !Inventory.getCatalogItem(id)?.container),
    // 「物品當武器拿」指到的是武器定義（法杖 → 長棍；鏈條 → 特殊武器「鏈條（武器）」，不是物品）。
    wielded: Object.entries(EQUIPMENT_WIELDED_AS).filter(([id, weapon]) => !Inventory.getCatalogItem(id) || !getWeaponDefinition(weapon)
      || (Inventory.getCatalogItem(weapon) && Inventory.getCatalogItem(weapon).kind !== "weapon"))
  }));
  assert.deepEqual(baseline.filter(id => !catalog.ids.includes(id)), [], "persisted inventory item IDs stay in the catalog");
  // 建置（tools/equipment-content）從內容檔算出同一份目錄 ID 比對基準檔；這裡確認網站執行時整理出的目錄和建置算的一樣。
  assert.deepEqual(catalog.ids.filter(id => !baseline.includes(id)), [], "new catalog items are added to equipment-id-baseline.json on purpose (npm run build -- --update-id-baseline)");
  for (const [pack, listed, sum] of catalog.packs) assert.equal(Math.round(sum * 100) / 100, listed, `${pack} contents weigh what the pack lists`);
  assert.deepEqual([catalog.containers, catalog.wielded], [[], []], "containers and wieldable focuses exist in the catalog");
  // 舊文字寫法：法器寫法對到目錄品名，書名保留成顯示名稱。改過名的品項（祭袍、槲寄生枝條、捕獸夾）不轉換舊名。
  const aliased = await page.evaluate(() => ["德魯伊法器（槲寄生枝條）", "書籍（玄祕學識）", "書（玄祕學識）"]
    .map(text => [Inventory.parseItemText(text).itemId, Inventory.parseItemText(text).name || ""]));
  assert.deepEqual(aliased, [["槲寄生枝條", ""], ["書籍", "書籍（玄祕學識）"], ["書籍", "書（玄祕學識）"]], "focus aliases and book titles map to catalog items");
  // 職業與背景的起始裝備：每個品名都對得到目錄（自訂物品須有重量），擇一的選項也是；套組提示框列出內容物。
  const startingEquipment = await page.evaluate(() => {
    const unresolved = [];
    const check = (where, text) => { if (!Inventory.parseItemText(text).itemId) unresolved.push(`${where}:${text}`); };
    Object.entries(classRules).forEach(([classId, rules]) => rules.equipment.A.forEach(option => option.items.forEach(item => {
      if (typeof item === "string") check(classId, item);
      else if (item.name && !(item.weight >= 0)) unresolved.push(`${classId}:${item.name}`);
      else if (item.from) item.from.forEach(name => check(classId, name));
      else if (item.tools) item.tools.forEach(id => ToolProficiencyCatalog.groups.find(group => group.id === id).options.forEach(name => check(classId, name)));
    })));
    Object.entries(backgroundRules).forEach(([id, rules]) => rules.equipment.A.items.forEach(item => {
      if (typeof item === "string") check(id, item);
      else if (item.from) [item.choose, ...item.from].forEach(name => check(id, name));
    }));
    return { unresolved, pack: renderSkillPopupHtml("學者套組").includes("背包、書籍、墨水、墨水筆、油燈、油 ×10、羊皮紙 ×10、火絨盒") };
  });
  assert.deepEqual(startingEquipment, { unresolved: [], pack: true }, "starting equipment names resolve to catalog items and packs show their contents");
  // 職業頁、背景頁的（A）（B）：選組合與擇一物品後放進物品欄（不裝備）、金幣記收入；純文字管理寫「初始裝備：」行；分享模式不能取得。
  const takeStartingEquipment = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const select = async (id, value) => { const field = document.getElementById(id); field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); await wait(50); };
    const dialog = () => document.querySelector('.app-dialog[data-variant="starting-equipment"]');
    const confirm = async () => { (dialog() || [...document.querySelectorAll(".app-dialog")].at(-1)).querySelector(".app-dialog__button--primary").click(); await wait(100); };
    applyStateObject({ class: "fighter", level: "1", "money-balance-pp": "0", "money-balance-gp": "0", "money-balance-sp": "0", "money-balance-cp": "0", __inventory: { version: 1, items: [] }, "gear-notes": "" });
    await wait(50);
    document.querySelector('#classCreationInfo [data-starting-equipment="A"]').click();
    await wait(50);
    await confirm();
    const needsOption = dialog()?.querySelector(".starting-equipment-error")?.textContent;
    dialog().querySelector('input[value="dexterity-default"]').click();
    await confirm();
    const fighter = { closed: !dialog(), gp: document.getElementById("money-balance-gp").value, mainHand: document.getElementById("mainHand").value,
      items: Inventory.entries().filter(entry => !entry.in).map(entry => `${entry.itemId}×${entry.quantity}:${entry.source}`) };
    await select("class", "cleric");
    document.querySelector('#classCreationInfo [data-starting-equipment="A"]').click();
    await wait(50);
    await confirm();
    const needsChoice = dialog()?.querySelector(".starting-equipment-error")?.textContent;
    dialog().querySelector("[data-starting-choice]").value = "聖物匣";
    await confirm();
    const holySymbol = Inventory.entries().some(entry => entry.itemId === "聖物匣（手持）");
    await select("class", "wizard");
    document.querySelector('#classCreationInfo [data-starting-equipment="A"]').click();
    await wait(50);
    await confirm();
    const spellbook = Inventory.entries().find(entry => entry.name === "法術書")?.weight;
    document.querySelector('#classCreationInfo [data-starting-equipment="B"]').click();
    await wait(50);
    await confirm();
    const gpAfterB = document.getElementById("money-balance-gp").value;
    // 侍僧的聖徽和牧師一樣當場選；「說明」疊在視窗上，關閉後選擇還在。其他擇一物品（士兵的賭具）沒有說明按鈕。
    await select("background", "acolyte");
    document.querySelector('#backgroundFeatures [data-starting-equipment="A"]').click();
    await wait(50);
    const acolyteOptions = [...dialog().querySelectorAll("[data-starting-choice] option")].map(option => option.value).filter(Boolean);
    dialog().querySelector("[data-starting-choice]").value = "徽章";
    dialog().querySelector(".starting-equipment-detail").click();
    await wait(50);
    const detail = document.querySelector('.app-dialog[data-variant="equipment-detail"]');
    const holySymbolDetail = {
      parentOpen: Boolean(dialog()),
      title: detail?.querySelector("h2")?.textContent,
      description: detail?.querySelector(".equipment-detail-description")?.textContent.trim().split("\n")[0],
      rows: detail?.querySelectorAll(".equipment-detail-table tbody tr").length
    };
    detail.querySelector(".app-dialog__button--primary").click();
    await wait(50);
    const keptChoice = dialog()?.querySelector("[data-starting-choice]").value;
    await confirm();
    const acolyteSymbol = Inventory.entries().filter(entry => /徽/u.test(entry.itemId)).map(entry => `${entry.itemId}:${entry.source}`);
    await select("background", "soldier");
    Inventory.setTextOnly(true);
    document.querySelector('#backgroundFeatures [data-starting-equipment="A"]').click();
    await wait(50);
    const otherChoiceDetail = Boolean(dialog().querySelector(".starting-equipment-detail"));
    dialog().querySelector("[data-starting-choice]").value = "紙牌";
    await confirm();
    const textLine = document.getElementById("gear-notes").value.split("\n").at(-1);
    Inventory.setTextOnly(false);
    window.SHARE_MODE = true;
    document.querySelector('#backgroundFeatures [data-starting-equipment="B"]').click();
    await wait(50);
    const shareBlocked = !document.querySelector(".app-dialog");
    window.SHARE_MODE = false;
    return { needsOption, fighter, needsChoice, holySymbol, spellbook, gpAfterB, acolyteOptions, holySymbolDetail, keptChoice, acolyteSymbol, otherChoiceDetail, textLine, shareBlocked };
  });
  assert.deepEqual(takeStartingEquipment, {
    needsOption: "請先選擇一組裝備。",
    fighter: { closed: true, gp: "11", mainHand: "", items: ["鑲釘皮甲×1:initial", "彎刀×1:initial", "短劍×1:initial", "長弓×1:initial", "箭矢×20:initial", "箭袋×1:initial", "背包×1:initial"] },
    needsChoice: "請選擇擇一的物品。",
    holySymbol: true,
    spellbook: 3,
    gpAfterB: "78",
    acolyteOptions: ["聖物匣", "徽章", "護身符"],
    holySymbolDetail: { parentOpen: true, title: "聖徽", description: "聖徽可以是聖徽表中的任一形式，通常鑲嵌寶石或繪有宗教圖案，用於匯聚神聖魔法。", rows: 3 },
    keptChoice: "徽章",
    acolyteSymbol: ["徽章（附於布料／盾牌）:initial"],
    otherChoiceDetail: false,
    textLine:"初始裝備：短矛、短弓、箭矢 ×20、紙牌、醫療包、箭袋、旅行者服裝",
    shareBlocked: true
  }, "starting equipment (A)/(B) buttons grant items and gold");

  await page.evaluate(() => {
    applyStateObject({ class: "fighter", level: "1", str: "10", "money-balance-pp": "0", "money-balance-gp": "100", "money-balance-sp": "0", "money-balance-cp": "0", __inventory: { version: 1, items: [] },
      "gear-notes": "購買物品：繩索 ×2、箭矢(20)、神祕卷宗\n初始裝備：長劍、探索套組\n自由備註" });
  });
  await page.locator('[aria-controls="tab-equipment"]').click();
  assert.deepEqual(await page.locator("#mainHand option").allTextContents(), ["-- 請選擇 --", "徒手", "臨時武器", "（物品欄沒有武器）"],
    "an empty inventory offers only the fixed choices, followed by the empty hint");
  // 徒手、臨時武器不是物品：選了也不從物品欄拿、不補上物品。
  await page.selectOption("#mainHand", "臨時武器");
  await page.selectOption("#offHand", "徒手");
  assert.deepEqual(await page.evaluate(() => [Inventory.entries().length, document.getElementById("mainHand").value, document.getElementById("offHand").value]),
    [0, "臨時武器", "徒手"], "fixed hand choices are not inventory items");
  await page.selectOption("#offHand", "");
  await page.selectOption("#mainHand", "");
  // With convertible text lines, 整理成標籤 waits in the ⋯ menu (a dot marks it) and the contradictory "empty" note stays hidden.
  const more = page.locator("#inventory-more");
  const tidyButton = page.locator("#inventory-tidy");
  const dot = more.locator(".inventory-more__dot");
  assert.deepEqual([await page.locator(".section > .inventory-heading #inventory-heading-tools #inventory-more").count(), await page.locator("#inventory-panel .inventory-empty").isVisible(), await dot.isVisible(), await tidyButton.isVisible()],
    [1, false, true, false], "tidying waits in the heading menu; a dot marks it and the empty note stays hidden");
  await more.click();
  assert.deepEqual([await more.getAttribute("aria-expanded"), await tidyButton.textContent()], ["true", "整理成標籤（5 項）"]);

  // Legacy text lines become tags only after the player confirms; other text stays.
  await tidyButton.click();
  assert.equal(await more.getAttribute("aria-expanded"), "false", "menu actions close the menu");
  const tidy = page.locator('.app-dialog[data-variant="inventory-tidy"]');
  assert.deepEqual(await tidy.locator(".inventory-tag").allTextContents(), ["繩索 ×2", "箭矢 ×20", "神祕卷宗", "長劍", "探索套組（拆成容器與內容物）"]);
  await tidy.getByRole("button", { name: "轉成標籤", exact: true }).click();
  await tidy.waitFor({ state: "detached" });
  assert.equal(await page.locator("#gear-notes").inputValue(), "自由備註", "tidying removes only the converted lines");
  assert.deepEqual([await tidyButton.isHidden(), await dot.isHidden(), await page.locator("#inventory-panel .inventory-empty").isHidden()], [true, true, true]);
  assert.deepEqual(await page.evaluate(() => [Inventory.formatText(), Inventory.hasInitialEquipment()]),
    ["繩索 ×2、箭矢 ×20、神祕卷宗、長劍、背包（睡袋、油 ×2、口糧 ×10、繩索、火絨盒、火把 ×10、水袋）", true], "packs expand into their container");

  // The carried-items notes stay open even when empty: older saves keep their items there.
  await page.evaluate(() => {
    const field = document.getElementById("gear-notes");
    field.value = "";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(await page.locator("#gear-notes").isVisible(), true, "empty notes stay open");
  await page.evaluate(() => {
    const field = document.getElementById("gear-notes");
    field.value = "自由備註";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

  // The weight bar and 自訂物品 are always shown; the bar fills toward the carrying capacity.
  const weight = page.locator("#inventory-weight");
  const addButton = page.locator("#inventory-add");
  assert.deepEqual([await weight.isVisible(), await addButton.isVisible(), await addButton.textContent()], [true, true, "自訂物品"]);
  assert.equal(await weight.locator(".inventory-weight__fill").evaluate(el => el.style.width), "47.3%", "the bar fills by carried weight over capacity");
  assert.equal(await weight.locator(".inventory-weight__total").innerText(), "負重 71／150 磅", "items and coins count toward the carried weight, without the item/coin breakdown");
  assert.equal(await weight.evaluate(el => el.classList.contains("is-over")), false);
  assert.equal(await page.locator("#inventory-over").isHidden(), true);

  // Equipment selects list only owned items; the same weapon in both hands needs two.
  assert.deepEqual(await page.locator("#mainHand option").allTextContents(), ["-- 請選擇 --", "徒手", "臨時武器", "-- 軍用近戰 --", "長劍"]);
  assert.deepEqual(await page.locator("#armor option").allTextContents(), ["-- 請選擇 --", "（物品欄沒有護甲）"]);
  await page.locator("#mainHand").selectOption("長劍");
  assert.equal(await page.locator("#offHand option").allTextContents().then(options => options.includes("長劍")), false, "one longsword cannot fill both hands");
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#inventory-tags > li")]
    .map(li => (li.classList.contains("inventory-group-label") ? `#${li.textContent}` : `${li.querySelector(".inventory-tag").textContent}${li.classList.contains("is-box") ? "[框]" : ""}`))),
  ["#裝備中", "長劍", "#身上", "繩索 ×2", "箭矢 ×20", "神祕卷宗", "#容器", "背包"], "groups: equipped, carried, then containers as small tags while collapsed");
  assert.equal(await page.locator("#inventory-tags .inventory-tag.is-equipped").textContent(), "長劍", "top-level equipped items rely on the group label instead of a badge");

  // Containers expand in place.
  const toggle = page.locator("[data-inventory-toggle]").first();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click();
  assert.equal(await page.locator("[data-inventory-toggle]").first().getAttribute("aria-expanded"), "true");
  assert.equal(await page.locator(".inventory-container-contents > li").count(), 7);
  assert.equal(await page.locator("#inventory-tags > li.is-box [data-inventory-toggle]").textContent(), "7 項 ▾", "an open top-level container becomes a full-width box");
  // Empty containers show 0 without an arrow and cannot open.
  await page.evaluate(() => Inventory.add([{ itemId: "麻袋", quantity: 1 }]));
  const emptySack = page.locator("#inventory-tags > li", { has: page.locator(".inventory-tag", { hasText: "麻袋" }) });
  assert.deepEqual([await emptySack.locator(".inventory-tag__toggle").textContent(), await emptySack.locator("[data-inventory-toggle]").count(), await emptySack.evaluate(el => el.classList.contains("is-box"))],
    ["0", 0, false], "empty containers stay small with a plain 0");
  await page.evaluate(() => Inventory.remove(Inventory.entries().find(entry => entry.itemId === "麻袋").uid));

  // Catalog items come from the shop; the gear only adds custom items, with quantity and container.
  // Held weapons inside containers still count for the selects.
  await page.evaluate(() => Inventory.add([{ itemId: "匕首", quantity: 2 }], { into: Inventory.entries().find(entry => entry.itemId === "背包").uid }));
  await addButton.click();
  const add = page.locator('.app-dialog[data-variant="inventory-custom"]');
  assert.equal(await add.locator(".inventory-add-search").count(), 0, "the custom item dialog has no catalog search");
  assert.equal(await add.locator(".app-dialog__header .inventory-dialog-subtitle").textContent(), "商店找不到的物品，可在此自訂。", "the shop hint sits under the title, above the header rule");
  assert.deepEqual(await add.locator(".inventory-field__label").allTextContents(), ["名稱", "磅數 | 選填", "數量", "位置", "描述"]);
  await add.getByRole("button", { name: "加入", exact: true }).click();
  assert.equal(await add.isVisible(), true, "a custom item needs a name");
  await add.locator(".inventory-text-input").first().fill("家書");
  await add.locator(".inventory-text-input").nth(1).fill("0.5");
  await add.locator(".inventory-desc-input").fill("寫給家人的信，\n回城後寄出");
  await add.getByRole("button", { name: "增加數量" }).click();
  await add.locator(".inventory-location-select").selectOption({ label: "放在背包" });
  await add.getByRole("button", { name: "加入", exact: true }).click();
  await add.waitFor({ state: "detached" });
  assert.match(await page.evaluate(() => Inventory.formatText()), /背包（.*水袋、匕首 ×2、家書 ×2）$/u, "custom items keep the chosen quantity and container");
  assert.equal(await page.evaluate(() => Inventory.entries().find(entry => entry.name === "家書").desc), "寫給家人的信，\n回城後寄出", "custom items keep their description");
  assert.equal(await page.locator("#offHand option").allTextContents().then(options => options.includes("匕首")), true);
  assert.equal(await page.locator(".inventory-tag.is-custom", { hasText: "家書" }).count(), 1, "custom items are marked");
  assert.equal(await addButton.evaluate(el => el === document.activeElement), true, "focus returns to the custom item button");

  // Removing an equipped item asks to unequip first.
  await page.locator("#inventory-tags .inventory-tag", { hasText: "長劍" }).click();
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  // The item dialog shows the shop's description above the holding controls; no second dialog is needed.
  assert.equal(await item.getByRole("button", { name: "查看物品說明" }).count(), 0, "the description is part of the item dialog");
  assert.match(await item.locator(".equipment-detail-dialog__meta").innerText(), /Longsword/u, "the shop's description meta line is shown");
  assert.match(await item.locator(".equipment-detail-dialog__content").innerText(), /3 磅/u, "the shop's description body is shown");
  assert.equal(await item.locator(".equipment-detail-dialog__content + .inventory-holding.has-detail").count(), 1, "holding controls follow the description");
  assert.equal(await item.locator(".inventory-item-meta").innerText().then(text => text.replace(/\s+/gu, "")), "持有裝備中", "a single described item does not repeat its weight");
  assert.equal(await item.getByRole("button", { name: "完成", exact: true }).evaluate(el => el === document.activeElement), true, "focus starts on 完成, not a rule link");
  assert.equal(await page.locator("#equipment-detail-modal").evaluate(el => el.classList.contains("open")), false, "the page-level detail modal stays closed");
  // Rule links in the description stack above the item dialog.
  const masteryLink = item.locator('.equipment-detail-dialog__content [data-equipment-rule-kind="mastery"]').first();
  const masteryName = await masteryLink.getAttribute("data-equipment-rule");
  await masteryLink.click();
  const ruleDialog = page.locator(".app-dialog").last();
  assert.equal(await ruleDialog.locator(".app-dialog__header h2").textContent(), `精通：${masteryName}`);
  assert.equal(await ruleDialog.evaluate((el) => {
    const surface = el.querySelector(".app-dialog__surface").getBoundingClientRect();
    return el.contains(document.elementFromPoint(surface.left + surface.width / 2, surface.top + surface.height / 2));
  }), true, "rule details are on top of the item dialog");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll(".app-dialog").length === 1, null, { timeout: 2000 });
  assert.equal(await item.isVisible(), true, "closing the rule returns to the item dialog");
  await item.getByRole("button", { name: "刪除", exact: true }).click();
  const unequip = page.getByRole("alertdialog", { name: "同時卸下裝備？" });
  await unequip.getByRole("button", { name: "卸下並繼續", exact: true }).click();
  await item.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => [document.getElementById("mainHand").value, Inventory.formatText().includes("長劍")]), ["", false]);
  await page.waitForFunction(() => document.activeElement?.id === "inventory-add", null, { timeout: 2000 });

  // Quantity changes and moving items out of a container.
  await page.locator(".inventory-container-contents .inventory-tag", { hasText: "口糧" }).click();
  assert.match(await item.locator(".inventory-item-meta").innerText(), /每件 .+ 磅・共 .+ 磅/u, "several described items show their total weight");
  await item.locator(".inventory-stepper__input").fill("4");
  await item.locator(".inventory-location-select").selectOption("");
  await item.getByRole("button", { name: "完成", exact: true }).click();
  assert.match(await page.evaluate(() => Inventory.formatText()), /、口糧 ×4$/u, "rations moved out of the backpack with the new quantity");
  await page.waitForFunction(() => document.activeElement?.textContent === "口糧 ×4", null, { timeout: 2000 });

  // Editing a custom item keeps the same layout and updates its description.
  await page.locator(".inventory-container-contents .inventory-tag", { hasText: "家書" }).click();
  assert.deepEqual(await item.locator(".inventory-field__label").allTextContents(), ["名稱", "磅數 | 選填", "數量", "位置", "描述"]);
  await item.locator(".inventory-desc-input").fill("");
  await item.getByRole("button", { name: "完成", exact: true }).click();
  assert.equal(await page.evaluate(() => "desc" in Inventory.entries().find(entry => entry.name === "家書")), false, "clearing the description removes it");

  // 數量 1 時仍可按「−」到 0；按「完成」先確認，取消留在視窗，確認後刪除。
  await page.evaluate(() => Inventory.add([{ name: "臨時紙條", quantity: 1 }]));
  await page.locator("#inventory-tags .inventory-tag", { hasText: "臨時紙條" }).click();
  await item.getByRole("button", { name: "減少數量", exact: true }).click();
  assert.equal(await item.locator(".inventory-stepper__input").inputValue(), "0", "quantity 1 can step down to 0");
  await item.getByRole("button", { name: "完成", exact: true }).click();
  const zeroConfirm = page.getByRole("alertdialog", { name: "刪除臨時紙條？" });
  await zeroConfirm.getByRole("button", { name: "取消", exact: true }).click();
  await zeroConfirm.waitFor({ state: "detached" });
  assert.deepEqual([await item.isVisible(), await page.evaluate(() => Inventory.entries().some(entry => entry.name === "臨時紙條"))], [true, true], "cancelling keeps the item dialog and the item");
  await item.getByRole("button", { name: "完成", exact: true }).click();
  await zeroConfirm.getByRole("button", { name: "刪除", exact: true }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => Inventory.entries().some(entry => entry.name === "臨時紙條")), false, "confirming quantity 0 deletes the item");

  // Overweight only warns: the bar turns to the warning colour. With the bar off (a per-device menu switch), a line warns instead; 隱藏 hides it until reload.
  await page.evaluate(() => { const str = document.getElementById("str"); str.value = "3"; str.dispatchEvent(new Event("change")); });
  const over = page.locator("#inventory-over");
  assert.deepEqual([await weight.evaluate(el => el.classList.contains("is-over")), await weight.locator(".inventory-weight__over").textContent(), await over.isHidden()],
    [true, "超過上限", true], "the bar itself shows overweight");
  const weightToggle = page.locator("#inventory-weight-toggle");
  await more.click();
  assert.equal(await weightToggle.getAttribute("aria-pressed"), "true");
  await weightToggle.click();
  assert.deepEqual([await weightToggle.getAttribute("aria-pressed"), await weight.isHidden(), await more.getAttribute("aria-expanded"), await page.evaluate(() => dndStorage.getItem("dnd.inventoryWeightHidden.v1"))],
    ["false", true, "true", "true"], "the weight switch hides the bar, keeps the menu open and is remembered on this device");
  await page.keyboard.press("Escape");
  assert.deepEqual([await more.getAttribute("aria-expanded"), await more.evaluate(el => el === document.activeElement)], ["false", true], "Esc closes the menu back to ⋯");
  assert.equal(await over.innerText(), "負重超過攜帶上限 隱藏", "with the bar off, overweight shows as a line");
  await over.getByRole("button", { name: "隱藏", exact: true }).click();
  assert.equal(await over.isHidden(), true);
  await page.evaluate(() => { const str = document.getElementById("str"); str.value = "2"; str.dispatchEvent(new Event("change")); });
  assert.equal(await over.isHidden(), true, "a hidden warning stays hidden while the page is open");
  await more.click();
  await weightToggle.click();
  await page.mouse.click(5, 5);
  assert.deepEqual([await weight.isVisible(), await more.getAttribute("aria-expanded"), await page.evaluate(() => dndStorage.getItem("dnd.inventoryWeightHidden.v1"))], [true, "false", "false"], "clicking outside closes the menu");

  // 整理排列 (⋯ menu): tags jiggle and do not open dialogs; drag to reorder or into a container, arrow keys move within a group, 完成 or Esc ends it.
  const arrange = page.locator("#inventory-arrange");
  const savedInventory = await page.evaluate(() => Inventory.getState());
  await more.click();
  await arrange.click();
  assert.deepEqual([await more.getAttribute("aria-expanded"), await arrange.getAttribute("aria-pressed"), await page.locator("#inventory-arrange-hint").isVisible(),
    await page.locator("#inventory-tags .inventory-tag").first().evaluate(el => getComputedStyle(el).animationName.startsWith("inventory-jiggle")), await page.locator("#inventory-arrange-done").evaluate(el => el === document.activeElement)],
  ["false", "true", true, true, true], "arranging closes the menu, jiggles the tags and focuses 完成");
  const topLabels = () => page.evaluate(() => Inventory.childrenOf("").map(entry => Inventory.getLabel(entry)));
  const topTag = text => page.locator("#inventory-tags > li > .inventory-tag", { hasText: text }).first();
  const dragTo = async (source, target, offset) => {
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width * offset, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await topTag("繩索").click({ force: true });
  assert.equal(await page.locator(".app-dialog").count(), 0, "tags do not open the item dialog while arranging");
  const arrangeStart = await topLabels();
  await dragTo(topTag(arrangeStart.at(-1)), topTag(arrangeStart[0]), 0.1);
  assert.deepEqual(await topLabels(), [arrangeStart.at(-1), ...arrangeStart.slice(0, -1)], "dragging to the left half of a tag puts the item before it");
  await dragTo(topTag("神祕卷宗"), topTag("背包"), 0.5);
  assert.equal(await page.evaluate(() => Inventory.entries().find(entry => entry.name === "神祕卷宗").in === Inventory.entries().find(entry => entry.itemId === "背包").uid), true, "dropping on a container tag puts the item inside");
  await dragTo(page.locator(".inventory-container-contents .inventory-tag", { hasText: "神祕卷宗" }), topTag(arrangeStart.at(-1)), 0.1);
  assert.deepEqual([(await topLabels())[0], await page.locator(".app-dialog").count()], ["神祕卷宗", 0], "contents drag back out of an open container");
  await topTag("神祕卷宗").focus();
  await page.keyboard.press("ArrowRight");
  assert.equal((await topLabels())[1], "神祕卷宗", "arrow keys move the focused tag");
  await page.keyboard.press("Escape");
  assert.deepEqual([await arrange.getAttribute("aria-pressed"), await more.evaluate(el => el === document.activeElement), await page.locator("#inventory-tags .inventory-tag").first().evaluate(el => getComputedStyle(el).animationName)],
    ["false", true, "none"], "Esc ends arranging and returns focus to ⋯");
  await more.click();
  await arrange.click();
  await page.locator("#inventory-arrange-done").click();
  assert.deepEqual([await arrange.getAttribute("aria-pressed"), await page.locator("#inventory-arrange-hint").isHidden()], ["false", true], "完成 ends arranging");
  await page.evaluate(state => Inventory.restore(state), savedInventory);

  // Dialog inputs stay out of the character state; the inventory is saved as one structured field.
  const state = await page.evaluate(() => collectStateObject());
  assert.equal(Object.keys(state).some(key => /inventory-(?!$)/u.test(key)), false);
  assert.equal(state.__inventory.version, 1);

  // Custom item dialog rows stay side by side on a phone: name and pounds 3.5:1, quantity and location.
  await page.setViewportSize({ width: 360, height: 800 });
  await addButton.click();
  const rows = await add.evaluate((dialog) => {
    const box = label => Array.from(dialog.querySelectorAll(".inventory-field")).find(field => field.querySelector(".inventory-field__label").textContent === label).getBoundingClientRect();
    const [name, pounds, quantity, location, desc] = ["名稱", "磅數 | 選填", "數量", "位置", "描述"].map(box);
    // 同列欄位底端對齊（align-items: end）。
    return { nameRow: Math.abs(name.bottom - pounds.bottom) < 1, ratio: Math.round(name.width / pounds.width * 10) / 10, holdingRow: Math.abs(quantity.bottom - location.bottom) < 1, descBelow: desc.top >= location.bottom };
  });
  assert.deepEqual([rows.nameRow, rows.holdingRow, rows.descBelow], [true, true, true], "custom item rows at 360px");
  assert.ok(rows.ratio >= 3 && rows.ratio <= 4, `name and pounds keep about 3.5:1 (${rows.ratio})`);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1100, height: 850 });

  // 只以文字管理物品: tags turn into one text line, the selects list everything, and the shop writes text again.
  await page.locator("#mainHand").selectOption("匕首");
  const textOnly = page.locator("#inventory-text-only");
  assert.deepEqual([await textOnly.textContent(), await textOnly.getAttribute("aria-pressed")], ["純文字管理", "false"]);
  const tagsText = await page.evaluate(() => Inventory.formatText());
  await more.click();
  await textOnly.click();
  await page.getByRole("alertdialog", { name: "只以文字管理物品？" }).getByRole("button", { name: "轉成文字", exact: true }).click();
  await page.waitForFunction(() => Inventory.isTextOnly());
  assert.equal(await page.locator("#gear-notes").inputValue(), `物品欄：${tagsText}\n自由備註`, "the tags become one text line above the free text");
  assert.deepEqual([await textOnly.getAttribute("aria-pressed"), await page.locator("#inventory-tags").isHidden(), await weight.isHidden(), await addButton.isHidden(), await tidyButton.isHidden(), await page.locator("#inventory-panel .inventory-empty").isHidden(), await page.locator("#inventory-arrange").isHidden()],
    ["true", true, true, true, true, true, true], "text mode hides tags, weight, custom items, tidying and the arrange button");
  assert.equal(await page.locator("#mainHand option").allTextContents().then(options => options.includes("巨劍") && options.includes("長弓")), true, "text mode lists every weapon");
  assert.equal(await page.locator("#mainHand").inputValue(), "匕首");
  assert.deepEqual(await page.evaluate(() => collectStateObject().__inventory), { version: 1, textOnly: true, items: [] }, "text mode is saved with the character");
  await page.evaluate(() => MoneyTracker.purchaseItems([{ name: "箭矢", currency: "銅幣", amount: 1, quantity: 1 }], { free: true }));
  assert.match(await page.locator("#gear-notes").inputValue(), /^購買物品：箭矢\(20\)\n物品欄：/u, "the shop writes a text line in text mode");

  // Turning it off starts from the equipped items; tidying converts the text back without doubling them.
  await more.click();
  await textOnly.click();
  await page.waitForFunction(() => !Inventory.isTextOnly());
  assert.deepEqual(await page.evaluate(() => Inventory.entries().map(entry => [entry.itemId, entry.quantity, entry.source || ""])), [["匕首", 1, "equipped"]], "tag mode restarts from the equipped weapon");
  await more.click();
  assert.equal(await tidyButton.isVisible(), true);
  await tidyButton.click();
  assert.equal(await tidy.locator(".inventory-tag").first().textContent(), "箭矢 ×20");
  assert.equal(await tidy.locator(".inventory-tag", { hasText: "背包" }).textContent(), "背包（內含 8 項）", "containers come back with their contents");
  await tidy.getByRole("button", { name: "轉成標籤", exact: true }).click();
  await tidy.waitFor({ state: "detached" });
  const restored = await page.evaluate(() => Inventory.formatText());
  assert.ok(restored.startsWith("匕首、箭矢 ×40、") && restored.includes("背包（睡袋、") && restored.includes("、匕首、家書 ×2）"), `tidying the text line restores the tags and containers: ${restored}`);
  assert.equal(await page.locator("#gear-notes").inputValue(), "自由備註");
  assert.equal(await page.evaluate(() => Inventory.entries().filter(entry => entry.itemId === "匕首").reduce((sum, entry) => sum + entry.quantity, 0)), 2, "the equipped dagger is not doubled");

  for (const width of [360, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.locator("#inventory-panel").evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, `inventory tags wrap at ${width}px`);
    assert.equal(await page.locator(".section > .inventory-heading").evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, `inventory heading fits at ${width}px`);
    await addButton.click();
    assert.equal(await add.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, `custom item dialog fits at ${width}px`);
    await page.keyboard.press("Escape");
    await page.locator("#inventory-tags .inventory-tag", { hasText: "繩索" }).first().click();
    assert.equal(await item.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, `item dialog with description fits at ${width}px`);
    await page.keyboard.press("Escape");
  }
  await validateInventoryItemActions(page);
  await validateInventoryStacks(page);
  await validateMagicItemCharges(page);
  await validateItemSpells(page);
  await validateMagicAmmunition(page);
  await validateMagicContainers(page);
}

// 魔法容器（內容檔 container 詞）：次元袋等是容器、舊存檔一筆多件拆開、異次元容器裡（含更深層）不算重量、吞噬袋照算、
// 兩個異次元容器互放只提示不刪除、箭袋裡的裝備彈藥照常扣。
async function validateMagicContainers(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const data = await page.evaluate(() => {
    applyStateObject({ class: "fighter", level: "5", mainHand: "長弓", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "bow", itemId: "長弓", quantity: 1 },
      { uid: "bh", quantity: 2, magic: { id: "bag-of-holding" } },
      { uid: "hh", quantity: 1, magic: { id: "handy-haversack" } },
      { uid: "ph", quantity: 1, magic: { id: "portable-hole" } },
      { uid: "eq", quantity: 1, magic: { id: "efficient-quiver" } },
      { uid: "bd", quantity: 1, magic: { id: "bag-of-devouring" } },
      { uid: "tricks", quantity: 1, magic: { id: "bag-of-tricks", color: "gray" } },
      { uid: "bp", itemId: "背包", quantity: 1, in: "bh" },
      { uid: "rope", itemId: "繩索", quantity: 1, in: "bp" },
      { uid: "arrows", itemId: "箭矢", quantity: 2, in: "eq", ammo: true },
      { uid: "torch", itemId: "火把", quantity: 3, in: "bd" }
    ] } });
    const unit = uid => Inventory.getUnitWeight(Inventory.getEntry(uid));
    const outer = ["bow", "bh", "hh", "ph", "eq", "bd", "tricks", "torch"];
    const result = {
      containers: ["bh", "hh", "ph", "eq", "bd", "tricks", "bow"].map(uid => Inventory.isContainer(Inventory.getEntry(uid))),
      traits: ["bh", "eq", "bd", "tricks"].map(uid => Inventory.getMagicContainer(Inventory.getEntry(uid))),
      split: Inventory.entries().filter(entry => entry.magic?.id === "bag-of-holding").map(entry => [entry.quantity, entry.uid === "bh"]),
      placed: ["bp", "rope", "arrows", "torch"].map(uid => Inventory.getEntry(uid).in),
      targets: Inventory.getContainerTargets("rope").length,
      weight: Inventory.getWeight(),
      unweighted: Inventory.entries().filter(entry => !Number.isFinite(Inventory.getUnitWeight(entry))).map(entry => entry.magic?.id || entry.itemId),
      inner: ["bp", "rope", "arrows"].map(uid => unit(uid) > 0),
      nestingBefore: Inventory.getExtradimensionalNesting()
    };
    // 算重量的：最外層的物品、第二個次元袋與吞噬袋裡的火把；次元袋裡的背包、繩索與箭袋裡的箭矢不算。
    const counted = [...outer, Inventory.entries().find(entry => entry.magic?.id === "bag-of-holding" && entry.uid !== "bh").uid];
    result.expected = counted.reduce((sum, uid) => sum + (unit(uid) || 0) * Inventory.getEntry(uid).quantity, 0);
    // 隔著背包也算放進異次元空間；吞噬袋不算異次元容器。
    Inventory.update("hh", { in: "bp" });
    Inventory.update("eq", { in: "bd" });
    result.nesting = Inventory.getExtradimensionalNesting();
    result.kept = ["hh", "bh"].map(uid => Boolean(Inventory.getEntry(uid)));
    Inventory.update("eq", { in: "" });
    // 箭袋裡的裝備彈藥照常扣。
    result.ammo = Inventory.useAmmo()?.quantity;
    Inventory.restore(Inventory.getState());
    result.roundTrip = ["bp", "rope", "hh", "torch"].map(uid => Inventory.getEntry(uid)?.in);
    result.text = Inventory.formatText();
    return result;
  });
  assert.deepEqual(data.containers, [true, true, true, true, true, false, false], "bags with the container word are containers; the bag of tricks is not");
  assert.deepEqual(data.traits, [{ extradimensional: true }, { extradimensional: true }, {}, null], "container traits come from the content file");
  assert.deepEqual(data.split, [[1, true], [1, false]], "an old stack of two bags of holding loads as two single containers");
  assert.deepEqual(data.placed, ["bh", "bp", "eq", "bd"], "items can sit in the magic containers");
  assert.ok(data.targets >= 6, "magic containers are offered as places");
  assert.deepEqual(data.unweighted, ["portable-hole", "bag-of-devouring", "bag-of-tricks"], "only bags without a listed weight are unknown");
  assert.deepEqual(data.inner, [true, true, true], "the items inside the bags have their own weight");
  assert.deepEqual(data.weight, { weight: Math.round(data.expected * 100) / 100, unknown: 3 },
    "items inside extradimensional containers (also inside a backpack in them) weigh nothing, the bags themselves and the devouring bag's contents still count");
  assert.deepEqual(data.nestingBefore, [], "no nesting at first");
  assert.deepEqual(data.nesting, [{ inner: "hh", outer: "bh" }], "a haversack in a backpack in a bag of holding is reported; the devouring bag is not extradimensional");
  assert.deepEqual(data.kept, [true, true], "nesting never deletes the bags");
  assert.equal(data.ammo, 1, "equipped ammunition in the efficient quiver is still used");
  assert.deepEqual(data.roundTrip, ["bh", "bp", "bp", "bd"], "containment in magic containers survives a save round trip");
  assert.match(data.text, /次元袋（背包（便利袋、繩索））/u, "nested items retain their inventory order");

  // 介面：異次元容器的說明、互放提示（載入時不提示）。
  await page.evaluate(() => {
    AppDialog.dismissToasts();
    Inventory.restore({ version: 1, items: [
      { uid: "bh", quantity: 1, magic: { id: "bag-of-holding" } },
      { uid: "hh", quantity: 1, magic: { id: "handy-haversack" }, in: "bh" },
      { uid: "bd", quantity: 1, magic: { id: "bag-of-devouring" } },
      { uid: "ph", quantity: 1, magic: { id: "portable-hole" } }
    ] });
  });
  assert.equal(await page.locator(".app-toast", { hasText: "摧毀兩件物品" }).count(), 0, "loading nested bags shows no warning");
  await page.evaluate(() => InventoryUI.openItemDialog("bh"));
  const bagDialog = page.locator('.app-dialog[data-variant="inventory-item"]');
  await bagDialog.waitFor();
  assert.match(await bagDialog.locator(".inventory-item-note").first().innerText(), /內含 1 項物品；異次元空間裡的物品不算重量，只算容器本身。/u, "the bag of holding explains its weight");
  await page.keyboard.press("Escape");
  await page.evaluate(() => InventoryUI.openItemDialog("bd"));
  await bagDialog.waitFor();
  assert.match(await bagDialog.locator(".inventory-item-note").first().innerText(), /可以放入其他物品；容器不會減輕內容物的重量。/u, "the devouring bag reads like a plain container");
  await page.keyboard.press("Escape");
  await page.evaluate(() => Inventory.update("ph", { in: "bh" }));
  const warning = page.locator(".app-toast", { hasText: "把便攜式次元洞放進次元袋會摧毀兩件物品" });
  await warning.waitFor();
  assert.match(await warning.innerText(), /請和 DM 確認後，自行移除物品。/u, "moving one extradimensional container into another only warns");
  assert.equal(await page.evaluate(() => Inventory.entries().length), 4, "nothing is deleted");
  await page.evaluate(() => { Inventory.update("bh", { quantity: 1 }); AppDialog.dismissToasts(); });
  assert.equal(await page.locator(".app-toast", { hasText: "摧毀兩件物品" }).count(), 0, "an unrelated change does not repeat the warning");
}

// 魔法物品的次數池：存檔整理（滿的不記、不存在的池拿掉）、不合併、拆出的那件是滿的、匯入預檢，以及物品詳情的 −／＋ 與恢復按鈕。
async function validateMagicItemCharges(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const data = await page.evaluate(() => {
    applyStateObject({ class: "fighter", level: "5", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [] } });
    DiceRoller.setEnabled(false);
    Inventory.restore({ version: 1, items: [
      { uid: "wand", quantity: 1, magic: { id: "wand-of-fireballs" }, charges: { charges: 3, bogus: 1 } },
      { uid: "full", quantity: 1, magic: { id: "wand-of-fireballs" }, charges: { charges: 99 } },
      { uid: "pair", quantity: 2, magic: { id: "wand-of-fireballs" }, charges: { charges: 0 } },
      { uid: "plain", quantity: 1, itemId: "長劍", charges: { charges: 1 } },
      { uid: "lost", quantity: 1, magic: { id: "no-such-item" }, charges: { charges: 4 } }
    ] });
    const charges = uid => Inventory.getEntry(uid).charges;
    const result = {
      cleaned: [charges("wand"), charges("full"), charges("plain"), charges("lost")],
      pools: Inventory.getCharges(Inventory.getEntry("wand")).map(pool => [pool.id, pool.label, pool.left, pool.max, pool.recover, pool.amount]),
      mergeTargets: Inventory.getMergeTargets("wand").length,
      merge: Inventory.merge("full", "wand")
    };
    const part = Inventory.split("pair", 1);
    result.split = [charges("pair"), charges(part)];
    result.set = [Inventory.setCharges("wand", "charges", -4), charges("wand"), Inventory.setCharges("wand", "charges", 70), charges("wand"), Inventory.setCharges("wand", "nope", 1)];
    result.saved = Inventory.getState().items.find(item => item.uid === "pair").charges;
    result.preflight = [{ charges: { charges: 3 } }, { charges: { charges: 100 } }, { charges: { charges: 1.5 } }, { charges: [] }, { charges: "3" }]
      .map(extra => isValidInventoryState({ version: 1, items: [{ quantity: 1, magic: { id: "wand-of-fireballs" }, ...extra }] }))
      .concat(isValidInventoryState({ version: 1, items: [{ quantity: 1, itemId: "長劍", charges: { charges: 1 } }] }));
    const before = Inventory.entries().length;
    Inventory.add([{ magic: { id: "wand-of-fireballs" } }, { magic: { id: "wand-of-fireballs" } }]);
    result.added = Inventory.entries().length - before;
    const d3 = Array.from({ length: 30 }, () => DiceRoller.rollExpression("1d3", { label: "d3", force: true, notify: false })?.total);
    result.d3 = [Math.min(...d3), Math.max(...d3), DiceRoller.canRollExpression("1d30"), DiceRoller.canRollExpression("1d3 + 1")];
    return result;
  });
  assert.deepEqual(data.cleaned, [{ charges: 3 }, undefined, undefined, { charges: 4 }], "charges keep known pools below max; full pools, plain items and unknown pools are dropped; unknown items keep theirs");
  assert.deepEqual(data.pools, [["charges", "充能", 3, 7, "dawn", "1d6 + 1"]], "getCharges reads the content pools with the remaining count");
  assert.equal(data.mergeTargets, 0, "items with pools have no merge targets");
  assert.equal(data.merge, false, "items with pools never merge");
  assert.deepEqual(data.split, [{ charges: 0 }, undefined], "the split-off unit is full; the current one keeps its charges");
  assert.deepEqual(data.set, [0, { charges: 0 }, 7, undefined, null], "setCharges clamps to 0..max, drops full pools and rejects unknown pools");
  assert.deepEqual(data.saved, { charges: 0 }, "remaining charges are saved on the entry");
  assert.deepEqual(data.preflight, [true, false, false, false, false, false], "the import preflight checks charges (integers 0..99, only on magic items)");
  assert.equal(data.added, 2, "two wands from the shop become two separate tags");
  assert.deepEqual(data.d3, [1, 3, false, true], "DiceRoller expressions accept d3 without matching d30");

  // 物品詳情：剩餘次數、−／＋、黎明恢復（擲骰進歷史，不超過最大值）。
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  await page.locator('[aria-controls="tab-equipment"]').click();
  await page.locator('[data-inventory-uid="pair"]').click();
  await item.waitFor();
  const row = item.locator('.inventory-charge-row[data-magic-pool="charges"]');
  assert.equal(await row.locator(".inventory-action-row__text").textContent(), "充能：剩 0/7。", "the pool row shows the remaining charges");
  const recover = row.getByRole("button", { name: "火球魔杖的充能：黎明恢復 1d6 + 1" });
  assert.equal(await recover.textContent(), "黎明恢復 1d6 + 1", "the recover button names the timing and amount");
  await row.getByRole("button", { name: "增加火球魔杖的充能剩餘次數" }).click();
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("pair").charges), { charges: 1 }, "+ saves immediately");
  const historyBefore = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length);
  await recover.click();
  const recovered = await page.evaluate(() => Inventory.getCharges(Inventory.getEntry("pair"))[0].left);
  assert.ok(recovered >= 3 && recovered <= 7, `dawn recovery adds 1d6 + 1 up to the maximum (got ${recovered})`);
  assert.equal(await row.locator("input").inputValue(), String(recovered), "the stepper follows the recovered value");
  assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length), historyBefore + 1, "the recovery roll enters the dice history even with dice off");
  await page.evaluate(() => Inventory.setCharges("pair", "charges", 7));
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await page.locator('[data-inventory-uid="pair"]').click();
  await item.waitFor();
  assert.equal(await item.locator('.inventory-charge-row[data-magic-pool="charges"]').getByRole("button", { name: /黎明恢復/ }).isDisabled(), true, "recover is disabled when full");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });

  // 短休、長休的池沒有恢復按鈕，只寫說明；不恢復的池寫「用完不恢復」。
  await page.evaluate(() => Inventory.restore({ version: 1, items: [
    { uid: "boots", quantity: 1, magic: { id: "boots-of-speed" } },
    { uid: "glue", quantity: 1, magic: { id: "sovereign-glue" }, charges: { ounces: 2 } }
  ] }));
  await page.locator('[data-inventory-uid="boots"]').click();
  await item.waitFor();
  assert.equal(await item.locator(".inventory-charge-row .inventory-action-row__text").textContent(), "使用時間（分鐘）：剩 10/10。長休時自動恢復。", "rest pools explain the automatic recovery");
  assert.equal(await item.locator(".inventory-charge-row button.inventory-action-button").count(), 0, "rest pools have no recover button");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await page.locator('[data-inventory-uid="glue"]').click();
  await item.waitFor();
  assert.equal(await item.locator(".inventory-charge-row .inventory-action-row__text").textContent(), "膠水（盎司）：剩 2/7。用完不恢復。", "pools without recovery say so");
  assert.equal(await item.locator(".inventory-item-actions .inventory-action-button", { hasText: "使用" }).count(), 0, "containers of ounces are pools, not consumables");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await page.evaluate(() => Inventory.restore({ version: 1, items: [] }));
}

// 彈藥（第 8 步）：普通與魔法彈藥都能在物品詳情「裝備」，同時只能一種；裝備中的可以留在箭袋、拆分與合併。
// 彈藥種類由品名對到武器屬性「彈藥 (…；箭矢)」；裝備中的魔法彈藥加值只加在拿著對應武器的那一手，荒野形態不算。
async function validateMagicAmmunition(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const data = await page.evaluate(() => {
    applyStateObject({ class: "fighter", level: "5", str: "16", dex: "14", mainHand: "長弓", offHand: "", armor: "", __inventory: { version: 1, items: [
      { uid: "bow", itemId: "長弓", quantity: 1 },
      { uid: "q", itemId: "箭袋", quantity: 1 },
      { uid: "a1", itemId: "箭矢", quantity: 20, in: "q", ammo: true },
      { uid: "a2", itemId: "箭矢", quantity: 10, magic: { id: "ammunition-plus", bonus: 2 }, ammo: true },
      { uid: "b", itemId: "弩矢", quantity: 5 },
      { uid: "rope", itemId: "繩索", quantity: 1, ammo: true }
    ] } });
    const ammoUids = () => Inventory.entries().filter(entry => entry.ammo).map(entry => entry.uid);
    const main = () => [document.getElementById("atk-main-hit").value, document.getElementById("atk-main-dmg").value];
    const result = {
      restored: [ammoUids(), Inventory.getEntry("a1").in],
      types: ["箭矢", "弩矢", "子彈，火器", "彈丸，投石索", "針", "繩索"].map(name => Inventory.getAmmunitionType(name)),
      weapons: ["長弓", "輕弩", "手弩", "投石索", "吹箭筒", "火繩槍", "長劍", "長弓+1"].map(name => Inventory.getWeaponAmmunition(name)),
      users: [Inventory.getAmmunitionWeapons("箭矢"), Inventory.getAmmunitionWeapons("子彈，火器"), Inventory.getAmmunitionWeapons("繩索")],
      plain: main(),
      refuse: Inventory.setAmmo("rope", true)
    };
    result.swap = [Inventory.setAmmo("a2", true), ammoUids()];
    result.magic = [main(), getActiveMagicEffects().hands.mainHand.label];
    result.wildShape = getActiveMagicEffects({ wildShape: { armor: true, shield: true } }).hands.mainHand.attack;
    Inventory.restore(Inventory.getState());
    result.saved = Inventory.getState().items.filter(item => item.ammo).map(item => item.uid);
    const part = Inventory.split("a2", 4);
    result.split = [Inventory.getEntry("a2").ammo, Inventory.getEntry(part).ammo];
    Inventory.merge("a2", part);
    result.merged = [Inventory.getEntry(part).quantity, ammoUids()];
    Inventory.update(part, { quantity: 3 });
    result.quantity = [Inventory.getEntry(part).quantity, ammoUids()];
    applyStateObject({ ...collectStateObject(), mainHand: "輕弩", __inventory: { version: 1, items: [{ uid: "x", itemId: "輕弩", quantity: 1 }, ...Inventory.getState().items] } });
    result.otherWeapon = getActiveMagicEffects().hands.mainHand.attack;
    result.off = [Inventory.setAmmo(part, false), ammoUids()];
    result.part = part;
    result.preflight = [true, false, "yes", 1].map(ammo => isValidInventoryState({ version: 1, items: [{ quantity: 1, itemId: "箭矢", ammo }] }));
    // useAmmo：用到 0 保留；有完全相同、還有彈藥的另一堆時改裝那一堆（普通彈丸換普通彈丸），空的那堆放到身上；魔法彈丸不替代普通的；
    // 裝備中的已是 0 時不扣（empty）；沒有裝備時回傳 null。
    Inventory.restore({ version: 1, items: [
      { uid: "pouch", itemId: "小包", quantity: 1 },
      { uid: "s1", itemId: "彈丸，投石索", quantity: 1, in: "pouch", ammo: true },
      { uid: "s2", itemId: "彈丸，投石索", quantity: 1, magic: { id: "ammunition-plus", bonus: 1 } },
      { uid: "s3", itemId: "彈丸，投石索", quantity: 2, in: "pouch" }
    ] });
    const shot = () => { const used = Inventory.useAmmo(); return used && [used.empty, used.quantity, used.next?.uid || "", used.next?.quantity || 0]; };
    const shots = [shot(), shot(), shot(), shot()];
    result.useAmmo = [...shots, Inventory.entries().map(entry => [entry.uid, entry.quantity, entry.in || "", Boolean(entry.ammo)])];
    Inventory.setAmmo("s3", false);
    result.noAmmo = [Inventory.useAmmo(), Inventory.getEntry("s3").quantity];
    // 數量 0：只有彈藥可以（restore、update、consume），其他物品照舊至少 1；×0 的文字、重量、商店買進同一堆都正常。
    Inventory.restore({ version: 1, items: [
      { uid: "z1", itemId: "箭矢", quantity: 0 },
      { uid: "z2", itemId: "箭矢", quantity: 0, magic: { id: "ammunition-plus", bonus: 1 } },
      { uid: "z3", itemId: "箭矢", quantity: -5 },
      { uid: "z4", itemId: "長劍", quantity: 0 },
      { uid: "z5", name: "雜物", quantity: 0 },
      { uid: "bag", quantity: 1, magic: { id: "bag-of-holding" } },
      { uid: "z6", itemId: "弩矢", quantity: 0, in: "bag" }
    ] });
    const quantities = () => Inventory.entries().map(entry => entry.quantity);
    result.zero = { restored: quantities(), text: Inventory.formatText(), weight: Inventory.getWeight().weight };
    Inventory.update("z4", { quantity: 0 });
    Inventory.update("z1", { quantity: 5 });
    Inventory.update("z1", { quantity: 0 });
    result.zero.updated = [Inventory.getEntry("z4").quantity, Inventory.getEntry("z1").quantity];
    result.zero.consume = [Inventory.consume("z1"), Inventory.getEntry("z1").quantity];
    Inventory.update("z1", { quantity: 1 });
    result.zero.consumeLast = [Inventory.consume("z1"), Boolean(Inventory.getEntry("z1"))];
    Inventory.add([{ itemId: "箭矢", quantity: 20 }]);
    result.zero.bought = Inventory.getEntry("z1").quantity;
    result.zero.preflight = [
      { itemId: "箭矢", quantity: 0 }, { itemId: "箭矢", quantity: 0, magic: { id: "ammunition-plus", bonus: 1 } }, { itemId: "箭矢", quantity: -1 },
      { itemId: "長劍", quantity: 0 }, { name: "雜物", quantity: 0 }, { quantity: 0, magic: { id: "bag-of-holding" } }
    ].map(item => isValidInventoryState({ version: 1, items: [item] }));
    return result;
  });
  assert.deepEqual(data.restored, [["a1"], "q"], "only the first ammunition entry stays equipped, it can stay in the quiver, and non-ammunition drops the field");
  assert.deepEqual(data.types, ["箭矢", "弩矢", "子彈", "彈丸", "針", ""], "the ammunition type is the item name before the comma");
  assert.deepEqual(data.weapons, ["箭矢", "弩矢", "弩矢", "彈丸", "針", "子彈", "", ""], "weapons read their ammunition from the 彈藥 property");
  assert.deepEqual(data.users, [["短弓", "長弓"], ["火繩槍", "手槍"], []], "the weapons that use each ammunition come from the equipment data");
  assert.deepEqual(data.plain, ["+5", "1d8+2穿刺"], "plain ammunition adds nothing");
  assert.deepEqual(data.refuse, { ok: false, previous: "" }, "only ammunition can be equipped as ammunition");
  assert.deepEqual(data.swap, [{ ok: true, previous: "箭矢" }, ["a2"]], "equipping another ammunition takes the old one off");
  assert.deepEqual(data.magic, [["+7", "1d8+4穿刺"], "箭矢+2"], "equipped magic arrows add to the longbow hand");
  assert.equal(data.wildShape, 0, "Wild Shape drops the ammunition bonus with other items");
  assert.deepEqual(data.saved, ["a2"], "the equipped ammunition is saved on the entry");
  assert.deepEqual(data.split, [true, undefined], "the split-off part is not equipped");
  assert.deepEqual(data.merged, [10, [data.part]], "merging the equipped part into the other keeps one equipped entry with both quantities");
  assert.deepEqual(data.quantity, [3, [data.part]], "equipped ammunition can change its quantity");
  assert.equal(data.otherWeapon, 0, "arrows do not boost a crossbow");
  assert.deepEqual(data.off, [{ ok: true, previous: "" }, []], "ammunition can be taken off");
  assert.deepEqual(data.preflight, [true, true, false, false], "the import preflight accepts only a boolean ammo field");
  assert.deepEqual(data.useAmmo, [[false, 0, "s3", 2], [false, 1, "", 0], [false, 0, "", 0], [true, 0, "", 0],
    [["pouch", 1, "", false], ["s1", 0, "", false], ["s2", 1, "", false], ["s3", 0, "pouch", true]]],
    "using the last piece keeps the empty stack on the body and switches to an identical one; magic ammunition never replaces plain; an empty equipped stack stays equipped and uses nothing");
  assert.deepEqual(data.noAmmo, [null, 0], "taking off empty ammunition keeps it, and nothing is used without equipped ammunition");
  assert.deepEqual(data.zero, {
    restored: [0, 0, 0, 1, 1, 1, 0], text: "箭矢 ×0、箭矢+1 ×0、箭矢 ×0、長劍、雜物、次元袋（弩矢 ×0）", weight: 8,
    updated: [1, 0], consume: [null, 0], consumeLast: [{ removed: false, quantity: 0, uses: 0, emptied: false }, true], bought: 20,
    preflight: [true, true, false, false, false, false]
  }, "only ammunition may be ×0 (restore, update, consume, preflight); other items stay at least 1; text, weight and buying more work with ×0");

  // 物品詳情：所有彈藥都有「裝備」，說明列出用這種彈藥的武器；換裝備時提示原本那種；標籤標示裝備中但留在箭袋裡。
  await page.evaluate(() => Inventory.restore({ version: 1, items: [
    { uid: "q", itemId: "箭袋", quantity: 1 },
    { uid: "a1", itemId: "箭矢", quantity: 20, in: "q" },
    { uid: "a2", itemId: "箭矢", quantity: 10, magic: { id: "ammunition-plus", bonus: 1 } },
    { uid: "rope", itemId: "繩索", quantity: 1 }
  ] }));
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  await page.locator('[aria-controls="tab-equipment"]').click();
  const open = async (uid) => {
    await page.evaluate(id => InventoryUI.openItemDialog(id), uid);
    await item.waitFor();
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await item.waitFor({ state: "detached" });
  };
  await open("a1");
  const row = item.locator(".inventory-action-row", { hasText: "裝備後，跑團模式擲短弓、長弓的命中時扣 1 枚。" });
  assert.equal(await row.count(), 1, "plain arrows explain which weapons use them");
  assert.equal(await row.getByRole("button", { name: "裝備箭矢" }).getAttribute("aria-pressed"), "false");
  await row.getByRole("button", { name: "裝備箭矢" }).click();
  await page.waitForFunction(() => Inventory.getEntry("a1").ammo === true);
  assert.equal(await item.locator(".inventory-holding .inventory-tag__badge", { hasText: "裝備中" }).isVisible(), true, "the dialog marks the equipped ammunition");
  assert.equal(await item.getByRole("button", { name: "卸下箭矢" }).getAttribute("aria-pressed"), "true");
  await close();
  await page.locator('[data-inventory-toggle="q"]').click();
  assert.deepEqual(await page.evaluate(() => {
    const tag = document.querySelector('[data-inventory-uid="a1"]');
    return [tag.classList.contains("is-equipped"), tag.closest(".is-fixed") === null, Inventory.getEntry("a1").in];
  }), [true, true, "q"], "equipped ammunition looks equipped but stays movable inside the quiver");
  await open("a2");
  await item.getByRole("button", { name: "裝備箭矢+1" }).click();
  await page.waitForFunction(() => Inventory.getEntry("a2").ammo === true && !Inventory.getEntry("a1").ammo);
  // AppDialog 在下一個動畫幀才填入提示文字。
  assert.match(await page.locator("#app-toast > .app-toast:last-child .app-toast__message:not(:empty)").textContent(), /改為裝備箭矢\+1（原本是箭矢）。/u, "swapping names the ammunition taken off");
  await close();
  await open("rope");
  assert.equal(await item.getByRole("button", { name: /^裝備繩索$/u }).count(), 0, "other items have no ammunition button");
  await close();
  // ×0：彈藥在物品視窗把數量改成 0 按「完成」直接存成 0（不問刪除），標籤變灰顯示 ×0；「使用」停用。其他物品的 0 仍是刪除確認。
  await open("a2");
  await item.locator(".inventory-stepper__input").fill("0");
  await item.getByRole("button", { name: "完成" }).click();
  await item.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => {
    const tag = document.querySelector('[data-inventory-uid="a2"]');
    return [Inventory.getEntry("a2")?.quantity, Inventory.getEntry("a2")?.ammo, tag.textContent, tag.classList.contains("is-empty")];
  }), [0, true, "箭矢+1 ×0", true], "empty ammunition stays equipped as a grey ×0 tag");
  await open("a2");
  assert.equal(await item.getByRole("button", { name: "使用箭矢+1" }).isDisabled(), true, "there is nothing to use at ×0");
  await item.getByRole("button", { name: "卸下箭矢+1" }).click();
  await page.waitForFunction(() => Inventory.getEntry("a2")?.ammo === undefined);
  await close();
  assert.equal(await page.evaluate(() => Inventory.getEntry("a2")?.quantity), 0, "taking off empty ammunition keeps it");
  await open("rope");
  await item.locator(".inventory-stepper__input").fill("0");
  await item.getByRole("button", { name: "完成" }).click();
  const confirmDelete = page.locator(".app-dialog", { hasText: "數量為 0，確認後會從物品欄刪除這項物品。" });
  await confirmDelete.waitFor();
  await confirmDelete.getByRole("button", { name: "取消" }).click();
  await item.getByRole("button", { name: "取消" }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => Inventory.getEntry("rope")?.quantity), 1, "other items still ask before a quantity of 0 deletes them");
  // 窄螢幕：彈藥列不超出視窗。
  await page.setViewportSize({ width: 375, height: 800 });
  await open("a2");
  assert.equal(await item.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1), true, "the ammunition row fits a 375px dialog");
  await close();
  await page.setViewportSize({ width: 1100, height: 850 });
  // ×0 經「純文字管理」來回一次：轉成文字寫「箭矢+1 ×0」，整理成標籤時只有彈藥保留 ×0（魔法彈藥查回魔法物品），不會憑空多一枚；之後仍可用 −／＋。
  // 手上不拿東西：關閉純文字管理時已裝備的武器會補回物品欄，和這裡要看的彈藥無關。
  await page.evaluate(() => {
    applyStateObject({ ...collectStateObject(), mainHand: "", offHand: "", armor: "", "gear-notes": "", __inventory: { version: 1, items: [
      { uid: "m0", itemId: "箭矢", quantity: 0, magic: { id: "ammunition-plus", bonus: 1 }, ammo: true },
      { uid: "b0", itemId: "弩矢", quantity: 0 },
      { uid: "a20", itemId: "箭矢", quantity: 20 },
      { uid: "rope", itemId: "繩索", quantity: 1 }
    ] } });
    document.getElementById("gear-notes").value = "";
  });
  const more = async (id) => {
    await page.locator("#inventory-more").click();
    await page.locator(`#${id}`).click();
  };
  await more("inventory-text-only");
  await page.locator(".app-dialog", { hasText: "只以文字管理物品？" }).getByRole("button", { name: "轉成文字" }).click();
  await page.waitForFunction(() => Inventory.isTextOnly());
  assert.equal(await page.locator("#gear-notes").inputValue(), "物品欄：箭矢+1 ×0、弩矢 ×0、箭矢 ×20、繩索", "text mode writes empty ammunition as ×0");
  await more("inventory-text-only");
  await page.waitForFunction(() => !Inventory.isTextOnly());
  await more("inventory-tidy");
  const tidy = page.locator('.app-dialog[data-variant="inventory-tidy"]');
  await tidy.waitFor();
  assert.deepEqual(await tidy.locator(".inventory-tags--preview .inventory-tag").allTextContents(), ["箭矢+1 ×0", "弩矢 ×0", "箭矢 ×20", "繩索"], "the tidy preview keeps ×0 and the magic ammunition name");
  await tidy.getByRole("button", { name: "轉成標籤" }).click();
  await tidy.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => Inventory.entries().map(entry => [entry.itemId, entry.magic || null, entry.quantity])), [
    ["箭矢", { id: "ammunition-plus", bonus: 1 }, 0], ["弩矢", null, 0], ["箭矢", null, 20], ["繩索", null, 1]
  ], "after the round trip empty ammunition is still ×0 (magic ammunition stays magic) and nothing gains a piece");
  assert.deepEqual(await page.evaluate(() => ["雜物 ×0", "箭矢 ×0", "箭矢+1 ×3", "長劍+1 ×2"].map(text => (({ itemId, name, magic, quantity }) => [itemId || name, magic?.id || "", quantity])(Inventory.parseItemText(text)))),
    [["雜物", "", 1], ["箭矢", "", 0], ["箭矢", "ammunition-plus", 3], ["長劍+1", "", 2]], "only ammunition reads ×0 from text; other magic items stay names as before");
  const boltsUid = await page.evaluate(() => Inventory.entries().find(entry => entry.itemId === "弩矢").uid);
  await open(boltsUid);
  await item.getByRole("button", { name: "增加數量" }).click();
  await item.getByRole("button", { name: "完成" }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(uid => Inventory.getEntry(uid).quantity, boltsUid), 1, "a ×0 stack from text can be raised with +");
  await open(boltsUid);
  await item.getByRole("button", { name: "減少數量" }).click();
  await item.getByRole("button", { name: "完成" }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(uid => Inventory.getEntry(uid)?.quantity, boltsUid), 0, "and lowered back to ×0 with −");
  await page.evaluate(() => { document.getElementById("gear-notes").value = ""; });
  await page.evaluate(() => Inventory.restore({ version: 1, items: [] }));
}

// 從物品施放的法術（第 6 步）：內容檔 actions 的 spell。跑團法術頁的「物品」分組與物品視窗的施法列走同一個施法視窗：
// 不耗法術位、不看職業法表、扣物品的次數池；花費是範圍時選次數升環；DC 三種來源；不需專注的覆寫；只有 SRD 版的法術也能施放與自動擲骰。
async function validateItemSpells(page, { magicDeviceOnly = false } = {}) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  const confirmCast = page.getByRole("button", { name: "施法", exact: true });
  const fighter = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "5", str: "16", dex: "14", con: "12", int: "10", wis: "10", cha: "10",
    "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
    "spellcasting-ability": "", mainHand: "", offHand: "", armor: "" };
  const load = (state, items) => page.evaluate(([state, items]) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ ...state, __inventory: { version: 1, items } });
    showTab("equipment");
  }, [state, items]);
  const openItem = async (uid) => {
    await page.locator(`[data-inventory-uid="${uid}"]`).click();
    await item.waitFor();
  };
  const closeItem = async () => {
    await page.keyboard.press("Escape");
    await item.waitFor({ state: "detached" });
  };
  const spellRow = id => item.locator(`.inventory-action-row[data-item-spell="${id}"]`);
  if (magicDeviceOnly) return validateUseMagicDevice(page, load, openItem);

  // 內容檔：法術能力沒有按鈕欄位（不出現在跑團的動作頁）；每個法術都查得到（含只有 SRD 版的）。
  assert.deepEqual(await page.evaluate(() => MagicItemCatalog.getAll().flatMap(rule => MagicItemCatalog.getActions(rule.id).filter(action => action.spell)
    .filter(action => !SpellCatalog.getItemSpell(action.spell) || action.name || action.type)).map(action => action.id)), [], "every item spell names a catalog spell and no button fields");

  // 戰士拿著火球魔杖：物品視窗的施法列；選 2 次是 4 環；扣魔杖的充能、不耗法術位；確認後視窗關閉。
  await load({ ...fighter, mainHand: "火球魔杖" }, [{ uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-fireballs" } }]);
  await openItem("wand");
  assert.equal(await spellRow("fireball").locator(".inventory-action-row__text").textContent(), "火球術｜消耗 1～3 次充能（剩餘 7/7）・豁免 DC 15。");
  await spellRow("fireball").getByRole("button", { name: "從火球魔杖施放火球術" }).click();
  await confirmCast.waitFor();
  assert.deepEqual(await page.locator("[data-cast-item-cost] option").allTextContents(), ["1 次（3 環）", "2 次（4 環）", "3 次（5 環）"], "each extra charge raises the level");
  await page.locator("[data-cast-item-cost]").selectOption("2");
  assert.match(await page.locator(".tabletop-cast-summary").textContent(), /消耗2 次充能（7 → 5）施放環階4 環.*豁免 DC／攻擊豁免 DC 15/u);
  await page.getByRole("button", { name: "取消", exact: true }).last().click();
  await confirmCast.waitFor({ state: "detached" });
  assert.deepEqual([await item.isVisible(), await page.evaluate(() => Inventory.getEntry("wand").charges)], [true, undefined], "cancelling spends nothing");
  await spellRow("fireball").getByRole("button", { name: "從火球魔杖施放火球術" }).click();
  await page.locator("[data-cast-item-cost]").selectOption("2");
  await confirmCast.click();
  await item.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("wand").charges), { charges: 5 }, "casting spends the chosen charges");
  const fireballResult = page.getByRole("dialog", { name: "火球術施法結果" });
  await fireballResult.waitFor();
  const fireballSummary = await fireballResult.innerText();
  assert.match(fireballSummary, /已施放火球術（4 環）。火球魔杖，消耗 2 次充能（剩餘 5\/7）。/u);
  assert.match(fireballSummary, /敏捷豁免；DC 15/u);
  assert.match(fireballSummary, /8d6\+1d6.*成功時減半/u);
  await fireballResult.getByRole("button", { name: "完成", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.closest?.("[data-inventory-uid]")?.dataset.inventoryUid === "wand", null, { timeout: 2000 });

  // 魔杖沒拿在手上：物品沒有生效，按鈕反灰寫原因。
  await load(fighter, [{ uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-fireballs" } }]);
  await openItem("wand");
  assert.deepEqual([await spellRow("fireball").locator(".inventory-action-row__text").textContent(), await spellRow("fireball").locator("button.inventory-action-button").isDisabled()],
    ["火球術｜這件物品生效時才能施放。", true], "items that are not in effect cannot cast");
  await closeItem();
  // 拿在手上但次數用完：反灰寫原因。
  await load({ ...fighter, mainHand: "火球魔杖" }, [{ uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-fireballs" }, charges: { charges: 0 } }]);
  await openItem("wand");
  assert.deepEqual([await spellRow("fireball").locator(".inventory-action-row__text").textContent(), await spellRow("fireball").locator("button.inventory-action-button").isDisabled()],
    ["火球術｜消耗 1～3 次充能（剩餘 0/7）・豁免 DC 15。充能不夠（剩餘 0/7）。", true]);
  await closeItem();

  // 「用你的」DC：沒有施法屬性的戰士反灰寫原因；法師用角色卡的數字（含威力法杖 +2），只有 SRD 版的寒冰錐自動擲 8d8、不耗法術位。
  const staff = [{ uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id: "staff-of-power" } }];
  await load({ ...fighter, mainHand: "威力法杖" }, staff);
  await openItem("staff");
  assert.deepEqual([await spellRow("cone-of-cold").locator(".inventory-action-row__text").textContent(), await spellRow("cone-of-cold").locator("button.inventory-action-button").isDisabled()],
    ["寒冰錐｜消耗 5 次充能（剩餘 20/20）。這件物品使用你的法術豁免 DC 與攻擊，但你沒有施法屬性。", true], "your-DC items need a spellcasting ability");
  await closeItem();
  await load({ ...fighter, class: "wizard", level: "9", int: "18", "spellcasting-ability": "int", mainHand: "威力法杖" }, staff);
  await page.evaluate(() => DiceRoller.setEnabled(true));
  await openItem("staff");
  const sheetNumbers = await page.evaluate(() => [document.getElementById("spell-save-dc").value, document.getElementById("spell-attack-bonus").value]);
  assert.ok(sheetNumbers[0] && sheetNumbers[1], "the wizard has spell numbers");
  assert.equal(await spellRow("cone-of-cold").locator(".inventory-action-row__text").textContent(),
    `寒冰錐｜消耗 5 次充能（剩餘 20/20）・你的豁免 DC ${sheetNumbers[0]}・攻擊 ${sheetNumbers[1]}。`, "your-DC items show the sheet's spell numbers");
  const slotsBefore = await page.evaluate(() => [...document.querySelectorAll("#spellslot5-row input:checked")].length);
  await spellRow("cone-of-cold").getByRole("button", { name: "從威力法杖施放寒冰錐" }).click();
  await confirmCast.click();
  await item.waitFor({ state: "detached" });
  await page.waitForFunction(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]")[0]?.label?.startsWith("寒冰錐"));
  assert.deepEqual(await page.evaluate(() => [Inventory.getEntry("staff").charges, JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression,
    [...document.querySelectorAll("#spellslot5-row input:checked")].length]), [{ charges: 15 }, "8d8", slotsBefore], "SRD-only spells auto-roll their srd.outcomes; no slot is spent");
  await page.keyboard.press("Escape");
  await page.evaluate(() => DiceRoller.setEnabled(false));

  // 藥水與油：只連到法術說明，沒有施法按鈕；七環的以太化也有網站版（只有 SRD 版的法術見 validateReferenceOnlySpells）。
  await load(fighter, [{ uid: "speed", quantity: 1, magic: { id: "potion-of-speed" } }, { uid: "oil", quantity: 1, magic: { id: "oil-of-etherealness" } }]);
  await openItem("speed");
  assert.equal(await item.locator(".inventory-action-row").first().textContent(), "法術效果：加速術");
  await closeItem();
  await openItem("oil");
  await item.getByRole("button", { name: "查看以太化的法術內容" }).click();
  const detail = page.locator(".app-dialog").last();
  await detail.locator(".spell-version__tab").first().waitFor();
  assert.deepEqual([await detail.locator(".spell-version__tab").allInnerTexts(), await detail.getByRole("button", { name: "施法", exact: true }).count()], [["網站版", "SRD", "原文"], 0], "spell links show the spell text without casting");
  await page.keyboard.press("Escape");
  await closeItem();

  // 跑團法術頁：沒有施法能力也有「物品」分組；次數用完的卡片變灰；選項限定的法術只列選了的元素；不需專注的覆寫。
  await load({ ...fighter, mainHand: "火球魔杖" }, [
    { uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-fireballs" }, charges: { charges: 5 } },
    { uid: "ball", quantity: 1, attuned: true, magic: { id: "crystal-ball-of-telepathy" } },
    { uid: "beads", quantity: 1, magic: { id: "necklace-of-fireballs" }, charges: { beads: 0 } },
    { uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-elemental-command", element: "air" } }
  ]);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  await page.waitForFunction(() => [...document.querySelectorAll("#tabletop-selected-spells .tabletop-spell-level h4")].some(title => title.textContent === "物品"), null, { timeout: 5000 })
    .catch(async (error) => {
      console.error(await page.evaluate(() => [TabletopMode.getMode(), TabletopMode.getPanel(), document.getElementById("tabletop-selected-spells")?.innerText.slice(0, 300),
        [...document.querySelectorAll(".app-dialog")].map(dialog => dialog.innerText.slice(0, 80))]));
      throw error;
    });
  const cards = await page.evaluate(() => [...[...document.querySelectorAll("#tabletop-selected-spells .tabletop-spell-level")]
    .find(section => section.querySelector("h4").textContent === "物品").querySelectorAll(".tabletop-spell-card")].map(card => [
    card.querySelector(".tabletop-spell-button").dataset.spellSourceKey, card.querySelector(".tabletop-spell-card__source").textContent, card.classList.contains("is-depleted")]));
  assert.deepEqual(cards, [
    ["magic-item:wand-of-fireballs:fireball", "火球魔杖5/7", false],
    ["magic-item:crystal-ball-of-telepathy:scrying", "心靈感應水晶球", false],
    ["magic-item:crystal-ball-of-telepathy:suggestion", "心靈感應水晶球1/1", false],
    ["magic-item:necklace-of-fireballs:fireball", "火球項鍊0/9", true],
    ["magic-item:ring-of-elemental-command:chain-lightning", "命令元素戒指（風）5/5", false],
    ["magic-item:ring-of-elemental-command:feather-fall", "命令元素戒指（風）", false],
    ["magic-item:ring-of-elemental-command:gust-of-wind", "命令元素戒指（風）5/5", false],
    ["magic-item:ring-of-elemental-command:wind-wall", "命令元素戒指（風）5/5", false]
  ], "the item group lists active item spells; options filter the element table; empty pools grey the card");
  assert.equal(await page.locator("#tabletop-tab-spells").isHidden(), false, "the spell tab appears for item spells without spellcasting");
  assert.equal(await page.locator("#tabletop-spells-empty").isHidden(), true);
  await page.locator("#tabletop-spell-search").fill("火球");
  assert.deepEqual(await page.locator("#tabletop-selected-spells button[data-spell-id]:visible").evaluateAll(nodes => nodes.map(node => node.dataset.spellSourceKey)),
    ["magic-item:wand-of-fireballs:fireball", "magic-item:necklace-of-fireballs:fireball"], "search keeps separate sources and depleted cards");
  await page.locator("#tabletop-spell-filter-clear").click();
  const castFromPage = async (sourceKey) => {
    await page.locator(`.tabletop-spell-button[data-spell-source-key="${sourceKey}"]`).click();
    await confirmCast.click();
    await confirmCast.click();
    await confirmCast.waitFor({ state: "detached" });
  };
  await castFromPage("magic-item:crystal-ball-of-telepathy:suggestion");
  assert.deepEqual(await page.evaluate(() => [TabletopMode.getConcentrationSpellId(), Inventory.getEntry("ball").charges]), ["", { suggestion: 0 }], "concentration: false does not start concentrating");
  await castFromPage("magic-item:crystal-ball-of-telepathy:scrying");
  assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "scrying", "other item spells use the tabletop concentration tracking");
  await page.evaluate(() => TabletopMode.stopConcentration(""));
  // 祈願：扣祈願充能，也扣「每日一次」的池；今日已用過時變灰。
  await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "5", mainHand: "吉兆之刃（長劍）", offHand: "", armor: "",
      __inventory: { version: 1, items: [{ uid: "blade", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "luck-blade", base: "長劍" } }] } });
    TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells");
  });
  await castFromPage("magic-item:luck-blade:wish");
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("blade").charges), { wish: 0, charges: 2 }, "alsoPool spends the daily pool too");
  await page.waitForFunction(() => document.querySelector('.tabletop-spell-button[data-spell-source-key="magic-item:luck-blade:wish"]')?.closest(".tabletop-spell-card").classList.contains("is-depleted"));
  await page.evaluate(() => { TabletopMode.setMode("sheet"); applyStateObject({ class: "fighter", level: "5", mainHand: "", __inventory: { version: 1, items: [] } }); });

  // 第 6c 步：自訂物品的次數與施法轉成內建同一種 pools／actions，走同一條路：物品視窗的次數列（名稱跟著作品寫「珠子」）、
  // 施法列（多花升環、固定 DC、隨意施放的戲法），跑團法術頁「物品」分組只寫作品名稱（不帶「(自訂)」）。
  await page.evaluate(() => UserContent.replaceLibrary({ version: 1, feats: [], items: [{ id: "user-item-wand6c01", kind: "wondrous", name: "星塵魔杖", rarity: "rare",
    use: "held", attunement: true, pool: { label: "珠子", max: 7, recover: "dawn", amount: "1d6 + 1" },
    spells: [{ n: 1, spell: "magic-missile", cost: 1, maxCost: 3 }, { n: 2, spell: "web", cost: 2, saveDc: 15, attackBonus: 7 }, { n: 3, spell: "light", cost: 0 }], actionSeq: 3 }] }));
  await load({ ...fighter, class: "wizard", int: "16", "spellcasting-ability": "int", mainHand: "星塵魔杖(自訂)" },
    [{ uid: "star", quantity: 1, attuned: true, magic: { id: "user-item-wand6c01" }, charges: { charges: 5 } }]);
  await openItem("star");
  const starNumbers = await page.evaluate(() => [document.getElementById("spell-save-dc").value, document.getElementById("spell-attack-bonus").value]);
  assert.deepEqual([await item.locator('.inventory-charge-row[data-magic-pool="charges"] .inventory-action-row__text').textContent(),
    await item.getByRole("button", { name: "星塵魔杖的珠子：黎明恢復 1d6 + 1" }).count(),
    await spellRow("s1").locator(".inventory-action-row__text").textContent(), await spellRow("s2").locator(".inventory-action-row__text").textContent(),
    await spellRow("s3").locator(".inventory-action-row__text").textContent()],
  ["珠子：剩 5/7。", 1, `魔法飛彈｜消耗 1～3 次珠子（剩餘 5/7）・你的豁免 DC ${starNumbers[0]}・攻擊 ${starNumbers[1]}。`, "蛛網術｜消耗 2 次珠子（剩餘 5/7）・豁免 DC 15・攻擊 +7。",
    `光亮術｜隨意施放・你的豁免 DC ${starNumbers[0]}・攻擊 ${starNumbers[1]}。`], "a custom item shows its pool and spell rows like a built-in wand");
  await spellRow("s1").getByRole("button", { name: "從星塵魔杖施放魔法飛彈" }).click();
  await confirmCast.waitFor();
  assert.deepEqual(await page.locator("[data-cast-item-cost] option").allTextContents(), ["1 次（1 環）", "2 次（2 環）", "3 次（3 環）"], "a custom item spell can spend more to cast at a higher level");
  await page.locator("[data-cast-item-cost]").selectOption("3");
  await confirmCast.click();
  await item.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("star").charges), { charges: 2 }, "casting from a custom item spends its pool");
  const missileResult = page.getByRole("dialog", { name: "魔法飛彈施法結果" });
  assert.match(await missileResult.innerText(), /共 5 次，各自擲 1d4\+1/u, "hand rolling lists the dice once with the number of darts");
  await missileResult.getByRole("button", { name: "完成", exact: true }).click();
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  await page.waitForFunction(() => document.querySelector('.tabletop-spell-button[data-spell-source-key="magic-item:user-item-wand6c01:s2"]'));
  assert.deepEqual(await page.evaluate(() => ["s1", "s2", "s3"].map(id => {
    const card = document.querySelector(`.tabletop-spell-button[data-spell-source-key="magic-item:user-item-wand6c01:${id}"]`).closest(".tabletop-spell-card");
    return [card.querySelector(".tabletop-spell-card__source").textContent, card.classList.contains("is-depleted")];
  })), [["星塵魔杖2/7", false], ["星塵魔杖2/7", false], ["星塵魔杖", false]], "the tabletop item group lists the custom item by its own name");
  // SRD 5.2.1, Magic Items A–Z: the staves add their weapon bonus only to attacks with the staff.
  const spellItems = [
    ...[1, 2, 3].map(bonus => ({ id: "wand-of-the-war-mage-plus", bonus, attack: bonus })),
    ...["staff-of-power", "staff-of-the-magi"].map(id => ({ id, attack: 2, weapon: 2 })),
    { id: "staff-of-the-woodlands", classId: "druid", spellId: "produce-flame", damage: "2d8", attack: 2, weapon: 2 },
    { id: "robe-of-the-archmagi", worn: true, attack: 2, dc: 2 },
    { id: "talisman-of-pure-good", classId: "cleric", spellId: "guiding-bolt", damage: "4d6", worn: true, attack: 2 },
    { id: "talisman-of-ultimate-evil", attack: 2 }
  ];
  for (const { id, bonus, attack, dc = 0, weapon = 0, worn = false, classId = "wizard", spellId = "fire-bolt", damage = "2d10" } of spellItems) {
    const magic = bonus ? { id, bonus } : { id };
    const mainHand = worn ? "" : await page.evaluate(magic => MagicItemCatalog.getDisplayName(magic.id, magic), magic);
    await load({ ...fighter, class: classId, int: "16", wis: "16", "spellcasting-ability": classId === "wizard" ? "int" : "wis",
      __autoCalculatedChecks: true, "auto-calculate-key-stats-toggle": true, mainHand },
      [{ uid: "focus", magic, quantity: 1, attuned: true, ...(worn ? { worn } : {}), ...(weapon ? { itemId: "長棍" } : {}) }]);
    const actual = await page.evaluate(([spellId, spellClass]) => {
      const spell = SpellCatalog.getSpell(spellId);
      const rolls = TabletopSpells.logic.buildRollEntries({ spellId, spell, spellClass }, { effectiveLevel: spell.level });
      const hand = getActiveMagicEffects().hands.mainHand;
      return [document.getElementById("spell-save-dc").value, ...rolls.map(roll => roll.expression), hand.attack, hand.damage];
    }, [spellId, classId]);
    assert.deepEqual(actual, [String(14 + dc), `1d20+${6 + attack}`, damage, weapon, weapon], `${id} ${bonus || ""}: spell DC, hit, damage and weapon bonuses`);
  }
  for (const bonus of [1, 2, 3]) {
    await load({ ...fighter, class: "wizard", int: "16", "spellcasting-ability": "int", __autoCalculatedChecks: true,
      "auto-calculate-key-stats-toggle": true, "weapon-attack-automation": true, mainHand: "匕首+" + bonus },
    [{ uid: "blade", itemId: "匕首", magic: { id: "weapon-plus", bonus }, quantity: 1 }]);
    const strike = await page.evaluate(() => {
      const spellId = "true-strike";
      const entry = { spellId, spell: SpellCatalog.getSpell(spellId), spellClass: "wizard" };
      const numbers = TabletopSpells.getResolutionCastNumbers(entry);
      const weapon = TabletopActions.getResolutionAttack({ kind: "weapon", hand: "main", ability: "spellcasting" },
        { trueStrike: true, spellcastingAbility: numbers.ability, spellcastingModifier: numbers.modifier });
      const steps = TabletopSpells.logic.buildResolutionSteps(entry, { effectiveLevel: 0, weaponHand: "main", weapon }, numbers);
      return [numbers.attackBonus, steps[0].check.bonus, ...steps.slice(1).map(step => step.effect.formula)];
    });
    assert.deepEqual(strike, [6, 6 + bonus, `1d4+${3 + bonus}`, "1d6"], `True Strike adds the +${bonus} dagger bonus once to its weapon attack and damage`);
  }

  await validateUseMagicDevice(page, load, openItem);
  await page.evaluate(async () => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "fighter", level: "5", mainHand: "", __inventory: { version: 1, items: [] } });
    await UserContent.replaceLibrary({ version: 1, feats: [] });
  });
}

async function validateUseMagicDevice(page, load, openItem) {
  const rogue = { class: "rogue", subclass: "thief", level: "13", int: "16", "prof-奧祕": true, mainHand: "火球魔杖",
    __autoCalculatedChecks: true, "auto-calculate-key-stats-toggle": true, __spellManagement: { version: 2, manual: false, entries: [] } };
  const wand = { uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-fireballs" } };
  const cloak = { uid: "cloak", quantity: 1, worn: true, attuned: true, magic: { id: "cloak-of-invisibility" } };
  const scroll = { uid: "scroll", itemId: "法術卷軸", name: "火球術法術卷軸", spellId: "fireball", quantity: 2 };
  const die = value => page.evaluate(value => {
    const original = crypto.getRandomValues;
    crypto.getRandomValues = values => {
      crypto.getRandomValues = original;
      values[0] = value - 1;
      return values;
    };
  }, value);
  const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").filter(row => row.label.includes("物盡其用")));
  const charge = page.getByRole("combobox", { name: /物盡其用/u });
  const cast = page.getByRole("button", { name: "施法", exact: true });
  const openWand = async () => {
    await openItem("wand");
    await page.getByRole("button", { name: "從火球魔杖施放火球術" }).click();
    await page.locator("[data-cast-item-cost]").selectOption("2");
  };
  const magic = mode => page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="magic-item-cloak-of-invisibility-hood"]`);
  const openBonus = () => page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); TabletopActions.setMode("bonus"); });
  await load({ ...rogue, level: "12", __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 1 }] } }, [wand]);
  await openWand();
  assert.equal(await charge.count(), 0, "a character level of 13 does not grant Use Magic Device");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await load(rogue, [wand, cloak, scroll]);
  await page.evaluate(() => DiceRoller.setEnabled(true));
  const before = (await history()).length;
  await openWand();
  assert.equal(await charge.inputValue(), "roll");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal((await history()).length, before, "cancelling before committing spends nothing and rolls no die");
  await openWand();
  await die(6);
  await cast.click();
  const result = page.getByRole("dialog", { name: "火球術施法結果" });
  assert.match(await result.innerText(), /4 環.*物盡其用擲出 6，不消耗充能（剩餘 7\/7）/u);
  assert.equal(await page.evaluate(() => Inventory.getEntry("wand").charges), undefined);
  assert.deepEqual((await history()).slice(0, 1).map(row => [row.expression, row.total]), [["1d6", 6]]);
  assert.equal((await history()).length, before + 1, "one charge roll for an upcast spell");
  await result.locator("#dice-roller-close").click();
  await openWand();
  await die(5);
  await cast.click();
  await result.locator("#dice-roller-close").click();
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("wand").charges), { charges: 5 });

  await page.setViewportSize({ width: 320, height: 780 });
  await openItem("scroll");
  await page.getByRole("button", { name: "施展火球術法術卷軸" }).click();
  const check = page.getByRole("button", { name: /擲奧祕檢定.*DC 13/u });
  await check.waitFor();
  await die(2);
  await check.click();
  const dialog = page.getByRole("dialog", { name: "施放火球術" });
  assert.match(await dialog.innerText(), /可靠才能可將原骰視為 10，總值 18/u);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await page.evaluate(() => Inventory.getEntry("scroll").quantity), 2, "rolling Arcana does not commit the scroll");
  await dialog.getByRole("button", { name: "卷軸瓦解" }).click();
  await page.waitForFunction(() => Inventory.getEntry("scroll")?.quantity === 1);
  assert.equal(await result.count(), 0, "failure consumes one scroll without casting");
  await openItem("scroll");
  await page.getByRole("button", { name: "施展火球術法術卷軸" }).click();
  await cast.click();
  await result.locator("#dice-roller-close").click();
  assert.equal(await page.evaluate(() => Boolean(Inventory.getEntry("scroll"))), false);

  await openBonus();
  await magic("bonus").click();
  const action = page.locator("#tabletop-action-panel-bonus .tabletop-action-description");
  assert.match(await action.innerText(), /快手（附贈動作）/u);
  await action.locator(".tabletop-action-resource-use").click();
  await charge.waitFor();
  await die(6);
  await page.getByRole("alertdialog").getByRole("button", { name: "使用能力" }).click();
  assert.equal(await page.evaluate(() => Inventory.getEntry("cloak").charges), undefined, "Fast Hands also uses the charge roll");
  assert.equal(await page.evaluate(() => TabletopMode.isInvisible()), true, "啟用斗篷即隱形，即使保留充能");
  assert.equal((await history())[0].total, 6);
  await page.evaluate(() => { DiceRoller.setEnabled(false); TabletopActions.setMode("action"); });
  await magic("action").click();
  await page.locator("#tabletop-action-panel-action .tabletop-action-resource-use").click();
  await charge.selectOption("spend");
  await page.getByRole("alertdialog").getByRole("button", { name: "使用能力" }).click();
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("cloak").charges), { charges: 2 }, "manual roll consumes the shared pool");
  assert.equal(await page.evaluate(() => TabletopMode.getStateConditions().find(item => item.value === "invisible").providers.length), 1);
  await page.evaluate(() => Inventory.setWorn("cloak", false));
  assert.equal(await page.evaluate(() => TabletopMode.isInvisible()), false);

  await load({ ...rogue, mainHand: "吉兆之刃（長劍）" }, [
    { uid: "blade", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "luck-blade", base: "長劍" } }
  ]);
  await openItem("blade");
  await page.locator('[data-item-spell="wish"] button.inventory-action-button').click();
  await charge.selectOption("keep");
  assert.match(await page.locator(".tabletop-cast-summary").innerText(), /免耗充能，仍消耗 1 次祈願（今日）/u);
  await cast.click();
  await page.waitForFunction(() => Inventory.getEntry("blade").charges?.wish === 0);
  assert.deepEqual(await page.evaluate(() => Inventory.getEntry("blade").charges), { wish: 0 }, "a 6 saves the charge but spends the daily use");

  await load({ ...rogue, mainHand: "", __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 1 }] } }, [scroll]);
  await openItem("scroll");
  assert.equal(await page.getByRole("button", { name: "施展火球術法術卷軸", exact: true }).isEnabled(), true);
  await page.getByRole("button", { name: "以物盡其用施展火球術法術卷軸" }).click();
  assert.match(await dialog.innerText(), /奧祕.*DC 13/u, "class access and Use Magic Device remain distinct choices");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => Inventory.getEntry("scroll").quantity), 2);

  await load({ ...rogue, level: "2", mainHand: "" }, [cloak]);
  await openBonus();
  await page.locator("#tabletop-action-panel-bonus .tabletop-action-option").first().waitFor();
  assert.equal(await magic("bonus").count(), 0, "Fast Hands starts at Thief 3");
  await page.setViewportSize({ width: 1100, height: 850 });
}

// 同名物品分堆：拆分、拖曳合併（醫療包總次數不變）、商店新標籤、裝備從物品欄拿 1 件、卸除成為獨立標籤與舊資料轉換。
async function validateInventoryStacks(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const blank = { class: "fighter", level: "5", str: "16", dex: "14", con: "10", mainHand: "", offHand: "", armor: "", offHandAsMain: false, main2Shield: false };
  const reset = items => page.evaluate(([base, list]) => applyStateObject({ ...base, __inventory: { version: 1, items: list } }), [blank, items]);
  const stacks = () => page.evaluate(() => Inventory.entries().map(entry => [entry.itemId || entry.name, entry.quantity, entry.slot || entry.in || ""]));
  await page.locator('[aria-controls="tab-equipment"]').click();

  // 醫療包合併：總次數不變，不能靠拆分再合併變多。
  const merged = await page.evaluate(async ([base]) => {
    const run = (first, second) => {
      applyStateObject({ ...base, __inventory: { version: 1, items: [{ uid: "a", itemId: "醫療包", ...first }, { uid: "b", itemId: "醫療包", ...second }] } });
      const ok = Inventory.merge("a", "b");
      const kit = Inventory.getEntry("b");
      return [ok, Inventory.entries().length, kit.quantity, kit.uses || 0];
    };
    const example = run({ quantity: 2, uses: 7 }, { quantity: 3, uses: 6 });
    const fits = run({ quantity: 1, uses: 3 }, { quantity: 1, uses: 4 });
    const exact = run({ quantity: 1, uses: 3 }, { quantity: 1, uses: 7 });
    const fresh = run({ quantity: 2 }, { quantity: 1 });
    applyStateObject({ ...base, __inventory: { version: 1, items: [{ uid: "a", itemId: "醫療包", quantity: 2, uses: 7 }] } });
    const part = Inventory.split("a", 1);
    const afterSplit = [Inventory.getEntry("a"), Inventory.getEntry(part)].map(entry => [entry.quantity, entry.uses || 0]);
    Inventory.merge(part, "a");
    const roundTrip = [Inventory.getEntry("a").quantity, Inventory.getEntry("a").uses];
    return { example, fits, exact, fresh, afterSplit, roundTrip };
  }, [blank]);
  assert.deepEqual(merged, {
    example: [true, 1, 5, 3], fits: [true, 1, 1, 7], exact: [true, 1, 1, 0], fresh: [true, 1, 3, 0],
    afterSplit: [[1, 7], [1, 0]], roundTrip: [2, 7]
  }, "kit merges keep the total charges and splitting then merging gains nothing");

  // 合併與分堆的邊界：自訂物品與裝備中的物品不合併；改數量、排順序、換位置都不會自動合併；數量上限與 300 筆上限不變動資料。
  const boundaries = await page.evaluate(([base]) => {
    applyStateObject({ ...base, __inventory: { version: 1, items: [
      { uid: "bag", itemId: "背包", quantity: 1 }, { uid: "r1", itemId: "繩索", quantity: 2 }, { uid: "r2", itemId: "繩索", quantity: 3 }, { uid: "r3", itemId: "繩索", quantity: 4, in: "bag" },
      { uid: "c1", name: "家書", quantity: 1 }, { uid: "c2", name: "家書", quantity: 1 }, { uid: "big", itemId: "火把", quantity: 9999 }, { uid: "big2", itemId: "火把", quantity: 1 }
    ] } });
    const count = () => Inventory.entries().length;
    const customTargets = Inventory.getMergeTargets("c1").length;
    const customMerge = Inventory.merge("c1", "c2");
    Inventory.add([{ name: "家書", quantity: 1 }]);
    const customAdd = Inventory.entries().filter(entry => entry.name === "家書").length;
    const before = count();
    Inventory.update("r1", { quantity: 5 });
    Inventory.move("r1", { into: "", before: "" });
    Inventory.update("r1", { in: "bag" });
    Inventory.move("r3", { into: "" });
    const separate = before === count();
    const targets = Inventory.getMergeTargets("r2").map(entry => entry.uid).sort();
    const capped = Inventory.merge("big", "big2");
    const single = Inventory.split("c1", 0);
    const tooMany = Inventory.split("r2", 3);
    Inventory.add([{ itemId: "繩索", quantity: 1 }], { into: "bag" });
    return { customTargets, customMerge, customAdd, separate, targets, capped, single, tooMany, joined: Inventory.getEntry("r1").quantity };
  }, [blank]);
  assert.deepEqual(boundaries, { customTargets: 0, customMerge: false, customAdd: 3, separate: true, targets: ["r1", "r3"], capped: false, single: false, tooMany: false, joined: 6 },
    "only explicit merges combine stacks and limits leave the data unchanged");

  // 「拆分」：排在數量框的 + 與位置選單之間，只有 1 件時沒有；輸入一堆另一堆跟著變。
  await reset([{ uid: "kit", itemId: "醫療包", quantity: 3, uses: 6 }, { uid: "rope", itemId: "繩索", quantity: 5 }, { uid: "torch", itemId: "火把", quantity: 1 }, { uid: "letter", name: "家書", quantity: 4 }]);
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  const splitDialog = page.locator('.app-dialog[data-variant="inventory-split"]');
  const tag = uid => page.locator(`[data-inventory-uid="${uid}"]`);
  await tag("kit").click();
  const betweenStepperAndLocation = dialog => dialog.evaluate((root) => {
    const rect = element => element.getBoundingClientRect();
    const split = rect(root.querySelector(".inventory-action-split"));
    const plus = rect(root.querySelector('[aria-label="增加數量"]'));
    const select = rect(root.querySelector(".inventory-holding__place select"));
    return split.left >= plus.right && split.right <= select.left && Math.abs(split.top - plus.top) < 1 && Math.abs(split.bottom - plus.bottom) < 1;
  });
  assert.equal(await betweenStepperAndLocation(item), true, "拆分 sits between the stepper and the location");
  await item.getByRole("button", { name: "拆分醫療包" }).click();
  await splitDialog.waitFor();
  const splitInputs = splitDialog.locator(".inventory-split-input");
  assert.deepEqual([await splitInputs.nth(0).inputValue(), await splitInputs.nth(1).inputValue()], ["2", "1"]);
  assert.match(await splitDialog.locator(".inventory-item-note").textContent(), /共 3 件.*剩 6\/10 次）留在第一堆/u);
  await splitInputs.nth(1).fill("2");
  assert.equal(await splitInputs.nth(0).inputValue(), "1", "editing one field updates the other");
  await splitInputs.nth(1).fill("9");
  await splitInputs.nth(1).blur();
  assert.deepEqual([await splitInputs.nth(0).inputValue(), await splitInputs.nth(1).inputValue()], ["1", "2"], "out-of-range numbers are pulled back");
  await splitDialog.getByRole("button", { name: "拆分", exact: true }).click();
  await item.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => Inventory.entries().filter(entry => entry.itemId === "醫療包").map(entry => [entry.quantity, entry.uses || 0])), [[1, 6], [2, 0]], "the used kit stays in the first stack");
  await page.waitForFunction(() => document.activeElement?.dataset?.inventoryUid === "kit", null, { timeout: 2000 });
  await tag("rope").click();
  assert.deepEqual([await item.locator(".inventory-item-actions").count(), await item.getByRole("button", { name: "拆分繩索" }).isVisible(), await betweenStepperAndLocation(item)], [0, true, true], "items without actions still get 拆分 in that place");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await tag("torch").click();
  assert.deepEqual([await item.locator(".inventory-item-actions").count(), await item.getByRole("button", { name: "拆分火把" }).count()], [0, 0], "a single item has nothing to split");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await tag("letter").click();
  assert.equal(await item.getByRole("button", { name: "拆分家書" }).count(), 1, "custom items can be split");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });

  // 拖曳：同名標籤中段合併，兩側只排順序；自訂物品拖到中段不合併；裝備中的標籤拖不動。
  await reset([{ uid: "r1", itemId: "繩索", quantity: 2 }, { uid: "t1", itemId: "火把", quantity: 1 }, { uid: "r2", itemId: "繩索", quantity: 3 }, { uid: "c1", name: "家書", quantity: 1 }, { uid: "c2", name: "家書", quantity: 1 }, { uid: "sword", itemId: "長劍", quantity: 1 }]);
  await page.locator("#mainHand").selectOption("長劍");
  await page.locator("#inventory-more").click();
  await page.locator("#inventory-arrange").click();
  const dragTo = async (from, to, offset) => {
    // 捲到畫面中央，拖曳時才不會碰到邊緣的自動捲動。
    await tag(from).evaluate(el => el.scrollIntoView({ block: "center" }));
    const start = await tag(from).boundingBox();
    const end = await tag(to).boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width * offset, end.y + end.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await dragTo("r1", "r2", 0.08);
  assert.equal(await page.evaluate(() => Inventory.entries().filter(entry => entry.itemId === "繩索").length), 2, "dropping on the edge of a same-name tag only reorders");
  await dragTo("c1", "c2", 0.5);
  assert.equal(await page.evaluate(() => Inventory.entries().filter(entry => entry.name === "家書").length), 2, "custom items do not merge");
  await dragTo("r1", "r2", 0.5);
  assert.deepEqual(await page.evaluate(() => [Inventory.getEntry("r1"), Inventory.getEntry("r2")?.quantity]), [null, 5], "dropping on the middle of a same-name tag adds the quantities");
  assert.equal(await tag("r2").evaluate(el => el === document.activeElement), true, "focus lands on the merged tag");
  const beforeFixed = await stacks();
  await dragTo("sword", "t1", 0.1);
  assert.deepEqual([await stacks(), await tag("sword").evaluate(el => getComputedStyle(el).animationName)], [beforeFixed, "none"], "equipped tags stay put and do not jiggle");
  await page.locator("#inventory-arrange-done").click();

  // 商店：每次購買都新增標籤；初始裝備等其他來源仍併入同一處最多的那堆。
  await reset([{ uid: "r1", itemId: "繩索", quantity: 2 }, { uid: "r2", itemId: "繩索", quantity: 5 }]);
  await page.evaluate(() => MoneyTracker.purchaseItems([{ name: "繩索", currency: "銅幣", amount: 1, quantity: 3 }], { free: true }));
  assert.deepEqual((await stacks()).map(row => row[1]), [2, 5, 3], "a purchase is its own tag");
  await page.evaluate(() => Inventory.add([{ itemId: "繩索", quantity: 1 }]));
  assert.deepEqual((await stacks()).map(row => row[1]), [2, 6, 3], "other sources join the largest stack");

  // 下拉裝備：身上數量最少的 -1，身上沒有才找第一個裝有的容器；卸除成為身上的獨立 ×1 標籤。
  await reset([{ uid: "d5", itemId: "匕首", quantity: 5 }, { uid: "d3", itemId: "匕首", quantity: 3 }]);
  await page.locator("#mainHand").selectOption("匕首");
  assert.deepEqual(await stacks(), [["匕首", 5, ""], ["匕首", 2, ""], ["匕首", 1, "mainHand"]], "the dropdown takes one from the smallest carried stack");
  assert.deepEqual(await page.evaluate(() => [Inventory.getEquippableCounts().weapons.get("匕首"), Inventory.getWeight().weight]), [8, 8], "totals and weight still count the equipped item");
  const labels = () => page.locator("#inventory-tags > li").evaluateAll(items => items.map(li => (li.classList.contains("inventory-group-label") ? `#${li.textContent}` : li.querySelector(".inventory-tag").textContent)));
  assert.deepEqual(await labels(), ["#裝備中", "匕首", "#身上", "匕首 ×5", "匕首 ×2"]);
  await page.locator("#offHand").selectOption("匕首");
  assert.deepEqual(await labels(), ["#裝備中", "匕首", "匕首", "#身上", "匕首 ×5", "匕首"], "each hand holds one");
  await page.locator("#offHand").selectOption("");
  await page.locator("#mainHand").selectOption("");
  assert.deepEqual((await stacks()).map(row => [row[1], row[2]]), [[5, ""], [1, ""], [1, ""], [1, ""]], "unequipping leaves separate ×1 tags on the body");
  await page.locator("#mainHand").selectOption("匕首");
  await page.locator("#mainHand").selectOption("");
  assert.equal((await stacks()).length, 4, "swapping back and forth does not add tags");

  // 容器：身上沒有時從第一個裝有的容器拿，數量 1 時那個標籤直接變成裝備；卸除後留在身上。
  await reset([{ uid: "b1", itemId: "背包", quantity: 1 }, { uid: "b2", itemId: "背包", quantity: 1 }, { uid: "d2", itemId: "匕首", quantity: 1, in: "b2" }, { uid: "d1", itemId: "匕首", quantity: 2, in: "b1" }]);
  await page.locator("#mainHand").selectOption("匕首");
  assert.deepEqual([await page.evaluate(() => Inventory.getEntry("d1").quantity), await page.evaluate(() => Inventory.getEntry("d2").in)], [1, "b2"], "the first container holding the item gives it up");
  await page.locator("#mainHand").selectOption("");
  assert.deepEqual((await stacks()).filter(row => row[0] === "匕首").map(row => [row[1], row[2]]).sort(), [[1, ""], [1, "b1"], [1, "b2"]], "the unequipped dagger lands on the body");

  // 從標籤裝備：裝備點的那一堆後視窗關閉；再打開時數量已更新，全部拿完的標籤視窗變成裝備中。
  await reset([{ uid: "d5", itemId: "匕首", quantity: 5 }, { uid: "d3", itemId: "匕首", quantity: 3 }, { uid: "d1", itemId: "匕首", quantity: 1 }]);
  const equipDialog = page.locator('.app-dialog[data-variant="inventory-equip"]');
  await tag("d5").click();
  await item.getByRole("button", { name: "裝備匕首" }).click();
  await equipDialog.getByRole("button", { name: "主手", exact: true }).click();
  await item.waitFor({ state: "detached" });
  assert.deepEqual((await stacks()).map(row => row[1]), [4, 1, 3, 1], "the clicked stack gives up one");
  await tag("d5").click();
  assert.equal(await item.locator(".inventory-stepper__input").inputValue(), "4", "the reopened dialog shows the new quantity");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await tag("d1").click();
  await item.getByRole("button", { name: "裝備匕首" }).click();
  await equipDialog.getByRole("button", { name: "副手", exact: true }).click();
  await item.waitFor({ state: "detached" });
  await tag("d1").click();
  assert.deepEqual([await item.locator(".inventory-holding__row").isHidden(), await item.locator(".inventory-item-meta .inventory-tag__badge").isVisible(), await item.getByRole("button", { name: "拆分匕首" }).count(), await item.getByRole("button", { name: "卸除匕首" }).count()],
    [true, true, 0, 1], "a fully taken tag becomes the equipped tag: no quantity, location or split");
  await item.getByRole("button", { name: "卸除匕首" }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.locator("#offHand").inputValue(), "", "unequipping closes the dialog and clears the slot");
  await tag("d1").click();
  assert.equal(await item.locator(".inventory-holding__row").isVisible(), true, "unequipping brings the quantity row back");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });

  // 護甲與盾牌：同名的另一堆在穿戴時不再顯示「裝備」；刪除裝備中的物品先確認。
  await reset([{ uid: "a2", itemId: "皮甲", quantity: 2 }, { uid: "s1", itemId: "盾牌", quantity: 1 }]);
  await page.locator("#armor").selectOption("皮甲");
  assert.deepEqual(await stacks(), [["皮甲", 1, ""], ["皮甲", 1, "armor"], ["盾牌", 1, ""]]);
  await tag("a2").click();
  assert.equal(await item.getByRole("button", { name: "裝備皮甲" }).count(), 0, "a second suit of the worn armor offers no equip");
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await page.locator("#armor").selectOption("");
  await page.locator("#offHand").selectOption("盾牌");
  assert.equal(await page.evaluate(() => Inventory.getEntry("s1").slot), "offHand", "a shield in the off hand is marked as the off hand");
  await page.locator("#offHand").selectOption("");

  // 舊資料：照下拉規則拿出來，總數不變；沒有物品欄時補上一件；不夠時補足。裝備位置不進存檔與分享，載入後由裝備欄位重新對應。
  const legacy = await page.evaluate(([base]) => {
    const load = (extra) => {
      applyStateObject({ ...base, ...extra });
      return Inventory.entries().map(entry => [entry.quantity, entry.slot || ""]);
    };
    const enough = load({ mainHand: "匕首", __inventory: { version: 1, items: [{ itemId: "匕首", quantity: 2 }] } });
    const none = load({ mainHand: "匕首" });
    const short = load({ mainHand: "匕首", offHand: "匕首", __inventory: { version: 1, items: [{ itemId: "匕首", quantity: 1 }] } });
    const saved = collectStateObject();
    const fieldsInFiles = [...saved.__inventory.items, ...collectShareState().__inventory.items].filter(entry => "slot" in entry).length;
    const accepted = isValidInventoryState(saved.__inventory);
    const labels = () => Inventory.entries().map(entry => JSON.stringify([entry.itemId, entry.quantity, entry.slot || ""])).sort();
    const before = labels();
    applyStateObject(saved);
    const stable = JSON.stringify(before) === JSON.stringify(labels());
    const rejected = isValidInventoryState({ version: 1, items: [{ itemId: "匕首", quantity: 1, slot: "mainHand" }] });
    Inventory.restore({ version: 1, items: [{ itemId: "匕首", quantity: 1, slot: "mainHand" }] });
    const ignored = "slot" in Inventory.entries()[0];
    // 分堆後存檔再載入：裝備的那件拿回同樣的 ×1，其他標籤的數字不變。
    const split = load({ mainHand: "匕首", __inventory: { version: 1, items: [{ itemId: "匕首", quantity: 5 }, { itemId: "匕首", quantity: 3 }] } });
    const reloaded = (applyStateObject(collectStateObject()), Inventory.entries().map(entry => [entry.quantity, entry.slot || ""]));
    return { enough, none, short, fieldsInFiles, accepted, stable, rejected, ignored, split, reloaded };
  }, [blank]);
  assert.deepEqual(legacy, {
    enough: [[1, ""], [1, "mainHand"]], none: [[1, "mainHand"]], short: [[1, "offHand"], [1, "mainHand"]],
    fieldsInFiles: 0, accepted: true, stable: true, rejected: false, ignored: false,
    split: [[5, ""], [2, ""], [1, "mainHand"]], reloaded: [[5, ""], [2, ""], [1, "mainHand"]]
  }, "old data is converted without changing totals; slots stay out of save and share files and come back from the equipment fields");

  // 載入的存檔沒有裝備時，下拉不留上一個角色的「X（不在物品欄）」。
  const leftover = await page.evaluate(([base]) => {
    const withoutEquipment = Object.fromEntries(Object.entries(base).filter(([key]) => !["mainHand", "offHand", "armor"].includes(key)));
    const notInInventory = id => [...document.getElementById(id).options].map(option => option.textContent).filter(text => text.includes("不在物品欄"));
    applyStateObject({ ...base, mainHand: "長劍", armor: "皮甲", __inventory: { version: 1, items: [] } });
    Inventory.restore({ version: 1, items: [] });
    applyStateObject({ ...withoutEquipment, __inventory: { version: 1, items: [] } });
    return ["mainHand", "armor"].flatMap(notInInventory);
  }, [blank]);
  assert.deepEqual(leftover, [], "loading a save without equipment does not keep the previous character's item as a not-in-inventory option");

  // 治療藥水與法術卷軸的詳情是「網站版｜SRD 版」：網站版是舊說明，SRD 版是譯文；裝備清單、物品欄與魔法模式視窗一致。一般商店的價格與重量不變。
  const versions = await page.evaluate(async () => {
    const read = async (box) => {
      await new Promise(resolve => setTimeout(resolve, 0));
      const tabs = [...box.querySelectorAll(".spell-version__tab")].map(tab => tab.textContent);
      const site = box.querySelector(".spell-version__site")?.textContent || "";
      box.querySelector('[data-spell-version="srd"]')?.click();
      await MagicItemCatalog.loadText();
      await new Promise(resolve => setTimeout(resolve, 20));
      return { tabs, site, srd: box.querySelector(".spell-version__srd")?.textContent || "", siteHidden: box.querySelector(".spell-version__site")?.hidden };
    };
    const box = () => document.createElement("div");
    const potion = box();
    MagicItemShop.renderDetail(potion, "potions-of-healing");
    const scroll = box();
    MagicItemShop.renderDetail(scroll, "spell-scroll", { hideSitePrice: true });
    const detail = box();
    renderEquipmentDetailInto(detail, "治療藥水");
    const shopItems = EQUIPMENT_SHOP_ITEMS.filter(item => item.name === "治療藥水" || item.name === "法術卷軸").map(item => [item.name, item.amount, item.currency, item.weight ?? null, item.spellLevel ?? null]);
    return { potion: await read(potion), scroll: await read(scroll), detail: await read(detail), detailTags: detail.querySelector(".equipment-detail-tags")?.textContent, shopItems };
  });
  assert.deepEqual(versions.potion.tabs, ["網站版", "SRD 版"]);
  assert.match(versions.potion.site, /50 金幣.*重量：1\/2 磅.*飲用者恢復 2d4 \+ 2 生命值/su, "the website version of the potion is the old description with its price");
  assert.match(versions.potion.srd, /恢復的生命值/u, "the SRD version is the translation");
  assert.match(versions.scroll.site, /記載一個戲法或 1 環法術.*法術豁免 DC 13.*卷軸會消失/su, "the scroll keeps its old description");
  assert.equal(versions.scroll.site.includes("金幣"), false, "the price stays outside when the caller shows it");
  assert.equal(versions.detail.siteHidden, true, "switching hides the website version");
  assert.equal(versions.detailTags, "50 金幣", "the equipment detail keeps its price line");
  assert.deepEqual(versions.shopItems, [["治療藥水", 50, "金幣", 0.5, null], ["法術卷軸", 30, "金幣", 0, 0], ["法術卷軸", 50, "金幣", 0, 1]], "the normal shop keeps the structured price and weight");

  // 魔法模式的法術卷軸開放到 9 環（六到九環都有網站版），仍寫成舊卷軸的寫法；一般商店維持戲法與 1 環。
  const scrolls = await page.evaluate(() => {
    const normal = [...new Set(EQUIPMENT_SHOP_ITEMS.filter(item => item.name === "法術卷軸").map(item => item.spellLevel))];
    const fifth = SpellCatalog.getAllReferenceSpells().filter(spell => spell.level === 5);
    return { normal, fifthCount: fifth.length, playable: fifth.filter(spell => spell.playable).length };
  });
  assert.deepEqual(scrolls, { normal: [0, 1], fifthCount: 38, playable: 38 }, "the normal shop stays at cantrips and level 1, and all 38 5th-level spells are playable");

  // 魔法款和同名普通款是不同的選項，value 是魔法款自己的名稱；只有魔法款時不列普通選項。重新載入不互換，存檔寫魔法款但物品欄沒有時補上那一件。
  const magicEquip = await page.evaluate(([base]) => {
    const sword = { uid: "plus", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } };
    const plain = { uid: "plain", itemId: "長劍", quantity: 1 };
    const inv = (...items) => ({ __inventory: { version: 1, items } });
    const load = (...items) => applyStateObject({ ...base, ...inv(...items) });
    // 只看物品欄的物品：徒手、臨時武器這類固定選項一律都在，這裡不列。
    const options = id => [...document.getElementById(id).options].filter(option => option.value && !option.disabled && !isFixedHandChoice(option.value))
      .map(option => [option.textContent, option.value]);
    const choose = (id, value) => {
      const select = document.getElementById(id);
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return select.value === value;
    };
    const selection = id => document.getElementById(id).value;
    const slots = () => Inventory.entries().filter(entry => entry.slot).map(entry => [entry.uid, entry.slot]);
    const reload = () => applyStateObject(collectStateObject());
    const result = {};
    load(plain, sword);
    result.both = options("mainHand");
    choose("mainHand", "長劍");
    result.plainSlot = slots();
    reload();
    result.plainReload = [selection("mainHand"), slots(), Inventory.getState().items.find(entry => entry.uid === "plain")];
    choose("mainHand", "長劍+2");
    result.magicSlot = slots();
    result.saved = [collectStateObject().mainHand, Object.keys(Inventory.getState().items.find(entry => entry.uid === "plus")).sort()];
    reload();
    result.magicReload = [selection("mainHand"), slots(), Inventory.entries().length, document.querySelector("#mainHand + span:not([hidden])")?.textContent];
    // 重建下拉（物品欄變動）不會跳回普通款。
    Inventory.add([{ name: "雜物" }]);
    result.rebuilt = selection("mainHand");
    load(sword);
    result.onlyMagic = options("mainHand");
    applyStateObject({ ...base, mainHand: "長劍", ...inv(sword) });
    result.ensureAddsPlain = Inventory.entries().map(entry => [Boolean(entry.magic), entry.source || "", entry.slot || ""]);
    applyStateObject({ ...base, mainHand: "長劍+2", ...inv(sword) });
    result.ensureSkipsMagic = [Inventory.entries().length, slots(), selection("mainHand")];
    applyStateObject({ ...base, mainHand: "長劍+2", ...inv() });
    result.ensureAddsMagic = [Inventory.entries().map(entry => [entry.itemId, entry.magic, entry.source || "", entry.slot || ""]), selection("mainHand"), options("mainHand")];
    // 名稱查表：不依賴物品欄，普通品名查不到魔法款，彈藥不算裝備；定義繼承基本款。
    result.lookup = {
      resolved: MagicItemCatalog.resolveEquipmentName("長劍+2"),
      fixed: getEquipmentBaseName("陽炎劍"),
      plain: [MagicItemCatalog.resolveEquipmentName("長劍"), getEquipmentBaseName("長劍")],
      ammunition: MagicItemCatalog.resolveEquipmentName("箭矢+1"),
      weapon: (({ 名稱, 基本款, 傷害, 精通 }) => [名稱, 基本款, 傷害, 精通])(getWeaponByName("長劍+2")),
      armor: (({ 名稱, 基本款, AC, 分類 }) => [名稱, 基本款, AC, 分類])(getArmorByName("鎖子甲+1")),
      shield: [isShieldItem("盾牌+1"), isShieldItem("長劍+2")]
    };
    // 雙持同名
    load({ uid: "p", itemId: "短劍", quantity: 1 }, { uid: "m", itemId: "短劍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } });
    choose("mainHand", "短劍+1");
    result.offWhenMainMagic = options("offHand").filter(([label]) => label.startsWith("短劍"));
    choose("mainHand", "短劍");
    result.offWhenMainPlain = options("offHand").filter(([label]) => label.startsWith("短劍"));
    // 一筆多件：裝備時拆出一件，下拉仍選著魔法款；兩手都拿得到。
    load({ uid: "s", itemId: "短劍", quantity: 2, magic: { id: "weapon-plus", bonus: 1 } });
    choose("mainHand", "短劍+1");
    result.split = [Inventory.entries().map(entry => [entry.quantity, entry.slot || ""]), selection("mainHand")];
    choose("offHand", "短劍+1");
    result.bothHands = slots().map(([, slot]) => slot).sort();
    // 盾牌的兩個位置：副手是下拉，主手 2 是勾選；只有一種時直接用那一面，兩種以上時勾選下方多一個只列盾牌的下拉，選擇會存檔。
    const plainShield = { uid: "ps", itemId: "盾牌", quantity: 1 };
    const magicShield = { uid: "ms", itemId: "盾牌", quantity: 1, magic: { id: "shield-plus", bonus: 1 } };
    load(plainShield, magicShield);
    result.shieldOptions = options("offHand").filter(([label]) => label.startsWith("盾牌"));
    choose("offHand", "盾牌+1");
    result.offShield = [slots(), document.querySelector("#offHand + span:not([hidden])")?.textContent];
    const alternate = { ...base, offHandAsMain: true };
    applyStateObject({ ...alternate, ...inv(plainShield, magicShield) });
    const toggle = document.getElementById("main2Shield");
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    result.checkboxPlain = slots();
    applyStateObject({ ...alternate, ...inv(magicShield) });
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    result.checkboxMagic = slots();
    applyStateObject(collectStateObject());
    result.checkboxReload = [slots(), Inventory.entries().length];
    const pickShield = document.getElementById("main2ShieldItem");
    const shieldSelect = () => [pickShield.hidden, [...pickShield.options].map(option => option.value), pickShield.value];
    applyStateObject({ ...alternate, ...inv(magicShield) });
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    result.oneKind = shieldSelect()[0];
    const otherShield = { uid: "os", itemId: "盾牌", quantity: 1, magic: { id: "shield-plus", bonus: 2 } };
    applyStateObject({ ...alternate, main2Shield: true, ...inv(plainShield, magicShield) });
    result.twoKinds = [shieldSelect(), slots()];
    pickShield.value = "盾牌+1";
    pickShield.dispatchEvent(new Event("change", { bubbles: true }));
    result.picked = slots();
    const savedShield = collectStateObject();
    result.savedShield = savedShield.main2ShieldItem;
    applyStateObject({ ...base, __inventory: { version: 1, items: [] } });
    applyStateObject(savedShield);
    result.shieldReload = [shieldSelect(), slots()];
    applyStateObject({ ...alternate, main2Shield: true, ...inv(magicShield, otherShield) });
    result.twoMagic = [shieldSelect(), slots()];
    applyStateObject({ ...alternate, main2Shield: true, main2ShieldItem: "盾牌+1", ...inv(plainShield) });
    result.addsNamedShield = [slots().length, Inventory.entries().find(entry => entry.slot === "shield").magic];
    const noField = { ...alternate, main2Shield: true, ...inv(plainShield) };
    delete noField.main2ShieldItem;
    applyStateObject(noField);
    result.legacyShield = [shieldSelect()[0], slots()];
    // 同調：上限、同種第二件、一筆多件；同調中不能合併或拆分，移除後自然消失。
    load({ uid: "r1", quantity: 1, magic: { id: "ring-of-protection" } }, { uid: "r2", quantity: 1, magic: { id: "ring-of-protection" } },
      { uid: "c", quantity: 1, magic: { id: "cloak-of-protection" } }, { uid: "b", quantity: 1, magic: { id: "bracers-of-defense" } },
      { uid: "st", quantity: 1, magic: { id: "stone-of-good-luck" } }, { uid: "st2", quantity: 2, magic: { id: "periapt-of-wound-closure" } }, { uid: "bag", quantity: 1, magic: { id: "bag-of-holding" } });
    result.attune = [Inventory.setAttuned("r1", true), Inventory.setAttuned("r2", true), Inventory.setAttuned("st2", true), Inventory.setAttuned("bag", true), Inventory.setAttuned("c", true), Inventory.setAttuned("b", true), Inventory.setAttuned("st", true), Inventory.getAttunement()];
    result.attunedStack = [Inventory.getMergeTargets("r2").some(entry => entry.uid === "r1"), Inventory.getMergeTargets("r1").length];
    Inventory.remove("r1");
    result.afterRemove = Inventory.getAttunement().count;
    Inventory.update("c", { quantity: 5 });
    result.fixedQuantity = Inventory.getEntry("c").quantity;
    const note = id => {
      const box = document.createElement("div");
      MagicItemShop.renderDetail(box, id);
      return box.querySelector(".magic-item-detail__manual")?.textContent || "";
    };
    // 部分自動計算（吉兆之刃：祈願留到從物品施法）、沒有自動計算（巨人之力藥水）、全部完成（彈藥+N 在第 8 步裝備後自動算，防禦者、雷鳴巨棒與焰舌在第 5 步做成跑團按鈕後也不再提示）。
    result.notes = ["luck-blade", "ammunition-plus", "potion-of-giant-strength", "defender", "thunderous-greatclub", "flame-tongue"].map(note);
    return result;
  }, [blank]);
  assert.deepEqual(magicEquip, {
    both: [["長劍", "長劍"], ["長劍+2（Weapon, +1, +2, or +3）", "長劍+2"]],
    plainSlot: [["plain", "mainHand"]],
    plainReload: ["長劍", [["plain", "mainHand"]], { uid: "plain", quantity: 1, itemId: "長劍" }],
    magicSlot: [["plus", "mainHand"]],
    saved: ["長劍+2", ["itemId", "magic", "quantity", "uid"]],
    magicReload: ["長劍+2", [["plus", "mainHand"]], 2, "長劍+2"],
    rebuilt: "長劍+2",
    onlyMagic: [["長劍+2（Weapon, +1, +2, or +3）", "長劍+2"]],
    ensureAddsPlain: [[true, "", ""], [false, "equipped", "mainHand"]],
    ensureSkipsMagic: [1, [["plus", "mainHand"]], "長劍+2"],
    ensureAddsMagic: [[["長劍", { id: "weapon-plus", bonus: 2 }, "equipped", "mainHand"]], "長劍+2", [["長劍+2（Weapon, +1, +2, or +3）", "長劍+2"]]],
    lookup: {
      resolved: { name: "長劍+2", id: "weapon-plus", selection: { bonus: 2, base: "長劍" }, base: "長劍" },
      fixed: "長劍",
      plain: [null, "長劍"],
      ammunition: null,
      weapon: ["長劍+2", "長劍", "1d8 揮砍", "削弱"],
      armor: ["鎖子甲+1", "鎖子甲", "16", "重甲"],
      shield: [true, false]
    },
    offWhenMainMagic: [["短劍", "短劍"]],
    offWhenMainPlain: [["短劍+1（Weapon, +1, +2, or +3）", "短劍+1"]],
    split: [[[1, ""], [1, "mainHand"]], "短劍+1"],
    bothHands: ["mainHand", "offHand"],
    shieldOptions: [["盾牌", "盾牌"], ["盾牌+1（Shield, +1, +2, or +3）", "盾牌+1"]],
    offShield: [[["ms", "offHand"]], "盾牌+1"],
    checkboxPlain: [["ps", "shield"]],
    checkboxMagic: [["ms", "shield"]],
    checkboxReload: [[["ms", "shield"]], 1],
    oneKind: true,
    twoKinds: [[false, ["盾牌", "盾牌+1"], "盾牌"], [["ps", "shield"]]],
    picked: [["ms", "shield"]],
    savedShield: "盾牌+1",
    shieldReload: [[false, ["盾牌", "盾牌+1"], "盾牌+1"], [["ms", "shield"]]],
    twoMagic: [[false, ["盾牌+1", "盾牌+2"], "盾牌+1"], [["ms", "shield"]]],
    addsNamedShield: [1, { id: "shield-plus", bonus: 1 }],
    legacyShield: [true, [["ps", "shield"]]],
    attune: ["ok", "duplicate", "stack", "unavailable", "ok", "ok", "limit", { count: 3, max: 3, needed: true, over: false }],
    attunedStack: [false, 0],
    afterRemove: 2,
    fixedQuantity: 1,
    // 防禦者的加值轉移已做完，不再提示；雷鳴巨棒的額外傷害會算，力量 20 還沒有。
    notes: ["部分效果會自動計算，其餘請依說明處理", "", "角色卡不會自動套用這項效果，請依說明處理", "", "", ""]
  }, "magic and plain items with the same base stay apart in every equipment path, and attunement follows its limits");

  // 物品欄滿 300 筆又要多開一筆時裝備失敗：下拉改回原本的選擇並提示；×1 的標籤不用多開一筆，照常裝備。
  const fullItems = [{ uid: "d2", itemId: "匕首", quantity: 2 }, ...Array.from({ length: 299 }, (_, index) => ({ name: `雜物${index}`, quantity: 1 }))];
  await reset(fullItems);
  await page.locator("#mainHand").selectOption("匕首");
  await page.waitForFunction(() => document.getElementById("mainHand").value === "", null, { timeout: 2000 });
  assert.deepEqual([await page.evaluate(() => Inventory.entries().length), await page.evaluate(() => Inventory.getEntry("d2").quantity)], [300, 2], "a full inventory refuses the equip and keeps the data");
  assert.match(await page.locator("#app-toast > .app-toast:last-child .app-toast__message").textContent(), /物品欄最多 300 筆，無法裝備/u);
  await reset([{ uid: "d1", itemId: "匕首", quantity: 1 }, ...fullItems.slice(1)]);
  await page.locator("#mainHand").selectOption("匕首");
  assert.equal(await page.evaluate(() => Inventory.getEntry("d1").slot), "mainHand", "a single item needs no new entry");

  // 窄螢幕：拆分視窗與按鈕不超出畫面。
  await reset([{ uid: "kit", itemId: "醫療包", quantity: 3 }]);
  await page.setViewportSize({ width: 360, height: 800 });
  await tag("kit").click();
  await item.getByRole("button", { name: "拆分醫療包" }).click();
  await splitDialog.waitFor();
  assert.equal(await splitDialog.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "split dialog fits at 360px");
  await page.keyboard.press("Escape");
  await splitDialog.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await item.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 1100, height: 850 });
  await reset([]);
}

// 物品視窗的互動列：裝備／卸除（武器選手視窗、換護甲與盾牌確認）、工具檢定、醫療包次數、治療藥水、投擲物。
async function validateInventoryItemActions(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.evaluate(() => {
    applyStateObject({ class: "fighter", level: "5", str: "16", dex: "14", con: "10", hp: "1", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [] } });
    Inventory.add(["長劍", "匕首", "巨劍", "皮甲", "鎖子甲", "盾牌", "盜賊工具", "撬棍", "強酸"].map(itemId => ({ itemId }))
      .concat([{ itemId: "醫療包", quantity: 2 }, { itemId: "治療藥水", quantity: 2 }]));
    DiceRoller.setEnabled(true);
  });
  await page.locator('[aria-controls="tab-equipment"]').click();
  const item = page.locator('.app-dialog[data-variant="inventory-item"]');
  const equipDialog = page.locator('.app-dialog[data-variant="inventory-equip"]');
  const slots = () => page.evaluate(() => ["mainHand", "offHand", "armor"].map(id => document.getElementById(id).value));
  const openItem = async (text) => {
    await page.locator("#inventory-tags .inventory-tag", { hasText: text }).first().click();
    await item.waitFor();
  };
  const closeItem = async () => {
    await page.keyboard.press("Escape");
    await item.waitFor({ state: "detached" });
  };
  // 次數池的 −／＋ 不算互動按鈕（另由 validateMagicItemCharges 檢查）。
  const actionButtons = () => item.locator(".inventory-item-actions button:not(.inventory-stepper__button)").allTextContents();
  const itemClosed = () => item.waitFor({ state: "detached" });
  const lastToast = () => page.waitForFunction(() => document.querySelector("#app-toast > .app-toast:last-child .app-toast__message")?.textContent, null, { timeout: 2000 })
    .then(handle => handle.jsonValue());

  // 武器：選手視窗列出兩手目前的物品；選定後物品視窗關閉，取消時留著。只有一把時換到另一手會先從原本那手卸下。
  await openItem("長劍");
  assert.deepEqual(await actionButtons(), ["裝備"], "an unequipped weapon offers 裝備 only");
  await item.getByRole("button", { name: "裝備長劍" }).click();
  await equipDialog.waitFor();
  assert.deepEqual(await equipDialog.locator(".inventory-hand-status__row").allInnerTexts().then(rows => rows.map(row => row.replace(/\s+/gu, " "))), ["主手 空手", "副手 空手"]);
  await equipDialog.getByRole("button", { name: "取消", exact: true }).click();
  await equipDialog.waitFor({ state: "detached" });
  assert.deepEqual([await item.isVisible(), await slots()], [true, ["", "", ""]], "cancelling the hand picker keeps the item dialog open and changes nothing");
  await item.getByRole("button", { name: "裝備長劍" }).click();
  await equipDialog.getByRole("button", { name: "主手", exact: true }).click();
  await itemClosed();
  assert.deepEqual(await slots(), ["長劍", "", ""]);
  await page.waitForFunction(() => document.activeElement?.closest?.("[data-inventory-uid]")?.textContent.includes("長劍"), null, { timeout: 2000 });
  await openItem("長劍");
  assert.deepEqual([await actionButtons(), await item.locator(".inventory-item-meta .inventory-tag__badge").isVisible()], [["換手", "卸除"], true], "equipped weapons show 換手, 卸除 and the badge");
  await item.getByRole("button", { name: "換手長劍" }).click();
  assert.equal(await equipDialog.getByRole("button", { name: "主手", exact: true }).isDisabled(), true, "the hand already holding it is disabled");
  assert.match(await equipDialog.locator(".inventory-item-note").first().textContent(), /已裝備在主手/u);
  await equipDialog.getByRole("button", { name: "副手", exact: true }).click();
  await itemClosed();
  assert.deepEqual(await slots(), ["", "長劍", ""], "a single weapon moves to the other hand");
  await openItem("長劍");
  await item.getByRole("button", { name: "卸除長劍" }).click();
  await itemClosed();
  assert.deepEqual(await slots(), ["", "", ""]);
  await page.waitForFunction(() => document.activeElement?.closest?.("[data-inventory-uid]")?.textContent.includes("長劍"), null, { timeout: 2000 });
  await openItem("長劍");
  assert.deepEqual(await actionButtons(), ["裝備"]);
  await closeItem();

  // 雙手武器只能裝在主手，副手的物品照裝備頁規則卸下。
  await page.locator("#offHand").selectOption("匕首");
  await openItem("巨劍");
  await item.getByRole("button", { name: "裝備巨劍" }).click();
  assert.equal(await equipDialog.getByRole("button", { name: "副手", exact: true }).isDisabled(), true);
  assert.match(await equipDialog.locator(".inventory-item-note").first().textContent(), /雙手武器只能裝備在主手，副手的匕首會一併卸下/u);
  await equipDialog.getByRole("button", { name: "主手", exact: true }).click();
  await itemClosed();
  assert.deepEqual([(await slots())[0], await page.locator("#offHand").isDisabled()], ["巨劍", true]);

  // 盾牌：主手佔用雙手時只提示，物品視窗留著；副手已有物品時先確認。
  await openItem("盾牌");
  await item.getByRole("button", { name: "裝備盾牌" }).click();
  assert.match(await lastToast(), /主手的巨劍佔用雙手，無法裝備盾牌/u);
  assert.equal(await item.isVisible(), true, "a blocked equip keeps the item dialog open");
  await closeItem();
  await page.locator("#mainHand").selectOption("長劍");
  await page.locator("#offHand").selectOption("匕首");
  await openItem("盾牌");
  await item.getByRole("button", { name: "裝備盾牌" }).click();
  const offConfirm = page.getByRole("alertdialog", { name: "更換副手？" });
  assert.match(await offConfirm.textContent(), /副手目前是匕首/u);
  await offConfirm.getByRole("button", { name: "更換", exact: true }).click();
  await offConfirm.waitFor({ state: "detached" });
  await itemClosed();
  assert.equal((await slots())[1], "盾牌");
  await openItem("盾牌");
  assert.deepEqual(await actionButtons(), ["卸除"], "an equipped shield only offers 卸除");
  await closeItem();

  // 護甲：已穿著其他護甲時先確認；取消時物品視窗留著，更換後關閉。
  await page.locator("#armor").selectOption("皮甲");
  await openItem("鎖子甲");
  await item.getByRole("button", { name: "裝備鎖子甲" }).click();
  const armorConfirm = page.getByRole("alertdialog", { name: "更換護甲？" });
  assert.match(await armorConfirm.textContent(), /目前穿著皮甲，要換成鎖子甲嗎？/u);
  await armorConfirm.getByRole("button", { name: "取消", exact: true }).click();
  await armorConfirm.waitFor({ state: "detached" });
  assert.deepEqual([await item.isVisible(), (await slots())[2]], [true, "皮甲"], "cancelling the swap keeps the item dialog open");
  await item.getByRole("button", { name: "裝備鎖子甲" }).click();
  await armorConfirm.getByRole("button", { name: "更換", exact: true }).click();
  await itemClosed();
  assert.equal((await slots())[2], "鎖子甲");

  // 雙手武器遇到主手 2 持盾：物品視窗先關閉，裝備頁的「卸下盾牌？」確認不疊在關閉的視窗上，繼續後才寫入。
  await page.evaluate(() => {
    const check = (id) => {
      const toggle = document.getElementById(id);
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const select = (id, value) => {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    };
    select("mainHand", "長劍");
    check("offHandAsMain");
    select("offHand", "匕首");
    check("main2Shield");
  });
  assert.equal(await page.locator("#main2Shield").isChecked(), true, "alternate main hand holds a shield");
  await openItem("巨劍");
  await item.getByRole("button", { name: "裝備巨劍" }).click();
  await equipDialog.getByRole("button", { name: "主手", exact: true }).click();
  const shieldConfirm = page.getByRole("alertdialog", { name: "卸下盾牌？" });
  await shieldConfirm.waitFor();
  assert.equal(await item.count(), 0, "the item dialog is gone before the shield confirmation");
  await shieldConfirm.getByRole("button", { name: "繼續", exact: true }).click();
  await shieldConfirm.waitFor({ state: "detached" });
  assert.deepEqual([(await slots())[0], await page.locator("#main2Shield").isChecked(), await page.evaluate(() => document.documentElement.classList.contains("app-dialog-open"))], ["巨劍", false, false], "continuing equips the weapon and removes the shield");
  await page.evaluate(() => {
    const toggle = document.getElementById("offHandAsMain");
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
  });

  // 工具檢定：屬性調整值，熟練時加熟練加值（5 級 +3）；撬棍另標有優勢。擲骰功能關閉時不顯示。
  await page.evaluate(() => { const background = document.getElementById("background"); background.value = "criminal"; background.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.equal(await page.locator("#tool-proficiency-0").inputValue(), "盜賊工具", "the criminal background grants thieves' tools");
  await openItem("盜賊工具");
  assert.deepEqual([await actionButtons(), await item.locator(".inventory-action-tag").textContent()], [["敏捷檢定 +5"], "含熟練加值"]);
  await item.getByRole("button", { name: "擲盜賊工具的敏捷檢定" }).click();
  assert.match(await lastToast(), /^盜賊工具（敏捷檢定）：\d+ \+ 5 = \d+$/u);
  await closeItem();
  await openItem("撬棍");
  assert.deepEqual([await actionButtons(), await item.locator(".inventory-action-tag").textContent()], [["力量檢定 +3"], "未熟練・有優勢"]);
  await closeItem();
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await openItem("盜賊工具");
  assert.equal(await item.locator(".inventory-item-actions").count(), 0, "checks hide while dice rolling is off");
  await closeItem();
  await page.evaluate(() => DiceRoller.setEnabled(true));

  // 醫療包：用掉這件的次數，用完才減數量；剩餘次數跟著存檔、匯入與分享。
  await openItem("醫療包");
  assert.equal(await item.locator(".inventory-action-row__text").textContent(), "這件剩 10/10 次，另有 1 件全新。");
  await item.getByRole("button", { name: "使用 1 次醫療包" }).click();
  assert.equal(await item.locator(".inventory-action-row__text").textContent(), "這件剩 9/10 次，另有 1 件全新。");
  await closeItem();
  const kits = await page.evaluate(() => {
    const kit = () => Inventory.entries().find(entry => entry.itemId === "醫療包");
    const saved = collectStateObject();
    const shared = collectShareState().__inventory.items.find(entry => entry.itemId === "醫療包");
    applyStateObject(saved);
    const restored = kit();
    const accepted = isValidInventoryState({ version: 1, items: [{ itemId: "醫療包", quantity: 1, uses: 3 }] });
    const rejected = isValidInventoryState({ version: 1, items: [{ itemId: "醫療包", quantity: 1, uses: 0 }] });
    Inventory.update(restored.uid, { quantity: 2 });
    Inventory.restore({ version: 1, items: [...Inventory.entries().map(entry => entry.itemId === "醫療包" ? { ...entry, uses: 1 } : entry), { itemId: "繩索", quantity: 1, uses: 4 }] });
    const lastCharge = Inventory.consume(kit().uid, { charge: true });
    return { shared: shared.uses, restored: [restored.quantity, restored.uses], accepted, rejected, lastCharge, after: [kit().quantity, "uses" in kit()],
      ignored: "uses" in Inventory.entries().find(entry => entry.itemId === "繩索") };
  });
  assert.deepEqual(kits, { shared: 9, restored: [2, 9], accepted: true, rejected: false, lastCharge: { removed: false, quantity: 1, uses: 10, emptied: true }, after: [1, false], ignored: false },
    "kit uses survive save/share, import validation checks them, and the last charge uses up one kit");

  // 治療藥水：生命值已滿或未填寫時不減數量；否則擲骰回復生命值並減 1，用完關閉視窗。
  const maxHp = Number(await page.locator("#hp-display").inputValue());
  assert.ok(maxHp >= 25, `fighter level 5 has room to heal (${maxHp})`);
  for (const hp of [String(maxHp), ""]) {
    await page.evaluate(value => { const input = document.getElementById("hp"); input.value = value; input.dispatchEvent(new Event("change", { bubbles: true })); }, hp);
    await openItem("治療藥水");
    await item.getByRole("button", { name: "飲用治療藥水" }).click();
    assert.equal(await lastToast(), "生命值全滿（或未填寫），藥水數量未減少。");
    assert.equal(await page.evaluate(() => Inventory.entries().find(entry => entry.itemId === "治療藥水").quantity), 2, `hp "${hp}" keeps the potion`);
    await closeItem();
  }
  await page.evaluate(() => { const input = document.getElementById("hp"); input.value = "1"; input.dispatchEvent(new Event("change", { bubbles: true })); });
  await openItem("治療藥水");
  await item.getByRole("button", { name: "飲用治療藥水" }).click();
  const healed = Number(await page.locator("#hp").inputValue());
  assert.ok(healed >= 5 && healed <= 11, `2d4+2 heals from 1 HP (${healed})`);
  assert.match(await lastToast(), new RegExp(`^治療藥水：.+ = \\d+，回復 ${healed - 1} 點生命值（HP ${healed}/${maxHp}）。$`, "u"));
  assert.deepEqual([await item.locator(".inventory-stepper__input").inputValue(), await page.evaluate(() => Inventory.entries().find(entry => entry.itemId === "治療藥水").quantity)], ["1", 1],
    "drinking updates the quantity field in place");
  await item.getByRole("button", { name: "飲用治療藥水" }).click();
  await item.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => Inventory.entries().some(entry => entry.itemId === "治療藥水")), false, "the last potion closes the dialog");

  // 投擲物：DC = 8 + 敏捷 + 熟練加值，投擲後減 1 並擲傷害。
  await openItem("強酸");
  assert.equal(await item.locator(".inventory-action-row__text").textContent(), "目標 DC 13 敏捷豁免，失敗受到 2d6 強酸傷害。");
  await item.getByRole("button", { name: "投擲強酸" }).click();
  await item.waitFor({ state: "detached" });
  assert.match(await lastToast(), /^投擲強酸：目標 DC 13 敏捷豁免，豁免失敗受到 \d+ \+ \d+ = \d+ 強酸傷害。強酸已用完。$/u);

  // 跑團模式資源頁的攜帶物品是同一個物品欄，互動相同。
  await page.evaluate(() => {
    Inventory.add([{ itemId: "治療藥水" }]);
    const input = document.getElementById("hp");
    input.value = "1";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("resources");
  });
  await page.locator("#tabletop-resource-tab-inventory").click();
  assert.equal(await page.locator("#tabletop-gear-notes-mount #inventory-tags").isVisible(), true);
  await openItem("治療藥水");
  await item.getByRole("button", { name: "飲用治療藥水" }).click();
  await item.waitFor({ state: "detached" });
  assert.ok(Number(await page.locator("#hp").inputValue()) > 1, "drinking in tabletop mode heals");
  await openItem("匕首");
  await item.getByRole("button", { name: "裝備匕首" }).click();
  await equipDialog.getByRole("button", { name: "主手", exact: true }).click();
  await itemClosed();
  assert.equal((await slots())[0], "匕首", "tabletop equips write back to the sheet selects");
  await page.evaluate(() => TabletopMode.setMode("sheet"));

  // 窄螢幕：互動列與選手視窗不超出畫面。
  await page.setViewportSize({ width: 360, height: 800 });
  await openItem("長劍");
  assert.equal(await item.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "item dialog with actions fits at 360px");
  await item.getByRole("button", { name: "裝備長劍" }).click();
  assert.equal(await equipDialog.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "hand dialog fits at 360px");
  await page.keyboard.press("Escape");
  await equipDialog.waitFor({ state: "detached" });
  await closeItem();
  await page.setViewportSize({ width: 1100, height: 850 });

  // 法術卷軸：職業法術列表或來源法術（戲法也算）才能施法，不符合時反灰寫原因，手動管理不檢查；確認後才用掉卷軸，舊資料依名稱對回法術。
  const scroll = (spellName, quantity = 1, spellId = "") => ({ itemId: "法術卷軸", name: `${spellName}法術卷軸`, quantity, ...(spellId ? { spellId } : {}) });
  const setCharacter = (state, items) => page.evaluate(([state, items]) => {
    applyStateObject({ str: "10", dex: "10", con: "10", int: "10", wis: "14", cha: "10", ...state, __inventory: { version: 1, items: [] } });
    Inventory.add(items);
  }, [state, items]);
  const scrollRow = () => item.locator(".inventory-action-row");
  const castButton = text => item.getByRole("button", { name: `施展${text}法術卷軸` });
  await setCharacter({ class: "fighter", level: "5" }, [scroll("命令術", 1, "command")]);
  await openItem("命令術法術卷軸");
  assert.deepEqual([await castButton("命令術").isDisabled(), await scrollRow().locator(".inventory-action-row__text").textContent()],
    [true, "命令術｜不在你的職業法術列表上，也不是你始終準備的法術。"], "scrolls off the class list are greyed out with the reason");
  await closeItem();
  await setCharacter({ class: "cleric", level: "5" }, [scroll("命令術", 2, "command")]);
  await openItem("命令術法術卷軸");
  assert.deepEqual([await castButton("命令術").isDisabled(), await scrollRow().locator(".inventory-action-row__text").textContent()],
    [false, "命令術｜豁免 DC 13・攻擊 +5，施法後卷軸消失。"]);
  const slotsBefore = await page.evaluate(() => [...document.querySelectorAll("#spellslot1-row input:checked")].length);
  await castButton("命令術").click();
  const confirmCast = page.getByRole("button", { name: "施法", exact: true });
  await confirmCast.waitFor();
  assert.match(await page.locator(".tabletop-cast-overview").textContent(), /消耗1 張卷軸（施法後消失）.*豁免 DC／攻擊豁免 DC 13・攻擊 \+5/u);
  await page.getByRole("button", { name: "取消", exact: true }).last().click();
  await confirmCast.waitFor({ state: "detached" });
  assert.deepEqual([await item.isVisible(), await page.evaluate(() => Inventory.entries()[0].quantity)], [true, 2], "cancelling the cast keeps the scroll");
  await castButton("命令術").click();
  await confirmCast.click();
  await itemClosed();
  assert.equal(await page.evaluate(() => Inventory.entries()[0].quantity), 1, "casting uses up one scroll");
  assert.match(await lastToast(), /^已施放命令術。用掉 1 張卷軸（豁免 DC 13・攻擊 \+5）。/u);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#spellslot1-row input:checked")].length), slotsBefore, "scrolls do not spend spell slots");
  await page.waitForFunction(() => document.activeElement?.closest?.("[data-inventory-uid]")?.textContent.includes("命令術"), null, { timeout: 2000 });

  // 來源法術：職業清單外也能施法；舊資料沒有 spellId，依完整名稱對回法術。
  await setCharacter({ class: "fighter", level: "5", race: "gnome", "gnome-lineage": "forest_gnome" }, [scroll("動物交談"), scroll("次級幻影", 1, "minor-illusion")]);
  await openItem("動物交談法術卷軸");
  assert.deepEqual([await castButton("動物交談").isDisabled(), await scrollRow().locator(".inventory-action-row__text").textContent()],
    [false, "動物交談｜你始終準備這個法術，來自侏儒（森林侏儒）。豁免 DC 13・攻擊 +5，施法後卷軸消失。"], "always-prepared origin spells can be read");
  await closeItem();
  await openItem("次級幻影法術卷軸");
  assert.deepEqual([await castButton("次級幻影").isDisabled(), await scrollRow().locator(".inventory-action-row__text").textContent()],
    [false, "次級幻影｜你已學會這個戲法，來自侏儒（森林侏儒）。豁免 DC 13・攻擊 +5，施法後卷軸消失。"], "known cantrips count");
  await closeItem();

  // 手動管理法術不檢查。
  await setCharacter({ class: "fighter", level: "5" }, [scroll("命令術", 1, "command")]);
  await page.evaluate(() => SpellManagement.setManual(true, { confirm: false }));
  await openItem("命令術法術卷軸");
  assert.deepEqual([await castButton("命令術").isDisabled(), await scrollRow().locator(".inventory-action-row__text").textContent()],
    [false, "命令術｜手動管理法術，請自行確認能否使用。豁免 DC 13・攻擊 +5，施法後卷軸消失。"], "manual spell management is not blocked");
  await closeItem();
  // 豁免 DC 與攻擊加值依環階，能施法時只有「施法」。六到九環有網站版後，物品欄裡的六環卷軸也能施法（卷軸不用法術位）；
  // 只有 SRD 版的法術不能施法、只有「使用」，見 validateReferenceOnlySpells。
  await page.evaluate(items => Inventory.add(items), [scroll("火球術", 1, "fireball"), scroll("連鎖閃電", 1, "chain-lightning")]);
  await openItem("火球術法術卷軸");
  assert.match(await scrollRow().first().locator(".inventory-action-row__text").textContent(), /豁免 DC 15・攻擊 \+7/u, "a 3rd-level scroll uses its own numbers");
  assert.equal(await item.getByRole("button", { name: "使用火球術法術卷軸" }).count(), 0, "a castable scroll has no separate use button");
  assert.equal(await item.locator(".spell-version__tab").count(), 0, "a 3rd-level scroll in the inventory shows only the SRD version");
  await closeItem();
  await openItem("連鎖閃電法術卷軸");
  assert.equal(await castButton("連鎖閃電").isDisabled(), false, "a 6th-level scroll can be cast");
  assert.match(await scrollRow().first().locator(".inventory-action-row__text").textContent(), /^連鎖閃電｜.*豁免 DC 17・攻擊 \+9/u, "a 6th-level scroll uses its own numbers");
  assert.equal(await item.getByRole("button", { name: "使用連鎖閃電法術卷軸" }).count(), 0, "a castable 6th-level scroll has no separate use button");
  await closeItem();
  await page.evaluate(() => SpellManagement.setManual(false, { confirm: false }));

  // 妙手 13 級「物盡其用」：任何法術卷軸都能施法，以智力作為施法屬性；2 環以上提示先通過智力（奧祕）檢定 DC 10＋環階，
  // 保留手動判定，12 級還不行。
  await setCharacter({ class: "rogue", subclass: "thief", level: "12", int: "16" }, [scroll("命令術", 1, "command"), scroll("火球術", 1, "fireball")]);
  await openItem("火球術法術卷軸");
  assert.equal(await castButton("火球術").isDisabled(), true, "a level 12 thief cannot read any scroll yet");
  await closeItem();
  await page.evaluate(() => { const field = document.getElementById("level"); field.value = "13"; field.dispatchEvent(new Event("change", { bubbles: true })); });
  await openItem("命令術法術卷軸");
  assert.deepEqual([await castButton("命令術").isDisabled(), await scrollRow().locator(".inventory-action-row__text").textContent()],
    [false, "命令術｜物盡其用：可使用任何法術卷軸，以智力作為施法屬性。戲法與 1 環法術可以直接施放。豁免 DC 13・攻擊 +5，施法後卷軸消失。"],
    "Use Magic Device reads any scroll; level 1 spells need no check");
  await closeItem();
  await openItem("火球術法術卷軸");
  assert.deepEqual([await castButton("火球術").isDisabled(), await scrollRow().first().locator(".inventory-action-row__text").textContent()],
    [false, "火球術｜物盡其用：可使用任何法術卷軸，以智力作為施法屬性。先通過智力（奧祕）檢定 DC 13，失敗時卷軸瓦解。豁免 DC 15・攻擊 +7，施法後卷軸消失。"],
    "higher-level scrolls hint the Arcana check");
  await castButton("火球術").click();
  await confirmCast.waitFor();
  assert.match(await page.locator(".tabletop-cast-summary").textContent(), /物盡其用以智力作為施法屬性；先通過智力（奧祕）檢定 DC 13，失敗時卷軸瓦解/u, "the cast dialog repeats the check as a hint");
  assert.equal(await confirmCast.isEnabled(), true, "the check does not block casting");
  await page.getByRole("button", { name: "取消", exact: true }).last().click();
  await confirmCast.waitFor({ state: "detached" });
  await closeItem();

  // 攻擊用卷軸的 +5，治療加的調整值用角色卡的；毒藥只留塗抹；文字清單的卷軸與目錄同款、手打的自訂物品沒有施法。
  const rolls = await page.evaluate(() => {
    const build = spellId => TabletopSpells.logic.buildRollEntries({ spellId, spell: SpellCatalog.getSpell(spellId), sourceKey: "test", spellClass: "" },
      { method: "scroll", effectiveLevel: SpellCatalog.getSpell(spellId).level, damageType: "", scroll: { saveDc: 13, attackBonus: 5 } }).map(roll => roll.expression);
    applyStateObject({ class: "cleric", level: "5", wis: "14", __inventory: { version: 1, items: [] } });
    document.getElementById("spell-adjustment").value = "+3";
    const result = { attack: build("guiding-bolt")[0], heal: build("cure-wounds")[0] };
    // 物盡其用：施法屬性用智力（18 → +4），不看角色卡的施法調整值。
    applyStateObject({ class: "rogue", subclass: "thief", level: "13", int: "18", __inventory: { version: 1, items: [] } });
    document.getElementById("spell-adjustment").value = "+1";
    result.intHeal = TabletopSpells.logic.buildRollEntries({ spellId: "cure-wounds", spell: SpellCatalog.getSpell("cure-wounds"), sourceKey: "test", spellClass: "" },
      { method: "scroll", effectiveLevel: 1, damageType: "", scroll: { saveDc: 13, attackBonus: 5, ability: "int", checkDc: 0 } })[0].expression;
    return result;
  });
  assert.deepEqual(rolls, { attack: "1d20+5", heal: "2d8+3", intHeal: "2d8+4" }, "scrolls fix the attack bonus and keep the sheet's spellcasting modifier; Use Magic Device uses Intelligence");
  await page.evaluate(() => Inventory.add([{ itemId: "基礎毒藥" }, { name: "假法術卷軸" }, { text: "命令術法術卷軸" }]));
  await openItem("基礎毒藥");
  assert.deepEqual(await actionButtons(), ["塗抹"], "the poison has no separate damage button");
  await closeItem();
  assert.deepEqual(await page.evaluate(() => Inventory.entries().filter(entry => entry.name?.endsWith("法術卷軸")).map(entry => [entry.name, entry.itemId || "", Inventory.getScrollSpellId(entry)])),
    [["假法術卷軸", "", ""], ["命令術法術卷軸", "法術卷軸", "command"]]);
  await page.evaluate(() => DiceRoller.setEnabled(false));

  // 穿戴類魔法物品：「裝備」從一筆多件拆出一件穿上（視窗關閉，標籤到「裝備中」）；卸下保留同調；開始同調時自動穿上。
  // 手持類（魔杖）照武器的選手視窗放進主手或副手；可以穿戴也可以手持的符具分成「手持」「穿戴」兩顆按鈕。
  // 以啟用自動計算的角色建立基準。未同調的戒指不會改變有效屬性，也不應靠裝備事件補算初始值。
  const keyStatsWasOn = await page.evaluate(() => document.getElementById("auto-calculate-key-stats-toggle").checked);
  await page.evaluate(() => applyStateObject({ class: "wizard", level: "5", int: "16", dex: "14", mainHand: "", offHand: "", armor: "", "spellcasting-ability": "int",
    __autoCalculatedChecks: true, "auto-calculate-key-stats-toggle": true, __inventory: { version: 1, items: [
    { uid: "rings", quantity: 2, magic: { id: "ring-of-protection" } },
    { uid: "cloak", quantity: 1, magic: { id: "cloak-of-protection" } },
    { uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-the-war-mage-plus", bonus: 1 } },
    { uid: "talisman", quantity: 1, magic: { id: "talisman-of-pure-good" } }
  ] } }));
  const group = name => page.evaluate(groupName => [...document.querySelectorAll(`[data-inventory-group="${groupName}"] .inventory-tag`)].map(tag => tag.dataset.inventoryUid), name);
  const numbers = () => page.evaluate(() => ["ac-display", "spell-attack-bonus"].map(id => document.getElementById(id).value));
  const openUid = async (uid) => {
    await page.locator(`[data-inventory-uid="${uid}"]`).click();
    await item.waitFor();
  };
  assert.deepEqual(await numbers(), ["12", "+6"], "the wizard starts with calculated AC and spell attack");
  await openUid("rings");
  assert.deepEqual(await actionButtons(), ["裝備", "開始同調"]);
  await item.getByRole("button", { name: "穿上防護戒指" }).click();
  await itemClosed();
  const wornRing = await page.evaluate(() => Inventory.entries().find(entry => entry.worn).uid);
  assert.deepEqual([await group("equipped"), await page.evaluate(() => Inventory.getEntry("rings").quantity)], [[wornRing], 1], "wearing one ring of a pair splits it into the equipped group");
  assert.deepEqual(await numbers(), ["12", "+6"], "an unattuned ring does nothing yet");
  await openUid(wornRing);
  assert.deepEqual([await actionButtons(), await item.locator(".inventory-item-meta .inventory-tag__badge").isVisible(), await item.locator(".inventory-holding__row").isVisible()],
    [["卸下", "開始同調"], true, false], "a worn ring shows 卸下, the equipped badge and no quantity row");
  await item.getByRole("button", { name: "切換防護戒指的同調" }).click();
  await page.waitForFunction(() => document.getElementById("ac-display").value === "13", null, { timeout: 2000 });
  assert.deepEqual([await actionButtons(), await numbers()], [["卸下", "結束同調"], ["13", "+6"]], "a worn, attuned ring adds AC");
  await item.getByRole("button", { name: "卸下防護戒指" }).click();
  await page.waitForFunction(() => document.getElementById("ac-display").value === "12", null, { timeout: 2000 });
  assert.deepEqual([await actionButtons(), await page.evaluate(uid => Inventory.getEntry(uid).attuned, wornRing)], [["裝備", "結束同調"], true], "taking the ring off keeps attunement");
  assert.equal(await item.locator(".inventory-item-actions .inventory-action-row__text").textContent(), "需要穿戴才會生效。");
  await closeItem();
  assert.deepEqual(await group("equipped"), [], "a ring taken off leaves the equipped group");
  await openUid("cloak");
  await item.getByRole("button", { name: "切換防護斗篷的同調" }).click();
  await page.waitForFunction(() => document.getElementById("ac-display").value === "13", null, { timeout: 2000 });
  assert.deepEqual([await actionButtons(), await page.evaluate(() => Inventory.getEntry("cloak").worn)], [["卸下", "結束同調"], true], "attuning a cloak puts it on");
  await closeItem();
  await openUid("wand");
  assert.deepEqual(await actionButtons(), ["裝備", "結束同調"], "a wand is equipped like a weapon");
  await item.getByRole("button", { name: "裝備戰法魔杖+1" }).click();
  await equipDialog.getByRole("button", { name: "主手", exact: true }).click();
  await itemClosed();
  assert.deepEqual([await slots(), (await numbers())[1], await page.inputValue("#atk-main-name")], [["戰法魔杖+1", "", ""], "+7", ""], "a wand in the main hand raises spell attacks without an attack row");
  await openUid("talisman");
  assert.deepEqual(await actionButtons(), ["手持", "穿戴", "開始同調"], "a talisman can be held or worn");
  await item.getByRole("button", { name: "穿上純善符具" }).click();
  await page.waitForFunction(() => Inventory.getEntry("talisman").worn === true, null, { timeout: 2000 });
  assert.deepEqual(await actionButtons(), ["卸下", "開始同調"], "a worn talisman cannot be put in a hand");
  assert.equal(await page.locator("#offHand option", { hasText: "純善符具" }).count(), 0, "a worn talisman is not offered to the hands");
  await closeItem();
  // 窄螢幕：穿戴與同調兩顆按鈕不超出視窗。
  await page.setViewportSize({ width: 375, height: 800 });
  await openUid("rings");
  assert.equal(await item.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "the wear row fits at 375px");
  await closeItem();
  await page.setViewportSize({ width: 1100, height: 850 });

  // 同調視窗（裝備頁的「同調 N/3」）：三格下拉只列需同調的物品，選了立刻生效並列出數字變化；同一種已在別格不能選，
  // 一筆多件選了拆一件，限定條件只提示。物品欄沒有需同調物品或純文字管理時按鈕隱藏。
  await page.evaluate(() => applyStateObject({ class: "wizard", level: "5", str: "10", int: "16", dex: "14", con: "12", mainHand: "", offHand: "", armor: "", "spellcasting-ability": "int",
    __autoCalculatedChecks: true, "auto-calculate-key-stats-toggle": true, __inventory: { version: 1, items: [
    { uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-giant-strength", giant: "hill" } },
    { uid: "headband", quantity: 1, magic: { id: "headband-of-intellect" } },
    { uid: "stones", quantity: 2, magic: { id: "ioun-stone", kind: "intellect" } },
    { uid: "robe", quantity: 1, magic: { id: "robe-of-the-archmagi" } },
    { uid: "rope", name: "繩子", quantity: 1 }
  ] } }));
  await page.evaluate(() => showTab("equipment"));
  const attuneButton = page.locator("#attunement-open");
  const attuneDialog = page.locator('.app-dialog[data-variant="attunement"]');
  const attuneSelects = attuneDialog.locator(".attunement-slot__select");
  assert.deepEqual([await attuneButton.isVisible(), await attuneButton.textContent(), await page.evaluate(() => [...document.querySelector(".equipment-loadout-heading").children].map(child => child.id || child.tagName))],
    [true, "同調 1/3", ["H3", "P", "attunement-open"]], "the attunement button sits at the end of the equipment heading");
  await attuneButton.click();
  await attuneDialog.waitFor();
  const optionTexts = index => attuneSelects.nth(index).evaluate(select => [...select.options].map(option => `${option.textContent}${option.disabled ? "×" : ""}`));
  assert.deepEqual([await attuneSelects.count(), await attuneSelects.evaluateAll(selects => selects.map(select => select.value)), await optionTexts(1)],
    [3, ["belt", "", ""], ["— 不同調 —", "巨人之力腰帶（山丘）（已在第 1 格）×", "智力頭帶", "艾恩石（智識） ×2（選了拆一件）", "大法師法袍"]], "only items that need attunement are listed; one already in another slot is disabled");
  await attuneSelects.nth(1).selectOption("headband");
  assert.deepEqual([await attuneButton.textContent(), await page.evaluate(() => [Inventory.getEntry("headband").attuned, Inventory.getEntry("headband").worn]), await attuneDialog.locator(".attunement-changes").textContent()],
    ["同調 2/3", [true, true], "這次的變化：智力 16 → 19、法術豁免 DC 14 → 15、法術攻擊 +6 → +7"], "choosing an item attunes and wears it at once and lists what changed");
  await attuneSelects.nth(2).selectOption("stones");
  const stoneUid = await page.evaluate(() => Inventory.entries().find(entry => entry.magic?.id === "ioun-stone" && entry.attuned)?.uid);
  assert.deepEqual([await page.evaluate(() => Inventory.getEntry("stones").quantity), Boolean(stoneUid) && stoneUid !== "stones", await attuneSelects.nth(2).inputValue() === stoneUid, await optionTexts(1).then(list => list.includes("艾恩石（智識）（已在第 3 格）×"))],
    [1, true, true, true], "choosing one of a stack splits off one to attune");
  assert.equal(await attuneDialog.locator(".attunement-changes").textContent(), "這次的變化：智力 16 → 19、法術豁免 DC 14 → 15、法術攻擊 +6 → +7", "a capped +2 stone (18) does not beat the headband (19)");
  await attuneSelects.nth(2).selectOption("robe");
  assert.deepEqual([await page.evaluate(uid => Boolean(Inventory.getEntry(uid).attuned), stoneUid), await attuneDialog.locator(".attunement-slot__note").allTextContents()],
    [false, ["需由術士、契術師或法師同調，請自行確認。"]], "switching a slot ends the old attunement; restrictions are only hints");
  await attuneSelects.nth(0).selectOption("");
  assert.deepEqual([await attuneButton.textContent(), await page.evaluate(() => [Boolean(Inventory.getEntry("belt").attuned), Inventory.getEntry("belt").worn]), (await attuneDialog.locator(".attunement-changes").textContent()).startsWith("這次的變化：力量 21 → 10")],
    ["同調 2/3", [false, true], true], "clearing a slot ends attunement and keeps the item worn");
  await page.setViewportSize({ width: 375, height: 800 });
  assert.equal(await attuneDialog.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "the attunement dialog fits at 375px");
  await attuneDialog.getByRole("button", { name: "完成" }).click();
  await page.setViewportSize({ width: 1100, height: 850 });
  // 妙手 13 級「物盡其用」：同調上限 4 件，12 級與其他職業 3 件；降級後多出來的同調保留，按鈕與視窗標示超過上限，
  // 視窗列出全部並提示玩家自己結束，結束一件後多出的格子收掉。
  const setLevel = level => page.evaluate(value => { const field = document.getElementById("level"); field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); }, level);
  await page.evaluate(() => applyStateObject({ class: "rogue", subclass: "thief", level: "13", mainHand: "", offHand: "", armor: "", __inventory: { version: 1, items: [
    { uid: "ring", quantity: 1, magic: { id: "ring-of-protection" } }, { uid: "cloak", quantity: 1, magic: { id: "cloak-of-protection" } },
    { uid: "bracers", quantity: 1, magic: { id: "bracers-of-defense" } }, { uid: "stone", quantity: 1, magic: { id: "stone-of-good-luck" } },
    { uid: "periapt", quantity: 1, magic: { id: "periapt-of-wound-closure" } }
  ] } }));
  assert.deepEqual(await page.evaluate(() => ["ring", "cloak", "bracers", "stone", "periapt"].map(uid => Inventory.setAttuned(uid, true))),
    ["ok", "ok", "ok", "ok", "limit"], "a level 13 thief attunes up to four items");
  const overState = () => page.evaluate(() => [document.getElementById("attunement-open").textContent, document.getElementById("attunement-open").classList.contains("is-over-limit"),
    Inventory.entries().filter(entry => entry.attuned).length]);
  assert.deepEqual(await overState(), ["同調 4/4", false, 4]);
  await setLevel("12");
  assert.deepEqual([await overState(), await page.evaluate(() => Inventory.setAttuned("periapt", true))], [["同調 4/3", true, 4], "limit"],
    "dropping to level 12 keeps all four attunements, flags the excess and blocks new ones");
  await attuneButton.click();
  await attuneDialog.waitFor();
  const overNote = attuneDialog.locator(".attunement-over");
  assert.deepEqual([await attuneSelects.count(), await overNote.isVisible(), await overNote.textContent()],
    [4, true, "目前已同調 4 件，超過上限 3 件。請先結束同調，騰出空位後才能新增。"], "the dialog lists every attunement and asks the player to end the excess");
  await attuneSelects.nth(1).selectOption("");
  assert.deepEqual([await attuneSelects.count(), await overNote.isVisible(), await attuneSelects.evaluateAll(selects => selects.map(select => select.value)), await overState()],
    [3, false, ["ring", "stone", "bracers"], ["同調 3/3", false, 3]], "ending one attunement removes the extra slot and the warning");
  await attuneDialog.getByRole("button", { name: "完成" }).click();
  await page.evaluate(() => applyStateObject({ class: "fighter", level: "20", __inventory: Inventory.getState() }));
  assert.equal(await page.evaluate(() => Inventory.getAttunement().max), 3, "other classes keep three attunement slots at level 20");
  await page.evaluate(() => Inventory.restore({ version: 1, items: [{ uid: "rope", name: "繩子", quantity: 1 }] }));
  assert.equal(await attuneButton.isVisible(), false, "no item needing attunement hides the button");
  await page.evaluate(() => Inventory.restore({ version: 1, textOnly: true, items: [] }));
  assert.equal(await attuneButton.isVisible(), false, "text-only inventory hides the button");
  await page.evaluate(() => Inventory.restore({ version: 1, items: [] }));
  await page.evaluate(on => { document.getElementById("auto-calculate-key-stats-toggle").checked = on; }, keyStatsWasOn);
}

// Free checkout and paid checkout with enough money ask first; returns the confirmation's text.
async function confirmShopCheckout(page, label = "結帳") {
  const prompt = page.locator('.app-dialog[data-variant="equipment-shop-confirm"]');
  await prompt.waitFor();
  const text = (await prompt.locator(".app-dialog__body").innerText()).replace(/\n+/gu, "\n").trim();
  await prompt.getByRole("button", { name: label, exact: true }).click();
  return text;
}

async function emptyCartAndCloseShop(page) {
  const shop = page.locator('.app-dialog[data-variant="equipment-shop"]');
  const cartDialog = page.locator('.app-dialog[data-variant="equipment-shop-cart"]');
  await shop.locator(".equipment-shop__cart-button").click();
  await cartDialog.getByRole("button", { name: "清空購物清單", exact: true }).click();
  await page.getByRole("alertdialog", { name: "清空購物清單？" }).getByRole("button", { name: "清空購物清單", exact: true }).click();
  await page.keyboard.press("Escape");
  assert.equal(await cartDialog.count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await shop.count(), 0);
}

const shopCategoryText = locator => locator.innerText().then(text => text.replace(/\s+/gu, ""));
const shopSectionTitles = shop => shop.locator(".equipment-shop__section-title").allTextContents();
const shopItemNames = shop => shop.locator(".equipment-shop__detail").allTextContents();
// Each section lines prices up in one right-aligned column, one character past its longest name.
const shopColumnsAligned = (root, listSelector, nameSelector, priceSelector) => root.locator(listSelector).evaluateAll((lists, [nameSelector, priceSelector]) => lists
  .filter(list => list.querySelector(priceSelector))
  .every(list => {
    const names = [...list.querySelectorAll(nameSelector)].map(element => element.getBoundingClientRect());
    const prices = [...list.querySelectorAll(priceSelector)].map(element => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left + parseFloat(getComputedStyle(element).paddingLeft), right: rect.right };
    });
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const nameRight = Math.max(...names.map(rect => rect.right));
    return prices.every(rect => Math.abs(rect.right - prices[0].right) < 1)
      && Math.abs(Math.min(...prices.map(rect => rect.left)) - nameRight - rem) < 2;
  }), [nameSelector, priceSelector]);

// Reference names only open details; buying goes through the shop's cart and one checkout.
async function validateEquipmentShop(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.locator('[aria-controls="tab-equipment"]').click();
  const catalog = await page.evaluate(() => {
    const items = window.EQUIPMENT_SHOP_ITEMS;
    const find = (name, variant = "") => items.find(item => item.name === name && item.variant === variant);
    return {
      scroll: items.filter(item => item.name === "法術卷軸").map(item => [item.variant, item.amount, item.spellLevel]),
      frozen: Object.isFrozen(items) && items.every(Object.isFrozen),
      backpack: [find("背包")?.amount, find("背包")?.currency, find("背包")?.copper, find("背包")?.weight],
      shields: items.filter(item => item.name === "盾牌").length,
      groups: [find("水晶")?.group, find("骰子")?.group, find("箭矢")?.category, find("探索套組")?.category, find("長笛")?.group],
      bundles: ["箭矢", "弩矢", "子彈，火器", "彈丸，投石索", "針", "箭袋"].map(name => find(name)?.bundle ?? 0),
      unweighed: items.filter(item => !Number.isFinite(item.weight)).map(item => item.key),
      weights: [find("飛鏢"), find("投石索"), find("風笛"), find("骰子"), find("弩矢"), find("鏡子"), find("藝人套組"), find("水袋"), find("法術卷軸", "1 環")]
        .map(item => item?.weight),
      storage: (() => {
        const table = [...document.querySelectorAll("#equipment-notes-section table")].find(candidate => candidate.querySelector("th")?.textContent === "類型");
        return [...(table?.querySelectorAll("tbody td:nth-child(3)") || [])].map(cell => cell.textContent);
      })(),
      links: document.querySelectorAll("#equipment-notes-section .equipment-item-link").length
    };
  });
  assert.deepEqual(catalog.scroll, [["戲法", 30, 0], ["1 環", 50, 1]], "spell scroll prices split by level");
  assert.equal(catalog.frozen, true, "shop items and their array are immutable");
  assert.deepEqual(catalog.backpack, [2, "金幣", 200, 5]);
  assert.equal(catalog.shields, 1, "shield is listed once");
  assert.deepEqual(catalog.groups, ["奧術法器", "賭具", "ammo", "pack", "樂器"]);
  assert.deepEqual(catalog.bundles, [20, 20, 10, 20, 50, 0], "ammunition bundle sizes use the catalog");
  assert.deepEqual(catalog.storage, ["箭袋", "弩矢匣", "小包", "小包", "小包"], "ammunition storage names match purchasable items");
  assert.deepEqual(catalog.unweighed, [], "every shop item has a numeric weight");
  assert.deepEqual(catalog.weights, [0.25, 0, 6, 0, 1.5, 0.5, 58.5, 5, 0], "weights cover fractions, variants, bundles and zero");
  assert.equal(catalog.links, 189, "every priced or multi-variant name links to details");

  const detail = page.locator("#equipment-detail-modal");
  const reference = page.locator("#equipment-notes-section > details");
  if (!(await reference.evaluate(node => node.open))) await reference.locator(":scope > summary").click();
  const gear = reference.locator("summary", { hasText: /^冒險用品$/u });
  if (!(await gear.evaluate(node => node.parentElement.open))) await gear.click();
  const acidLink = page.locator("#equipment-notes-section .equipment-item-link", { hasText: /^強酸$/u });
  await acidLink.click();
  assert.equal(await page.locator("#equipment-detail-title").textContent(), "強酸", "reference names open details");
  await page.keyboard.press("Escape");
  assert.equal(await acidLink.evaluate(el => el === document.activeElement), true);

  await page.evaluate(() => {
    ["pp", "gp", "sp", "cp"].forEach(id => { document.getElementById(`money-balance-${id}`).value = id === "gp" ? "10" : "0"; });
    document.getElementById("money-balance-gp").dispatchEvent(new Event("change"));
    document.getElementById("gear-notes").value = "自由備註";
    Inventory.restore({ version: 1, items: [{ uid: "rope", itemId: "繩索", quantity: 1 }] });
  });
  const shopButton = page.locator("#equipment-shop-open");
  // 商店 and 自訂物品 share the row under the carried-items notes; the money row sits above the items.
  assert.deepEqual(await page.evaluate(() => {
    const button = document.getElementById("equipment-shop-open");
    const add = document.getElementById("inventory-add");
    const actions = document.getElementById("inventory-actions");
    const notes = document.getElementById("gear-notes-field");
    const money = document.querySelector(".money-section");
    const [shopBox, addBox] = [button, add].map(node => node.getBoundingClientRect());
    return {
      text: button.textContent.trim(),
      icon: Boolean(button.querySelector("svg")),
      afterNotes: notes.nextElementSibling === actions && actions.firstElementChild === button && actions.lastElementChild === add,
      sideBySide: Math.abs(shopBox.top - addBox.top) < 1 && Math.abs(shopBox.width - addBox.width) < 2,
      primary: getComputedStyle(button).backgroundColor !== getComputedStyle(add).backgroundColor,
      moneyAbove: money.getBoundingClientRect().bottom <= document.getElementById("inventory-panel").getBoundingClientRect().top && !money.contains(button),
      oldEntries: document.querySelectorAll(".money-section [data-equipment-shop-open], #equipment-notes-section [data-equipment-shop-open]").length
    };
  }), { text: "商店", icon: true, afterNotes: true, sideBySide: true, primary: true, moneyAbove: true, oldEntries: 0 }, "shop and custom item buttons under carried items");
  assert.equal(await page.locator("#equipment-notes-section").innerText().then(text => text.includes("購買請使用商店")), false, "reference list hint removed");
  const shop = page.locator('.app-dialog[data-variant="equipment-shop"]');
  const cartDialog = page.locator('.app-dialog[data-variant="equipment-shop-cart"]');
  const cartButton = shop.locator(".equipment-shop__cart-button");
  const badge = shop.locator(".equipment-shop__badge");
  const cartNames = () => cartDialog.locator(".equipment-shop__cart-name").allTextContents();
  await shopButton.click();
  assert.equal(await shop.locator(".equipment-shop__category-toggle").evaluate(el => el === document.activeElement), true, "shop focuses the category button, not search, so phones keep the keyboard closed");
  assert.equal(await shop.locator(".equipment-shop__balance").textContent(), "目前財產：1 白金幣", "balance sits under the title");
  assert.equal(await shop.getByRole("button", { name: "關閉", exact: true }).count(), 0, "the corner close button replaces the footer close");
  assert.deepEqual(await shop.locator(".equipment-shop__header-actions button").evaluateAll(buttons => buttons.map(button => button.classList[button.classList.length - 1])),
    ["equipment-shop__magic-toggle", "equipment-shop__cart-button", "app-dialog__close"], "the default header shows the magic toggle, cart and close buttons in order");
  assert.equal(await badge.isHidden(), true, "empty cart hides the badge");

  // The category button keeps the chosen filter after collapsing.
  const toggle = shop.locator(".equipment-shop__category-toggle");
  const categories = shop.locator(".equipment-shop__categories");
  const chooseCategory = async name => {
    await toggle.click();
    await categories.getByRole("button", { name, exact: true }).click();
    await toggle.click();
    await categories.waitFor({ state: "hidden" });
  };
  assert.equal(await shopCategoryText(toggle), "類別▾");
  assert.equal(await categories.isHidden(), true, "categories start collapsed");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.deepEqual(await categories.locator("button").allTextContents(),
    ["全部", "武器", "護甲", "工具", "冒險用品", "照明", "容器", "服裝", "彈藥", "法器", "藥水卷軸", "套組"]);
  await categories.getByRole("button", { name: "武器", exact: true }).click();
  assert.equal((await shopSectionTitles(shop)).join(), "簡易武器,軍用武器");
  await toggle.click();
  await categories.waitFor({ state: "hidden" });
  assert.equal(await shopCategoryText(toggle), "武器▾", "collapsed button names the active filter");
  assert.equal(await toggle.evaluate(el => el.classList.contains("is-filtered")), true);
  assert.equal((await shopSectionTitles(shop)).join(), "簡易武器,軍用武器", "collapsing keeps the filter");
  assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
  const searchBox = await shop.locator(".equipment-shop__search").boundingBox();
  const toggleBox = await toggle.boundingBox();
  assert.ok(Math.abs(searchBox.y + searchBox.height / 2 - (toggleBox.y + toggleBox.height / 2)) < 2 && toggleBox.x > searchBox.x, "search and category share one row");

  // Curated categories list items in the agreed order; shared items appear in each category.
  for (const [category, names] of [
    ["照明", ["火把", "蠟燭", "油燈", "附蓋提燈", "牛眼提燈", "油", "火絨盒"]],
    ["容器", ["背包", "小包", "麻袋", "籃子", "箱子", "木桶", "手提桶", "鐵鍋", "壺", "水袋", "玻璃瓶", "扁瓶", "藥瓶", "地圖或捲軸盒"]],
    ["服裝", ["旅行者服裝", "高檔服裝", "戲服", "祭袍"]],
    ["彈藥", ["箭矢 (20)", "箭袋", "弩矢 (20)", "弩矢匣", "子彈，火器 (10)", "彈丸，投石索 (20)", "針 (50)", "小包"]],
    ["藥水卷軸", ["法術卷軸", "治療藥水"]]
  ]) {
    await chooseCategory(category);
    assert.deepEqual(await shopItemNames(shop), names, `${category}: items and order`);
    assert.deepEqual(await shopSectionTitles(shop), [category]);
  }
  // Ungrouped tools lead their section so none sits under the gaming set or instrument heading.
  await chooseCategory("工具");
  assert.deepEqual(await shop.locator(".equipment-shop__section").nth(1).locator(".equipment-shop__group, .equipment-shop__detail").allTextContents(),
    ["易容工具", "文書偽造工具", "草藥工具", "領航員工具", "製毒師工具", "盜賊工具", "賭具", "骰子", "龍棋", "紙牌", "三龍牌",
      "樂器", "風笛", "鼓", "揚琴", "長笛", "角號", "魯特琴", "里拉琴", "排簫", "蘆笛", "提琴"], "other tools: ungrouped items before groups");
  await chooseCategory("法器");
  assert.deepEqual(await shop.locator(".equipment-shop__group").allTextContents(), ["奧術法器", "德魯伊法器", "聖徽"]);
  assert.equal((await shopItemNames(shop))[0], "材料包", "the component pouch leads the focus category, outside any group");
  await chooseCategory("冒險用品");
  assert.deepEqual(await shop.locator(".equipment-shop__group").allTextContents(),
    ["野營與生活", "醫療與藥劑", "攀爬與探索", "戰鬥與陷阱", "束縛與上鎖", "觀察與信號", "書寫與學識"], "adventuring gear groups by use");
  const gearNames = await shopItemNames(shop);
  assert.equal(gearNames.length, 43);
  assert.ok(["油", "火絨盒", "治療藥水"].every(name => gearNames.includes(name)), "shared items also stay in adventuring gear");
  assert.ok(["法術卷軸", "材料包", "背包", "火把"].every(name => !gearNames.includes(name)), "moved items leave adventuring gear");
  await chooseCategory("全部");
  assert.equal(await shopCategoryText(toggle), "類別▾", "choosing all restores the category label");
  assert.deepEqual(await shopSectionTitles(shop), ["簡易武器", "軍用武器", "盾牌", "輕甲", "中甲", "重甲", "工匠工具", "其他工具",
    "冒險用品", "照明", "容器", "服裝", "彈藥", "法器", "藥水卷軸", "套組"], "all follows the category order");
  const allNames = await shopItemNames(shop);
  for (const [name, section] of [["小包", "容器"], ["油", "照明"], ["火絨盒", "照明"], ["治療藥水", "藥水卷軸"]]) {
    assert.equal(allNames.filter(item => item === name).length, 1, `${name} appears once in all`);
    assert.equal(await shop.locator(".equipment-shop__section", { has: page.getByRole("button", { name: `查看${name}的詳情`, exact: true }) })
      .locator(".equipment-shop__section-title").textContent(), section, `${name} lives in ${section} within all`);
  }

  assert.equal(await shopColumnsAligned(shop, ".equipment-shop__items", ".equipment-shop__detail", ".equipment-shop__price"), true, "prices align per section in all");
  await toggle.click();
  await page.waitForTimeout(450);
  assert.equal(await categories.evaluate(box => new Set([...box.querySelectorAll("button")].map(button => Math.round(button.getBoundingClientRect().top))).size), 1,
    "desktop fits every category on one row");
  await categories.getByRole("button", { name: "冒險用品", exact: true }).click();
  await toggle.click();
  await categories.waitFor({ state: "hidden" });
  assert.equal(await shopColumnsAligned(shop, ".equipment-shop__items", ".equipment-shop__detail", ".equipment-shop__price"), true, "prices align across gear groups");
  await shop.locator(".equipment-shop__search").fill("rope");
  assert.deepEqual(await shopItemNames(shop), ["繩索"], "English search matches without showing English");
  assert.doesNotMatch(await shop.locator(".equipment-shop__list").innerText(), /[A-Za-z]/u, "shop shows no English names");
  const ropeRow = shop.locator('[data-shop-item-key="繩索"]');
  assert.deepEqual(await ropeRow.evaluate(row => [...row.children].map(child => child.className)),
    ["equipment-shop__item-name", "equipment-shop__price", "equipment-shop__in-cart", "equipment-shop__add"]);
  assert.equal(await ropeRow.locator(".equipment-shop__price").textContent(), "1 金幣", "price follows the name");
  const addRope = shop.getByRole("button", { name: "加入購物清單：繩索" });
  await addRope.click();
  await addRope.click();
  assert.equal(await shop.locator('[data-shop-count="繩索"]').textContent(), "已選 2");
  assert.equal(await badge.textContent(), "2");
  assert.equal(await shop.locator(".equipment-shop__footer-text").textContent(), "合計 2 金幣", "shop footer shows the total");
  await shop.locator(".equipment-shop__search").fill("");
  await chooseCategory("藥水卷軸");
  const scroll = shop.locator(".equipment-shop__item--scroll");
  const scrollAdd = scroll.getByRole("button", { name: "加入購物清單：法術卷軸" });
  assert.equal(await scrollAdd.isDisabled(), true, "scroll needs a spell");
  const [levelWidth, spellWidth] = await Promise.all([".equipment-shop__scroll-level", ".equipment-shop__scroll-spell"]
    .map(selector => scroll.locator(selector).evaluate(el => el.getBoundingClientRect().width)));
  assert.ok(spellWidth > levelWidth * 1.5, "the spell choice gets most of the row");
  const spellNames = () => scroll.locator(".equipment-shop__scroll-spell option").allTextContents();
  assert.ok((await spellNames()).includes("火焰箭"), "cantrip scrolls list cantrips");
  await scroll.locator(".equipment-shop__scroll-level").selectOption({ label: "1 環（50 金幣）" });
  assert.ok(!(await spellNames()).includes("火焰箭") && (await spellNames()).includes("命令術"), "level 1 scrolls list level 1 spells");
  await scroll.locator(".equipment-shop__scroll-spell").selectOption({ label: "命令術" });
  await scrollAdd.click();
  assert.equal(await badge.textContent(), "3");

  // The cart opens in the same frame as the shop.
  await cartButton.click();
  await cartDialog.waitFor();
  const frames = await page.evaluate(() => [...document.querySelectorAll(".app-dialog[data-variant^='equipment-shop'] .app-dialog__surface")]
    .map(surface => JSON.stringify(surface.getBoundingClientRect())));
  assert.equal(frames[0], frames[1], "cart and shop share the same frame");
  assert.equal(await cartDialog.evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)", "cart adds no second backdrop");
  const cartTitleRow = cartDialog.locator(".equipment-shop__title-row");
  assert.deepEqual(await cartTitleRow.evaluate(row => [...row.children].map(child => child.textContent)), ["購物清單（3 個）"], "the title row holds only the title");
  const cartFooterButtons = cartDialog.locator(".equipment-shop__footer-buttons button");
  assert.deepEqual(await cartFooterButtons.allTextContents(), ["清空購物清單", "免費取得", "結帳"], "clear sits left of the free checkout in the footer");
  const footerBoxes = await cartFooterButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect()).map(({ top, height }) => ({ top, height })));
  assert.ok(footerBoxes.every(box => Math.abs(box.top - footerBoxes[0].top) < 1 && Math.abs(box.height - footerBoxes[0].height) < 1), "footer buttons share one row and height");
  assert.equal(await cartDialog.locator(".equipment-shop__balance").textContent(), "合計金額：5 白金幣 2 金幣 | 10lbs", "the cart totals weight by quantity");
  const back = cartDialog.getByRole("button", { name: "返回商店" });
  assert.deepEqual(await cartDialog.locator(".equipment-shop__header-actions button").evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label"))),
    ["返回商店", "關閉購物清單與商店"]);
  const [backBox, cartBox] = [await back.boundingBox(), await shop.evaluate(root => JSON.parse(JSON.stringify(root.querySelector(".equipment-shop__cart-button").getBoundingClientRect())))];
  assert.ok(Math.abs(backBox.x - cartBox.x) < 1 && Math.abs(backBox.width - cartBox.width) < 1, "back takes the cart button's place and size");
  assert.deepEqual(await cartNames(), ["繩索", "命令術法術卷軸"]);
  const ropeLine = cartDialog.locator('[data-shop-cart-key="繩索"]');
  assert.equal(await ropeLine.locator(".equipment-shop__subtotal").textContent(), "2 金幣", "cart shows subtotals");
  assert.equal(await shopColumnsAligned(cartDialog, ".equipment-shop__cart-list", ".equipment-shop__cart-name", ".equipment-shop__subtotal"), true, "cart subtotals align");
  assert.equal(await ropeLine.locator("input").evaluate(el => getComputedStyle(el).appearance), "textfield", "native spinners are hidden");
  await ropeLine.getByRole("button", { name: "增加繩索數量" }).click();
  assert.equal(await ropeLine.locator("input").inputValue(), "3");
  assert.equal(await cartDialog.getByRole("button", { name: "增加繩索數量" }).evaluate(el => el === document.activeElement), true, "quantity step keeps focus");
  await ropeLine.locator("input").fill("2");
  await ropeLine.locator("input").press("Tab");
  const summary = cartDialog.locator(".equipment-shop__footer-text");
  assert.equal(await summary.textContent(), "財產不足，尚缺 4 白金幣 2 金幣");
  assert.equal(await summary.evaluate(el => el.classList.contains("is-shortfall")), true);

  // Clearing asks first; cancelling keeps the cart.
  await cartDialog.getByRole("button", { name: "清空購物清單", exact: true }).click();
  const clearPrompt = page.getByRole("alertdialog", { name: "清空購物清單？" });
  await clearPrompt.getByRole("button", { name: "取消", exact: true }).click();
  assert.deepEqual(await cartNames(), ["繩索", "命令術法術卷軸"], "cancelled clear keeps the cart");

  await page.keyboard.press("Escape");
  assert.equal(await cartDialog.count(), 0, "Escape returns to the shop");
  assert.equal(await shop.isVisible(), true);
  assert.equal(await cartButton.evaluate(el => el === document.activeElement), true);
  assert.equal(await badge.textContent(), "3", "cart edits sync the badge");
  await cartButton.click();
  await back.click();
  assert.equal(await cartDialog.count(), 0, "back returns to the shop");
  assert.equal(await shop.isVisible(), true);
  assert.equal(await cartButton.evaluate(el => el === document.activeElement), true);

  // Details stack over the shop and return to it.
  await chooseCategory("冒險用品");
  const ropeName = shop.getByRole("button", { name: "查看繩索的詳情" });
  await ropeName.click();
  const nestedDetail = page.locator('.app-dialog[data-variant="equipment-detail"]');
  assert.equal(await nestedDetail.locator("h2").textContent(), "繩索");
  await page.keyboard.press("Escape");
  assert.equal(await nestedDetail.count(), 0);
  assert.equal(await shop.isVisible(), true, "closing details keeps the shop");
  assert.equal(await ropeName.evaluate(el => el === document.activeElement), true);

  // Declining debt keeps both windows, the cart and money unchanged; short of money there is no extra confirmation.
  await cartButton.click();
  await cartDialog.getByRole("button", { name: "結帳", exact: true }).click();
  const debt = page.getByRole("alertdialog", { name: "目前財產不足" });
  await debt.waitFor();
  await debt.getByRole("button", { name: "取消交易" }).click();
  assert.equal(await cartDialog.isVisible(), true);
  assert.equal(await shop.count(), 1);
  assert.deepEqual(await cartNames(), ["繩索", "命令術法術卷軸"]);
  assert.equal(await page.locator("#money-balance-gp").inputValue(), "10");
  assert.equal(await page.locator('.app-dialog[data-variant="equipment-shop-confirm"]').count(), 0, "debt checkout skips the checkout confirmation");

  // Free checkout asks first; cancelling keeps the cart, the inventory and money.
  const inventoryBeforeFree = await page.evaluate(() => Inventory.formatText());
  await cartDialog.getByRole("button", { name: "免費取得", exact: true }).click();
  const checkoutPrompt = page.getByRole("alertdialog", { name: "免費取得這些物品？" });
  await checkoutPrompt.waitFor();
  assert.deepEqual(await checkoutPrompt.locator(".equipment-shop__confirm-list li").allTextContents(), ["繩索 ×2", "命令術法術卷軸"], "the confirmation lists items and quantities");
  assert.deepEqual(await checkoutPrompt.locator(".equipment-shop__confirm-summary span").allTextContents(),
    ["合計 5 白金幣 2 金幣，免費取得不扣錢", "目前財產維持 1 白金幣"], "free checkout says no money is spent");
  await checkoutPrompt.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await checkoutPrompt.count(), 0);
  assert.equal(await cartDialog.isVisible(), true, "cancelling the confirmation keeps the cart open");
  assert.deepEqual(await cartNames(), ["繩索", "命令術法術卷軸"], "cancelling the confirmation keeps the cart");
  assert.equal(await page.evaluate(() => Inventory.formatText()), inventoryBeforeFree, "cancelling the confirmation adds nothing");
  assert.equal(await cartDialog.getByRole("button", { name: "免費取得", exact: true }).isEnabled(), true, "checkout buttons come back after cancelling");
  await cartDialog.getByRole("button", { name: "免費取得", exact: true }).click();
  await confirmShopCheckout(page, "免費取得");
  await shop.waitFor({ state: "detached" });
  assert.equal(await cartDialog.count(), 0, "checkout from the cart closes both windows");
  assert.equal(await page.evaluate(() => Inventory.formatText()), "繩索、繩索 ×2、命令術法術卷軸", "each checkout line becomes its own tag instead of joining the same item");
  assert.deepEqual(await page.evaluate(() => Inventory.entries().filter(entry => entry.name === "命令術法術卷軸").map(entry => [entry.itemId, entry.spellId])), [["法術卷軸", "command"]], "bought scrolls remember the spell id");
  assert.equal(await page.locator("#gear-notes").inputValue(), "自由備註", "checkout leaves the free-text notes alone");
  assert.equal(await page.evaluate(() => JSON.parse(document.getElementById("money-log-data").value)[0].note), "免費取得繩索 ×2、命令術法術卷軸");
  assert.equal(await page.locator("#money-balance-gp").inputValue(), "10");
  assert.equal(await shopButton.evaluate(el => el === document.activeElement), true, "checkout restores opener focus");

  await shopButton.click();
  assert.equal(await badge.isHidden(), true, "checkout empties the cart");
  assert.equal(await shopCategoryText(toggle), "冒險用品▾", "the filter is remembered while the page is open");
  await chooseCategory("全部");
  await shop.locator(".equipment-shop__search").fill("箭矢");
  await shop.getByRole("button", { name: "加入購物清單：箭矢 (20)" }).click();
  await shop.locator(".equipment-shop__search").fill("火把");
  await shop.getByRole("button", { name: "加入購物清單：火把" }).click();
  await cartButton.click();
  assert.deepEqual(await cartNames(), ["箭矢 (20)", "火把"], "cart shows bundle sizes");
  assert.equal(await cartDialog.locator(".equipment-shop__balance").textContent(), "合計金額：1 金幣 1 銅幣 | 2lbs", "bundles count their listed weight once");
  assert.equal(await summary.textContent(), "結帳後 8 金幣 9 銀幣 9 銅幣", "enough money shows the balance after checkout");
  assert.equal(await summary.evaluate(el => el.classList.contains("is-shortfall")), false);
  await page.keyboard.press("Escape");
  await shop.getByRole("button", { name: "結帳", exact: true }).click();
  assert.equal(await confirmShopCheckout(page), "箭矢 (20)\n火把\n合計 1 金幣 1 銅幣\n結帳後剩 8 金幣 9 銀幣 9 銅幣", "paid checkout from the shop confirms the total and the balance after");
  await shop.waitFor({ state: "detached" });
  assert.equal(await page.locator("#money-summary").textContent(), "8 金幣 9 銀幣 9 銅幣", "one payment across currencies");
  assert.equal(await page.evaluate(() => JSON.parse(document.getElementById("money-log-data").value)[0].note), "購買箭矢、火把");
  assert.equal(await page.evaluate(() => Inventory.formatText()), "繩索、繩索 ×2、命令術法術卷軸、箭矢 ×20、火把", "ammunition bundles become single pieces in the inventory");
  assert.equal(await page.evaluate(() => Object.keys(collectStateObject()).some(key => /shop/u.test(key))), false, "shop controls stay out of character data");

  // The cart close button closes the shop too.
  await shopButton.click();
  await shop.getByRole("button", { name: "加入購物清單：火把" }).click();
  await cartButton.click();
  await cartDialog.getByRole("button", { name: "關閉購物清單與商店" }).click();
  await shop.waitFor({ state: "detached" });
  assert.equal(await cartDialog.count(), 0);
  assert.equal(await shopButton.evaluate(el => el === document.activeElement), true, "closing both restores opener focus");

  // Clearing after confirmation empties the cart and keeps focus in the cart.
  await shopButton.click();
  await cartButton.click();
  await cartDialog.getByRole("button", { name: "清空購物清單", exact: true }).click();
  await clearPrompt.getByRole("button", { name: "清空購物清單", exact: true }).click();
  assert.equal(await cartDialog.locator(".equipment-shop__cart-line").count(), 0);
  assert.equal(await cartDialog.locator(".equipment-shop__balance").textContent(), "合計金額：0 銅幣 | 0lbs");
  assert.equal(await back.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(await shop.count(), 0);

  // Spell scroll details send players to the scroll row.
  await page.locator("#equipment-notes-section .equipment-item-link", { hasText: /^法術卷軸$/u }).click();
  await detail.getByRole("button", { name: "前往商店選擇法術" }).click();
  assert.equal(await shop.locator(".equipment-shop__scroll-spell").evaluate(el => el === document.activeElement), true);

  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await shop.locator(".app-dialog__surface").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true, "narrow shop fits");
  assert.equal(await shop.locator(".equipment-shop__list").evaluate(el => el.clientHeight >= 250), true, "narrow shop keeps a usable list");
  await cartButton.click();
  const narrowFrames = await page.evaluate(() => [...document.querySelectorAll(".app-dialog[data-variant^='equipment-shop'] .app-dialog__surface")]
    .map(surface => JSON.stringify(surface.getBoundingClientRect())));
  assert.equal(narrowFrames[0], narrowFrames[1], "narrow cart keeps the shop frame");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(await shop.count(), 0);

  // Money row: the total sits beside 支出／收入 and the 最近交易 icon; 調整餘額 and 顯示各幣值 live in the ⋯ menu.
  const moneyLayout = () => page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const middle = rect => (rect.top + rect.bottom) / 2;
    const section = document.querySelector(".money-section");
    const [total, toggle] = [".money-overview__total", ".money-type-toggle"].map(box);
    return {
      totalBesideButtons: Math.abs(middle(total) - middle(toggle)) < 4 && toggle.left > total.right,
      logInRow: document.querySelector(".money-type-toggle").contains(document.getElementById("money-log-toggle")),
      inside: [total, toggle].every(rect => rect.right <= section.getBoundingClientRect().right + 1),
      fits: section.scrollWidth <= section.clientWidth + 1
    };
  });
  await page.setViewportSize({ width: 320, height: 760 });
  const narrowMoney = await moneyLayout();
  assert.deepEqual([narrowMoney.inside, narrowMoney.fits], [true, true], "narrow money row fits");
  await page.setViewportSize({ width: 1100, height: 850 });
  assert.deepEqual(await moneyLayout(), { totalBesideButtons: true, logInRow: true, inside: true, fits: true }, "wide money row keeps one line");
  const moneyMenu = page.locator("#inventory-more");
  await moneyMenu.click();
  await page.locator("#inventory-coins-toggle").click();
  assert.deepEqual(await page.evaluate(() => [document.getElementById("money-count-weight").checked, document.getElementById("money-balance-details").hidden, document.getElementById("inventory-coins-toggle").getAttribute("aria-pressed")]),
    [true, false, "true"], "顯示各幣值 drives the saved coin switch");
  await page.locator("#inventory-coins-toggle").click();
  await page.locator("#money-adjust-toggle").click();
  const adjustModal = page.locator("#money-adjust-modal");
  assert.deepEqual([await adjustModal.isVisible(), await page.evaluate(() => document.getElementById("money-count-weight").checked)], [true, false], "調整餘額 opens from the menu");
  await adjustModal.locator(".money-modal-close").click();
  assert.equal(await moneyMenu.evaluate(el => el === document.activeElement), true, "closing 調整餘額 returns focus to ⋯");

  // In tabletop mode the shop entry travels with the carried-items notes.
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources"); });
  await page.locator("#tabletop-resource-tab-inventory").click();
  assert.equal(await page.evaluate(() => {
    const mount = document.getElementById("tabletop-gear-notes-mount");
    return [...mount.children].map(child => child.id).join();
  }), "inventory-panel,gear-notes-field,inventory-actions", "tabletop mount holds the notes then the shop row");
  assert.equal(await page.locator("#tabletop-gear-notes-mount").getByLabel("攜帶物品與備註", { exact: true }).isVisible(), true, "the labeled notes stay available in tabletop mode");
  assert.equal(await page.evaluate(() => document.getElementById("inventory-heading-tools").parentElement.id), "inventory-heading-tabletop-mount", "the heading tools move to the tabletop heading");
  await moneyMenu.click();
  assert.deepEqual([await page.locator("#money-adjust-toggle").isHidden(), await page.locator("#inventory-coins-toggle").isHidden(), await page.locator("#inventory-weight-toggle").isVisible()],
    [true, true, true], "money items leave the menu in tabletop mode");
  assert.equal(await page.evaluate(() => {
    const panel = document.getElementById("inventory-more-panel");
    const box = panel.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return box.width >= 13.5 * rem && [...panel.querySelectorAll(".inventory-switch")].filter(item => item.offsetParent).every(item => item.getBoundingClientRect().right <= box.right);
  }), true, "the tabletop menu keeps its width and holds its switches");
  await page.keyboard.press("Escape");
  await shopButton.click();
  assert.equal(await shop.isVisible(), true, "tabletop shop entry opens the shop");
  await page.keyboard.press("Escape");
  assert.equal(await shopButton.evaluate(el => el === document.activeElement), true);
  await page.evaluate(() => TabletopMode.setMode("sheet"));
  assert.equal(await page.evaluate(() => [...document.getElementById("gear-notes-sheet-mount").children].map(child => child.id).join()),
    "inventory-panel,gear-notes-field,inventory-actions", "sheet mode restores the notes and shop row in order");
  assert.equal(await page.evaluate(() => document.getElementById("inventory-heading-tools").parentElement.id), "inventory-heading-sheet-mount", "the heading tools return to the sheet heading");

  // Shortened focus names stay linked to their English names and compact carried-item names.
  const focusNames = ["法杖（長棍）", "木製法杖（長棍）", "護身符（佩戴／手持）", "徽章（附於布料／盾牌）"];
  assert.deepEqual(await page.evaluate(names => names.map(name => [
    window.EQUIPMENT_SHOP_ITEMS.some(item => item.name === name), window.EQUIPMENT_ENGLISH_NAMES[name] || ""
  ]), focusNames), [[true, "Staff"], [true, "Wooden Staff"], [true, "Amulet"], [true, "Emblem"]], "renamed focuses keep catalog and English names");
  await page.evaluate(names => window.MoneyTracker.purchaseItems(names.map(name => {
    const item = window.EQUIPMENT_SHOP_ITEMS.find(candidate => candidate.name === name);
    return { name, amount: item.amount, currency: item.currency, quantity: 1 };
  }), { free: true }), focusNames);
  assert.match(await page.evaluate(() => Inventory.formatText()), /、法杖（長棍）、木製法杖（長棍）、護身符、徽章$/u, "focuses keep their catalog items with compact holy symbol names");
  await validateQuickBuildShop(page);
}

// Quick build shops with a temporary wallet and its own cart; the card only changes on import.
async function validateQuickBuildShop(page) {
  await page.setViewportSize({ width: 1100, height: 850 });
  const cardSnapshot = () => page.evaluate(() => ({ state: collectStateObject(), saved: getStoredCharacterAutosave() }));
  const costly = await page.evaluate(() => window.EQUIPMENT_SHOP_ITEMS
    .find(item => item.currency === "金幣" && item.amount >= 200 && !item.bundle && !Number.isInteger(item.spellLevel))?.name);
  assert.ok(costly, "catalog has an item above the starting gold");
  await page.evaluate(async () => {
    await saveAllFields();
    const draft = quickBuild.createDraft();
    Object.assign(draft.choices, { background: "soldier", race: "dwarf", class: "barbarian", classEquipmentMethod: "gold", classOptions: { skills: ["察覺", "求生"] } });
    draft.ui.currentStepId = "equipment";
    dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
    quickBuild.open();
  });
  const before = await cardSnapshot();
  const wizard = page.locator("#quick-build-wizard");
  const openButton = wizard.locator("#quick-build-shop-open");
  const shopPanel = wizard.locator('[data-flow-section="equipment-shop"]');
  const shop = page.locator('.app-dialog[data-variant="equipment-shop"]');
  const cartDialog = page.locator('.app-dialog[data-variant="equipment-shop-cart"]');
  const badge = shop.locator(".equipment-shop__badge");
  const panelRows = () => shopPanel.locator(".quick-build-summary-list").evaluate(list => [...list.children].map(item => item.textContent).join("|"));
  const buy = async names => {
    for (const name of names) {
      await shop.locator(".equipment-shop__search").fill(name);
      await shop.getByRole("button", { name: `加入購物清單：${name}`, exact: true }).click();
    }
  };
  assert.equal(await openButton.count(), 0, "the shop waits until the background equipment is chosen");
  await wizard.locator('[data-wealth="gold"]').click();
  await openButton.waitFor();
  assert.deepEqual(await openButton.evaluate(button => {
    const sections = [...button.closest(".quick-build-body").querySelectorAll("[data-flow-section]")];
    return { last: sections.at(-1)?.contains(button), trailing: !button.nextElementSibling, text: button.textContent.trim(), icon: Boolean(button.querySelector("svg")) };
  }), { last: true, trailing: true, text: "開啟商店", icon: true }, "open shop sits at the bottom of the equipment step");
  assert.equal(await panelRows(), "起始金額|125 金幣|剩餘金額|125 金幣", "class and background gold fund the shop");

  await openButton.click();
  assert.equal(await shop.locator(".equipment-shop__balance").textContent(), "剩餘金額：125 金幣", "the shop reads the temporary wallet");
  assert.equal(await shop.locator(".equipment-shop__category-toggle").evaluate(el => el === document.activeElement), true, "quick-build shop does not focus search");
  assert.deepEqual(await shop.locator("[data-shop-checkout]").allTextContents(), ["結帳"], "quick build offers paid checkout only");
  await shop.locator(".equipment-shop__category-toggle").click();
  await shop.locator(".equipment-shop__categories").getByRole("button", { name: "全部", exact: true }).click();
  await shop.locator(".equipment-shop__category-toggle").click();
  await buy(["繩索", "繩索", "火把"]);
  await shop.locator(".equipment-shop__cart-button").click();
  assert.deepEqual(await cartDialog.locator("[data-shop-checkout]").allTextContents(), ["結帳"]);
  assert.equal(await cartDialog.locator(".equipment-shop__balance").textContent(), "合計金額：2 金幣 1 銅幣 | 11lbs", "the quick-build cart shows the total weight");
  assert.equal(await cartDialog.locator(".equipment-shop__footer-text").textContent(), "結帳後 122 金幣 9 銀幣 9 銅幣");
  await cartDialog.getByRole("button", { name: "結帳", exact: true }).click();
  assert.match(await confirmShopCheckout(page), /合計 2 金幣 1 銅幣\n結帳後剩 122 金幣 9 銀幣 9 銅幣$/u, "quick-build checkout confirms with the wallet balance");
  await shop.waitFor({ state: "detached" });
  assert.equal(await openButton.evaluate(el => el === document.activeElement), true, "closing the shop returns focus to its button");
  assert.equal(await panelRows(), "起始金額|125 金幣|已購買|繩索 ×2、火把|剩餘金額|122 金幣 9 銀幣 9 銅幣");
  assert.deepEqual(await cardSnapshot(), before, "checkout leaves the card and its autosave untouched");

  // Without enough money the checkout stays disabled; there is no debt or free option.
  await openButton.click();
  assert.equal(await badge.isHidden(), true, "checkout empties the quick-build cart");
  await buy([costly]);
  assert.match(await shop.locator(".equipment-shop__footer-text").textContent(), /^合計 .+，尚缺 .+/u);
  assert.equal(await shop.getByRole("button", { name: "結帳", exact: true }).isDisabled(), true, "the shop blocks checkout over budget");
  await shop.locator(".equipment-shop__cart-button").click();
  assert.match(await cartDialog.locator(".equipment-shop__footer-text").textContent(), /^金額不足，無法結帳，尚缺 /u);
  assert.equal(await cartDialog.getByRole("button", { name: "結帳", exact: true }).isDisabled(), true, "the cart blocks checkout over budget");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shop.waitFor({ state: "detached" });

  // The sheet shop keeps its own cart, money and free checkout.
  await page.evaluate(() => { window.EquipmentShop.open(); });
  assert.equal(await shop.locator(".equipment-shop__balance").textContent().then(text => text.startsWith("目前財產：")), true);
  assert.deepEqual(await shop.locator("[data-shop-checkout]").allTextContents(), ["免費取得", "結帳"]);
  assert.equal(await badge.isHidden(), true, "the quick-build cart does not leak into the sheet");
  await buy(["火把"]);
  await page.keyboard.press("Escape");
  await openButton.click();
  assert.equal(await badge.textContent(), "1", "the quick-build cart is kept for the same choices");
  await page.keyboard.press("Escape");

  // Moving between steps keeps the records.
  await wizard.locator(".quick-build-next").click();
  assert.match(await wizard.locator(".quick-build-complete").innerText(), /商店\n已購買：繩索 ×2、火把\n剩餘金額：122 金幣 9 銀幣 9 銅幣/u, "review lists the temporary purchases");
  await wizard.locator(".quick-build-next").click();
  await wizard.locator(".quick-build-previous").click();
  assert.match(await wizard.locator(".quick-build-complete").innerText(), /已購買：繩索 ×2、火把/u, "going back does not reset the shop");

  // Changing where the starting gold comes from resets the money and the records; paid items
  // return to the unpaid cart of the new wallet and must be bought again with its money.
  const cartLines = () => cartDialog.locator(".equipment-shop__cart-line").evaluateAll(lines => lines.map(line =>
    `${line.querySelector(".equipment-shop__cart-name").textContent}×${line.querySelector(".equipment-shop__quantity-input").value}`).join("、"));
  const waitForToast = text => page.waitForFunction(expected => [...document.querySelectorAll("#app-toast .app-toast__message")]
    .some(message => message.textContent === expected), text);
  const clearToasts = () => page.evaluate(() => document.querySelectorAll("#app-toast .app-toast").forEach(toast => toast.remove()));
  await clearToasts();
  await wizard.locator(".quick-build-modify").click();
  await wizard.locator('[data-class-equipment-method="default"]').click();
  await waitForToast("起始資金或折扣已變更，已購買的繩索 ×2、火把退回購物清單，可在商店重新結帳。");
  assert.equal(await openButton.count(), 0, "the shop hides until the new package is configured");
  await wizard.locator("#quick-build-equipment-main").selectOption("巨斧");
  assert.equal(await panelRows(), "起始金額|65 金幣|剩餘金額|65 金幣", "switching to the class package resets the purchases");
  await openButton.click();
  assert.equal(await badge.textContent(), "4", "paid items join the unpaid cart after a reset");
  await shop.locator(".equipment-shop__cart-button").click();
  assert.equal(await cartLines(), `${costly}×1、繩索×2、火把×1`, "returned items join the unpaid lines");
  assert.equal(await cartDialog.getByRole("button", { name: "結帳", exact: true }).isDisabled(), true, "returned items still need enough money");
  await cartDialog.getByRole("button", { name: `從購物清單移除${costly}`, exact: true }).click();
  await cartDialog.getByRole("button", { name: "結帳", exact: true }).click();
  await confirmShopCheckout(page);
  await shop.waitFor({ state: "detached" });
  // Options inside the same package keep the records.
  await wizard.locator("#quick-build-equipment-main").selectOption("手斧");
  assert.equal(await panelRows(), "起始金額|65 金幣|已購買|繩索 ×2、火把|剩餘金額|62 金幣 9 銀幣 9 銅幣", "changing the main hand keeps the purchases");
  assert.equal(await page.evaluate(() => Object.keys(collectStateObject()).some(key => key.startsWith("quick-build-"))), false, "wizard controls stay out of character data");
  await clearToasts();
  await wizard.locator('[data-wealth="default"]').click();
  await waitForToast("起始資金或折扣已變更，已購買的繩索 ×2、火把退回購物清單，可在商店重新結帳。");
  assert.doesNotMatch(await panelRows(), /已購買/u, "changing the background equipment resets the purchases");
  assert.equal(await page.evaluate(() => quickBuild.getDraft().choices.shop), null);
  // A -> B -> A without opening the intermediate wallet moves the cart along once;
  // the earlier wallet's cart is not revived on top of it.
  await openButton.click();
  await buy(["繩索"]);
  await page.keyboard.press("Escape");
  await wizard.locator('[data-wealth="gold"]').click();
  await wizard.locator('[data-wealth="default"]').click();
  await openButton.click();
  assert.equal(await badge.textContent(), "4", "changing funding away and back keeps one copy of the unpaid cart");
  await shop.locator(".equipment-shop__cart-button").click();
  assert.equal(await cartLines(), "繩索×3、火把×1");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // Items that no longer map to the catalog are reported instead of returned; spell scrolls map back.
  const scroll = await page.evaluate(() => {
    const item = window.EQUIPMENT_SHOP_ITEMS.find(candidate => candidate.spellLevel === 0);
    const spell = SpellCatalog.getAllSpells().find(candidate => candidate.level === 0 && SpellCatalog.getClassIds(candidate.spellId).length);
    return { name: `${spell.nameZh}法術卷軸`, gearName: `${spell.nameZh}法術卷軸`, amount: item.amount, currency: item.currency, quantity: 1 };
  });
  assert.deepEqual(await page.evaluate(scrollItem => window.EquipmentShop.moveWalletCart("validate:none", "validate:scroll", [
    scrollItem, { name: "已移除的物品", gearName: "", amount: 1, currency: "金幣", quantity: 1 }
  ]).map(item => item.name), scroll), ["已移除的物品"]);
  await page.evaluate(() => { window.EquipmentShop.open({ wallet: { id: "validate:scroll", readTotal: () => 0, purchaseItems: async () => false } }); });
  await shop.locator(".equipment-shop__cart-button").click();
  assert.equal(await cartLines(), `${scroll.name}×1`, "spell scrolls return as their scroll line");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.evaluate(() => { window.EquipmentShop.open(); });
  assert.equal(await badge.textContent(), "1", "resetting the draft wallet preserves the sheet cart");
  await shop.locator(".equipment-shop__cart-button").click();
  assert.equal(await cartDialog.locator(".equipment-shop__cart-name").textContent(), "火把");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.deepEqual(await cardSnapshot(), before, "quick-build shopping never writes the card");
  await wizard.locator(".quick-build-close").click();

  // Removing the equipped instrument from bard proficiencies temporarily makes
  // equipment incomplete, but does not change either source of starting money.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const draft = quickBuild.createDraft();
    Object.assign(draft.choices, {
      background: "soldier", race: "dwarf", class: "bard", backgroundWealth: "gold",
      classEquipmentMethod: "default", classEquipmentOptions: { instrument: "風笛" },
      classOptions: { skills: ["察覺", "求生", "表演"], tools: ["風笛", "鼓", "揚琴"] }
    });
    draft.ui.currentStepId = "equipment";
    dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
    quickBuild.open();
  });
  await openButton.click();
  await buy(["繩索"]);
  await shop.getByRole("button", { name: "結帳", exact: true }).click();
  await confirmShopCheckout(page);
  await shop.waitFor({ state: "detached" });
  const bardPurchases = await page.evaluate(() => quickBuild.getDraft().choices.shop);
  await openButton.click();
  await buy(["火把"]);
  await page.keyboard.press("Escape");
  await wizard.locator(".quick-build-previous").click();
  await wizard.getByRole("combobox", { name: "工具 1", exact: true }).selectOption("長笛");
  assert.deepEqual(await page.evaluate(() => ({
    pending: quickBuild.getDraft().selections.classEquipment.content.pendingChoices,
    purchases: quickBuild.getDraft().choices.shop,
    saved: JSON.parse(dndStorage.getItem(quickBuild.storageKey)).choices.shop
  })), { pending: ["樂器"], purchases: bardPurchases, saved: bardPurchases }, "incomplete instrument selection preserves paid purchases in memory and storage");
  await wizard.locator(".quick-build-close").click();
  await page.evaluate(() => quickBuild.open());
  assert.deepEqual(await page.evaluate(() => quickBuild.getDraft().choices.shop), bardPurchases, "loading an incomplete equipment draft preserves purchases");
  await wizard.locator(".quick-build-next").click();
  await wizard.locator(".quick-build-next").click();
  assert.equal(await openButton.count(), 0, "the shop stays hidden until the instrument is reselected");
  await wizard.locator("#quick-build-equipment-instrument").selectOption("鼓");
  assert.equal(await panelRows(), "起始金額|69 金幣|已購買|繩索|剩餘金額|68 金幣");
  await openButton.click();
  assert.equal(await badge.textContent(), "1", "changing instrument proficiency preserves the unpaid cart too");
  await shop.locator(".equipment-shop__cart-button").click();
  assert.equal(await cartDialog.locator(".equipment-shop__cart-name").textContent(), "火把");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.deepEqual(await cardSnapshot(), before, "instrument reselection still leaves character data untouched");

  // Resetting quick build discards purchases and the unpaid cart instead of returning them.
  const bardDraft = await page.evaluate(() => dndStorage.getItem(quickBuild.storageKey));
  await wizard.locator(".quick-build-reset").click();
  await page.locator(".app-dialog").getByRole("button", { name: "重置快速創角", exact: true }).click();
  assert.equal(await wizard.isVisible(), true, "resetting quick build keeps the wizard open");
  assert.equal(await wizard.locator(".quick-build-progress").textContent(), "步驟 1 / 5：背景", "resetting quick build returns to step 1");
  assert.deepEqual(await page.evaluate(() => ({
    saved: dndStorage.getItem(quickBuild.storageKey),
    background: quickBuild.getDraft().choices.background
  })), { saved: null, background: null }, "resetting quick build clears the saved draft");
  await wizard.locator(".quick-build-close").click();
  await wizard.waitFor({ state: "hidden" });
  await page.evaluate(saved => {
    const draft = JSON.parse(saved);
    delete draft.choices.shop;
    dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
    quickBuild.open();
  }, bardDraft);
  await openButton.click();
  assert.equal(await badge.isHidden(), true, "resetting quick build clears the cart for the same choices");
  await page.keyboard.press("Escape");
  await wizard.locator(".quick-build-close").click();
}

main().catch(error => { console.error(error); process.exitCode = 1; });
