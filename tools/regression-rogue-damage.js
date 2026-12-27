"use strict";
const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet, missedNotice } = require("./regression-workspace");

async function verifyRogueDamage(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(String(error)));
  const setup = (level, extra = {}) => page.evaluate(([level, extra]) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "rogue", subclass: "thief", level: String(level), race: "human", background: "soldier",
      str: "18", dex: "16", con: "14", hp: "20", "weapon-attack-automation": true, mainHand: "匕首", offHand: "",
      __multiclass: { enabled: false, classes: [] }, ...extra });
    DiceRoller.setEnabled(true);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
  }, [level, extra]);
  const attack = page.locator('#tabletop-weapon-summary [data-weapon-resolution="main"]').first();
  const dialog = page.locator(".app-dialog__surface:visible");
  const sneak = dialog.getByRole("checkbox", { name: /^偷襲/u });
  const critical = dialog.getByLabel("重擊（傷害骰加倍）");
  const effects = dialog.getByRole("combobox", { name: /^靈巧打擊/u });
  const options = () => effects.first().locator("option").evaluateAll(elements => elements.map(item => item.value));
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const recent = count => page.evaluate(size => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")).slice(0, size)
    .map(row => row.expression), count);
  const fits = () => dialog.evaluate(element => [element, element.querySelector(".app-dialog__body")]
    .every(node => node.scrollWidth <= node.clientWidth + 1));

  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    await setup(1);
    await attack.click();
    assert.equal(await sneak.isChecked(), false);
    await sneak.check();
    await critical.uncheck();
    assert.equal(await effects.count(), 0);
    await decide("命中");
    assert.match(await dialog.innerText(), /偷襲｜穿刺/u);
    assert.deepEqual(await recent(2), ["1d6", "1d4+4"], "靈巧武器即使用力量也可偷襲");
    await decide("完成");

    await setup(5);
    await attack.click();
    await sneak.check();
    assert.equal(await effects.count(), 1);
    assert.deepEqual(await options(), ["", "淬毒", "摔絆", "撤步"]);
    await effects.selectOption("淬毒");
    await critical.check();
    assert.match(await dialog.innerText(), /偷襲傷害 4d6[\s\S]*製毒師工具.*體質豁免.*DC 14/u);
    await decide("命中");
    assert.match(await dialog.innerText(), /中毒 1 分鐘.*重做豁免/u);
    assert.deepEqual(await recent(2), ["4d6", "2d4+4"], "重擊只加倍扣除消耗後的偷襲骰");
    await decide("完成");
    for (const outcome of ["未命中", "結束，不擲傷害"]) {
      await attack.click();
      assert.equal(await sneak.isChecked(), false, "每擊分別選擇");
      await sneak.check();
      await effects.selectOption("撤步");
      await decide(outcome);
      if (outcome === "未命中") assert.doesNotMatch(await missedNotice(page), /撤步|偷襲/u);
      else {
        assert.doesNotMatch(await dialog.innerText(), /撤步|偷襲｜/u);
        await decide("完成");
      }
      assert.match((await recent(1))[0], /^1d20/u);
    }

    await setup(9);
    await attack.click();
    await sneak.check();
    assert.deepEqual(await options(), ["", "淬毒", "摔絆", "撤步", "伏擊"]);
    await effects.selectOption("伏擊");
    assert.match(await dialog.innerText(), /網站沒有記錄你在躲藏。因躲藏而隱形時才能用，否則會白花 1d6/u);
    await sneak.uncheck();
    await decide("命中");
    assert.doesNotMatch(await dialog.innerText(), /伏擊|偷襲｜/u);
    await decide("完成");

    await setup(3, { class: "fighter", subclass: "champion",
      __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 11, subclassId: "thief" }] } });
    await attack.click();
    await sneak.check();
    await critical.uncheck();
    assert.equal(await effects.count(), 1, "選好第一種才出現第二個選單");
    assert.deepEqual(await options(), ["", "淬毒", "摔絆", "撤步", "伏擊"]);
    await effects.first().selectOption("摔絆");
    assert.equal(await effects.count(), 2);
    assert.ok(await effects.last().locator('option[value="摔絆"]').evaluate(item => item.disabled));
    await effects.last().selectOption("伏擊");
    assert.ok(await fits(), "窄螢幕展開兩種效果不會橫向溢位");
    await decide("命中");
    assert.match(await dialog.innerText(), /大型或更小.*敏捷豁免.*DC 16.*倒地.*伏擊/su);
    assert.equal((await recent(1))[0], "4d6", "偷襲骰看盜賊等級，豁免 DC 用角色總熟練加值");
    await decide("完成");

    await page.setViewportSize({ width: 1280, height: 820 });
    await setup(14);
    await attack.click();
    await sneak.check();
    await critical.uncheck();
    assert.deepEqual(await options(), ["", "淬毒", "摔絆", "撤步", "伏擊", "恍神", "悶棍", "障目"]);
    await effects.first().selectOption("悶棍");
    assert.ok(await effects.last().locator('option[value="恍神"]').evaluate(item => item.disabled), "花費不得超過可用偷襲骰");
    await effects.last().selectOption("摔絆");
    assert.match(await dialog.innerText(), /沒有偷襲傷害（用掉 7d6）。這回合仍算用過偷襲。/u);
    assert.ok(await fits());
    await decide("命中");
    assert.match(await dialog.innerText(), /偷襲骰全部用掉，沒有額外傷害；這回合已用過偷襲.*靈巧打擊・悶棍.*昏迷.*任何傷害.*靈巧打擊・摔絆/su);
    assert.deepEqual(await recent(2), ["1d4+4", "1d20+9"], "花完偷襲骰時不擲 0d6");
    await decide("完成");

    await setup(5, { mainHand: "短矛" });
    await page.locator('#tabletop-weapon-summary [data-weapon-resolution="main"]').filter({ hasText: "投擲" }).click();
    await critical.uncheck();
    assert.equal(await sneak.count(), 0, "投擲非靈巧近戰武器不提供偷襲");
    await decide("命中");
    assert.equal((await recent(1))[0], "1d6+4");
    await decide("完成");
    await setup(5, { mainHand: "短弓" });
    await page.evaluate(() => {
      Inventory.add([{ itemId: "箭矢", quantity: 2 }]);
      Inventory.setAmmo(Inventory.entries().find(item => item.itemId === "箭矢").uid, true);
      DiceRoller.setEnabled(false);
    });
    await attack.click();
    const manual = dialog.getByLabel("手動擲骰總值");
    await manual.fill("16");
    await decide("確定");
    await sneak.check();
    await effects.selectOption("撤步");
    await decide("命中");
    await manual.fill("5");
    await decide("確定");
    assert.match(await dialog.innerText(), /偷襲｜穿刺[\s\S]*擲 2d6，輸入總值。/u);
    await manual.fill("8");
    await decide("確定");
    assert.match(await dialog.innerText(), /偷襲｜穿刺 8.*靈巧打擊・撤步：你可以立刻移動最多 15 呎，不引發藉機攻擊/su);
    await decide("完成");

    // 兼職野蠻人的殘暴打擊傷害也要先列完，再處理靈巧打擊的豁免。
    await page.evaluate(() => DiceRoller.setEnabled(true));
    await setup(9, { class: "barbarian", subclass: "berserker",
      __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 5, subclassId: "thief" }] } });
    const reckless = page.locator('#tabletop-action-panel-action [data-action-option-key="dynamic-action-class-8jjnkp"]');
    if (await reckless.getAttribute("aria-pressed") !== "true") await reckless.click();
    await page.locator("#tabletop-action-panel-action .tabletop-action-resource-use:visible").click();
    await dialog.getByRole("radio", { name: /殘暴打擊/u }).check();
    await decide("擲命中");
    await sneak.check();
    await effects.selectOption("摔絆");
    await decide("命中");
    assert.match(await dialog.innerText(), /偷襲｜穿刺.*殘暴打擊｜穿刺.*靈巧打擊・摔絆.*敏捷豁免/su);
    await decide("完成");

    // 用反應攻擊時說明別人的回合也能用。
    await setup(5);
    await page.evaluate(() => TabletopActions.setMode("reaction"));
    const opportunity = page.locator('#tabletop-action-panel-reaction [data-action-option-key="opportunity-attack"]');
    if (await opportunity.getAttribute("aria-pressed") !== "true") await opportunity.click();
    await page.locator("#tabletop-action-panel-reaction .tabletop-action-resource-use:visible").click();
    await decide("擲 1 顆");
    assert.match(await dialog.innerText(), /每回合 1 次，別人的回合也能用/u);
    await decide("結束，不擲傷害");
    await decide("完成");

    // 穩定瞄準後撤步移動不了，只提醒、不禁選。
    await page.evaluate(() => { TabletopActions.setMode("action"); TabletopMode.startState("rogue-steady-aim", { silent: true }); });
    await attack.click();
    await decide("擲 2 顆取高");
    await sneak.check();
    await effects.selectOption("撤步");
    assert.match(await dialog.innerText(), /你用過穩定瞄準，這回合速度是 0，不能移動。選了仍會用掉 1d6/u);
    await decide("命中");
    assert.match(await dialog.innerText(), /靈巧打擊・撤步：你用過穩定瞄準，這回合速度是 0，不能移動。$/mu);
    await decide("完成");
    await page.evaluate(() => TabletopMode.endState("rogue-steady-aim"));

    // 動作卡的手動入口，沿用同一組選項。
    const manualSneak = async () => {
      const option = page.locator('#tabletop-action-panel-action [data-action-option-key="dynamic-action-rogue-curated-sneak-attack"]');
      if (await option.getAttribute("aria-pressed") !== "true") await option.click();
      await page.getByRole("button", { name: "擲偷襲傷害", exact: true }).click();
    };
    await manualSneak();
    assert.match(await dialog.innerText(), /命中視窗勾過就不用再按[\s\S]*符合一項就能用/u);
    const recorded = await recent(1);
    await decide("取消");
    assert.deepEqual(await recent(1), recorded, "取消不擲骰");
    await manualSneak();
    await effects.selectOption("摔絆");
    await critical.check();
    await decide("擲傷害");
    assert.match(await dialog.innerText(), /偷襲｜與武器同類型.*靈巧打擊・摔絆/su);
    assert.deepEqual(await recent(1), ["4d6"]);
    await decide("完成");

    await setup(20);
    const spent = () => page.evaluate(() => TabletopMode.getBuiltInResourceSpent("rogue-stroke-of-luck"));
    const miss = async () => {
      await page.evaluate(() => {
        const random = crypto.getRandomValues;
        crypto.getRandomValues = values => {
          crypto.getRandomValues = random;
          values[0] = 0;
          return values;
        };
      });
      await attack.click();
      await sneak.check();
      await effects.first().selectOption("恍神");
      await effects.last().selectOption("障目");
      await decide("未命中，用逢凶化吉");
    };
    await miss();
    await decide("保留未命中");
    await missedNotice(page);
    assert.equal(await spent(), 0);
    await miss();
    assert.equal(await dialog.getByLabel("本次加減值合計").inputValue(), "10");
    await decide("確認失敗，改為 20");
    assert.equal(await spent(), 1);
    assert.match(await dialog.innerText(), /總值 30。\n+重擊\n.*偷襲｜穿刺.*恍神.*體質豁免.*障目.*敏捷豁免/su);
    assert.deepEqual(await recent(2), ["10d6", "2d4+4"], "逢凶化吉改為重擊，偷襲扣去兩項費用後加倍");
    await decide("完成");
    await attack.click();
    await sneak.waitFor();
    assert.equal(await dialog.getByRole("button", { name: /逢凶化吉/u }).count(), 0);
    await decide("未命中");
    await missedNotice(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

module.exports = { verifyRogueDamage };
