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
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
  }
}

module.exports = { verifyCastingInBrowser };
