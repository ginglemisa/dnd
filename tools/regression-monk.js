"use strict";

const assert = require("node:assert/strict");
const { clickTabletopUndo, closeDiceRoller, disableClassPrompts, gotoWorkspaceSheet } = require("./regression-workspace");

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
    // 不需要玩家判斷命中的擲骰，結果列在擲骰視窗。
    async rolled(pattern) {
      const result = page.locator("#dice-roller-modal");
      await page.waitForFunction(() => document.getElementById("dice-roller-modal").getAttribute("aria-hidden") === "false");
      assert.match(await result.innerText(), pattern);
      const text = await result.innerText();
      await closeDiceRoller(page);
      return text;
    },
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

const METABOLISM = "monk-uncanny-metabolism";

async function verifyInitiative({ page, dialog, button, setup, panel, dice, spent, hp, history, toast, text, fits, action }) {
  const initiative = page.locator("#tabletop-initiative button").first();
  const both = async () => [await spent(), await spent(METABOLISM), await hp()];
  await setup(10, { builtInResourceUsage: { [FOCUS]: 9 } });
  await panel("overview");
  await initiative.click();
  assert.match(await text(), /專注點剩 1／10 點，HP 20／73。可用「調息歸元」全部恢復專注點，並恢復 1d8\+10 HP/u);
  assert.doesNotMatch(await text(), /凝神入化/u);
  assert.ok(await fits());
  await button("取消").click();
  assert.deepEqual(await both(), [9, 0, 20]);
  await initiative.click();
  await button("不使用，直接擲").click();
  assert.deepEqual([await both(), await history(1)], [[9, 0, 20], ["1d20+4"]]);
  await initiative.click();
  await dice(5, 12);
  await button("恢復並擲先攻").click();
  await toast(/專注點恢復到 10／10 點。你的 HP：20 → 35（已更新）/u);
  assert.deepEqual([await both(), await history(2)], [[0, 1, 35], ["1d20+4", "1d8+10"]]);
  // 復原同時退回次數、專注點與 HP。
  await clickTabletopUndo(page);
  assert.deepEqual(await both(), [9, 0, 20]);
  // 專注點和 HP 都滿時直接擲。
  await setup(10, { hp: "73" });
  await panel("overview");
  await initiative.click();
  assert.equal(await dialog.count(), 0);
  // 凝神入化只在沒用調息歸元而且專注點不到 4 點時生效。
  await setup(15, { builtInResourceUsage: { [FOCUS]: 13 } });
  await panel("overview");
  await initiative.click();
  assert.match(await text(), /不使用時，「凝神入化」會把專注點恢復到 4 點/u);
  await button("不使用，直接擲").click();
  await toast(/凝神入化：專注點恢復到 4／15 點/u);
  assert.deepEqual([await spent(), await spent(METABOLISM)], [11, 0]);
  await setup(15, { builtInResourceUsage: { [FOCUS]: 13, [METABOLISM]: 1 } });
  await panel("overview");
  await initiative.click();
  await toast(/凝神入化/u);
  assert.equal(await spent(), 11, "調息歸元用過時不必詢問");
  await setup(15, { builtInResourceUsage: { [FOCUS]: 10, [METABOLISM]: 1 } });
  await panel("overview");
  await initiative.click();
  assert.equal(await spent(), 10, "剩 5 點不必補");
  // 手擲先攻時從動作頁使用。
  await setup(15, { builtInResourceUsage: { [FOCUS]: 13 } }, false);
  const card = await action("action", "uncanny-metabolism");
  await card.getByRole("button", { name: "使用調息歸元" }).click();
  await button("使用能力").click();
  await dialog.locator("input").fill("20");
  await button("確定").click();
  await toast(/專注點恢復到 15／15 點。你的 HP：20 → 40/u);
  await setup(15, { builtInResourceUsage: { [FOCUS]: 13 } });
  await (await action("action", "uncanny-metabolism")).getByRole("button", { name: /補到 4 點/u }).click();
  assert.equal(await spent(), 11);
  // 兼職有兩項恢復能力時可以一起勾選。
  await setup(15, { class: "barbarian", subclass: "berserker", builtInResourceUsage: { "barbarian-rage": 3, [FOCUS]: 2 },
    __multiclass: { enabled: true, classes: [{ classId: "monk", level: 2 }] } });
  await panel("overview");
  await initiative.click();
  await dialog.getByRole("checkbox", { name: /使用持久狂暴/u }).check();
  await dialog.getByRole("checkbox", { name: /使用調息歸元/u }).check();
  assert.ok(await fits());
  await button("擲先攻").click();
  await page.waitForFunction(id => TabletopMode.getBuiltInResourceSpent(id) === 1, METABOLISM);
  assert.deepEqual([await spent("barbarian-rage"), await spent("barbarian-persistent-rage"), await spent()], [0, 1, 0]);
}

// 三招都在聚氣凝神的卡片裡，不另外列成跑團按鈕。
async function verifyFocusCard({ page, button, setup, action, dice, spent, tempHp, toast, text, fits, dialog, rolled }) {
  const open = () => action("bonus", "focused-aim");
  await setup(5);
  let card = await open();
  assert.deepEqual(await page.evaluate(() => ActionPanel.getTabletopOptions("bonus").filter(item => item.featureId === "monk-focus").length), 1);
  for (const name of ["疾風連擊", "以退為進", "御風而行"]) assert.equal(await card.getByRole("button", { name, exact: true }).count(), 1);
  await card.getByRole("button", { name: "以退為進", exact: true }).click();
  assert.match(await text(), /消耗 1 點專注點（5 → 4）[\s\S]*撤離：[\s\S]*閃避：/u);
  assert.doesNotMatch(await text(), /臨時 HP/u);
  assert.ok(await fits());
  await button("取消").click();
  assert.equal(await spent(), 0);
  await card.getByRole("button", { name: "以退為進", exact: true }).click();
  await button("使用能力").click();
  await toast(/以退為進：已撤離並閃避。專注點剩 4／5 點/u);
  card = await open();
  await card.getByRole("button", { name: "御風而行", exact: true }).click();
  assert.match(await text(), /這回合可多移動 40 呎/u);
  await button("使用能力").click();
  await toast(/跳躍距離加倍。專注點剩 3／5 點/u);
  // 10 級起擲臨時 HP，已有臨時 HP 時由玩家選。
  await setup(10, { temporaryHp: 0 });
  card = await open();
  await dice(3, 4);
  await card.getByRole("button", { name: "以退為進", exact: true }).click();
  assert.match(await text(), /擲 2d8 獲得臨時 HP/u);
  await button("使用能力").click();
  await page.waitForFunction(() => TabletopMode.getLifeStatus().temporaryHp === 7);
  assert.equal(await spent(), 1);
  await rolled(/已撤離並閃避。專注點剩 9／10 點/u);
  card = await open();
  await dice(1, 1);
  await card.getByRole("button", { name: "以退為進", exact: true }).click();
  await button("使用能力").click();
  await button("保留原有 7 點").click();
  assert.deepEqual([await tempHp(), await spent()], [7, 2]);
  await setup(5, { builtInResourceUsage: { [FOCUS]: 5 } });
  card = await open();
  assert.ok(await card.getByRole("button", { name: "御風而行", exact: true }).isDisabled());
  await setup(5, { activeConditions: ["stunned"] });
  card = await open();
  assert.ok(await card.getByRole("button", { name: "疾風連擊", exact: true }).isDisabled());
  assert.match(await card.innerText(), /失能時無法使用動作/u);
  assert.equal(await dialog.count(), 0);
}

async function verifyWholeness({ page, button, setup, action, dice, spent, hp, text, rolled }) {
  const use = async () => (await action("bonus", "wholeness-of-body")).locator(".tabletop-action-resource-use").click();
  await setup(11);
  await dice(6);
  await use();
  await button("使用能力").click();
  await page.waitForFunction(() => TabletopMode.getLifeStatus().currentHp === 29);
  assert.equal(await spent("monk-wholeness"), 1);
  await rolled(/你的 HP：20 → 29[\s\S]*流雲步：現在可以再用御風而行/u);
  // 感知調整值是負的，至少恢復 1 點。
  await setup(6, { wis: "4" });
  await dice(1);
  await use();
  await button("使用能力").click();
  await page.waitForFunction(() => TabletopMode.getLifeStatus().currentHp === 21);
  assert.doesNotMatch(await rolled(/你的 HP：20 → 21/u), /流雲步/u);
  await setup(6, { hp: "45" });
  await use();
  assert.match(await text(), /HP 已滿/u);
  await button("取消").click();
  assert.deepEqual([await hp(), await spent("monk-wholeness")], [45, 0]);
}

async function verifyDefense({ page, dialog, button, setup, action, panel, dice, spent, hp, toast, text, fits, rolled }) {
  const deflect = async amount => {
    await (await action("reaction", "deflect-attacks")).getByRole("button", { name: "結算減傷" }).click();
    await dialog.getByLabel("減傷前的傷害").fill(String(amount));
    await button("擲減傷").click();
  };
  await setup(5);
  await dice(3);
  await deflect(20);
  assert.match(await text(), /3 \+ 9 = 12，20 點減為 8 點/u);
  assert.equal(await dialog.getByLabel("實際承受的傷害").inputValue(), "8");
  await button("套用傷害").click();
  await page.waitForFunction(() => TabletopMode.getLifeStatus().currentHp === 12);
  // 減到 0 才能反擊，不反擊就不扣點。
  await deflect(12);
  assert.match(await text(), /不受傷害[\s\S]*消耗 1 點專注點（5 → 4）[\s\S]*5 呎內[\s\S]*60 呎內/u);
  assert.deepEqual(await dialog.locator("select option").allInnerTexts(), ["鈍擊", "穿刺", "揮砍"]);
  assert.ok(await fits());
  await button("不反擊").click();
  assert.deepEqual([await hp(), await spent()], [12, 0]);
  await deflect(12);
  await dialog.locator("select").selectOption("piercing");
  await dice(2, 3);
  await button("消耗 1 點，反擊").click();
  await page.waitForFunction(id => TabletopMode.getBuiltInResourceSpent(id) === 1, FOCUS);
  await rolled(/DC 14[\s\S]*穿刺[\s\S]*2 \+ 3 \+ 4 = 9|穿刺[\s\S]*2 \+ 3 \+ 4 = 9[\s\S]*DC 14/u);
  await setup(5, { builtInResourceUsage: { [FOCUS]: 5 } });
  await dice(10);
  await deflect(5);
  await toast(/5 點減為 0 點。不受傷害/u);
  assert.equal(await dialog.count(), 0, "沒有專注點時不詢問反擊");
  await setup(13);
  await deflect(5);
  assert.equal(await dialog.locator("select option").count(), 13, "卸化萬象可卸掉所有類型");
  await button("不反擊").click();
  // 輕身緩落，總覽的提醒也能直接用。
  await setup(5);
  await panel("overview");
  await page.getByRole("button", { name: "減少墜落傷害" }).click();
  await dialog.getByLabel("墜落傷害").fill("25");
  await button("計算傷害").click();
  await toast(/減少 25 點，不受傷害，落地也不會倒地/u);
  assert.equal(await hp(), 20);
  await page.getByRole("button", { name: "減少墜落傷害" }).click();
  await dialog.getByLabel("墜落傷害").fill("30");
  await button("計算傷害").click();
  await button("套用傷害").click();
  await page.waitForFunction(() => TabletopMode.getLifeStatus().currentHp === 15);
  await setup(5, { activeConditions: ["stunned"] });
  assert.ok(await (await action("reaction", "deflect-attacks")).getByRole("button", { name: "結算減傷" }).isDisabled());
}

async function verifyRestoration({ page, button, setup, panel, toast }) {
  const conditions = () => page.evaluate(() => TabletopMode.collectState().activeConditions);
  await setup(10, { activeConditions: ["poisoned", "frightened", "blinded"] });
  await panel("overview");
  await page.getByRole("button", { name: "解除 1 種狀態" }).click();
  await button("解除中毒").click();
  await toast(/清心靜體：已解除中毒/u);
  assert.deepEqual((await conditions()).sort(), ["blinded", "frightened"]);
  await panel("overview");
  await page.getByRole("button", { name: "解除恐慌" }).click();
  assert.deepEqual(await conditions(), ["blinded"]);
  assert.equal(await page.getByRole("button", { name: /^解除/u }).count(), 0);
}

// 比照不屈，含死亡豁免。
async function verifySurvivor({ page, dialog, button, setup, panel, dice, spent, toast, text, fits }) {
  await setup(14);
  await panel("skills");
  await page.getByRole("button", { name: /使用千錘百鍊/u }).click();
  await dialog.locator("select").selectOption("wis");
  await dice(9);
  await button("確認失敗，重擲").click();
  await toast(/千錘百鍊・感知豁免採用新結果 9 \+ 8 = 17/u);
  assert.equal(await spent(), 1);
  await setup(14, { builtInResourceUsage: { [FOCUS]: 14 } });
  await panel("skills");
  assert.equal(await page.getByRole("button", { name: /使用千錘百鍊/u }).count(), 0);
  const saves = () => page.evaluate(() => { const state = TabletopMode.collectState(); return [state.deathSaveSuccesses, state.deathSaveFailures]; });
  const deathSave = () => page.getByRole("button", { name: /死亡豁免/u }).first().click();
  await setup(14, { hp: "0" });
  await panel("overview");
  await dice(2, 15);
  await deathSave();
  assert.match(await text(), /^千錘百鍊[\s\S]*消耗 1 點專注點（14 → 13）/u);
  assert.doesNotMatch(await text(), /undefined|額外/u);
  await button("重擲（2）").click();
  await page.waitForFunction(id => TabletopMode.getBuiltInResourceSpent(id) === 1, FOCUS);
  assert.deepEqual(await saves(), [1, 0]);
  await setup(6, { class: "fighter", subclass: "", hp: "0", __multiclass: { enabled: true, classes: [{ classId: "monk", level: 14 }] } });
  await panel("overview");
  await dice(3, 12);
  await deathSave();
  assert.match(await text(), /^千錘百鍊/u, "戰士未滿 9 級時只有千錘百鍊");
  assert.ok(await fits());
  await button("保留失敗").click();
  assert.deepEqual([await saves(), await spent()], [[0, 1], 0]);
}

const PALM = "monk-quivering-palm";

// 震懾打擊不要求沒穿護甲，徒手與武僧武器都能用。沒勾或未命中就不扣點。
async function verifyStunning({ page, dialog, button, setup, dice, spent, text, fits, history, action }) {
  const attack = (hand = "main") => page.locator(`[data-weapon-resolution="${hand}"]`).first().click();
  const stun = dialog.getByRole("checkbox", { name: /震懾打擊/u });
  const items = [["短矛", "spear"], ["長劍", "longsword"], ["匕首", "dagger"], ["皮甲", "leather"]].map(([itemId, uid]) => ({ uid, itemId, quantity: 1 }));
  const inventory = { __inventory: { version: 1, items } };
  await setup(5);
  await dice(15, 6);
  await attack();
  assert.match(await text(), /震懾打擊：花 1 點專注點[\s\S]*每回合 1 次，剩 5 點。目標體質豁免 DC 14，失敗就震懾/u);
  assert.equal(await stun.isChecked(), false);
  assert.doesNotMatch(await text(), /散打技巧/u, "散打技巧只跟著疾風連擊");
  assert.ok(await fits());
  await stun.check();
  await button("命中").click();
  assert.match(await text(), /6 \+ 4 = 10[\s\S]*震懾打擊；目標進行體質豁免（DC 14）[\s\S]*豁免失敗：震懾[\s\S]*豁免成功：速度減半[\s\S]*專注點剩 4 點。下次攻擊時會提醒你/u);
  assert.equal(await spent(), 1);
  await button("完成").click();
  // 下一次攻擊先問顆數。目標已震懾時可以保留，之後繼續問。
  await attack();
  assert.match(await text(), /震懾打擊：再攻擊同一個目標時有優勢，到你的下個回合開始前/u);
  await dialog.getByRole("checkbox", { name: /目標已震懾/u }).check();
  await button("擲 2 顆取高").click();
  await button("未命中").click();
  assert.equal((await history(1))[0], "2d20 取高+7");
  await attack();
  await button("擲 1 顆").click();
  await button("未命中").click();
  await page.locator(".app-dialog").waitFor({ state: "detached" });
  await attack();
  await stun.check();
  await button("未命中").click();
  await page.locator(".app-dialog").waitFor({ state: "detached" });
  assert.equal(await spent(), 1, "未命中不扣點");
  for (const [level, extra, count] of [[4, {}, 0], [5, { builtInResourceUsage: { [FOCUS]: 5 } }, 0], [5, { ...inventory, mainHand: "短矛" }, 1],
    [5, { ...inventory, mainHand: "短矛", armor: "皮甲" }, 1], [5, { ...inventory, mainHand: "長劍" }, 0]]) {
    await setup(level, extra);
    await attack();
    const single = button("命中");
    await single.waitFor();
    assert.equal(await stun.count(), count, JSON.stringify([level, extra.mainHand, extra.armor]));
    await button("結束，不擲傷害").click();
    await button("完成").click();
  }
  // 手擲攻擊時從動作頁扣點。
  await setup(5, {}, false);
  await (await action("action", "curated-stunning-strike")).getByRole("button", { name: "使用震懾打擊" }).click();
  await button("使用能力").click();
  assert.match(await text(), /體質豁免（DC 14）[\s\S]*專注點剩 4 點/u);
  await button("完成").click();
  assert.equal(await spent(), 1);
}

async function verifyFlurry({ page, dialog, button, setup, action, dice, spent, text, fits, toast }) {
  const start = async (name = "疾風連擊") => (await action("bonus", "focused-aim")).getByRole("button", { name, exact: true }).click();
  const technique = dialog.locator("select");
  await setup(5);
  await dice(15, 6);
  await start();
  await button("使用能力").click();
  assert.equal(await spent(), 1);
  assert.match(await text(), /第 1／2 擊[\s\S]*命中 \+7，傷害 1d8\+4 鈍擊。[\s\S]*可以換目標/u);
  assert.ok(await fits());
  await button("攻擊").click();
  assert.deepEqual(await technique.locator("option").allInnerTexts(), ["選擇效果（可不選）", "截擊", "擊退", "擊倒"]);
  await technique.selectOption("擊倒");
  assert.match(await text(), /目標進行敏捷豁免（DC 14），失敗就倒地/u);
  assert.ok(await fits());
  await button("命中").click();
  assert.match(await text(), /散打技巧・擊倒；目標進行敏捷豁免（DC 14），失敗就倒地/u);
  await button("完成").click();
  // 第二擊改用推撞。推撞沒有攻擊檢定，也就沒有散打技巧。
  assert.match(await text(), /第 2／2 擊/u);
  await button("推撞").click();
  assert.match(await text(), /DC 15/u, "敏捷較高時用敏捷算 DC");
  assert.doesNotMatch(await text(), /散打技巧/u);
  await button("完成").click();
  await page.locator(".app-dialog").waitFor({ state: "detached" });
  assert.equal(await spent(), 1, "整套只扣 1 點");
  assert.equal(await page.getByRole("button", { name: /繼續剩下/u }).count(), 0);
  // 中途停下來可以繼續，不再扣點。未命中直接接下一擊。
  await setup(10);
  await start();
  await button("使用能力").click();
  await button("攻擊").click();
  await button("未命中").click();
  assert.match(await text(), /第 2／3 擊/u);
  await button("先停下來").click();
  await toast(/疾風連擊還剩 2 擊，可從「聚氣凝神」繼續/u);
  await start("繼續剩下 2 擊");
  assert.match(await text(), /第 2／3 擊/u);
  await button("擒抱").click();
  await button("完成").click();
  assert.match(await text(), /第 3／3 擊/u);
  await button("攻擊").click();
  await button("結束，不擲傷害").click();
  await button("完成").click();
  await page.locator(".app-dialog").waitFor({ state: "detached" });
  assert.equal(await spent(), 1);
  // 換角色或休息補回專注點後，剩下的次數作廢。
  await start();
  await button("使用能力").click();
  await button("先停下來").click();
  await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 0, 10), FOCUS);
  assert.equal(await (await action("bonus", "focused-aim")).getByRole("button", { name: /繼續剩下/u }).count(), 0);
  // 流雲步在整套打完後才提醒。
  await setup(11);
  await start();
  await button("使用能力").click();
  for (let index = 0; index < 3; index++) {
    await button("擒抱").click();
    await button("完成").click();
  }
  await toast(/流雲步：現在可以再用御風而行/u);
  // 沒有子職時照樣逐擊結算，只是沒有散打技巧。
  await setup(2, { subclass: "" });
  await dice(15, 6);
  await start();
  await button("使用能力").click();
  await button("攻擊").click();
  await button("命中").waitFor();
  assert.equal(await technique.count(), 0);
  await button("命中").click();
  await button("完成").click();
  await button("先停下來").click();
}

async function verifyPalm({ page, dialog, button, setup, action, panel, dice, spent, text, rolled, fits, toast }) {
  const active = () => page.evaluate(id => TabletopMode.isStateActive(id), PALM);
  const attack = () => page.locator('[data-weapon-resolution="main"]').first().click();
  const palm = dialog.getByRole("checkbox", { name: /震顫掌/u });
  const stun = dialog.getByRole("checkbox", { name: /震懾打擊/u });
  await setup(17, { builtInResourceUsage: { [FOCUS]: 13 } });
  await panel("overview");
  assert.equal(await page.locator(`#tabletop-state-overview [data-tabletop-state="${PALM}"]`).count(), 0, "還沒施加時不占總覽");
  await panel("actions");
  await dice(15, 6);
  await attack();
  assert.ok(await fits());
  await stun.check();
  assert.ok(await palm.isDisabled(), "剩 4 點時不能同時用兩項");
  await stun.uncheck();
  await palm.check();
  assert.ok(await stun.isDisabled());
  await button("命中").click();
  assert.match(await text(), /震顫掌；已施加震動，持續 17 天[\s\S]*專注點剩 0 點/u);
  await button("完成").click();
  assert.deepEqual([await active(), await spent()], [true, 17]);
  // 長短休都保留，存檔讀回後仍在，分享不帶。
  for (const kind of ["shortRest", "longRest"]) {
    const result = await page.evaluate(async kind => TabletopMode.commitRest(kind, {}, TabletopMode.getRestContext({ kind }).token), kind);
    assert.ok(result.ok, result.message);
    assert.equal(await active(), true, kind);
  }
  assert.deepEqual(await page.evaluate(async () => {
    const data = JSON.parse(collectJsonExportText().text);
    validateCharacterState(data);
    const shared = collectShareState().activeStates;
    await applyStateObject(data);
    TabletopMode.setMode("tabletop");
    return [data.activeStates, shared === undefined, TabletopMode.isStateActive("monk-quivering-palm")];
  }), [[{ id: PALM }], true, true]);
  await panel("overview");
  const card = page.locator(`#tabletop-state-overview [data-tabletop-state="${PALM}"]`);
  assert.match(await card.innerText(), /震顫掌[\s\S]*無害結束[\s\S]*引發傷害/u);
  await dice(6);
  await card.getByRole("button", { name: "引發傷害" }).click();
  await button("取消").click();
  assert.equal(await active(), true);
  await card.getByRole("button", { name: "引發傷害" }).click();
  await button("引發傷害").click();
  assert.match(await rolled(/60/u), /DC 17/u);
  assert.equal(await active(), false);
  // 動作頁補記與無害結束。
  await setup(17);
  await (await action("action", "quivering-palm")).getByRole("button", { name: "施加震動" }).click();
  await button("施加震動").click();
  await toast(/已啟動震顫掌，專注點剩餘 13／17/u);
  await (await action("action", "quivering-palm")).getByRole("button", { name: "無害結束" }).click();
  assert.deepEqual([await active(), await spent()], [false, 4]);
  // 已有目標時再施加，只留新的目標。
  await setup(17, { activeStates: [{ id: PALM }] });
  await dice(15, 6);
  await attack();
  assert.match(await text(), /原本的震動會無害結束/u);
  await palm.check();
  await stun.check();
  await button("命中").click();
  await button("完成").click();
  assert.deepEqual([await active(), await spent()], [true, 5]);
  await setup(16);
  await attack();
  await button("命中").waitFor();
  assert.equal(await palm.count(), 0);
  await button("結束，不擲傷害").click();
  await button("完成").click();
}

async function verifyBonusStrike({ page, button, setup, action, dice, text }) {
  const strike = async () => (await action("bonus", "martial-arts-bonus")).getByRole("button", { name: "攻擊結算" });
  await setup(1, { mainHand: "" });
  await dice(15, 6);
  await (await strike()).click();
  await button("命中").click();
  assert.match(await text(), /6 \+ 4 = 10/u);
  await button("完成").click();
  await setup(1, { armor: "皮甲", __inventory: { version: 1, items: [{ uid: "leather", itemId: "皮甲", quantity: 1 }] } });
  assert.ok(await (await strike()).isDisabled());
  assert.match(await (await action("bonus", "martial-arts-bonus")).innerText(), /穿護甲、持盾或拿著武僧武器以外的武器時不能用/u);
  await setup(1, { activeConditions: ["stunned"] });
  assert.ok(await (await strike()).isDisabled());
}

async function verifyMonkActions(browser, url) {
  for (const width of [320, 390]) {
    const sheet = await openMonk(browser, url, width);
    try {
      await verifyEvasion(sheet);
      await verifyRagingMartialArts(sheet);
      await verifyArmoredHints(sheet);
      await verifyInitiative(sheet);
      await verifyFocusCard(sheet);
      await verifyWholeness(sheet);
      await verifyDefense(sheet);
      await verifyRestoration(sheet);
      await verifySurvivor(sheet);
      await verifyStunning(sheet);
      await verifyFlurry(sheet);
      await verifyPalm(sheet);
      await verifyBonusStrike(sheet);
      assert.deepEqual(sheet.errors, []);
    } finally { await sheet.page.close(); }
  }
  console.log("Monk regression passed: Evasion, raging Strength choice, initiative recovery, focus card, healing, damage reduction, conditions, save rerolls, Stunning Strike, Flurry of Blows, Quivering Palm and the bonus strike at 320/390px.");
}

module.exports = { verifyMonkActions };
