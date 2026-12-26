"use strict";

const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet } = require("./regression-workspace");

const FOCUS = "monk-focus-points";

async function openMonk(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const button = name => dialog.getByRole("button", { name, exact: true });
  return {
    page, errors, dialog, button,
    text: () => dialog.innerText(),
    // 敏捷 +4、感知 +3。最大 HP 依體質 +2 自動計算。
    setup: (level, extra = {}, dice = true) => page.evaluate(async ([level, extra, dice]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "monk", subclass: "open-hand", level: String(level), race: "human", background: "sage",
        str: "10", dex: "18", con: "14", int: "10", wis: "16", cha: "10", hp: "20", armor: "", mainHand: "武藝", offHand: "",
        monkUnarmedDamageType: "normal", "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, activeStates: [], activeConditions: [],
        temporaryHp: 0, exhaustionLevel: 0, ...extra
      });
      DiceRoller.setEnabled(dice);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      AppDialog.dismissToasts();
    }, [level, extra, dice]),
    // 依序指定接下來的骰點，用完後固定擲出最後一個數字。
    dice: (...values) => page.evaluate(values => {
      let index = 0;
      crypto.getRandomValues = target => {
        for (let i = 0; i < target.length; i++) target[i] = values[Math.min(index++, values.length - 1)] - 1;
        return target;
      };
    }, values),
    spent: (key = FOCUS) => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key),
    hp: () => page.evaluate(() => TabletopMode.getLifeStatus().currentHp),
    tempHp: () => page.evaluate(() => TabletopMode.getLifeStatus().temporaryHp),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    async toast(pattern) {
      const read = () => page.locator("#app-toast").innerText().catch(() => "");
      for (let i = 0; i < 40 && !pattern.test(await read()); i++) await page.waitForTimeout(25);
      assert.match(await read(), pattern);
    },
    async action(tab, key) {
      await page.evaluate(tab => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); TabletopActions.setMode(tab); }, tab);
      const panel = page.locator(`#tabletop-action-panel-${tab}`);
      const option = panel.locator(`[data-action-option-key$="${key}"]`).first();
      if (await option.getAttribute("aria-expanded") !== "true") await option.click();
      return panel.locator(".tabletop-action-description:visible").last();
    },
    panel: name => page.evaluate(name => { AppDialog.dismissToasts(); TabletopMode.setPanel(name); }, name),
    hints: panel => page.evaluate(panel => TabletopMode.getClassHintEntries(panel).map(entry => entry.label), panel),
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

// 反射閃避由內容檔標記，不綁定盜賊。成功免傷，失敗減半，失能時照一般規則。
async function verifyEvasion({ page, button, dialog, setup, panel, hp, text }) {
  const damage = (dc, ability = "dex") => page.evaluate(({ dc, ability }) => { void TabletopResolution.run([{
    check: { kind: "self-save", ability, bonus: 2, dc }, onSuccess: "half", effect: { kind: "damage", fixed: 9, target: "self" }
  }]); }, { dc, ability });
  const settle = async expected => {
    await button("完成").waitFor();
    const result = await text();
    await button("完成").click();
    assert.equal(await hp(), expected);
    return result;
  };
  await setup(7);
  await page.evaluate(() => { crypto.getRandomValues = values => values.fill(9); });
  await damage(12);
  assert.match(await settle(20), /反射閃避，豁免成功不受傷害/u);
  await damage(13);
  assert.match(await settle(16), /反射閃避，失敗減半 4/u);
  await damage(12, "con");
  await settle(12);
  // 桌上的效果用技能頁的按鈕換算。
  await panel("skills");
  await page.getByRole("button", { name: /豁免失敗減半/u }).click();
  assert.match(await text(), /^反射閃避/u);
  await dialog.getByLabel("減半前的傷害").fill("7");
  await button("計算傷害").click();
  await button("套用傷害").click();
  await page.waitForFunction(() => TabletopMode.getLifeStatus().currentHp === 9);
  await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["incapacitated"] }));
  await damage(13);
  await settle(0);
  await setup(6);
  await damage(12);
  await settle(16);
}

// 狂暴傷害只加在力量攻擊，武藝自動選用較高的敏捷時由玩家決定。沒有狂暴時不必詢問。
async function verifyRagingMartialArts({ page, button, setup, text, history, dialog }) {
  const raging = { class: "barbarian", subclass: "berserker", str: "16", activeStates: [{ id: "barbarian-rage" }],
    __multiclass: { enabled: true, classes: [{ classId: "monk", level: 5 }] } };
  const attack = () => page.locator('[data-weapon-resolution="main"]').first().click();
  for (const [mainHand, name] of [["武藝", "武藝"], ["短棒", "短棒"]]) {
    await setup(5, { ...raging, mainHand, __inventory: { version: 1, items: [{ uid: "club", itemId: "短棒", quantity: 1 }] } });
    await attack();
    assert.match(await text(), new RegExp(`${name}用哪一項屬性[\\s\\S]*敏捷：命中 \\+8，傷害 1d8\\+4[\\s\\S]*力量：命中 \\+7，傷害 1d8\\+5（已含狂暴傷害）`, "u"));
    await button("用力量").click();
    await button("命中").click();
    await button("完成").click();
    assert.equal((await history(1))[0], "1d8+5");
  }
  await setup(5, { ...raging, activeStates: [] });
  await attack();
  await button("命中").waitFor();
  await button("結束，不擲傷害").click();
  await button("完成").click();
  // 力量較高時本來就用力量，不多問一次。
  await setup(5, { ...raging, str: "20" });
  await attack();
  await button("命中").waitFor();
  assert.doesNotMatch(await dialog.innerText(), /用哪一項屬性/u);
  await button("結束，不擲傷害").click();
  await button("完成").click();
}

async function verifyArmoredHints({ setup, hints }) {
  await setup(9);
  assert.ok((await hints("overview")).includes("飛簷走壁"));
  await setup(9, { armor: "皮甲", __inventory: { version: 1, items: [{ uid: "leather", itemId: "皮甲", quantity: 1 }] } });
  assert.ok(!(await hints("overview")).includes("飛簷走壁"), "穿護甲時沒有飛簷走壁");
}

async function verifyMonkActions(browser, url) {
  for (const width of [320, 390]) {
    const sheet = await openMonk(browser, url, width);
    try {
      await verifyEvasion(sheet);
      await verifyRagingMartialArts(sheet);
      await verifyArmoredHints(sheet);
      assert.deepEqual(sheet.errors, []);
    } finally { await sheet.page.close(); }
  }
  console.log("Monk regression passed: Evasion, raging Strength choice and armor-dependent hints at 320/390px.");
}

module.exports = { verifyMonkActions };
