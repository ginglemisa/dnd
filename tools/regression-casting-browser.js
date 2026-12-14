"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { serve } = require("./performance/server");

async function verifyInvocationRestore(page) {
  // 舊存檔的欄位順序不保證先有職業、祈喚勾選或準備法術。第二格要等祈喚重建後才存在。
  const first = "eldritch-invocation-11-1-cantrip";
  const second = "eldritch-invocation-11-2-cantrip";
  const values = ["eldritch-blast", "poison-spray"];
  const state = {
    [second]: values[1], [first]: values[0],
    "eldritch-invocation-11-1": true, "eldritch-invocation-11-2": true,
    class: "warlock", level: "5", race: "human", background: "soldier", cha: "16",
    __spellManagement: { version: 2, manual: false, entries: values.map(spellId => ({ spellId, spellClass: "warlock" })) }
  };
  await page.evaluate(data => applyStateObject(data), state);
  const selections = () => page.evaluate(() => getAgonizingBlastSelections());
  assert.deepEqual(await selections(), values, "依照祈喚的永久 ID 還原兩格，與 JSON 欄位順序無關");
  const saved = await page.evaluate(() => collectStateObject());
  assert.deepEqual([saved[first], saved[second]], values);
  await page.evaluate(data => {
    applyStateObject({ class: "fighter", level: "1" });
    applyStateObject(data);
  }, saved);
  assert.deepEqual(await selections(), values, "經過職業切換後仍能還原兩格");

  // 模擬已選到相同戲法的舊表單，讓正式的法術清單更新流程重新核對。
  const duplicate = await page.evaluate(({ first, second }) => {
    const target = document.getElementById(second);
    target.value = document.getElementById(first).value;
    const before = target.value;
    SpellManagement.setPlayerEntries(SpellManagement.getPlayerEntries());
    return [before, collectStateObject()[second]];
  }, { first, second });
  assert.deepEqual(duplicate, [values[0], ""], "重複的第二格應清空");
  assert.deepEqual(await selections(), [values[0]]);
}

async function verifyDiceToggle(page) {
  const roll = enabled => page.evaluate(enabled => {
    DiceRoller.setEnabled(enabled);
    return DiceRoller.rollExpressionsInModal([{ expression: "1d6", label: "測試傷害" }]);
  }, enabled);
  const modal = page.locator("#dice-roller-modal");
  const history = () => page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
  const before = await history();
  assert.deepEqual(await roll(false), { ok: false, reason: "disabled", results: [] });
  assert.equal(await modal.isVisible(), false);
  assert.equal(await history(), before);
  const enabled = await roll(true);
  assert.equal(enabled.ok, true);
  assert.equal(enabled.results.length, 1);
  await modal.waitFor();
  assert.equal(JSON.parse(await history())[0].expression, "1d6");
  await page.locator("#dice-roller-close").click();
}

async function verifyCastingResource(page) {
  await page.evaluate(() => {
    applyStateObject({
      class: "wizard", level: "1", int: "16", race: "human", background: "soldier",
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "shield", spellClass: "wizard" }] },
      __wizardSpellbook: { version: 1, spellIds: ["shield"] }
    });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  });
  await page.locator('#tabletop-selected-spells button[data-spell-id="shield"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^施放/ });
  const submit = dialog.getByRole("button", { name: "施法", exact: true });
  await submit.waitFor();
  const used = () => page.locator("#spellslot1-row input:checked").count();
  assert.equal(await used(), 0);

  // 視窗開啟期間另一操作已用掉原本那一格，第一次確認不得自動改扣下一格。
  const spent = await page.evaluate(() => {
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "shield");
    const slot = TabletopMode.getSpellCastOptions(entry).slots[0];
    return TabletopMode.commitSpellCastResource(entry, { method: "slot", slotLevel: slot.level, resourceId: slot.resourceId }).ok;
  });
  assert.equal(spent, true);
  assert.equal(await used(), 1);

  // 保留正式扣用邏輯，核對兩次確認都經過同一個公開入口。
  const trace = await page.evaluateHandle(() => {
    const original = window.TabletopMode;
    const outcomes = [];
    window.TabletopMode = Object.freeze({
      ...original,
      commitSpellCastResource(entry, selection) {
        const result = original.commitSpellCastResource(entry, selection);
        outcomes.push([entry.spellId, result.ok]);
        return result;
      }
    });
    return { outcomes, restore() { window.TabletopMode = original; } };
  });
  try {
    await submit.click();
    await dialog.getByRole("status").filter({ hasText: "施法資源已變更" }).waitFor();
    assert.equal(await used(), 1);
    await submit.click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await used(), 2);
    assert.deepEqual(await trace.evaluate(log => log.outcomes), [["shield", false], ["shield", true]]);
  } finally {
    await trace.evaluate(log => log.restore());
    await trace.dispose();
  }
}

async function verifySubclassSpellDetails(page) {
  const rows = await page.evaluate(() => {
    const features = (id, stored) => {
      const text = TabletopSpells.createSpellDescriptionView(SpellCatalog.getSpell(id), { stored }).textContent;
      return ["獵人學識", "卓越狩獵目標", "護佑斬技", "頑強追獵"].filter(name => text.includes(name));
    };
    const inspect = (classId, level, other, subclassId) => {
      applyStateObject({ class: "fighter", level: String(other), __multiclass: { enabled: true, classes: [{ classId, level, subclassId }] } });
      const id = classId === "ranger" ? "hunters-mark" : "divine-smite";
      return { active: features(id, false), stored: features(id, true) };
    };
    return [
      inspect("ranger", 2, 15, "hunter"), inspect("ranger", 3, 14, "hunter"),
      inspect("ranger", 10, 7, "hunter"), inspect("ranger", 11, 6, "hunter"),
      inspect("ranger", 13, 4, "user-sc-missing1"), inspect("ranger", 3, 2, "hunter"),
      inspect("paladin", 14, 6, "devotion"), inspect("paladin", 15, 5, "devotion"),
      inspect("paladin", 15, 5, "user-sc-missing2")
    ];
  });
  assert.deepEqual(rows.map(row => row.active), [
    [], ["獵人學識"], ["獵人學識"], ["獵人學識", "卓越狩獵目標"], ["頑強追獵"], ["獵人學識"], [], ["護佑斬技"], []
  ], "兼職依所屬職業等級強化，缺少子職時只保留主職效果");
  assert.deepEqual(rows.flatMap(row => row.stored), [], "儲存的法術不套用持有者的強化");
  await page.evaluate(() => {
    applyStateObject({ class: "paladin", level: "15", subclass: "devotion", cha: "16" });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  });
  await page.locator('#tabletop-selected-spells button[data-spell-id="divine-smite"]').click();
  const dialog = page.getByRole("dialog", { name: "至聖斬" });
  assert.match(await dialog.innerText(), /護佑斬技.*下個回合開始.*守護靈氣內享有半掩蔽/u);
  await dialog.getByRole("button", { name: "SRD 版" }).click();
  assert.doesNotMatch(await dialog.locator(".spell-version__srd-body").textContent(), /護佑斬技|半掩蔽/u);
  await dialog.getByRole("button", { name: "關閉", exact: true }).click();
}

async function verifyHuntersMark(page) {
  const details = await page.evaluate(() => {
    const spell = SpellCatalog.getSpell("hunters-mark");
    const inspect = (level, other = 0) => {
      applyStateObject(other ? {
        class: "fighter", level: String(other),
        __multiclass: { enabled: true, classes: [{ classId: "ranger", level }] }
      } : { class: "ranger", level: String(level) });
      const view = TabletopSpells.createSpellDescriptionView(spell);
      return [getCharacterClassLevel("ranger"), view.textContent.includes("頑強追獵"),
        view.textContent.includes("精準追獵"), view.querySelector(".tabletop-dice-expression").textContent];
    };
    return [inspect(12, 8), inspect(13, 7), inspect(16), inspect(17), inspect(20), inspect(1)];
  });
  assert.deepEqual(details, [
    [12, false, false, "1d6"], [13, true, false, "1d6"], [16, true, false, "1d6"],
    [17, true, true, "1d6"], [20, true, true, "1d10"], [1, false, false, "1d6"]
  ], "獵人印記只看遊俠等級，降級後移除強化");
  await page.evaluate(() => {
    applyStateObject({ class: "ranger", level: "20", wis: "16" });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
    DiceRoller.setEnabled(true);
  });
  await page.locator('#tabletop-selected-spells button[data-spell-id="hunters-mark"]').click();
  const dialog = page.getByRole("dialog", { name: "獵人印記" });
  assert.match(await dialog.innerText(), /獵人學識.*免疫、抗性與易傷/u);
  assert.match(await dialog.innerText(), /卓越狩獵目標.*每回合 1 次.*看得見.*標記目標 30 呎內/u);
  await dialog.getByRole("button", { name: "擲 1d10", exact: true }).click();
  assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression), "1d10");
  await dialog.getByRole("button", { name: "SRD 版" }).click();
  await dialog.locator(".spell-version__srd-body").waitFor();
  assert.match(await dialog.locator(".spell-version__srd-body").textContent(), /1d6/);
  assert.doesNotMatch(await dialog.locator(".spell-version__srd-body").textContent(), /獵人學識|卓越狩獵目標/u);
  await dialog.getByRole("button", { name: "關閉", exact: true }).click();
}

async function verifyCastingInBrowser() {
  const server = await serve();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: process.env.DND_BROWSER_CHANNEL || undefined });
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    page.on("dialog", async dialog => {
      errors.push(`不應開啟瀏覽器原生對話框 ${dialog.type()}`);
      await dialog.dismiss();
    });
    await disableClassPrompts(page);
    await page.goto(server.url);
    await page.locator("#workspace-home .workspace-home__actions").waitFor();
    const id = await page.evaluate(async () => {
      const role = await WorkspaceCharacters.create({ __saveVersion: CHARACTER_STATE_VERSION, class: "fighter", level: "1" });
      return role.id;
    });
    await gotoWorkspaceSheet(page, `${server.url}&character=${encodeURIComponent(id)}`);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    await verifyInvocationRestore(page);
    await verifyDiceToggle(page);
    await verifyCastingResource(page);
    await verifySubclassSpellDetails(page);
    await verifyHuntersMark(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
  }
}

module.exports = { verifyCastingInBrowser };
