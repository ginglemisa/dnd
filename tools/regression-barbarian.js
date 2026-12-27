"use strict";

const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet, missedNotice } = require("./regression-workspace");

const RAGE = "barbarian-rage";
const PERSISTENT = "barbarian-persistent-rage";

async function openBarbarian(browser, url, width) {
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
    setup: (level, extra = {}, rage = true) => page.evaluate(async ([level, extra, rage, id]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "barbarian", subclass: "berserker", level: String(level), race: "human", background: "soldier",
        str: "18", dex: "14", con: "16", int: "10", wis: "12", cha: "10", hp: "60", armor: "", mainHand: "巨斧", offHand: "",
        "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, activeStates: rage ? [{ id }] : [],
        activeConditions: [], exhaustionLevel: 0, ...extra
      });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      AppDialog.dismissToasts();
    }, [level, extra, rage, RAGE]),
    // 依序指定接下來的骰點，用完後固定擲出最後一個數字。
    dice: (...values) => page.evaluate(values => {
      let index = 0;
      crypto.getRandomValues = target => {
        for (let i = 0; i < target.length; i++) target[i] = values[Math.min(index++, values.length - 1)] - 1;
        return target;
      };
    }, values),
    spent: key => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    // 視窗關閉後才擲骰，等到訊息出現再比對。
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
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

const RECKLESS_KEY = "dynamic-action-class-8jjnkp";

async function verifyReckless({ page, dialog, button, setup, dice, action, history, fits }) {
  const start = async () => {
    await (await action("action", RECKLESS_KEY)).getByRole("button", { name: /使用能力/u }).click();
    await dialog.waitFor();
  };
  const frenzy = dialog.getByRole("checkbox", { name: /狂怒/u });
  const effects = dialog.getByRole("combobox", { name: /殘暴打擊效果/u });

  await setup(5);
  assert.equal(await page.locator('#tabletop-action-panel-action [data-action-option-key$="ekb4kt"]').count(), 0, "狂怒併入魯莽攻擊後不另列按鈕");
  const description = await action("action", RECKLESS_KEY);
  assert.match(await description.innerText(), /魯莽攻擊[\s\S]*狂怒/u);
  await start();
  assert.match(await dialog.innerText(), /之後的力量攻擊也從這裡擲[\s\S]*擲 2 顆取高\n一般選這個[\s\S]*擲 1 顆\n這次攻擊有劣勢時選/u);
  assert.doesNotMatch(await dialog.innerText(), /殘暴打擊/u, "9 級前沒有殘暴打擊");
  assert.match(await dialog.innerText(), /用力量，命中 \+7，傷害 1d12\+6 揮砍/u, "已計入狂暴傷害");
  await dice(3, 20, 6);
  await button("擲命中").click();
  assert.ok(await dialog.getByLabel("重擊（傷害骰加倍）").isChecked(), "取高的原骰 20 自動視為重擊");
  assert.equal(await frenzy.isChecked(), false);
  assert.match(await dialog.innerText(), /本回合第一次命中：加狂怒 4d6 揮砍傷害\n每回合只加 1 次/u);
  await dialog.getByLabel("重擊（傷害骰加倍）").uncheck();
  assert.match(await dialog.innerText(), /加狂怒 2d6 揮砍傷害/u);
  await frenzy.check();
  assert.ok(await fits());
  await button("命中").click();
  assert.match(await dialog.innerText(), /近戰武器命中檢定 3、20 取高 \+ 7 = 27[\s\S]*狂怒｜揮砍[\s\S]*再按一次「魯莽攻擊」/u);
  assert.deepEqual(await dialog.locator("li strong").allTextContents(), ["27", "12", "12"], "只有命中與傷害的總值加粗");
  assert.doesNotMatch(await dialog.innerText(), /報給 DM/u, "已確認命中後不再重複提醒");
  assert.deepEqual(await history(3), ["2d6", "1d12+6", "2d20 取高+7"]);
  await button("完成").click();

  // 另有劣勢時只擲 1 顆，仍算用了魯莽攻擊。未命中不擲傷害。
  await start();
  await dialog.getByRole("radio", { name: /^擲 1 顆/u }).check();
  await button("擲命中").click();
  assert.equal(await frenzy.count(), 1);
  await frenzy.check();
  await button("未命中").click();
  assert.deepEqual(await history(1), ["1d20+7"]);
  assert.doesNotMatch(await dialog.innerText(), /狂怒｜/u);
  await button("完成").click();

  // 殘暴打擊不需要狂暴，17 級可選兩種不同效果。
  await setup(17, {}, false);
  await start();
  await dialog.getByRole("radio", { name: /殘暴打擊/u }).check();
  assert.ok(await fits());
  await button("擲命中").click();
  assert.equal(await frenzy.count(), 0, "沒有狂暴就沒有狂怒");
  assert.equal(await effects.count(), 2);
  assert.deepEqual(await effects.first().locator("option").allTextContents(), ["選擇效果（可不選）", "猛力一擊", "斷筋一擊", "踉蹌一擊", "破甲一擊"]);
  await effects.first().selectOption("猛力一擊");
  assert.ok(await effects.last().locator('option[value="猛力一擊"]').evaluate(item => item.disabled));
  await effects.last().selectOption("破甲一擊");
  await dialog.getByLabel("重擊（傷害骰加倍）").check();
  assert.match(await dialog.innerText(), /殘暴打擊：額外 4d10 揮砍傷害/u);
  assert.ok(await fits(), "窄螢幕展開兩種效果不會橫向溢位");
  await button("命中").click();
  assert.match(await dialog.innerText(), /殘暴打擊｜揮砍/u);
  assert.deepEqual((await dialog.locator("li strong").allTextContents()).slice(-2), ["猛力一擊", "破甲一擊"], "每個效果各列一項");
  assert.deepEqual(await history(3), ["4d10", "2d12+4", "1d20+10"]);
  await button("完成").click();

  await setup(9);
  await start();
  await dialog.getByRole("radio", { name: /殘暴打擊/u }).check();
  await button("擲命中").click();
  assert.deepEqual([await effects.count(), await frenzy.count()], [1, 1], "狂怒與殘暴打擊可加在同一下");
  await button("結束，不擲傷害").click();
  await button("完成").click();

  // 弓不能用力量，只剩徒手。飛鏢有靈巧，可以用力量投擲。
  const sources = () => page.evaluate(() => TabletopActions.getAttackChoices({ strength: true }).map(item =>
    [item.label, item.attack.ability, item.attack.damage.map(part => part.expression ?? part.fixed).join("＋")]));
  await setup(5, { mainHand: "短弓" });
  assert.deepEqual((await sources()).map(item => item[0]), ["徒手"]);
  await setup(5, { mainHand: "飛鏢", dex: "20" });
  assert.deepEqual((await sources())[0].slice(1), ["str", "1d4+6"], "敏捷較高時，魯莽攻擊仍用力量");
  await setup(5, { subclass: "", mainHand: "巨斧" });

  // 停用擲骰時由玩家輸入總值，並提醒擲 2 顆。
  await setup(5);
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await start();
  await button("擲命中").click();
  assert.match(await dialog.innerText(), /擲 2 顆取高/u);
  await button("取消").click();
  await page.evaluate(() => DiceRoller.setEnabled(true));
}

async function verifyMelee({ page, dialog, button, setup, action, history, dice, spent }) {
  const open = async key => {
    await (await action("reaction", key)).getByRole("button", { name: /攻擊結算/u }).click();
    await dialog.waitFor();
  };
  await setup(10);
  for (const key of ["curated-retaliation", "opportunity-attack"]) {
    await open(key);
    assert.doesNotMatch(await dialog.innerText(), /魯莽|狂怒|殘暴/u, "反應攻擊只選顆數");
    await dice(4, 15, 5);
    await button("擲 2 顆取高").click();
    assert.doesNotMatch(await dialog.innerText(), /狂怒|殘暴/u);
    await button("命中").click();
    await button("完成").click();
    assert.deepEqual(await history(2), ["1d12+7", "2d20 取高+8"], key);
  }
  await setup(10, { activeConditions: ["poisoned"] });
  await open("opportunity-attack");
  assert.match(await dialog.innerText(), /劣勢：中毒/u);
  assert.ok(await button("擲 2 顆取高").isDisabled());
  await dice(4, 15);
  await button("擲 2 顆取低").click();
  await button("未命中").click();
  assert.deepEqual(await history(1), ["2d20 取低+8"]);

  // 借用狂暴的次數測試可消耗資源的優勢。只有普通單骰能再買優勢，抵銷或放棄優勢都不能。
  const original = await page.evaluateHandle(() => window.getD20FeatureOptions);
  try {
    await page.evaluate(() => {
      window.getD20FeatureOptions = () => [{ name: "測試優勢", resourceKey: "barbarian-rage" }];
    });
    await open("opportunity-attack");
    await button("擲 1 顆").click();
    await button("未命中").click();
    assert.deepEqual([await spent(RAGE), ...await history(1)], [0, "1d20+8"]);
    await setup(10, {}, false);
    await (await action("action", RECKLESS_KEY)).getByRole("button", { name: /使用能力/u }).click();
    await dialog.getByRole("radio", { name: /殘暴打擊/u }).check();
    await button("擲命中").click();
    await button("未命中").click();
    await button("完成").click();
    assert.equal(await spent(RAGE), 0);
    for (const [index, key] of ["opportunity-attack", "curated-retaliation"].entries()) {
      await open(key);
      await button("擲 1 顆").click();
      await button("測試優勢，擲 2 顆取高").click();
      await button("未命中").click();
      assert.deepEqual([await spent(RAGE), ...await history(1)], [index + 1, "2d20 取高+8"]);
    }
  } finally {
    await original.evaluate(value => { window.getD20FeatureOptions = value; });
    await original.dispose();
  }
  await setup(10, { mainHand: "短弓" });
  assert.deepEqual(await page.evaluate(() => TabletopActions.getAttackChoices({ melee: true }).map(item => item.label)), ["徒手"]);
  await setup(10, { activeConditions: ["stunned"] }, false);
  assert.ok(await (await action("reaction", "opportunity-attack")).getByRole("button", { name: /攻擊結算/u }).isDisabled());

  // 靈巧武器只在狂暴中且敏捷調整值高於力量調整值時詢問。
  const attack = page.locator('[data-weapon-resolution="main"]').first();
  await setup(9, { mainHand: "匕首", str: "16", dex: "18" });
  await attack.click();
  assert.match(await dialog.innerText(), /匕首用哪一項屬性[\s\S]*敏捷：命中 \+8，傷害 1d4\+4\n力量：命中 \+7，傷害 1d4\+6（已含狂暴傷害）/u);
  await dice(12, 3);
  await button("用力量").click();
  await button("命中").click();
  await button("完成").click();
  assert.deepEqual(await history(2), ["1d4+6", "1d20+7"]);
  for (const [extra, rage] of [[{ str: "16", dex: "17" }, true], [{ str: "16", dex: "18" }, false]]) {
    await setup(9, { mainHand: "匕首", ...extra }, rage);
    await attack.click();
    assert.doesNotMatch(await dialog.innerText(), /用哪一項屬性/u);
    await button("未命中").click();
    assert.equal(await missedNotice(page), "主手匕首・攻擊：未命中。");
  }

  // 飛鏢依靈巧取較高的調整值。沒有靈巧的遠程武器仍用敏捷。
  for (const [mainHand, str, dex, ability] of [["飛鏢", "18", "14", "str"], ["飛鏢", "14", "18", "dex"], ["短弓", "18", "14", "dex"]]) {
    await setup(1, { mainHand, str, dex }, false);
    assert.equal(await page.evaluate(() => TabletopActions.getResolutionAttack({ kind: "weapon", hand: "main" }).ability), ability, mainHand);
  }
}

async function verifyChecks({ page, dialog, button, setup, dice, panel, history, spent, toast }) {
  const skill = name => page.locator(".tabletop-skill-value button").filter({ hasText: name });
  const save = name => page.locator(".tabletop-saving-throw button").filter({ hasText: name });
  await setup(18);
  await panel("skills");
  await dice(2, 5);
  await skill("運動").click();
  assert.match(await dialog.innerText(), /優勢來源：狂暴/u);
  await button("擲 2 顆取高").click();
  assert.deepEqual(await history(1), ["2d20 取高+4"]);
  await toast(/可用不屈之力，總值算 18/u);
  await save("力量").click();
  await button("擲 1 顆").click();
  await toast(/力量豁免[\s\S]*可用不屈之力，總值算 18/u);
  await save("敏捷").click();
  assert.match(await dialog.innerText(), /優勢來源：險境感知/u);
  await button("擲 2 顆取高").click();
  assert.match((await history(1))[0], /^2d20 取高/u);

  await skill("察覺").click();
  assert.match(await dialog.innerText(), /感知 \+1，擲 1 顆[\s\S]*力量 \+4，擲 1 顆[\s\S]*力量 \+4，擲 2 顆取高/u);
  await page.evaluate(() => AppDialog.dismissToasts());
  await button("感知 +1，擲 1 顆").click();
  assert.deepEqual(await history(1), ["1d20+1"]);
  await toast(/察覺技能檢定/u);
  assert.doesNotMatch(await page.locator("#app-toast").innerText(), /不屈之力/u, "原屬性的檢定不適用不屈之力");
  await skill("察覺").click();
  await button("力量 +4，擲 2 顆取高").click();
  await toast(/察覺技能檢定（力量）[\s\S]*不屈之力/u);
  await setup(5, { armor: "鱗甲" });
  await panel("skills");
  await skill("隱匿").click();
  assert.match(await dialog.innerText(), /劣勢抵銷，擲 1 顆。劣勢來源：[^。]*鱗甲/u);
  await button("取消").click();
  await setup(5, {}, false);
  await panel("skills");
  await skill("察覺").click();
  assert.equal(await dialog.count(), 0, "沒有狂暴時直接擲");

  // 固定優勢和這次可能適用的劣勢只問一次，來源也只列一次。
  const demon = { uid: "demon", itemId: "皮甲", quantity: 1, attuned: true, magic: { id: "demon-armor" } };
  await setup(5, { armor: "惡魔護甲（皮甲）", __inventory: { version: 1, items: [demon] } }, false);
  await panel("skills");
  await save("敏捷").click();
  const danger = await dialog.innerText();
  assert.equal(danger.match(/險境感知/gu)?.length, 1);
  assert.match(danger, /惡魔護甲[^\n]*對抗惡魔法術與特殊能力的豁免有劣勢/u);
  await button("擲 1 顆").click();
  assert.deepEqual(await history(1), ["1d20+2"]);
  await setup(3, { class: "fighter", subclass: "champion", activeConditions: ["frightened"] }, false);
  await panel("skills");
  await skill("運動").click();
  const athlete = await dialog.innerText();
  assert.equal(athlete.match(/運動健將/gu)?.length, 1);
  assert.match(athlete, /恐慌：看得見恐懼來源時有劣勢/u);
  await button("擲 2 顆取高").click();
  assert.deepEqual(await history(1), ["2d20 取高+4"]);

  // 持久狂暴與先攻顆數在同一個視窗。取消不扣次數，也不擲骰。
  const initiative = page.locator("#tabletop-initiative button").first();
  const usage = [[RAGE, 3], [PERSISTENT, 0]];
  await setup(15, { builtInResourceUsage: { [RAGE]: 3 } }, false);
  await panel("overview");
  await initiative.click();
  assert.match(await dialog.innerText(), /先攻有優勢[\s\S]*狂暴剩 2／5 次。可用「持久狂暴」全部恢復，用過後要長休才能再用/u);
  assert.match(await dialog.innerText(), /遭到突襲時，先攻有劣勢/u);
  await button("取消").click();
  for (const [key, count] of usage) assert.equal(await spent(key), count);
  await initiative.click();
  await button("不恢復，直接擲").click();
  assert.deepEqual([await spent(RAGE), await spent(PERSISTENT), (await history(1))[0]], [3, 0, "2d20 取高+2"]);
  await initiative.click();
  await dialog.getByRole("checkbox").check();
  await button("恢復並擲先攻").click();
  assert.deepEqual([await spent(RAGE), await spent(PERSISTENT), (await history(1))[0]], [0, 1, "1d20+2"]);
  await toast(/狂暴已恢復至 5／5 次/u);
  await page.evaluate(() => AppDialog.dismissToasts());
  await initiative.click();
  assert.doesNotMatch(await dialog.innerText(), /持久狂暴/u, "用過後只詢問顆數");
  assert.match(await dialog.innerText(), /遭到突襲時，先攻有劣勢/u);
  await button("擲 1 顆").click();
}

async function verifyRageAndRest({ page, dialog, button, setup, action, spent, toast }) {
  const note = (level, extra) => setup(level, extra, false).then(() => page.evaluate(id => TabletopMode.startState(id).message, RAGE));
  assert.match(await note(7), /本能飛撲：現在可移動最多 20 呎/u);
  await toast(/本能飛撲：現在可移動最多 20 呎/u);
  assert.match(await note(7, { exhaustionLevel: 1 }), /最多 17 呎/u, "力竭先減速度再減半");
  assert.doesNotMatch(await note(7, { activeConditions: ["grappled"] }), /本能飛撲/u);
  assert.doesNotMatch(await note(6), /本能飛撲/u);

  await setup(14, { builtInResourceUsage: { "barbarian-intimidating-presence": 1 } });
  const recover = (await action("bonus", "curated-intimidating-presence")).locator(".tabletop-action-secondary-use");
  await recover.click();
  await dialog.locator(".app-dialog__button--primary").click();
  assert.deepEqual([await spent("barbarian-intimidating-presence"), await spent(RAGE)], [0, 1]);

  // 野蠻人與戰士每次長休只換 1 種，聖騎士可以全換。
  const picks = { "barbarian-weapon-mastery-pick-1": "巨斧", "barbarian-weapon-mastery-pick-2": "手斧" };
  await setup(1, picks, false);
  const rest = await page.evaluate(async () => {
    const attempt = async changes => {
      const context = TabletopMode.getRestContext({ kind: "longRest" });
      const groups = context.optionGroups.filter(item => item.mastery);
      const free = groups[0].choices.map(item => item.value).filter(value => value && !groups.some(item => item.value === value));
      const options = Object.fromEntries(groups.slice(0, changes).map((item, index) => [item.key, free[index]]));
      const result = await TabletopMode.commitRest("longRest", { options }, context.token);
      return [groups.length, result.ok, result.reason || result.message || ""];
    };
    return [await attempt(2), await attempt(1)];
  });
  assert.deepEqual([rest[0][0], rest[0][1], rest[1][1]], [2, false, true]);
  assert.match(rest[0][2], /只能替換 1 種/u);
  assert.deepEqual(await page.evaluate(async () => {
    const result = {};
    for (const className of ["fighter", "paladin"]) {
      await applyStateObject({ class: className, level: "1", subclass: "" });
      result[className] = TabletopMode.getRestContext({ kind: "longRest" }).optionGroups.filter(item => item.mastery).map(item => Boolean(item.replaceOne));
    }
    return result;
  }), { fighter: [true, true, true], paladin: [false, false] });

  // 休息視窗換好一格後鎖住同組其他格，換回原武器即可改換另一種。
  await setup(1, picks, false);
  await page.evaluate(() => { TabletopMode.setPanel("resources"); });
  await page.locator("#tabletop-resource-tab-rest").click();
  await page.locator("#tabletop-rest-resources").getByRole("button", { name: /長休/u }).first().click();
  const selects = dialog.getByRole("combobox", { name: /武器精通/u });
  assert.equal(await selects.count(), 2);
  await selects.first().selectOption("戰斧");
  assert.ok(await selects.last().isDisabled());
  await selects.first().selectOption("巨斧");
  assert.equal(await selects.last().isDisabled(), false);
  await button("取消").click();
}

async function verifyBarbarianActions(browser, url) {
  for (const width of [320, 720]) {
    const context = await openBarbarian(browser, url, width);
    try {
      await verifyReckless(context);
      if (width === 320) {
        await verifyMelee(context);
        await verifyChecks(context);
        await verifyRageAndRest(context);
      }
      assert.deepEqual(context.errors, []);
    } finally {
      await context.page.close();
    }
  }
  console.log("Barbarian: Reckless Attack, Frenzy, Brutal Strike, reactions, advantage prompts, Primal Knowledge, Indomitable Might, Persistent Rage and rest mastery passed.");
}

module.exports = { verifyBarbarianActions };
