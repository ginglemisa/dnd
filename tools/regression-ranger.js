"use strict";

const assert = require("node:assert/strict");
const { clickTabletopUndo, closeDiceRoller, disableClassPrompts, gotoWorkspaceSheet } = require("./regression-workspace");

const DEFENSE = "ranger-superior-hunters-defense";
const PREY_CARD = "dynamic-action-ranger-vdr4tc";
const MARK_CARD = "dynamic-bonus-ranger-curated-hunters-mark";
const DEFENSE_CARD = "dynamic-reaction-ranger-curated-superior-hunters-defense";
const USED = "上一擊用過，同一回合不能再用。";

const armed = (weapon, ammo, quantity) => ({ mainHand: weapon, __inventory: { version: 1, items: [
  { uid: "weapon", itemId: weapon, quantity: 1 }, { uid: "ammo", itemId: ammo, quantity, ammo: true }
] } });

async function openRanger(browser, url, width) {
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
    box: name => dialog.getByRole("checkbox", { name }),
    dialogs: () => page.locator(".app-dialog__surface:visible").count(),
    // 敏捷 +4、感知 +3。marked 表示正在專注獵人印記。
    setup: (level, extra = {}, { dice = true, marked = true } = {}) => page.evaluate(async ([level, extra, dice, marked]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "ranger", subclass: "hunter", level: String(level), race: "human", background: "sage",
        str: "10", dex: "18", con: "14", int: "10", wis: "16", cha: "10", hp: "40", armor: "", mainHand: "短劍", offHand: "",
        "ranger-hunters-prey-colossus-slayer": false, "ranger-hunters-prey-horde-breaker": true,
        "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        "spellcasting-ability": "wis", __spellSlotsUsed: {}, __spellManagement: { version: 2, manual: false, entries: [] },
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, activeStates: [], activeConditions: [],
        temporaryHp: 0, exhaustionLevel: 0, ...extra
      });
      DiceRoller.setEnabled(dice);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopMode.setConcentrationSpellId(marked ? "hunters-mark" : "");
      AppDialog.dismissToasts();
    }, [level, extra, dice, marked]),
    // 依序指定接下來的骰點，用完後固定擲出最後一個數字。
    dice: (...values) => page.evaluate(values => {
      let index = 0;
      crypto.getRandomValues = target => {
        for (let i = 0; i < target.length; i++) target[i] = values[Math.min(index++, values.length - 1)] - 1;
        return target;
      };
    }, values),
    attack: () => page.locator("#tabletop-weapon-summary [data-weapon-resolution=main]").first().click(),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    ammo: () => page.evaluate(() => Inventory.getEntry("ammo").quantity),
    async toast(pattern) {
      const read = () => page.locator("#app-toast").innerText().catch(() => "");
      for (let i = 0; i < 40 && !pattern.test(await read()); i++) await page.waitForTimeout(25);
      assert.match(await read(), pattern);
    },
    async card(tab, key) {
      await page.evaluate(tab => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); TabletopActions.setMode(tab); }, tab);
      const panel = page.locator(`#tabletop-action-panel-${tab}`);
      const option = panel.locator(`[data-action-option-key="${key}"]`);
      if (await option.getAttribute("aria-expanded") !== "true") await option.click();
      return panel.locator(".tabletop-action-description:visible").last();
    },
    panel: name => page.evaluate(name => { AppDialog.dismissToasts(); TabletopMode.setPanel(name); }, name),
    // [目前 HP, 是否生效, 記下的傷害類型]
    defense: () => page.evaluate(id => [TabletopMode.getLifeStatus().currentHp, TabletopMode.isStateActive(id),
      TabletopMode.getActiveStateRecord(id)?.choices?.[id]], DEFENSE),
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

// 卓越狩獵目標跟著獵人印記勾選，傷害給另一個生物，不隨重擊加倍。
async function verifySuperiorPrey({ setup, dice, attack, box, button, text, history, card, dialog, dialogs, fits, page }) {
  await setup(20, { "ranger-hunters-prey-colossus-slayer": true, "ranger-hunters-prey-horde-breaker": false });
  await dice(20, 5, 3);
  await attack();
  await button("擲 1 顆").click();
  assert.equal(await box(/卓越狩獵目標/u).count(), 0, "沒打中標記目標就不列");
  await box(/獵人印記/u).check();
  await box(/卓越狩獵目標.*1d10 力場/u).check();
  await box(/斬殺者/u).check();
  assert.equal(await box(/^重擊/u).isChecked(), true);
  assert.match(await text(), /30 呎內、看得見[\s\S]*重擊時這項不加倍[\s\S]*斬殺者：傷害 \+2d8/u);
  assert.equal(await fits(), true);
  await box(/獵人印記/u).uncheck();
  await box(/獵人印記/u).check();
  assert.equal(await box(/卓越狩獵目標/u).isChecked(), false, "取消印記時一起取消");
  await box(/卓越狩獵目標/u).check();
  await button("命中").click();
  await button("完成").waitFor();
  assert.deepEqual(await history(4), ["2d8", "1d10", "2d10", "2d6+4"], "重擊只加倍武器、印記與斬殺者");
  assert.match(await text(), /卓越狩獵目標（另一個生物）｜力場 \d/u);
  await button("完成").click();
  // 下一擊提醒剛才用過，但不鎖住，因為網站不知道是不是同一回合。
  await attack();
  await button("擲 1 顆").click();
  await box(/獵人印記/u).check();
  assert.equal((await text()).split(USED).length - 1, 2, "斬殺者與卓越狩獵目標都提醒");
  assert.equal(await box(/斬殺者/u).isEnabled(), true);
  await button("未命中").click();
  await attack();
  await button("擲 1 顆").click();
  await box(/獵人印記/u).check();
  assert.doesNotMatch(await text(), /上一擊用過/u, "上一擊沒用就不提醒");
  await button("未命中").click();
  assert.equal(await dialogs(), 0);
  await setup(10);
  await attack();
  await box(/獵人印記/u).check();
  assert.equal(await box(/卓越狩獵目標/u).count(), 0, "11 級起才有");
  await button("未命中").click();
  // 沒從命中視窗勾選時的手動入口。
  await setup(5, { "ranger-hunters-prey-colossus-slayer": true, "ranger-hunters-prey-horde-breaker": false });
  const slayer = await card("action", PREY_CARD);
  assert.match(await slayer.innerText(), /攻擊結算時可直接勾，漏勾才按這裡/u);
  await slayer.getByRole("button", { name: "斬殺者，擲額外傷害" }).click();
  assert.match(await text(), /生命值未滿[\s\S]*勾過，就不用再按/u);
  await button("重擊").click();
  await page.locator("#dice-roller-modal").waitFor();
  assert.deepEqual(await history(1), ["2d8"]);
  await closeDiceRoller(page);
  await attack();
  assert.match(await box(/斬殺者：傷害 \+1d8/u).locator("xpath=..").innerText(), /上一擊用過/u, "手動用過也提醒");
  await button("未命中").click();
}

// 破陣者不看有沒有命中。第二擊用同一把武器，照常扣彈藥，不能再接一擊。
async function verifyHordeBreaker({ page, panel, setup, dice, attack, box, button, text, history, ammo, toast, card, dialog, dialogs, fits }) {
  await setup(17, armed("長弓", "箭矢", 4));
  await dice(10, 9, 4);
  await attack();
  await button("擲 2 顆取高").click();
  assert.equal(await box(/獵人印記/u).isChecked(), true);
  assert.match(await text(), /破陣者：接著再打 1 次[\s\S]*沒打中也能用[\s\S]*5 呎內、打得到/u);
  assert.equal(await fits(), true);
  await box(/破陣者/u).check();
  await button("命中").click();
  await button("完成").waitFor();
  assert.equal(await ammo(), 3, "看完第一擊的結果才開始第二擊");
  await button("完成").click();
  await button("命中").waitFor();
  assert.match(await text(), /^破陣者・長弓（另一個生物）\s/u);
  assert.deepEqual([await box(/破陣者/u).count(), await box(/獵人印記/u).count()], [0, 0], "換了對象，不能再接，也不是標記目標");
  assert.equal(await ammo(), 2);
  await button("命中").click();
  await button("完成").click();
  assert.equal(await dialogs(), 0);
  assert.deepEqual(await history(2), ["1d8+4", "1d20+10"], "第二擊不問精準追獵");
  await attack();
  await button("擲 1 顆").click();
  assert.match(await text(), /上一擊用過/u);
  await box(/破陣者/u).check();
  await button("未命中").click();
  // 第一擊沒打標記目標，第二擊仍可能是，所以照常問精準追獵。
  await button("擲 1 顆").click();
  assert.match(await text(), /^破陣者・長弓（另一個生物）\s/u, "沒打中也能接第二擊");
  assert.equal(await box(/獵人印記/u).count(), 1);
  assert.equal(await ammo(), 0);
  await button("未命中").click();
  assert.equal(await dialogs(), 0);
  // 裝填武器只提醒。彈藥不足時不會開始第二擊。
  await setup(5, armed("輕弩", "弩矢", 1), { marked: false });
  await attack();
  await box(/破陣者/u).waitFor();
  assert.match(await text(), /輕弩要裝填，這個動作不能再射。能忽略裝填才勾/u);
  await box(/破陣者/u).check();
  await button("結束，不擲傷害").click();
  await toast(/破陣者還沒打，可從「狩獵目標」卡使用/u);
  await button("完成").click();
  assert.equal(await dialogs(), 0, "結束這次結算就不接第二擊");
  await setup(5, armed("輕弩", "弩矢", 1), { marked: false });
  await attack();
  await box(/破陣者/u).check();
  await button("未命中").click();
  await toast(/需要弩矢 1 枚/u);
  assert.equal(await dialogs(), 0);
  // 近戰與投擲共用一顆按鈕時，網站不知道是不是丟出去的。
  await setup(5, { mainHand: "手斧" }, { marked: false });
  await attack();
  await box(/破陣者/u).waitFor();
  assert.match(await text(), /如果是丟出去的，能馬上拿回來才勾/u);
  await button("未命中").click();
  // 反應與徒手的攻擊都不適用。
  await setup(5, {}, { marked: false });
  await (await card("reaction", "opportunity-attack")).getByRole("button", { name: /攻擊結算/u }).click();
  await button("擲 1 顆").click();
  await button("命中").waitFor();
  assert.equal(await box(/破陣者/u).count(), 0, "限自己的回合");
  await button("未命中").click();
  await page.evaluate(() => { void TabletopActions.runUnarmedStrike("unarmed", { title: "徒手" }); });
  await button("命中").waitFor();
  assert.equal(await box(/破陣者/u).count(), 0, "徒手打擊不是武器");
  await button("未命中").click();
  // 手動入口列出手上的武器，失能時停用。
  await setup(5, { offHand: "手斧" }, { marked: false });
  const horde = await card("action", PREY_CARD);
  await horde.getByRole("button", { name: "破陣者，再攻擊 1 次" }).click();
  assert.match(await text(), /剛才那把武器[\s\S]*勾過，就不用再按/u);
  assert.equal(await button("用主手短劍攻擊").count(), 1);
  await button("用副手手斧攻擊").click();
  await button("命中").waitFor();
  assert.match(await text(), /^破陣者・手斧（另一個生物）\s/u);
  await button("未命中").click();
  await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["stunned"] }));
  // 動作卡收到 tabletopstatechange 後於下一幀重繪。WebKit 可能在這之前就讀到舊按鈕。
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  assert.equal(await horde.getByRole("button", { name: "破陣者，再攻擊 1 次" }).isDisabled(), true);
  // 手擲時照樣接第二擊，取消手擲不會留下視窗。
  await setup(5, {}, { dice: false, marked: false });
  await attack();
  await dialog.getByRole("spinbutton").fill("15");
  await button("確定").click();
  await box(/破陣者/u).check();
  await button("未命中").click();
  await dialog.getByRole("spinbutton").waitFor();
  assert.match(await text(), /^破陣者・短劍（另一個生物）\s/u);
  await button("取消").click();
  assert.equal(await dialogs(), 0);
  // 真擊術也是用武器攻擊，第二擊改回一般攻擊。
  await setup(5, { int: "16", __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 1 }] },
    __spellManagement: { version: 2, manual: false, entries: [{ spellId: "true-strike", spellClass: "wizard" }] } }, { marked: false });
  await panel("spells");
  await page.locator('#tabletop-selected-spells button[data-spell-id="true-strike"]').first().click();
  await button("施法").click();
  await button("施法").click();
  await box(/破陣者/u).check();
  await button("命中").click();
  await button("完成").click();
  await button("命中").waitFor();
  assert.match(await text(), /^破陣者・短劍（另一個生物）\s[\s\S]*\+ 7 = /u);
  await button("未命中").click();
}

// 反應、傷害與這回合的抗性一起成立，取消與復原也一起退回。
async function verifySuperiorDefense({ page, setup, card, panel, button, dialog, text, toast, defense, fits }) {
  const fill = async (type, amount) => {
    await dialog.getByLabel("傷害類型").selectOption(type);
    await dialog.getByLabel("減半前的傷害").fill(String(amount));
  };
  const overview = page.locator("#tabletop-state-overview");
  await setup(15, { race: "dwarf" });
  await panel("overview");
  assert.equal(await overview.locator(`[data-tabletop-state="${DEFENSE}"]`).count(), 0, "還沒使用時只列在防禦提醒");
  const use = page.getByRole("button", { name: "使用卓越狩獵防禦，結算減半" });
  await use.click();
  assert.equal(await dialog.getByLabel("傷害類型").inputValue(), "", "類型由玩家選");
  assert.equal(await button("計算傷害").isDisabled(), true);
  await dialog.getByLabel("減半前的傷害").fill("9");
  assert.equal(await button("計算傷害").isDisabled(), true, "沒選類型不能繼續");
  await fill("poison", 17);
  assert.match(await text(), /已經有毒素抗性，再用也不會更少/u);
  await fill("fire", 17);
  assert.doesNotMatch(await text(), /已經有/u);
  assert.equal(await fits(), true);
  await button("計算傷害").click();
  assert.match(await text(), /17 點火焰傷害減半為 8 點[\s\S]*還有別種傷害，就加進上面的數字/u);
  await button("取消").click();
  assert.deepEqual(await defense(), [40, false, undefined], "取消不留下抗性");
  await use.click();
  await fill("fire", 17);
  await button("計算傷害").click();
  await dialog.getByRole("spinbutton").fill("11");
  await button("套用傷害").click();
  await toast(/再受到火焰傷害也會減半/u);
  assert.deepEqual(await defense(), [29, true, "fire"], "可在這一步加上其他類型的傷害");
  assert.deepEqual(await page.evaluate(() => TabletopMode.hasResistance("fire")), true);
  const reminders = await page.locator("body").innerText();
  assert.match(reminders, /抗性：[^\n]*火焰/u);
  assert.equal(reminders.split("卓越狩獵防禦・火焰").length, 2, "只列在狀態卡，能力提醒不重複");
  assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "hunters-mark", "頑強追獵不因受傷中斷");
  await overview.getByRole("button", { name: "結算火焰傷害" }).click();
  assert.match(await text(), /不用再花反應/u);
  await dialog.getByRole("spinbutton").fill("9");
  await button("計算傷害").click();
  await button("套用傷害").click();
  assert.deepEqual(await defense(), [25, true, "fire"]);
  await clickTabletopUndo(page);
  assert.deepEqual(await defense(), [29, true, "fire"], "只復原後來那一次");
  // 存讀後保留類型，舊存檔沒記類型時仍可使用。
  await page.evaluate(() => TabletopMode.applyState(TabletopMode.collectState()));
  assert.deepEqual(await defense(), [29, true, "fire"]);
  await page.evaluate(id => TabletopMode.applyState({ activeStates: [{ id }] }), DEFENSE);
  const old = await card("reaction", DEFENSE_CARD);
  assert.match(await old.innerText(), /再受到同類型傷害時按，不用再花反應[\s\S]*結算同類型傷害/u);
  await old.getByRole("button", { name: "結束卓越狩獵防禦" }).click();
  assert.deepEqual((await defense()).slice(1), [false, undefined]);
  // 從反應頁使用後復原，傷害與抗性一起退回。
  await setup(15);
  const reaction = await card("reaction", DEFENSE_CARD);
  assert.match(await reaction.innerText(), /先別扣 HP，這裡會一起扣/u);
  await reaction.getByRole("button", { name: /結算減半/u }).click();
  await fill("cold", 20);
  await button("計算傷害").click();
  await button("套用傷害").click();
  assert.deepEqual(await defense(), [30, true, "cold"]);
  await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("overview"); });
  await clickTabletopUndo(page);
  assert.deepEqual(await defense(), [40, false, undefined]);
  // 視窗開著時失能，就不能再用反應。
  await card("reaction", DEFENSE_CARD);
  await reaction.getByRole("button", { name: /結算減半/u }).click();
  await fill("cold", 20);
  await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["stunned"] }));
  await button("計算傷害").click();
  await toast(/剛才有變動/u);
  assert.deepEqual(await defense(), [40, false, undefined]);
  assert.equal(await reaction.getByRole("button", { name: /結算減半/u }).isDisabled(), true);
}

// 附贈頁的獵人印記卡沿用法術頁的施放與轉移。
async function verifyMarkCard({ page, setup, card, button, text, toast, panel, dialog }) {
  const concentration = () => page.evaluate(() => TabletopMode.getConcentrationSpellId());
  await setup(5, {}, { marked: false });
  const mark = await card("bonus", MARK_CARD);
  assert.match(await mark.innerText(), /1d6 力場[\s\S]*免費次數剩 3／3/u);
  await mark.getByRole("button", { name: "施放獵人印記" }).click();
  await button("施法").click();
  await mark.getByRole("button", { name: "轉移印記" }).waitFor();
  assert.equal(await concentration(), "hunters-mark");
  await mark.getByRole("button", { name: "轉移印記" }).click();
  assert.match(await text(), /HP 降到 0[\s\S]*90 呎內[\s\S]*不花免費次數或法術位/u);
  await button("使用附贈動作").click();
  await toast(/已轉移獵人印記/u);
  await mark.getByRole("button", { name: "重新施放" }).click();
  assert.match(await text(), /原目標倒下後，按「轉移印記」就能換目標，不用重新施放/u);
  await button("取消").click();
  assert.deepEqual(await page.evaluate(() => Object.values(collectStateObject().__spellManagement.freeUses)), [1], "轉移與取消都不扣次數");
  await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["stunned"] }));
  assert.equal(await concentration(), "", "失能中斷專注");
  assert.equal(await mark.getByRole("button", { name: "施放獵人印記" }).isDisabled(), true);
  // 13 級起受傷不會中斷專注，專注卡改成說明。
  const focus = page.locator("#tabletop-concentration-overview");
  for (const [level, shown] of [[12, true], [13, false]]) {
    await setup(level);
    await panel("overview");
    // 專注卡在下一個畫面才重畫，等到這個等級該有的內容再比對。
    await focus.getByText(shown ? "擲體質豁免" : /頑強追獵/u).waitFor();
    assert.equal(await focus.getByRole("button", { name: /體質豁免/u }).count(), shown ? 1 : 0);
    assert.equal(/頑強追獵：受傷不會中斷這項專注/u.test(await focus.innerText()), !shown);
  }
  await page.evaluate(() => TabletopMode.setConcentrationSpellId("bless"));
  await focus.getByRole("button", { name: /祝福術專注體質豁免/u }).waitFor();
}

async function verifyReminders({ setup, card, button, text }) {
  await setup(17);
  const opportunity = await card("reaction", "opportunity-attack");
  await opportunity.getByRole("button", { name: /攻擊結算/u }).click();
  assert.match(await text(), /精準追獵：攻擊有獵人印記的目標時有優勢/u);
  await button("取消").click();
  await setup(16);
  await (await card("reaction", "opportunity-attack")).getByRole("button", { name: /攻擊結算/u }).click();
  assert.doesNotMatch(await text(), /精準追獵/u);
  await button("取消").click();
  await setup(10, { temporaryHp: 8 });
  const tireless = await card("action", "dynamic-action-ranger-curated-tireless");
  await tireless.locator(".tabletop-action-resource-use").click();
  assert.match(await text(), /獲得 1d8\+3 點臨時 HP。\s*目前有 8 點臨時 HP，兩者不相加/u);
  await button("取消").click();
}

// 分成幾段各開一頁，失敗時可以只重跑那一段。
function onRanger(name, ...checks) {
  const run = async (browser, url) => {
    const ranger = await openRanger(browser, url, 360);
    try {
      for (const check of checks) await check(ranger);
      assert.deepEqual(ranger.errors, []);
    } finally {
      await ranger.page.close();
    }
  };
  return Object.defineProperty(run, "name", { value: name });
}

const rangerChecks = [
  onRanger("verifyRangerStrikes", verifySuperiorPrey),
  onRanger("verifyRangerHorde", verifyHordeBreaker),
  onRanger("verifyRangerDefense", verifySuperiorDefense),
  onRanger("verifyRangerMark", verifyMarkCard, verifyReminders)
];

module.exports = { rangerChecks };
