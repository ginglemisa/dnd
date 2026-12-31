"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts, missedNotice } = require("./regression-workspace");

const CUNNING = "warlock-magical-cunning";
const HURL = "warlock-hurl-through-hell";
const LUCK = "warlock-dark-ones-own-luck";
const PACT_BLADE = { mainHand: "長劍", mainHandPactWeapon: true };
const SPELLS = ["eldritch-blast", "chill-touch", "poison-spray", "true-strike", "hex", "hold-person"];

async function openWarlock(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const button = name => dialog.getByRole("button", { name, exact: true });
  const helpers = {
    page, errors, dialog, button,
    // picks 的鍵是祈喚 ID（省略 warlock-），值是指定的戲法清單，沒有戲法要指定時填 true。
    setup: (level, picks = {}, extra = {}) => page.evaluate(async ({ level, picks, extra, spells }) => {
      const parts = getClassRules("warlock").appendix.find(item => item.kind === "invocations").parts;
      const invocations = {};
      parts.forEach((part, index) => {
        const pick = picks[part.id.replace("warlock-", "")];
        [].concat(pick || []).forEach((spellId, slot) => {
          invocations[`eldritch-invocation-${index}-${slot + 1}`] = true;
          if (typeof spellId === "string") invocations[`eldritch-invocation-${index}-${slot + 1}-cantrip`] = spellId;
        });
        if (!pick) invocations[`eldritch-invocation-${index}-1`] = false;
      });
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "warlock", level: String(level), subclass: "fiend", race: "human", background: "soldier",
        cha: "18", dex: "14", con: "14", str: "10", int: "10", wis: "10", hp: "30", "spellcasting-ability": "cha",
        "auto-calculate-key-stats-toggle": true, mainHand: "", offHand: "", mainHandPactWeapon: false,
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, __spellSlotsUsed: {}, __pactSlotsUsed: 0,
        temporaryHp: 0, activeConditions: [], concentrationSpellId: "",
        __spellManagement: { version: 2, manual: false, entries: spells.map(spellId => ({ spellId, spellClass: "warlock" })) },
        ...invocations, ...extra
      });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      AppDialog.dismissToasts();
    }, { level, picks, extra, spells: SPELLS }),
    dice: value => page.evaluate(value => { crypto.getRandomValues = target => target.fill(value - 1); }, value),
    slots: () => page.evaluate(() => {
      const slots = TabletopWarlock.getPactSlots();
      return slots && [slots.level, slots.available.length, slots.total];
    }),
    spent: key => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key),
    life: () => page.evaluate(() => {
      const { currentHp, temporaryHp } = TabletopMode.getLifeStatus();
      return [currentHp, temporaryHp, getCharacterHitDice().map(entry => entry.remaining).join()];
    }),
    async action(key) {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); TabletopActions.setMode("action"); });
      const option = page.locator(`#tabletop-action-panel-action [data-action-option-key$="${key}"]`).first();
      if (await option.getAttribute("aria-expanded") !== "true") await option.click();
      return page.locator("#tabletop-action-panel-action .tabletop-action-description:visible").last();
    },
    async attack() {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); });
      await page.getByRole("button", { name: /攻擊結算/u }).first().click();
      await dialog.waitFor();
    },
    async close() {
      for (let index = 0; index < 5; index++) {
        if (!await page.locator(".app-dialog__surface:visible, #dice-roller-modal:visible").count()) return;
        await page.keyboard.press("Escape");
        await page.waitForTimeout(60);
      }
      throw new Error("視窗沒有關閉");
    }
  };
  return helpers;
}

// 巧取魔源與打入地獄只動契約法術位，兼職的其他法術位不算。
async function verifyPactSlots(browser, url) {
  const { page, errors, dialog, button, setup, slots, spent, action } = await openWarlock(browser, url, 320);
  const magicalCunning = () => action("curated-arcane-recovery");
  const primary = area => area.locator(".tabletop-action-resource-use");
  try {
    await setup(11, {}, { __spellSlotsUsed: { 5: 3 } });
    let area = await magicalCunning();
    assert.equal(await primary(area).innerText(), "恢復契約法術位");
    await primary(area).click();
    assert.match(await dialog.innerText(), /1 分鐘的儀式[\s\S]*恢復 2 個 5 環契約法術位（0 → 2）/u);
    await button("取消").click();
    assert.deepEqual([await slots(), await spent(CUNNING)], [[5, 0, 3], 0], "取消不扣次數");
    await primary(area).click();
    await page.evaluate(() => { document.getElementById("spellslot5-1").click(); });
    await button("完成儀式").click();
    assert.deepEqual([await slots(), await spent(CUNNING)], [[5, 1, 3], 0], "確認期間法術位已變動，不扣次數也不恢復");
    area = await magicalCunning();
    await primary(area).click();
    await button("完成儀式").click();
    assert.deepEqual([await slots(), await spent(CUNNING)], [[5, 3, 3], 1], "已消耗的少於上限時，只補已消耗的");
    assert.equal(await page.evaluate(() => collectStateObject().builtInResourceUsage["warlock-magical-cunning"]), 1, "次數跟著角色保存");
    assert.equal(await primary(await magicalCunning()).isDisabled(), true);
    assert.equal(await page.evaluate(() => TabletopMode.commitRest("shortRest", {}, TabletopMode.getRestContext({ kind: "shortRest" }).token).ok), true);
    assert.equal(await spent(CUNNING), 1, "短休不恢復巧取魔源");

    // 法術位全滿時不白扣次數。20 級全部恢復。
    await setup(5);
    area = await magicalCunning();
    assert.equal(await primary(area).isDisabled(), true);
    assert.match(await area.innerText(), /契約法術位已全滿/u);
    await setup(20, {}, { __spellSlotsUsed: { 5: 4 } });
    await primary(await magicalCunning()).click();
    await button("完成儀式").click();
    assert.deepEqual(await slots(), [5, 4, 4]);
    await setup(5, {}, { activeConditions: ["incapacitated"], __spellSlotsUsed: { 3: 1 } });
    assert.equal(await primary(await magicalCunning()).isDisabled(), true, "失能時不能進行儀式");

    // 法師的法術位還在，仍不能拿來恢復打入地獄。
    const multiclass = { __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 3 }] } };
    await setup(14, {}, { ...multiclass, __pactSlotsUsed: 3, builtInResourceUsage: { [HURL]: 1 } });
    assert.deepEqual(await slots(), [5, 0, 3]);
    area = await action("curated-hurl-through-hell");
    assert.equal(await area.getByRole("button", { name: /恢復 1 次/u }).isDisabled(), true);
    assert.match(await area.innerText(), /沒有可用的契約法術位/u);
    await primary(await magicalCunning()).click();
    await button("完成儀式").click();
    assert.deepEqual(await slots(), [5, 2, 3]);
    area = await action("curated-hurl-through-hell");
    await area.getByRole("button", { name: /恢復 1 次/u }).click();
    assert.deepEqual(await dialog.locator("select option").allInnerTexts(), ["5 環契約法術位（剩餘 2）"]);
    await button("恢復 1 次").click();
    assert.deepEqual([await slots(), await spent(HURL)], [[5, 1, 3], 0]);
    assert.equal(await page.locator('[id^="spellslot"]:checked').count(), 0, "法師的法術位不動");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyPactWeapon(browser, url, width) {
  const { page, errors, dialog, button, setup, dice, slots, life, attack, action, close } = await openWarlock(browser, url, width);
  const picks = { "pact-of-the-blade": true, "eldritch-smite": true, lifedrinker: true };
  const smite = () => dialog.getByLabel(/^\s*魔能斬擊/u);
  const drink = () => dialog.getByLabel(/啜飲生機傷害類型/u);
  const die = () => dialog.locator("[data-lifedrinker-die]");
  try {
    await setup(9, picks, PACT_BLADE);
    await dice(3);
    await attack();
    assert.equal(await die().isDisabled(), true, "沒追加啜飲生機的傷害就不能花生命骰");
    await smite().check();
    await drink().selectOption("psychic");
    await die().selectOption("warlock");
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), `${width}px 不產生橫向捲動`);
    await button("未命中").click();
    await missedNotice(page);
    assert.deepEqual([await slots(), await life()], [[5, 2, 2], [30, 0, "9"]], "未命中不消耗法術位與生命骰");

    await attack();
    await smite().check();
    await drink().selectOption("psychic");
    await die().selectOption("warlock");
    await button("命中").click();
    await dialog.getByText(/魔能斬擊｜力場/u).waitFor();
    assert.match(await dialog.innerText(), /傷害｜黯蝕 3 \+ 4 = 7[\s\S]*魔能斬擊｜力場 (?:3 \+ ){5}3 = 18[\s\S]*倒地[\s\S]*啜飲生機｜心靈 3[\s\S]*恢復 5 HP；你的 HP：30 → 35（已更新）/u);
    await close();
    assert.deepEqual([await slots(), await life()], [[5, 1, 2], [35, 0, "8"]]);

    // 重擊加倍額外傷害骰，沒有加值。法術位用完後不再提供。
    await attack();
    await dialog.getByLabel(/重擊/u).check();
    await smite().check();
    await drink().selectOption("radiant");
    await button("命中").click();
    await dialog.getByText(/魔能斬擊｜力場/u).waitFor();
    assert.match(await dialog.innerText(), /魔能斬擊｜力場 (?:3 \+ ){11}3 = 36[\s\S]*啜飲生機｜光耀 3 \+ 3 = 6/u);
    await close();
    assert.deepEqual([await slots(), await life()], [[5, 0, 2], [35, 0, "8"]]);
    await attack();
    assert.equal(await smite().count(), 0);
    await close();
    assert.match(await (await action("curated-eldritch-smite")).innerText(), /沒有可用的契約法術位/u);

    // 不走攻擊結算也能單獨擲，同樣扣法術位。
    await setup(5, { "pact-of-the-blade": true, "eldritch-smite": true }, PACT_BLADE);
    await (await action("curated-eldritch-smite")).getByRole("button", { name: "擲額外傷害" }).click();
    assert.match(await dialog.innerText(), /追加 4d8 力場傷害/u);
    await button("命中").click();
    await page.locator("#dice-roller-modal").waitFor();
    assert.deepEqual(await slots(), [3, 1, 2]);
    await close();

    // 手擲時骰式寫在按鈕上，取消不扣，命中扣 1 個並寫出餘量。
    await setup(5, { "pact-of-the-blade": true, "eldritch-smite": true }, PACT_BLADE);
    await page.evaluate(() => DiceRoller.setEnabled(false));
    const use = async () => (await action("curated-eldritch-smite")).getByRole("button", { name: "使用魔能斬擊" }).click();
    await use();
    await button("取消").click();
    assert.deepEqual(await slots(), [3, 2, 2]);
    await use();
    await button("重擊 8d8").click();
    await page.getByText(/魔能斬擊：擲 8d8 力場傷害。[\s\S]*契約法術位剩 1／2 個。/u).waitFor();
    assert.deepEqual(await slots(), [3, 1, 2]);
    await attack();
    await smite().check();
    await button("命中").click();
    assert.match(await dialog.innerText(), /魔能斬擊｜力場 4d8[\s\S]*契約法術位剩 0／2 個/u);
    await close();
    assert.deepEqual(await slots(), [3, 0, 2]);

    // 沒選魔能斬擊也能結算契約武器。三叉戟分近戰與投擲兩顆按鈕。
    await setup(1, { "pact-of-the-blade": true }, { ...PACT_BLADE, mainHand: "三叉戟" });
    await page.evaluate(() => DiceRoller.setEnabled(false));
    for (const name of ["近戰結算", "投擲結算"]) {
      await page.locator('[data-weapon-resolution="main"]').getByText(name, { exact: true }).click();
      await button("命中").click();
      await dialog.getByText(/傷害｜黯蝕/u).waitFor();
      await close();
    }
    // 只有啜飲生機時仍列出它的傷害。
    await setup(9, { "pact-of-the-blade": true, lifedrinker: true }, PACT_BLADE);
    await attack();
    assert.deepEqual([await smite().count(), await drink().count()], [0, 1]);
    await close();

    // 不是契約武器的攻擊不出現這兩項。
    await setup(9, picks, { ...PACT_BLADE, mainHandPactWeapon: false });
    assert.equal(await page.evaluate(() => TabletopWarlock.getPactWeaponBenefits(TabletopActions.getResolutionAttack({ hand: "main" })).length), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyFiend(browser, url) {
  const { page, errors, dialog, button, setup, dice, spent, life, action, close } = await openWarlock(browser, url, 390);
  const panel = name => page.evaluate(name => { AppDialog.dismissToasts(); TabletopMode.setPanel(name); }, name);
  const blessing = () => page.locator("#tabletop-panel-overview").getByRole("button", { name: /點臨時 HP$/u });
  try {
    await setup(14);
    await dice(5);
    await panel("overview");
    await blessing().click();
    await close();
    assert.deepEqual(await life(), [30, 18, "14"], "沒有臨時 HP 時直接獲得 14 + 4");
    await page.evaluate(() => TabletopMode.setTemporaryHp(25));
    await panel("overview");
    await blessing().click();
    await button("保留原有 25 點").click();
    assert.equal((await life())[1], 25);
    await blessing().click();
    await button("改用新得 18 點").click();
    assert.equal((await life())[1], 18, "臨時 HP 不相加，可改用較低的一份");

    await panel("skills");
    await page.getByRole("button", { name: "使用黑暗強運" }).click();
    await button("使用能力").click();
    await close();
    assert.equal(await spent(LUCK), 1);
    assert.equal(await page.evaluate(() => DiceRoller.getHistory?.()[0]?.expression || "1d10"), "1d10");

    const area = await action("curated-hurl-through-hell");
    await area.locator(".tabletop-action-resource-use").click();
    await button("使用能力").click();
    const result = page.locator(".dice-roller-automated-results");
    await result.waitFor();
    assert.match(await result.innerText(), /心靈[\s\S]*(?:5 \+ ){7}5 = 40/u);
    assert.match(await page.locator("#dice-roller-modal").innerText(), /魅力豁免；DC 17/u);
    await close();
    assert.equal(await spent(HURL), 1);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// 指定戲法的三個祈喚、脆弱詛咒與魔能爆逐束結算，以及和黑暗視覺分開的魔鬼視界。
async function verifyInvocationTargets(browser, url) {
  const { page, errors, dialog, button, setup, dice, close } = await openWarlock(browser, url, 390);
  const targets = () => page.evaluate(() => ["agonizing-blast", "eldritch-spear", "repelling-blast"].map(id => getInvocationCantripSelections("warlock-" + id)));
  const options = id => page.evaluate(id => Array.from(getInvocationCantripSelects("warlock-" + id)[0].options, option => option.value).filter(Boolean).sort(), id);
  const card = id => page.locator(`#tabletop-selected-spells .tabletop-spell-card:has(button[data-spell-id="${id}"])`).first();
  try {
    // 內建祈喚的舊來源與用量隨角色存讀，手動清單保留來源但顯示新譯。
    const translated = [
      ["mask-of-many-faces", "disguise-self", "千面之臉", "千面女郎"],
      ["misty-visions", "silent-image", "幻象迷蹤", "迷蹤幻象"],
      ["ascendant-step", "levitate", "星移步法", "凌空步法"],
      ["one-with-shadows", "invisibility", "融身入影", "與影合一"]
    ];
    const entries = translated.map(([, spellId, oldName]) => ({
      spellId, spellClass: "warlock", spellSource: "eldritch-invocation", castMode: "at-will",
      sourceKey: `invocation-${oldName}-${spellId}`, sourceLabel: `來源：魔能祈喚（${oldName}）`
    }));
    const freeUses = Object.fromEntries(entries.map(entry => [entry.sourceKey, 1]));
    for (const manual of [true, false]) {
      await setup(5, Object.fromEntries(translated.map(([id]) => [id, true])),
        { __spellManagement: { version: 2, manual, entries, freeUses } });
      const restored = await page.evaluate(() => collectStateObject().__spellManagement);
      assert.equal(restored.manual, manual);
      for (const [i, { spellId, sourceKey }] of entries.entries()) {
        const matches = restored.entries.filter(item => item.sourceKey === sourceKey);
        assert.deepEqual(matches.map(item => [item.spellId, item.sourceLabel, item.castMode]),
          [[spellId, `來源：魔能祈喚（${translated[i][3]}）`, "at-will"]]);
        assert.equal(restored.freeUses[sourceKey], 1);
      }
    }
    await setup(5, { "agonizing-blast": ["eldritch-blast", "poison-spray"], "eldritch-spear": ["eldritch-blast"], "repelling-blast": ["eldritch-blast"] });
    assert.deepEqual(await targets(), [["eldritch-blast", "poison-spray"], ["eldritch-blast"], ["eldritch-blast"]], "不同祈喚可以指定同一個戲法");
    assert.deepEqual(await options("agonizing-blast"), ["chill-touch", "eldritch-blast", "poison-spray"]);
    assert.deepEqual(await options("eldritch-spear"), ["eldritch-blast", "poison-spray"], "觸及的幽冥之觸射程不到 10 呎");
    assert.deepEqual(await options("repelling-blast"), ["chill-touch", "eldritch-blast", "poison-spray", "true-strike"], "真擊術也要攻擊檢定");
    const saved = await page.evaluate(() => collectStateObject());
    await setup(1);
    assert.deepEqual(await targets(), [[], [], []]);
    await page.evaluate(async state => { await applyStateObject(state); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); }, saved);
    assert.deepEqual(await targets(), [["eldritch-blast", "poison-spray"], ["eldritch-blast"], ["eldritch-blast"]], "指定的戲法隨角色存讀");
    assert.match(await card("eldritch-blast").innerText(), /魔能長槍：射程 120 呎延長為 270 呎。斥力魔爆：[\s\S]*直線推開最多 10 呎/u);
    assert.doesNotMatch(await card("poison-spray").innerText(), /魔能長槍|斥力魔爆/u);

    // 舊存檔只勾了祈喚，沒有指定戲法。保留勾選，提醒補選。
    await setup(5, { "eldritch-spear": true });
    assert.deepEqual(await targets(), [[], [], []]);
    assert.equal(await page.evaluate(() => hasWarlockInvocation("warlock-eldritch-spear")), true);
    assert.equal(await page.evaluate(() => getClassFeatureChoiceIssues().some(issue => issue.message === "魔能長槍套用的戲法尚未選擇。")), true);

    // 每道能量束分別判定詛咒目標。
    await setup(5, { "agonizing-blast": ["eldritch-blast"] });
    await dice(4);
    await page.evaluate(() => { TabletopMode.setConcentrationSpellId("hex"); TabletopMode.setPanel("spells"); });
    await card("eldritch-blast").locator("button").first().click();
    await button("施法").click();
    await dialog.getByLabel(/脆弱詛咒（命中詛咒目標）/u).check();
    await button("命中").click();
    await button("未命中").click();
    await dialog.getByText(/脆弱詛咒｜黯蝕/u).waitFor();
    assert.match(await dialog.innerText(), /能量束 1\/2｜遠程法術命中檢定[\s\S]*脆弱詛咒｜黯蝕 4[\s\S]*能量束 1\/2 4 \+ 4 = 8[\s\S]*能量束 2\/2｜未命中/u);
    await close();
    const hex = page.locator(".tabletop-concentration:visible").first();
    assert.match(await hex.innerText(), /命中 \+1d6 黯蝕/u);
    await hex.getByRole("button", { name: "轉移詛咒" }).click();
    assert.match(await dialog.innerText(), /之後的回合詛咒另一個生物/u);
    await button("使用附贈動作").click();
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "hex", "轉移不結束專注");

    // 魔鬼視界不是黑暗視覺，不蓋過種族的距離。
    await setup(2, { "devils-sight": true }, { race: "tiefling" });
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    const senses = await page.locator("#tabletop-panel-skills").innerText();
    assert.match(senses, /黑暗視覺 60 呎、魔鬼視界 120 呎（可在魔法黑暗、非魔法黑暗與微光中正常視物）/u);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyWarlockActions(browser, url) {
  await verifyPactSlots(browser, url);
  await verifyPactWeapon(browser, url, 320);
  await verifyPactWeapon(browser, url, 1280);
  await verifyFiend(browser, url);
  await verifyInvocationTargets(browser, url);
}

module.exports = { verifyWarlockActions };
