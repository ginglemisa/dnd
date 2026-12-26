"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium, webkit } = require("playwright");
require("./tools/regression-legal-notice");
const { reloadAsOwner, gotoWorkspaceSheet, clickTabletopUndo } = require("./tools/regression-workspace");

// 手機底部抽屜滑入、或視窗換成下一步的內容時，位置還在動：先等有限的動畫跑完、再等連續兩幀的位置都相同，
// 然後在同一幀量完所有元素（root 本身，或 root 底下符合 selector 的元素），回傳 [{ x, y, width, height }]。
function stableRects(locator, selector = "") {
  return locator.evaluate(async (root, selector) => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const finite = root.getAnimations({ subtree: true })
      .filter(animation => Number.isFinite(animation.effect?.getComputedTiming?.().endTime));
    await Promise.all(finite.map(animation => animation.finished.catch(() => {})));
    const read = () => JSON.stringify([...(selector ? root.querySelectorAll(selector) : [root])].map(element => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }));
    let previous = read();
    for (let index = 0; index < 120; index += 1) {
      await frame();
      const current = read();
      if (current === previous) return JSON.parse(current);
      previous = current;
    }
    return JSON.parse(previous);
  }, selector);
}

async function verifyResourceTabs(page) {
  const url = page.url();
  const tablist = page.getByRole("tablist", { name: "資源類型" });
  const tabs = tablist.getByRole("tab");
  const labels = ["休息", "角色資源", "攜帶物品"];
  const selected = async (label, focused = false) => {
    const active = tabs.filter({ hasText: label });
    assert.deepEqual(await tabs.evaluateAll(list => list.map(tab => [
      tab.textContent, tab.getAttribute("aria-selected"), tab.tabIndex
    ])), labels.map(name => [name, String(name === label), name === label ? 0 : -1]));
    const panel = page.locator("#tabletop-panel-resources").getByRole("tabpanel");
    assert.equal(await panel.getAttribute("id"), await active.getAttribute("aria-controls"));
    assert.equal(await panel.getAttribute("aria-labelledby"), await active.getAttribute("id"));
    if (focused) {
      assert.ok(await active.evaluate(tab => tab === document.activeElement));
      const bar = await tablist.boundingBox();
      const content = await panel.boundingBox();
      assert.ok(content.y >= bar.y + bar.height - 1 && content.y < page.viewportSize().height, `切到${label}時內容開頭在固定列下方顯示`);
    }
    assert.equal(page.url(), url, "切換資源類型保留網址與片段");
  };
  await selected("角色資源");
  await page.locator("#tabletop-character-resources .tabletop-resource-row").first().waitFor();
  const before = await page.evaluate(() => TabletopMode.getCustomResources());
  await page.locator("#tabletop-custom-resource-add").click();
  const draft = { label: "旅程補給", current: "2", max: "3", recovery: "回城補充" };
  for (const [field, value] of Object.entries(draft)) await page.locator(`#tabletop-custom-resource-${field}`).fill(value);

  await page.locator("#tabletop-resource-tab-inventory").press("Enter");
  await selected("攜帶物品", true);
  assert.ok(await page.locator("#tabletop-gear-notes-mount #gear-notes").isVisible());
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 440 });
  await stableRects(page.locator("#tabletop-resource-panel-inventory"));
  const position = await page.evaluate(() => { window.scrollTo(0, 100); return window.scrollY; });
  assert.ok(position > 0, "窄螢幕的物品欄可捲動");
  await page.locator("#tabletop-tab-skills").click();
  assert.equal(await tabs.count(), 0, "離開資源頁時隱藏資源類型");
  await page.waitForFunction(() => window.scrollY === 0);
  await page.locator("#tabletop-tab-resources").click();
  await selected("攜帶物品");
  await page.waitForFunction(y => window.scrollY === y, position);
  await page.locator("#tabletop-resource-tab-inventory").focus();
  for (const [key, label] of [
    ["ArrowRight", "休息"], ["ArrowLeft", "攜帶物品"], ["Home", "休息"], ["End", "攜帶物品"], ["ArrowLeft", "角色資源"]
  ]) {
    await page.keyboard.press(key);
    await selected(label, true);
  }
  await page.setViewportSize(viewport);
  assert.ok(await page.locator("#tabletop-custom-resource-form").isVisible());
  for (const [field, value] of Object.entries(draft)) assert.equal(await page.locator(`#tabletop-custom-resource-${field}`).inputValue(), value);
  assert.deepEqual(await page.evaluate(() => TabletopMode.getCustomResources()), before, "切換分頁不會提交自訂資源草稿");
  await page.locator("#tabletop-custom-resource-cancel").click();
  await page.locator("#tabletop-resource-tab-rest").click();
  await selected("休息");
}

// 用公開專長配虛構譯名，切回公開版也能用同一組 ID 還原。
async function verifyPrivateFeatNames(browser, url) {
  const { loadFeats, loadPrivateFeatNames } = require("./tools/feat-content/load");
  const { renderPrivateFeatText } = require("./tools/feat-content/site-data");
  const feats = loadFeats({ includePrivate: false });
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "feat-names-"));
  const file = path.join(dir, "names.yaml");
  const read = data => {
    fs.writeFileSync(file, JSON.stringify(data));
    return loadPrivateFeatNames(feats, file);
  };
  const title = { name: "測試休息專長", nameEn: "Rest Test" };
  let fixture;
  try {
    assert.deepEqual(loadPrivateFeatNames(feats, file), {});
    assert.throws(() => read({ 未知專長: title }), /未知專長/);
    assert.throws(() => read({ 警覺: { name: "熟習" } }), /重複/);
    assert.throws(() => read({ 警覺: title, 熟習: title }), /重複/);
    assert.throws(() => read({ 警覺: { ...title, type: "general" } }), /type/);
    fixture = renderPrivateFeatText(feats, read({ 最佳旅伴: title, 強韌體魄: { name: "測試起源" } }));
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.route("**/class-content.private.generated.js*", route => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: fixture }));
    await gotoWorkspaceSheet(page, url);
    const key = "feat-choice-fighter-level-4";
    const result = await page.evaluate(async key => {
      window.onboardingTour?.finish?.();
      applyStateObject({ class: "fighter", level: "4", wis: "14", race: "orc", background: "fieldhand", [key]: "最佳旅伴" });
      const saved = collectStateObject();
      const shared = collectShareState();
      const text = getFeatText("最佳旅伴");
      const option = document.getElementById(key).selectedOptions[0];
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("resources");
      return [saved[key], shared[key], option.text, text.html, text.pdf, getBackgroundText("fieldhand"), await encodeStateToHash(shared)];
    }, key);
    const [saved, shared, option, html, pdf, background, hash] = result;
    assert.deepEqual([saved, shared], ["最佳旅伴", "最佳旅伴"]);
    assert.match(option, /測試休息專長/);
    assert.match(html, /測試休息專長.*Rest Test/);
    assert.deepEqual(pdf, ["測試休息專長(通用)", ...feats.get("最佳旅伴").pdf.slice(1)]);
    assert.equal(background.feat, "測試起源");
    assert.equal(background.draftFeat, "強韌體魄");
    await page.locator("#tabletop-resource-tab-rest").click();
    await page.locator('[data-rest="shortRest"]').click();
    await page.getByLabel("套用測試休息專長").waitFor();
    fixture = "";
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.equal(await page.locator("#" + key).inputValue(), "最佳旅伴");
    assert.equal(await page.evaluate(() => getFeatName("最佳旅伴")), "最佳旅伴");
  } finally { await page.close(); }
}

// 公開子職目前只有 changeOn: rest，以合成子職走內建能力的驗證、渲染與休息流程。
async function verifyBuiltInLongRestChoice(browser, url) {
  const { createSchemaValidators } = require("./tools/content/yaml");
  const { loadContent } = require("./tools/class-content/load");
  const { renderPrivateData } = require("./tools/class-content/site-data");
  const subclass = { id: "test", class: "fighter", name: "測試子職", shortName: "測試", features: [
    { id: "test-stance", level: 3, name: "測試架式", text: "選擇一項。", choose: 1, changeOn: "longRest", restHint: "長休後可更換架式。",
      options: [{ id: "test-stance-a", name: "甲式", text: "甲。" }, { id: "test-stance-b", name: "乙式", text: "乙。" }] }
  ] };
  const validate = createSchemaValidators(["feature", "feat", "subclass"]).subclass;
  assert.ok(validate(subclass), JSON.stringify(validate.errors));
  const { classes } = loadContent({ packs: ["srd"] });
  classes.get("fighter").subclasses.push({ ...subclass, pack: "test", file: "test" });
  const fixture = renderPrivateData(classes);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.route("**/class-content.private.generated.js*", route => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: fixture }));
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => {
      document.getElementById("legal-close-btn")?.click();
      window.onboardingTour?.finish?.();
      applyStateObject({ class: "fighter", level: "3", subclass: "test", race: "human", background: "soldier", con: "14", hp: "1", "test-stance-a": true });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("resources");
    });
    const dialog = page.getByRole("dialog");
    await verifyResourceTabs(page);
    await page.locator('[data-rest="shortRest"]').click();
    assert.doesNotMatch(await dialog.innerText(), /測試架式|甲式|乙式/u);
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => {
      const { token } = TabletopMode.getRestContext({ kind: "shortRest" });
      return TabletopMode.commitRest("shortRest", { options: { "test-stance": ["test-stance-b"] } }, token).ok;
    }), false, "short rest rejects a submitted long-rest choice");
    await page.locator('[data-rest="longRest"]').click();
    assert.match(await dialog.innerText(), /長休後可更換架式。/u);
    assert.equal(await dialog.getByLabel("甲式", { exact: true }).isChecked(), true);
    await dialog.getByLabel("乙式", { exact: true }).check();
    await dialog.getByRole("button", { name: "完成長休", exact: true }).click();
    assert.equal(await page.locator("#test-stance-a").isChecked(), false);
    assert.equal(await page.locator("#test-stance-b").isChecked(), true);

    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    assert.deepEqual(await page.locator("#test-stance-b").evaluate(input => [input.checked, input.inert, input.disabled]),
      [true, false, false], "share restores the long-rest choice and keeps it editable");
  } finally { await page.close(); }
}

// 只使用公開規則和合成的子職，覆蓋狀態選擇與休息、施法來源共存的完整流程。
async function verifyStateChoices(browser, url) {
  const { classes } = require("./tools/class-content/load").loadContent({ packs: ["srd"] });
  const { renderPrivateData } = require("./tools/class-content/site-data");
  classes.get("barbarian").subclasses.push({
    id: "test", class: "barbarian", name: "測試道途", shortName: "測試", pack: "test", file: "test",
    features: [
      { id: "trial-one", level: 3, name: "甲組", text: "選一項。", spells: [{ id: "detect-magic", ritualOnly: true, castAbility: "wis" }],
        stateChoice: { state: "barbarian-rage", label: "測試方向", changeOn: "turnStart", choices: [
          { id: "a", name: "甲", detail: "測試抗性。", grants: { resistances: ["acid"] } },
          { id: "b", name: "乙", detail: "測試附贈。", bonusAction: "測試移動" }
        ] } },
      { id: "trial-guard", level: 3, name: "測試守勢", text: "可在狂暴期間啟動。",
        state: { label: "測試守勢", while: "barbarian-rage", startHint: "測試子狀態。" } },
      { id: "trial-two", level: 5, name: "乙組", text: "選一項。",
        stateChoice: { state: "barbarian-rage", choices: [
          { id: "c", name: "丙", detail: "測試移動。", unarmored: true, grants: { movement: { fly: "speed" } } },
          { id: "d", name: "丁", detail: "測試命中。", meleeHit: true }
        ] } },
      { id: "trial-rest", level: 4, name: "休息選擇", text: "選一項。", choose: 1, changeOn: "longRest",
        options: [
          { id: "trial-rest-x", name: "感官", text: "增加視覺。", grants: { darkvisionBonus: 30 } },
          { id: "trial-rest-y", name: "移動", text: "增加速度。", grants: { movement: { swim: "speed" } } }
        ] }
    ]
  });
  const fixture = renderPrivateData(classes);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  page.setDefaultTimeout(7000);
  try {
    await page.route("**/class-content.private.generated.js*", route => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: fixture }));
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => {
      document.getElementById("legal-close-btn")?.click();
      window.onboardingTour?.finish?.();
      applyStateObject({ class: "barbarian", level: "5", subclass: "test", race: "dwarf", background: "soldier",
        con: "14", wis: "16", __inventory: { version: 1, items: [{ uid: "testarmor", itemId: "皮甲", quantity: 1 }] }, "trial-rest-x": true, __multiclass: { enabled: true, classes: [{ classId: "druid", level: 3 }] } });
      TabletopMode.setMode("tabletop");
    });
    const guard = page.locator('#tabletop-state-overview [data-tabletop-state="trial-guard"]');
    assert.equal(await guard.count(), 0);
    assert.equal(await page.evaluate(() => TabletopMode.startState("trial-guard").ok), false);
    const start = page.locator('[data-state-control="barbarian-rage"]:visible').first();
    await start.click();
    const confirm = page.locator(".app-dialog__button--primary:visible").last();
    assert.equal(await page.locator(".tabletop-state-choices").count(), 2);
    assert(await confirm.isDisabled());
    await page.locator(".tabletop-state-choices input[value=a]").check();
    assert(await confirm.isDisabled());
    await page.keyboard.press("Escape");
    await page.locator(".tabletop-state-choices").first().waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => TabletopMode.isStateActive("barbarian-rage")), false);
    await start.click();
    await page.locator(".tabletop-state-choices input[value=a]").check();
    await page.locator(".tabletop-state-choices input[value=c]").check();
    await confirm.click();
    await page.waitForFunction(() => TabletopMode.isStateActive("barbarian-rage"));
    await page.waitForFunction(() => document.getElementById("tabletop-mode").textContent.includes("黑暗視覺 150 呎"));
    await guard.getByRole("button", { name: "啟動測試守勢" }).click();
    await confirm.click();
    const direction = page.locator("#tabletop-state-overview").getByRole("combobox", { name: /測試方向/ });
    assert.equal(await direction.inputValue(), "a");
    await direction.selectOption("b");
    await page.evaluate(() => {
      const mode = TabletopMode;
      if (mode.getBuiltInResourceSpent("barbarian-rage") !== 1 || !mode.isStateActive("trial-guard")
        || mode.getTurnStartChoices("barbarian-rage").length !== 1
        || mode.getActiveStateChoices().map(item => item.choice.id).join() !== "b,c"
        || !mode.getStatesEndingAtRest("shortRest").some(item => item.id === "trial-guard")) {
        throw Error("turn-start choice keeps the other group, cost and dependent state");
      }
    });
    await direction.selectOption("a");
    await page.evaluate(async () => {
      const mode = TabletopMode, id = "barbarian-rage";
      const check = (ok, label) => { if (!ok) throw Error(label); };
      const has = key => mode.getEffectSources().some(entry => entry.effects.movement?.[key] === "speed");
      check(has("fly") && getActiveEffectValues("resistances", mode.getEffectSources()).some(item => item.value === "acid"), "selected grants");
      const saved = JSON.parse(JSON.stringify(collectStateObject()));
      validateCharacterState(saved);
      check(!collectShareState().activeStates, "share omits state choices");
      const { choose } = mode.getTurnStartChoices(id)[0];
      mode.endState(id);
      check(!has("fly") && !mode.getActiveStateRecord("trial-guard"), "effects and dependent state end with state");
      applyStateObject(saved);
      check(mode.isStateActive("trial-guard") && !choose("b"), "restore dependent state and reject stale choice");
      check(has("fly") && mode.getActiveStateChoices().length === 2, "restore choices");
      const armor = document.getElementById("armor");
      armor.value = "皮甲";
      check(armor.value === "皮甲", "armor available");
      check(!has("fly"), "armor suppresses movement");
      armor.value = "";
      mode.endState(id);
      const before = mode.getStateStartDetails(id).resource.remaining;
      check(!mode.startState(id, { choices: { "trial-one": "b" } }).ok && mode.getStateStartDetails(id).resource.remaining === before, "incomplete choice costs nothing");
      check(mode.startState(id, { choices: { "trial-one": "b", "trial-two": "d" } }).ok, "choose again");
      check(ActionPanel.getTabletopOptions("bonus").some(item => item.label === "測試移動") && mode.getWeaponHintEntries().some(item => item.detail === "測試命中。"), "selected action and hit reminder");
      const rest = kind => mode.commitRest(kind, { options: { "trial-rest": ["trial-rest-y"] } },
        mode.getRestContext({ kind, includeCraftedExpiration: kind === "longRest" }).token);
      check(!(await rest("shortRest")).ok && !has("swim"), "short rest rejects long rest option");
      check((await rest("longRest")).ok && has("swim") && !mode.isStateActive(id), "long rest switches movement and clears state");
      check(!ActionPanel.getTabletopOptions("bonus").some(item => item.label === "測試移動"), "bonus action cleared");
      check(SpellManagement.addPlayerSpell("detect-magic", { spellClass: "druid" }), "independent preparation");
      const entries = TabletopSpells.getSelectedSpellEntries().filter(item => item.spellId === "detect-magic");
      const methods = cls => mode.getSpellCastOptions(entries.find(item => item.spellClass === cls)).methods.map(item => item.id);
      check(methods("barbarian").join() === "ritual" && methods("druid").includes("slot"), "distinct methods");
      mode.setMode("tabletop");
      mode.setPanel("spells");
    });
    await page.locator('[data-spell-id="detect-magic"][aria-label*="僅限儀式"]').first().waitFor({ state: "attached" });
    assert.deepEqual(errors, []);
    console.log("State choices: cancellation, grants, restore, action hints, long rest and ritual source separation passed.");
  } finally { await page.close(); }
}

async function verifyLandRecovery(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(async () => {
      window.onboardingTour?.finish?.();
      await applyStateObject({ class: "warlock", level: "5", subclass: "fiend", race: "human", background: "soldier",
        wis: "18", cha: "14", con: "12", hp: "40", "spellcasting-ability": "cha",
        __multiclass: { enabled: true, classes: [{ classId: "druid", level: 10, subclassId: "land",
          options: { values: { "druid-land": "arid", "mc-spellcasting-ability": "wis" }, lists: {} } }] },
        __spellManagement: { version: 2, manual: false, entries: [] }, __spellSlotsUsed: { 3: 1 }, __pactSlotsUsed: 1 });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("resources");
    });
    await page.locator("#tabletop-resource-tab-rest").click();
    const dialog = page.getByRole("dialog");
    await page.locator('[data-rest="shortRest"]').click();
    assert.equal(await dialog.getByLabel("3 環，第 1 格", { exact: true }).count(), 1, "契約法術位隨短休恢復，不列入自然恢復");
    assert.equal(await dialog.getByLabel("兼職德魯伊的大地結社地貌").count(), 0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const check = (value, message) => { if (!value) throw new Error(message); };
      const rest = (kind, selection) => TabletopMode.commitRest(kind, selection, TabletopMode.getRestContext().token);
      const entries = () => SpellManagement.getEntries({ availableOnly: true });
      const free = entry => TabletopMode.getSpellCastOptions(entry).methods.find(method => method.id === "free");
      const fireballs = entries().filter(entry => entry.spellId === "fireball");
      const druid = fireballs.find(entry => entry.spellClass === "druid");
      const warlock = fireballs.find(entry => entry.spellClass === "warlock");
      check(druid?.sourceKey === "subclass-druid-大地結社・旱地-3-fireball-3" && warlock && !free(warlock), "兩個子職保留各自的火球術來源");
      const old = { ...druid, freeUseControls: getSpellFreeUseControls(druid) };
      const cost = { method: "free", resourceId: free(druid)?.resourceId };
      check(TabletopMode.commitSpellCastResource(druid, cost).ok, "可用自然恢復施放德魯伊的火球術");
      check(!free(entries().find(entry => entry.spellId === "blur")), "同地貌的法術共用免費次數");
      const key = "druid-natural-recovery-spell-slots";
      const recover = id => rest("shortRest", { recovery: { [key]: [id] } });
      check(!recover("pactslot-1").ok && document.getElementById("pactslot-1").checked && !TabletopMode.getBuiltInResourceSpent(key),
        "誤選契約法術位不完成短休或消耗自然恢復");
      check(recover("spellslot3-1").ok && TabletopMode.getBuiltInResourceSpent(key) === 1, "可用自然恢復補回一般法術位");
      const saved = collectStateObject();
      check(saved["druid-natural-recovery-used"] && !saved.__pactSlotsUsed && !saved.__spellSlotsUsed[3], "短休保留免費施法用量，兩種法術位各自恢復");
      check(!collectShareState()["druid-natural-recovery-used"], "分享不帶免費施法用量");
      const options = { "multiclass-druid-land-0": "polar" };
      check(!rest("shortRest", { options }).ok && rest("longRest", { options }).ok, "只有長休能換地貌");
      check(!free(old) && !TabletopMode.commitSpellCastResource(old, cost).ok, "舊地貌卡片不能使用新的免費次數");
      check(free(entries().find(entry => entry.spellId === "fog-cloud")) && !TabletopMode.getBuiltInResourceSpent(key),
        "長休恢復新地貌的免費施法與短休恢復額度");
      check(getClassResistances("druid", 10).join() === "cold", "自然守護隨兼職地貌切換");
    });
    await page.locator('[data-rest="longRest"]').click();
    const terrain = dialog.getByLabel("兼職德魯伊的大地結社地貌");
    assert.equal(await terrain.inputValue(), "polar");
    await terrain.selectOption("temperate");
    await dialog.getByRole("button", { name: "完成長休", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => collectStateObject().__multiclass.classes[0].options.values),
      { "druid-land": "temperate", "mc-spellcasting-ability": "wis" }, "長休只更新該筆兼職的地貌");
    await page.evaluate(async () => {
      const saved = { class: "druid", level: "6", race: "human", background: "soldier", con: "12", hp: "30" };
      await applyStateObject({ ...saved, subclass: "land", "druid-natural-recovery-used": true });
      const result = TabletopMode.commitRest("longRest", { options: { "druid-land": "polar" } }, TabletopMode.getRestContext().token);
      if (!result.ok || document.getElementById("druid-natural-recovery-used").checked) throw new Error("原地貌空白也應在長休重設免費次數");
      await applyStateObject({ ...saved, subclass: "user-sc-resttest", __spellSlotsUsed: { 1: 1 } });
      if (TabletopMode.commitDruidOperation("recover", { slotIds: ["spellslot1-1"] }).ok
        || !document.getElementById("spellslot1-1").checked) throw new Error("子職暫缺時不可使用大地結社的自然恢復");
    });
  } finally { await page.close(); }
}

async function verifyChampion(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    const setup = (level, hp, extra = {}) => page.evaluate(async state => {
      window.onboardingTour?.finish?.();
      await applyStateObject(state);
      TabletopMode.applyState({});
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      DiceRoller.setEnabled(true);
    }, { class: "fighter", level: String(level), subclass: "champion", race: "human", background: "soldier",
      "auto-calculate-key-stats-toggle": false, "hp-display": "40", con: "14", hp: String(hp), "heroic-inspiration": false, ...extra });
    const button = name => page.getByRole("button", { name, exact: true });
    const hero = button("獲得英雄激勵");
    const rally = button("英勇重振");
    const hp = () => page.locator("#hp").inputValue();
    await setup(9, 10);
    assert.equal(await hero.count(), 0);
    await setup(10, 10);
    await hero.click();
    assert.equal(await page.locator("#heroic-inspiration").isChecked(), true);
    await hero.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => [collectStateObject()["heroic-inspiration"], Object.hasOwn(collectShareState(), "heroic-inspiration")]),
      [true, false], "戰場英雄沿用角色英雄激勵，分享不帶入");
    await page.locator("#tabletop-tab-resources").click();
    await page.locator("#tabletop-resource-tab-rest").click();
    const mirror = page.locator("#tabletop-rest-resources .tabletop-resource-inline-checks input");
    assert.ok(await mirror.isChecked());
    await mirror.uncheck();
    await page.locator("#tabletop-tab-overview").click();
    await hero.waitFor();

    await setup(18, 21, { "hp-display": "41" });
    assert.equal(await rally.count(), 0, "超過最大 HP 一半不能重振");
    await setup(18, 20);
    assert.equal(await hp(), "20", "載入角色不會自動結算回合開始");
    assert.equal(await rally.count(), 1, "屹立不倒分兩筆提示，按鈕只放在英勇重振");
    const survivor = await page.locator("#tabletop-overview-rule-summary").innerText();
    assert.match(survivor, /屹立不倒：死亡豁免有優勢/u);
    assert.match(survivor, /屹立不倒：你的回合開始時.*恢復 7 點生命值/u);
    await rally.click();
    assert.match(await page.getByRole("alertdialog").innerText(), /HP 20 → 27/u);
    await page.keyboard.press("Escape");
    assert.equal(await hp(), "20");
    await rally.click();
    await button("恢復 HP").click();
    assert.equal(await hp(), "27");
    await page.getByText("英勇重振。你的 HP：20 → 27（已更新）。", { exact: true }).waitFor();
    assert.equal(await rally.count(), 0);
    await setup(18, 1, { "hp-display": "5" });
    await rally.click();
    await button("恢復 HP").click();
    assert.equal(await hp(), "5", "英勇重振不超過最大 HP");

    await page.setViewportSize({ width: 1280, height: 900 });
    const multiclass = level => setup(1, 0, { class: "wizard", subclass: "", int: "16",
      __multiclass: { enabled: true, classes: [{ classId: "fighter", level, subclassId: "champion" }] } });
    const roll = page.locator("#tabletop-death-title .tabletop-death-roll");
    await multiclass(17);
    assert.equal(await page.evaluate(() => TabletopMode.recordDeathSaveRoll(19).evaluation.outcome), "success", "看戰士等級");
    await multiclass(18);
    assert.equal(await rally.count(), 0, "0 HP 不會重振");
    assert.match(await page.locator("#tabletop-death-saves .tabletop-field-help").first().innerText(), /原骰 18 至 20.*有優勢.*屹立不倒/u);
    assert.equal(await page.evaluate(() => TabletopMode.logic.evaluateDeathSaveRoll(17, { defyDeath: true, bonus: 3 }).outcome),
      "success", "加值後 20 不算原骰 18 至 20");
    assert.equal(await page.evaluate(() => combineRollModes(getContentAdvantages({ classes: getCharacterClassEntries() }),
      { 死亡豁免: ["測試劣勢"] }).deathSave), undefined, "抗拒死亡優勢可抵銷");
    const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
    const before = await history();
    await roll.click();
    await page.keyboard.press("Escape");
    assert.deepEqual(await history(), before);
    assert.equal(await hp(), "0");
    await page.evaluate(() => {
      const dice = [1, 18, 19, 2, 5, 1, 1, 10, 5, 5];
      crypto.getRandomValues = values => { values[0] = dice.shift() - 1; return values; };
    });
    await roll.click();
    await button("擲 2 顆取高").click();
    const records = await history();
    assert.equal(records.length, before.length + 1);
    assert.deepEqual(records[0].values, [{ value: 1, sides: 20, dropped: true }, { value: 18, sides: 20 }]);
    assert.equal(records[0].total, 18);
    assert.equal(await hp(), "1");
    await page.waitForFunction(() => document.getElementById("tabletop-live-status").textContent.includes("擲出 18（抗拒死亡）"));
    await multiclass(18);
    await roll.click();
    await button("抵銷，擲 1 顆").click();
    assert.deepEqual((await history())[0].values, [{ value: 19, sides: 20 }]);
    assert.equal(await hp(), "1");
    await multiclass(18);
    const saves = () => page.evaluate(() => {
      const state = TabletopMode.collectState();
      return [state.deathSaveSuccesses, state.deathSaveFailures, state.builtInResourceUsage?.["fighter-indomitable"] || 0];
    });
    await roll.click();
    await button("擲 2 顆取高").click();
    await button("重擲第 1 顆（2）").click();
    assert.deepEqual(await saves(), [1, 0, 1], "不屈重擲 2 得 1，保留 5，加戰士 18 級後成功，不回復 HP");
    assert.equal(await hp(), "0");
    await clickTabletopUndo(page);
    assert.deepEqual(await saves(), [0, 0, 0], "復原同時還原死亡豁免與不屈次數");
    await roll.click();
    await button("抵銷，擲 1 顆").click();
    await button("保留失敗").click();
    assert.deepEqual(await saves(), [0, 2, 0], "放棄不屈只記錄原骰 1 的兩次失敗");
    await page.evaluate(() => TabletopMode.applyState({ exhaustionLevel: 1, deathSaveFailures: 2 }));
    await roll.click();
    await button("抵銷，擲 1 顆").click();
    await button("重擲（10）").waitFor();
    assert.deepEqual(await saves(), [0, 2, 0], "死亡豁免含力竭減值，等決定是否重擲後才記錄第三敗");
    await button("保留失敗").click();
    assert.equal(await page.evaluate(() => TabletopMode.collectState().heroicSacrifice), true);

    // 同一份不屈資源也能用於兼職的體質豁免。傷害尚未確認前不扣次，復原一併回復兩種用量。
    await setup(11, 5, { class: "barbarian", subclass: "berserker", "save-con": "+5",
      __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 9, subclassId: "champion" }] } });
    await page.evaluate(() => TabletopMode.applyState({ activeStates: [{ id: "barbarian-rage" }] }));
    const rageUses = () => page.evaluate(() => TabletopMode.getBuiltInResourceSpent("barbarian-relentless-rage"));
    for (const cancel of [true, false]) {
      const pending = page.evaluate(() => TabletopMode.applyLifeOperation("damage", 6));
      await button("不屈 · 失敗後重擲 +9").click();
      await button("確認失敗，重擲").click();
      assert.deepEqual(await saves(), [0, 0, 0]);
      await button(cancel ? "取消本次受傷" : "確認成功（HP 改為 22）").click();
      await pending;
      assert.deepEqual(await saves(), [0, 0, cancel ? 0 : 1]);
      assert.equal(await rageUses(), cancel ? 0 : 1);
      assert.equal(await hp(), cancel ? "5" : "22");
    }
    await clickTabletopUndo(page);
    assert.deepEqual(await saves(), [0, 0, 0]);
    assert.equal(await rageUses(), 0);
    assert.equal(await hp(), "5");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function main() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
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
    browser = process.argv.includes("--webkit") ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const url = `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`;
    await verifyChampion(browser, url);
    if (process.argv.includes("--champion-only")) return;
    await verifyPrivateFeatNames(browser, url);
    await verifyBuiltInLongRestChoice(browser, url);
    await verifyStateChoices(browser, url);
    await verifyLandRecovery(browser, url);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => Boolean(window.TabletopResources));
    await page.evaluate(() => UserContent.useWorkspace({ onRemoval: () => true }));
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    const count = await page.evaluate(async () => {
      let checks = 0;
      const check = (value, label) => { if (!value) throw new Error(label); checks++; };
      const field = (id, value) => {
        const input = document.getElementById(id);
        input.value = String(value);
        input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      // 專長N rows only exist in the manual feat set; automatic feats come from class, background and race.
      const manualFeat = (feat, magic = {}) => {
        const toggle = document.getElementById("manual-feat-management");
        if (!toggle.checked) { toggle.checked = true; toggle.dispatchEvent(new Event("change", { bubbles: true })); }
        if (!document.getElementById("feat-0")) document.getElementById("feat-add-empty").click();
        field("feat-0-category", getManualFeatCategory(feat));
        field("feat-0", feat);
        Object.entries(magic).forEach(([key, value]) => field(`feat-0-magic-initiate-${key}`, value));
      };
      const automaticFeats = () => {
        const toggle = document.getElementById("manual-feat-management");
        toggle.checked = false;
        toggle.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const restOptionLibrary = () => ({ version: 1, subclasses: [{ id: "user-sc-restopt1", class: "fighter", name: "鏽紋劍士", shortName: "鏽紋", featureSeq: 3,
        features: [
          { n: 1, level: 3, name: "鏽紋刻印", text: "說明", optionSet: { mode: "single", changeOn: "rest", itemSeq: 2, items: [{ n: 1, name: "灼鏽", text: "火。" }, { n: 2, name: "寒鏽", text: "冰。" }] } },
          { n: 2, level: 3, name: "鏽紋冥想", text: "說明", optionSet: { mode: "single", changeOn: "longRest", itemSeq: 2,
            items: [{ n: 1, name: "靜鏽", text: "靜。" }, { n: 2, name: "流鏽", text: "流。", grants: { advantage: ["運動"] } }] } },
          { n: 3, level: 3, name: "鏽紋誓約", text: "說明", optionSet: { mode: "single", changeOn: "never", itemSeq: 2, items: [{ n: 1, name: "守護", text: "守。" }, { n: 2, name: "復仇", text: "仇。" }] } }] }] });
      const state = () => TabletopMode.collectState();
      const context = () => TabletopMode.getRestContext();
      const rest = (kind, choices = {}) => TabletopMode.commitRest(kind, choices, context().token);
      const prepare = (className, level = 8, race = "human") => {
        SpellManagement.withRestoreBatch(() => {
          field("class", className); field("level", level); field("race", race);
          for (const [id, value] of Object.entries({ con: 14, wis: 16, cha: 18, hp: 0 })) field(id, value);
          TabletopMode.applyState({});
        });
      };
      const spendSlots = () => TabletopMode.getCanonicalSpellSlotGroups().forEach(group => group.controls.forEach(control => { document.getElementById(control.id).checked = true; }));
      const shortCases = [
        ["barbarian", 1, "barbarian-rage", 2, 1], ["barbarian", 8, "barbarian-rage", 4, 3],
        ["bard", 4, "bard-inspiration", 4, 4], ["bard", 5, "bard-inspiration", 4, 0],
        ["cleric", 8, "cleric-channel-divinity", 3, 2], ["druid", 8, "druid-wild-shape", 3, 2],
        ["fighter", 8, "fighter-second-wind", 3, 2], ["fighter", 2, "fighter-action-surge", 1, 0],
        ["monk", 8, "monk-focus-points", 8, 0], ["paladin", 8, "paladin-channel-divinity", 2, 1],
        ["sorcerer", 8, "sorcerer-sorcery-points", 8, 8], ["warlock", 8, "warlock-magical-cunning", 1, 1],
        ["wizard", 8, "wizard-arcane-recovery", 1, 1],
        // 10 級：特性表提升的次數與 9、10 級新資源（不屈、神聖干預、不知疲倦只在長休恢復）。
        ["barbarian", 10, "barbarian-rage", 4, 3], ["bard", 10, "bard-inspiration", 4, 0],
        ["cleric", 10, "cleric-channel-divinity", 3, 2], ["cleric", 10, "cleric-divine-intervention", 1, 1],
        ["druid", 10, "druid-wild-shape", 3, 2], ["fighter", 10, "fighter-second-wind", 4, 3], ["fighter", 10, "fighter-indomitable", 1, 1],
        ["monk", 10, "monk-focus-points", 10, 0], ["paladin", 10, "paladin-channel-divinity", 2, 1], ["ranger", 10, "ranger-tireless", 3, 3],
        ["sorcerer", 10, "sorcerer-sorcery-points", 10, 10], ["warlock", 10, "warlock-magical-cunning", 1, 1], ["wizard", 10, "wizard-arcane-recovery", 1, 1],
        // 11–20 級：次數提升與新資源（頑強狂暴、逢凶化吉短休重設；持久狂暴、懾人氣勢只在長休恢復）。
        ["barbarian", 17, "barbarian-rage", 6, 5], ["barbarian", 11, "barbarian-relentless-rage", 6, 0], ["barbarian", 15, "barbarian-persistent-rage", 1, 1],
        ["barbarian", 14, "barbarian-intimidating-presence", 1, 1], ["monk", 20, "monk-focus-points", 20, 0], ["rogue", 20, "rogue-stroke-of-luck", 1, 0],
        // 牧師 18 級引導神力 4 次、德魯伊 17 級荒野形態 4 次、吟遊詩人 15 級；高等神聖干預的等待、自然術者只在長休減少／恢復。
        ["cleric", 18, "cleric-channel-divinity", 4, 3], ["druid", 17, "druid-wild-shape", 4, 3], ["bard", 15, "bard-inspiration", 4, 0],
        ["cleric", 20, "cleric-greater-divine-intervention", 8, 8], ["druid", 20, "druid-nature-magician", 1, 1],
        // 術士 20 級術法點、龍族之翼；契術師打入地獄、20 級祕法回流：都只在長休恢復。
        ["sorcerer", 20, "sorcerer-sorcery-points", 20, 20], ["sorcerer", 14, "sorcerer-dragon-wings", 1, 1],
        ["warlock", 14, "warlock-hurl-through-hell", 1, 1], ["warlock", 20, "warlock-magical-cunning", 1, 1]
      ];
      for (const [className, level, key, maximum, expected] of shortCases) {
        prepare(className, level);
        TabletopMode.setBuiltInResourceSpent(key, maximum, maximum);
        check(rest("shortRest").ok, `${key}: short rest at 0 HP`);
        check(TabletopMode.getBuiltInResourceSpent(key) === expected, `${key}: short recovery`);
        check(document.getElementById("hp").value === "0", "short rest does not heal automatically");
      }
      // 角色卡上的自訂專長（user-content.js）的次數資源：選了才出現；短休不恢復／恢復 1 次／全部恢復，長休全部恢復。
      // 作品存在裝置上的內容庫：先寫進內容庫，再套用選了它的角色。
      const customFeat = async (resource, extra = {}) => {
        await UserContent.replaceLibrary({ version: 1, feats: [{ id: "user-feat-restfeat", name: "耐力", type: "general", effects: [{ name: "耐力", text: "說明" }], resource }] });
        return applyStateObject({ class: "fighter", level: "4", race: "human", background: "soldier", hp: "0", con: "14", wis: "8",
          "feat-choice-fighter-level-4": "user-feat-restfeat", ...extra });
      };
      const customKey = "user-feat-restfeat-r";
      const customSpec = () => context().specs.find(spec => spec.key === customKey);
      for (const [short, expected] of [[0, 3], [1, 2], ["all", 0]]) {
        await customFeat({ uses: { kind: "fixed", count: 3 }, recover: { short } });
        check(customSpec()?.maximum === 3 && customSpec().target.type === "builtIn", `custom feat resource (short ${short}) is listed`);
        TabletopMode.setBuiltInResourceSpent(customKey, 3, 3);
        check(rest("shortRest").ok && TabletopMode.getBuiltInResourceSpent(customKey) === expected, `custom feat resource: short rest ${short}`);
        check(rest("longRest").ok && TabletopMode.getBuiltInResourceSpent(customKey) === 0, `custom feat resource: long rest (short ${short})`);
      }
      await customFeat({ uses: { kind: "proficiency" }, recover: { short: 0 } });
      check(customSpec()?.maximum === 2, "custom feat resource: proficiency bonus at level 4");
      await customFeat({ uses: { kind: "ability", ability: "wis" }, recover: { short: 0 } });
      check(customSpec()?.maximum === 1, "custom feat resource: a negative modifier still gives 1 use");
      await customFeat({ uses: { kind: "ability", ability: "wis" }, recover: { short: 0 }, label: "耐力點" }, { wis: "16" });
      check(customSpec()?.maximum === 3 && customSpec().label === "耐力點", "custom feat resource: wisdom modifier and label");
      await customFeat({ uses: { kind: "fixed", count: 3 }, recover: { short: "all" } }, { "feat-choice-fighter-level-4": "" });
      check(!customSpec(), "an unselected custom feat has no resource");
      await UserContent.replaceLibrary(undefined);
      // 自訂子職能力的次數資源（4b）：照職業資源畫、恢復；次數可以是固定、熟練加值、屬性調整值或等級表的數字欄（照職業等級），
      // 恢復方式可以隨等級改（3～5 級短休不恢復、6 級起短休恢復 1 次）；點數池短休全部恢復。
      const subclassResources = async (level, resource, extra = {}) => {
        await UserContent.replaceLibrary({ version: 1, subclasses: [{ id: "user-sc-restsub1", class: "fighter", name: "鏽紋劍士", shortName: "鏽紋", featureSeq: 2, tableSeq: 1,
          table: [{ n: 1, label: "鏽紋次數", kind: "number", values: [{ level: 3, value: 2 }, { level: 7, value: 4 }] }],
          features: [{ n: 1, level: 3, name: "鏽紋刻印", text: "說明", resource },
            { n: 2, level: 7, name: "鏽紋護壁", text: "說明", resource: { uses: { kind: "fixed", count: 5 }, recover: { short: "all" }, pool: true } }] }] });
        return applyStateObject({ class: "fighter", level: String(level), race: "human", background: "soldier", hp: "0", con: "14", wis: "16", subclass: "user-sc-restsub1", ...extra });
      };
      const subclassKey = "user-sc-restsub1-f1-r";
      const subclassSpec = (key = subclassKey) => context().specs.find(spec => spec.key === key);
      const byLevel = { uses: { kind: "table", column: 1 }, recover: { short: 0, byLevel: [{ level: 6, short: 1 }] } };
      for (const [level, maximum, expected] of [[5, 2, 2], [6, 2, 1], [7, 4, 3]]) {
        await subclassResources(level, byLevel);
        check(subclassSpec()?.maximum === maximum && subclassSpec().label === "鏽紋刻印", `custom subclass resource at level ${level} follows the table (${subclassSpec()?.maximum})`);
        TabletopMode.setBuiltInResourceSpent(subclassKey, maximum, maximum);
        check(rest("shortRest").ok && TabletopMode.getBuiltInResourceSpent(subclassKey) === expected, `custom subclass resource: short rest at level ${level} (recovery by level)`);
        check(rest("longRest").ok && TabletopMode.getBuiltInResourceSpent(subclassKey) === 0, `custom subclass resource: long rest at level ${level}`);
      }
      await subclassResources(2, byLevel);
      check(!subclassSpec(), "below the feature level the custom subclass resource is absent");
      await subclassResources(7, { uses: { kind: "ability", ability: "wis" }, recover: { short: "all" }, label: "鏽紋點" });
      check(subclassSpec()?.maximum === 3 && subclassSpec().label === "鏽紋點" && subclassSpec().recoveryNote === "短休或長休後全回復。", "custom subclass resource: ability modifier, label and note");
      const pool = subclassSpec("user-sc-restsub1-f2-r");
      check(pool?.kind === "points" && pool.maximum === 5, "a custom subclass point pool is a points resource");
      TabletopMode.setBuiltInResourceSpent("user-sc-restsub1-f2-r", 4, 5);
      check(rest("shortRest").ok && TabletopMode.getBuiltInResourceSpent("user-sc-restsub1-f2-r") === 0, "custom subclass point pool: short rest restores all");
      await subclassResources(7, { uses: { kind: "proficiency" }, recover: { short: 1 } }, { subclass: "champion" });
      check(!subclassSpec(), "another subclass has no custom subclass resource");
      // 自訂子職的選項清單（4c）：「短休或長休後」兩種休息都能換、「長休後」只在長休、「選了就固定」不出現；換了存回 __userContentPicks。
      await UserContent.replaceLibrary(restOptionLibrary());
      applyStateObject({ class: "fighter", level: "3", race: "human", background: "soldier", hp: "0", con: "14", subclass: "user-sc-restopt1",
        __userContentPicks: { "user-sc-restopt1-f1": { options: ["user-sc-restopt1-f1-o1"] } } });
      const userGroups = () => JSON.stringify(context().optionGroups.filter(group => group.type === "userOptions")
        .map(group => [group.key.slice(-2), group.when, group.choices.map(choice => `${choice.label}${choice.checked ? "*" : ""}：${choice.detail}`).join("／")]));
      check(userGroups() === JSON.stringify([["f1", "either", "灼鏽*：火。／寒鏽：冰。"], ["f2", "longRest", "靜鏽：靜。／流鏽：流。"]]), `custom subclass options join the rest choices: ${userGroups()}`);
      const userPicks = () => JSON.stringify(collectStateObject().__userContentPicks);
      check(!rest("shortRest", { options: { "user-sc-restopt1-f2": ["user-sc-restopt1-f2-o1"] } }).ok, "a long-rest option cannot change on a short rest");
      check(!rest("shortRest", { options: { "user-sc-restopt1-f1": ["user-sc-restopt1-f1-o1", "user-sc-restopt1-f1-o2"] } }).ok, "one custom option per feature");
      check(!rest("longRest", { options: { "user-sc-restopt1-f3": ["user-sc-restopt1-f3-o2"] } }).ok, "a fixed choice is not offered on a rest");
      check(rest("shortRest", { options: { "user-sc-restopt1-f1": ["user-sc-restopt1-f1-o2"] } }).ok
        && userPicks() === JSON.stringify({ "user-sc-restopt1-f1": { options: ["user-sc-restopt1-f1-o2"] } }), `a short rest replaces the custom option: ${userPicks()}`);
      check(rest("longRest", { options: { "user-sc-restopt1-f2": ["user-sc-restopt1-f2-o2"] } }).ok && userPicks().includes("user-sc-restopt1-f2-o2")
        && getActiveEffectSources().some(entry => entry.source.id === "user-sc-restopt1-f2-o2"), "a long rest picks the long-rest option and its grant applies");
      await UserContent.replaceLibrary(undefined);
      // 內容檔專長的次數資源：道聽塗說（背景的起源專長，熟練加值次、短休不恢復）、生死之交（1 次、短休或長休都恢復）。
      applyStateObject({ class: "fighter", level: "4", race: "human", background: "storyteller", hp: "0", con: "14",
        "feat-choice-fighter-level-4": "生死之交" });
      const featSpent = () => ["feat-hearsay", "feat-life-bond"].map(key => TabletopMode.getBuiltInResourceSpent(key)).join();
      check(JSON.stringify(["feat-hearsay", "feat-life-bond"].map(key => context().specs.find(spec => spec.key === key)?.maximum)) === "[2,1]",
        "content feat resources are listed");
      TabletopMode.setBuiltInResourceSpent("feat-hearsay", 2, 2);
      TabletopMode.setBuiltInResourceSpent("feat-life-bond", 1, 1);
      check(rest("shortRest").ok && featSpent() === "2,0", "content feat resources: short rest");
      TabletopMode.setBuiltInResourceSpent("feat-life-bond", 1, 1);
      check(rest("longRest").ok && featSpent() === "0,0", "content feat resources: long rest");
      // 契術師 17 級起 4 個五環契約法術位，短休全部恢復。
      prepare("warlock", 17);
      spendSlots();
      check(JSON.stringify(context().slots.map(group => [group.level, group.controls.filter(control => control.checked).length])) === "[[5,4]]", "warlock 17: four spent pact slots");
      check(rest("shortRest").ok && context().slots.every(group => group.controls.every(control => !control.checked)), "warlock 17: short rest refills pact slots");
      for (const [className, level] of ["barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"]
        .flatMap(className => [[className, 8], [className, 10], ...((classRules[className]?.maxLevel || 10) >= 20 ? [[className, 20]] : [])])) {
        prepare(className, level);
        // 高等神聖干預記的是要等待的長休次數（每次長休減 1），不在「長休全部恢復」之列，另外驗證。
        const specs = context().specs.filter(spec => spec.target.type === "builtIn" && spec.key !== "cleric-greater-divine-intervention");
        specs.forEach(spec => TabletopMode.setBuiltInResourceSpent(spec.key, spec.maximum, spec.maximum));
        spendSlots(); field("lifedicen", 0);
        TabletopMode.setConcentrationSpellId("entangle");
        check(rest("longRest").ok, `${className}: long rest`);
        check(state().concentrationSpellId === "", `${className}: long rest ends concentration`);
        check(specs.every(spec => TabletopMode.getBuiltInResourceSpent(spec.key) === 0), `${className}: all built-in pools refilled`);
        check(context().slots.every(group => group.controls.every(control => !control.checked)), `${className}: slots refilled`);
        check(context().hitDice === level && context().hp === context().maximumHp, `${className} ${level}: HP and all dice restored`);
        check(document.getElementById("heroic-inspiration").checked, "human inspiration granted");
      }
      // 牧師 20 級高等神聖干預：等待 3 次長休時，前兩次長休不恢復神聖干預，第三次才恢復；沒有等待時照常恢復。
      prepare("cleric", 20);
      const divine = () => [TabletopMode.getBuiltInResourceSpent("cleric-divine-intervention"), TabletopMode.getBuiltInResourceSpent("cleric-greater-divine-intervention")];
      TabletopMode.setBuiltInResourceSpent("cleric-divine-intervention", 1, 1);
      TabletopMode.setBuiltInResourceSpent("cleric-greater-divine-intervention", 3, 8);
      check(TabletopMode.getDivineInterventionLockout() === 3, "greater divine intervention lockout");
      check(rest("shortRest").ok && JSON.stringify(divine()) === "[1,3]", "short rest keeps the lockout");
      check(rest("longRest").ok && JSON.stringify(divine()) === "[1,2]", "first long rest: divine intervention still spent");
      check(rest("longRest").ok && JSON.stringify(divine()) === "[1,1]", "second long rest: divine intervention still spent");
      check(rest("longRest").ok && JSON.stringify(divine()) === "[0,0]", "third long rest: divine intervention recovers");
      TabletopMode.setBuiltInResourceSpent("cleric-divine-intervention", 1, 1);
      check(rest("longRest").ok && JSON.stringify(divine()) === "[0,0]", "without a lockout divine intervention recovers");
      prepare("cleric", 19);
      check(TabletopMode.getDivineInterventionLockout() === 0 && !context().specs.some(spec => spec.key === "cleric-greater-divine-intervention"), "no lockout before level 20");
      for (const [className, level] of [["wizard", 8], ["warlock", 8], ["wizard", 10], ["warlock", 10]]) {
        prepare(className, level); spendSlots();
        const slots = context().slots.flatMap(group => group.controls);
        check(rest("shortRest").ok, `${className}: short slots`);
        check(slots.every(slot => document.getElementById(slot.id).checked === (className === "wizard")), "only pact slots recover automatically");
      }
      prepare("ranger");
      document.getElementById("ranger-hunters-prey-horde-breaker").checked = true;
      document.getElementById("ranger-defensive-tactics-multiattack-defense").checked = true;
      const prepared = SpellManagement.getEntries().map(entry => entry.spellId);
      check(rest("shortRest").ok && rest("longRest").ok, "ranger rests complete");
      check(document.getElementById("ranger-hunters-prey-horde-breaker").checked
        && document.getElementById("ranger-defensive-tactics-multiattack-defense").checked, "rest preserves hunter choices");
      check(JSON.stringify(SpellManagement.getEntries().map(entry => entry.spellId)) === JSON.stringify(prepared), "rest preserves prepared spell selections");
      const mastery1 = "ranger-weapon-mastery-pick-1";
      const mastery2 = "ranger-weapon-mastery-pick-2";
      const masteryValues = () => [mastery1, mastery2].map(id => document.getElementById(id).value).join("/");
      check(context().optionGroups.filter(group => group.when === "either").length === 2, "both hunter choices available at level eight");
      check(context().optionGroups.filter(group => group.mastery && group.when === "longRest").length === 2, "遊俠長休開放兩格武器精通");
      check(rest("longRest", { options: { [mastery1]: "長弓", [mastery2]: "短劍" } }).ok && masteryValues() === "長弓/短劍", "遊俠長休可同時重選兩種精通");
      check(!rest("shortRest", { options: { [mastery1]: "彎刀" } }).ok && masteryValues() === "長弓/短劍", "短休不能更換精通");
      check(!rest("longRest", { options: { [mastery1]: "短劍" } }).ok && masteryValues() === "長弓/短劍", "拒絕與保留欄位重複的武器");
      check(!rest("longRest", { options: { [mastery1]: "彎刀", [mastery2]: "彎刀" } }).ok && masteryValues() === "長弓/短劍", "拒絕兩格改選同一種武器");
      check(rest("longRest", { options: { [mastery1]: "短劍", [mastery2]: "長弓" } }).ok && masteryValues() === "短劍/長弓", "精通以改選後的組合核對，不限欄位順序");
      check(rest("shortRest", { options: { "ranger-hunters-prey": ["ranger-hunters-prey-colossus-slayer"],
        "ranger-defensive-tactics": ["ranger-defensive-tactics-escape-the-horde"] } }).ok, "short rest can replace hunter choices");
      check(document.getElementById("ranger-hunters-prey-colossus-slayer").checked
        && !document.getElementById("ranger-hunters-prey-horde-breaker").checked
        && document.getElementById("ranger-defensive-tactics-escape-the-horde").checked
        && !document.getElementById("ranger-defensive-tactics-multiattack-defense").checked, "hunter changes remain exclusive");
      const invalidHunter = JSON.stringify(collectStateObject());
      check(!rest("longRest", { options: { "ranger-defensive-tactics": ["ranger-defensive-tactics-escape-the-horde", "ranger-defensive-tactics-multiattack-defense"] } }).ok
        && JSON.stringify(collectStateObject()) === invalidHunter, "multiple hunter choices rejected atomically");
      const staleChoice = context().token;
      document.getElementById("ranger-defensive-tactics-escape-the-horde").checked = false;
      check(!TabletopMode.commitRest("longRest", {}, staleChoice).ok, "canonical choice changes invalidate open rest");
      prepare("ranger", 3);
      check(context().optionGroups.filter(group => !group.mastery).map(group => group.key).join() === "ranger-hunters-prey", "defensive tactics gated by level");
      prepare("rogue", 5);
      const roguePicks = ["rogue-weapon-mastery-pick-1", "rogue-weapon-mastery-pick-2"];
      const changeWeapons = (kind, a, b) => rest(kind, { options: { [roguePicks[0]]: a, [roguePicks[1]]: b } }).ok;
      const rogueWeapons = () => roguePicks.map(id => document.getElementById(id).value).join("/");
      check(context().optionGroups.filter(group => group.mastery && group.when === "longRest").length === 2, "盜賊有兩格長休武器精通");
      check(changeWeapons("longRest", "匕首", "短弓") && rogueWeapons() === "匕首/短弓", "可選兩種熟練武器");
      check(!changeWeapons("shortRest", "彎刀", "短劍") && !changeWeapons("longRest", "彎刀", "長劍")
        && rogueWeapons() === "匕首/短弓", "短休或不熟練的武器不能換，兩格均保留");
      check(changeWeapons("longRest", "彎刀", "短劍") && rogueWeapons() === "彎刀/短劍", "長休可同時更換兩種武器精通");
      prepare("fighter", 8, "elf"); field("elf-lineage", "high_elf");
      const oldCantrip = document.getElementById("high-elf-cantrip").value;
      check(!rest("shortRest", { options: { "high-elf-cantrip": "mage-hand" } }).ok
        && document.getElementById("high-elf-cantrip").value === oldCantrip, "high elf cantrip requires long rest");
      check(rest("longRest", { options: { "high-elf-cantrip": "mage-hand" } }).ok
        && document.getElementById("high-elf-cantrip").value === "mage-hand", "high elf cantrip replaced on long rest");
      check(SpellManagement.getEntries({ availableOnly: true }).some(entry => entry.spellId === "mage-hand"), "high elf spell source synchronizes");
      const elfSaved = JSON.parse(JSON.stringify(collectStateObject()));
      const elfShare = collectShareState();
      field("high-elf-cantrip", "prestidigitation"); applyStateObject(elfSaved);
      check(document.getElementById("high-elf-cantrip").value === "mage-hand", "JSON retains rest choice");
      field("high-elf-cantrip", "prestidigitation"); applyStateObject(elfShare);
      check(document.getElementById("high-elf-cantrip").value === "mage-hand", "share retains rest choice");
      field("elf-lineage", "wood_elf");
      check(context().optionGroups.every(group => group.mastery) && !rest("longRest", { options: { "high-elf-cantrip": "mage-hand" } }).ok, "high elf option restricted to lineage");
      prepare("druid"); field("druid-land", "arid");
      check(context().optionGroups.some(group => group.key === "druid-land" && group.when === "longRest"
        && group.hint === "可以換一種地貌，結社法術會跟著改變。" && group.choices.length >= 4), "terrain reminder accompanies the long rest selector");
      check(!rest("shortRest", { options: { "druid-land": "polar" } }).ok, "land change requires long rest");
      check(rest("longRest", { options: { "druid-land": "polar" } }).ok
        && document.getElementById("druid-land").value === "polar", "land changes on long rest");
      check(!rest("longRest", { options: { "druid-land": "invalid" } }).ok, "unknown select option rejected");
      prepare("fighter");
      TabletopMode.applyState({ activeConditions: ["unconscious", "poisoned"], exhaustionLevel: 1 });
      const conditions = JSON.stringify(state().activeConditions);
      check(TabletopMode.spendHitDice({ manualHealing: 1, preserveConditions: true }).ok
        && JSON.stringify(state().activeConditions) === conditions, "rest hit dice leave conditions to player at zero HP");
      field("hp", 0);
      const conditionsAtZero = JSON.stringify(state().activeConditions);
      check(rest("longRest").ok && context().hp === context().maximumHp, "long rest has no initial HP restriction");
      check(JSON.stringify(state().activeConditions) === conditionsAtZero && state().exhaustionLevel === 0, "long rest only changes exhaustion among conditions");
      // 遊俠 10 級「不知疲倦」：短休力竭減 1（內容檔的 exhaustionRecovery）；9 級與其他職業的短休不動力竭。
      for (const [className, level, expected] of [["ranger", 10, 1], ["ranger", 9, 2], ["fighter", 10, 2]]) {
        prepare(className, level);
        TabletopMode.applyState({ exhaustionLevel: 2 });
        check(context().shortRestExhaustion === (expected === 1 ? 1 : 0), `${className} ${level}: short rest exhaustion recovery`);
        check(rest("shortRest").ok && state().exhaustionLevel === expected, `${className} ${level}: exhaustion after a short rest`);
      }
      prepare("ranger", 10);
      TabletopMode.applyState({ exhaustionLevel: 0 });
      check(rest("shortRest").ok && state().exhaustionLevel === 0, "exhaustion never drops below zero");
      // 職業能力的傷害抗性（內容檔的 resistances）：自然守護依地貌、邪魔淬體依勾選，列進跑團總覽的「抗性」。
      const overviewText = () => { TabletopMode.setMode("tabletop"); TabletopMode.refresh(); const text = document.getElementById("tabletop-overview-rule-summary")?.textContent || ""; TabletopMode.setMode("sheet"); return text; };
      // 跑團總覽的抗性合成一行（「抗性：毒素、冷凍，傷害減半。」，4a-0 起，規劃 21.12）：拆出每一種傷害類型。
      const overviewResistances = () => Array.from(overviewText().matchAll(/抗性：\s*([^，\n]*)，傷害減半。/gu), match => match[1].split("、")).flat();
      prepare("druid", 10); field("druid-land", "polar");
      check(JSON.stringify(getClassResistances("druid", 10)) === JSON.stringify(["cold"]), "Nature's Ward resists the terrain's damage type");
      field("druid-land", "tropical");
      check(JSON.stringify(getClassResistances("druid", 10)) === JSON.stringify(["poison"]), "changing terrain changes the resistance");
      check(getClassResistances("druid", 9).length === 0, "Nature's Ward starts at level 10");
      check(overviewResistances().includes("毒素"), "the tabletop overview lists the terrain resistance");
      prepare("warlock", 10);
      check(getClassResistances("warlock", 10).length === 0, "Fiendish Resilience needs a chosen type");
      field("warlock-fiendish-resilience-damage-type", "thunder");
      check(JSON.stringify(getClassResistances("warlock", 10)) === JSON.stringify(["thunder"]), "Fiendish Resilience resists the chosen type");
      check(overviewResistances().includes("雷鳴"), "the tabletop overview lists the chosen resistance");
      // 邪魔淬體是下拉選單，短休或長休都可改選（data-rest-change="either"）。
      check(context().optionGroups.some(group => group.key === "warlock-fiendish-resilience-damage-type" && group.when === "either" && group.choices.length === 13),
        "Fiendish Resilience is offered on rests");
      check(rest("shortRest", { options: { "warlock-fiendish-resilience-damage-type": "fire" } }).ok
        && document.getElementById("warlock-fiendish-resilience-damage-type").value === "fire"
        && JSON.stringify(getClassResistances("warlock", 10)) === JSON.stringify(["fire"]), "a short rest changes the Fiendish Resilience type");
      for (const [race, lineageId, lineage] of [
        ["dragonborn"], ["dwarf"], ["goliath", "goliath-ancestry", "cloud"], ["orc"], ["halfling"],
        ["elf", "elf-lineage", "drow"], ["elf", "elf-lineage", "high_elf"], ["elf", "elf-lineage", "wood_elf"],
        ["gnome", "gnome-lineage", "forest_gnome"], ["gnome", "gnome-lineage", "rock_gnome"],
        ["tiefling", "tiefling-legacy", "abyssal"], ["tiefling", "tiefling-legacy", "chthonic"], ["tiefling", "tiefling-legacy", "infernal"]
      ]) {
        prepare("fighter", 8, race);
        if (lineageId) field(lineageId, lineage);
        const specs = context().specs;
        specs.filter(spec => spec.target.type === "builtIn").forEach(spec => TabletopMode.setBuiltInResourceSpent(spec.key, spec.maximum, spec.maximum));
        const ids = specs.flatMap(spec => spec.target.ids || []);
        if (["elf", "tiefling"].includes(race)) check(ids.length === 2, `${race}/${lineage}: both free spell controls found`);
        if (race === "gnome" && lineage === "forest_gnome") check(ids.length === 3, "forest gnome proficiency free uses found");
        if (["dragonborn", "goliath"].includes(race)) check(ids.length === 3, `${race}: canonical proficiency checks found`);
        ids.forEach(id => { document.getElementById(id).checked = true; });
        document.getElementById("heroic-inspiration").checked = true;
        check(rest("shortRest").ok, `${race}/${lineage}: short`);
        check(ids.every(id => document.getElementById(id).checked), `${race}: daily checkboxes not reset on short`);
        if (race === "orc") check(TabletopMode.getBuiltInResourceSpent("orc-adrenaline-rush") === 0 && TabletopMode.getBuiltInResourceSpent("orc-relentless-endurance") === 1, "orc separate recovery");
        check(rest("longRest").ok && ids.every(id => !document.getElementById(id).checked), `${race}/${lineage}: long canonical recovery`);
        check(document.getElementById("heroic-inspiration").checked, "non-human keeps existing inspiration");
      }
      // 卸下艾恩石後第七格會隱藏，長休仍應恢復該來源的全部用量。
      const beforeStone = collectStateObject();
      for (const [race, choice] of [["dragonborn", "red_fire"], ["goliath", "stone"], ["gnome", "forest_gnome"]]) {
        const stone = { uid: "stone", quantity: 1, attuned: true, worn: true, magic: { id: "ioun-stone", kind: "mastery" } };
        applyStateObject({ class: "fighter", level: "17", con: "16", hp: "100", race, [getRaceRules(race).choice.id]: choice,
          __autoCalculatedChecks: true, __inventory: { version: 1, items: [stone] },
          __spellManagement: { version: 2, manual: false, entries: [] } });
        const boxes = () => context().specs.flatMap(spec => spec.target.ids || []).map(id => document.getElementById(id));
        check(boxes().length === 7, `${race}: extra proficiency use`);
        for (let i = 0; i < 7; i++) boxes()[i].click();
        Inventory.setWorn("stone", false);
        check(boxes().length === 6 && rest("shortRest").ok, `${race}: short rest without the stone`);
        Inventory.setWorn("stone", true);
        check(boxes().length === 7 && boxes().every(box => box.checked), `${race}: spent uses survive short rest`);
        Inventory.setWorn("stone", false);
        check(rest("longRest").ok, `${race}: long rest without the stone`);
        Inventory.setWorn("stone", true);
        check(boxes().length === 7 && boxes().every(box => !box.checked), `${race}: long rest restores the hidden use`);
      }
      applyStateObject(beforeStone);
      for (const [className, expected] of [["paladin", 2], ["ranger", 3], ["warlock", 1], ["fighter", 1]]) {
        prepare(className, 8, "halfling");
        if (className === "warlock") {
          const index = eldritchInvocations.findIndex(item => item.name === "深海饋贈");
          const control = document.getElementById(getInvocationCheckboxId(index));
          control.checked = true; control.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (className === "fighter") {
          manualFeat("魔法學徒", { class: "wizard", "level-1": "magic-missile" });
        }
        const ids = context().specs.filter(spec => spec.key.startsWith("free-")).flatMap(spec => spec.target.ids);
        check(ids.length === expected, `${className}: free cast source controls found`);
        ids.forEach(id => { document.getElementById(id).checked = true; });
        check(rest("shortRest").ok && ids.every(id => document.getElementById(id).checked), `${className}: free casts retained after short rest`);
        check(rest("longRest").ok && ids.every(id => !document.getElementById(id).checked), `${className}: free casts restored after long rest`);
        if (className === "fighter") automaticFeats();
      }
      for (const [className, key] of [["wizard", "wizard-arcane-recovery"], ["druid", "druid-natural-recovery-spell-slots"]]) {
        prepare(className); if (className === "druid") field("druid-land", "arid");
        spendSlots();
        const all = context().slots.flatMap(group => group.controls.map(control => control.id));
        const before = JSON.stringify(collectStateObject());
        check(!rest("shortRest", { recovery: { [key]: all } }).ok, "reject over-budget recovery");
        check(JSON.stringify(collectStateObject()) === before, "failed recovery is atomic");
        const chosen = context().slots.find(group => group.level === 2).controls[0].id;
        check(rest("shortRest", { recovery: { [key]: [chosen] } }).ok, "selected recovery succeeds");
        check(!document.getElementById(chosen).checked && TabletopMode.getBuiltInResourceSpent(key) === 1, "recovery consumes daily use");
        check(!rest("shortRest", { recovery: { [key]: [all[0]] } }).ok, "cannot reuse recovery before long rest");
        if (className === "druid") check(!document.getElementById("druid-natural-recovery-used").checked, "druid free cast independent");
      }
      prepare("sorcerer");
      TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 7, 8);
      check(rest("shortRest", { recovery: { "sorcerer-sorcerous-restoration": true } }).ok, "sorcerous restoration selected");
      check(TabletopMode.getBuiltInResourceSpent("sorcerer-sorcery-points") === 3, "restoration restores four points");
      check(TabletopMode.getBuiltInResourceSpent("sorcerer-sorcerous-restoration") === 1, "restoration daily use spent");
      // 魔力泉湧（4d-2，規劃 21.22）：生成表照內容檔；生成先補回用掉的格子，那一環全滿才記臨時的；施法、轉換先扣臨時的；
      // 超過上限照樣可以轉（多的作廢）；那一環沒有法術位列時臨時的不能用；長休清掉、短休不動；讀檔照規則修正。
      prepare("sorcerer", 7);
      const fom = () => TabletopMode.getFontOfMagicContext();
      const slotBox = (level, index) => document.getElementById(`spellslot${level}-${index}`);
      check(fom().available && fom().maximum === 7 && fom().remaining === 7 && fom().maxCreateLevel === 5, "font of magic: 7 points at level 7");
      check(JSON.stringify(fom().toSlots.map(row => [row.level, row.cost, row.minLevel])) === "[[1,2,2],[2,3,3],[3,5,5],[4,6,7],[5,7,9]]", "font of magic: slot table from the class content");
      TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 3, 7);
      const toPoints = TabletopMode.convertSpellSlotToPoints(1);
      check(toPoints.ok && toPoints.after === 5 && !toPoints.wasted && slotBox(1, 1).checked && fom().remaining === 5, "font of magic: a first-level slot becomes 1 point");
      const overflow = TabletopMode.convertSpellSlotToPoints(4);
      check(overflow.ok && overflow.after === 7 && overflow.wasted === 2 && slotBox(4, 1).checked, "font of magic: converting past the maximum wastes the rest");
      check(!TabletopMode.convertSpellSlotToPoints(4).ok && fom().remaining === 7, "font of magic: a used-up ring cannot convert");
      const createdTwo = TabletopMode.createSpellSlotFromPoints(2);
      check(createdTwo.ok && !createdTwo.filled && fom().remaining === 4 && JSON.stringify(state().createdSpellSlots) === '{"2":{"count":1,"used":0}}', "font of magic: a full ring gets a temporary slot");
      const filled = TabletopMode.createSpellSlotFromPoints(1);
      check(filled.ok && filled.filled && !slotBox(1, 1).checked && fom().remaining === 2 && !state().createdSpellSlots["1"], "font of magic: a ring with used slots gets one back");
      const tooHigh = TabletopMode.createSpellSlotFromPoints(5), tooPoor = TabletopMode.createSpellSlotFromPoints(3);
      check(!tooHigh.ok && tooHigh.reason === "術士 9 級起才能生成五環法術位。" && !tooPoor.ok && tooPoor.reason === "術法點不夠（要 5 點，剩 2 點）。"
        && !TabletopMode.createSpellSlotFromPoints(6).ok && fom().remaining === 2, "font of magic: level, points and the fifth-level cap are checked");
      const castEntry = { customSpell: { level: 2, ritual: false } };
      const castSlot = TabletopMode.getSpellCastOptions(castEntry).slots.find(slot => slot.level === 2);
      check(castSlot.resourceId === "created-slot:2" && castSlot.available === 4, "font of magic: casting offers the temporary slot first");
      check(TabletopMode.commitSpellCastResource(castEntry, { method: "slot", slotLevel: 2, resourceId: castSlot.resourceId }).ok
        && JSON.stringify(state().createdSpellSlots) === '{"2":{"count":1,"used":1}}' && !slotBox(2, 1).checked, "font of magic: casting uses the temporary slot");
      check(TabletopMode.convertSpellSlotToPoints(2).ok && slotBox(2, 1).checked, "font of magic: with the temporary slot used, conversion takes a normal slot");
      check(TabletopMode.setCreatedSpellSlotUsed(2, 0) && state().createdSpellSlots["2"].used === 0, "font of magic: the temporary slot can be unticked");
      check(rest("shortRest").ok && state().createdSpellSlots["2"].count === 1, "font of magic: short rest keeps temporary slots");
      check(TabletopMode.getCreatedSpellSlots().length === 1, "font of magic: temporary slots listed for the long rest");
      check(rest("longRest").ok && !Object.hasOwn(state(), "createdSpellSlots"), "font of magic: long rest clears temporary slots");
      TabletopMode.applyState({ createdSpellSlots: { "3": { count: 2, used: 5 }, "6": { count: 1, used: 0 }, "x": 1, "2": { count: 0, used: 0 } } });
      check(JSON.stringify(state().createdSpellSlots) === '{"3":{"count":2,"used":2}}', "font of magic: loading keeps only valid temporary slots");
      field("level", 4);
      check(!TabletopMode.getCanonicalSpellSlotGroups().some(group => group.level === 3) && !TabletopMode.setCreatedSpellSlotUsed(3, 1)
        && !TabletopMode.getSpellCastOptions({ customSpell: { level: 3, ritual: false } }).slots.some(slot => slot.level === 3) && state().createdSpellSlots["3"].count === 2,
      "font of magic: without that ring the temporary slots stay hidden until the long rest");
      field("level", 1);
      check(!fom().available, "font of magic: not before sorcerer level 2");
      const stale = context().token;
      field("hp", 2);
      const unchanged = JSON.stringify(collectStateObject());
      check(!TabletopMode.commitRest("longRest", {}, stale).ok && JSON.stringify(collectStateObject()) === unchanged, "stale rest rejected without mutations");

      prepare("druid"); field("druid-land", "arid"); field("hp", 20);
      TabletopMode.applyState({ temporaryHp: 12, exhaustionLevel: 3, activeConditions: ["poisoned"], concentrationSpellId: "entangle",
        druid: { knownForms: ["wolf"], formKey: "wolf", companion: true, beastUsed: ["octopus:ink"] },
        customResources: [{ id: "custom-test", label: "手動", current: 1, max: 5, recoveryNote: "長休全回" }] });
      document.getElementById("druid-natural-recovery-used").checked = true;
      const stateBefore = state();
      check(stateBefore.druid.formKey === "wolf" && stateBefore.concentrationSpellId === "entangle", "druid rest starts in active form with concentration");
      check(rest("shortRest").ok && state().concentrationSpellId === "entangle", "short rest retains concentration");
      check(state().druid.beastUsed[0] === "octopus:ink", "short rest retains daily beast tracking");
      check(rest("longRest").ok, "druid long rest");
      check(!state().druid.formKey && !state().druid.companion, "long rest ends form and companion");
      check(state().druid.knownForms[0] === "wolf" && !state().druid.beastUsed.length, "long rest retains known forms and restores daily beast abilities");
      check(state().temporaryHp === 0 && state().exhaustionLevel === 2, "temporary HP cleared and exhaustion reduced once");
      check(state().concentrationSpellId === "" && JSON.stringify(state().activeConditions) === JSON.stringify(stateBefore.activeConditions), "long rest ends concentration and retains conditions");
      check(state().customResources[0].current === 1 && !document.getElementById("druid-natural-recovery-used").checked, "custom note not parsed; canonical free use restored");
      check(document.getElementById("druid-land").value === "arid", "land selection retained");
      const savedRest = JSON.parse(JSON.stringify(collectStateObject()));
      const share = collectShareState();
      check(!share.builtInResourceUsage && !share.temporaryHp && !share.druid.formKey, "share retains existing combat-state omission policy");
      TabletopMode.applyState({ temporaryHp: 90, exhaustionLevel: 5 });
      applyStateObject(savedRest);
      check(state().temporaryHp === 0 && state().exhaustionLevel === 2 && !state().druid.companion && !state().concentrationSpellId, "JSON restores rested state");

      prepare("fighter", 8, "orc"); manualFeat("最佳旅伴");
      TabletopMode.applyState({ temporaryHp: 20 });
      check(rest("shortRest").ok && state().temporaryHp === 20, "unselected companion keeps short-rest temporary HP");
      check(rest("shortRest", { companion: { ability: "wis", amount: 11 } }).ok && state().temporaryHp === 11, "companion replaces instead of stacking");
      check(rest("longRest", { companion: { ability: "cha", amount: 12 } }).ok && state().temporaryHp === 12, "companion applies after long-rest clear");
      const captured = JSON.stringify(collectStateObject());
      check(!rest("longRest", { companion: { ability: "str", amount: 9 } }).ok && JSON.stringify(collectStateObject()) === captured, "invalid companion is atomic");
      manualFeat("警覺");
      check(!rest("shortRest", { companion: { ability: "wis", amount: 11 } }).ok, "companion requires selected feat");
      field("hp", 0); field("lifedicen", 2);
      const first = TabletopMode.spendHitDice({ manualHealing: 1 });
      check(first.ok && context().hp === 1 && context().hitDice === 1, "one die at a time, no starting HP restriction");
      check(TabletopMode.spendHitDice({ manualHealing: 999 }).ok && context().hp === context().maximumHp && context().hitDice === 0, "healing capped at maximum");
      check(!TabletopMode.spendHitDice({ manualHealing: 3 }).ok, "full HP or no dice does not consume more");
      const originalRoller = window.DiceRoller;
      let rolls = 0;
      window.DiceRoller = { isEnabled: () => true, rollExpression: () => { rolls++; return { total: -3, expression: "1d10-4" }; } };
      field("hp", 1); field("lifedicen", 3);
      check(TabletopMode.spendHitDice().ok && context().hp === 2 && context().hitDice === 2 && rolls === 1, "minimum one HP and exactly one roll");
      window.DiceRoller = originalRoller;
      const toggle = document.getElementById("dice-system-toggle");
      toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true }));
      field("hp", context().maximumHp - 1); field("lifedicen", 3);
      check(!TabletopMode.spendHitDice().ok && context().hitDice === 3, "ordinary hit dice retain disabled gate");
      check(TabletopMode.spendHitDice({ count: 3, forceRoll: true }).spent === 1
        && context().hp === context().maximumHp && context().hitDice === 2, "forced batch stops immediately at full HP");
      check(!DiceRoller.isEnabled(), "forced rest roll leaves dice toggle off");
      field("hp", 1); field("lifedicen", 2);
      check(TabletopMode.spendHitDice({ count: 8, forceRoll: true }).spent === 2
        && context().hitDice === 0, "forced batch stops at remaining dice");
      // 兼職（C4）：每個職業各自的生命骰（__hitDiceUsed），#lifedicen 是剩餘合計的鏡像；指定職業只擲那一種，
      // 沒指定時從大的骰子開始（同種照職業順序）；長休全部回滿；擲骰歷史與結果標出職業與骰子。
      prepare("fighter", 5);
      setCharacterMulticlassState({ enabled: true, classes: [{ classId: "wizard", level: 3 }, { classId: "", level: 1 }] });
      syncHitDiceCountToLevel({ preserveCurrent: true });
      const dice = () => getCharacterHitDice().map(item => `${item.classId}:${item.die}:${item.remaining}/${item.level}`).join(" ");
      check(dice() === "fighter:10:5/5 wizard:6:3/3" && document.getElementById("lifedicen").value === "8", "multiclass hit dice per class, pending class has none, mirror is the total");
      check(document.getElementById("lifedicen").hidden && !document.getElementById("hit-dice-button").hidden
        && document.getElementById("hit-dice-button").textContent === "8／8", "sheet shows the hit dice button instead of the dropdown");
      check(setCharacterHitDiceRemaining("fighter", 2) && dice() === "fighter:10:2/5 wizard:6:3/3" && getCharacterHitDiceUsed("fighter") === 3
        && document.getElementById("lifedicen").value === "5", "setting one class rewrites only its usage and the mirror");
      const rollLabels = [];
      window.DiceRoller = { isEnabled: () => true, rollExpression: (expression, options) => { rollLabels.push(`${options.label}|${expression}`); return { total: 1, expression }; } };
      field("hp", 1);
      const wizardRoll = TabletopMode.spendHitDice({ classId: "wizard" });
      check(wizardRoll.ok && dice() === "fighter:10:2/5 wizard:6:2/3" && rollLabels[0] === "生命骰（法師 D6）|1d6+2"
        && wizardRoll.records[0].startsWith("法師 D6：") && wizardRoll.spentByClass[0].classId === "wizard", "a chosen class spends only its own die");
      const batch = TabletopMode.spendHitDice({ count: 4 });
      check(batch.ok && batch.spent === 4 && dice() === "fighter:10:0/5 wizard:6:0/3" && rollLabels.slice(1).join() === "生命骰（戰士 D10）|1d10+2,生命骰（戰士 D10）|1d10+2,生命骰（法師 D6）|1d6+2,生命骰（法師 D6）|1d6+2"
        && document.getElementById("lifedicen").value === "0", "without a class the biggest dice go first");
      check(!TabletopMode.spendHitDice({ classId: "fighter" }).ok && TabletopMode.spendHitDice({ classId: "fighter" }).reason === "戰士的生命骰已用盡。", "an empty class says which class ran out");
      window.DiceRoller = originalRoller;
      check(rest("longRest").ok && dice() === "fighter:10:5/5 wizard:6:3/3" && document.getElementById("lifedicen").value === "8"
        && !Object.keys(collectStateObject().__hitDiceUsed).length, "long rest restores every class");
      const previousLibrary = UserContent.getExportState();
      const work = restOptionLibrary().subclasses[0];
      work.workState = { label: "養息", keepOnLongRest: true,
        grants: { acFinal: 9, skills: ["求生"], expertise: ["察覺"], hitDieHealingBonus: 3, hitDieMaximum: true } };
      const id = "ws:" + work.id;
      check((await UserContent.replaceLibrary({ version: UserContent.VERSION, subclasses: [work] })).ok, "standalone state accepted");
      const skill = () => getSkillTotals(undefined, TabletopMode.getEffectSources()).get("察覺");
      const skillBefore = skill();
      check(TabletopMode.startState(id).ok && skill() === skillBefore + getProficiencyBonus() * 2, "temporary expertise enters the current skill calculation");
      const effects = TabletopMode.getEffectSources();
      check(calculateArmorClass({ hasArmor: true, hasShield: true, magicBonus: 9, effectAcFinal: getActiveEffectAcFinal(effects) }) === 9,
        "final AC supersedes every armor contribution");
      const shared = collectShareState();
      check(!shared.__userContent?.subclasses?.some(entry => entry.id === work.id) && !shared.activeStates,
        "live combat state and works used only to apply that state stay on the character");
      field("hp", 1);
      const maxWizard = TabletopMode.spendHitDice({ classId: "wizard" });
      const maxFighter = TabletopMode.spendHitDice({ classId: "fighter" });
      check(maxWizard.hp === 12 && maxFighter.hp === 27, "maximized D6 and D10 each add constitution and three HP");
      check(TabletopMode.spendHitDice({ classId: "wizard", manualHealing: 1 }).hp === 28, "manual healing is the final amount");
      check(rest("longRest").ok && TabletopMode.isStateActive(id), "long rest keeps an opted-in state");
      check(TabletopMode.endState(id).ok && skill() === skillBefore, "ending state restores original rank");
      const bonusGrant = { ...work, workState: { label: "養息", grants: { hitDieHealingBonus: 999 } } };
      check((await UserContent.replaceLibrary({ version: UserContent.VERSION, subclasses: [bonusGrant] })).ok && TabletopMode.startState(id).ok,
        "bonus-only healing can be granted independently");
      const expression = TabletopMode.getHitDiceContext().entries.find(entry => entry.classId === "wizard").expression;
      check(expression === "1d6+2+999" && DiceRoller.canRollExpression(expression), "large additive bonuses remain valid dice expressions");
      check(rest("longRest").ok && !TabletopMode.isStateActive(id), "work states expire at long rest by default");
      await UserContent.replaceLibrary(previousLibrary || { version: UserContent.VERSION });
      setCharacterHitDiceRemaining("wizard", 1);
      const savedMulticlass = JSON.parse(JSON.stringify(collectStateObject()));
      check(savedMulticlass.__hitDiceUsed.wizard === 2 && savedMulticlass.lifedicen === "6", "autosave and JSON carry the usage and the mirror");
      setCharacterHitDiceRemaining("wizard", 3);
      applyStateObject({ ...savedMulticlass, lifedicen: "8" });
      check(dice() === "fighter:10:5/5 wizard:6:1/3" && document.getElementById("lifedicen").value === "6", "loading recomputes the mirror from the usage");
      field("class", "rogue");
      check(dice() === "rogue:8:5/5 wizard:6:1/3" && !Object.hasOwn(collectStateObject().__hitDiceUsed, "fighter"), "changing the starting class drops its usage");
      setCharacterMulticlassState({ enabled: true, classes: [] });
      setCharacterMulticlassState(null);
      syncHitDiceCountToLevel({ preserveCurrent: true });
      check(!document.getElementById("lifedicen").hidden && document.getElementById("hit-dice-button").hidden, "closing multiclass shows the dropdown again");
      // 魔法物品的次數池：短休恢復 shortRest 的池，長休也恢復 longRest 的池；黎明與不恢復的池不動，滿的池不記進存檔。
      prepare("fighter");
      Inventory.restore({ version: 1, items: [
        { uid: "staff", itemId: "長棍", quantity: 1, magic: { id: "quarterstaff-of-the-acrobat" }, attuned: true, charges: { deflect: 0 } },
        { uid: "boots", quantity: 1, magic: { id: "boots-of-speed" }, attuned: true, worn: true, charges: { minutes: 3 } },
        { uid: "wand", quantity: 1, magic: { id: "wand-of-fireballs" }, charges: { charges: 2 } },
        { uid: "glue", quantity: 1, magic: { id: "sovereign-glue" }, charges: { ounces: 1 } }
      ] });
      const left = (uid, pool) => Inventory.getCharges(Inventory.getEntry(uid)).find(item => item.id === pool).left;
      const shortItems = rest("shortRest");
      check(shortItems.ok && left("staff", "deflect") === 1 && left("boots", "minutes") === 3 && left("wand", "charges") === 2, "short rest recovers only short-rest item pools");
      check(shortItems.itemCharges.map(item => item.label).join() === "特技師長棍", "short rest reports the recovered item");
      check(!Inventory.getEntry("staff").charges && Inventory.getEntry("boots").charges.minutes === 3, "full pools are not saved");
      const longItems = rest("longRest");
      check(longItems.ok && left("boots", "minutes") === 10 && left("wand", "charges") === 2 && left("glue", "ounces") === 1, "long rest recovers long-rest pools; dawn and no-recovery pools unchanged");
      check(longItems.itemCharges.map(item => item.label).join() === "速度之靴" && rest("longRest").itemCharges.length === 0, "rests report only pools that changed");
      // 第 6c 步：自訂物品的次數池照內建：短休只恢復「短休或長休」的池，長休也恢復「長休」的池（固定恢復量只補那麼多），黎明的池等玩家按。
      await UserContent.replaceLibrary({ version: 1, feats: [], items: [
        { id: "user-item-rest6c01", kind: "wondrous", name: "長休護符", rarity: "common", use: "carried", pool: { label: "充能", max: 5, recover: "longRest", amount: 2 } },
        { id: "user-item-rest6c02", kind: "wondrous", name: "短休戒指", rarity: "common", use: "carried", pool: { label: "次數", max: 3, recover: "shortRest" } },
        { id: "user-item-rest6c03", kind: "wondrous", name: "黎明短杖", rarity: "common", use: "carried", pool: { label: "充能", max: 7, recover: "dawn", amount: "1d6 + 1" } }
      ] });
      Inventory.restore({ version: 1, items: [
        { uid: "amulet", quantity: 1, magic: { id: "user-item-rest6c01" }, charges: { charges: 0 } },
        { uid: "ring", quantity: 1, magic: { id: "user-item-rest6c02" }, charges: { charges: 0 } },
        { uid: "rod", quantity: 1, magic: { id: "user-item-rest6c03" }, charges: { charges: 1 } }
      ] });
      const userShort = rest("shortRest");
      check(userShort.ok && left("amulet", "charges") === 0 && left("ring", "charges") === 3 && left("rod", "charges") === 1
        && userShort.itemCharges.map(item => item.label).join() === "短休戒指", "custom item pools: a short rest recovers only the short-rest pool");
      const userLong = rest("longRest");
      check(userLong.ok && left("amulet", "charges") === 2 && left("rod", "charges") === 1 && userLong.itemCharges.map(item => item.label).join() === "長休護符",
        "custom item pools: a long rest adds the fixed amount; the dawn pool waits for the button");
      Inventory.restore({ version: 1, items: [] });
      await UserContent.replaceLibrary({ version: 1, feats: [] });
      window.restTestField = field;
      window.restTestManualFeat = manualFeat;
      return checks;
    });
    console.log(`Rest mechanics: ${count} assertions passed.`);

    const dialog = page.getByRole("dialog");
    await page.evaluate(() => {
      const original = AppDialog;
      window.restCompletionNotices = [];
      window.AppDialog = { ...original, notify(message, options) {
        if (message === "短休完成。") restCompletionNotices.push({ dialogOpen: Boolean(document.querySelector(".app-dialog")) });
        return original.notify(message, options);
      } };
    });
    await page.evaluate(() => SpellManagement.withRestoreBatch(() => {
      restTestField("class", "ranger"); restTestField("level", 7); restTestField("race", "human");
      document.getElementById("ranger-defensive-tactics-multiattack-defense").checked = true;
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources");
    }));
    await page.locator("#tabletop-resource-tab-rest").click();
    const resourceRoot = page.locator("#tabletop-rest-resources");
    const hitDiceArea = resourceRoot.locator('[data-resource-key="hit-dice"] > .tabletop-action-resource-control');
    await hitDiceArea.waitFor();
    assert.deepEqual(await hitDiceArea.locator("button").allTextContents(), ["連續回血", "用 1 顆回血"]);
    const originalSize = page.viewportSize();
    await page.mouse.move(0, 0);
    for (const width of [720, 320]) {
      await page.setViewportSize({ width, height: 740 });
      const [area] = await stableRects(hitDiceArea);
      const [batch, single] = await stableRects(hitDiceArea, "button");
      assert.ok(batch.height >= 44 && single.height >= 46 && batch.y + batch.height <= single.y,
        `${width}：連續回血在單顆操作之前，觸控區不重疊`);
      assert.ok(Math.abs(single.x + single.width - area.x - area.width) < 1
        && Math.abs(single.y + single.height - area.y - area.height) < 1, `${width}：單顆回血固定右下`);
      if (width === 320) assert.ok(Math.abs(single.width - area.width) < 1, "手機版單顆回血滿寬");
    }
    await page.setViewportSize(originalSize);
    const help = resourceRoot.getByRole("button", { name: "英雄激勵規則說明" });
    const mirror = resourceRoot.locator(".tabletop-resource-inline-checks input[type=checkbox]");
    await help.waitFor({ state: "visible" });
    assert.equal(await help.count(), 1, "heroic inspiration help is next to its checkbox");
    assert.equal(await resourceRoot.getByText("短休時可消耗生命骰恢復 HP，長休後數量回滿。", { exact: true }).count(), 1, "hit dice uses the current short explanation");
    const wasChecked = await mirror.isChecked();
    await help.click();
    const reference = page.locator("#skillPopup");
    assert.equal(await reference.isVisible(), true, "heroic inspiration help opens the shared rules tooltip");
    assert.match(await reference.innerText(), /重新擲出自己剛擲過的一顆骰子/);
    assert.match(await reference.innerText(), /如果你在遊戲中表現精采/);
    assert.equal(await reference.locator("p.skill-popup-paragraph").count(), 2, "help preserves the two paragraphs");
    assert.equal(await mirror.isChecked(), wasChecked, "help click does not toggle inspiration");
    await page.keyboard.press("Escape");
    assert.equal(await reference.isVisible(), false, "Escape closes the inspiration tooltip");
    await mirror.setChecked(!wasChecked);
    assert.equal(await page.locator("#heroic-inspiration").isChecked(), !wasChecked, "inspiration checkbox remains synced");
    await mirror.setChecked(wasChecked);
    await page.evaluate(() => Inventory.restore({ version: 1, items: [
      { uid: "staff", itemId: "長棍", quantity: 1, magic: { id: "quarterstaff-of-the-acrobat" }, attuned: true, charges: { deflect: 0 } },
      { uid: "boots", quantity: 1, magic: { id: "boots-of-speed" }, attuned: true, worn: true, charges: { minutes: 3 } }
    ] }));
    await page.locator('[data-rest="shortRest"]').click();
    assert.doesNotMatch(await dialog.innerText(), /斬殺者與破陣者之間改選|衝出重圍與多重防禦之間改選/u);
    assert.equal(await dialog.getByLabel("遊俠武器精通 1").count(), 0);
    for (const name of ["斬殺者", "破陣者", "衝出重圍", "多重防禦"]) {
      assert.equal(await dialog.getByLabel(name, { exact: true }).count(), 1, "each hunter option remains available");
    }
    assert.equal(await dialog.locator(".tabletop-rest-summary li", { hasText: "魔法物品" }).textContent(), "魔法物品：特技師長棍的次數恢復。", "short rest lists only items with short-rest pools that are not full");
    await dialog.getByLabel("衝出重圍", { exact: true }).check();
    assert.equal(await dialog.getByLabel("多重防禦", { exact: true }).isChecked(), false, "modal choices stay exclusive");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => Inventory.getEntry("staff").charges.deflect), 0, "cancelled rest keeps item charges");
    await page.evaluate(() => Inventory.restore({ version: 1, items: [] }));
    assert.equal(await page.locator("#ranger-defensive-tactics-multiattack-defense").isChecked(), true, "cancel keeps canonical hunter selection");
    assert.equal(await page.evaluate(() => restCompletionNotices.length), 0, "cancel does not report short-rest completion");
    await page.locator('[data-rest="shortRest"]').click();
    await dialog.getByLabel("衝出重圍", { exact: true }).check();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    await page.getByRole("heading", { name: "短休：生命骰", exact: true }).waitFor();
    assert.equal(await page.locator("#ranger-defensive-tactics-escape-the-horde").isChecked(), true);
    assert.equal(await page.evaluate(() => restCompletionNotices.length), 0, "completion toast waits while hit-dice dialog is open");
    await dialog.getByRole("button", { name: "結束", exact: true }).click();
    await page.waitForFunction(() => restCompletionNotices.length === 1);
    assert.equal(await page.evaluate(() => restCompletionNotices[0].dialogOpen), false, "finish shows completion only after closing");
    const mastery = dialog.getByLabel("遊俠武器精通 1");
    const oldMastery = await page.inputValue("#ranger-weapon-mastery-pick-1");
    await page.locator('[data-rest="longRest"]').click();
    await mastery.selectOption("彎刀");
    assert.equal(await dialog.getByLabel("遊俠武器精通 2").locator('option[value="彎刀"]').isDisabled(), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.inputValue("#ranger-weapon-mastery-pick-1"), oldMastery, "取消長休保留原精通");
    await page.locator('[data-rest="longRest"]').click();
    await mastery.selectOption("彎刀");
    await dialog.getByLabel("遊俠武器精通 2").selectOption("長劍");
    await dialog.getByLabel("多重防禦", { exact: true }).check();
    await dialog.getByRole("button", { name: "完成長休", exact: true }).click();
    assert.equal(await page.locator("#ranger-defensive-tactics-multiattack-defense").isChecked(), true, "long rest also replaces hunter selection");
    assert.deepEqual(await page.evaluate(() => [...getSelectedWeaponMasteries()]), ["彎刀", "長劍"]);
    await page.getByText("完成長休，獲得英雄激勵。", { exact: true }).waitFor();
    await page.locator('[data-rest="shortRest"]').click();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    await page.getByRole("heading", { name: "短休：生命骰", exact: true }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "擲骰", exact: true }).isDisabled(), true, "full HP prevents spending dice");
    assert.equal(await dialog.getByRole("button", { name: "結束", exact: true }).evaluate(el => el === document.activeElement), true, "finished healing focuses exit");
    assert.equal(await page.evaluate(() => restCompletionNotices.length), 1, "no new completion toast inside full-HP dialog");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => restCompletionNotices.length === 2);
    assert.equal(await page.evaluate(() => restCompletionNotices[1].dialogOpen), false, "Escape shows completion only after closing");
    await page.locator('[data-rest="shortRest"]').click();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    await page.getByRole("heading", { name: "短休：生命骰", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => restCompletionNotices.length), 2, "completion still waits before header close");
    await dialog.getByRole("button", { name: "關閉訊息", exact: true }).click();
    await page.waitForFunction(() => restCompletionNotices.length === 3);
    assert.equal(await page.evaluate(() => restCompletionNotices[2].dialogOpen), false, "header close shows completion only after closing");
    await page.evaluate(() => SpellManagement.withRestoreBatch(() => {
      restTestField("class", "wizard"); restTestField("level", 8); restTestField("race", "elf"); restTestField("elf-lineage", "high_elf");
      restTestManualFeat("最佳旅伴"); restTestField("hp", 2); restTestField("lifedicen", 3);
      TabletopMode.applyState({ exhaustionLevel: 2, temporaryHp: 9, concentrationSpellId: "entangle" });
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources");
      TabletopMode.getCanonicalSpellSlotGroups().forEach(group => group.controls.forEach(control => { document.getElementById(control.id).checked = true; }));
    }));
    const beforeCancel = await page.evaluate(() => JSON.stringify(collectStateObject()));
    await page.locator('[data-rest="longRest"]').click();
    assert.match(await dialog.innerText(), /傳思 4 小時/);
    assert.match(await dialog.innerText(), /16 小時/);
    await dialog.getByLabel("高等精靈戲法", { exact: true }).selectOption("mage-hand");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), beforeCancel, "cancel leaves state untouched");
    assert.equal(await page.locator('[data-rest="longRest"]').evaluate(el => el === document.activeElement), true, "focus returns after cancel");
    await page.locator('[data-rest="shortRest"]').click();
    assert.equal(await dialog.getByLabel("高等精靈戲法", { exact: true }).count(), 0, "long rest choices absent in short rest");
    await dialog.getByLabel("套用最佳旅伴").check();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    assert.match(await dialog.locator("#tabletop-rest-error").innerText(), /請選擇屬性/);
    await dialog.getByLabel("此專長提升的屬性").selectOption("wis");
    assert.match(await dialog.innerText(), /妙語如珠：你和最多 5 名一同休息的隊友各獲得 11 點臨時 HP/u);
    await dialog.getByLabel("2 環，第 1 格", { exact: true }).check();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    await page.getByRole("heading", { name: "短休：生命骰", exact: true }).waitFor();
    assert.match(await dialog.innerText(), /最大 HP[\s\S]*目前 HP[\s\S]*剩餘生命骰/);
    assert.equal(await page.evaluate(() => DiceRoller.isEnabled()), false);
    await dialog.evaluate(el => { window.restHitDiceDialog = el; });
    await dialog.getByRole("button", { name: "擲骰", exact: true }).click();
    await dialog.locator("#tabletop-rest-hit-dice-result").waitFor();
    assert.equal(await dialog.evaluate(el => el === window.restHitDiceDialog), true, "roll updates the same dialog");
    assert.match(await dialog.locator("#tabletop-rest-hit-dice-result").innerText(), /\d+ \+ 2 = \d+；恢復.*HP/);
    const healedHp = await page.locator("#hp").inputValue();
    assert(Number(healedHp) > 2, "real dice heal while dice feature is disabled");
    assert.equal(await page.locator("#lifedicen").inputValue(), "2");
    assert.equal(await page.evaluate(() => DiceRoller.isEnabled()), false);
    assert.equal(await dialog.locator("#tabletop-rest-hit-dice-result p").last().innerText(), "已消耗 1 顆生命骰，剩餘 2 顆。");
    await dialog.getByRole("button", { name: "結束", exact: true }).click();
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("wizard-arcane-recovery")), 1);
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 11);
    // Wait for the existing autosave rather than forcing a save in the test.
    await page.waitForFunction(hp => JSON.parse(getStoredCharacterAutosave() || "{}").hp === hp, healedHp);
    await reloadAsOwner(page);
    await page.waitForFunction(() => window.TabletopMode?.getBuiltInResourceSpent("wizard-arcane-recovery") === 1);
    assert.equal(await page.locator("#lifedicen").inputValue(), "2", "rest dice survive autosave");
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 11, "companion survives autosave");
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "entangle", "short-rest concentration survives autosave");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources"); });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator("#tabletop-resource-tab-rest").click();
    await page.locator('[data-rest="longRest"]').click();
    await dialog.getByLabel("高等精靈戲法", { exact: true }).selectOption("mage-hand");
    await dialog.getByLabel("套用最佳旅伴").check();
    await dialog.getByLabel("此專長提升的屬性").selectOption("cha");
    await dialog.getByLabel("臨時 HP（等級＋屬性調整值，可修改）").fill("14");
    assert.match(await dialog.innerText(), /妙語如珠：你和最多 5 名一同休息的隊友各獲得 14 點臨時 HP/u);
    const [bounds] = await stableRects(dialog);
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 360 && bounds.y >= 0 && bounds.y + bounds.height <= 800, "mobile dialog fits");
    await dialog.getByRole("button", { name: "完成長休", exact: true }).click();
    assert.equal(await page.locator("#high-elf-cantrip").inputValue(), "mage-hand");
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 14);
    assert.equal(await page.evaluate(() => TabletopMode.collectState().exhaustionLevel), 1);
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "", "confirmed long rest clears concentration");
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("wizard-arcane-recovery")), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "mobile resources do not overflow");
    assert.equal(await page.locator('[data-rest="longRest"]').evaluate(el => el === document.activeElement), true, "focus survives resource redraw");
    await page.waitForFunction(() => {
      const saved = JSON.parse(getStoredCharacterAutosave() || "{}");
      return saved["high-elf-cantrip"] === "mage-hand" && saved.concentrationSpellId === "" && saved.temporaryHp === 14;
    });
    await reloadAsOwner(page);
    await page.waitForFunction(() => document.getElementById("alignment")?.dataset.autosaveBound === "true"
      && document.getElementById("high-elf-cantrip")?.value === "mage-hand");
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "", "cleared concentration survives autosave");
    assert.equal(await page.evaluate(() => TabletopMode.collectState().temporaryHp), 14, "long-rest temporary HP survives autosave");
    await page.evaluate(() => {
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources");
      for (const [id, value] of [["hp", "1"], ["lifedicen", "3"]]) {
        const control = document.getElementById(id); control.value = value;
        control.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await page.locator("#tabletop-resource-tab-rest").click();
    await page.locator('[data-rest="shortRest"]').click();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    await page.getByRole("heading", { name: "短休：生命骰", exact: true }).waitFor();
    const buttons = dialog.locator(".app-dialog__actions button");
    assert.deepEqual(await buttons.allTextContents(), ["擲骰", "連續使用生命骰", "結束"]);
    const batchNote = dialog.locator(".app-dialog__action-note");
    assert.match(await batchNote.innerText(), /從最大的生命骰開始，HP 回滿或生命骰用完就停止。$/);
    // 這個測試頁是桌機滑鼠：剛才按「完成短休」的滑鼠還停在原處，新視窗的按鈕換到那個位置時會進入懸停（經典外觀懸停上移 1px），
    // 什麼時候套上看機器忙不忙。手機沒有懸停，先把滑鼠移開再量排列。
    await page.mouse.move(0, 0);
    const buttonBounds = await stableRects(dialog, ".app-dialog__actions button");
    assert(buttonBounds.every(box => Math.abs(box.y - buttonBounds[0].y) < 1) && buttonBounds[0].x < buttonBounds[1].x && buttonBounds[1].x < buttonBounds[2].x, `mobile buttons stay on one row: ${JSON.stringify(buttonBounds)}`);
    await dialog.evaluate(el => { window.restHitDiceDialog = el; });
    await dialog.getByRole("button", { name: "擲骰", exact: true }).click();
    await page.waitForFunction(() => document.getElementById("lifedicen").value === "2");
    await dialog.getByRole("button", { name: "連續使用生命骰", exact: true }).click();
    await page.waitForFunction(() => document.getElementById("lifedicen").value === "0");
    assert.equal(await dialog.evaluate(el => el === window.restHitDiceDialog), true, "single and batch results share one dialog");
    assert.equal(await page.locator("#lifedicen").inputValue(), "0", "continuous rolling consumes remaining dice");
    assert(Number(await page.locator("#hp").inputValue()) > 1, "continuous rolling heals");
    const resultLines = await dialog.locator("#tabletop-rest-hit-dice-result p").allTextContents();
    assert.equal(resultLines.length, 4, "one result line per consumed die and one final summary");
    assert(resultLines.slice(0, -1).every(line => /\d+ \+ 2 = \d+；恢復.*HP/.test(line)), "batch retains individual roll equations");
    assert.equal(resultLines.at(-1), "已消耗 3 顆生命骰，剩餘 0 顆。", "summary uses cumulative spent and final remaining dice");
    assert.equal(resultLines.filter(line => line.includes("已消耗")).length, 1, "summary appears only once at the end");
    assert.equal(await dialog.getByRole("button", { name: "擲骰", exact: true }).isDisabled(), true);
    assert.equal(await dialog.getByRole("button", { name: "連續使用生命骰", exact: true }).isDisabled(), true);
    await page.waitForFunction(() => document.activeElement?.textContent === "結束");
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true, "mobile results do not overflow");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#lifedicen").inputValue(), "0", "closing after a roll retains committed dice");
    assert.equal(await page.locator('[data-rest="shortRest"]').evaluate(el => el === document.activeElement), true, "focus returns after dice dialogs");

    // 休息後改選的選項（內建的狩獵目標與自訂子職的單選組共用）：名稱與說明是同一個 label，說明緊接在名稱下面（約 2px）、對齊名稱的文字、
    // 小一號灰字；選項之間約 8～10px；點說明也會勾。量桌機與 360 寬（等動畫結束、位置穩定）。
    // 前面的兩次重載會還原正式刪除確認，切換測試用房規前重新接上 fixture 的確認。
    await page.evaluate(() => UserContent.useWorkspace({ onRemoval: () => true }));
    const restOptionLayout = () => dialog.evaluate(root => {
      const labels = Array.from(root.querySelectorAll(".tabletop-rest-option--detail"));
      return labels.map((label, index) => {
        const rect = node => node.getBoundingClientRect();
        const name = rect(label.querySelector(".tabletop-rest-option__name"));
        const detailNode = label.querySelector(".tabletop-rest-option-detail");
        const detail = rect(detailNode);
        const box = rect(label);
        const next = labels[index + 1] && labels[index + 1].parentElement === label.parentElement ? rect(labels[index + 1]) : null;
        return { gap: Math.round(detail.top - name.bottom), align: Math.round(detail.left - name.left), inside: detail.bottom <= box.bottom + 0.5,
          smaller: parseFloat(getComputedStyle(detailNode).fontSize) < parseFloat(getComputedStyle(label.querySelector(".tabletop-rest-option__name")).fontSize),
          spacing: next ? Math.round(next.top - box.bottom) : null };
      });
    });
    const checkRestOptionLayout = (layout, count, label) => {
      assert.equal(layout.length, count, `${label}: the option groups are in the long rest dialog`);
      assert(layout.every(item => item.gap >= 1 && item.gap <= 3 && item.align === 0 && item.inside && item.smaller), `${label}: detail sits right under the name text: ${JSON.stringify(layout)}`);
      assert(layout.filter(item => item.spacing !== null).every(item => item.spacing >= 7 && item.spacing <= 11), `${label}: options are 8-10px apart: ${JSON.stringify(layout)}`);
    };
    for (const [width, height] of [[1280, 900], [360, 800]]) {
      await page.setViewportSize({ width, height });
      // 自訂子職的單選組。
      await page.evaluate(async () => {
        await UserContent.replaceLibrary({ version: 1, subclasses: [{ id: "user-sc-restopt2", class: "ranger", name: "鏽紋遊俠", shortName: "鏽紋", featureSeq: 1,
          features: [{ n: 1, level: 3, name: "鏽紋刻印", text: "說明", optionSet: { mode: "single", changeOn: "rest", itemSeq: 2,
            items: [{ n: 1, name: "灼鏽", text: "武器命中時額外造成 1d6 火焰傷害，每回合 1 次；這段說明寫長一點，讓窄螢幕折成兩行。" }, { n: 2, name: "寒鏽", text: "冰。" }] } }] }] });
        applyStateObject({ class: "ranger", level: "3", race: "human", background: "soldier", hp: "1", con: "14", subclass: "user-sc-restopt2" });
        TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources");
      });
      await page.locator('[data-rest="longRest"]').click();
      await stableRects(dialog);
      checkRestOptionLayout(await restOptionLayout(), 2, `${width} custom`);
      await dialog.locator(".tabletop-rest-option-detail", { hasText: "冰。" }).click();
      assert.equal(await dialog.getByLabel("寒鏽", { exact: true }).isChecked(), true, `${width}: clicking the description ticks the option`);
      await dialog.getByRole("button", { name: "完成長休", exact: true }).click();
      assert.deepEqual(await page.evaluate(() => collectStateObject().__userContentPicks), { "user-sc-restopt2-f1": { options: ["user-sc-restopt2-f1-o2"] } }, `${width}: the rest saves the option`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: no sideways scroll`);
      // 內建獵人的狩獵目標與防守戰術：同一套樣式。
      await page.evaluate(async () => {
        await UserContent.replaceLibrary(undefined);
        applyStateObject({ class: "ranger", level: "7", race: "human", background: "soldier", hp: "1", con: "14", subclass: "hunter", "ranger-hunters-prey-colossus-slayer": true });
        TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources");
      });
      await page.locator('[data-rest="longRest"]').click();
      await stableRects(dialog);
      checkRestOptionLayout(await restOptionLayout(), 4, `${width} hunter`);
      await dialog.locator(".tabletop-rest-option-detail", { hasText: "藉機攻擊" }).click();
      assert.equal(await dialog.getByLabel("衝出重圍", { exact: true }).isChecked(), true, `${width}: clicking a built-in description ticks the option`);
      await dialog.getByRole("button", { name: "完成長休", exact: true }).click();
      assert.deepEqual(await page.evaluate(() => ["ranger-hunters-prey-colossus-slayer", "ranger-defensive-tactics-escape-the-horde"].map(id => document.getElementById(id).checked)),
        [true, true], `${width}: the built-in rest choice is applied`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}: no sideways scroll (hunter)`);
    }
    await page.evaluate(() => UserContent.replaceLibrary(undefined));

    // 從角色卡按「進入跑團模式」：當前 HP 空白就帶入最大 HP，已有數字不動。
    const enterFromSheet = currentHp => page.evaluate(value => {
      TabletopMode.setMode("sheet");
      dndStorage.setItem("dnd.tabletopIntroSeen.v1", "1");
      const hp = document.getElementById("hp");
      hp.value = value;
      hp.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("tabletop-mode-toggle").click();
      return { hp: hp.value, max: document.getElementById("hp-display").value, mode: document.documentElement.dataset.viewMode };
    }, currentHp);
    const blankEntry = await enterFromSheet("");
    assert(Number(blankEntry.max) > 0, "the test character has a maximum HP");
    assert.deepEqual(blankEntry, { hp: blankEntry.max, max: blankEntry.max, mode: "tabletop" }, "entering tabletop fills a blank current HP with the maximum");
    assert.equal((await enterFromSheet("3")).hp, "3", "entering tabletop keeps an existing current HP");
    // 選法師 D6 後連續使用，仍先用戰士 D10。取最大值時，HP 回滿便不再消耗下一顆。
    await page.evaluate(async () => {
      const feat = { id: "user-feat-maxdice1", name: "養息", type: "general", effects: [{ name: "養息", text: "充分休息。" }],
        workState: { label: "養息", grants: { hitDieMaximum: true } } };
      if (!(await UserContent.replaceLibrary({ version: UserContent.VERSION, feats: [feat] })).ok) throw new Error("Failed to create hit dice fixture");
      applyStateObject({ class: "fighter", level: "5", race: "human", con: "14", hp: "1" });
      setCharacterMulticlassState({ enabled: true, classes: [{ classId: "wizard", level: 3 }] });
      syncHitDiceCountToLevel();
      if (!TabletopMode.startState("ws:" + feat.id).ok) throw new Error("Failed to enable maximum hit dice");
      const hp = document.getElementById("hp");
      hp.value = String(Number(document.getElementById("hp-display").value) - 10);
      hp.dispatchEvent(new Event("input", { bubbles: true }));
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources");
    });
    await page.locator("#tabletop-resource-tab-rest").click();
    const wizardHealing = page.locator('[data-resource-key="hit-dice-wizard"]');
    await wizardHealing.getByRole("button", { name: /^連續回血/ }).click();
    const healingDecision = page.getByRole("alertdialog", { name: "用法師的生命骰恢復 HP？", exact: true });
    await healingDecision.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [getCharacterHitDiceUsed("fighter"), getCharacterHitDiceUsed("wizard")]),
      [0, 0], "取消單一職業的連續回血不扣骰");
    await page.locator('[data-rest="shortRest"]').click();
    await dialog.getByRole("button", { name: "完成短休", exact: true }).click();
    await dialog.getByRole("radiogroup", { name: "這次要用哪一種生命骰？" }).getByLabel(/法師 D6/).check();
    assert.deepEqual(await buttons.allTextContents(), ["用 1 顆，取最大值", "連續使用生命骰", "結束"]);
    assert.match(await batchNote.innerText(), /從最大的生命骰開始，HP 回滿或生命骰用完就停止。不受上方選擇影響。/);
    assert.doesNotMatch(await dialog.innerText(), /擲/);
    await dialog.getByText("手動輸入回血").click();
    assert.equal(await dialog.getByLabel("這顆生命骰共恢復多少 HP？請把所有加值一起算進去。").isVisible(), true);
    for (const width of [1280, 414, 360, 320]) {
      await page.setViewportSize({ width, height: 740 });
      const boxes = await stableRects(dialog, ".app-dialog__actions > *");
      assert.ok(boxes.every(b => b.x >= 0 && b.x + b.width <= width && b.y + b.height <= 741), `${width}: actions and note fit the screen`);
      assert.ok(boxes[3].y >= boxes[1].y + boxes[1].height, `${width}: note below continuous use`);
      assert.ok(await dialog.evaluate(el => [...el.querySelectorAll(".app-dialog__body, .app-dialog__actions > *")].every(node => node.scrollWidth <= node.clientWidth)), `${width}: no clipped text`);
    }
    await dialog.getByRole("button", { name: "連續使用生命骰", exact: true }).click();
    await page.waitForFunction(() => document.getElementById("lifedicen").value === "7");
    assert.deepEqual(await page.evaluate(() => [getCharacterHitDiceUsed("fighter"), getCharacterHitDiceUsed("wizard")]), [1, 0]);
    await dialog.getByRole("button", { name: "結束", exact: true }).click();
    assert.deepEqual(errors, [], "browser runtime errors");
    console.log("Rest choices, optional recovery, cancellation, forced single/batch dice, autosave and narrow layout passed.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
