"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { makeSummonLibrary } = require("./workspace-library-fixture");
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
  const blastHints = () => page.evaluate(() => TabletopMode.getClassHintEntries("spells")
    .filter(entry => entry.label === "苦痛魔爆").map(entry => entry.detail));
  const names = await page.evaluate(ids => ids.map(id => SpellCatalog.getDisplayName(id)), values);
  const hints = await blastHints();
  assert.equal(hints.length, 1);
  assert.ok(names.every(name => hints[0].includes(`「${name}」`)));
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
  const [remaining] = await blastHints();
  assert.ok(remaining.includes(names[0]) && !remaining.includes(names[1]));
}

async function verifySpellChoiceHints(page) {
  const choices = {
    "class-wizard-spell-mastery-1": "magic-missile", "class-wizard-spell-mastery-2": "invisibility",
    "class-wizard-signature-spells-1": "fireball", "class-wizard-signature-spells-2": "haste"
  };
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.evaluate(chosen => {
    applyStateObject({
      class: "wizard", level: "20", int: "18", race: "human",
      __wizardSpellbook: { version: 2, wizardSpellIds: [...Object.values(chosen), "shield"], manualSpellIds: [] },
      __spellManagement: { version: 2, manual: false, classFeatureCantrips: chosen, entries: [{ spellId: "shield", spellClass: "wizard" }] }
    });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  }, choices);
  const cards = page.locator("#tabletop-selected-spells .tabletop-spell-card");
  await cards.locator(".tabletop-spell-card__hint").first().waitFor({ timeout: 5000 });
  assert.equal(await cards.locator(".tabletop-spell-card__hint").count(), 4);
  for (const [key, spellId] of Object.entries(choices)) {
    const card = cards.filter({ has: page.locator(`button[data-spell-source-key="${key}"][data-spell-id="${spellId}"]`) });
    const once = key.includes("signature");
    assert.match(await card.innerText(), once ? /成名法術[\s\S]*3 環免費 1 次，短休或長休恢復/u : /爐火純青[\s\S]*原環階隨意施放，升環消耗法術位/u);
    assert.equal(await card.locator("input[data-spell-use-id]").count(), once ? 1 : 0);
    assert.ok(await card.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth), "the hint fits the mobile card");
  }
  assert.doesNotMatch(await page.locator("#tabletop-spell-rule-summary").textContent(), /爐火純青|成名法術/u);
  const signatures = cards.filter({ has: page.locator("input[data-spell-use-id]") });
  const use = signatures.first().locator("input[data-spell-use-id]");
  await use.check();
  await signatures.first().getByText(/免費次數已用完/u).waitFor({ timeout: 5000 });
  assert.equal(await signatures.first().locator(".tabletop-spell-card__hint").count(), 1);
  assert.match(await signatures.nth(1).innerText(), /3 環免費 1 次/u);
  await use.uncheck();
  await signatures.first().getByText(/3 環免費 1 次/u).waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(() => SpellManagement.setManual(true, { confirm: false })), true);
  await cards.locator(".tabletop-spell-card__hint").first().waitFor({ state: "detached", timeout: 5000 });
  assert.equal(await cards.locator('button[data-spell-id="magic-missile"]').count(), 1, "手動清單仍保留法術");
  assert.equal(await page.evaluate(() => SpellManagement.setManual(false, { confirm: false })), true);
  await cards.getByText(/原環階隨意施放/u).first().waitFor({ timeout: 5000 });
  assert.equal(await cards.locator(".tabletop-spell-card__hint").count(), 4);
  await page.evaluate(() => {
    applyStateObject({ class: "druid", level: "6", wis: "18", "druid-land": "arid",
      __spellManagement: { version: 2, manual: false, entries: [] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  });
  await cards.locator('button[data-spell-id="burning-hands"]').click({ timeout: 5000 });
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^施放/ });
  const reminder = dialog.getByText("自然恢復：所有結社法術共用 1 次，長休後恢復。");
  await reminder.waitFor({ timeout: 5000 });
  await dialog.locator('input[name="tabletop-cast-method"][value="slot"]').check();
  assert.equal(await reminder.count(), 0);
  await dialog.locator('input[name="tabletop-cast-method"][value="free"]').check();
  assert.equal(await reminder.count(), 1);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await page.locator("#druid-natural-recovery-used").isChecked(), false);
  await page.setViewportSize(originalSize);
}

async function verifySpellRecall(page) {
  await page.evaluate(() => {
    applyStateObject({
      class: "wizard", level: "20", int: "16", race: "human", "feat-choice-wizard-level-19": "法術回憶恩惠",
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "shield", spellClass: "wizard" }] },
      __wizardSpellbook: { version: 1, spellIds: ["shield"] }
    });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  });
  await page.locator('#tabletop-selected-spells button[data-spell-id="shield"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^施放/ });
  const slot = dialog.locator("[data-cast-slot-field] select");
  for (const level of [1, 5, 4]) {
    await slot.selectOption(String(level));
    const text = await dialog.innerText();
    assert.equal(text.includes("法術回憶恩惠"), level <= 4);
    if (level <= 4) assert.match(text, /自行擲 1d4.*「法術」頁取消勾選/u);
  }
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await page.locator("#spellslot4-row input:checked").count(), 0);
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

async function verifyConcentrationCantrips(page) {
  await page.evaluate(() => {
    applyStateObject({
      class: "cleric", level: "1", wis: "16", race: "human", background: "soldier",
      __spellManagement: { version: 2, manual: false,
        entries: ["guidance", "resistance", "light"].map(spellId => ({ spellId, spellClass: "cleric" })) }
    });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
  });
  const resources = () => page.evaluate(() => [
    collectStateObject().__spellSlotsUsed || {},
    dndStorage.getItem("dnd.diceRollHistory.v1")
  ]);
  const before = await resources();
  const open = spellId => page.locator(`#tabletop-selected-spells button[data-spell-id="${spellId}"]`).click();
  const form = page.getByRole("dialog", { name: /^施放/ });
  const cast = (dialog = page.getByRole("dialog")) => dialog.getByRole("button", { name: "施法", exact: true }).click();
  const waitForConcentration = id => page.waitForFunction(id => TabletopMode.getConcentrationSpellId() === id, id);
  await open("light");
  assert.equal(await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).count(), 0);
  await page.keyboard.press("Escape");
  await open("guidance");
  await cast();
  assert.match(await form.innerText(), /不消耗資源[\s\S]*施法成功後開始專注/u);
  await cast(form);
  await waitForConcentration("guidance");
  await open("resistance");
  await cast();
  assert.match(await form.innerText(), /會取代目前專注：神導術/u);
  await form.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "guidance");
  await open("resistance");
  await cast();
  await cast(form);
  await waitForConcentration("resistance");
  await open("resistance");
  await page.getByRole("dialog").getByRole("button", { name: "停止專注" }).click();
  await waitForConcentration("");
  assert.deepEqual(await resources(), before, "專注戲法不消耗法術位或新增擲骰紀錄");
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
  await dialog.getByRole("button", { name: "SRD", exact: true }).click();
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
  await dialog.getByRole("button", { name: "SRD", exact: true }).click();
  await dialog.locator(".spell-version__srd-body").waitFor();
  assert.match(await dialog.locator(".spell-version__srd-body").textContent(), /1d6/);
  assert.doesNotMatch(await dialog.locator(".spell-version__srd-body").textContent(), /獵人學識|卓越狩獵目標/u);
  await dialog.getByRole("button", { name: "關閉", exact: true }).click();
}

async function verifyRelentlessHunterDamage(page) {
  // 固定總等級為 20，以兼職遊俠的等級判斷。變身後仍沿用同一份專注與受傷流程。
  const prepare = (level, spellId, shape = false) => page.evaluate(({ level, spellId, shape }) => {
    applyStateObject({ class: "druid", level: String(20 - level), hp: "40", con: "14", wis: "16",
      "auto-calculate-key-stats-toggle": false, "save-con": "+2",
      __multiclass: { enabled: true, classes: [{ classId: "ranger", level }] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
    TabletopMode.applyState({ concentrationSpellId: spellId });
    DiceRoller.setEnabled(true);
    if (shape) {
      const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
      if (!run("known", { keys: ["wolf"] }).ok || !run("shape", { key: "wolf" }).ok) throw new Error("無法啟動荒野形態");
    }
  }, { level, spellId, shape });
  const damage = async amount => {
    await page.locator("#tabletop-life-amount").fill(String(amount));
    await page.locator('#tabletop-life-form button[value="damage"]').click();
    await page.waitForFunction(n => document.getElementById("tabletop-live-status").textContent.startsWith(`受到 ${n} 點傷害`), amount);
    return page.locator("#tabletop-live-status").textContent();
  };
  const status = () => page.evaluate(() => {
    const { currentHp, temporaryHp } = TabletopMode.getLifeStatus();
    return [currentHp, temporaryHp, TabletopMode.getConcentrationSpellId()];
  });
  await prepare(12, "hunters-mark");
  assert.match(await damage(30), /體質豁免，難度 15/u);
  await prepare(13, "bless");
  assert.match(await damage(24), /體質豁免，難度 12/u);
  const history = () => page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
  const concentration = page.locator("#tabletop-concentration-overview");
  const spellName = await page.evaluate(() => SpellCatalog.getSpell("bless").nameZh);
  const detail = concentration.getByRole("button", { name: `查看${spellName}說明`, exact: true });
  const save = concentration.getByRole("button", { name: `擲${spellName}專注體質豁免`, exact: true });
  const inspect = async () => {
    const initial = await history();
    await detail.click();
    const dialog = page.getByRole("dialog", { name: spellName, exact: true });
    await dialog.getByRole("button", { name: "關閉", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await history(), initial, "查看專注法術不擲骰");
  };
  await inspect();
  assert.equal(await save.innerText(), "擲體質豁免");
  await save.click();
  const [rolled] = JSON.parse(await history());
  assert.equal(rolled.label, `${spellName}專注體質豁免`);
  assert.equal(rolled.expression, "1d20+2");
  assert.deepEqual(await status(), [16, 0, "bless"], "擲完仍由玩家判定是否停止專注");
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await save.waitFor({ state: "hidden" });
  await inspect();
  assert.match(await page.locator("#tabletop-live-status").innerText(), /體質豁免，難度 12/u);
  const before = await history();
  await prepare(13, "hunters-mark");
  assert.doesNotMatch(await damage(22), /豁免/u);
  assert.deepEqual(await status(), [18, 0, "hunters-mark"]);
  assert.equal(await page.locator("#tabletop-concentration-overview").getByRole("button", { name: "擲獵人印記專注體質豁免" }).isEnabled(), true,
    "玩家仍可為受傷以外的原因主動擲豁免");
  await prepare(13, "hunters-mark", true);
  assert.doesNotMatch(await damage(5), /豁免/u);
  assert.deepEqual(await status(), [40, 2, "hunters-mark"]);
  assert.doesNotMatch(await damage(12), /豁免/u);
  assert.deepEqual(await status(), [30, 0, "hunters-mark"]);
  assert.equal(await history(), before, "受傷不會自動擲出獵人印記的專注豁免");
  assert.doesNotMatch(await damage(30), /專注中受傷|頑強追獵/u);
  assert.deepEqual(await status(), [0, 0, ""], "失能仍會中斷獵人印記的專注");
}

async function verifyDraconicSpirit(page) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.evaluate(() => {
    applyStateObject({ class: "sorcerer", level: "18", subclass: "draconic", cha: "18",
      "auto-calculate-key-stats-toggle": true, "spellcasting-ability": "cha",
      __spellManagement: { version: 2, manual: false, entries: [] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
    TabletopMode.startState("sorcerer-innate-sorcery");
    DiceRoller.setEnabled(true);
  });
  const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
  const used = () => page.evaluate(() => collectStateObject().__spellSlotsUsed || {});
  const original = await used(), before = await history();
  const open = async () => {
    await page.locator('#tabletop-selected-spells button[data-spell-id="summon-dragon"]').click();
    await page.getByRole("dialog", { name: "龍族喚靈術", exact: true }).getByRole("button", { name: "施法" }).click();
  };
  const cast = page.getByRole("dialog", { name: "施放龍族喚靈術", exact: true });
  const result = page.getByRole("dialog", { name: "龍族喚靈術施法結果", exact: true });
  const card = page.locator('.beast-card[data-beast="draconic_spirit"]');
  const inspect = async (dialog, stage, stats, count, expression) => {
    await dialog.locator('[data-beast="draconic_spirit"]').click();
    await card.locator(".monster-srd__type").waitFor({ timeout: 5000 });
    assert.match(await card.locator(".bestiary-cast").textContent(), stage);
    assert.match(await card.locator(".monster-srd__stats").first().textContent(), stats);
    assert.match(await card.locator('[data-bestiary-entry="multi"]').textContent(), count);
    assert.match(await card.locator('[data-bestiary-entry="breath"]').textContent(), /DC 19.*2d6.*閃電傷害/u);
    assert.equal(await card.locator('[data-bestiary-roll="1d20+10"]').count(), 1);
    const roll = card.locator('[data-bestiary-roll="' + expression + '"]');
    assert.equal(await roll.count(), 1);
    assert.ok(await card.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth));
    if (dialog === result) {
      await roll.click();
      assert.equal((await history())[0].expression, expression);
    }
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
  };
  await open();
  await cast.getByLabel("吐息傷害類型").selectOption("lightning");
  await inspect(cast, /預覽.*5 環/u, /AC 19.*HP 50/u, /兩次撕裂/u, "1d6+4+5");
  await cast.getByRole("button", { name: "取消", exact: true }).click();
  assert.deepEqual(await used(), original);
  await open();
  await cast.locator('input[name="tabletop-cast-method"][value="slot"]').check();
  await cast.getByLabel("使用環位").selectOption("7");
  await cast.getByLabel("吐息傷害類型").selectOption("lightning");
  await inspect(cast, /預覽.*7 環/u, /AC 21.*HP 70/u, /三次撕裂/u, "1d6+4+7");
  await cast.getByRole("button", { name: "施法", exact: true }).click();
  await result.waitFor({ timeout: 5000 });
  assert.deepEqual(await history(), before, "召喚不會自動擲出後續攻擊與傷害");
  await inspect(result, /本次施法.*7 環/u, /AC 21.*HP 70/u, /三次撕裂/u, "1d6+4+7");
  await result.getByRole("button", { name: "關閉", exact: true }).last().click();
  assert.deepEqual(await used(), { ...original, "7": 1 });
  assert.deepEqual(await page.evaluate(() => [
    BestiaryCatalog.list().some(row => row.id === "draconic_spirit"),
    BestiaryCatalog.findByName("龍族靈體"), BestiaryCatalog.getTabletopView("draconic_spirit"),
    BestiaryCatalog.get("draconic_spirit").hp
  ]), [false, null, null, { base: 50, perSpellLevel: 10, above: 5 }]);
  await page.setViewportSize(size);
}

async function verifySummonCast(page) {
  const library = makeSummonLibrary();
  const [guard] = library.creatures;
  const [spell] = library.spells;
  // 角色本身用感知，這次施法由種族給予，應套用智力的 DC 15、命中 +7。
  library.races = [{ id: "user-race-fogguard", name: "霧裔", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
    traits: [{ n: 1, level: 1, name: "霧裔魔法", text: "你可以召來守衛。", spellSeq: 1,
      spells: [{ n: 1, spell: spell.spellId, use: "longRest", allowSlots: true }], spellAbility: { kind: "fixed", ability: "int" } }] }];
  const setup = await page.evaluate(async library => {
    if (!(await UserContent.replaceLibrary(library)).ok) throw new Error("無法建立召喚物測試房規");
    applyStateObject({ class: "cleric", level: "9", race: library.races[0].id, background: "sage",
      int: "16", wis: "12", "spellcasting-ability": "wis", "spell-save-dc": "13", "spell-attack-bonus": "+5",
      "auto-calculate-key-stats-toggle": true, __spellManagement: { version: 2, manual: false, entries: [] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
    DiceRoller.setEnabled(true);
    const id = library.creatures[0].id;
    return [BestiaryCatalog.findByName(library.creatures[0].name), BestiaryCatalog.getTabletopView(id),
      collectShareState().__userContent?.creatures];
  }, library);
  assert.deepEqual(setup, [guard.id, null, [guard]], "法術可連到召喚物並隨角色分享，不借用固定數值的變形資料");
  assert.deepEqual(await page.evaluate(spell => {
    // 物品只給 DC 時，不能拿角色的命中補上，也不能只擲缺值骰式的前半段。
    const list = TabletopCustomSpells.castDescription({ ...spell, description: "{法術環階} 環，1d8+{法術命中}，DC {法術DC}，另擲 2d6。" },
      { spellId: spell.spellId }, { effectiveLevel: 6, numbers: { saveDc: 17 } });
    return [list.textContent, Array.from(list.querySelectorAll(".tabletop-dice-expression"), button => button.textContent)];
  }, spell), ["6 環，1d8+{法術命中}，DC 17，另擲 2d6。", ["2d6"]]);
  const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
  const before = await history();
  const used = () => page.evaluate(() => collectStateObject().__spellSlotsUsed || {});
  const card = page.locator('.app-dialog[data-variant="bestiary-card"]');
  const level = card.getByLabel("施法環階", { exact: true });
  const stats = card.locator(".monster-srd__stats").first();
  const entry = id => card.locator('[data-bestiary-entry="' + id + '"]');
  const closeCard = async () => {
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
  };

  // 直接查閱時，先看原式。只填環階不應默認套用正在查看的角色。
  await page.evaluate(() => { void BestiaryViewer.open(); });
  const viewer = page.locator('.app-dialog[data-variant="bestiary-viewer"]');
  await viewer.locator(".bestiary-viewer__search").fill(guard.name);
  await viewer.locator('[data-creature-id="' + guard.id + '"] .bestiary-viewer__row').click();
  assert.equal(await level.inputValue(), "");
  assert.match(await stats.textContent(), /11\+\{法術環階\}/u);
  assert.equal(await card.locator("[data-bestiary-roll]").count(), 0);
  await level.selectOption("3");
  assert.match(await stats.textContent(), /AC 14.*先攻.*共用.*HP 30/u);
  assert.match(await entry("e1").textContent(), /一次霜爪/u);
  assert.match(await entry("e2").textContent(), /\{法術命中\}.*\{法術DC\}/u);
  assert.equal(await card.locator('[data-bestiary-roll^="1d20"]').count(), 0);
  await card.getByText("手填施法者數值", { exact: true }).click();
  await card.getByLabel("法術命中", { exact: true }).fill("-1");
  await card.getByLabel("法術DC", { exact: true }).fill("11");
  assert.equal(await entry("e2").locator('[data-bestiary-roll="1d20-1"]').count(), 1);
  assert.match(await entry("e3").textContent(), /DC 11/u);
  await card.getByRole("button", { name: "套用目前角色" }).click();
  assert.match(await entry("e2").textContent(), /\+5.*掙脫DC 13/u);
  await closeCard();
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });

  const cast = page.getByRole("dialog", { name: "施放" + spell.nameZh, exact: true });
  const link = dialog => dialog.locator('[data-bestiary-creature="' + guard.id + '"]');
  const openCast = async () => {
    await page.locator('#tabletop-selected-spells button[data-spell-id="' + spell.spellId + '"]').click();
    await page.getByRole("dialog", { name: spell.nameZh, exact: true }).getByRole("button", { name: "施法" }).click();
  };
  const chooseSlot = async () => {
    await openCast();
    await cast.locator('input[name="tabletop-custom-cast-method"][value="slot"]').check();
    await cast.getByLabel("使用環位").selectOption("5");
  };
  const originalSlots = await used();
  await chooseSlot();
  await link(cast).click();
  assert.match(await card.locator(".bestiary-cast").textContent(), /施法預覽.*5 環/u);
  assert.match(await stats.textContent(), /AC 16.*HP 50/u);
  assert.match(await entry("e2").textContent(), /\+7.*掙脫DC 15/u);
  await closeCard();
  await cast.getByRole("button", { name: "取消", exact: true }).click();
  assert.deepEqual(await used(), originalSlots);
  assert.deepEqual(await history(), before, "查閱、預覽和取消皆不擲骰");

  await chooseSlot();
  await cast.getByRole("button", { name: "施法", exact: true }).click();
  const result = page.getByRole("dialog", { name: spell.nameZh + "施法結果", exact: true });
  await result.waitFor();
  assert.match(await result.innerText(), /以 5 環召來霧中守衛。傷害 5d6，DC 15/u);
  assert.deepEqual(await used(), { ...originalSlots, "5": 1 }, "只扣本次選定的五環法術位");
  await link(result).click();
  assert.match(await card.locator(".bestiary-cast").textContent(), /本次施法.*5 環/u);
  assert.match(await stats.textContent(), /AC 16.*HP 50/u);
  assert.match(await card.locator(".monster-srd__stats").last().textContent(), /察覺 \+5.*被動察覺15.*CR 無.*\+4/u);
  assert.match(await entry("e1").textContent(), /兩次霜爪/u);
  assert.match(await entry("e3").textContent(), /DC 15.*5d6/u);
  for (const expression of ["1d20+7", "1d8+8"]) {
    await entry("e2").locator('button[data-bestiary-roll="' + expression + '"]').click();
    assert.equal((await history())[0].expression, expression);
  }
  await closeCard();
  await page.keyboard.press("Escape");
  await result.waitFor({ state: "detached" });

  // 經卷軸的施法入口，預覽與結果皆應取用卷軸自己的法術數值，並回到原環階。
  const scroll = page.evaluate(async id => {
    let spent = 0;
    const ok = await TabletopSpells.castSpellScroll(id, {
      scroll: { saveDc: 17, attackBonus: 9 }, commit() { spent++; return document.body; }
    });
    return [ok, spent];
  }, spell.spellId);
  for (const dialog of [cast, result]) {
    await link(dialog).click();
    assert.match(await stats.textContent(), /AC 14.*HP 30/u);
    assert.match(await entry("e2").textContent(), /\+9.*掙脫DC 17/u);
    await closeCard();
    if (dialog === cast) await cast.getByRole("button", { name: "施法", exact: true }).click();
    else await page.keyboard.press("Escape");
  }
  assert.deepEqual(await scroll, [true, 1]);
  // 儲法快照不借用持有者的熟練、法術命中和 DC。
  const stored = page.evaluate(spellId => TabletopSpells.resolveCustomCast(UserContent.getSpellRecord(spellId), { spellId },
    { storedSpell: true, effectiveLevel: 4, numbers: { attackBonus: 6, saveDc: 14, proficiencyBonus: 3, characterLevel: 7 } },
    null, "儲法施放"), spell.spellId);
  await link(result).click();
  assert.match(await stats.textContent(), /AC 15.*HP 40/u);
  assert.match(await entry("e2").textContent(), /\+6.*掙脫DC 14/u);
  assert.match(await card.locator(".monster-srd__stats").last().textContent(), /察覺 \+4.*被動察覺14/u);
  await closeCard();
  await page.keyboard.press("Escape");
  assert.equal(await stored, true);

  // 術文本身沒有任何數值填空，只有召喚物會用到施法屬性。免費施放仍取用種族來源並使用原環階。
  assert.ok(await page.evaluate(async spell => (await UserContent.saveSpell({ ...spell, description: "{霧中守衛}" }, spell.spellId)).ok, spell));
  await openCast();
  await cast.locator('input[name="tabletop-custom-cast-method"][value="free"]').check();
  await cast.getByRole("button", { name: "施法", exact: true }).click();
  await link(result).click();
  assert.match(await stats.textContent(), /AC 14.*HP 30/u);
  assert.match(await entry("e2").textContent(), /\+7.*掙脫DC 15/u);
  await closeCard();
  await page.keyboard.press("Escape");
  assert.deepEqual(await used(), { ...originalSlots, "5": 1 });
  assert.deepEqual(await page.evaluate(() => UserContent.getCreatures()), [guard], "本次施法結果不寫回作品");
}

async function verifyCompoundDamage(page) {
  for (const mode of ["shared", "hit", "miss"]) {
    const { saves, results, history, text, aria } = await page.evaluate(async mode => {
      DiceRoller.setEnabled(true);
      const entry = { spell: { nameZh: "複合傷害測試" } };
      const numbers = { saveDc: 16, label: "測試" };
      const damage = { kind: "damage", modifierLabels: [] };
      const save = { ...damage, save: "str", onSuccess: "half" };
      const outcomes = mode === "shared"
        ? [{ ...save, fixed: 3 }, { ...save, fixed: 5, sharePreviousSave: true }]
        : [{ ...damage, expression: "1d6+1d4+3", halfOnMiss: true }, { ...save, expression: "1d4" }];
      const cast = { effectiveLevel: 2, missed: mode === "miss" };
      const steps = TabletopSpells.logic.buildResolutionSteps(entry, cast, numbers, outcomes);
      const { results } = await TabletopResolution.run(steps, { numbers, builtInSpell: true });
      const stage = document.getElementById("dice-roller-stage");
      return { saves: steps.filter(step => step.check?.kind === "target-save").length,
        results, text: stage.textContent, aria: stage.getAttribute("aria-label"),
        history: JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")).slice(0, 2).reverse() };
    }, mode);
    assert.equal(saves, 1);
    assert.equal(results.length, 2);
    assert.deepEqual(history.map(row => row.total), results.map(row => row.total));
    for (const output of [text, aria]) {
      assert.equal(output.match(/目標力量豁免/g)?.length, 1);
      assert.equal(output.match(/成功減半/g)?.length, 1);
      assert.equal(output.match(/DC 16/g)?.length, 1);
    }
    if (mode === "shared") {
      assert.deepEqual(results.map(row => row.total), [3, 5]);
      assert.match(text, /兩項合計 8，成功減半 4/);
    } else {
      const full = results[0].values.reduce((sum, value) => sum + value, 3);
      assert.ok(history[0].label.includes(mode === "miss" ? "主目標（未命中）" : "主目標（命中）"));
      assert.equal(results[0].total, mode === "miss" ? Math.floor(full / 2) : full);
      assert.equal(history[0].note.includes("未命中減半"), mode === "miss");
      assert.equal(results[1].total, results[1].values[0]);
      assert.ok(text.includes("成功減半 " + Math.floor(results[1].total / 2)));
    }
    await page.locator("#dice-roller-close").click();
  }
}

async function verifyClassResourceCasting(page) {
  // 虛構的固定法術。戰士沒有法術位，偵測魔法通常可用儀式，只有這個來源需要花兩次回氣。
  const data = await page.evaluate(() => {
    const features = classRules.fighter.subclasses.find(sub => sub.id === "champion").features;
    features.push({ id: "fighter-test-sense", name: "魔力感應", level: 3, grants: { darkvisionBonus: 30 },
      spells: [{ id: "detect-magic", resource: "fighter-second-wind", cost: 2, costLabel: "2 次回氣", castNote: "測試專注提示。" }] });
    markClassContentChanged();
    const state = { class: "fighter", subclass: "champion", race: "human", background: "soldier", level: "3",
      hp: "20", con: "14", activeConditions: [], __spellManagement: { version: 2, manual: false, entries: [] } };
    TabletopMode.setMode("sheet");
    applyStateObject(state);
    if (TabletopMode.isCharacterIncapacitated()) throw new Error("施法案例的角色仍然失能");
    const capability = level => hasSpellcastingCapabilityForSelections({ ...state, className: "fighter", level });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("spells");
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "detect-magic");
    const options = TabletopMode.getSpellCastOptions(entry);
    return { capability: [capability(2), capability(3)], methods: options.methods.map(item => item.id),
      slots: options.slots.length, source: entry.sourceKey, bonus: getActiveEffectNumbers("darkvisionBonus")[0].value };
  });
  assert.deepEqual(data.capability, [false, true]);
  assert.equal(data.bonus, 30);
  assert.deepEqual(data.methods, ["grant-resource"]);
  assert.equal(data.slots, 0);
  const card = page.locator('#tabletop-selected-spells button[data-spell-id="detect-magic"]');
  assert.match(await card.getAttribute("aria-label"), /消耗 2 次回氣/);
  await card.click();
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  await page.getByRole("dialog", { name: /^施放/ }).getByRole("button", { name: "施法", exact: true }).click();
  await page.locator("#tabletop-concentration-spells").getByText("測試專注提示。").waitFor();
  const result = await page.evaluate(() => {
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "detect-magic");
    const options = TabletopMode.getSpellCastOptions(entry);
    const cast = TabletopMode.collectState().concentrationCast;
    TabletopMode.setConcentrationSpellId(entry.spellId);
    const cleared = TabletopMode.getConcentrationCast() === null;
    const spent = TabletopMode.getBuiltInResourceSpent(entry.resourceKey);
    TabletopMode.setBuiltInResourceSpent(entry.resourceKey, 0, 2);
    const method = TabletopMode.getSpellCastOptions(entry).methods[0];
    applyStateObject({ class: "fighter", race: "human", background: "soldier", level: "2" });
    const stale = TabletopMode.commitSpellCastResource(entry, { method: method.id, resourceId: method.resourceId });
    return { source: cast.sourceKey, cleared, spent, missing: options.grantShortage?.remaining, stale: stale.ok,
      after: TabletopMode.getBuiltInResourceSpent(entry.resourceKey) };
  });
  assert.deepEqual(result, { source: data.source, cleared: true, spent: 2, missing: 0, stale: false, after: 0 });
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
    await verifySpellChoiceHints(page);
    await verifySpellRecall(page);
    await verifyConcentrationCantrips(page);
    await verifyCastingResource(page);
    await verifySubclassSpellDetails(page);
    await verifyHuntersMark(page);
    await verifyDraconicSpirit(page);
    await verifySummonCast(page);
    await verifyRelentlessHunterDamage(page);
    await verifyCompoundDamage(page);
    await verifyClassResourceCasting(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
  }
}

module.exports = { verifyCastingInBrowser };
