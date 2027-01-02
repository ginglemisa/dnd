"use strict";

const { expandUserSettings } = require("./tools/regression-user-editor");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { expandAction, gotoWorkspaceSheet, targetPicker, clickMenuEntry, openSettings } = require("./tools/regression-workspace");
const { verifyUserApplication } = require("./tools/regression-user-application");
const { verifyClassCasting2014 } = require("./tools/regression-class-casting");

const LIBRARY_KEY = "dnd.userContentLibrary.v1";
const dialog = page => page.locator('.app-dialog[aria-hidden="false"]').last();
const action = (page, name) => dialog(page).getByRole("button", { name, exact: true });
const library = page => page.locator('.app-dialog[data-variant="user-library-overview"]');
const setting = (page, selector) => dialog(page).locator(`.user-editor-fold:has(${selector}) > summary`);
const tableResource = (page, id) => page.evaluate(id => TabletopMode.collectState().builtInResourceUsage?.[id + "-f1-r"] || 0, id);

async function openLibrary(page) {
  if (await library(page).isVisible()) return;
  await clickMenuEntry(page, "#user-library-btn");
  await library(page).waitFor();
}

async function openKind(page, kind) {
  const group = library(page).locator(`details[data-kind="${kind}"]`);
  if (!(await group.evaluate(el => el.open))) await group.locator("summary").click();
  return group;
}

async function fillClassBasics(page, name) {
  await page.locator("#user-cl-name").fill(name);
  await dialog(page).getByRole("group", { name: "關鍵屬性（至少選一項）", exact: true }).getByLabel("感知", { exact: true }).check();
  const saves = dialog(page).getByRole("group", { name: "豁免熟練" });
  await saves.getByLabel("感知", { exact: true }).check();
  await saves.getByLabel("敏捷", { exact: true }).check();
  for (const skill of ["察覺", "求生", "運動"]) await dialog(page).getByLabel(skill, { exact: true }).check();
}

async function createClass(page) {
  await openLibrary(page);
  assert.deepEqual(await library(page).locator(".user-library-kind > summary > .user-library-kind__label").allTextContents(),
    ["種族", "背景", "職業", "子職", "選項庫", "專長", "法術", "物品", "生物"], "the library overview follows the player-facing category order");
  await openKind(page, "classes");
  await action(page, "＋新增自創職業").click();
  await action(page, "儲存職業").click();
  assert.equal(await page.locator("#user-cl-name").getAttribute("aria-invalid"), "true");
  assert.equal(await page.locator("#user-cl-name").evaluate(el => el === document.activeElement), true);
  await fillClassBasics(page, "聽潮師");
  await setting(page, "#user-cl-tool-mode").click();
  await page.locator("#user-cl-tool-mode").selectOption("choose");
  await page.locator("#user-cl-tool-count").selectOption("3");
  const groups = dialog(page).getByRole("group", { name: "可選工具類別" });
  for (const label of ["其他工具", "工匠工具", "賭具"]) await groups.getByLabel(label, { exact: true }).uncheck();
  await setting(page, "#user-cl-starting-armor-0").click();
  const starting = dialog(page).getByRole("group", { name: "起始職業熟練" });
  await starting.getByLabel("輕甲", { exact: true }).check();
  await starting.getByLabel("簡易武器", { exact: true }).check();
  await setting(page, "#user-cl-primary-mode").click();
  await dialog(page).getByRole("group", { name: "兼職熟練" }).getByLabel("輕甲", { exact: true }).check();
  await setting(page, "#user-cl-subclass-levels-error").click();
  for (const level of [3, 5, 9, 15]) await dialog(page).getByLabel(`${level} 級`, { exact: true }).check();
  await action(page, "＋新增能力").click();
  await page.locator("#user-cl-feature-1-name").fill("聽潮辨位");
  await page.locator("#user-cl-feature-1-text").fill("你能從潮聲辨認方向。");
  await expandUserSettings(dialog(page));
  await page.locator("#user-cl-feature-1-uses").fill("2");
  await page.locator("#user-cl-feature-1-recover").selectOption("1");
  await page.locator("#user-cl-feature-1-action-add").click();
  await page.locator("#user-cl-feature-1-action-1-label").fill("指出方位");
  await page.locator("#user-cl-feature-1-action-1-use").selectOption("self");
  await action(page, "＋新增能力").click();
  await page.locator("#user-cl-feature-2-level").fill("5");
  await page.locator("#user-cl-feature-2-name").fill("連擊");
  await page.locator("#user-cl-feature-2-text").fill("執行攻擊動作時可攻擊兩次。");
  const attacks = setting(page, "#user-cl-feature-2-attacks");
  await attacks.click();
  await page.locator("#user-cl-feature-2-attacks").selectOption("2");
  await attacks.click();
  assert.match(await attacks.innerText(), /2 次/u);
  await action(page, "儲存職業").click();
  assert.equal(await page.evaluate(() => document.getElementById("class").value), "", "adding a work keeps the current character");
  await page.waitForFunction(() => UserContent.getClasses().length === 1);
  return page.evaluate(() => UserContent.getClasses()[0].id);
}

async function verifyStateFieldOrder(page, source) {
  await expandUserSettings(dialog(page));
  const groups = dialog(page).getByRole("group", { name: `${source}狀態（選填）`, includeHidden: true });
  assert.ok(await groups.count());
  assert.ok(await groups.evaluateAll(boxes => boxes.every(box => {
    let next = box.closest("details").nextElementSibling;
    if (next?.querySelector("#user-work-state-name")) next = next.nextElementSibling;
    return next?.querySelector("legend")?.textContent === "特定狀態下的效果（選填）";
  })));
}

async function createSubclass(page, parent) {
  await openLibrary(page);
  await openKind(page, "subclasses");
  await action(page, "＋新增自創子職").click();
  await page.locator("#user-sc-class").selectOption(parent);
  await page.locator("#user-sc-name").fill("觀潮守望者");
  await page.locator("#user-sc-short-name").fill("觀潮");
  const level = dialog(page).locator('[id^="user-sc-feature-level-"]');
  if (!(await level.count())) await action(page, "＋新增能力").click();
  await verifyStateFieldOrder(page, "子職");
  await level.selectOption("9");
  await dialog(page).locator('input[id^="user-sc-feature-name-"]').fill("深潮聽覺");
  await dialog(page).locator('textarea[id^="user-sc-feature-text-"]').fill("你能分辨深處傳來的潮聲。");
  await action(page, "儲存子職").click();
  await page.waitForFunction(() => UserContent.getState().subclasses.length === 1);
  return page.evaluate(() => UserContent.getState().subclasses[0].id);
}

async function useTideAction(page, id) {
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
  await page.locator("#tabletop-action-tab-action").click();
  const panel = page.locator("#tabletop-action-panel-action");
  await expandAction(panel.locator(`[data-action-option-key$="${id}-f1-a1"]`));
  await panel.getByRole("button", { name: /^使用指出方位/u }).click();
  await action(page, "使用能力").click();
}

async function openRestTab(page) {
  await page.locator("#tabletop-tab-resources").click();
  await page.locator("#tabletop-resource-tab-rest").click();
}

async function shortRest(page) {
  await openRestTab(page);
  await page.locator('[data-rest="shortRest"]').click();
  await action(page, "完成短休").click();
  const end = action(page, "結束");
  await end.click();
}

async function boot(page, url) {
  const address = new URL(url);
  address.searchParams.set("analytics", "owner");
  await gotoWorkspaceSheet(page, address.href);
  await page.waitForFunction(() => window.TabletopMode && window.UserContent && window.UserClassEditor);
  await closeLegalNotice(page);
}

async function testConditionalHints(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, reducedMotion: "reduce" });
  const id = "user-sc-hint0001";
  const state = id + "-f3";
  const source = id + "-f1";
  const subclass = { id, class: "fighter", name: "潮衛", shortName: "潮衛", featureSeq: 3, features: [
    { n: 1, level: 3, name: "潮向", text: "選擇潮向。", optionSet: { mode: "single", changeOn: "levelUp", itemSeq: 6,
      items: [{ n: 4, name: "漲潮", text: "漲潮時。" }, { n: 6, name: "退潮", text: "退潮時。" }] } },
    { n: 2, level: 3, name: "潮聲", text: "完整說明。", summary: "預設提示文字。", hint: { panels: ["overview"], group: "defense", future: 5 } },
    { n: 3, level: 7, name: "滿潮", text: "同時使用兩種潮向。", state: { label: "滿潮" } }
  ] };
  try {
    await boot(page, url);
    assert.equal(await page.evaluate(async work => (await UserContent.replaceLibrary({ version: 9, subclasses: [work] })).ok, subclass), true);
    const open = async () => {
      await page.evaluate(id => { void UserContent.openSubclassEditor(id); }, id);
      await dialog(page).locator("summary").filter({ hasText: "等級 3：潮聲" }).click();
      await expandUserSettings(dialog(page));
    };
    await open();
    const editor = dialog(page).locator(".user-subclass-feature[open] .user-content-hint");
    const rows = editor.locator(".user-content-hint-row");
    const add = editor.getByRole("button", { name: /新增提醒/u });
    const save = action(page, "儲存子職");
    const errors = dialog(page).locator("#user-sc-error");
    const first = rows.nth(0);
    await first.getByLabel("跑團狀態").selectOption(state);
    await first.getByLabel("顯示條件").selectOption("unless");
    await first.getByLabel("依哪份清單？").selectOption("1");
    await save.click();
    assert.equal(await first.getByLabel("依哪份清單？").getAttribute("aria-invalid"), "true");
    await first.getByLabel("漲潮").check();
    assert.equal(await errors.innerText(), "");
    assert.match(await first.innerText(), /選到任一項，且符合跑團狀態時才顯示這筆提示/u);
    await add.click();
    const second = rows.nth(1);
    await second.getByLabel("武器", { exact: true }).check();
    await second.getByLabel("提示文字", { exact: true }).fill("退潮 {職業等級}。");
    await second.getByLabel("依哪份清單？").selectOption("1");
    await second.getByLabel("退潮").check();
    await second.getByLabel("跑團狀態").selectOption(state);
    await second.getByLabel("顯示條件").selectOption("unless");
    await add.click();
    const third = rows.nth(2);
    await third.getByLabel("武器", { exact: true }).check();
    await third.getByLabel("法術", { exact: true }).check();
    await third.getByLabel("提示文字", { exact: true }).fill("任選潮向。");
    await third.getByLabel("跑團狀態").selectOption(state);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 812 });
      assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "多筆提示在 " + width + "px 不溢出");
    }
    await save.click();
    await editor.waitFor({ state: "hidden" });
    const saved = () => page.evaluate(() => UserContent.getState().subclasses[0].features[1]);
    const expected = { n: 2, level: 3, name: "潮聲", text: "完整說明。", summary: "預設提示文字。", hints: [
      { panels: ["overview"], group: "defense", future: 5, modeCondition: { feature: 1, options: [4] }, unless: state },
      { panels: ["weapons"], text: "退潮 {職業等級}。", modeCondition: { feature: 1, options: [6] }, unless: state },
      { panels: ["spells", "weapons"], text: "任選潮向。", while: state }
    ] };
    assert.deepEqual(await saved(), expected);
    await open();
    assert.equal(await rows.count(), 3);
    await add.click();
    await add.click();
    await save.click();
    assert.match(await rows.last().innerText(), /請勾選至少一頁/u);
    assert.equal(await errors.innerText(), "有 2 個欄位需要修正。");
    await rows.nth(3).getByLabel("武器", { exact: true }).check();
    assert.equal(await rows.nth(3).getByLabel("總覽", { exact: true }).getAttribute("aria-invalid"), null);
    assert.doesNotMatch(await rows.nth(3).innerText(), /請勾選至少一頁/u);
    assert.equal(await errors.innerText(), "有 1 個欄位需要修正。");
    await errors.getByRole("button").click();
    assert.ok(await rows.last().getByLabel("總覽", { exact: true }).evaluate(input => document.activeElement === input));
    await rows.last().getByRole("button", { name: "移除提示 5" }).click();
    assert.equal(await errors.innerText(), "");
    await rows.last().getByRole("button", { name: "移除提示 4" }).click();
    await save.click();
    await editor.waitFor({ state: "hidden" });
    assert.deepEqual(await saved(), expected);
    await page.evaluate(id => applyStateObject({ class: "fighter", level: "7", race: "human", subclass: id, hp: "40" }), id);
    const hints = () => page.evaluate(() => ["overview", "weapons", "spells"].flatMap(panel =>
      TabletopMode.getClassHintEntries(panel).filter(entry => entry.label === "潮聲").map(entry => [panel, entry.detail, entry.group])));
    const choice = page.locator("#sheet-mode-" + source);
    assert.deepEqual(await hints(), []);
    await choice.selectOption(source + "-o4");
    assert.deepEqual(await hints(), [["overview", "預設提示文字。", "defense"]]);
    await choice.selectOption(source + "-o6");
    assert.deepEqual(await hints(), [["weapons", "退潮 7。", "ability"]]);
    assert.equal(await page.evaluate(state => TabletopMode.startState(state).ok, state), true);
    assert.deepEqual(await hints(), [["weapons", "任選潮向。", "ability"], ["spells", "任選潮向。", "ability"]]);
    await page.evaluate(state => TabletopMode.endState(state), state);
    assert.deepEqual(await hints(), [["weapons", "退潮 7。", "ability"]]);
    assert.equal(await choice.inputValue(), source + "-o6");
    assert.deepEqual(await saved(), expected);
    await open();
    const parent = dialog(page).locator(".user-subclass-feature[open] .user-mode-condition").first();
    await parent.getByLabel("依哪份清單？").selectOption("1");
    await parent.getByLabel("漲潮").check();
    assert.doesNotMatch(await first.innerText(), /這筆提示不會顯示/u);
    assert.match(await second.innerText(), /這筆提示不會顯示。請勾選「漲潮」/u);
    await parent.getByLabel("退潮").check();
    assert.doesNotMatch(await second.innerText(), /這筆提示不會顯示/u);
    await parent.getByLabel("退潮").uncheck();
    await save.click();
    await editor.waitFor({ state: "hidden" });
    assert.deepEqual(await saved(), { ...expected, modeCondition: { feature: 1, options: [4] } }, "互斥提醒不阻擋儲存或修改提示");
    console.log("多筆跑團提醒通過編輯、條件驗證、分頁、狀態切換及原選項還原。");
  } finally { await page.close(); }
}

async function testUnchangedWorks(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await boot(page, url);
    const heritage = { id: "user-race-frost001", name: "霜裔", creatureType: "人型生物", sizes: ["中型"], speed: 30,
      traitSeq: 1, traits: [{ n: 1, level: 1, name: "霜花", text: "在窗上描繪冰晶。", spellSeq: 6, spells: [
        { n: 1, spell: "ray-of-frost", level: 1, use: "atWill", allowSlots: true },
        { n: 3, pick: { ring: 0 }, use: "shortRest", allowSlots: false },
        { n: 4, spell: "shield", use: "longRest", allowSlots: false }
      ] }] };
    const profession = { id: "user-cl-frost001", name: "刻霜師", shortName: { medium: "刻霜", narrow: "霜", pdf: "霜" }, hitDie: 8,
      primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"], skills: { choose: 2, from: "any" },
      proficiencies: { weapons: { categories: ["simple"] } }, multiclass: { skills: 1 },
      subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 1,
      features: [{ n: 1, level: 1, name: "霜雕", text: "使霜花發亮。", spellSeq: 1,
        spells: [{ n: 1, spell: "light", use: "prepared" }] }] };
    const invocation = { id: "user-co-frost001", name: "霜霧", kind: "invocation", text: "在薄霧中投射霜影。",
      spell: { id: "minor-illusion", use: "once", allowSlots: false } };
    const works = { races: [heritage], classes: [profession], classOptions: [invocation] };
    assert.equal(await page.evaluate(async works => (await UserContent.replaceLibrary({ version: UserContent.VERSION, ...works })).ok, works), true);
    await page.evaluate(race => applyStateObject({ class: "fighter", level: "2", race }), heritage.id);
    const read = () => page.evaluate(async () => ({
      library: (await Twd20Data.readLibrary()).value,
      spells: UserContent.getActiveGrantedSpells().filter(entry => entry.kind === "race")
    }));
    const before = await read();
    assert.deepEqual(before.spells.map(({ spellId, use, allowSlots }) => [spellId, use, allowSlots]),
      [["ray-of-frost", "atWill", true], ["shield", "longRest", false]]);
    await openLibrary(page);
    for (const [kind, label] of [["races", "種族"], ["classes", "職業"], ["classOptions", "魔能祈喚"]]) {
      if (kind === "classes") await page.setViewportSize({ width: 390, height: 844 });
      await openKind(page, kind);
      await action(page, "編輯" + works[kind][0].name).click();
      await action(page, "儲存" + label).click();
      await library(page).waitFor();
    }
    assert.deepEqual(await read(), before);
    const repeat = await page.evaluate(works => UserContent.planMerge(UserContent.getState(), { version: UserContent.VERSION, ...works }), works);
    assert.equal(repeat.ok, true);
    assert.deepEqual(repeat.added, []);
    console.log("重存種族、職業與魔能祈喚後，法術用法、施法屬性及熟練資料維持原樣，重匯無副本。");
  } finally {
    await page.close();
  }
}

async function closeLegalNotice(page) {
  const close = page.locator("#legal-close-btn");
  if (await close.isVisible()) await close.click();
}

async function exportCharacter(page) {
  await clickMenuEntry(page, "#export-json-btn");
  const [download] = await Promise.all([page.waitForEvent("download"), action(page, "角色備份").click()]);
  return download;
}

async function importCharacter(page, file) {
  await page.locator("#import-json-file").setInputFiles(file);
  await Promise.all([page.waitForEvent("load"), action(page, "合併並匯入").click()]);
  await page.waitForFunction(() => window.WorkspaceCharacters?.getActive()
    && document.getElementById("alignment")?.dataset.autosaveBound === "true");
}

async function removeWithReview(page, operation) {
  const confirmation = action(page, "移除作品");
  const result = await Promise.race([
    operation.then(value => ({ completed: true, value })),
    confirmation.waitFor().then(() => ({ completed: false }))
  ]);
  if (result.completed) return result.value;
  await confirmation.click();
  return operation;
}

async function failCharacterWrites(page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.restoreFailedCharacterWrites = () => { IDBObjectStore.prototype.put = put; };
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "characters") throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
}

async function assertShareStorageIsolated(page) {
  const saved = await page.evaluate(async key => ({
    legacy: localStorage.getItem(key),
    workspace: (await indexedDB.databases()).some(record => record.name === Twd20Data.DATABASE)
  }), LIBRARY_KEY);
  assert.deepEqual(saved, { legacy: null, workspace: false });
}

async function test(browser, url) {
  const device = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const fresh = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    const id = await createClass(page);
    const subclass = await createSubclass(page, id);
    if (await library(page).isVisible()) await action(page, "關閉").click();
    await page.locator("#class").selectOption(id);
    const toolRows = page.locator('[data-tool-source="class"] select');
    assert.equal(await toolRows.count(), 3);
    assert.equal(await toolRows.first().locator('option[value="鐵匠工具"]').count(), 0);
    await page.evaluate(() => showTab("skills"));
    for (const [index, name] of ["長笛", "鼓", "里拉琴"].entries()) await toolRows.nth(index).selectOption(name);
    await page.evaluate(() => showTab("basic"));
    await page.locator("#level").selectOption("8");
    await page.locator("#subclass").selectOption(subclass);
    assert.equal(await page.locator(`#classFeatures [data-feature-id="${subclass}-f1"]`).count(), 0);
    await page.locator("#level").selectOption("9");
    assert.equal(await page.locator(`#classFeatures [data-feature-id="${subclass}-f1"]`).count(), 1);
    assert.deepEqual(await page.evaluate(() => ({
      dice: getCharacterHitDice().map(entry => [entry.die, entry.level]),
      saves: getClassSaveProficiencies(document.getElementById("class").value),
      sources: getCharacterProficiencySources().map(entry => entry.proficiencies),
      spec: getCharacterResourceSpecs({ level: getCharacterTotalLevel(), classEntries: getCharacterClassEntries() })
        .find(entry => entry.label === "聽潮辨位")?.maximum
    })), { dice: [[8, 9]], saves: ["dex", "wis"], sources: [{ weapons: { categories: ["simple"] }, armor: ["light"],
      tools: { chooseFrom: ["instrument"], count: 3, field: id + "-tool-" } }], spec: 2 });
    console.log("聽潮師：從表單建立職業和子職，9 級特性、熟練與生命骰通過。");

    await useTideAction(page, id);
    assert.equal(await tableResource(page, id), 1);
    await page.waitForFunction(id => getStoredCharacterAutosave()?.includes(id + "-f1-r"), id);
    await boot(page, url);
    await page.waitForFunction(id => document.getElementById("class").value === id, id);
    assert.equal(await tableResource(page, id), 1);
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await shortRest(page);
    assert.equal(await tableResource(page, id), 0);
    await shortRest(page);
    assert.equal(await tableResource(page, id), 0);
    await useTideAction(page, id);
    console.log("聽潮師：臺上使用、重讀與短休完成，正在驗證備份與分享。");

    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    const download = await exportCharacter(page);
    const exported = fs.readFileSync(await download.path(), "utf8");
    const backup = JSON.parse(exported);
    assert.equal(backup.character.state.class, id);
    assert.equal(backup.character.state.subclass, subclass);
    assert.equal(backup.library.subclasses[0].class, id);
    const mobile = await fresh.newPage();
    await boot(mobile, url);
    await importCharacter(mobile, {
      name: "tide-keeper.json", mimeType: "application/json", buffer: Buffer.from(exported)
    });
    await mobile.waitForFunction(id => document.getElementById("class")?.value === id, id);
    await mobile.waitForLoadState();
    await closeLegalNotice(mobile);
    assert.equal(await tableResource(mobile, id), 1);
    assert.deepEqual(await mobile.evaluate(() => getCharacterClassEntries()), [{ classId: id, level: 9, subclassId: subclass }]);
    await mobile.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    await openLibrary(mobile);
    const classes = await openKind(mobile, "classes");
    await classes.locator(".user-library-item__edit").click();
    assert.equal(await mobile.locator("#user-cl-tool-count").inputValue(), "3");
    assert.deepEqual(await mobile.locator('[data-tool-source="class"] select').evaluateAll(nodes => nodes.map(el => el.value)), ["長笛", "鼓", "里拉琴"]);
    const conflicts = mobile.locator("#user-cl-subclass-levels-error");
    const levels = setting(mobile, "#user-cl-subclass-levels-error");
    assert.match(await levels.innerText(), /3 級、5 級、9 級、15 級/u);
    await levels.click();
    await dialog(mobile).getByLabel("9 級", { exact: true }).uncheck();
    await levels.click();
    await action(mobile, "儲存職業").click();
    await conflicts.waitFor();
    assert.match(await conflicts.innerText(), /觀潮守望者的深潮聽覺（9 級）/u);
    assert.equal(await conflicts.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const body = el.closest(".app-dialog__body").getBoundingClientRect();
      return document.activeElement === el && rect.top >= body.top && rect.bottom <= body.bottom;
    }), true, "the conflict is focused and visible in the phone dialog");
    await action(mobile, "取消").click();
    await action(mobile, "放棄修改").click();
    await classes.locator(".user-library-item__edit").click();
    await setting(mobile, "#user-cl-tool-mode").click();
    await mobile.locator("#user-cl-tool-mode").selectOption("fixed");
    for (const [index, name] of ["鐵匠工具", "鐵匠工具", "盜賊工具"].entries()) await mobile.locator("#user-cl-tool-" + (index + 1)).selectOption(name);
    await action(mobile, "儲存職業").click();
    assert.equal(await mobile.locator("#user-cl-tool-2").getAttribute("aria-invalid"), "true");
    await mobile.locator("#user-cl-tool-2").selectOption("紙牌");
    await action(mobile, "儲存職業").click();
    await mobile.waitForFunction(id => Array.isArray(UserContent.getClassRecord(id).proficiencies.tools.fixed), id);
    assert.deepEqual(await mobile.locator('[data-tool-source="class"] select').evaluateAll(nodes => nodes.map(el => [el.value, el.disabled])),
      [["鐵匠工具", true], ["紙牌", true], ["盜賊工具", true]], "editing the current class immediately replaces its choice slots with fixed tools");
    const [chooser] = await Promise.all([
      mobile.waitForEvent("filechooser"), action(mobile, "從檔案加入房規").click()
    ]);
    const friend = { ...backup.library.classes[0], id: "user-cl-island01", name: "尋島人" };
    await chooser.setFiles({ name: "friend-class.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ class: "bard", __userContent: { version: 2, classes: [friend] } })) });
    const preview = mobile.locator('.app-dialog[data-variant="workspace-import"]');
    await preview.waitFor();
    assert.match(await preview.innerText(), /自創房規/u);
    await action(mobile, "合併並匯入").click();
    await mobile.waitForFunction(() => UserContent.getClasses().some(item => item.name === "尋島人"));
    assert.equal(await mobile.locator('#class option[value="user-cl-island01"]').textContent(), "尋島人");
    assert.equal(await mobile.evaluate(() => document.getElementById("class").value), id, "adding a friend's work keeps the existing character on a phone");

    await clickMenuEntry(page, ".share-url-btn");
    await dialog(page).getByRole("button", { name: /完整資料網址/u }).click();
    const shareUrl = await page.getByRole("textbox", { name: "分享連結", exact: true }).inputValue();
    await page.keyboard.press("Escape");
    const shareDevice = await browser.newContext();
    try {
      const share = await shareDevice.newPage();
      await boot(share, shareUrl);
      assert.deepEqual(await share.evaluate(() => getCharacterClassEntries()), [{ classId: id, level: 9, subclassId: subclass }]);
      assert.deepEqual(await share.locator('[data-tool-source="class"] select').evaluateAll(nodes => nodes.map(el => el.value)), ["長笛", "鼓", "里拉琴"]);
      assert.equal(await tableResource(share, id), 0);
      await assertShareStorageIsolated(share);
    } finally {
      await shareDevice.close();
    }

    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    await page.locator("#class").selectOption("fighter");
    await page.locator("#level").selectOption("5");
    await openSettings(page);
    await page.locator("#multiclass-toggle").check();
    await page.keyboard.press("Escape");
    await page.locator("#multiclass-add-btn").click();
    await page.locator("#multiclass-class-0").selectOption(id);
    await page.locator("#multiclass-level-0").selectOption("9");
    await page.locator("#multiclass-subclass-0").selectOption(subclass);
    assert.deepEqual(await page.evaluate(() => ({
      entries: getCharacterClassEntries().map(entry => [entry.classId, entry.level, entry.subclassId]),
      dice: getCharacterHitDice().map(entry => [entry.die, entry.level]),
      proficiency: getCharacterProficiencySources()[1],
      attacks: ActionPanel.getTabletopOptions("action").filter(item => getCharacterClassEntries()
        .some(entry => getClassFeatureRules(entry.classId).some(feature => feature.id === item.featureId && feature.extraAttack))).length
    })), { entries: [["fighter", 5, "champion"], [id, 9, subclass]], dice: [[10, 5], [8, 9]],
      proficiency: { classId: id, starting: false, proficiencies: { armor: ["light"] } }, attacks: 1 });
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    const pdf = await page.evaluate(() => {
      const payload = buildPdfFieldPayload(collectStateObject());
      return [payload.classFeatures1, payload.classFeatures2].join("\n");
    });
    assert.match(pdf, /聽潮師/);
    assert.match(pdf, /深潮聽覺/);
    assert.doesNotMatch(pdf, /聽潮師\(自創\)/u);

    const missing = await removeWithReview(page, page.evaluate(async ({ id, subclass }) => {
      const custom = UserContent.getClassRecord(id);
      const classLibrary = UserContent.getState();
      const character = { class: id, level: "9", subclass, __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 5 }] },
        __hitDiceUsed: { [id]: 1, fighter: 2 } };
      applyStateObject(character);
      const removed = await UserContent.removeClass(id, { previous: custom });
      if (!removed.ok) throw new Error("Expected to remove the custom class.");
      const orphaned = collectStateObject();
      const proficiency = getCharacterProficiencySources();
      applyStateObject(orphaned);
      if (!(await UserContent.replaceLibrary(classLibrary)).ok) throw new Error("Expected to restore the custom class.");
      UserContent.load();
      applyStateObject(orphaned);
      return { beforeRestore: [orphaned.class, orphaned.level, orphaned.subclass, orphaned.__hitDiceUsed],
        after: getCharacterHitDice().map(entry => [entry.classId, entry.used]), proficiency };
    }, { id, subclass }));
    assert.deepEqual(missing.beforeRestore, [id, "9", subclass, { [id]: 1, fighter: 2 }]);
    assert.deepEqual(missing.after, [[id, 1], ["fighter", 2]]);
    assert.deepEqual(missing.proficiency.map(entry => [entry.classId, entry.starting]), [["fighter", false]]);
    assert.deepEqual(errors, []);
    console.log("聽潮師：建立主職與子職、等級門檻、跑團扣次／短休、重新整理、完整備份匯入、分享與兼職通過。");
    await verifyAttachedLibraries(page, id, subclass);
    await verifyClassWithBackgroundAndOfficialOptions(page, id);
    await verifyItemAndCreatureReferences(page, id);
    await verifyMainClassOptions(page, id);
    await verifyMainClassFeatChoice(page, id);
    await verifyStartingEquipment(page, id);
  } finally {
    await Promise.all([fresh.close(), device.close()]);
  }
}

async function verifyAttachedLibraries(page, classId, subclassId) {
  const parentLibraryId = "user-ol-tidepool";
  const childLibraryId = "user-ol-tidepath";
  await openLibrary(page);
  const classGroup = await openKind(page, "classes");
  await classGroup.locator(".user-library-item__edit").first().click();
  await dialog(page).locator(".user-subclass-feature > summary").first().click();
  await expandUserSettings(dialog(page));
  await page.locator("#user-cl-feature-1-resource-share").check();
  await action(page, "儲存職業").click();
  await action(page, "關閉").click();
  const classLibrary = await page.evaluate(async ({ classId, subclassId, parentLibraryId, childLibraryId }) => {
    const pool = (id, name, shortName, attach, option) => ({
      id, name, shortName, attach, picks: [{ level: 1, value: 1 }], optionSeq: 1, options: [option]
    });
    const original = UserContent.getState();
    const resource = `${classId}-f1-r`;
    const subclasses = original.subclasses.map(item => item.id === subclassId ? { ...item, features: item.features.map((feature, index) => index ? feature
      : { ...feature, actionSeq: 1, actions: [{ n: 1, level: feature.level, mode: "action", label: "聆聽遠潮", use: { from: "class", key: resource } }] }) } : item);
    const parentPool = { ...pool(parentLibraryId, "潮線符記", "潮符", { kind: "class", id: classId },
      { n: 1, name: "潮星", text: "凝一點海光照路。", spells: [{ n: 1, spell: "light", use: "prepared" }], spellSeq: 1 }),
      spend: { from: "class", key: resource } };
    const definition = { ...original, subclasses, optionLibraries: [
      parentPool,
      pool(childLibraryId, "深潮路標", "潮標", { kind: "subclass", id: subclassId },
        { n: 1, name: "聽音定位", text: "把手放到礁石上辨認海潮。", spells: [{ n: 1, spell: "shield", use: "longRest" }], spellSeq: 1 })
    ] };
    if (!(await UserContent.replaceLibrary(definition)).ok) throw new Error("Expected to attach both libraries.");
    applyStateObject({ class: "fighter", level: "5",
      __multiclass: { enabled: true, classes: [{ classId, level: 2, subclassId }] },
      __userClassOptions: { libraries: { [childLibraryId]: [childLibraryId + "-o1"] } } });
    openCharacterFeatures("lib-" + parentLibraryId);
    return definition;
  }, { classId, subclassId, parentLibraryId, childLibraryId });
  await page.locator(`[data-option-library-panel="${parentLibraryId}"] input[data-library-option-check]`).check();
  await page.locator("#character-features-modal .app-dialog__close").click();
  const spells = () => page.evaluate(() => UserContent.getActiveGrantedSpells().filter(entry => entry.kind === "option").map(entry => entry.spellId));
  assert.deepEqual(await spells(), ["light"], "the subclass gate uses class level, even with a retained choice");
  assert.deepEqual(await page.evaluate(() => collectShareState().__userContent.optionLibraries.map(library => library.id)), [parentLibraryId]);
  await page.evaluate(id => {
    const saved = collectStateObject();
    saved.__multiclass.classes.find(entry => entry.classId === id).level = 9;
    applyStateObject(saved);
  }, classId);
  assert.deepEqual(await spells(), ["light", "shield"]);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
  await page.locator("#tabletop-action-tab-action").click();
  const panel = page.locator("#tabletop-action-panel-action");
  await panel.locator(`[data-action-option-key$="${subclassId}-f1-a1"]`).click();
  await panel.getByRole("button", { name: /^使用聆聽遠潮/u }).click();
  await action(page, "使用能力").click();
  assert.equal(await tableResource(page, classId), 1);
  await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
  await openLibrary(page);
  await openKind(page, "classes");
  await classGroup.locator(".user-library-item__edit").first().click();
  await dialog(page).locator(".user-subclass-feature > summary").first().click();
  await expandUserSettings(dialog(page));
  await page.locator("#user-cl-feature-1-resource-share").uncheck();
  await action(page, "儲存職業").click();
  await dialog(page).getByRole("alert").filter({ hasText: /子職「觀潮守望者」.*選項庫「潮線符記」/su }).waitFor();
  assert.match(await dialog(page).innerText(), /子職「觀潮守望者」.*選項庫「潮線符記」/su);
  assert.equal(await tableResource(page, classId), 1);
  await action(page, "取消").click();
  await action(page, "放棄修改").click();
  await action(page, "關閉").click();
  await removeWithReview(page, page.evaluate(async ({ classId, subclassId }) => {
    const saved = collectStateObject();
    applyStateObject({ ...saved, class: classId, level: "9", subclass: subclassId,
      __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 5 }] } });
    if (!(await UserContent.removeClass(classId)).ok || !await saveAllFields()) throw new Error("Expected to persist while class is absent.");
  }, { classId, subclassId }));
  await boot(page, page.url());
  assert.deepEqual(await spells(), []);
  const picks = await page.evaluate(() => collectStateObject().__userClassOptions.libraries);
  assert.deepEqual(picks, { [parentLibraryId]: [parentLibraryId + "-o1"], [childLibraryId]: [childLibraryId + "-o1"] });
  await page.evaluate(async library => {
    const saved = collectStateObject();
    if (!(await UserContent.replaceLibrary(library)).ok) throw new Error("Expected to restore the original class and its libraries.");
    applyStateObject(saved);
  }, classLibrary);
  assert.deepEqual(await spells(), ["light", "shield"]);
  console.log("潮線符記與深潮路標：選用、職業等級限制、缺件停用、重開及補回同一作品均通過。");
}

async function verifyClassWithBackgroundAndOfficialOptions(page, classId) {
  const backgroundId = "user-bg-wavesong";
  const featId = "user-feat-docksong";
  const optionId = "user-co-reefcall";
  const result = await page.evaluate(async ({ classId, backgroundId, featId, optionId }) => {
    const library = UserContent.getState();
    const feat = { id: featId, name: "船歌嚮導", type: "origin", effects: [{ name: "船歌", text: "你能唱出港灣的舊歌。" }],
      grants: { advantage: ["表演"] } };
    const background = { id: backgroundId, name: "潮岸樂手", abilities: ["dex", "wis", "cha"],
      feat: { id: featId }, skills: ["表演", "察覺"], tool: { fixed: "長笛" }, equipmentA: "長笛" };
    const invocation = { id: optionId, kind: "invocation", name: "礁鳴回聲", text: "你能從回聲感到魔力。",
      prereq: { level: 2 }, spell: { id: "detect-magic", use: "at-will" } };
    if (!(await UserContent.replaceLibrary({ ...library, feats: [feat], backgrounds: [background], classOptions: [invocation] })).ok) {
      throw new Error("Expected to attach the origin feat, background and invocation.");
    }
    applyStateObject({ class: classId, level: "5", background: backgroundId, race: "human",
      __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 2 }] } });
    openCharacterFeatures("invocations");
    return { background: document.getElementById("background").value,
      feat: document.getElementById("derived-feat-background")?.value,
      featEffects: getActiveEffectSources().filter(entry => entry.source.id === featId).length };
  }, { classId, backgroundId, featId, optionId });
  assert.deepEqual(result, { background: backgroundId, feat: featId, featEffects: 1 });
  assert.deepEqual(await page.evaluate(id => {
    const countBefore = UserContent.getClassOptionCount("invocations");
    const picked = UserContent.setClassOptionChecked("invocations", id, true, { notify: false });
    const countAfter = UserContent.getClassOptionCount("invocations");
    const source = SpellManagement.getSourceEntries().find(entry => entry.spellId === "detect-magic");
    return [picked, countAfter.selected - countBefore.selected, source?.spellClass];
  }, optionId), [true, 1, "warlock"]);
  await page.evaluate(() => {
    const data = collectStateObject();
    data.__multiclass.classes[0].level = 1;
    applyStateObject(data);
  });
  assert.deepEqual(await page.evaluate(({ featId, optionId }) => [
    UserContent.getActiveClassOptionSpells().length,
    collectStateObject().__userClassOptions.invocations.includes(optionId),
    getActiveEffectSources().filter(entry => entry.source.id === featId).length
  ], { featId, optionId }), [0, true, 1]);
  console.log("潮岸樂手與礁鳴回聲：背景專長只給一次，官方庫作品使用契術師名額，降級按職業等級停用。");
}

async function verifyItemAndCreatureReferences(page, classId) {
  const gearId = "user-item-tidepin1";
  const creatureId = "user-creature-tidegull";
  const creatureName = "潮尾鷗";
  const installed = await page.evaluate(async ({ classId, gearId, creatureId, creatureName }) => {
    const original = UserContent.getState();
    const record = UserContent.getClassRecord(classId);
    const n = record.featureSeq + 1;
    const feature = { n, level: 1, name: "潮鳥指路", text: `遇到{${creatureName}}時，你知道哪一側離岸最近。` };
    const classes = original.classes.map(item => item.id === classId
      ? { ...record, featureSeq: n, features: [...record.features, feature] } : item);
    const creature = { id: creatureId, name: creatureName, type: "beast", size: "small", alignment: "unaligned", cr: "0",
      ac: 11, initiative: 1, hp: { dice: "1d6" }, speed: { walk: 10, fly: 30 },
      abilities: { str: 4, dex: 12, con: 10, int: 2, wis: 12, cha: 5 }, passivePerception: 11 };
    const item = { id: gearId, name: "潮紋別針", kind: "wondrous", rarity: "uncommon", use: "worn",
      attunement: true, grants: { resistances: ["cold"] } };
    const definition = { ...original, classes, items: [item], creatures: [creature] };
    if (!(await UserContent.replaceLibrary(definition)).ok) throw new Error("Expected to attach the item and creature.");
    applyStateObject({ class: classId, level: "9", background: "soldier", race: "human" });
    openCharacterFeatures("class");
    return definition;
  }, { classId, gearId, creatureId, creatureName });
  await page.locator(`#character-features .bestiary-name-link[data-bestiary-creature="${creatureId}"]`).click();
  assert.match(await dialog(page).innerText(), new RegExp(creatureName, "u"));
  assert.equal(await page.evaluate(() => Inventory.getState().items.length), 0);
  await page.keyboard.press("Escape");
  await page.locator("#character-features-modal .app-dialog__close").click();
  await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
  await page.locator("#inventory-add").click();
  await dialog(page).getByRole("button", { name: "從資料庫選（1）" }).click();
  await dialog(page).locator(`input[name="inventory-library-pick"][value="${gearId}"]`).check();
  await action(page, "加入").click();
  const saved = await page.evaluate(id => {
    const item = Inventory.entries().find(item => item.magic?.id === id);
    Inventory.setWorn(item.uid, true);
    Inventory.setAttuned(item.uid, true);
    const share = collectShareState().__userContent;
    return { uid: item.uid, attuned: Inventory.getState().items[0].attuned,
      shared: [share.items.map(item => item.id), share.creatures.map(creature => creature.id)] };
  }, gearId);
  assert.equal(saved.attuned, true);
  assert.deepEqual(saved.shared, [[gearId], [creatureId]]);
  const after = await removeWithReview(page, page.evaluate(async ({ definition, uid }) => {
    const state = collectStateObject();
    if (!(await UserContent.replaceLibrary({ ...definition, items: [] })).ok) throw new Error("Expected to remove only the item template.");
    applyStateObject(state);
    const held = Inventory.getState().items.find(item => item.uid === uid);
    const active = getActiveEffectSources().some(entry => entry.source.kind === "item");
    return { held: held?.uid, active, size: Inventory.getState().items.length };
  }, { definition: installed, uid: saved.uid }));
  assert.deepEqual(after, { held: saved.uid, active: false, size: 1 });
  console.log("潮紋別針與潮尾鷗：主職能力可開資料卡，物品欄的實例保留，缺物品作品時暫停效果，分享均帶相依作品。");
}

async function verifyMainClassOptions(page, classId) {
  const { record, featureId } = await page.evaluate(async classId => {
    const original = UserContent.getClassRecord(classId);
    const n = original.featureSeq + 1;
    const feature = { n, level: 4, name: "潮紋路引", text: "休息時擇一條潮路。",
      optionSet: { mode: "single", changeOn: "rest", itemSeq: 2, items: [
        { n: 1, name: "寒潮", text: "寒流繞過你。", grants: { resistances: ["cold"] } },
        { n: 2, name: "雷潮", text: "浪頭帶走雷聲。", grants: { resistances: ["thunder"] } }
      ] } };
    const record = { ...original, featureSeq: n, features: [...original.features, feature] };
    if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to attach the class option set.");
    applyStateObject({ class: "fighter", level: "5", background: "soldier", race: "human",
      __multiclass: { enabled: true, classes: [{ classId, level: 4 }] } });
    openCharacterFeatures("class", null, { classId });
    return { record, featureId: `${classId}-f${n}` };
  }, classId);
  const firstId = featureId + "-o1";
  const nextId = featureId + "-o2";
  await page.locator(`#${firstId}`).check();
  // 找不到子職的長提示不會自動消失，先收掉才按得到右上角的「×」。
  await page.evaluate(() => AppDialog.dismissToasts());
  await page.locator("#character-features-modal .app-dialog__close").click();
  const readResistance = () => page.evaluate(() => getActiveEffectValues("resistances").map(entry => entry.value));
  assert.deepEqual(await readResistance(), ["cold"]);
  await page.evaluate(() => TabletopMode.setMode("tabletop"));
  await openRestTab(page);
  await page.locator('[data-rest="shortRest"]').click();
  await dialog(page).getByRole("checkbox", { name: "雷潮", exact: true }).check();
  await action(page, "取消").click();
  assert.deepEqual(await readResistance(), ["cold"]);
  await page.locator('[data-rest="shortRest"]').click();
  await dialog(page).getByRole("checkbox", { name: "雷潮", exact: true }).check();
  await action(page, "完成短休").click();
  await action(page, "結束").click();
  assert.deepEqual(await readResistance(), ["thunder"]);
  const picks = (share = false) => page.evaluate(({ featureId, share }) =>
    (share ? collectShareState() : collectStateObject()).__userContentPicks?.[featureId]?.options || [], { featureId, share });
  assert.deepEqual(await picks(true), [nextId]);
  await page.evaluate(classId => {
    const state = collectStateObject();
    state.__multiclass.classes.find(entry => entry.classId === classId).level = 3;
    applyStateObject(state);
  }, classId);
  assert.deepEqual(await readResistance(), []);
  assert.deepEqual(await picks(), [nextId]);
  assert.deepEqual(await picks(true), []);
  await removeWithReview(page, page.evaluate(async classId => {
    const state = collectStateObject();
    state.__multiclass.classes.find(entry => entry.classId === classId).level = 4;
    applyStateObject(state);
    if (!(await UserContent.removeClass(classId)).ok || !await saveAllFields()) throw new Error("Expected to save with the custom class missing.");
  }, classId));
  await boot(page, page.url());
  assert.deepEqual(await picks(), [nextId]);
  assert.deepEqual(await readResistance(), []);
  await page.evaluate(async record => {
    if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to restore the same custom class.");
  }, record);
  assert.deepEqual(await readResistance(), ["thunder"]);
  console.log("潮紋路引：兼職選項、短休取消與換選、降級、分享、缺件重開與恢復通過。");
}

async function classFeatPdfTexts(page, snapshot) {
  if (!await page.evaluate(() => typeof buildPdfFieldPayload === "function")) await page.addScriptTag({ url: "/pdf-field-map.js" });
  return page.evaluate(saved => {
    const state = saved || collectStateObject({ includeDerivedSpellRows: true });
    return ["official", "third-party"].flatMap(sheetTemplate => ["editable", "compact"].map(outputMode =>
      buildPdfFieldPayload(state, { sheetTemplate, outputMode })[sheetTemplate === "official" ? "feat-trat" : "feats1"]));
  }, snapshot);
}

async function verifyMainClassFeatChoice(page, classId) {
  const featId = "user-feat-tidebone";
  const { featureId, background } = await page.evaluate(async ({ classId, featId }) => {
    const library = UserContent.getState();
    const original = UserContent.getClassRecord(classId);
    const n = original.featureSeq + 1;
    const classRecord = { ...original, featureSeq: n + 2, features: [...original.features,
      { n, level: 4, name: "潮岸練習", text: "從長久練習中選擇一個專長。", feat: "general" },
      { n: n + 1, level: 5, name: "潮中追跡", text: "選擇一種作戰風格。", feat: "style" },
      { n: n + 2, level: 19, name: "潮之回應", text: "選擇一項傳奇恩惠。", feat: "epic" }
    ] };
    const feat = { id: featId, name: "潮骨之力", type: "general", effects: [{ name: "潮骨", text: "海浪傷不著骨頭。" }],
      grants: { resistances: { choose: 1, from: ["cold", "thunder"] } } };
    const definition = { ...library, feats: [...library.feats, feat], classes: library.classes.map(record => record.id === classId ? classRecord : record) };
    if (!(await UserContent.replaceLibrary(definition)).ok) throw new Error("Expected to attach the feat-granting class.");
    const background = library.backgrounds[0].id;
    applyStateObject({ class: classId, level: "4", background });
    TabletopMode.setMode("sheet");
    showTab("basic");
    return { featureId: `${classId}-f${n}`, background };
  }, { classId, featId });
  const source = page.locator(`#feats-area [data-source-key="${featureId}"] select`).first();
  const types = () => source.evaluate(select => [...new Set(Array.from(select.options)
    .filter(option => option.value).map(option => getFeatRules(option.value).type))].sort());
  assert.deepEqual(await types(), ["general"]);
  await openLibrary(page);
  const classes = await openKind(page, "classes");
  const openSlot = async expected => {
    await classes.locator(".user-library-item__edit").first().click();
    const feature = dialog(page).locator(".user-subclass-feature").filter({ hasText: "潮岸練習" });
    await feature.locator(":scope > summary").click();
    const toggle = feature.locator(".user-editor-fold > summary").filter({ hasText: "專長格（選填）" });
    assert.equal(await toggle.locator(".user-editor-fold__value").textContent(), expected);
    assert.equal(await toggle.evaluate(el => el.parentElement.open), false);
    await toggle.click();
    return feature.locator("fieldset").filter({ has: page.locator('input[id$="-feat-0"]') });
  };
  const slot = await openSlot("通用");
  const saveSlot = async () => {
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
  };
  const checked = () => slot.locator("input:checked").evaluateAll(inputs => inputs.map(input => input.value));
  assert.deepEqual(await checked(), ["general"]);
  assert.deepEqual(await slot.locator("label").allTextContents(), ["起源", "通用", "戰鬥風格", "傳奇恩惠"]);
  await slot.getByLabel("起源").check();
  const featToggle = dialog(page).locator(".user-subclass-feature[open] .user-editor-fold > summary").filter({ hasText: "專長格（選填）" });
  await featToggle.click();
  assert.match(await featToggle.innerText(), /起源、通用/u);
  await saveSlot();
  await page.setViewportSize({ width: 375, height: 812 });
  await openSlot("起源、通用");
  assert.deepEqual(await checked(), ["origin", "general"]);
  assert.ok(await slot.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await slot.getByLabel("起源").uncheck();
  await slot.getByLabel("通用").uncheck();
  await saveSlot();
  assert.equal(await source.count(), 0);
  await openSlot("");
  assert.deepEqual(await checked(), []);
  await slot.getByLabel("戰鬥風格").check();
  await slot.getByLabel("傳奇恩惠").check();
  await saveSlot();
  assert.deepEqual(await types(), ["style"], "未滿 19 級不列出傳奇恩惠");
  assert.equal(await page.evaluate(() => hasFightingStyleFeature()), true);
  await openSlot("戰鬥風格、傳奇恩惠");
  await slot.getByLabel("戰鬥風格").uncheck();
  await slot.getByLabel("傳奇恩惠").uncheck();
  await slot.getByLabel("起源").check();
  await slot.getByLabel("通用").check();
  await saveSlot();
  await action(page, "關閉").click();
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.deepEqual(await types(), ["general", "origin"]);
  assert.equal(await page.evaluate(() => hasFightingStyleFeature()), false);
  await source.selectOption("強韌體魄");
  const activeSlot = () => page.evaluate(key => getFeatUsageEntries().filter(entry => entry.spec.key === key && entry.usable)
    .map(entry => entry.value), featureId);
  assert.deepEqual(await activeSlot(), ["強韌體魄"]);
  for (const text of await classFeatPdfTexts(page)) assert.match(text, /^HP上限\+8$/mu, "自創主職 4 級的強韌體魄增加 8 點生命值上限");
  assert.equal(await page.evaluate(key => UserContent.setClassFeatSelection(key, "箭術"), featureId), false);
  await source.selectOption("魔法學徒");
  await page.locator(`#derived-feat-${featureId}-magic-initiate-class`).selectOption("wizard");
  for (const text of await classFeatPdfTexts(page)) assert.match(text, /法師表2戲1環/u, "魔法學徒沿用職業專長格的法表");
  await source.selectOption(featId);
  assert.deepEqual(await activeSlot(), [featId]);
  const classRecord = await page.evaluate(({ classId, background }) => {
    applyStateObject({ class: "fighter", level: "4", background, race: "human",
      __multiclass: { enabled: true, classes: [{ classId, level: 5 }] } });
    return UserContent.getClassRecord(classId);
  }, { classId, background });
  const subchoiceId = `derived-feat-${featureId}-user-pick-resistances-1`;
  await page.locator('#feats-area [data-source-key="fighter-level-4"] select').first().selectOption("強韌體魄");
  await source.selectOption(featId);
  await page.locator(`#${subchoiceId}`).selectOption("cold");
  const snapshot = () => page.evaluate(({ featureId, subchoiceId }) => {
    const saved = collectStateObject();
    const share = collectShareState();
    return { pick: saved.__userContentPicks?.[featureId]?.feat,
      duplicateControl: Object.hasOwn(saved, `feat-choice-${featureId}`),
      owned: getFeatUsageEntries().filter(entry => entry.usable).map(entry => entry.value),
      works: share.__userContent?.feats?.map(feat => feat.id) || [],
      sharedSubchoice: share[subchoiceId],
      resistances: getActiveEffectValues("resistances").map(entry => entry.value) };
  }, { featureId, subchoiceId });
  const active = await snapshot();
  assert.deepEqual(active.pick, [featId]);
  assert.equal(active.duplicateControl, false);
  assert.ok(active.owned.includes(featId));
  assert.ok(active.owned.includes("強韌體魄"));
  assert.deepEqual(active.resistances, ["cold"]);
  assert.equal(active.owned.filter(id => id === "user-feat-docksong").length, 1);
  assert.ok(active.works.includes(featId));
  for (const text of await classFeatPdfTexts(page)) {
    assert.equal(text.split("\n").filter(line => line === "潮骨之力").length, 1, "兼職的自創專長只印一次名稱");
    assert.match(text, /^HP上限\+18$/mu, "起始職業的強韌體魄依戰士 4 級與自創兼職 5 級的總等級計算");
    assert.doesNotMatch(text, /user-feat-|cold/u);
  }
  assert.deepEqual(await page.evaluate(id => getFeatChoiceSpecs().filter(spec => spec.classId === id).map(spec => spec.type), classId),
    [["origin", "general"], "style"]);
  const shareUrl = new URL(page.url());
  shareUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
  const viewer = await page.context().browser().newPage();
  try {
    await boot(viewer, shareUrl.href);
    await viewer.waitForFunction(() => SHARE_MODE === true && getFeatUsageEntries().some(entry => entry.usable && entry.value === "user-feat-tidebone"));
    assert.deepEqual(await viewer.evaluate(() => getActiveEffectValues("resistances").map(entry => entry.value)), ["cold"]);
    await assertShareStorageIsolated(viewer);
    assert.equal(await viewer.evaluate(id => UserContent.setClassFeatSelection(id, ""), featureId), false);
  } finally {
    await viewer.close();
  }
  await page.evaluate(async id => {
    const saved = collectStateObject();
    saved.__multiclass.classes.find(entry => entry.classId === id).level = 3;
    applyStateObject(saved);
    if (!await saveAllFields()) throw new Error("Expected to save the lowered class level.");
  }, classId);
  await boot(page, page.url());
  const lowered = await snapshot();
  assert.deepEqual(lowered.pick, [featId]);
  assert.ok(!lowered.owned.includes(featId));
  assert.ok(!lowered.works.includes(featId));
  assert.equal(lowered.sharedSubchoice, undefined);
  assert.deepEqual(lowered.resistances, []);
  for (const text of await classFeatPdfTexts(page)) assert.doesNotMatch(text, /潮骨之力/u, "降級保留的專長不印出");
  await removeWithReview(page, page.evaluate(async ({ classId, background, classRecord }) => {
    const saved = collectStateObject();
    if (!(await UserContent.removeClass(classId)).ok || !(await UserContent.saveClass(classRecord)).ok) throw new Error("Expected to restore the class.");
    applyStateObject({ ...saved, class: classId, level: "19", background,
      __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 1 }] } });
  }, { classId, background, classRecord }));
  const high = await snapshot();
  assert.ok(high.owned.includes(featId));
  assert.deepEqual(high.resistances, ["cold"]);
  assert.deepEqual(await page.evaluate(id => getFeatChoiceSpecs().filter(spec => spec.classId === id).map(spec => spec.type), classId),
    [["origin", "general"], "style", "epic"]);
  assert.deepEqual(await types(), ["general", "origin"]);
  console.log("潮岸練習：主職專長類別、背景起源專長、缺件與降級保存、重開和分享通過。");
}

async function verifyStartingEquipment(page, classId) {
  const gearId = "user-item-shorekit";
  await page.evaluate(async gearId => {
    const library = UserContent.getState();
    const item = { id: gearId, name: "岸行護片", kind: "wondrous", rarity: "common", use: "carried" };
    if (!(await UserContent.replaceLibrary({ ...library, items: [item] })).ok) throw new Error("Expected to attach equipment template.");
  }, gearId);
  await openLibrary(page);
  const classes = await openKind(page, "classes");
  await classes.locator(".user-library-item__edit").first().click();
  await setting(page, "#user-cl-equipment-on").click();
  await page.getByLabel("設定起始裝備", { exact: true }).check();
  await action(page, "編輯裝備清單").click();
  const addGear = async name => {
    await dialog(page).getByRole("searchbox", { name: "搜尋物品" }).fill(name);
    await dialog(page).getByLabel("物品", { exact: true }).selectOption({ label: name });
    await action(page, "加入物品").click();
  };
  await addGear("繩索");
  await addGear("岸行護片");
  await page.getByLabel("繩索的數量", { exact: true }).fill("2");
  await page.getByLabel("岸行護片的數量", { exact: true }).fill("2");
  await action(page, "套用").click();
  assert.equal(await dialog(page).getByLabel("繩索的數量", { exact: true }).count(), 0);
  await action(page, "編輯裝備清單").click();
  await action(page, "移除繩索").click();
  await action(page, "取消").click();
  await dialog(page).getByText("已加入 2 筆物品。", { exact: true }).waitFor();
  await page.locator("#user-cl-equipment-A-gold").fill("5");
  await page.locator("#user-cl-equipment-B-gold").fill("50");
  await action(page, "儲存職業").click();
  await page.waitForFunction(id => UserContent.getClassRecord(id)?.equipment?.A.items.length === 2, classId);
  await action(page, "關閉").click();
  await page.evaluate(() => openCharacterFeatures("creation"));
  const pane = page.locator("#class-creation-panel");
  const packageButton = key => pane.locator(`[data-starting-equipment="${key}"][data-starting-class-id="${classId}"]:visible`);
  const holdings = () => page.evaluate(() => ({
    total: MoneyTracker.readTotal(),
    items: Inventory.getState().items.map(item => ({ uid: item.uid, id: item.magic?.id || item.itemId, quantity: item.quantity }))
  }));
  const before = await holdings();
  await packageButton("A").click();
  assert.match(await dialog(page).innerText(), /繩索 ×2/u);
  await action(page, "取消").click();
  assert.deepEqual(await holdings(), before);
  await packageButton("A").click();
  await action(page, "取得").click();
  const withA = await holdings();
  assert.equal(withA.total, before.total + 500);
  assert.equal(withA.items.find(item => item.id === "繩索").quantity, 2);
  const magicItems = withA.items.filter(item => item.id === gearId);
  assert.deepEqual(magicItems.map(item => item.quantity), [1, 1]);
  assert.equal(new Set(magicItems.map(item => item.uid)).size, 2);
  await packageButton("B").click();
  await action(page, "取得").click();
  const withB = await holdings();
  assert.deepEqual(withB, { ...withA, total: withA.total + 5000 });
  await page.locator("#character-features-modal .app-dialog__close").click();
  const issues = await page.evaluate(async ({ classId, gearId }) => {
    const library = UserContent.getState();
    const original = UserContent.getClassRecord(classId);
    const template = UserContent.getItemRecord(gearId);
    const otherRole = { class: "fighter", level: "1", __multiclass: { enabled: true, classes: [{ classId, level: 1 }] } };
    const gearState = collectStateObject();
    applyStateObject({ ...gearState, ...otherRole });
    openCharacterFeatures("creation", null, { classId });
    const tableToggle = document.querySelector('#class-creation-panel [data-class-view-action="creation-table"]');
    tableToggle.click();
    const preview = document.querySelector("#classViewCreation");
    const previewOnly = preview.textContent.includes("岸行護片") && !preview.querySelector("[data-starting-equipment]");
    const share = UserContent.getShareState(otherRole);
    const shareIncludesWork = share.items.some(item => item.id === gearId);
    const collision = { ...library, items: [{ ...template, text: "裝置上目前的另一件作品。" }] };
    const incoming = { version: 2, classes: [original], items: [template] };
    if (!(await UserContent.replaceLibrary(collision)).ok) throw new Error("Expected to prepare intentional ID collision.");
    const merged = await UserContent.mergeLibrary(incoming);
    const resultClass = merged.added.find(item => item.kind === "classes");
    const resultItem = merged.added.find(item => item.kind === "items");
    const mapped = UserContent.getClassRecord(resultClass.id).equipment.A.items.find(item => item.kind === "magic").id === resultItem.id;
    const repeated = await UserContent.mergeLibrary(incoming);
    return { previewOnly, shareIncludesWork, mapped, repeated: repeated.added.length };
  }, { classId, gearId });
  assert.deepEqual(issues, { previewOnly: true, shareIncludesWork: true, mapped: true, repeated: 0 });
  console.log("岸行護片：編輯器 A／B、取消、物品個別實例、兼職預覽、金幣、分享與撞號匯入通過。");
}

async function testLargeClassLists(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await boot(page, url);
    const { id, spellCount, itemCount } = await page.evaluate(async () => {
      const id = UserContent.createClassId();
      const limit = UserContent.getClassEditorOptions().spellcasting.limits.spellList;
      const spells = SpellCatalog.getAllSpells().slice(1 - limit).map(spell => spell.spellId);
      spells.push("custom-spell-missing1");
      const items = Array.from({ length: Inventory.LIMITS.items }, (_, i) => ({ kind: "gear", id: "繩索", quantity: i + 1 }));
      const work = { id, name: "典藏師", shortName: { narrow: "典", medium: "典藏", pdf: "典藏" },
        hitDie: 8, primaryAbility: { all: ["感知"] }, saves: ["感知", "敏捷"],
        skills: { choose: 2, from: "any" }, proficiencies: {}, multiclass: {}, features: [], featureSeq: 0, subclassLevels: [],
        spellcasting: { progression: "full", ability: "wis", prepared: [{ level: 1, value: 1 }], cantrips: [], spells },
        equipment: { A: { items, gold: 0 }, B: { gold: 1 } } };
      if (!(await UserContent.replaceLibrary({ version: 5, classes: [work] })).ok) throw new Error("載入長清單失敗");
      return { id, spellCount: spells.length, itemCount: items.length };
    });
    for (const width of [320, 375, 1280]) {
      await page.setViewportSize({ width, height: 812 });
      await page.evaluate(classId => { void UserClassEditor.open({ classId }); }, id);
      for (const [id, count] of [["#user-cl-casting", spellCount], ["#user-cl-equipment-on", itemCount]]) {
        const toggle = setting(page, id);
        assert.ok((await toggle.innerText()).includes(String(count)));
        assert.ok(await toggle.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await toggle.click();
      }
      await dialog(page).getByText(`已選 ${spellCount} 個可選法術。`, { exact: true }).waitFor();
      await dialog(page).getByText(`已加入 ${itemCount} 筆物品。`, { exact: true }).waitFor();
      assert.equal(await dialog(page).locator('.spellbook-option, input[id^="user-cl-equipment-quantity-"]').count(), 0);
      await action(page, "編輯可選法術").click();
      await action(page, "只看已選").click();
      assert.equal(await dialog(page).getByRole("checkbox").count(), 50);
      await dialog(page).getByLabel("篩選環階").selectOption("9");
      assert.ok(await dialog(page).getByRole("checkbox", { checked: true }).count());
      await action(page, "套用").click();
      await action(page, "編輯裝備清單").click();
      assert.equal(await action(page, "加入物品").isDisabled(), true);
      const quantity = dialog(page).locator('input[id^="user-cl-equipment-quantity-"]').last();
      await quantity.fill("0");
      await action(page, "套用").click();
      assert.equal(await quantity.getAttribute("aria-invalid"), "true");
      assert.ok(await dialog(page).locator(".user-class-equipment-list").evaluate(list =>
        list.scrollHeight > list.clientHeight && list.scrollWidth <= list.clientWidth + 1));
      await action(page, "取消").click();
      await action(page, "儲存職業").click();
      await page.locator("#user-cl-name").waitFor({ state: "hidden" });
      const saved = await page.evaluate(id => UserContent.getClassRecord(id), id);
      assert.equal(saved.spellcasting.spells.length, spellCount);
      assert.ok(saved.spellcasting.spells.includes("custom-spell-missing1"));
      assert.equal(saved.equipment.A.items.at(-1).quantity, itemCount);
    }
    console.log(`長清單：${spellCount} 個法術、${itemCount} 筆裝備在手機與桌機的編輯、驗證與儲存通過。`);
  } finally { await page.context().close(); }
}

async function testCasting(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await setting(page, "#user-cl-short-narrow").click();
    await setting(page, "#user-cl-subclass-levels-error").click();
    await page.locator("#user-cl-short-narrow").focus();
    for (const id of ["user-cl-short-medium", "user-cl-short-pdf"]) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.id), id);
    }
    const shortFieldsAligned = await page.evaluate(async () => {
      await document.fonts?.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const [narrow, medium, pdf] = ["narrow", "medium", "pdf"].map(key =>
        document.getElementById("user-cl-short-" + key).getBoundingClientRect());
      return narrow.top === medium.top && narrow.right < medium.left && pdf.top > medium.top;
    });
    assert.ok(shortFieldsAligned, "手機的簡稱是一字在左、兩字在右、PDF 在下一行。");
    const rows = await dialog(page).locator('input[id^="user-cl-subclass-levels-"]').evaluateAll(inputs => {
      const counts = new Map();
      for (const input of inputs) {
        const top = input.getBoundingClientRect().top;
        counts.set(top, (counts.get(top) || 0) + 1);
      }
      return [...counts.values()];
    });
    assert.equal(rows.reduce((total, count) => total + count, 0), 20);
    assert.ok(rows.length > 1 && rows[0] > 1 && rows.slice(0, -1).every(count => count === rows[0]) && rows.at(-1) <= rows[0],
      `手機的子職能力等級應以一致欄數分成多行（末行可不足）。實測 ${rows.join("／")}`);
    await fillClassBasics(page, "霧燈匠");
    await setting(page, "#user-cl-casting").click();
    await page.locator("#user-cl-casting").selectOption("half");
    assert.deepEqual(await page.locator("#user-cl-casting-ability option").evaluateAll(options => options.map(o => o.value)),
      ["", "str", "dex", "con", "int", "wis", "cha"]);
    await page.locator("#user-cl-casting-ability").selectOption("int");
    await page.locator("#user-cl-casting-list").selectOption("wizard");
    await page.locator("#user-cl-casting-cantrips-1").fill("0");
    await page.locator("#user-cl-casting-cantrips-4").fill("2");
    await page.locator("#user-cl-casting-prepared-1").fill("2");
    await page.locator("#user-cl-casting-prepared-3").fill("3");
    await action(page, "編輯可選法術").click();
    const rings = dialog(page).getByLabel("篩選環階");
    await rings.selectOption("0");
    const cantrip = dialog(page).getByRole("checkbox").first();
    await cantrip.check();
    await rings.selectOption("1");
    await dialog(page).getByRole("searchbox", { name: "搜尋法術名稱" }).fill("煉獄叱喝");
    await dialog(page).getByRole("checkbox", { name: "選擇煉獄叱喝" }).check();
    await action(page, "套用").click();
    await dialog(page).getByText("已選 2 個可選法術。", { exact: true }).waitFor();
    await action(page, "編輯可選法術").click();
    await action(page, "只看已選").click();
    assert.equal(await dialog(page).getByRole("checkbox").count(), 2);
    await dialog(page).getByRole("checkbox", { name: "選擇煉獄叱喝" }).click();
    assert.equal(await dialog(page).getByRole("checkbox").count(), 1);
    await action(page, "取消").click();
    await action(page, "儲存職業").click();
    await page.waitForFunction(() => UserContent.getClasses()[0]?.name === "霧燈匠");
    const id = await page.evaluate(() => UserContent.getClasses()[0].id);
    await action(page, "關閉").click();
    await page.evaluate(id => applyStateObject({ class: id, level: "3", background: "soldier", race: "tiefling", "tiefling-legacy": "infernal", int: "16" }), id);
    assert.deepEqual(await page.evaluate(id => ({
      slots: getCharacterSpellSlots().slots.slice(0, 2),
      limits: SpellManagement.getLimits({ classId: id }),
      eligible: SpellCatalog.getSpellIds(id, 1).includes("hellish-rebuke"),
      borrowed: SpellCatalog.getSpellIds(id, 1).includes("magic-missile"),
      wizard: !document.getElementById("spellbook-card").hidden,
      freeRace: SpellManagement.getSourceEntries().some(entry => entry.spellId === "hellish-rebuke" && entry.freeUses === 1)
    }), id), { slots: [3, 0], limits: { cantrips: 0, prepared: 3, maxLevel: 1 }, eligible: true, borrowed: true, wizard: false, freeRace: true });
    await page.evaluate(() => showTab("spells"));
    await page.locator("#spellcasting-ability").selectOption("int");
    await page.locator("#spell-prepare").click();
    await dialog(page).getByRole("searchbox", { name: "搜尋法術名稱" }).fill("煉獄叱喝");
    await dialog(page).getByRole("checkbox", { name: "選擇煉獄叱喝" }).check();
    await action(page, "儲存").click();
    assert.deepEqual(await page.evaluate(id => ({
      count: SpellManagement.getPreparationCounts(undefined, { classId: id }).prepared,
      sources: SpellManagement.getEntries({ availableOnly: true }).filter(entry => entry.spellId === "hellish-rebuke")
        .map(entry => [entry.spellClass, entry.spellSource, entry.freeUses ?? null])
    }), id), { count: 1, sources: [["", "race", 1], [id, "", null]] });

    const dual = await page.evaluate(id => {
      const backup = collectStateObject();
      applyStateObject({ ...backup, __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 2 }, { classId: "warlock", level: 2 }] } });
      SpellManagement.addPlayerSpell("magic-missile", { spellClass: id });
      SpellManagement.addPlayerSpell("magic-missile", { spellClass: "wizard" });
      return { slots: getCharacterSpellSlots(), owners: SpellManagement.getPlayerEntries()
        .filter(entry => entry.spellId === "magic-missile").map(entry => entry.spellClass),
        secondRing: classCanAccessSpellLevel({ classId: id, level: 3 }, 2) };
    }, id);
    assert.deepEqual(dual.slots.slots.slice(0, 2), [4, 3]);
    assert.deepEqual(dual.slots.pact, { level: 1, count: 2 });
    assert.deepEqual(dual.owners, [id, "wizard"]);
    assert.equal(dual.secondRing, false);
    await page.evaluate(() => showTab("basic"));
    await page.locator("#level").selectOption("4");
    const owners = () => page.evaluate(() => SpellManagement.getPlayerEntries()
      .filter(entry => entry.spellId === "magic-missile").map(entry => entry.spellClass));
    assert.deepEqual(await owners(), [id, "wizard"]);
    const manual = await page.evaluate(async () => {
      await SpellManagement.setManual(true, { confirm: false });
      return { saved: await saveAllFields(), backup: collectStateObject().__spellManagement, share: collectShareState().__spellManagement };
    });
    assert.equal(manual.saved, true);
    assert.deepEqual(manual.backup.automaticPreparations.entries.filter(entry => entry.spellId === "magic-missile")
      .map(entry => entry.spellClass), [id, "wizard"]);
    assert.equal(manual.share.automaticPreparations, undefined);
    await boot(page, url);
    await page.waitForFunction(() => SpellManagement.isManual());
    await page.evaluate(() => SpellManagement.setManual(false, { confirm: false }));
    assert.deepEqual(await owners(), [id, "wizard"]);

    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, url + hash);
      await viewer.waitForFunction(() => SHARE_MODE === true && SpellManagement.getPlayerEntries().length > 1);
      assert.deepEqual(await viewer.evaluate(id => {
        const entries = SpellManagement.getPlayerEntries();
        const selected = entries.find(entry => entry.spellClass === id && entry.spellId === "magic-missile");
        const added = SpellManagement.addPlayerSpell("shield", { spellClass: id });
        const removed = SpellManagement.removePlayerSpell(selected);
        const replacement = SpellManagement.setPlayerEntries(entries.filter(entry => entry.spellClass !== id));
        return [added, removed, replacement.length, entries.length];
      }, id).then(([added, removed, size, expected]) => [added, removed, size === expected]), [false, false, true]);
    } finally {
      await viewer.close();
    }

    await verifyGrantedCustomSpell(page, id);
    await verifyMainClassSpellGrant(page, id);
    console.log("霧燈匠：手機建立半施法、法術清單與名額、種族免費來源、兼職合併法術位與獨立契約位通過。");
  } finally {
    await page.close();
  }
}

async function verifyGrantedCustomSpell(page, id) {
  const spell = "custom-spell-mistglow01";
  const race = "user-race-mistfolk";
  const key = `${race}-t1-s1`;
  const hasPrepared = await page.evaluate(async ({ id, spell, race }) => {
    const previous = collectStateObject();
    const library = UserContent.getLibrary();
    const result = await UserContent.replaceLibrary({ ...library,
      spells: [{ spellId: spell, nameZh: "霧光", level: 1, school: "塑能", castingTime: "action", ritual: false,
        rangeType: "touch", rangeFeet: 10, verbal: true, somatic: true, material: false, duration: "instant",
        concentration: false, description: "手心亮起微光。", classes: [id] }],
      races: [{ id: race, name: "霧原族", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
        traits: [{ n: 1, level: 5, name: "霧光天賦", text: "你可以喚出霧光。", spellSeq: 1,
          spells: [{ n: 1, spell, use: "longRest" }] }] }]
    });
    if (!result.ok) throw new Error("Expected to attach the custom spell and race.");
    applyStateObject({ ...previous, race });
    return SpellManagement.addPlayerSpell(spell, { spellClass: id });
  }, { id, spell, race });
  assert.equal(hasPrepared, true);
  const freeUse = () => page.evaluate(key => SpellManagement.getFreeUse(key, 0), key);
  const slotsUsed = () => page.evaluate(() => collectStateObject().__spellSlotsUsed || {});
  const before = await slotsUsed();
  const switchModes = () => page.evaluate(async () => {
    await SpellManagement.setManual(true, { confirm: false });
    await SpellManagement.setManual(false, { confirm: false });
  });
  await switchModes();
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  const grant = page.locator(`#tabletop-selected-spells button[data-spell-source-key="${key}"]`);
  await page.waitForFunction(spell => document.querySelectorAll(`#tabletop-selected-spells button[data-spell-id="${spell}"]`).length === 2, spell);
  async function openCast() {
    await grant.click();
    await action(page, "施法").click();
    await dialog(page).locator('input[value="free"]').check();
    assert.match(await dialog(page).innerText(), /使用 1 次免費施法，來源為霧光天賦（霧原族）/u);
  }
  await openCast();
  await action(page, "取消").click();
  assert.equal(await freeUse(), false);
  await openCast();
  await action(page, "施法").click();
  await page.locator(".app-toast__message").filter({ hasText: "已使用 1 次免費施法，來源為霧光天賦（霧原族）" }).waitFor();
  assert.equal(await freeUse(), true);
  assert.deepEqual(await slotsUsed(), before);
  await switchModes();
  assert.equal(await freeUse(), true);
  const original = await page.evaluate(() => UserContent.getLibrary());
  await removeWithReview(page, page.evaluate(async () => {
    await UserContent.replaceLibrary({ ...UserContent.getLibrary(), spells: [] });
    await saveAllFields();
  }));
  await boot(page, page.url());
  assert.equal(await page.evaluate(key => collectStateObject().__spellManagement.freeUses[key], key), 1);
  await page.evaluate(library => UserContent.replaceLibrary(library), original);
  await boot(page, page.url());
  assert.equal(await freeUse(), true);
  assert.equal(await page.evaluate(spell => SpellManagement.getPlayerEntries().some(entry => entry.spellId === spell), spell), true);
  await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
  await page.locator("#race").selectOption("human");
  assert.equal(await page.evaluate(key => collectStateObject().__spellManagement.freeUses[key], key), undefined);
}

async function verifyMainClassSpellGrant(page, classId) {
  const spellId = "custom-spell-mist-thread";
  const advancedSpellId = "custom-spell-mist-trail";
  const { grantKey, record } = await page.evaluate(async ({ classId, spellId, advancedSpellId }) => {
    const library = UserContent.getState();
    const original = UserContent.getClassRecord(classId);
    const n = original.featureSeq + 1;
    const feat = { n, level: 4, name: "借霧燈", text: "你學會將燈光纏成一條細線。",
      spellSeq: 3, spells: [{ n: 1, spell: spellId, use: "shortRest" },
        { n: 2, spell: advancedSpellId, level: 5, use: "longRest" },
        { n: 3, spell: "hellish-rebuke", use: "shortRest" }], spellAbility: { kind: "sheet" } };
    const record = { ...original, featureSeq: n, features: [...original.features, feat] };
    const spell = { spellId, nameZh: "霧紗光線", level: 1, school: "塑能", castingTime: "action", ritual: false,
      rangeType: "touch", rangeFeet: 10, verbal: true, somatic: true, material: false, duration: "instant",
      concentration: false, description: "光線照亮指尖。作一次難度 {法術DC} 的豁免。", classes: [classId, "wizard"] };
    const definitions = { ...library, classes: library.classes.map(item => item.id === classId ? record : item),
      spells: [...library.spells, spell, { ...spell, spellId: advancedSpellId, nameZh: "深霧結路" }] };
    if (!(await UserContent.replaceLibrary(definitions)).ok) throw new Error("Expected to attach class spell grants.");
    applyStateObject({ class: "wizard", level: "2", background: "soldier", race: "human", int: "12", wis: "18",
      "spellcasting-ability": "int",
      __multiclass: { enabled: true, classes: [{ classId, level: 4, options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }] } });
    return { grantKey: `${classId}-f${n}-s1`, record };
  }, { classId, spellId, advancedSpellId });
  assert.deepEqual(await page.evaluate(({ classId, spellId }) => {
    const select = document.getElementById(`spellcasting-ability-mc-${classId}`);
    const check = value => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const grant = SpellManagement.getSourceEntries().find(entry => entry.spellId === spellId);
      return [getCharacterSpellcastingAbility(classId, collectStateObject()), TabletopSpells.getResolutionCastNumbers(grant, {}).ability];
    };
    return ["str", "dex", "con", "wis"].map(check);
  }, { classId, spellId }), [["str", "str"], ["dex", "dex"], ["con", "con"], ["wis", "wis"]]);
  assert.deepEqual(await page.evaluate(({ classId, spellId }) => {
    const grant = SpellManagement.getSourceEntries().find(entry => entry.spellId === spellId);
    const active = SpellManagement.addPlayerSpell(spellId, { spellClass: "wizard" });
    const covered = SpellManagement.addPlayerSpell(spellId, { spellClass: classId });
    return [grant.spellClass, grant.freeUsesRecover, active, covered,
      SpellManagement.getPreparationCounts(undefined, { classId }).prepared,
      SpellManagement.getPreparationCounts(undefined, { classId: "wizard" }).prepared];
  }, { classId, spellId }), [classId, "short", true, false, 0, 1]);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  await page.locator(`#tabletop-selected-spells button[data-spell-source-key="${grantKey}"]`).click();
  assert.match(await dialog(page).innerText(), /感知.*DC 15/u);
  await action(page, "施法").click();
  await dialog(page).locator('input[value="free"]').check();
  await action(page, "施法").click();
  assert.equal(await page.evaluate(key => SpellManagement.getFreeUse(key, 0), grantKey), true);
  await page.evaluate(() => {
    if (!DiceRoller.isEnabled()) DiceRoller.setEnabled(true);
  });
  const builtinGrantKey = grantKey.replace(/-s1$/u, "-s3");
  await page.locator(`#tabletop-selected-spells button[data-spell-source-key="${builtinGrantKey}"]`).click();
  await action(page, "施法").click();
  assert.match(await dialog(page).innerText(), /使用 1 次免費施法，來源為借霧燈（霧燈匠）/u);
  await action(page, "施法").click();
  const resultView = page.locator("#dice-roller-stage");
  await resultView.getByText("。已使用 1 次免費施法，來源為借霧燈（霧燈匠）。").waitFor();
  await page.locator("#dice-roller-close").click();
  await page.locator("#dice-roller-modal").waitFor({ state: "hidden" });
  await shortRest(page);
  assert.equal(await page.evaluate(key => SpellManagement.getFreeUse(key, 0), grantKey), false);
  const share = await page.evaluate(() => collectShareState().__userContent.spells.map(spell => spell.spellId));
  assert.ok(share.includes(spellId));
  assert.ok(!share.includes(advancedSpellId));
  await page.evaluate(id => {
    const data = collectStateObject();
    data.__multiclass.classes.find(entry => entry.classId === id).level = 3;
    applyStateObject(data);
  }, classId);
  assert.equal(await page.evaluate(key => SpellManagement.getSourceEntries().some(entry => entry.sourceKey === key), grantKey), false);
  await page.evaluate(record => {
    const data = collectStateObject();
    data.__multiclass.classes.find(entry => entry.classId === record.id).level = 4;
    applyStateObject(data);
  }, record);
  await removeWithReview(page, page.evaluate(async ({ record, grantKey }) => {
    SpellManagement.setFreeUse(grantKey, 0, true);
    if (!(await UserContent.removeClass(record.id)).ok) throw new Error("Expected to remove the class.");
    if (!await saveAllFields()) throw new Error("Expected to save with the class missing.");
  }, { record, grantKey }));
  await boot(page, page.url());
  assert.equal(await page.evaluate(key => collectStateObject().__spellManagement.freeUses[key], grantKey), 1);
  await page.evaluate(async record => {
    if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to restore the spell-granting class.");
  }, record);
  assert.equal(await page.evaluate(key => SpellManagement.getSourceEntries().some(entry => entry.sourceKey === key), grantKey), true);
  assert.equal(await page.evaluate(key => SpellManagement.getFreeUse(key, 0), grantKey), true);
  const originalSpell = await removeWithReview(page, page.evaluate(async spellId => {
    const original = UserContent.getSpellRecord(spellId);
    if (!(await UserContent.removeSpell(spellId)).ok) throw new Error("Expected to remove the spell work.");
    return original;
  }, spellId));
  await openLibrary(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), action(page, "從檔案加入房規").click()]);
  await chooser.setFiles({ name: "mist-thread.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ __saveVersion: 8, __userContent: { version: 2, spells: [originalSpell] } })) });
  await action(page, "合併並匯入").click();
  await page.waitForFunction(key => SpellManagement.getSourceEntries().some(entry => entry.sourceKey === key), grantKey);
  assert.equal(await page.evaluate(key => SpellManagement.getSourceEntries().some(entry => entry.sourceKey === key), grantKey), true);
  assert.equal(await page.evaluate(key => SpellManagement.getFreeUse(key, 0), grantKey), true);
  console.log("借霧燈：兼職獲得的法術、施法屬性與名額、短休恢復、缺件及分享通過。");
}

async function testClassOptionChoices(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await boot(page, url);
    await openLibrary(page);
    const classes = await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, "巡潮者");
    const intro = "守望潮線。\n<潮聲> & 航道";
    await page.locator("#user-cl-intro").fill(intro);
    await action(page, "＋新增能力").click();
    await page.locator("#user-cl-feature-1-level").fill("2");
    await page.locator("#user-cl-feature-1-name").fill("潮汐訓練");
    const summary = dialog(page).locator(".user-subclass-feature > summary").first();
    assert.equal(await summary.textContent(), "2 級　潮汐訓練");
    await summary.click();
    await action(page, "儲存職業").click();
    const text = page.locator("#user-cl-feature-1-text");
    assert.equal(await text.evaluate(el => document.activeElement === el), true);
    await text.fill("選擇一種訓練。");
    await action(page, "＋ 新增玩家選項").click();
    const guide = dialog(page).locator(".user-subclass-optionset__guide:visible");
    assert.match(await guide.innerText(), /二選一範例/u);
    const options = dialog(page).locator(".user-subclass-option-item");
    for (const [index, [label, choice]] of [["戰技", "style"], ["自然之聲", "druid"]].entries()) {
      const option = options.nth(index);
      await option.locator('input[id*="-option-name-"]').fill(label);
      await option.locator("textarea").fill("研習" + label);
      await option.getByLabel("選這項後，玩家還要選什麼？").selectOption(choice);
    }
    assert.deepEqual(await guide.locator("div").allTextContents(), ["戰技 → 選 1 個戰鬥風格專長", "自然之聲 → 選 2 種德魯伊戲法"]);
    await dialog(page).getByRole("radio", { name: "指定可選數量" }).check();
    assert.match(await guide.innerText(), /儲存後會移除/u);
    await dialog(page).getByRole("radio", { name: "單選" }).check();
    assert.match(await guide.innerText(), /自然之聲 → 選 2 種德魯伊戲法/u);
    const fits = () => dialog(page).locator(".app-dialog__body").evaluate(el => el.scrollWidth <= el.clientWidth + 1);
    assert.ok(await fits());
    await summary.click();
    await action(page, "＋新增能力").click();
    assert.equal(await text.isVisible(), false);
    await page.locator("#user-cl-feature-2-name").fill("辨潮");
    await page.locator("#user-cl-feature-2-text").fill("辨認潮汐。");
    await action(page, "儲存職業").click();
    await classes.locator(".user-library-item__edit").click();
    assert.equal(await page.locator("#user-cl-intro").inputValue(), intro);
    assert.equal(await dialog(page).locator(".user-subclass-feature[open]").count(), 0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await summary.click();
    await dialog(page).locator(".user-subclass-feature[open] .user-editor-fold > summary").filter({ hasText: "玩家選項" }).click();
    assert.equal(await options.nth(1).getByLabel("選這項後，玩家還要選什麼？").inputValue(), "druid");
    await options.nth(1).getByRole("button", { name: "上移這個選項" }).click();
    assert.equal(await guide.locator("div").first().textContent(), "自然之聲 → 選 2 種德魯伊戲法");
    assert.ok(await fits());
    await action(page, "儲存職業").click();
    await action(page, "關閉").click();
    const classId = await page.evaluate(() => {
      const id = UserContent.getClasses()[0].id;
      applyStateObject({ class: id, level: "2" });
      showTab("basic");
      openCharacterFeatures("class");
      return id;
    });
    assert.deepEqual(await page.locator("#classCreationInfo .class-feature-tagline p").allTextContents(), intro.split("\n"));
    const feature = classId + "-f1";
    const style = feature + "-o1";
    const magic = feature + "-o2";
    const row = page.locator(`#feats-area [data-source-key="${style}"] select`).first();
    const spells = target => target.evaluate(() => UserContent.getActiveGrantedSpells().map(entry => entry.spellId));
    const close = () => page.locator("#character-features-modal .app-dialog__close").click();
    await page.locator("#" + style).check();
    await page.locator(`[data-class-feature-additional="${style}"] select`).selectOption("箭術");
    await page.locator(`[data-class-feature-additional="${style}"] button`).click();
    await action(page, "關閉").click();
    await close();
    assert.equal(await row.inputValue(), "箭術");
    const styleActive = () => page.evaluate(() => hasFightingStyleFeature()
      && getFeatUsageEntries().some(entry => entry.usable && entry.value === "箭術"));
    assert.ok(await styleActive());
    const styleState = await page.evaluate(() => collectStateObject());
    await page.evaluate(() => { openCharacterFeatures("class"); });
    await page.locator("#" + magic).check();
    assert.equal(await row.count(), 0);
    assert.equal(await page.evaluate(() => hasFightingStyleFeature()), false);
    for (const text of await classFeatPdfTexts(page, styleState)) assert.match(text, /遠程武器命中\+2/u, "依匯出時的選項印出戰鬥風格");
    for (const feat of ["user-feat-missing1", "強韌體魄"]) {
      const picks = { ...styleState.__userContentPicks, [style]: { feat: [feat] } };
      for (const text of await classFeatPdfTexts(page, { ...styleState, __userContentPicks: picks })) {
        assert.equal(text, "", "暫缺或類別不符的職業專長不印出");
      }
    }
    for (const text of await classFeatPdfTexts(page)) assert.equal(text, "", "切換到戲法時不印出先前的專長");
    for (const text of await classFeatPdfTexts(page, { ...styleState, "manual-feat-management": true, "feat-0": "防禦" })) {
      assert.match(text, /穿甲AC\+1/u);
      assert.doesNotMatch(text, /遠程武器命中/u, "自行管理時不混入自動專長");
    }
    const pick = n => page.locator(`#${magic}-pick-spell${n}-1`);
    assert.equal(await pick(1).locator('option[value="sacred-flame"]').count(), 0);
    await pick(1).selectOption("druidcraft");
    assert.equal(await pick(2).locator('option[value="druidcraft"]:enabled').count(), 0);
    assert.ok(await page.evaluate(id => UserContent.getSubclassPickIssues().some(issue => issue.selector === "#" + id + "-pick-spell2-1"), magic));
    await pick(2).selectOption("produce-flame");
    assert.deepEqual(await spells(page), ["druidcraft", "produce-flame"]);
    const prepared = () => page.evaluate(id => SpellManagement.getSourceEntries()
      .filter(entry => entry.sourceKey?.startsWith(id + "-s")).map(entry => entry.spellId).sort(), magic);
    assert.deepEqual(await prepared(), ["druidcraft", "produce-flame"]);
    await close();
    await page.waitForFunction(id => JSON.parse(getStoredCharacterAutosave())?.__userContentPicks?.[id]?.spell2?.[0] === "produce-flame", magic);
    await boot(page, url);
    assert.deepEqual(await spells(page), ["druidcraft", "produce-flame"]);
    const saved = await page.evaluate(() => JSON.parse(collectJsonExportText().text));
    assert.deepEqual(saved.__userContentPicks[style].feat, ["箭術"]);
    assert.equal(await page.evaluate(state => UserContent.isValidPickState(state), saved), true);
    const shared = await page.evaluate(() => collectShareState());
    assert.equal(shared.__userContentPicks[style], undefined);
    assert.equal(shared.__userContent.classes[0].intro, intro);
    const link = new URL(url);
    link.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, link.href);
      assert.deepEqual(await spells(viewer), ["druidcraft", "produce-flame"]);
      await assertShareStorageIsolated(viewer);
    } finally {
      await viewer.close();
    }
    await page.evaluate(() => { openCharacterFeatures("class"); });
    await page.locator("#" + style).check();
    assert.ok(await styleActive());
    assert.deepEqual(await spells(page), []);
    assert.deepEqual(await prepared(), []);
    assert.equal(await page.evaluate(id => collectShareState().__userContentPicks[id], magic), undefined);
    await close();
    await page.locator("#level").selectOption("1");
    assert.equal(await styleActive(), false);
    assert.equal(await page.evaluate(id => collectShareState().__userContentPicks?.[id], style), undefined);
    await page.evaluate(({ saved, classId }) => {
      applyStateObject({ ...saved, class: "rogue", level: "3", __multiclass: { enabled: true, classes: [{ classId, level: 2 }] } });
    }, { saved, classId });
    assert.deepEqual(await prepared(), ["druidcraft", "produce-flame"]);
    assert.equal(await page.evaluate(({ feature, style }) => UserContent.setRestOptionChoice(feature, [style]), { feature, style }), true);
    assert.ok(await styleActive());
    assert.deepEqual(await prepared(), []);
    assert.deepEqual(errors, []);
    console.log("自創職業介紹、能力收合、錯誤定位、戰鬥風格與兩種戲法互斥、降級、重開與分享通過。");
  } finally {
    await page.close();
  }
}

async function testDirectClassGrants(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, "潮蛻行者");
    await action(page, "＋新增能力").click();
    await page.locator("#user-cl-feature-1-level").fill("3");
    await page.locator("#user-cl-feature-1-name").fill("潮痕身法");
    await page.locator("#user-cl-feature-1-text").fill("你能循潮痕行走，並在失衡時穩住身形。");
    await expandUserSettings(dialog(page));
    const addGrant = page.locator("#user-cl-feature-1-grant-add");
    await addGrant.selectOption("saves");
    const saves = dialog(page).locator('[data-grant="saves"]');
    await saves.locator('[id*="-fixed-"][value="cha"]').check();
    await saves.getByRole("spinbutton", { name: "玩家選幾項（0 是不選）" }).fill("1");
    await addGrant.selectOption("speedBonus");
    const speed = dialog(page).getByRole("spinbutton", { name: "速度加幾呎" });
    const speedSummary = dialog(page).locator('[data-grant="speedBonus"] .user-content-grant__summary');
    await speed.fill("13");
    assert.equal(await speedSummary.isVisible(), false);
    await action(page, "儲存職業").click();
    assert.equal(await speed.getAttribute("aria-invalid"), "true");
    await speed.fill("15");
    assert.match(await speedSummary.innerText(), /\+15 呎/u);
    await addGrant.selectOption("hitPoints");
    await dialog(page).getByRole("spinbutton", { name: "最大 HP 加多少" }).fill("2");
    assert.match(await dialog(page).locator('[data-grant="hitPoints"] .user-content-grant__summary').innerText(), /每級 \+2/u);
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    const id = await page.evaluate(() => UserContent.getClasses().find(item => item.name === "潮蛻行者")?.id);
    assert.ok(id);
    await action(page, "關閉").click();
    const featureId = `${id}-f1`;
    const result = () => page.evaluate(featureId => {
      const entries = getCharacterClassEntries();
      const effects = getActiveEffectSources().filter(entry => entry.source.id === featureId);
      const hp = getCharacterMaxHpBreakdown({ className: entries[0].classId, level: getCharacterTotalLevel(), classes: entries,
        constitutionScore: 10, effectHitPoints: getActiveEffectHitPoints(effects) }).rows.find(row => row.label === "潮痕身法")?.value || 0;
      return { saves: getActiveEffectValues("saves", effects).map(entry => entry.value).sort(),
        speed: getActiveEffectBonusList("speedBonus", {}, effects).map(entry => entry.value), hp,
        picks: collectStateObject().__userContentPicks?.[featureId]?.saves || [] };
    }, featureId);
    await page.evaluate(id => applyStateObject({ class: "fighter", level: "5", race: "human",
      __multiclass: { enabled: true, classes: [{ classId: id, level: 2 }] } }), id);
    assert.deepEqual(await result(), { saves: [], speed: [], hp: 0, picks: [] });
    await page.locator("#multiclass-level-0").selectOption("3");
    await page.evaluate(id => openCharacterFeatures("class", null, { classId: id }), id);
    const selection = page.locator(`#${featureId}-pick-saves-1:visible`);
    await selection.selectOption("wis");
    assert.deepEqual(await result(), { saves: ["cha", "wis"], speed: [15], hp: 6, picks: ["wis"] });
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    const pdf = await page.evaluate(() => buildPdfFieldPayload(collectStateObject(), {
      effectSpeedBonuses: getActiveEffectBonusList("speedBonus")
    }));
    assert.match([pdf.classFeatures1, pdf.classFeatures2].join("\n"), /潮痕身法/u);
    assert.match(String(pdf.speed1), /45/u);
    await page.keyboard.press("Escape");
    await page.locator("#multiclass-level-0").selectOption("2");
    assert.deepEqual(await result(), { saves: [], speed: [], hp: 0, picks: ["wis"] });
    await page.waitForFunction(id => {
      const saved = JSON.parse(getStoredCharacterAutosave());
      return saved?.__multiclass?.classes[0]?.level === 2 && saved.__userContentPicks?.[id]?.saves?.[0] === "wis";
    }, featureId);
    await boot(page, url);
    await page.waitForFunction(() => getCharacterClassEntries().length === 2);
    assert.deepEqual(await result(), { saves: [], speed: [], hp: 0, picks: ["wis"] });
    await page.locator("#multiclass-level-0").selectOption("3");
    assert.deepEqual(await result(), { saves: ["cha", "wis"], speed: [15], hp: 6, picks: ["wis"] });
    const shareUrl = new URL(url);
    shareUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, shareUrl.href);
      await viewer.waitForFunction(id => SHARE_MODE && UserContent.getClassRecord(id), id);
      assert.deepEqual(await viewer.evaluate(() => getActiveEffectValues("saves").map(entry => entry.value).sort()), ["cha", "wis"]);
      await assertShareStorageIsolated(viewer);
    } finally {
      await viewer.close();
    }
    await page.evaluate(({ id, featureId }) => applyStateObject({ class: id, level: "4", race: "human",
      __userContentPicks: { [featureId]: { saves: ["int"] } } }), { id, featureId });
    assert.deepEqual(await result(), { saves: ["cha", "int"], speed: [15], hp: 8, picks: ["int"] });
    const importedGrants = {
      acMinimum: { base: 14, wildShapeOnly: true, authorNote: "保留的額外資料" },
      weapons: { withProperty: [{ categories: ["simple"], properties: ["thrown"], authorNote: "保留的武器資料" }] },
      unarmedStrike: { type: "bludgeoning", ability: "str" }
    };
    await page.evaluate(async ({ id, importedGrants }) => {
      const record = UserContent.getClassRecord(id);
      Object.assign(record.features[0].grants, importedGrants);
      if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to load accepted grant fields that the editor does not set.");
    }, { id, importedGrants });
    await openLibrary(page);
    await (await openKind(page, "classes")).locator(".user-library-item__edit").click();
    await dialog(page).locator(".user-subclass-feature > summary").first().click();
    await page.locator("#user-cl-feature-1-text").fill("換一段能力說明，原給予和自選應保留。");
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(id => {
      const { acMinimum, weapons, unarmedStrike } = UserContent.getClassRecord(id).features[0].grants;
      return { acMinimum, weapons, unarmedStrike };
    }, id), importedGrants);
    console.log("潮蛻行者：主職固定給予與自選、兼職門檻與每級 HP、速度、降級重開、PDF 與分享通過。");
  } finally {
    await page.context().close();
  }
}

async function testSubclassExchanges(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(7000);
  const id = "user-sc-tidecast", points = "sorcerer-sorcery-points", innate = "sorcerer-innate-sorcery";
  const resource = restoreUse => ({ uses: { kind: "fixed", count: 1 }, recover: { short: 0 }, restoreUse });
  const record = { id, class: "sorcerer", name: "潮汐術法", shortName: "潮汐", featureSeq: 5, features: [
    { n: 1, level: 3, name: "潮聲", text: "可用天生術法補回。", resource: resource({ from: "class", key: innate }) },
    { n: 2, level: 6, name: "餘波", text: "可用潮聲補回。", resource: resource({ from: "feature", n: 1 }) },
    { n: 3, level: 6, name: "積潮", text: "一次用盡。", actionSeq: 1,
      resource: { uses: { kind: "formula", formula: "99" }, pool: true, recover: { short: 0 } },
      actions: [{ n: 1, level: 6, mode: "action", label: "破浪", use: { from: "self", cost: 99 } }] },
    { n: 4, level: 14, name: "靜潮", text: "進入靜潮。", resource: resource({ from: "class", key: points, cost: 5 }),
      state: { label: "靜潮", start: { use: { from: "self" } } } },
    { n: 5, level: 18, name: "潮湧", text: "發動潮湧。", resource: resource({ from: "class", key: points, cost: 7 }),
      actionSeq: 1, actions: [{ n: 1, level: 18, mode: "action", label: "潮湧", use: { from: "self" } }] }
  ] };
  // 餘額依序為術法點、天生術法、潮聲、餘波、積潮、靜潮、潮湧。
  const keys = [points, innate, ...record.features.map(f => id + "-f" + f.n + "-r")];
  const balances = () => page.evaluate(keys => keys.map(resourceKey =>
    TabletopActions.getActionResourceState({ resourceKey }).remaining), keys);
  const restore = async (name, choice = "恢復 1 次") => {
    await page.getByRole("button", { name }).click();
    await action(page, choice).click();
  };
  try {
    await boot(page, url);
    await page.evaluate(async ({ record, keys }) => {
      const saved = await UserContent.replaceLibrary({ version: UserContent.VERSION, subclasses: [record] });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      await applyStateObject({ class: record.class, level: "18", race: "human", subclass: record.id,
        builtInResourceUsage: { [keys[2]]: 1, [keys[3]]: 1, [keys[5]]: 1 } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("resources");
    }, { record, keys });
    await page.locator("#tabletop-resource-tab-character").click();
    assert.deepEqual(await balances(), [18, 2, 0, 0, 99, 0, 1]);
    await restore(/花 1 次天生術法恢復潮聲/u, "取消");
    assert.deepEqual(await balances(), [18, 2, 0, 0, 99, 0, 1]);
    await restore(/花 1 次天生術法恢復潮聲/u);
    assert.deepEqual(await balances(), [18, 1, 1, 0, 99, 0, 1]);
    await restore(/花 1 次潮聲恢復餘波/u);
    assert.deepEqual(await balances(), [18, 1, 0, 1, 99, 0, 1]);

    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await restore(/花 5 點術法點恢復靜潮/u);
    assert.deepEqual(await balances(), [13, 1, 0, 1, 99, 1, 1]);
    const active = () => page.evaluate(key => Boolean(TabletopMode.collectState().activeStates?.some(s => s.id === key)), id + "-f4");
    assert.equal(await active(), false, "恢復次數不代替啟動");
    await page.getByRole("button", { name: "啟動靜潮", exact: true }).click();
    await action(page, "啟動靜潮").click();
    assert.equal(await active(), true);
    assert.deepEqual(await balances(), [13, 1, 0, 1, 99, 0, 1]);
    await restore(/花 5 點術法點恢復靜潮/u);
    assert.equal(await active(), true, "恢復次數保留進行中的狀態");
    assert.deepEqual(await balances(), [8, 1, 0, 1, 99, 1, 1]);

    await page.evaluate(() => { TabletopMode.setPanel("actions"); TabletopActions.setMode("action"); });
    const use = async (n, name) => {
      const panel = page.locator("#tabletop-action-panel-action");
      await expandAction(panel.locator('[data-action-option-key="' + id + '-f' + n + '-a1"]'));
      await panel.getByRole("button", { name }).click();
      await action(page, "使用能力").click();
    };
    await use(5, /^使用潮湧/u);
    assert.deepEqual(await balances(), [8, 1, 0, 1, 99, 1, 0]);
    await restore(/花 7 點術法點恢復潮湧/u);
    assert.deepEqual(await balances(), [1, 1, 0, 1, 99, 1, 1]);
    await use(3, /^使用破浪/u);
    assert.deepEqual(await balances(), [1, 1, 0, 1, 0, 1, 1], "固定 99 點不應被截短");
    console.log("子職主職點數兌換、次數一換一、狀態獨立與固定消耗 99 點通過。");
  } finally {
    await page.close();
  }
}

async function testFormulaResources(browser, url) {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  try {
    await boot(page, url);
    const id = "user-cl-starmage";
    const record = { id, name: "星術師", shortName: { medium: "星術", narrow: "星", pdf: "星" }, hitDie: 8,
      primaryAbility: { all: ["智力"] }, saves: ["智力", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
      proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 3,
      formulaSeq: 2, formulas: [{ n: 1, name: "星力上限", expr: "{職業等級}+{智力}", shared: true },
        { n: 2, name: "護盾值", expr: "〔星力上限〕/2" }],
      features: [
        { n: 1, level: 1, name: "星力", text: "花費星力擲骰。", actionSeq: 3,
          resource: { uses: { kind: "formula", formula: "〔星力上限〕" }, pool: true,
            recover: { short: { formula: "{熟練}" }, long: { formula: "〔護盾值〕" } } },
          actions: [{ n: 1, level: 1, mode: "action", label: "星爆", dice: "{本次消耗}d6+{智力}",
            use: { from: "self", maxCost: { formula: "max(1,{智力})" } } },
          { n: 2, level: 1, mode: "bonus", label: "星癒", use: { from: "self", maxCost: 7 },
            resolution: [{ effect: { kind: "healing", amountFormula: "{本次消耗}d6+{智力}", target: "choice" } }] },
          { n: 3, level: 1, mode: "reaction", label: "星光", use: { from: "self", maxCost: 2 },
            resolution: [{ effect: { kind: "healing", amountFormula: "{本次消耗}d6+{法術命中}", target: "choice" } }] }] },
        { n: 2, level: 1, name: "星躍", text: "快速躍起。", resource: { uses: { kind: "fixed", count: 1 },
          recover: { short: 0 }, restoreUse: { from: "feature", n: 1, cost: 7 } } },
        { n: 3, level: 1, name: "星盾", text: "消耗星力保護生物。", state: { label: "星盾", shieldDie: 6,
          start: { use: { from: "feature", n: 1, maxCost: { formula: "〔護盾值〕" } } },
          temporaryHp: { kind: "formula", formula: "〔護盾值〕" } } }
      ] };
    await page.evaluate(async record => {
      const inspect = UserContent.inspectLibrary({ version: UserContent.VERSION, classes: [record] });
      if (inspect.status !== "ok") throw new Error(JSON.stringify(inspect));
      for (const invalid of [
        features => { features[0].actions[0].use.cost = 1; },
        features => { features[0].actions[0].use.maxCost = { formula: "{本次消耗}+1" }; },
        features => { features[0].resource.recover.short = { formula: "1d6" }; },
        features => { features[1].resource.restoreUse.n = 2; },
        features => { features[1].resource.restoreUse.cost = 0; },
        features => { features[2].state.start.use.maxCost = 21; },
        features => { features[2].state.start.use.n = 2; },
        features => { features[2].state.keepOnLongRest = true; }
      ]) {
        const bad = JSON.parse(JSON.stringify(record));
        invalid(bad.features);
        const result = UserContent.inspectLibrary({ version: UserContent.VERSION, classes: [bad] });
        if (result.status === "ok") throw new Error("未擋下不合法的資源設定 " + String(invalid));
      }
      const save = await UserContent.saveClass(record);
      if (!save.ok) throw new Error(JSON.stringify(save));
      applyStateObject({ class: record.id, level: "11", int: "18", con: "12", hp: "18", race: "human" });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, record);
    const pool = id + "-f1-r", leap = id + "-f2-r", ward = id + "-f3";
    const balance = () => page.evaluate(key => TabletopActions.getActionResourceState({ resourceKey: key }), pool);
    const spend = (key, used, maximum = 15) => page.evaluate(([key, used, maximum]) =>
      TabletopMode.setBuiltInResourceSpent(key, used, maximum), [key, used, maximum]);
    assert.equal((await balance())?.maximum, 15);
    assert.deepEqual((await balance()).recovery, { shortRest: 4, longRest: 7 });
    const rolls = () => page.evaluate(() => JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]")
      .map(item => item.expression));
    const closeRoll = async () => {
      await page.locator("#dice-roller-close").click();
      await page.locator("#dice-roller-modal").waitFor({ state: "hidden" });
    };
    await page.locator("#tabletop-action-tab-reaction").click();
    const reaction = page.locator("#tabletop-action-panel-reaction");
    await expandAction(reaction.locator('[data-action-option-key="' + id + '-f1-a3"]'));
    const missing = reaction.getByRole("button", { name: /^使用星光/u });
    assert.ok(await missing.isDisabled(), "未選施法能力時不啟用需要法術命中的治療");
    assert.match(await reaction.innerText(), /法術命中/u);
    assert.equal((await balance()).remaining, 15);
    await page.locator("#tabletop-action-tab-bonus").click();
    const bonus = page.locator("#tabletop-action-panel-bonus");
    const hpBefore = await page.inputValue("#hp");
    const chooseHealing = async () => {
      await expandAction(bonus.locator('[data-action-option-key="' + id + '-f1-a2"]'));
      await bonus.getByLabel("本次消耗").selectOption("6");
      assert.match(await bonus.innerText(), /治療量・6d6\+4/u, "預覽套用本次消耗");
      await bonus.getByRole("button", { name: /^使用星癒/u }).click();
      await targetPicker(dialog(page), "這次治療誰？").choose("display");
    };
    await chooseHealing();
    await action(page, "取消").click();
    assert.equal((await balance()).remaining, 15);
    await chooseHealing();
    await spend(pool, 1);
    await action(page, "使用能力").click();
    assert.equal((await balance()).remaining, 14, "結算確認前餘額有變動，未扣當次點數");
    assert.deepEqual(await rolls(), []);
    await chooseHealing();
    await action(page, "使用能力").click();
    await page.locator("#dice-roller-modal").getByText(/治療量/u).first().waitFor();
    assert.deepEqual(await rolls(), ["6d6+4"]);
    assert.equal((await balance()).remaining, 8);
    assert.equal(await page.inputValue("#hp"), hpBefore);
    await closeRoll();
    await spend(pool, 12);
    await page.locator("#tabletop-action-tab-action").click();
    const panel = page.locator("#tabletop-action-panel-action");
    const option = panel.locator('[data-action-option-key="' + id + '-f1-a1"]');
    const choose = async () => {
      await expandAction(option);
      const select = panel.getByLabel("本次消耗");
      await select.locator('option[value="3"]').waitFor({ state: "attached" });
      await select.locator('option[value="4"]').waitFor({ state: "detached" });
      assert.equal(await select.locator("option").count(), 3);
      await select.selectOption("3");
      await panel.getByRole("button", { name: /^使用星爆/u }).click();
      assert.match(await dialog(page).innerText(), /3d6\+4/u);
    };
    await choose();
    await action(page, "取消").click();
    assert.equal((await balance()).remaining, 3);
    await choose();
    await spend(pool, 11);
    await action(page, "使用能力").click();
    assert.equal((await balance()).remaining, 4, "確認前資源變動時中止");
    await spend(pool, 12);
    await choose();
    await action(page, "使用能力").click();
    assert.equal((await balance()).remaining, 0);
    assert.deepEqual(await rolls(), ["3d6+4", "6d6+4"]);
    if (await page.locator("#dice-roller-modal").isVisible()) await closeRoll();
    await openRestTab(page);
    await page.locator('[data-rest="shortRest"]').click();
    assert.match(await dialog(page).innerText(), /星力：恢復 4 點（0 → 4）/u);
    await action(page, "取消").click();
    assert.equal((await balance()).remaining, 0);
    await shortRest(page);
    assert.equal((await balance()).remaining, 4);
    await spend(pool, 0);
    await spend(leap, 1, 1);
    await page.locator("#tabletop-resource-tab-character").click();
    const restore = page.getByRole("button", { name: /花 7 點星力恢復星躍/u });
    await restore.click();
    await action(page, "取消").click();
    assert.equal((await balance()).remaining, 15);
    await restore.click();
    await spend(leap, 0, 1);
    await action(page, "恢復 1 次").click();
    assert.equal((await balance()).remaining, 15, "目標已滿不扣點");
    await spend(leap, 1, 1);
    // 模擬第二筆寫入失敗，確認前一筆暫扣會還原，兌換目標也不變。
    const rollback = page.evaluate(async key => {
      const mode = window.TabletopMode;
      const writes = [];
      const failingMode = { ...mode, setBuiltInResourceSpent: (id, used, ...args) => {
        writes.push([id, used]);
        return id === key ? false : mode.setBuiltInResourceSpent(id, used, ...args);
      } };
      window.TabletopMode = failingMode;
      try {
        const read = () => TabletopActions.getActionResourceState({ resourceKey: key });
        const pool = read();
        const recovery = TabletopActions.resourceRecoveryAction(pool, pool.restoreWith, read, key, pool.restoreCost);
        await recovery.button.run(document.getElementById("tabletop-resource-tab-character"));
        return writes;
      } finally {
        // 確認視窗開著時重畫的資源按鈕會保留替身的參照，重試前也要還原它的寫入方法。
        failingMode.setBuiltInResourceSpent = mode.setBuiltInResourceSpent;
        window.TabletopMode = mode;
      }
    }, leap);
    await action(page, "恢復 1 次").click();
    assert.deepEqual(await rollback, [[pool, 7], [leap, 0], [pool, 0]]);
    assert.equal((await balance()).remaining, 15);
    assert.equal(await page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), leap), 1);
    await restore.click();
    await action(page, "恢復 1 次").click();
    assert.equal((await balance()).remaining, 8);
    assert.equal(await page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), leap), 0);
    await page.waitForFunction(([pool, leap]) => {
      const spent = WorkspaceCharacters.getActive().state.builtInResourceUsage;
      return spent?.[pool] === 7 && !spent[leap];
    }, [pool, leap]);
    await restore.waitFor({ state: "detached" });
    const activate = (target, count) => page.evaluate(([id, wardTarget, wardDice]) =>
      TabletopMode.startState(id, { wardTarget, wardDice, targetName: "同伴" }), [ward, target, count]);
    const status = () => page.evaluate(id => TabletopMode.getStateDefinitions().find(def => def.id === id)?.wardStatus, ward);
    assert.equal((await activate("self", 8)).ok, false);
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    const card = page.locator('[data-tabletop-state="' + ward + '"]:visible');
    await card.getByRole("button", { name: /^啟動星盾/u }).click();
    await targetPicker(dialog(page), "要保護誰？").choose("self");
    assert.equal(await dialog(page).getByLabel("消耗星力").locator("option").count(), 7);
    await dialog(page).getByLabel("消耗星力").selectOption("6");
    await action(page, "啟動星盾").click();
    assert.equal((await balance()).remaining, 2);
    assert.equal((await status()).remaining, 6);
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 7);
    assert.equal((await activate("other", 3)).ok, false);
    const restart = async () => {
      await card.getByRole("button", { name: "重新啟動星盾" }).click();
      assert.match(await dialog(page).innerText(), /剩餘的 6d6 不保留/u);
      await targetPicker(dialog(page), "要保護誰？").choose("other");
      await dialog(page).getByLabel("保護對象").fill("同伴");
      assert.equal(await dialog(page).getByLabel("消耗星力").locator("option").count(), 2);
      await dialog(page).getByLabel("消耗星力").selectOption("2");
    };
    await restart();
    await action(page, "取消").click();
    assert.equal((await status()).remaining, 6);
    assert.equal((await balance()).remaining, 2);
    await restart();
    await action(page, "啟動星盾").click();
    assert.equal((await status()).name, "同伴");
    assert.equal((await balance()).remaining, 0);
    await page.waitForFunction(id => JSON.parse(getStoredCharacterAutosave())?.activeStates?.some(entry =>
      entry.id === id && entry.choices["ward-dice"] === "dice-2"), ward);
    await boot(page, url);
    assert.equal((await status()).remaining, 2);
    const backup = JSON.parse(fs.readFileSync(await (await exportCharacter(page)).path(), "utf8"));
    const protectedState = backup.character.state.activeStates.find(state => state.id === ward);
    assert.equal(protectedState.choices["ward-dice"], "dice-2");
    assert.equal(protectedState.choices["ward-die"], "d-6");
    assert.equal(protectedState.choices["ward-target"], "other");
    assert.equal(backup.library.classes[0].features[2].state.shieldDie, 6);
    const life = () => page.evaluate(() => TabletopMode.getLifeStatus());
    const before = await life();
    await page.evaluate(() => {
      DiceRoller.setEnabled(false);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    });
    const reduce = card.getByRole("button", { name: "結算減傷" });
    await reduce.click();
    await dialog(page).getByLabel("減傷前的傷害").fill("8");
    await action(page, "選擇骰數").click();
    await dialog(page).locator("select").selectOption("2");
    await action(page, "手動擲骰").click();
    await dialog(page).getByLabel("2d6 的總值").fill("7");
    await action(page, "計算傷害").click();
    await action(page, "扣除屏障骰").click();
    assert.equal((await status()).remaining, 0);
    assert.equal(await reduce.isDisabled(), true);
    assert.deepEqual(await life(), before, "他人的傷害不扣自己 HP");
    await openRestTab(page);
    await page.locator('[data-rest="longRest"]').click();
    assert.match(await dialog(page).innerText(), /星力：恢復 7 點（0 → 7）/u);
    await action(page, "完成長休").click();
    assert.equal((await balance()).remaining, 7);
    assert.equal(await status(), undefined);
    await page.evaluate(classId => {
      TabletopMode.setMode("sheet");
      void UserClassEditor.open({ classId });
    }, id);
    const editor = dialog(page);
    await editor.locator(".user-subclass-feature > summary").first().click();
    await expandUserSettings(editor);
    const userAction = editor.getByRole("group", { name: "跑團快捷按鈕 1", exact: true }).first();
    for (const width of [320, 360, 414, 720]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await userAction.evaluate(box => box.clientWidth && box.scrollWidth <= box.clientWidth + 1),
        width + "px 自選消耗欄位超出編輯器範圍");
    }
    await page.setViewportSize({ width: 360, height: 800 });
    await editor.getByLabel("短休恢復量公式", { exact: true }).first().fill("2*{熟練}");
    assert.equal(await editor.getByLabel("使用上限公式", { exact: true }).first().inputValue(), "〔星力上限〕");
    await action(page, "儲存職業").click();
    await page.waitForFunction(() => UserContent.getClasses()[0]?.features[0].resource.recover.short.formula === "2*{熟練}");
    assert.deepEqual((await balance()).recovery, { shortRest: 8, longRest: 7 });
    const saved = await page.evaluate(() => UserContent.decodeFormulaWork(UserContent.getClasses()[0]));
    assert.deepEqual(saved.features[0].actions, record.features[0].actions);
    assert.deepEqual(saved.features[1].resource, record.features[1].resource);
    assert.deepEqual(saved.features[2].state, record.features[2].state);
    const subclass = { id: "user-sc-moonward", class: id, name: "月護者", shortName: "月護", featureSeq: 1,
      features: [{ n: 1, level: 3, name: "月錨", text: "固定月光。", resource: {
        uses: { kind: "formula", formula: "〔主職・星力上限〕/2" },
        recover: { short: { formula: "{熟練}" }, long: { formula: "{職業等級}" } } } }] };
    const spec = await page.evaluate(async child => {
      const result = await UserContent.replaceLibrary({ version: UserContent.VERSION,
        classes: [{ ...UserContent.getClasses()[0], subclassLevels: [3] }], subclasses: [child] });
      if (!result.ok) throw new Error(JSON.stringify(result));
      const classEntries = [{ classId: "fighter", level: 5 }, { classId: child.class, level: 7, subclassId: child.id }];
      return getCharacterResourceSpecs({ level: 12, classEntries, abilityScores: { int: 18 } })
        .find(item => item.key === child.id + "-f1-r");
    }, subclass);
    assert.equal(spec?.maximum, 5, "兼職時引用主職的星力上限使用星術師等級");
    assert.deepEqual(spec.recovery, { shortRest: 4, longRest: 7 });
    await page.evaluate(id => { void UserContent.openSubclassEditor(id); }, subclass.id);
    await editor.locator("summary").filter({ hasText: "等級 3：月錨" }).click();
    await expandUserSettings(editor);
    const formula = editor.getByLabel("使用上限公式", { exact: true }).first();
    assert.equal(await formula.inputValue(), "〔主職・星力上限〕/2");
    await action(page, "儲存子職").click();
    await formula.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() =>
      UserContent.decodeFormulaWork(UserContent.getState().subclasses[0]).features[0].resource), subclass.features[0].resource);
    assert.deepEqual(errors, []);
    console.log("星術師的公式上限、短長休、可變消耗、資源兌換與護盾骰存讀通過。");
  } finally { await page.close(); }
}

async function testClassToggleStates(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const page = await device.newPage();
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, "霧紋護航人");
    await action(page, "＋新增能力").click();
    await page.locator("#user-cl-feature-1-level").fill("3");
    await page.locator("#user-cl-feature-1-name").fill("沉舟護膜");
    await page.locator("#user-cl-feature-1-text").fill("在身側展開一道貼著潮線的護膜。");
    await expandUserSettings(dialog(page));
    await page.locator("#user-cl-feature-1-uses").fill("2");
    const editor = dialog(page).getByRole("group", { name: "職業狀態（選填）" });
    await verifyStateFieldOrder(page, "職業");
    await editor.getByLabel("在跑團模式中手動啟用或結束").check();
    const name = editor.getByLabel("狀態名稱", { exact: true });
    await action(page, "儲存職業").click();
    assert.equal(await name.getAttribute("aria-invalid"), "true");
    await name.fill("潮膜");
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    const id = await page.evaluate(() => UserContent.getClasses().find(item => item.name === "霧紋護航人")?.id);
    assert.ok(id);
    await action(page, "關閉").click();
    const stateId = `${id}-f1`;
    await page.evaluate(async ({ id, stateId }) => {
      const record = UserContent.getClassRecord(id);
      const feature = record.features[0];
      Object.assign(feature.state, { start: { use: { from: "self" } }, blocksCasting: true,
        temporaryHp: { kind: "classLevel", multiplier: 2 } });
      feature.stateGrants = [{ state: stateId, grants: { resistances: ["cold"], acBonus: { value: 2 } } }];
      if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to attach the state effects.");
      applyStateObject({ class: "fighter", level: "5", con: "14", hp: "33", race: "human",
        __multiclass: { enabled: true, classes: [{ classId: id, level: 3 }] } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      TabletopMode.setConcentrationSpellId("bless");
    }, { id, stateId });
    const read = () => page.evaluate(stateId => {
      const tabletop = TabletopMode.collectState();
      return { active: Boolean(tabletop.activeStates?.some(entry => entry.id === stateId)),
        remaining: 2 - (tabletop.builtInResourceUsage?.[stateId + "-r"] || 0), hp: tabletop.temporaryHp || 0,
        effects: TabletopMode.getEffectSources().filter(entry => entry.state === stateId).map(entry => entry.effects) };
    }, stateId);
    const start = page.locator(`[data-tabletop-state="${stateId}"]:visible`).getByRole("button", { name: "啟動潮膜", exact: true });
    const empty = { active: false, remaining: 2, hp: 0, effects: [] };
    assert.deepEqual(await read(), empty);
    await start.click();
    assert.match(await dialog(page).innerText(), /將消耗 1 次.*2 → 1/u);
    assert.match(await dialog(page).innerText(), /這次會獲得 6 點臨時 HP。/u);
    assert.match(await dialog(page).innerText(), /會結束你對.+的專注/u);
    assert.match(await dialog(page).innerText(), /生效期間無法施法/u);
    assert.match(await dialog(page).innerText(), /AC 加值：\+2/u);
    await action(page, "取消").click();
    assert.deepEqual(await read(), empty);
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "bless");
    await start.click();
    await action(page, "啟動潮膜").click();
    const active = { active: true, remaining: 1, hp: 6, effects: [{ resistances: ["cold"], acBonus: { value: 2 } }] };
    assert.deepEqual(await read(), active);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getConcentrationSpellId(), TabletopMode.getCastingBlocker().blocked]), ["", true]);
    await page.waitForFunction(stateId => JSON.parse(getStoredCharacterAutosave())?.activeStates?.some(entry => entry.id === stateId), stateId);
    const persisted = await page.evaluate(() => JSON.parse(getStoredCharacterAutosave()));
    assert.deepEqual(persisted.activeStates, [{ id: stateId }]);
    await boot(page, url);
    await page.waitForFunction(stateId => TabletopMode.isStateActive(stateId), stateId);
    assert.deepEqual(await read(), active);
    const share = await page.evaluate(() => collectShareState());
    assert.equal(share.activeStates, undefined);
    assert.equal(share.builtInResourceUsage, undefined);
    assert.equal(share.__userContent.classes[0].features[0].state.label, "潮膜");
    const shareUrl = new URL(url);
    shareUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, shareUrl.href);
      await viewer.waitForFunction(stateId => SHARE_MODE && TabletopMode.getStateDefinitions().some(state => state.id === stateId), stateId);
      assert.deepEqual(await viewer.evaluate(stateId => {
        const initiallyActive = TabletopMode.isStateActive(stateId);
        return { initiallyActive, allowedInMemory: TabletopMode.startState(stateId).ok };
      }, stateId), { initiallyActive: false, allowedInMemory: true });
      await assertShareStorageIsolated(viewer);
    } finally {
      await viewer.close();
    }
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await openRestTab(page);
    await page.locator('[data-rest="longRest"]').click();
    await action(page, "取消").click();
    assert.deepEqual(await read(), active);
    await page.locator('[data-rest="longRest"]').click();
    await action(page, "完成長休").click();
    assert.equal(await page.evaluate(() => document.getElementById("tabletop-rest-error")?.textContent || ""), "");
    assert.deepEqual(await read(), empty);
    assert.equal(await page.evaluate(() => TabletopMode.getCastingBlocker().blocked), false);
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await start.click();
    await action(page, "啟動潮膜").click();
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    await page.locator("#multiclass-level-0").selectOption("2");
    assert.deepEqual(await read(), { active: false, remaining: 1, hp: 6, effects: [] });
    await page.locator("#multiclass-level-0").selectOption("3");
    assert.deepEqual(await read(), { active: false, remaining: 1, hp: 6, effects: [] });
    console.log("霧紋護航人：編輯狀態、取消、使用次數、兼職臨時 HP、重開、分享省略、長休與升降級通過。");
  } finally {
    await device.close();
  }
}

async function testClassFeatureTable(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, "潮印繪圖師");
    const table = dialog(page).locator("details.user-subclass-table");
    await table.locator("summary").first().click();
    await table.getByRole("button", { name: "＋新增一欄", exact: true }).click();
    await table.getByRole("textbox", { name: "欄位名稱", exact: true }).fill("潮刻");
    await table.getByLabel("潮刻 3 級", { exact: true }).fill("2");
    await table.getByLabel("潮刻 6 級", { exact: true }).fill("3");
    assert.equal(await table.getByLabel("潮刻 1 級", { exact: true }).getAttribute("placeholder"), "—");
    assert.equal(await table.getByLabel("潮刻 5 級", { exact: true }).getAttribute("placeholder"), "2");
    await table.getByRole("button", { name: "＋新增一欄", exact: true }).click();
    await table.getByRole("textbox", { name: "欄位名稱", exact: true }).last().fill("潮骰");
    await table.getByLabel("潮骰 1 級", { exact: true }).fill("d6");
    await table.getByLabel("潮骰 6 級", { exact: true }).fill("2d6");
    await action(page, "＋新增能力").click();
    await page.locator("#user-cl-feature-1-level").fill("3");
    await page.locator("#user-cl-feature-1-name").fill("潮港折返");
    await page.locator("#user-cl-feature-1-text").fill("你可依潮刻的數目，回到途中已經標記過的位置。");
    await expandUserSettings(dialog(page));
    await dialog(page).getByLabel("使用次數的計算方式", { exact: true }).selectOption("table");
    await dialog(page).getByLabel("等級成長表的數字欄", { exact: true }).selectOption({ label: "潮刻" });
    await action(page, "＋ 新增玩家選項").click();
    await dialog(page).getByRole("radio", { name: "指定可選數量" }).check();
    await dialog(page).getByLabel("可選數量的計算方式", { exact: true }).selectOption("table");
    const options = dialog(page).locator(".user-subclass-optionset");
    await options.getByLabel("決定可選項數的等級成長表欄位", { exact: true }).selectOption({ label: "潮刻" });
    for (const [index, name] of ["礁根", "潮線", "浪脊"].entries()) {
      let row = options.locator(".user-subclass-option-item").nth(index);
      if (!await row.count()) {
        await options.getByRole("button", { name: "＋ 新增選項" }).click();
        row = options.locator(".user-subclass-option-item").nth(index);
      }
      await row.locator('input[id*="-name-"]').fill(name);
      await row.locator("textarea").fill("讓你辨認一處潮水留下的痕跡。");
    }
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    const record = await page.evaluate(() => UserContent.getClasses().find(item => item.name === "潮印繪圖師"));
    assert.ok(record);
    const [usageColumn, diceColumn] = record.table;
    assert.deepEqual([usageColumn.values, diceColumn.values], [[{ level: 3, value: 2 }, { level: 6, value: 3 }],
      [{ level: 1, value: "d6" }, { level: 6, value: "2d6" }]]);
    assert.equal(record.features[0].resource.uses.column, usageColumn.n);
    assert.equal(record.features[0].optionSet.count.column, usageColumn.n);
    await action(page, "關閉").click();
    const featureId = `${record.id}-f1`;
    const read = () => page.evaluate(id => ({
      maximum: getCharacterResourceSpecs({ level: getCharacterTotalLevel(), classEntries: getCharacterClassEntries() })
        .find(entry => entry.key === `${id}-f1-r`)?.maximum || 0,
      choices: (collectShareState().__userContentPicks?.[`${id}-f1`]?.options || []).length
    }), record.id);
    await page.evaluate(id => applyStateObject({ class: "fighter", level: "5", race: "human",
      __multiclass: { enabled: true, classes: [{ classId: id, level: 1 }] } }), record.id);
    assert.deepEqual(await read(), { maximum: 0, choices: 0 });
    for (const [level, expected] of [[3, 2], [5, 2], [6, 3]]) {
      await page.locator("#multiclass-level-0").selectOption(String(level));
      assert.deepEqual(await read(), { maximum: expected, choices: 0 });
    }
    await page.evaluate(id => openCharacterFeatures("class", null, { classId: id }), record.id);
    for (const slot of [1, 2, 3]) await page.locator(`#${featureId}-o${slot}:visible`).check();
    assert.deepEqual(await read(), { maximum: 3, choices: 3 });
    await page.locator("#character-features-modal .app-dialog__close").click();
    await page.locator("#multiclass-level-0").selectOption("5");
    assert.deepEqual(await read(), { maximum: 2, choices: 2 });
    assert.equal(await page.evaluate(featureId => collectStateObject().__userContentPicks[featureId].options.length, featureId), 3);
    await page.waitForFunction(id => JSON.parse(getStoredCharacterAutosave())?.__multiclass?.classes.some(entry => entry.classId === id && entry.level === 5), record.id);
    await boot(page, url);
    await page.waitForFunction(() => getCharacterClassEntries().length === 2);
    await page.locator("#multiclass-level-0").selectOption("6");
    assert.deepEqual(await read(), { maximum: 3, choices: 3 });
    await openLibrary(page);
    await (await openKind(page, "classes")).locator(".user-library-item__edit").click();
    await table.locator("summary").first().click();
    await table.getByRole("button", { name: "刪除這欄", exact: true }).first().click();
    await action(page, "儲存職業").click();
    assert.match(await table.innerText(), /潮港折返.*潮刻/u);
    assert.deepEqual(await page.evaluate(id => UserContent.getClassRecord(id).table.map(column => column.n), record.id), [usageColumn.n, diceColumn.n]);
    console.log("潮印繪圖師：等級成長表作者表單、骰值、兼職用量、選項數、降級／重開及阻擋刪除依賴通過。");
  } finally {
    await page.context().close();
  }
}

async function testClassActionConfirmation(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    await boot(page, url);
    const id = "user-cl-saltpath";
    const record = { id, name: "鹽花引路人", shortName: { medium: "鹽花", narrow: "鹽", pdf: "鹽" }, hitDie: 8,
      primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
      proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 3,
      features: [
        { n: 1, level: 1, name: "鹽花擊", text: "浪花帶起一圈鹽晶。", actionSeq: 1,
          resource: { uses: { kind: "fixed", count: 3 }, recover: { short: 1 } },
          actions: [{ n: 1, level: 1, mode: "action", label: "鹽花擊", dice: "1d6", use: { from: "self" }, while: `${id}-f2` }] },
        { n: 2, level: 1, name: "白潮", text: "白色浪花圍繞著你。", state: { label: "白潮" } },
        { n: 3, level: 1, name: "藍潮", text: "藍色浪花圍繞著你。", state: { label: "藍潮" } }
      ] };
    await page.evaluate(async record => {
      if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to add the conditional class action.");
      applyStateObject({ class: record.id, level: "3", con: "12", hp: "18", race: "human" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      if (!DiceRoller.isEnabled()) DiceRoller.setEnabled(true);
    }, record);
    await page.locator(`[data-tabletop-state="${id}-f2"]:visible`).getByRole("button", { name: "啟動白潮", exact: true }).click();
    await action(page, "啟動白潮").click();
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await page.locator("#tabletop-action-tab-action").click();
    const panel = page.locator("#tabletop-action-panel-action");
    const option = panel.locator(`[data-action-option-key="${id}-f1-a1"]`);
    const openUse = async () => {
      await expandAction(option);
      await panel.getByRole("button", { name: /^使用鹽花擊/u }).click();
    };
    const read = () => page.evaluate(id => ({
      used: TabletopMode.collectState().builtInResourceUsage?.[`${id}-f1-r`] || 0,
      history: JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]")
    }), id);
    await openUse();
    await action(page, "使用能力").click();
    await page.waitForFunction(() => Boolean(localStorage.getItem("dnd.diceRollHistory.v1")));
    const dieModal = page.locator("#dice-roller-modal");
    if (await dieModal.isVisible()) await page.locator("#dice-roller-close").click();
    const original = await read();
    assert.equal(original.used, 1);
    assert.equal(original.history.length, 1);
    assert.match(JSON.stringify(original.history[0]), /鹽花擊/u);
    await openUse();
    const editor = await context.newPage();
    await boot(editor, url);
    await editor.evaluate(async id => {
      const work = UserContent.getClassRecord(id);
      work.features[0].actions[0].while = `${id}-f3`;
      if (!(await UserContent.saveClass(work)).ok) throw new Error("Expected to change the action's prerequisite state.");
    }, id);
    await page.waitForFunction(id => UserContent.getClassRecord(id).features[0].actions[0].while === `${id}-f3`, id);
    assert.equal(await page.evaluate(id => TabletopMode.isStateActive(`${id}-f2`), id), true);
    await option.waitFor({ state: "hidden" });
    await action(page, "使用能力").click();
    await page.locator(".app-toast__message").filter({ hasText: "這次沒有消耗資源，也沒有擲骰" }).waitFor();
    assert.deepEqual(await read(), original);
    console.log("鹽花擊：正常扣次與骰史各一次，跨分頁更改條件後舊確認保持原用量與骰史。");
  } finally {
    await context.close();
  }
}

async function testClassActionAuthor(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, "礁鼓師");
    await action(page, "＋新增能力").click();
    await page.locator("#user-cl-feature-1-name").fill("礁鼓節拍");
    await page.locator("#user-cl-feature-1-text").fill("你在浪聲中找出能讓同伴穩住腳步的節拍。");
    await expandUserSettings(dialog(page));
    await page.locator("#user-cl-feature-1-uses").fill("4");
    await page.locator("#user-cl-feature-1-resource-pool").check();
    await page.locator("#user-cl-feature-1-resource-add-stage").click();
    await page.locator("#user-cl-feature-1-resource-stage-level-1").selectOption("5");
    await page.locator("#user-cl-feature-1-resource-stage-short-1").selectOption("1");
    await action(page, "＋新增能力").click();
    await page.locator("#user-cl-feature-2-level").fill("3");
    await page.locator("#user-cl-feature-2-name").fill("礁聲應答");
    await page.locator("#user-cl-feature-2-text").fill("你應和潮聲，向來浪敲響一聲鼓。");
    await expandUserSettings(dialog(page));
    await page.locator("#user-cl-feature-2-hint-summary-1").fill("可以在浪聲傳來時反擊。");
    await page.locator("#user-cl-feature-2-hint-panel-1-overview").check();
    await page.locator("#user-cl-feature-2-action-add").click();
    await page.locator("#user-cl-feature-2-action-1-label").fill("迎浪反擊");
    await page.locator("#user-cl-feature-2-action-1-mode").selectOption("reaction");
    await page.locator("#user-cl-feature-2-action-1-use").selectOption("f:1");
    await page.locator("#user-cl-feature-2-action-1-cost").fill("2");
    await page.locator("#user-cl-feature-2-action-1-dice").fill("1d6+{職業等級}");
    await page.locator("#user-cl-feature-2-action-add").click();
    await page.locator("#user-cl-feature-2-action-2-label").fill("循浪側步");
    await page.locator("#user-cl-feature-2-action-2-mode").selectOption("movement");
    const upgrade = field => page.locator("#user-cl-feature-2-action-1-upgrade-" + field);
    await upgrade("add").click();
    await upgrade("1-level").fill("3");
    await upgrade("1-label").fill("迎浪重擊");
    await upgrade("1-dice").fill("2d6+{職業等級}");
    await upgrade("1-cost").fill("1");
    await action(page, "儲存職業").click();
    assert.equal(await upgrade("1-level").getAttribute("aria-invalid"), "true");
    assert.equal(await page.evaluate(() => UserContent.getClasses().length), 0);
    await upgrade("1-level").fill("5");
    await upgrade("1-text").fill("反擊距離增加 {職業等級} 呎。");
    await upgrade("1-append").check();
    await upgrade("add").click();
    await upgrade("2-level").fill("5");
    await upgrade("2-text").fill("擲出兩道浪花。");
    await action(page, "儲存職業").click();
    assert.equal(await upgrade("2-level").getAttribute("aria-invalid"), "true");
    await upgrade("2-level").fill("7");
    const firstUpgrade = dialog(page).getByRole("group", { name: "等級強化 1", exact: true });
    for (const width of [320, 720]) {
      await page.setViewportSize({ width, height: 812 });
      assert.ok(await firstUpgrade.evaluate(group => group.scrollWidth <= group.clientWidth + 1
        && group.getBoundingClientRect().right <= window.innerWidth + 1), `等級強化在 ${width}px 內可完整操作`);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    await (await openKind(page, "classes")).locator(".user-library-item__edit").click();
    await dialog(page).locator(".user-subclass-feature > summary").nth(1).click();
    await expandUserSettings(dialog(page));
    assert.equal(await upgrade("1-append").isChecked(), true);
    assert.equal(await upgrade("1-cost").inputValue(), "1");
    assert.equal(await upgrade("1-dice").inputValue(), "2d6+{職業等級}");
    await upgrade("2-text").fill("改以兩道浪花反擊。");
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    const record = await page.evaluate(() => UserContent.getClasses().find(item => item.name === "礁鼓師"));
    assert.ok(record);
    const [pool, feature] = record.features;
    assert.deepEqual(pool.resource, { uses: { kind: "fixed", count: 4 }, recover: { short: 0, byLevel: [{ level: 5, short: 1 }] }, pool: true });
    assert.deepEqual(feature.hint, { panels: ["overview"] });
    assert.deepEqual(feature.actions.map(item => [item.n, item.mode, item.use || null]), [
      [1, "reaction", { from: "feature", n: 1, cost: 2 }], [2, "movement", null]
    ]);
    assert.deepEqual(feature.actions[0].upgrades, [
      { level: 5, label: "迎浪重擊", text: "反擊距離增加 {職業等級} 呎。", append: true, dice: "2d6+{職業等級}", cost: 1 },
      { level: 7, text: "改以兩道浪花反擊。" }
    ]);
    await action(page, "關閉").click();
    const id = record.id;
    const resourceKey = id + "-f1-r";
    await page.evaluate(id => applyStateObject({ class: "fighter", level: "5", con: "12", hp: "30", race: "human",
      __multiclass: { enabled: true, classes: [{ classId: id, level: 2 }] } }), id);
    const readReady = () => page.evaluate(id => ({
      actions: ["reaction", "movement"].flatMap(mode => ActionPanel.getTabletopOptions(mode).filter(action => action.key.startsWith(id + "-"))
        .map(action => action.label)),
      hint: TabletopMode.getClassHintEntries("overview").some(entry => entry.label === "礁聲應答")
    }), id);
    assert.deepEqual(await readReady(), { actions: [], hint: false });
    await page.locator("#multiclass-level-0").selectOption("3");
    assert.deepEqual(await readReady(), { actions: ["迎浪反擊", "循浪側步"], hint: true });
    const readReaction = () => page.evaluate(id => ActionPanel.getTabletopOptions("reaction")
      .filter(entry => entry.key.startsWith(id + "-"))
      .map(({ key, label, description, dice, resourceCost }) => [key, label, description, dice, resourceCost]), id);
    const baseReaction = [[id + "-f2-a1", "迎浪反擊", feature.text, "1d6+{職業等級}", 2]];
    assert.deepEqual(await readReaction(), baseReaction, "兼職使用職業等級，總等級 8 不會提前強化");
    await page.locator("#multiclass-level-0").selectOption("5");
    assert.deepEqual(await readReaction(), [[id + "-f2-a1", "迎浪重擊", feature.text + "\n反擊距離增加 5 呎。", "2d6+{職業等級}", 1]]);
    await page.locator("#multiclass-level-0").selectOption("7");
    assert.deepEqual(await readReaction(), [[id + "-f2-a1", "迎浪重擊", "改以兩道浪花反擊。", "2d6+{職業等級}", 1]]);
    await page.locator("#multiclass-level-0").selectOption("3");
    assert.deepEqual(await readReaction(), baseReaction, "降級還原原按鈕，保留相同 key");
    await page.evaluate(() => { DiceRoller.setEnabled(true); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-action-tab-reaction").click();
    const panel = page.locator("#tabletop-action-panel-reaction");
    const control = panel.getByRole("button", { name: /^使用迎浪反擊/u });
    const openUse = async () => {
      await expandAction(panel.locator(`[data-action-option-key="${id}-f2-a1"]`));
      await control.click();
    };
    const spent = () => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), resourceKey);
    await openUse();
    assert.match(await dialog(page).innerText(), /消耗 2 點礁鼓節拍（4 → 2），擲 1d6\+3/u);
    await action(page, "取消").click();
    assert.equal(await spent(), 0);
    for (const used of [2, 4]) {
      await openUse();
      await action(page, "使用能力").click();
      await page.waitForFunction(expected => JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]").length === expected, used / 2);
      const dice = page.locator("#dice-roller-modal");
      if (await dice.isVisible()) await page.locator("#dice-roller-close").click();
      assert.equal(await spent(), used);
    }
    assert.equal(await panel.getByRole("button", { name: /迎浪反擊.*已耗盡/u }).isDisabled(), true);
    await shortRest(page);
    assert.equal(await spent(), 4);
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    await page.locator("#multiclass-level-0").selectOption("5");
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await openRestTab(page);
    await page.locator('[data-rest="shortRest"]').click();
    assert.match(await dialog(page).innerText(), /礁鼓節拍：恢復 1 點/u);
    await action(page, "完成短休").click();
    await action(page, "結束").click();
    assert.equal(await spent(), 3);
    await page.locator('[data-rest="longRest"]').click();
    await action(page, "完成長休").click();
    assert.equal(await spent(), 0);
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await page.locator("#tabletop-action-tab-reaction").click();
    await expandAction(panel.locator(`[data-action-option-key="${id}-f2-a1"]`));
    await panel.getByRole("button", { name: /^使用迎浪重擊/u }).click();
    assert.match(await dialog(page).innerText(), /消耗 1 點礁鼓節拍（4 → 3），擲 2d6\+5/u);
    await action(page, "使用能力").click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]")[0]?.expression === "2d6+5");
    assert.equal(await spent(), 1);
    console.log("礁鼓師的分段按鈕編輯、兼職升降級、提示分頁、反應與免費移動、骰式、點數消耗及分段恢復通過。");
  } finally {
    await page.context().close();
  }
}

async function testSpellSlotActions(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  const id = "user-cl-slotcast";
  const subclassId = "user-sc-slotcast";
  try {
    await boot(page, url);
    await page.evaluate(async ({ id, subclassId }) => {
      const feature = { n: 1, level: 3, name: "潮光", text: "消耗法術位激發潮光。", actionSeq: 1 };
      const classes = [{ id, name: "潮光術士", shortName: { medium: "潮光", narrow: "潮", pdf: "潮" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [3], spellcasting: { progression: "none" }, featureSeq: 1,
        formulaSeq: 1, formulas: [{ n: 1, name: "星爆", expr: "{智力}d6" }],
        features: [{ ...feature, actionSeq: 2, actions: [{ n: 1, level: 3, mode: "action", label: "引潮", dice: "1d6" },
          { n: 2, level: 3, mode: "action", label: "星潮", dice: "〔星爆〕", use: { from: "spellSlot", minLevel: 1 } }] }] }];
      const subclasses = [{ id: subclassId, class: id, name: "潮光學派", shortName: "潮光", featureSeq: 1,
        features: [{ ...feature, name: "潮光餘波", actions: [{ n: 1, level: 3, mode: "action", label: "放出餘光",
          resolution: [{ effect: { kind: "damage", fixed: 3, damageType: "radiant" } }] }] }] }];
      const saved = await UserContent.replaceLibrary({ version: UserContent.VERSION, classes, subclasses });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      void UserClassEditor.open({ classId: id });
    }, { id, subclassId });
    const configureCost = async (button, level) => {
      await expandUserSettings(dialog(page));
      const row = dialog(page).getByRole("group", { name: "跑團快捷按鈕 1", exact: true });
      const minimum = row.getByLabel("最低法術位環階", { exact: true });
      await minimum.waitFor({ state: "hidden" });
      await row.getByLabel("使用時消耗", { exact: true }).selectOption("spellSlot");
      assert.deepEqual(await minimum.locator("option").allTextContents(), Array.from({ length: 9 }, (_, i) => `${i + 1} 環`));
      await minimum.selectOption(String(level));
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 812 });
        assert.equal(await row.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `slot controls fit ${width}px`);
      }
      await page.setViewportSize({ width: 375, height: 812 });
      await action(page, button).click();
      await minimum.waitFor({ state: "hidden" });
    };
    await dialog(page).locator(".user-subclass-feature > summary").click();
    await configureCost("儲存職業", 2);
    await page.evaluate(id => { void UserContent.openSubclassEditor(id); }, subclassId);
    await dialog(page).locator("summary").filter({ hasText: "等級 3：潮光餘波" }).click();
    await configureCost("儲存子職", 3);
    assert.deepEqual(await page.evaluate(() => [UserContent.getClasses()[0], UserContent.getState().subclasses[0]]
      .map(work => work.features[0].actions[0].use)), [{ from: "spellSlot", minLevel: 2 }, { from: "spellSlot", minLevel: 3 }]);
    await page.evaluate(async ({ id, subclassId }) => {
      await applyStateObject({ class: id, level: "3", subclass: subclassId, race: "human", background: "sage", int: "10",
        __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level: 5 }, { classId: "warlock", level: 3 }] } });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, { id, subclassId });
    await page.locator("#tabletop-action-tab-action").click();
    const panel = page.locator("#tabletop-action-panel-action");
    const chooseAction = key => expandAction(panel.locator(`[data-action-option-key="${key}-f1-a1"]`));
    const use = panel.getByRole("button", { name: "使用能力", exact: true });
    const slot = () => dialog(page).getByLabel("使用環位", { exact: true });
    const spent = () => page.evaluate(() => {
      const state = collectStateObject();
      return [state.__spellSlotsUsed, state.__pactSlotsUsed || 0, JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length];
    });
    const star = panel.locator(`[data-action-option-key="${id}-f1-a2"]`);
    await expandAction(star);
    await use.click();
    await page.getByText(/骰數須為 1～100/u).waitFor();
    assert.equal(await slot().count(), 0);
    assert.deepEqual(await spent(), [{}, 0, 0], "公式無法計算時不扣法術位也不寫歷史");
    await chooseAction(id);
    assert.equal(await panel.locator(".tabletop-user-dice__roll").count(), 0, "the authored dice cannot bypass the slot cost");
    await use.click();
    await slot().waitFor();
    assert.deepEqual(await slot().locator("option").allTextContents(), ["2 環法術位（剩餘 3）", "2 環契約法術位（剩餘 2）", "3 環法術位（剩餘 2）"]);
    await action(page, "取消").click();
    assert.deepEqual(await spent(), [{}, 0, 0]);
    await use.click();
    await slot().selectOption({ label: "2 環契約法術位（剩餘 2）" });
    await action(page, "使用能力").click();
    await page.waitForFunction(() => collectStateObject().__pactSlotsUsed === 1);
    assert.deepEqual(await spent(), [{}, 1, 1]);
    if (await page.locator("#dice-roller-modal").isVisible()) await page.locator("#dice-roller-close").click();

    await chooseAction(subclassId);
    await use.click();
    await slot().waitFor();
    assert.deepEqual(await slot().locator("option").allTextContents(), ["3 環法術位（剩餘 2）"]);
    await page.evaluate(() => document.getElementById("spellslot3-1").click());
    await action(page, "使用能力").click();
    await page.getByText("能力或法術位已變更。這次沒有消耗法術位，也沒有擲骰。", { exact: true }).waitFor();
    assert.deepEqual(await spent(), [{ 3: 1 }, 1, 1]);
    await use.click();
    await action(page, "使用能力").click();
    await page.locator(".dice-roller-automated-result").getByText("3（固定值）").waitFor();
    assert.deepEqual(await spent(), [{ 3: 2 }, 1, 2]);
    await page.locator("#dice-roller-close").click();
    assert.equal(await use.isDisabled(), true);
    assert.equal(await page.evaluate(() => TabletopMode.createSpellSlotFromPoints(2).ok), true);
    await chooseAction(id);
    await use.click();
    await slot().selectOption({ label: "2 環法術位（剩餘 4）" });
    await action(page, "使用能力").click();
    await page.waitForFunction(() => collectStateObject().createdSpellSlots?.[2]?.used === 1);
    assert.deepEqual(await spent(), [{ 3: 2 }, 1, 3], "the temporary slot is spent before a regular 2nd-level slot");
    if (await page.locator("#dice-roller-modal").isVisible()) await page.locator("#dice-roller-close").click();
    await page.evaluate(() => {
      document.getElementById("int").value = "14";
      DiceRoller.setEnabled(false);
    });
    await expandAction(star);
    await use.click();
    await dialog(page).getByText(/請手動擲 2d6/u).waitFor();
    await page.evaluate(() => { document.getElementById("int").value = "10"; });
    await action(page, "使用能力").click();
    await page.getByText("能力或法術位已變更。這次沒有消耗法術位，也沒有擲骰。", { exact: true }).waitFor();
    assert.deepEqual(await spent(), [{ 3: 2 }, 1, 3], "確認前公式失效時不扣費");
    await page.evaluate(() => { document.getElementById("int").value = "14"; });
    await use.click();
    await action(page, "使用能力").click();
    assert.deepEqual(await spent(), [{ 1: 1, 3: 2 }, 1, 3], "合法的手擲仍扣位，不寫擲骰歷史");
    assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
    await boot(page, url);
    assert.deepEqual(await spent(), [{ 1: 1, 3: 2 }, 1, 3]);
    assert.deepEqual(await page.evaluate(() => collectStateObject().createdSpellSlots), { 2: { count: 1, used: 1 } });
    console.log("自創職業與子職按鈕：編輯最低法術位環階、一般／契約／臨時法術位、取消、確認前資源變更、擲骰結算與重開通過。");
  } finally {
    await page.context().close();
  }
}

async function testIndependentState(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    const id = "user-feat-watchful";
    await page.evaluate(async id => {
      const feat = { id, name: "留心", type: "general", effects: [{ name: "戒備", text: "聚精會神。" }] };
      if (!(await UserContent.replaceLibrary({ version: UserContent.VERSION, feats: [feat] })).ok) throw new Error("Failed to set up the source work");
      applyStateObject({ class: "fighter", level: "4", race: "human", dex: "20" });
    }, id);
    await openLibrary(page);
    await openKind(page, "feats");
    assert.equal(await library(page).locator(".user-library-item__state").count(), 0);
    const editWork = action(page, "編輯留心");
    for (const width of [1280, 414, 360, 320]) {
      await page.setViewportSize({ width, height: 812 });
      assert.ok(await editWork.evaluate(button => {
        const row = button.closest(".user-library-item");
        const name = row.querySelector(".user-library-item__name");
        return row.scrollWidth <= row.clientWidth && name.scrollWidth <= name.clientWidth && button.scrollWidth <= button.clientWidth;
      }), `${width}: edit button and short work name fit without clipping`);
    }
    await editWork.click();
    const toggle = dialog(page).locator(".user-editor-fold > summary").filter({ hasText: "可開關的自訂效果（選填）" });
    await toggle.waitFor();
    const name = page.locator("#user-work-state-name");
    assert.equal(await name.isVisible(), false);
    await toggle.click();
    assert.match(await dialog(page).innerText(), /所有角色都能在跑團時開關這個效果，不必先取得這項房規。[\s\S]*跑團模式的「總覽」選「＋ 開啟自訂效果」/);
    await page.locator("#user-work-state-keep").check();
    await toggle.click();
    await action(page, "儲存專長").click();
    assert.ok(await name.evaluate(field => field === document.activeElement));
    assert.equal(await name.getAttribute("aria-invalid"), "true");
    assert.equal(await page.locator("#user-work-state-name-message").innerText(), "請填寫 1～6 字的效果名稱。");
    await name.fill("戒備");
    assert.equal(await name.getAttribute("aria-invalid"), null);
    const grants = dialog(page).getByRole("group", { name: "開啟時套用的效果" });
    assert.doesNotMatch(await grants.innerText(), /即使原本更高/);
    await grants.locator("#user-work-state-grant-add").selectOption({ label: "固定 AC" });
    await grants.getByLabel("固定 AC（0～99）").fill("8");
    assert.match(await grants.innerText(), /即使原本更高也一樣。多個效果同時固定 AC 時，取其中最高的數字/);
    await grants.getByRole("button", { name: "固定 AC 的影響" }).click();
    assert.match(await grants.innerText(), /效果結束後會恢復原本的手填值/);
    assert.ok(await dialog(page).locator(".app-dialog__body").evaluate(body => body.scrollWidth <= body.clientWidth), "fixed AC help fits at 320px");
    await page.keyboard.press("Escape");
    assert.equal(await grants.getByRole("button", { name: "固定 AC 的影響" }).getAttribute("aria-expanded"), "false");
    await page.locator("#user-work-state-grant-add").selectOption("expertise");
    await dialog(page).getByLabel("察覺", { exact: true }).check();
    await toggle.click();
    await action(page, "儲存專長").click();
    await library(page).waitFor();
    await library(page).getByText("在跑團模式的「總覽」選「＋ 開啟自訂效果」，再選「戒備」。", { exact: true }).waitFor();
    await action(page, "到角色卡查看專長欄").waitFor();
    await action(page, "編輯留心").click();
    await toggle.waitFor();
    assert.match(await toggle.innerText(), /戒備/);
    assert.equal(await name.isVisible(), false);
    await action(page, "儲存專長").click();
    await library(page).waitFor();
    await action(page, "關閉").click();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
    await page.getByLabel("開啟自訂效果").selectOption("ws:" + id);
    await page.getByText("開啟「戒備」？", { exact: true }).waitFor();
    await action(page, "開啟「戒備」").click();
    await page.waitForFunction(id => TabletopMode.isStateActive("ws:" + id), id);
    const read = () => page.evaluate(() => ({ ac: document.querySelector("#tabletop-ac")?.textContent,
      sources: TabletopMode.getEffectSources().filter(entry => entry.state?.startsWith("ws:")).map(entry => entry.effects),
      permanentExpertise: document.getElementById("exp-察覺").checked }));
    const active = await read();
    assert.deepEqual(active.sources, [{ expertise: ["察覺"], acFinal: 8 }]);
    assert.equal(active.permanentExpertise, false);
    assert.ok(active.ac?.includes("8"));
    const download = await exportCharacter(page);
    const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    assert.equal(backup.library.feats[0].id, id);
    assert.deepEqual(backup.character.state.activeStates, [{ id: "ws:" + id }]);
    const viewer = await browser.newPage();
    try {
      await boot(viewer, url);
      await viewer.evaluate(async work => {
        const conflicting = { ...work, workState: { label: "原狀態" } };
        if (!(await UserContent.replaceLibrary({ version: UserContent.VERSION, feats: [conflicting] })).ok) throw new Error("Failed to create the collision");
      }, backup.library.feats[0]);
      await importCharacter(viewer, await download.path());
      const remapped = await viewer.evaluate(() => ({
        active: TabletopMode.collectState().activeStates?.[0]?.id,
        source: UserContent.getState().feats.find(work => work.workState.label === "戒備")?.id,
        original: UserContent.getState().feats.find(work => work.workState.label === "原狀態")?.id
      }));
      assert.equal(remapped.original, id);
      assert.notEqual(remapped.source, id);
      assert.equal(remapped.active, "ws:" + remapped.source);
    } finally { await viewer.context().close(); }
    await page.getByRole("button", { name: "關閉「戒備」", exact: true }).first().click();
    await page.getByText("已關閉「戒備」。", { exact: true }).first().waitFor();
    assert.deepEqual((await read()).sources, []);
    assert.equal((await read()).permanentExpertise, false);
    const manualAc = await page.evaluate(async id => {
      const library = UserContent.getState();
      library.feats[0].grants = { acFinal: 0 };
      if (!(await UserContent.replaceLibrary(library)).ok) throw new Error("Failed to add the permanent AC grant");
      const manual = { class: "fighter", level: "4", race: "human", "auto-calculate-key-stats-toggle": false, "ac-display": "44" };
      applyStateObject({ ...manual, "feat-choice-fighter-level-4": id });
      const read = () => {
        const note = document.getElementById("ac-fixed-note");
        return [getSheetArmorClassText(), document.getElementById("equipment-current-ac-value").textContent, collectStateObject()["ac-display"],
          document.getElementById("ac-display").hidden, note.hidden ? "" : note.textContent];
      };
      const fixed = read();
      applyStateObject({ ...manual, "feat-choice-fighter-level-4": "" });
      return [fixed, read()];
    }, id);
    assert.match(manualAc[0][4], /AC 由〈留心.*〉固定，效果結束後會恢復原本的手填值/);
    assert.deepEqual(manualAc[0].slice(0, 4), ["0", "0", "44", true]);
    assert.deepEqual(manualAc[1], ["44", "44", "44", false, ""]);
    console.log("可開關效果：房規庫編輯、長休保留設定、跑團選單、最終 AC、可逆專精與手動 AC 還原通過。");
  } finally { await page.context().close(); }
}

async function testFeatToggleState(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  try {
    await boot(page, url);
    const id = "user-feat-tidemark";
    await page.evaluate(async id => {
      const feat = { id, name: "潮痕之姿", type: "general", effects: [{ name: "潮痕", text: "在身上形成潮痕。" }],
        resource: { uses: { kind: "fixed", count: 2 }, recover: { short: 0 } } };
      if (!(await UserContent.replaceLibrary({ version: 3, feats: [feat] })).ok) throw new Error("Could not create the feat fixture.");
      void UserContent.openFeatEditor(id);
    }, id);
    const stateEditor = dialog(page).getByRole("group", { name: "專長狀態（選填）" });
    await verifyStateFieldOrder(page, "專長");
    await stateEditor.getByLabel("在跑團模式中手動啟用或結束").check();
    await stateEditor.getByLabel("狀態名稱").fill("潮痕");
    await stateEditor.getByLabel("啟用時消耗").selectOption("self");
    await stateEditor.getByLabel("啟用時獲得臨時 HP").selectOption("fixed");
    await stateEditor.getByLabel("臨時 HP（1～50）").fill("5");
    await action(page, "＋ 新增一組效果").click();
    const stateGrants = dialog(page).locator(".user-content-state-grants");
    await stateGrants.getByLabel("狀態", { exact: true }).selectOption(id);
    await stateGrants.locator('select[id$="-grant-add"]').selectOption("acBonus");
    await stateGrants.getByLabel("AC 加值", { exact: true }).selectOption("2");
    await action(page, "儲存專長").click();
    await stateEditor.waitFor({ state: "hidden" });
    await page.evaluate(id => {
      applyStateObject({ class: "fighter", level: "4", race: "human", "feat-choice-fighter-level-4": id });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    }, id);
    const card = page.locator(`[data-tabletop-state="${id}"]:visible`);
    await card.getByRole("button", { name: "啟動潮痕" }).click();
    assert.match(await dialog(page).innerText(), /將消耗 1 次.*2 → 1/u);
    assert.match(await dialog(page).innerText(), /AC 加值：\+2/u);
    await action(page, "啟動潮痕").click();
    await page.waitForFunction(id => TabletopMode.isStateActive(id), id);
    assert.deepEqual(await page.evaluate(id => [TabletopMode.getBuiltInResourceSpent(id + "-r"), TabletopMode.collectState().temporaryHp], id), [1, 5]);
    assert.deepEqual(await page.evaluate(id => TabletopMode.getEffectSources().filter(entry => entry.state === id).map(entry => entry.effects), id),
      [{ acBonus: { value: 2 } }]);
    const download = await exportCharacter(page);
    const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    assert.deepEqual(backup.character.state.activeStates, [{ id }]);
    assert.equal(backup.library.feats[0].state.label, "潮痕");
    const share = await page.evaluate(() => collectShareState());
    assert.equal(share.activeStates, undefined);
    assert.equal(share.__userContent.feats[0].state.label, "潮痕");
    const viewer = await browser.newPage();
    try {
      const sharedUrl = new URL(url);
      sharedUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
      await boot(viewer, sharedUrl.href);
      await viewer.waitForFunction(id => SHARE_MODE && TabletopMode.getStateDefinitions().some(state => state.id === id), id);
      assert.equal(await viewer.evaluate(id => TabletopMode.isStateActive(id), id), false);
      await assertShareStorageIsolated(viewer);
      await boot(viewer, url);
      await importCharacter(viewer, await download.path());
      await viewer.waitForFunction(id => TabletopMode.isStateActive(id), id);
    } finally {
      await viewer.context().close();
    }
    assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
    await boot(page, url);
    await page.waitForFunction(id => TabletopMode.isStateActive(id), id);
    await page.evaluate(async () => applyStateObject({ ...collectStateObject(), "feat-choice-fighter-level-4": "" }));
    await page.waitForFunction(id => !TabletopMode.isStateActive(id) && !TabletopMode.getStateDefinitions().some(state => state.id === id), id);
    console.log("自創專長狀態：編輯、次數消耗、臨時 HP、備份、分享、重開與取消選用通過。");
  } finally {
    await page.context().close();
  }
}

async function testRaceToggleState(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: "reduce" });
  const race = "user-race-tidefolk", id = race + "-t1";
  try {
    await boot(page, url);
    await page.evaluate(async race => {
      const work = { id: race, name: "潮裔", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
        traits: [{ n: 1, level: 1, name: "潮痕", text: "形成潮痕。", resource: { uses: { kind: "fixed", count: 2 }, recover: { short: 0 } } }] };
      if (!(await UserContent.replaceLibrary({ version: 4, races: [work] })).ok) throw new Error("race fixture");
      void UserContent.openRaceEditor(race);
    }, race);
    const editor = dialog(page).getByRole("group", { name: "種族特質狀態（選填）" });
    assert.ok(await dialog(page).getByLabel("讓玩家在角色卡上選 1 個起源專長").count());
    await dialog(page).locator(".user-race-trait-row > summary").click();
    await verifyStateFieldOrder(page, "種族特質");
    await editor.getByLabel("在跑團模式中手動啟用或結束").check();
    await editor.getByLabel("狀態名稱").fill("潮痕");
    await editor.getByLabel("啟用時消耗").selectOption("self");
    await editor.getByLabel("短休後").check();
    await editor.getByLabel("啟用時獲得臨時 HP").selectOption("fixed");
    await editor.getByLabel("臨時 HP（1～50）").fill("5");
    await action(page, "＋ 新增一組效果").click();
    const grants = dialog(page).locator(".user-content-state-grants");
    await grants.getByLabel("狀態", { exact: true }).selectOption(id);
    await grants.locator('select[id$="-grant-add"]').selectOption("acBonus");
    await grants.getByLabel("AC 加值", { exact: true }).selectOption("2");
    await action(page, "儲存種族").click();
    await editor.waitFor({ state: "hidden" });
    await page.evaluate(race => { applyStateObject({ class: "fighter", level: "4", race }); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); }, race);
    await page.locator(`[data-tabletop-state="${id}"]:visible`).getByRole("button", { name: "啟動潮痕" }).click();
    assert.match(await dialog(page).innerText(), /AC 加值：\+2/u);
    await action(page, "啟動潮痕").click();
    await page.waitForFunction(id => TabletopMode.isStateActive(id), id);
    assert.deepEqual(await page.evaluate(id => [TabletopMode.getBuiltInResourceSpent(id + "-r"), TabletopMode.collectState().temporaryHp], id), [1, 5]);
    assert.deepEqual(await page.evaluate(id => TabletopMode.getEffectSources().filter(entry => entry.state === id).map(entry => entry.effects), id), [{ acBonus: { value: 2 } }]);
    const download = await exportCharacter(page);
    const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    assert.deepEqual(backup.character.state.activeStates, [{ id }]);
    assert.equal(backup.library.races[0].traits[0].state.label, "潮痕");
    const share = await page.evaluate(() => collectShareState());
    assert.equal(share.activeStates, undefined);
    assert.equal(share.__userContent.races[0].traits[0].state.label, "潮痕");
    const viewer = await browser.newPage();
    try {
      const sharedUrl = new URL(url);
      sharedUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
      await boot(viewer, sharedUrl.href);
      await viewer.waitForFunction(id => SHARE_MODE && TabletopMode.getStateDefinitions().some(state => state.id === id), id);
      assert.equal(await viewer.evaluate(id => TabletopMode.isStateActive(id), id), false);
      await assertShareStorageIsolated(viewer);
      await boot(viewer, url);
      await importCharacter(viewer, await download.path());
      await viewer.waitForFunction(id => TabletopMode.isStateActive(id), id);
    } finally { await viewer.context().close(); }
    assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
    await boot(page, url);
    await page.waitForFunction(id => TabletopMode.isStateActive(id), id);
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await shortRest(page);
    assert.equal(await page.evaluate(id => TabletopMode.isStateActive(id), id), false);
    assert.equal(await page.evaluate(id => TabletopMode.startState(id).ok, id), true);
    await page.evaluate(() => applyStateObject({ ...collectStateObject(), race: "human" }));
    await page.waitForFunction(id => !TabletopMode.isStateActive(id) && !TabletopMode.getStateDefinitions().some(state => state.id === id), id);
    const collision = await page.evaluate(async race => {
      const work = structuredClone(UserContent.getLibrary().races[0]);
      work.traits[0].text = "另一個版本。";
      const incoming = { version: 5, races: [work] };
      const first = await UserContent.mergeLibrary(incoming);
      const copy = first.library.races.find(item => item.id !== race);
      const second = await UserContent.mergeLibrary(incoming);
      return { ok: first.ok && second.ok, id: copy.id, referenced: copy.traits[0].stateGrants[0].state, count: second.library.races.length };
    }, race);
    assert.equal(collision.ok, true);
    assert.equal(collision.referenced, collision.id + "-t1");
    assert.equal(collision.count, 2, "重複匯入撞號作品時沿用已重映射的副本");
    console.log("自創種族狀態：編輯、次數、效果、備份、分享、重開與換種族通過。");
  } finally { await page.context().close(); }
}

async function testClassCrafting(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    await boot(page, url);
    const id = "user-cl-tidecase";
    const featureId = `${id}-f1`;
    const models = ["user-item-tidebox1", "user-item-tidebox2", "user-item-tidebox3"];
    const names = ["定潮匣", "引潮匣", "藏潮匣"];
    await page.evaluate(async ({ id, models, names }) => {
      const classes = [{ id, name: "潮匣師", shortName: { medium: "潮匣", narrow: "匣", pdf: "匣" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 1,
        features: [{ n: 1, level: 2, name: "潮匣工藝", text: "用浪聲標記所做的匣子。", crafting: { limit: 1, expiry: "nextLongRest" },
          optionSet: { mode: "learn", count: 2, itemSeq: 3, items: names.map((name, index) => ({ n: index + 1,
            name: `${name}方案`, text: "讓匣子留住潮汐的聲音。", template: { kind: "magic", id: models[index] } })) } }] }];
      const items = names.map((name, index) => ({ id: models[index], name, kind: "wondrous", rarity: "uncommon", use: "worn", attunement: true,
        weight: 1, text: "只有持有人聽得到盒裡的潮聲。", pool: { label: "潮聲", max: 5, recover: "longRest", amount: 1 } }));
      if (!(await UserContent.replaceLibrary({ version: 2, classes, items })).ok) throw new Error("Expected to add crafting recipes and fixed item templates.");
      applyStateObject({ class: "fighter", level: "5", con: "14", hp: "18", race: "human",
        __multiclass: { enabled: true, classes: [{ classId: id, level: 2 }] } });
      if (!Inventory.add({ magic: { id: models[0] }, quantity: 1 }, { newStack: true })) throw new Error("Expected to add a matching ordinary item.");
    }, { id, models, names });
    const read = () => page.evaluate(() => Inventory.getState().items);
    const ordinary = (await read())[0];
    assert.equal(ordinary.magic.id, models[0]);
    await page.evaluate(id => openCharacterFeatures("class", null, { classId: id }), id);
    for (const n of [1, 2]) await page.locator(`#${featureId}-o${n}:visible`).check();
    await page.locator("#character-features-modal .app-dialog__close").click();
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-action-tab-action").click();
    const openCrafting = async () => {
      await expandAction(page.locator(`[data-action-option-key="${featureId}-craft"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: "製作成品", exact: true }).click();
    };
    await openCrafting();
    assert.match(await dialog(page).innerText(), /潮匣師・潮匣工藝/u);
    assert.match(await dialog(page).innerText(), /加入 定潮匣 ×1/u);
    await action(page, "取消").click();
    assert.deepEqual(await read(), [ordinary]);
    await openCrafting();
    await action(page, "製作").click();
    await page.locator(".app-toast__message").filter({ hasText: "已製作定潮匣" }).waitFor();
    const first = (await read()).find(entry => entry.crafted);
    assert.notEqual(first.uid, ordinary.uid);
    assert.deepEqual(first.crafted, { classId: id, featureId, optionId: `${featureId}-o1`, expiry: "nextLongRest" });
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    await openLibrary(page);
    const itemGroup = await openKind(page, "items");
    await itemGroup.locator(`[data-item-id="${models[0]}"] .user-library-item__edit`).click();
    await dialog(page).locator(".user-content-delete").click();
    const deleteNotice = await dialog(page).locator(".app-dialog__body").innerText();
    assert.match(deleteNotice, /物品欄 2 件/u);
    assert.match(deleteNotice, /其中 1 件會轉成一般物品.*移除魔法效果/u);
    assert.match(deleteNotice, /1 件成品會留在物品欄[\s\S]*\n\n這個作品只會從這台裝置刪除/u);
    await action(page, "取消").click();
    await action(page, "取消").click();
    await action(page, "關閉").click();
    assert.deepEqual(await read(), [ordinary, first]);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-action-tab-action").click();
    await openCrafting();
    const replace = dialog(page).getByLabel("要替換的成品");
    assert.deepEqual(await replace.locator("option").evaluateAll(options => options.filter(option => option.value).map(option => option.value)), [first.uid]);
    await dialog(page).getByLabel("方案", { exact: true }).selectOption(`${featureId}-o2`);
    await replace.selectOption(first.uid);
    assert.match(await dialog(page).innerText(), /移除 定潮匣/u);
    assert.match(await dialog(page).innerText(), /加入 引潮匣 ×1/u);
    await action(page, "替換並製作").click();
    await page.locator(".app-toast__message").filter({ hasText: "已製作引潮匣" }).waitFor();
    const replacement = (await read()).find(entry => entry.crafted);
    assert.notEqual(replacement.uid, first.uid);
    assert.equal(replacement.magic.id, models[1]);
    assert.deepEqual((await read()).find(entry => entry.uid === ordinary.uid), ordinary);
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
    const backup = await exportCharacter(page);
    const restored = await browser.newPage();
    try {
      await boot(restored, url);
      await importCharacter(restored, { name: "tide-crafter.json", mimeType: "application/json", buffer: fs.readFileSync(await backup.path()) });
      await restored.waitForFunction(uid => Inventory.getState().items.some(entry => entry.uid === uid), replacement.uid);
      assert.deepEqual(await restored.evaluate(() => Inventory.getState().items), [ordinary, replacement]);
      assert.deepEqual(await restored.evaluate(featureId => collectStateObject().__userContentPicks[featureId].options, featureId),
        [`${featureId}-o1`, `${featureId}-o2`]);
    } finally {
      await restored.close();
    }
    const shareUrl = new URL(url);
    shareUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, shareUrl.href);
      await viewer.waitForFunction(() => SHARE_MODE && Inventory.getState().items.length === 2);
      assert.deepEqual(await viewer.evaluate(() => UserContent.getLibrary().items.map(item => item.id).sort()), models.slice(0, 2));
      assert.equal(await viewer.evaluate(featureId => TabletopMode.getCraftingPreview(featureId, `${featureId}-o1`).ok, featureId), false);
      await assertShareStorageIsolated(viewer);
    } finally {
      await viewer.close();
    }
    await page.waitForFunction(uid => JSON.parse(getStoredCharacterAutosave())?.__inventory?.items.some(entry => entry.uid === uid), replacement.uid);
    await boot(page, url);
    await page.waitForFunction(uid => Inventory.entries().some(entry => entry.uid === uid), replacement.uid);
    assert.deepEqual(await read(), [ordinary, replacement]);
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await shortRest(page);
    assert.deepEqual(await read(), [ordinary, replacement]);
    await page.locator('[data-rest="longRest"]').click();
    assert.match(await dialog(page).innerText(), /長休後消失的成品[\s\S]*引潮匣/u);
    await action(page, "取消").click();
    assert.deepEqual(await read(), [ordinary, replacement]);
    const checkpoint = () => page.evaluate(() => ({ inventory: Inventory.getState(), hp: document.getElementById("hp").value,
      tabletop: TabletopMode.collectState(), autosave: getStoredCharacterAutosave() }));
    const beforeFailure = await checkpoint();
    await page.locator('[data-rest="longRest"]').click();
    await failCharacterWrites(page);
    await action(page, "完成長休").click();
    await page.waitForFunction(() => Boolean(document.getElementById("tabletop-rest-error")?.textContent));
    await page.evaluate(() => window.restoreFailedCharacterWrites());
    assert.deepEqual(await checkpoint(), beforeFailure);
    await action(page, "取消").click();
    await page.locator('[data-rest="longRest"]').click();
    await action(page, "完成長休").click();
    await page.getByText("完成長休，獲得英雄激勵。已移除 1 件到期成品。", { exact: true }).waitFor();
    assert.ok(await page.locator("#heroic-inspiration").isChecked());
    assert.deepEqual(await read(), [ordinary]);
    await boot(page, url);
    await page.waitForFunction(uid => Inventory.entries().some(entry => entry.uid === uid), ordinary.uid);
    assert.deepEqual(await read(), [ordinary]);
    console.log("潮匣師：同模板普通物與成品分開，取消、指定替換、重開、匯入、分享、長休到期與失敗回復通過。");
  } finally {
    await context.close();
  }
}

async function testClassAttunement(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const page = await device.newPage();
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, "星結織匠");
    for (const [index, name] of ["定星結", "交星結", "眾星結"].entries()) {
      await action(page, "＋新增能力").click();
      const ability = `#user-cl-feature-${index + 1}`;
      await page.locator(ability + "-level").fill(String(2 * (index + 1)));
      await page.locator(ability + "-name").fill(name);
      await page.locator(ability + "-text").fill("將物品繫上星紋，保持你與它的聯繫。");
      const limit = setting(page, ability + "-attunement-limit");
      await limit.click();
      await page.locator(ability + "-attunement-limit").selectOption(String(4 + index));
      await limit.click();
      assert.ok((await limit.innerText()).includes(`${4 + index} 件`));
    }
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    const id = await page.evaluate(() => UserContent.getClasses().find(item => item.name === "星結織匠")?.id);
    assert.ok(id);
    await action(page, "關閉").click();
    assert.deepEqual(await page.evaluate(() => [getCharacterAttunementLimit(), getAttunementLimit("rogue", 12, "thief"),
      getAttunementLimit("rogue", 13, "thief")]), [3, 3, 4]);
    const models = await page.evaluate(async id => {
      const names = ["白星別針", "紅星別針", "藍星別針", "灰星別針", "紫星別針", "金星別針", "綠星別針"];
      const items = names.map((name, index) => ({ id: `user-item-attune0${index + 1}`, name, kind: "wondrous", rarity: "uncommon",
        use: "worn", weight: 1, attunement: true, text: "同調後可辨認別針上的星紋。" }));
      if (!(await UserContent.replaceLibrary({ ...UserContent.getLibrary(), items })).ok) throw new Error("Expected to add attunement fixtures.");
      applyStateObject({ class: "fighter", level: "5", race: "human",
        __multiclass: { enabled: true, classes: [{ classId: id, level: 1 }] } });
      if (!Inventory.add(items.concat(items[0]).map(item => ({ magic: { id: item.id }, quantity: 1 })), { newStack: true })) {
        throw new Error("Expected to add separate items and a matching copy.");
      }
      return Inventory.entries().map(entry => entry.uid);
    }, id);
    const limit = () => page.evaluate(() => getCharacterAttunementLimit());
    assert.equal(await limit(), 3);
    for (const [level, maximum] of [[2, 4], [3, 4], [4, 5], [6, 6]]) {
      await page.locator("#multiclass-level-0").selectOption(String(level));
      assert.equal(await limit(), maximum);
    }
    await page.locator('[aria-controls="tab-equipment"]').click();
    await page.locator("#attunement-open").click();
    for (const [index, uid] of models.slice(0, 6).entries()) {
      await dialog(page).getByLabel(`同調第 ${index + 1} 格`, { exact: true }).selectOption(uid);
    }
    const attuned = () => page.evaluate(() => Inventory.entries().filter(entry => entry.attuned).map(entry => entry.uid));
    assert.deepEqual(await attuned(), models.slice(0, 6));
    const duplicate = dialog(page).getByLabel("同調第 2 格", { exact: true }).locator(`option[value="${models[7]}"]`);
    assert.equal(await duplicate.evaluate(option => option.disabled), true);
    await page.keyboard.press("Escape");
    await page.locator('[aria-controls="tab-basic"]').click();
    await page.locator("#multiclass-level-0").selectOption("2");
    assert.equal(await limit(), 4);
    assert.deepEqual(await attuned(), models.slice(0, 6));
    await page.locator('[aria-controls="tab-equipment"]').click();
    await page.locator("#attunement-open").click();
    assert.match(await dialog(page).innerText(), /超過上限.*4/u);
    const attempt = dialog(page).getByLabel("同調第 1 格", { exact: true });
    const spare = attempt.locator(`option[value="${models[6]}"]`);
    if (await spare.count() && !(await spare.isDisabled()) && !(await attempt.isDisabled())) await attempt.selectOption(models[6]);
    assert.deepEqual(await attuned(), models.slice(0, 6));
    await page.keyboard.press("Escape");
    const shareUrl = new URL(url);
    shareUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, shareUrl.href);
      await viewer.waitForFunction(() => SHARE_MODE && Inventory.entries().length === 8);
      assert.deepEqual(await viewer.evaluate(() => [getCharacterAttunementLimit(), Inventory.entries().filter(entry => entry.attuned).map(entry => entry.uid)]),
        [4, models.slice(0, 6)]);
    } finally {
      await viewer.close();
    }
    await page.waitForFunction(() => JSON.parse(getStoredCharacterAutosave())?.__inventory?.items.filter(entry => entry.attuned).length === 6);
    await boot(page, url);
    await page.waitForFunction(() => Inventory.entries().length === 8);
    assert.deepEqual([await limit(), await attuned()], [4, models.slice(0, 6)]);
    console.log("星結織匠：3／4／5／6 件同調上限、妙手、同品項、升降級、超額操作、重開與分享通過。");
  } finally {
    await device.close();
  }
}

async function testClassChargeConversion(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const id = "user-cl-dunesong";
  const featureId = `${id}-f2`;
  try {
    await boot(page, url);
    const { ordinary, crafted, pool } = await page.evaluate(async id => {
      const templateId = "user-item-sandlamp";
      const record = { id, name: "沙音織匠", shortName: { medium: "沙音", narrow: "沙", pdf: "沙" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 2,
        features: [{ n: 1, level: 1, name: "沙音燈", text: "讓燈芯收起沙丘的聲音。", crafting: { limit: 2, expiry: "keep" },
          optionSet: { mode: "learn", count: 1, itemSeq: 2, items: [{ n: 1, name: "沙燈方案", text: "製作一盞沙燈。",
            template: { kind: "magic", id: templateId } }, { n: 2, name: "聽沙", text: "聽沙丘的聲音。" }] } },
        { n: 2, level: 2, name: "聚沙流光", text: "讓成品補回流光。", chargeConversion: { bank: "either", minLevel: 1, amount: 2 } }] };
      const item = { id: templateId, name: "沙唱燈", kind: "wondrous", rarity: "uncommon", use: "worn", weight: 1,
        text: "燈芯低鳴。", pool: { label: "流光", max: 5, recover: "longRest", amount: 1 } };
      if (!(await UserContent.replaceLibrary({ version: 2, classes: [record], items: [item] })).ok) throw new Error("Expected a conversion feature and charge pool.");
      const craftingId = `${id}-f1`;
      const optionId = `${craftingId}-o1`;
      applyStateObject({ class: "wizard", level: "2", int: "14", cha: "14", hp: "18", race: "human", background: "soldier",
        __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 2 }, { classId: id, level: 2 }] },
        __userContentPicks: { [craftingId]: { options: [optionId] } } });
      if (!Inventory.add({ magic: { id: templateId }, quantity: 1 }, { newStack: true })) throw new Error("Expected an ordinary copy.");
      const ordinary = Inventory.entries().find(entry => entry.magic?.id === templateId);
      const crafted = [];
      for (let index = 0; index < 2; index += 1) {
        const preview = TabletopMode.getCraftingPreview(craftingId, optionId);
        const added = await TabletopMode.commitCraftingItem(craftingId, optionId, "", preview.token);
        if (!added.ok) throw new Error(added.reason);
        crafted.push(added.item.uid);
      }
      const pool = Inventory.getCharges(Inventory.getEntry(crafted[0]))[0].id;
      [ordinary.uid, ...crafted].forEach(uid => Inventory.setCharges(uid, pool, 1));
      await saveAllFields();
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      return { ordinary: ordinary.uid, crafted, pool };
    }, id);
    assert.ok(ordinary && crafted.every(Boolean) && new Set([ordinary, ...crafted]).size === 3);
    const snapshot = () => page.evaluate(({ ordinary, crafted }) => ({
      charges: [ordinary, ...crafted].map(uid => Inventory.getCharges(Inventory.getEntry(uid))[0]?.left),
      ordinary: TabletopMode.getCanonicalSpellSlotGroups()[0].controls.filter(control => control.checked).length,
      pact: TabletopMode.getCanonicalPactSlotGroup().controls.filter(control => control.checked).length,
      autosave: getStoredCharacterAutosave()
    }), { ordinary, crafted });
    async function openConversion() {
      await expandAction(page.locator(`[data-action-option-key="${featureId}-charge"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: "補充成品充能", exact: true }).click();
    }
    const choice = label => dialog(page).getByLabel(label, { exact: true });
    async function choose(uid, bank) {
      await choice("成品").selectOption(uid);
      await choice("充能池").selectOption(pool);
      const slot = await choice("法術位").locator("option").filter({ hasText: bank }).getAttribute("value");
      await choice("法術位").selectOption(slot);
      return slot;
    }
    await openConversion();
    assert.deepEqual(await choice("成品").locator("option").evaluateAll(options => options.filter(option => option.value).map(option => option.value)), crafted);
    assert.match(await choice("成品").innerText(), /第 1 件 沙唱燈[\s\S]*第 2 件 沙唱燈/u);
    await choose(crafted[1], "契約 1 環");
    assert.match(await dialog(page).innerText(), /消耗契約 1 環法術位 1 格。第 2 件 沙唱燈的流光充能由 1 增至 3（上限 5）。/u);
    const original = await snapshot();
    await action(page, "取消").click();
    assert.deepEqual(await snapshot(), original);

    await openConversion();
    const slotId = await choose(crafted[1], "契約 1 環");
    await failCharacterWrites(page);
    await action(page, "補充充能").click();
    await dialog(page).getByRole("alert").getByText("無法儲存這次補充。法術位與物品充能都沒有改變。").waitFor();
    assert.deepEqual(await snapshot(), original);
    await page.evaluate(() => window.restoreFailedCharacterWrites());
    await action(page, "補充充能").evaluate(button => { button.click(); button.click(); });
    await dialog(page).waitFor({ state: "hidden" });
    const success = await snapshot();
    assert.deepEqual([success.charges, success.ordinary, success.pact], [[1, 1, 3], 0, 1]);
    const saved = JSON.parse(success.autosave);
    assert.equal(saved.__pactSlotsUsed, 1);
    assert.equal(saved.__inventory.items.find(item => item.uid === crafted[1]).charges[pool], 3);

    await openConversion();
    await choose(crafted[0], "一般 1 環");
    await page.evaluate(async ({ uid, pool }) => { Inventory.setCharges(uid, pool, 4); await saveAllFields(); }, { uid: crafted[0], pool });
    await action(page, "補充充能").click();
    await dialog(page).getByRole("alert").getByText("所選成品、充能池或法術位已變更。請重新選擇。").waitFor();
    await choose(crafted[0], "一般 1 環");
    assert.match(await dialog(page).innerText(), /此充能池還可補充 1 點，本能力每次補充 2 點，無法補充。/u);
    assert.equal(await action(page, "補充充能").isDisabled(), true);
    await action(page, "取消").click();
    assert.equal(await page.evaluate(slotId => document.getElementById(slotId).checked, slotId), true);
    await boot(page, url);
    await page.waitForFunction(id => UserContent.getChargeConversionFeatures().some(feature => feature.featureId === id), featureId);
    const restored = await snapshot();
    assert.deepEqual([restored.charges, restored.ordinary, restored.pact], [[1, 4, 3], 0, 1]);
    const shareUrl = new URL(url);
    shareUrl.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, shareUrl.href);
      await viewer.waitForFunction(() => SHARE_MODE && Inventory.entries().length === 3);
      assert.equal(await viewer.evaluate(id => TabletopMode.getChargeConversionContext(id), featureId), null);
      await assertShareStorageIsolated(viewer);
    } finally {
      await viewer.close();
    }
    console.log("沙音織匠：同模板篩選、契約與一般分源、取消、儲存回復、連點、過期確認、容量上限與分享唯讀通過。");
  } finally {
    await device.close();
  }
}

async function testClassSpellStorage(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const className = "吹瓶匠";
  try {
    await boot(page, url);
    await openLibrary(page);
    await openKind(page, "classes");
    await action(page, "＋新增自創職業").click();
    await fillClassBasics(page, className);
    await action(page, "＋新增能力").click();
    const prefix = "#user-cl-feature-1";
    await page.locator(`${prefix}-name`).fill("收存回音");
    await page.locator(`${prefix}-text`).fill("將術文封在一件可攜帶的物品中。");
    const storage = setting(page, prefix + "-spell-storage-enabled");
    await storage.click();
    await page.locator(`${prefix}-spell-storage-enabled`).check();
    await page.locator(`${prefix}-spell-storage-target`).selectOption("weaponOrFocus");
    await page.locator(`${prefix}-spell-storage-max-level`).selectOption("1");
    await page.locator(`${prefix}-spell-storage-casting-time`).selectOption("action");
    await page.locator(`${prefix}-spell-storage-uses`).fill("3");
    await storage.click();
    assert.match(await storage.innerText(), /最高 1 環，可施放 3 次/u);
    await action(page, "儲存職業").click();
    await page.locator("#user-cl-name").waitFor({ state: "hidden" });
    const id = await page.evaluate(() => UserContent.getClasses()[0].id);
    const featureId = `${id}-f1`;
    if (await library(page).isVisible()) await library(page).locator(".app-dialog__close").click();
    const { first, second } = await page.evaluate(async id => {
      applyStateObject({ class: "wizard", level: "2", int: "16", race: "human", background: "soldier", hp: "18",
        "spellcasting-ability": "int", __multiclass: { enabled: true, classes: [{ classId: id, level: 1 }] } });
      for (const spellId of ["magic-missile", "burning-hands", "shield"]) SpellManagement.addPlayerSpell(spellId, { spellClass: "wizard" });
      Inventory.add({ itemId: "長劍", quantity: 1 }, { newStack: true });
      Inventory.add({ itemId: "長劍", quantity: 1 }, { newStack: true });
      Inventory.add({ itemId: "長劍", quantity: 2 }, { newStack: true });
      const [first, second] = Inventory.entries().filter(entry => entry.itemId === "長劍" && entry.quantity === 1).map(entry => entry.uid);
      await saveAllFields();
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      return { first, second };
    }, id);
    assert.ok(first && second && first !== second);
    const read = () => page.evaluate(() => collectStateObject().__inventory.items);
    const usage = () => page.evaluate(() => collectStateObject().__spellSlotsUsed || {});
    async function openStorage() {
      await expandAction(page.locator(`[data-action-option-key="${featureId}-store-spell"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: "將法術存入物品", exact: true }).click();
    }
    const spell = () => dialog(page).getByLabel("法術", { exact: true });
    const item = () => dialog(page).getByLabel("物品", { exact: true });
    async function choose(name, uid) {
      const value = await spell().locator("option").filter({ hasText: name }).getAttribute("value");
      await spell().selectOption(value);
      await item().selectOption(uid);
    }
    await openStorage();
    assert.match(await spell().innerText(), /魔法飛彈.*法師/u);
    assert.doesNotMatch(await spell().innerText(), /護盾術/u);
    assert.deepEqual(await item().locator("option").evaluateAll(options => options.filter(option => option.value).map(option => option.value)), [first, second]);
    await choose("魔法飛彈", second);
    assert.match(await dialog(page).innerText(), /魔法飛彈（1 環）存入第 2 件 長劍/u);
    const before = await read();
    const beforeSlots = await usage();
    await action(page, "取消").click();
    assert.deepEqual(await read(), before);
    await openStorage();
    await choose("魔法飛彈", second);
    await action(page, "存入法術").click();
    await page.getByText(/已將魔法飛彈存入/u).waitFor();
    assert.deepEqual(await usage(), beforeSlots);
    const withSpell = await read();
    assert.equal(withSpell.find(entry => entry.uid === first).storedSpell, undefined);
    const record = withSpell.find(entry => entry.uid === second).storedSpell;
    assert.equal(record.spellId, "magic-missile");
    assert.equal(record.source.classId, "wizard");
    assert.equal(record.maxUses, 3);
    assert.equal(record.level, 1);
    await openStorage();
    await choose("燃燒之手", second);
    assert.match(await dialog(page).innerText(), /覆寫後，魔法飛彈及剩餘 3 次施放會消失。/u);
    await action(page, "取消").click();
    assert.deepEqual(await read(), withSpell);
    await openStorage();
    await choose("燃燒之手", second);
    await action(page, "覆寫並存入").click();
    await page.getByText(/已將燃燒之手存入/u).waitFor();
    assert.equal((await read()).find(entry => entry.uid === second).storedSpell.spellId, "burning-hands");
    assert.deepEqual(await usage(), beforeSlots);
    await boot(page, url);
    await page.waitForFunction(uid => Inventory.getEntry(uid)?.storedSpell?.spellId === "burning-hands", second);
    assert.equal(await page.evaluate(uid => Inventory.getEntry(uid).storedSpell.maxUses, second), 3);
    await page.evaluate(uid => InventoryUI.openItemDialog(uid), second);
    await dialog(page).getByRole("button", { name: "從長劍施放燃燒之手" }).click();
    assert.match(await dialog(page).innerText(), /1 次儲存的法術（3 → 2）/u);
    await action(page, "取消").click();
    assert.equal(await page.evaluate(uid => Inventory.getEntry(uid).storedSpell.used || 0, second), 0);
    await dialog(page).getByRole("button", { name: "從長劍施放燃燒之手" }).click();
    await action(page, "施放").click();
    await page.waitForFunction(uid => Inventory.getEntry(uid).storedSpell.used === 1, second);
    assert.deepEqual(await usage(), beforeSlots);
    await page.locator("#dice-roller-close").click();
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    const itemGroup = page.locator('[data-spell-group-toggle="items"]');
    if (await itemGroup.getAttribute("aria-expanded") === "false") await itemGroup.click();
    const spellButton = page.locator(`[data-spell-source-key="stored-spell:${second}"]`);
    await spellButton.click();
    await action(page, "施放").click();
    assert.match(await dialog(page).innerText(), /1 次儲存的法術（2 → 1）/u);
    await action(page, "施放").click();
    await page.waitForFunction(uid => JSON.parse(getStoredCharacterAutosave())?.__inventory?.items.some(item => item.uid === uid && item.storedSpell?.used === 2), second);
    assert.deepEqual(await usage(), beforeSlots);
    const shared = await page.evaluate(() => collectShareState());
    const sharedRecord = shared.__inventory.items.find(entry => entry.uid === second).storedSpell;
    assert.equal(sharedRecord.used, undefined);
    assert.equal(sharedRecord.maxUses, 3);
    console.log("吹瓶匠：作者表單、法術來源、動作條件、指定普通物品、存入／覆寫、物品與跑團法術施放及分享投影通過。");
  } finally {
    await device.close();
  }
}

async function testClassArmorModes(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const id = "user-cl-reefweft";
  const featureId = `${id}-f1`;
  const first = "reefmaila";
  const second = "reefmailb";
  try {
    await boot(page, url);
    await page.evaluate(async ({ id, first, second }) => {
      const record = { id, name: "礁布護手", shortName: { medium: "礁布", narrow: "礁", pdf: "礁" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 1,
        features: [{ n: 1, level: 2, name: "礁面織甲", text: "甲片會隨織法改變表面。", armorMode: { target: "worn" },
          optionSet: { mode: "single", changeOn: "rest", itemSeq: 2, items: [
            { n: 1, name: "冷紋", text: "把寒氣引向護甲外側。", grants: { resistances: ["cold"] } },
            { n: 2, name: "鳴紋", text: "讓雷聲沿甲片散開。", grants: { resistances: ["thunder"] } }
          ] } }] };
      if (!(await UserContent.replaceLibrary({ version: 2, classes: [record] })).ok) throw new Error("Expected a class with two armor modes.");
      applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier", con: "14", dex: "14", hp: "13", armor: "皮甲",
        "auto-calculate-key-stats-toggle": true, __multiclass: { enabled: true, classes: [{ classId: id, level: 2 }] },
        __inventory: { version: 1, items: [first, second].map(uid => ({ uid, itemId: "皮甲", quantity: 1 })) } });
      if (!await saveAllFields()) throw new Error("Expected the starting role to save.");
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, { id, first, second });
    const read = () => page.evaluate(featureId => ({
      mode: UserContent.getArmorModeChoice(featureId),
      armor: Inventory.entries().find(entry => entry.slot === "armor")?.uid,
      resistance: getActiveEffectValues("resistances").map(entry => entry.value),
      items: Inventory.getState().items,
      autosave: getStoredCharacterAutosave()
    }), featureId);
    async function openMode() {
      await expandAction(page.locator(`[data-action-option-key="${featureId}-armor-mode"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: "設定護甲模式", exact: true }).click();
    }
    const restChoice = () => dialog(page).getByLabel("護甲模式（礁面織甲）", { exact: true });

    await openMode();
    assert.match(await dialog(page).innerText(), /目前穿戴的護甲 第 1 件 皮甲/u);
    await dialog(page).getByLabel("護甲模式", { exact: true }).selectOption(`${featureId}-o1`);
    assert.match(await dialog(page).innerText(), /確認後將冷紋綁定至第 1 件 皮甲/u);
    await action(page, "取消").click();
    assert.equal((await read()).mode, null);
    await openMode();
    await dialog(page).getByLabel("護甲模式", { exact: true }).selectOption(`${featureId}-o1`);
    await action(page, "設定模式").click();
    await page.getByRole("dialog", { name: "設定護甲模式", exact: true }).waitFor({ state: "hidden" });
    const initial = await read();
    assert.deepEqual([initial.mode, initial.armor, initial.resistance], [{ uid: first, optionId: `${featureId}-o1` }, first, ["cold"]]);

    await openRestTab(page);
    await page.locator('[data-rest="shortRest"]').click();
    await restChoice().selectOption(`${featureId}-o2`);
    assert.match(await dialog(page).innerText(), /冷紋的效果會結束，套用鳴紋。/u);
    await action(page, "取消").click();
    assert.deepEqual(await read(), initial);
    await page.locator('[data-rest="shortRest"]').click();
    await restChoice().selectOption(`${featureId}-o2`);
    await failCharacterWrites(page);
    await action(page, "完成短休").click();
    await page.locator("#tabletop-rest-error").filter({ hasText: "角色與物品欄沒有變更" }).waitFor();
    assert.deepEqual(await read(), initial);
    await page.evaluate(() => window.restoreFailedCharacterWrites());
    await action(page, "完成短休").evaluate(button => button.click());
    await action(page, "結束").click();
    assert.deepEqual((await read()).resistance, ["thunder"]);

    const equip = uid => page.evaluate(uid => InventoryUI.syncEquippedSlots({ prefer: uid, slot: "armor" }), uid);
    await equip(second);
    const paused = await read();
    assert.deepEqual([paused.armor, paused.resistance, paused.mode.uid], [second, [], first]);
    assert.deepEqual(await page.evaluate(uid => [Inventory.update(uid, { quantity: 2 }), Inventory.setTextOnly(true)], first), [false, null]);
    await equip(first);
    assert.deepEqual((await read()).resistance, ["thunder"]);
    await equip(second);
    await page.locator('[data-rest="longRest"]').click();
    await restChoice().selectOption(`${featureId}-o1`);
    assert.match(await dialog(page).innerText(), /第 1 件 皮甲的模式效果會結束，第 2 件 皮甲將套用冷紋。/u);
    await action(page, "完成長休").click();
    await page.getByRole("dialog", { name: "完成長休", exact: true }).waitFor({ state: "hidden" });
    const rebound = await read();
    assert.deepEqual([rebound.mode, rebound.armor, rebound.resistance, rebound.items],
      [{ uid: second, optionId: `${featureId}-o1` }, second, ["cold"], initial.items]);
    const shared = await page.evaluate(() => collectShareState());
    assert.equal(shared.__inventory.equipped.armor, second);
    assert.deepEqual(shared.__userContentPicks[featureId].armorMode, rebound.mode);
    await boot(page, url);
    await page.waitForFunction(uid => Inventory.entries().some(entry => entry.uid === uid && entry.slot === "armor"), second);
    assert.deepEqual((await read()).resistance, ["cold"]);
    console.log("礁布護手：同名護甲 UID、取消、短休更換、配額復原、卸下暫停、長休改綁、重讀與分享通過。");
  } finally {
    await device.close();
  }
}

async function testClassTurrets(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const classId = "user-cl-shoalgun";
  const featureId = `${classId}-f1`;
  try {
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await boot(page, url);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getUserClassEntities()), []);
    assert.deepEqual(pageErrors, []);
    await page.evaluate(async classId => {
      const creature = { id: "user-creature-tidepool", name: "潮鏡砲台", size: "small", type: "construct", alignment: "unaligned", cr: "1/2",
        ac: 13, initiative: 1, hp: { dice: "2d6+2" }, speed: { walk: 15 },
        abilities: { str: 8, dex: 12, con: 12, int: 3, wis: 10, cha: 5 }, passivePerception: 10,
        actions: [{ id: "e1", name: "折射潮聲", attack: { kind: "melee", bonus: 4, reach: 5 },
          hit: [{ dice: "1d6+2", type: "thunder" }] }], entrySeq: 1 };
      const record = { id: classId, name: "潮鏡匠", shortName: { medium: "潮鏡", narrow: "鏡", pdf: "鏡" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 1,
        features: [{ n: 1, level: 2, name: "潮痕折光", text: "鏡片捕捉浪濤。",
          resource: { uses: { kind: "fixed", count: 5 }, recover: { short: 1 }, pool: true, label: "折光點" },
          deployable: { kind: "turret", creatureId: creature.id, limit: 2, expiry: "longRest", deployCost: 1, commandMode: "bonus", commandCost: 2 } }] };
      const result = await UserContent.replaceLibrary({ version: 2, classes: [record], creatures: [creature] });
      if (!result.ok) throw new Error(`Expected the turret template: ${JSON.stringify(result)}`);
      applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier", con: "14", hp: "13",
        "auto-calculate-key-stats-toggle": true, __multiclass: { enabled: true, classes: [{ classId, level: 2 }] } });
      if (!await saveAllFields()) throw new Error("Expected the starting role to save.");
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, classId);
    const read = () => page.evaluate(key => ({ entities: TabletopMode.collectState().userClassEntities || [],
      spent: TabletopMode.getBuiltInResourceSpent(`${key}-r`), hp: document.getElementById("hp").value,
      history: JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]") }), featureId);
    async function openAction(key, button, mode = "action") {
      await page.locator(`#tabletop-action-tab-${mode}`).click();
      await expandAction(page.locator(`[data-action-option-key="${key}"]`));
      await page.locator(`#tabletop-action-panel-${mode}`).getByRole("button", { name: button, exact: true }).click();
    }
    const deploy = () => openAction(`${featureId}-deploy`, "部署砲台");
    await deploy();
    assert.match(await dialog(page).innerText(), /部署 1 座潮鏡砲台，HP 9／9/u);
    const initial = await read();
    await action(page, "取消").click();
    assert.deepEqual(await read(), initial);
    for (const count of [1, 2]) {
      await deploy();
      await action(page, "部署砲台").click();
      assert.deepEqual([(await read()).entities.length, (await read()).spent], [count, count]);
    }
    await deploy();
    assert.match(await dialog(page).innerText(), /已達上限 2 座/u);
    assert.equal(await action(page, "部署砲台").isDisabled(), true);
    await action(page, "取消").click();
    const [first, second] = (await read()).entities;
    assert.notEqual(first.uid, second.uid);
    await openAction("class-entity-roster", "查看砲台");
    await dialog(page).locator(`[data-class-entity-uid="${first.uid}"]`).getByRole("button", { name: "調整生命值" }).click();
    await dialog(page).getByRole("spinbutton", { name: /^生命值/u }).fill("3");
    await action(page, "套用數值").click();
    assert.deepEqual((await read()).entities.map(entry => entry.hp), [3, 9]);
    assert.equal((await read()).hp, initial.hp);
    await action(page, "關閉").click();
    async function command() {
      await openAction(`${featureId}-command`, "指揮砲台", "bonus");
      await dialog(page).getByRole("checkbox", { name: /第 1 座 潮鏡砲台/u }).check();
      await dialog(page).getByRole("checkbox", { name: /第 2 座 潮鏡砲台/u }).check();
      await dialog(page).getByLabel("動作", { exact: true }).selectOption("e1");
    }
    await command();
    assert.match(await dialog(page).innerText(), /消耗折光點 2 點（目前 3→1）/u);
    assert.equal(await dialog(page).getByRole("group", { name: /命中擲法$/u }).first().isVisible(), true, "擲骰功能開啟時逐座選擇命中擲法");
    const beforeCommand = await read();
    await action(page, "取消").click();
    assert.deepEqual(await read(), beforeCommand);
    await command();
    const hitMode = n => targetPicker(dialog(page), `第 ${n} 座 潮鏡砲台命中擲法`);
    assert.deepEqual(await hitMode(1).labels(), ["劣勢", "D20檢定", "優勢"]);
    await hitMode(1).choose("low");
    await hitMode(2).choose("high");
    const firstTarget = dialog(page).getByRole("checkbox", { name: /第 1 座 潮鏡砲台/u });
    await firstTarget.uncheck();
    assert.equal(await hitMode(1).group.isVisible(), false);
    assert.equal(await hitMode(2).value(), "high");
    await firstTarget.check();
    const summary = await dialog(page).getByRole("status").innerText();
    assert.match(summary, /第 1 座 潮鏡砲台擲 2d20 取低\+4、1d6\+2。/u);
    assert.match(summary, /第 2 座 潮鏡砲台擲 2d20 取高\+4、1d6\+2。/u);
    assert.deepEqual(await read(), beforeCommand, "調整各座擲法只更新預覽");
    await action(page, "指揮砲台").click();
    await page.locator("#dice-roller-modal:not([hidden])").waitFor();
    await page.locator("#dice-roller-close").click();
    const commanded = await read();
    assert.deepEqual([commanded.spent, commanded.history.length, commanded.entities],
      [4, beforeCommand.history.length + 4, beforeCommand.entities]);
    assert.deepEqual(commanded.history.slice(0, 4).map(entry => entry.expression),
      ["1d6+2", "2d20 取高+4", "1d6+2", "2d20 取低+4"], "兩座砲台各自決定命中擲法，傷害各擲一次");
    const replay = await page.evaluate(async ({ classId, featureId, uid }) => {
      const record = UserContent.getClassRecord(classId);
      const abilities = record.features.map(feature => ({ ...feature, deployable: { ...feature.deployable, commandCost: 0 } }));
      if (!(await UserContent.saveClass({ ...record, features: abilities })).ok) throw new Error("Expected the temporary free command setting.");
      const preview = () => TabletopMode.getClassEntityCommand(TabletopMode.getClassEntityContext(featureId, "command"), [uid], "e1");
      const commit = async token => (await TabletopMode.commitClassEntityCommand(featureId, [uid], "e1", token)).ok;
      const token = preview().token;
      const attempts = [await commit(token), await commit(token), await commit(preview().token)];
      if (!(await UserContent.saveClass(record)).ok) throw new Error("Expected to restore the original command cost.");
      return attempts;
    }, { classId, featureId, uid: first.uid });
    assert.deepEqual(replay, [true, false, true]);
    const share = await page.evaluate(() => collectShareState());
    assert.deepEqual(share.userClassEntities.map(entry => [entry.uid, entry.hp]), [[first.uid, undefined], [second.uid, undefined]]);
    assert.deepEqual(share.__userContent.creatures.map(creature => creature.name), ["潮鏡砲台"]);
    await boot(page, url);
    await page.waitForFunction(() => TabletopMode.collectState().userClassEntities?.length === 2);
    assert.deepEqual((await read()).entities, commanded.entities);
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await openRestTab(page);
    await page.locator('[data-rest="longRest"]').click();
    assert.match(await dialog(page).innerText(), /長休後撤除的砲台[\s\S]*第 2 座 潮鏡砲台/u);
    await action(page, "取消").click();
    assert.deepEqual((await read()).entities, commanded.entities);
    await page.locator('[data-rest="longRest"]').click();
    await action(page, "完成長休").click();
    assert.deepEqual((await read()).entities, []);
    console.log("潮鏡匠：部署上限、兩座獨立 HP、取消、多目標單次扣費、各自擲骰、重讀、分享及長休撤除通過。");
  } finally {
    await device.close();
  }
}

async function testGrowingCompanions(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const classId = "user-cl-greenray";
  const featureId = `${classId}-f1`;
  try {
    await boot(page, url);
    await page.evaluate(async classId => {
      const creature = { id: "user-creature-greenray", name: "青藻靈伴", size: "small", type: "plant", alignment: "unaligned", cr: "1/2",
        ac: 13, initiative: 1, hp: { dice: "2d6+2" }, speed: { walk: 15 },
        abilities: { str: 8, dex: 12, con: 12, int: 3, wis: 10, cha: 5 }, passivePerception: 10,
        actions: [{ id: "e1", name: "掠風葉", attack: { kind: "melee", bonus: 4, reach: 5 },
          hit: [{ dice: "1d6+2", type: "slashing" }] }], entrySeq: 1 };
      const record = { id: classId, name: "青藻牧者", shortName: { medium: "青藻", narrow: "藻", pdf: "藻" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 1,
        features: [{ n: 1, level: 1, name: "青葉相依", text: "海藻在同行的旅途中長大。",
          resource: { uses: { kind: "fixed", count: 5 }, recover: { short: 1 }, pool: true, label: "葉語點" },
          deployable: { kind: "companion", creatureId: creature.id, limit: 2, expiry: "keep", deployCost: 0, commandMode: "action", commandCost: 1,
            growth: { hpPerLevel: 3, armor: "proficiency", attack: "proficiency", commandUses: 2 } } }] };
      const result = await UserContent.replaceLibrary({ version: 2, classes: [record], creatures: [creature] });
      if (!result.ok) throw new Error(`Expected the growing companion template: ${JSON.stringify(result)}`);
      applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier", con: "14", hp: "13",
        "auto-calculate-key-stats-toggle": true, __multiclass: { enabled: true, classes: [{ classId, level: 2 }] } });
      if (!await saveAllFields()) throw new Error("Expected the starting role to save.");
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, classId);
    const read = () => page.evaluate(featureId => ({
      raw: TabletopMode.collectState().userClassEntities || [],
      stats: TabletopMode.getUserClassEntities().map(entry => [entry.hp, entry.maximum, entry.armorClass, entry.remainingUses]),
      spent: TabletopMode.getBuiltInResourceSpent(`${featureId}-r`), hp: document.getElementById("hp").value
    }), featureId);
    async function openAction(key, label) {
      await page.locator("#tabletop-action-tab-action").click();
      await expandAction(page.locator(`[data-action-option-key="${key}"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: label, exact: true }).click();
    }
    for (const _repeat of [1, 2]) {
      await openAction(`${featureId}-deploy`, "召喚夥伴");
      assert.match(await dialog(page).innerText(), /15／15/u);
      await action(page, "召喚夥伴").click();
    }
    const summoned = await read();
    assert.deepEqual(summoned.stats, [[15, 15, 16, 2], [15, 15, 16, 2]]);
    assert.equal(summoned.spent, 0);
    const [first, second] = summoned.raw;
    await openAction("class-entity-companion-roster", "查看夥伴");
    await dialog(page).locator(`[data-class-entity-uid="${first.uid}"]`).getByRole("button", { name: "調整生命值" }).click();
    await dialog(page).getByRole("spinbutton", { name: /^生命值/u }).fill("14");
    await action(page, "套用數值").click();
    await action(page, "關閉").click();
    const selectEntity = n => dialog(page).getByRole("checkbox", { name: new RegExp(`第 ${n} 隻 青藻靈伴`, "u") });
    async function command(which) {
      await openAction(`${featureId}-command`, "指揮夥伴");
      for (const n of which) await selectEntity(n).check();
      await dialog(page).getByLabel("動作", { exact: true }).selectOption("e1");
      const first = targetPicker(dialog(page), "第 1 隻 青藻靈伴命中擲法");
      assert.equal(await first.value(), "single", "新指揮不沿用上次擲法");
      if (which.length === 2) {
        await first.choose("high");
        const summary = await dialog(page).getByRole("status").innerText();
        assert.match(summary, /第 1 隻 青藻靈伴擲 2d20 取高\+7、1d6\+2。/u);
        assert.match(summary, /第 2 隻 青藻靈伴擲 1d20\+7、1d6\+2。/u);
      }
      await action(page, "指揮夥伴").click();
      await page.locator("#dice-roller-close").click();
    }
    await command([1, 2]);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1")).slice(0, 4).map(entry => entry.expression)),
      ["1d6+2", "1d20+7", "1d6+2", "2d20 取高+7"], "夥伴分別擲單骰與取高，保留熟練加值");
    assert.deepEqual((await read()).raw.map(entry => entry.used), [1, 1]);
    assert.equal((await read()).spent, 1);
    await command([1]);
    const used = await read();
    assert.deepEqual([used.raw.map(entry => entry.used), used.spent, used.hp], [[2, 1], 2, summoned.hp]);
    await openAction(`${featureId}-command`, "指揮夥伴");
    assert.equal(await selectEntity(1).isDisabled(), true);
    assert.equal(await selectEntity(2).isEnabled(), true);
    await action(page, "取消").click();
    const level = value => page.evaluate(({ classId, value }) => {
      const state = collectStateObject();
      state.__multiclass.classes.find(entry => entry.classId === classId).level = value;
      applyStateObject(state);
      return saveAllFields();
    }, { classId, value });
    assert.equal(await level(6), true);
    assert.deepEqual((await read()).stats, [[14, 27, 17, 0], [15, 27, 17, 1]]);
    assert.equal(await level(1), true);
    assert.deepEqual((await read()).stats, [[12, 12, 15, 0], [12, 12, 15, 1]]);
    assert.deepEqual((await read()).raw.map(entry => entry.hp), [14, 15]);
    assert.equal(await level(6), true);
    const templateNumbers = await page.evaluate(() => {
      const base = BestiaryCatalog.getTabletopView("user-creature-greenray");
      return [base.hpAverage, base.ac, base.actions[0].hit];
    });
    assert.deepEqual(templateNumbers, [9, 13, 4]);
    await boot(page, url);
    await page.waitForFunction(() => TabletopMode.collectState().userClassEntities?.length === 2);
    const restored = await read();
    assert.deepEqual([restored.raw, restored.stats], [used.raw, [[14, 27, 17, 0], [15, 27, 17, 1]]]);
    const shared = await page.evaluate(() => collectShareState());
    assert.deepEqual(shared.userClassEntities.map(entry => [entry.uid, entry.hp, entry.used]),
      [[first.uid, undefined, undefined], [second.uid, undefined, undefined]]);
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await openRestTab(page);
    await page.locator('[data-rest="longRest"]').click();
    assert.match(await dialog(page).innerText(), /長休後恢復指揮次數的夥伴[\s\S]*第 2 隻 青藻靈伴/u);
    await action(page, "取消").click();
    assert.deepEqual((await read()).raw, restored.raw);
    await page.locator('[data-rest="longRest"]').click();
    await action(page, "完成長休").click();
    assert.deepEqual((await read()).raw.map(entry => [entry.uid, entry.hp, entry.used]), [[first.uid, 14, undefined], [second.uid, 15, undefined]]);
    console.log("青藻牧者：成長、模板不改、獨立 HP 與次數、共同消耗、降級保留、分享及長休恢復通過。");
  } finally {
    await device.close();
  }
}

async function testDyingRescue(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const classId = "user-cl-amberkin";
  const featureId = `${classId}-f2`;
  try {
    await boot(page, url);
    const { names, ids } = await page.evaluate(async classId => {
      const names = ["珀紋牌", "青紋牌", "霧紋牌", "白紋牌"];
      const models = ["amber001", "amber002", "amber003", "amber004"].map(key => `user-item-${key}`);
      const items = names.map((name, index) => ({ id: models[index], name, kind: "wondrous", rarity: "uncommon", use: "worn", text: "牌面留下一道光。", attunement: true }));
      const author = { id: classId, name: "珀燈人", shortName: { medium: "珀燈", narrow: "珀", pdf: "珀" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 2,
        features: [{ n: 1, level: 1, name: "串光成牌", text: "製作有光紋的牌。", crafting: { limit: 3, expiry: "keep" },
          optionSet: { mode: "learn", count: 3, itemSeq: 3, items: models.slice(0, 3).map((id, index) =>
            ({ n: index + 1, name: names[index], text: "把光留在牌上。", template: { kind: "magic", id } })) } },
        { n: 2, level: 2, name: "兩盞回聲", text: "熄去兩道牌光，重新點亮自己的燈。", attunementLimit: 4, dyingRescue: { items: 2, hp: 3 } }] };
      const result = await UserContent.replaceLibrary({ version: 2, classes: [author], items });
      if (!result.ok) throw new Error(`Expected the rescue feature: ${JSON.stringify(result)}`);
      const craft = `${classId}-f1`;
      const options = [1, 2, 3].map(number => `${craft}-o${number}`);
      applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier", con: "14", hp: "13",
        "auto-calculate-key-stats-toggle": true, __multiclass: { enabled: true, classes: [{ classId, level: 2 }] },
        __userContentPicks: { [craft]: { options } } });
      const ids = [];
      for (const option of options) {
        const preview = TabletopMode.getCraftingPreview(craft, option);
        const crafted = await TabletopMode.commitCraftingItem(craft, option, "", preview.token);
        if (!crafted.ok) throw new Error(crafted.reason);
        const uid = crafted.item.uid;
        Inventory.setAttuned(uid, true);
        ids.push(uid);
      }
      Inventory.add({ magic: { id: models[3] } });
      const ordinary = Inventory.entries().find(entry => entry.magic?.id === models[3]);
      Inventory.setAttuned(ordinary.uid, true);
      const hp = document.getElementById("hp");
      hp.value = "0";
      hp.dispatchEvent(new Event("input", { bubbles: true }));
      hp.dispatchEvent(new Event("change", { bubbles: true }));
      await saveAllFields();
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      return { names, ids };
    }, classId);
    const read = () => page.evaluate(() => ({ life: TabletopMode.getLifeStatus(), state: TabletopMode.collectState(),
      items: Inventory.getState().items, autosave: getStoredCharacterAutosave() }));
    const before = await read();
    assert.equal(before.life.currentHp, 0);
    const launch = page.locator(`[data-rescue-feature-id="${featureId}"]`);
    const choice = name => dialog(page).getByRole("checkbox", { name: new RegExp(name, "u") });
    async function choose() {
      await launch.click();
      await choice(names[0]).check();
      await choice(names[1]).check();
      assert.equal(await choice(names[2]).isDisabled(), true);
      assert.equal(await choice(names[3]).count(), 0);
      assert.match(await dialog(page).innerText(), /移除 珀紋牌[\s\S]*移除 青紋牌[\s\S]*HP 0 → 3/u);
    }
    await choose();
    await action(page, "取消").click();
    assert.deepEqual(await read(), before);
    await choose();
    await failCharacterWrites(page);
    await action(page, "消耗成品並恢復").click();
    await dialog(page).getByRole("alert").filter({ hasText: "成品與 HP 都沒有改變" }).waitFor();
    assert.deepEqual(await read(), before);
    await page.evaluate(() => window.restoreFailedCharacterWrites());
    await action(page, "消耗成品並恢復").evaluate(button => { button.click(); button.click(); });
    await page.getByRole("dialog", { name: "瀕死救援", exact: true }).waitFor({ state: "hidden" });
    const rescued = await read();
    assert.equal(rescued.life.currentHp, 3);
    assert.equal(rescued.items.some(entry => [ids[0], ids[1]].includes(entry.uid)), false);
    assert.deepEqual(rescued.items.find(entry => entry.uid === ids[2]), before.items.find(entry => entry.uid === ids[2]));
    assert.equal(rescued.items.filter(entry => entry.attuned).length, 2);
    assert.equal(await launch.count(), 0);
    await boot(page, url);
    assert.equal((await read()).life.currentHp, 3);
    assert.deepEqual((await read()).items, rescued.items);
    console.log("珀燈人：只耗所選兩件親製同調成品、取消、配額失敗、連點、回復 HP 及重讀通過。");
  } finally {
    await device.close();
  }
}

async function testClassAlchemy(browser, url) {
  const device = await browser.newContext({ viewport: { width: 375, height: 820 }, reducedMotion: "reduce" });
  const page = await device.newPage();
  const classId = "user-cl-rainbrew";
  const featureId = `${classId}-f1`;
  try {
    await boot(page, url);
    await page.evaluate(async classId => {
      const featureId = `${classId}-f1`;
      const items = ["虹砂露", "息雨露", "微霧露"].map((name, index) => ({ id: `user-item-brew000${index + 1}`, name,
        kind: "wondrous", use: "carried", rarity: "common", text: "瓶中的霧氣會隨搖晃改變顏色。", effects: { hitPoints: { perLevel: 2 } } }));
      const record = { id: classId, name: "雨釀師", shortName: { medium: "雨釀", narrow: "釀", pdf: "釀" }, hitDie: 8,
        primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生"] },
        proficiencies: {}, multiclass: {}, subclassLevels: [], spellcasting: { progression: "none" }, featureSeq: 2,
        features: [{ n: 1, level: 1, name: "雨聲釀劑", text: "把雨聲封存到藥劑中。", crafting: { limit: 1, expiry: "nextLongRest" },
          alchemy: { bank: "either", minLevel: 1 }, optionSet: { mode: "learn", count: 2, itemSeq: 3,
            items: items.map(({ id, name }, index) => ({ n: index + 1, name, text: "依瓶上的說明使用。", template: { kind: "magic", id } })) } },
        { n: 2, level: 1, name: "映雨釀劑", text: "瓶中的雨點映出光。", crafting: { limit: 1, expiry: "nextLongRest" },
          alchemy: { bank: "none" }, optionSet: { mode: "learn", count: 1, itemSeq: 2,
            items: items.slice(1).map(({ id, name }, index) => ({ n: index + 1, name, text: "依瓶上的說明使用。", template: { kind: "magic", id } })) } }] };
      const result = await UserContent.replaceLibrary({ version: 2, classes: [record], items });
      if (!result.ok) throw new Error(`Expected the alchemy feature: ${JSON.stringify(result)}`);
      applyStateObject({ class: "wizard", level: "3", race: "human", background: "soldier", con: "14", int: "14", hp: "13",
        "auto-calculate-key-stats-toggle": true,
        __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 2 }, { classId, level: 1 }] },
        __userContentPicks: { [featureId]: { options: [`${featureId}-o1`, `${featureId}-o2`] },
          [`${classId}-f2`]: { options: [`${classId}-f2-o1`] } } });
      if (!await saveAllFields()) throw new Error("Expected the starting role to save.");
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, classId);
    const read = () => page.evaluate(() => {
      const data = collectStateObject();
      return { items: Inventory.getState().items, slots: data.__spellSlotsUsed || {}, pact: data.__pactSlotsUsed || 0,
        history: JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]"), autosave: getStoredCharacterAutosave() };
    });
    async function specify() {
      await page.locator("#tabletop-action-tab-action").click();
      await expandAction(page.locator(`[data-action-option-key="${featureId}-brew"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: "指定調製", exact: true }).click();
      await dialog(page).getByLabel("方案", { exact: true }).selectOption(`${featureId}-o1`);
      const slot = dialog(page).getByLabel("法術位", { exact: true });
      assert.match(await slot.innerText(), /一般 1 環[\s\S]*契約 1 環/u);
      await slot.selectOption(await slot.locator("option").filter({ hasText: "契約 1 環" }).getAttribute("value"));
    }
    await specify();
    assert.match(await dialog(page).innerText(), /消耗契約 1 環法術位 1 格，將虹砂露 ×1 放入物品欄/u);
    const before = await read();
    await action(page, "取消").click();
    assert.deepEqual(await read(), before);
    await specify();
    await action(page, "調製").click();
    const first = await read();
    assert.deepEqual([first.items.map(item => item.magic.id), first.pact, first.history], [["user-item-brew0001"], 1, before.history]);
    await openRestTab(page);
    async function longRest() {
      await page.locator('[data-rest="longRest"]').click();
      const choose = dialog(page).getByRole("checkbox", { name: "調製藥劑（雨聲釀劑）", exact: true });
      assert.equal(await choose.isEnabled(), true);
      await choose.check();
    }
    await longRest();
    assert.match(await dialog(page).innerText(), /長休後消失的成品[\s\S]*虹砂露[\s\S]*本次調製的藥劑會在下次長休時消失/u);
    await action(page, "取消").click();
    assert.deepEqual(await read(), first);
    await longRest();
    await failCharacterWrites(page);
    await action(page, "完成長休").click();
    await page.locator("#tabletop-rest-error").filter({ hasText: "角色與物品欄沒有變更" }).waitFor();
    assert.deepEqual(await read(), first);
    await page.evaluate(() => window.restoreFailedCharacterWrites());
    await action(page, "完成長休").evaluate(button => { button.click(); button.click(); });
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("dnd.diceRollHistory.v1") || "[]").length === 1);
    const random = await read();
    assert.equal(random.pact, 0);
    assert.equal(random.items.length, 1);
    assert.notEqual(random.items[0].uid, first.items[0].uid);
    assert.equal(random.history[0].expression, "1d2");
    assert.equal(random.items[0].magic.id, `user-item-brew000${random.history[0].total}`);
    await boot(page, url);
    await page.waitForFunction(uid => Inventory.entries().some(entry => entry.uid === uid), random.items[0].uid);
    const restored = await read();
    assert.deepEqual([restored.items, restored.history], [random.items, random.history]);
    await page.evaluate(() => DiceRoller.rollExpression("1d6", { label: "複核藥劑骰史", notify: false }));
    assert.deepEqual((await read()).history[1], random.history[0]);
    const beforeFirstBottle = await page.evaluate(uid => {
      if (!Inventory.remove(uid)) throw new Error("Expected to remove the previous potion.");
      TabletopMode.setMode("tabletop");
      return TabletopMode.getLifeStatus().maximumHp;
    }, random.items[0].uid);
    await openRestTab(page);
    await longRest();
    await action(page, "完成長休").click();
    const healed = await page.evaluate(() => TabletopMode.getLifeStatus());
    assert.equal(healed.maximumHp, beforeFirstBottle + 12);
    assert.equal(healed.currentHp, healed.maximumHp);
    const nearCapacity = await page.evaluate(async () => {
      const inventory = Inventory.getState();
      Inventory.restore({ ...inventory, items: Array.from({ length: Inventory.LIMITS.items - 1 },
        (_, index) => ({ uid: `sample-${index}`, name: `樣品 ${index}`, quantity: 1 })) });
      if (!await saveAllFields()) throw new Error("Expected the nearly full inventory to save.");
      const getRandomValues = crypto.getRandomValues;
      let rolls = 0;
      crypto.getRandomValues = function (...args) {
        rolls += 1;
        return getRandomValues.apply(this, args);
      };
      window.finishCapacityProbe = () => { crypto.getRandomValues = getRandomValues; return rolls; };
      return Inventory.entries().length;
    });
    const beforeCapacity = await read();
    await longRest();
    const otherBrew = dialog(page).getByRole("checkbox", { name: "調製藥劑（映雨釀劑）", exact: true });
    await otherBrew.check();
    await action(page, "完成長休").click();
    assert.match(await page.locator("#tabletop-rest-error").innerText(), /物品欄空位不足/u);
    assert.equal(await page.evaluate(() => window.finishCapacityProbe()), 0);
    assert.deepEqual(await read(), beforeCapacity);
    await otherBrew.uncheck();
    await action(page, "完成長休").click();
    await page.getByRole("dialog", { name: "完成長休", exact: true }).waitFor({ state: "hidden" });
    const afterCapacity = await read();
    assert.equal(afterCapacity.items.length, nearCapacity + 1);
    assert.equal(afterCapacity.history.length, beforeCapacity.history.length + 1);
    console.log("雨釀師：指定扣契約位、取消、長休到期騰位、整批空位預檢、單次隨機、配額回復、重讀與相同結果通過。");
  } finally {
    await device.close();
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
    if (process.argv.includes("--class-2014-only")) return await verifyClassCasting2014(browser, url, { boot });
    await verifyClassCasting2014(browser, url, { boot });
    await testSubclassExchanges(browser, url);
    await testFormulaResources(browser, url);
    await testSpellSlotActions(browser, url);
    if (process.argv.includes("--formula-resources-only")) return;
    await testConditionalHints(browser, url);
    await verifyUserApplication(browser, url);
    await testUnchangedWorks(browser, url);
    await testClassOptionChoices(browser, url);
    await testIndependentState(browser, url);
    await testFeatToggleState(browser, url);
    await testRaceToggleState(browser, url);
    await test(browser, url);
    await testCasting(browser, url);
    await testLargeClassLists(browser, url);
    await testDirectClassGrants(browser, url);
    await testClassToggleStates(browser, url);
    await testClassFeatureTable(browser, url);
    await testClassActionConfirmation(browser, url);
    await testClassActionAuthor(browser, url);
    await testClassCrafting(browser, url);
    await testClassAttunement(browser, url);
    await testClassChargeConversion(browser, url);
    await testClassSpellStorage(browser, url);
    await testClassArmorModes(browser, url);
    await testClassTurrets(browser, url);
    await testGrowingCompanions(browser, url);
    await testDyingRescue(browser, url);
    await testClassAlchemy(browser, url);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
