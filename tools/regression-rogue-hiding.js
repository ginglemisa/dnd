"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");

// 靈巧動作的躲藏、快手的優劣勢、醫療包提醒、真擊術的偷襲類型，以及物盡其用的卷軸檢定。
async function verifyRogueHiding(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(String(error)));
  const setup = (level, extra = {}) => page.evaluate(async ({ level, extra }) => {
    TabletopMode.setMode("sheet");
    await applyStateObject({ class: "rogue", level: String(level), subclass: "thief", race: "human", background: "soldier",
      str: "10", dex: "18", con: "14", int: "12", cha: "10", hp: "40", mainHand: "短劍", offHand: "", "weapon-attack-automation": true,
      "prof-巧手": true, "exp-隱匿": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
      builtInResourceUsage: {}, __multiclass: { enabled: false, classes: [] }, ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("bonus");
    DiceRoller.setEnabled(true);
    AppDialog.dismissToasts();
  }, { level, extra });
  // 依序擲出指定骰面，後續沿用最後一個。
  const die = (...faces) => page.evaluate(queue => {
    crypto.getRandomValues = values => values.fill((queue.length > 1 ? queue.shift() : queue[0]) - 1);
  }, faces);
  const lastRoll = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0]);
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const toast = async text => {
    const message = page.locator("#app-toast .app-toast__message", { hasText: text }).last();
    await message.waitFor();
    const content = await message.innerText();
    await page.evaluate(() => AppDialog.dismissToasts());
    return content;
  };
  const card = async key => {
    const panel = page.locator("#tabletop-action-panel-bonus");
    const option = panel.locator(`[data-action-option-key="${key}"]`);
    if (await option.getAttribute("aria-pressed") !== "true") await option.click();
    return panel.locator(".tabletop-action-description:visible");
  };
  const cunning = () => card("dynamic-bonus-class-1vms7ce");
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const hiding = () => page.evaluate(() => TabletopRogue.getHiding()?.dc ?? null);
  const attack = page.locator('#tabletop-weapon-summary [data-weapon-resolution="main"]').first();
  const sneak = dialog.getByRole("checkbox", { name: /^偷襲/u });
  const strike = dialog.getByRole("combobox", { name: /^靈巧打擊/u });
  const hide = async (roll = "擲 1 顆") => {
    await button(await cunning(), "躲藏").click();
    await decide(roll);
  };
  const fits = () => dialog.evaluate(element => [element, element.querySelector(".app-dialog__body")]
    .every(node => node.scrollWidth <= node.clientWidth + 1));

  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();

    // 疾走與撤離只寫清楚效果。速度跟著目前狀態變動。
    await setup(5);
    assert.match(await (await cunning()).innerText(), /疾走：這回合可多移動 30 呎。[\s\S]*撤離：這回合移動不引發藉機攻擊。/u);
    assert.equal(await (await cunning()).getByRole("button", { name: /疾走|撤離/u }).count(), 0);
    await page.evaluate(() => TabletopMode.startState("rogue-steady-aim", { silent: true }));
    assert.match(await (await cunning()).innerText(), /疾走：目前速度是 0，疾走也不能移動/u);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getWalkSpeed(), TabletopMode.getHalfSpeedText()]), [0, ""], "穩定瞄準後共用的速度計算是 0");
    await page.evaluate(() => TabletopMode.endState("rogue-steady-aim"));
    assert.equal(await page.evaluate(() => TabletopMode.getHalfSpeedText()), "最多 15 呎");

    // 沒達到 15 不開始躲藏，取消也不改狀態。
    await die(2);
    await hide();
    assert.equal(await toast("躲藏失敗"), "躲藏失敗。隱匿 2 + 10 = 12，要達到 15。");
    assert.equal(await hiding(), null);
    await die(9);
    await hide();
    assert.match(await dialog.innerText(), /9 \+ 10 = 19。\n把 19 告訴 DM，敵人的察覺檢定要達到 19/u);
    assert.ok(await fits());
    await decide("不躲了");
    assert.equal(await hiding(), null);
    await hide();
    await decide("開始躲藏");
    await toast("察覺 DC 19");
    assert.equal(await hiding(), 19);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.collectState().activeConditions, TabletopMode.getStateConditions().map(item => item.value)]),
      [[], ["invisible"]], "隱形屬於躲藏，不寫進玩家手動標記的狀態");

    // 存讀後保留察覺 DC，重新躲藏可維持原本的結果。
    await page.evaluate(() => applyStateObject(collectStateObject()));
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); TabletopActions.setMode("bonus"); });
    assert.equal(await hiding(), 19);
    await die(6);
    await button(await cunning(), "重新躲藏").click();
    await decide("擲 1 顆");
    assert.match(await dialog.innerText(), /察覺 DC 原本是 19，這次是 16/u);
    await decide("維持原本的");
    assert.equal(await hiding(), 19);
    await die(2);
    await button(await cunning(), "重新躲藏").click();
    await decide("擲 1 顆");
    assert.match(await toast("躲藏失敗"), /原本的躲藏還在，察覺 DC 19。/u);
    assert.equal(await hiding(), 19);
    await die(6);
    await button(await cunning(), "重新躲藏").click();
    await decide("擲 1 顆");
    await decide("改用這次的");
    assert.equal(await hiding(), 16);
    await button(await cunning(), "結束躲藏").click();
    await decide("取消");
    assert.equal(await hiding(), 16, "結束前先確認");
    await button(await cunning(), "結束躲藏").click();
    await decide("結束躲藏");
    assert.equal(await hiding(), null);

    // 躲藏後的第一次攻擊詢問優勢，擲出後不管有沒有命中都結束。
    const start = async () => {
      await die(9);
      await page.evaluate(() => TabletopActions.setMode("bonus"));
      await hide();
      await decide("開始躲藏");
      await toast("躲藏中");
    };
    await start();
    await attack.click();
    assert.match(await dialog.innerText(), /目標看得見你嗎？[\s\S]*看不見：擲 2 顆取高，劣勢擲 1 顆。\n看得見：擲 1 顆，劣勢擲 2 顆取低。/u);
    await decide("取消");
    assert.equal(await hiding(), 19, "取消擲骰不結束躲藏");
    await attack.click();
    await decide("擲 2 顆取高");
    await decide("未命中");
    assert.match(await dialog.innerText(), /取高[\s\S]*未命中[\s\S]*躲藏：攻擊後結束，隱形也一起解除。/u);
    await decide("完成");
    assert.equal(await hiding(), null);
    await start();
    await attack.click();
    await decide("擲 1 顆");
    await decide("結束，不擲傷害");
    assert.match(await dialog.innerText(), /躲藏：攻擊後結束/u);
    await decide("完成");
    assert.equal(await hiding(), null);

    // 伏擊留住躲藏。單擲命中時網站不知道有沒有用伏擊，由玩家自己結束。
    const rollHit = page.locator("#tabletop-weapon-summary").getByRole("button", { name: /^擲主手 短劍命中/u });
    await start();
    await rollHit.click();
    await decide("擲 1 顆");
    await toast("攻擊後躲藏結束");
    assert.equal(await hiding(), null);
    await setup(9);
    await start();
    await rollHit.click();
    await decide("擲 1 顆");
    await toast("沒用伏擊的話");
    assert.notEqual(await hiding(), null);
    await attack.click();
    await decide("擲 2 顆取高");
    await sneak.check();
    await strike.selectOption("伏擊");
    await decide("命中");
    const kept = await dialog.innerText();
    assert.match(kept, /靈巧打擊・伏擊：這次攻擊不會結束躲藏/u);
    assert.doesNotMatch(kept, /攻擊後結束/u);
    await decide("完成");
    assert.notEqual(await hiding(), null);
    await attack.click();
    await decide("擲 2 顆取高");
    await sneak.check();
    await strike.selectOption("伏擊");
    await decide("未命中");
    assert.match(await dialog.innerText(), /攻擊後結束/u, "沒命中就用不了伏擊");
    await decide("完成");
    assert.equal(await hiding(), null);

    // 手動標記、躲藏、自然帷幕共用隱形，但各自解除。
    await setup(5, { wis: "16", __multiclass: { enabled: true, classes: [{ classId: "ranger", level: 14, subclassId: "hunter" }] } });
    await start();
    const overview = () => page.evaluate(() => { TabletopMode.setPanel("overview"); AppDialog.dismissToasts(); });
    const actions = () => page.evaluate(() => { TabletopMode.setPanel("actions"); AppDialog.dismissToasts(); });
    const tag = page.locator('#tabletop-active-conditions [data-condition-key="invisible"]');
    const manual = page.locator('[data-condition-option="invisible"]');
    await overview();
    await page.locator("#tabletop-condition-manage").click();
    assert.match(await page.locator(".tabletop-condition-granted").innerText(), /躲藏.*DC/u);
    assert.equal(await manual.isChecked(), false);
    await manual.check();
    await page.locator("#tabletop-condition-form").getByRole("button", { name: "套用" }).click();
    assert.equal(await page.evaluate(() => TabletopMode.startState("ranger-natures-veil", { silent: true }).ok), true);
    await overview();
    assert.equal(await tag.count(), 1);
    await tag.click();
    assert.match(await dialog.innerText(), /躲藏[\s\S]*自然帷幕[\s\S]*手動標記/u);
    assert.ok(await fits());
    await decide("關閉");
    await actions();
    await attack.click();
    await decide("擲 2 顆取高");
    await decide("未命中");
    assert.match(await dialog.innerText(), /仍有隱形.*自然帷幕.*手動標記/u);
    await decide("完成");
    assert.equal(await hiding(), null);
    await actions();
    await attack.click();
    assert.match(await dialog.innerText(), /目標看得見你嗎/u);
    await decide("取消");
    await overview();
    await tag.click();
    await decide("結束自然帷幕");
    await overview();
    assert.equal(await tag.count(), 1);
    assert.match(await page.locator("#tabletop-initiative").innerText(), /優勢/u);
    await actions();
    await attack.click();
    assert.match(await dialog.innerText(), /目標看得見你嗎/u);
    await decide("擲 1 顆");
    await decide("未命中");
    await overview();
    assert.deepEqual(await page.evaluate(() => TabletopMode.collectState().activeConditions), ["invisible"]);
    await tag.click();
    await decide("移除手動標記");
    assert.equal(await tag.count(), 0);
    await setup(9);

    // 可靠才能直接算進總值，逢凶化吉只在失敗時詢問。
    await die(1);
    await hide();
    assert.match(await dialog.innerText(), /可靠才能把 1 算成 10，總值 22。[\s\S]*要達到 22/u);
    await decide("不躲了");
    await setup(20, { "exp-隱匿": false, "prof-隱匿": false });
    await die(3);
    await hide();
    assert.equal(await dialog.getByLabel("本次加減值合計").inputValue(), "4");
    await decide("確認失敗，改為 20");
    assert.match(await dialog.innerText(), /逢凶化吉把骰子改成 20，總值 24。/u);
    await decide("開始躲藏");
    assert.equal(await hiding(), 24);
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("rogue-stroke-of-luck")), 1);

    // 兩個劣勢來源也只擲兩顆。先取低，再用可靠才能，重新躲藏仍讀相同來源。
    const mail = { uid: "mail", itemId: "鎖子甲", quantity: 1 };
    const cloak = { uid: "cloak", itemId: "cloak-of-elvenkind", quantity: 1, attuned: true, worn: true, magic: { id: "cloak-of-elvenkind" } };
    await setup(9, { armor: "鎖子甲", __inventory: { version: 1, items: [mail] } });
    await button(await cunning(), "躲藏").click();
    assert.match(await dialog.innerText(), /隱匿劣勢（鎖子甲）.*未受訓的護甲（鎖子甲）/u);
    assert.ok(await fits());
    await die(18, 2);
    await decide("擲 2 顆取低");
    assert.match(await dialog.innerText(), /18、2 取低 \+ 12 = 14，可靠才能把 2 算成 10，總值 22/u);
    assert.deepEqual((await lastRoll()).values.map(d => [d.value, !!d.dropped]), [[18, true], [2, false]]);
    await decide("開始躲藏");
    await toast("察覺 DC 22");
    await button(await cunning(), "重新躲藏").click();
    await die(12, 19);
    await decide("擲 2 顆取低");
    assert.match(await dialog.innerText(), /察覺 DC 原本是 22，這次是 24/u);
    await decide("改用這次的");
    assert.equal(await hiding(), 24);

    // 一項優勢抵銷所有劣勢，不能再選取高或取低。
    await setup(5, { armor: "鎖子甲", __inventory: { version: 1, items: [mail, cloak] } });
    await button(await cunning(), "躲藏").click();
    assert.match(await dialog.innerText(), /精靈斗篷[\s\S]*兩者抵銷，擲 1 顆。/u);
    assert.equal(await dialog.getByRole("button", { name: /擲 2 顆/u }).count(), 0);
    await die(9);
    await decide("擲 1 顆");
    await decide("不躲了");
    assert.equal((await lastRoll()).expression, "1d20+10");

    // 只有劣勢時仍能改用實體骰，輸入總值。
    await setup(5);
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["poisoned"] }));
    await (await cunning()).getByText("隱匿 +10，有劣勢", { exact: true }).waitFor();
    await button(await cunning(), "躲藏").click();
    assert.match(await dialog.innerText(), /劣勢：中毒。[\s\S]*取低/u);
    assert.equal(await dialog.getByRole("button", { name: "擲 2 顆取高", exact: true }).count(), 0, "只有劣勢時不列取高");
    await decide("輸入總值");
    await dialog.getByLabel("隱匿檢定總值").fill("17");
    await decide("確定");
    await decide("開始躲藏");
    assert.equal(await hiding(), 17);
    const hands = await card("dynamic-bonus-rogue-curated-fast-hands");
    await button(hands, "開鎖或解除陷阱").click();
    assert.match(await dialog.innerText(), /優勢：工具與巧手都熟練。\n劣勢：中毒。\n兩者抵銷，擲 1 顆。/u);
    assert.equal(await dialog.getByRole("button", { name: /擲 2 顆/u }).count(), 0);
    await decide("擲 1 顆");
    assert.match(await toast("開鎖或解除陷阱"), /9 \+ 7 = 16/u);
    await button(hands, "扒竊").click();
    await die(17, 4);
    await decide("擲 2 顆取低");
    assert.match(await toast("扒竊"), /17、4 取低 \+ 7 = 11/u);
    await setup(5, { __inventory: { version: 1, items: [cloak] } });
    assert.deepEqual(await page.evaluate(() => { const { advantages, disadvantages } = TabletopMode.getRogueSkillCheck("隱匿"); return [advantages.length, disadvantages]; }), [1, []],
      "精靈斗篷的優勢也列進躲藏");
    await die(3, 18);
    await hide("擲 2 顆取高");
    assert.match(await dialog.innerText(), /3、18 取高 \+ 10 = 28/u);
    await decide("不躲了");
    // 停用擲骰時照樣能記下實體骰的結果。
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await button(await cunning(), "躲藏").click();
    assert.match(await dialog.innerText(), /所有敵人都看不見你[\s\S]*總值達到 15 就成功[\s\S]*擲 2 顆 d20 取高，加 10/u);
    await dialog.getByLabel("隱匿檢定總值").fill("14");
    await decide("確定");
    await toast("躲藏失敗");
    await page.evaluate(() => DiceRoller.setEnabled(true));

    // 基本動作同樣能躲藏。沒有靈巧動作也能存讀、從隱形標籤結束。
    await setup(4, { class: "fighter", subclass: "champion", armor: "鎖子甲", __inventory: { version: 1, items: [mail] } });
    await page.evaluate(() => TabletopActions.setMode("action"));
    const toggle = page.locator("#tabletop-basic-toggle");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    await page.locator('#tabletop-basic-options [data-action-option-key="hide"]').click();
    await die(19, 13);
    await button(page.locator("#tabletop-action-panel-action .tabletop-action-description:visible"), "躲藏").click();
    assert.match(await dialog.innerText(), /隱匿劣勢（鎖子甲）/u);
    assert.doesNotMatch(await dialog.innerText(), /未受訓/u);
    await decide("擲 2 顆取低");
    await decide("開始躲藏");
    const dc = await hiding();
    assert.ok(dc >= 15);
    assert.equal(dc, (await lastRoll()).total);
    await page.evaluate(() => { const state = TabletopMode.collectState(); TabletopMode.applyState({}); TabletopMode.applyState(state); });
    assert.equal(await hiding(), dc);
    await overview();
    await tag.click();
    await decide("結束躲藏");
    await decide("結束躲藏");
    assert.equal(await hiding(), null);
    assert.equal(await tag.count(), 0);

    // 原初學識只替換屬性。靈巧動作用力量能抵銷鱗甲的劣勢，重躲仍可選敏捷取低。
    const rage = { str: "16", dex: "14", activeStates: [{ id: "barbarian-rage" }] };
    await setup(5, { ...rage, armor: "鱗甲", __inventory: { version: 1, items: [{ uid: "scale", itemId: "鱗甲", quantity: 1 }] },
      __multiclass: { enabled: true, classes: [{ classId: "barbarian", level: 3, subclassId: "berserker" }] } });
    await button(await cunning(), "躲藏").click();
    assert.match(await dialog.innerText(), /原初學識/u);
    await decide("力量 +9");
    assert.match(await dialog.innerText(), /隱匿（力量） \+9[\s\S]*狂暴[\s\S]*鱗甲[\s\S]*兩者抵銷/u);
    assert.equal(await dialog.getByRole("button", { name: /擲 2 顆/u }).count(), 0);
    await die(10);
    await decide("擲 1 顆");
    await decide("開始躲藏");
    assert.equal(await hiding(), 19);
    assert.equal((await lastRoll()).expression, "1d20+9");
    await button(await cunning(), "重新躲藏").click();
    await decide("敏捷 +8，有劣勢");
    await die(18, 9);
    await decide("擲 2 顆取低");
    await decide("改用這次的");
    assert.equal(await hiding(), 17);

    // 基本動作也能改用力量。不屈之力可提高已經成功的躲藏 DC。
    await setup(18, { ...rage, class: "barbarian", subclass: "berserker", str: "18", armor: "", "exp-隱匿": false, "prof-隱匿": false });
    await page.evaluate(() => TabletopActions.setMode("action"));
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    const basicHide = page.locator('#tabletop-basic-options [data-action-option-key="hide"]');
    if (await basicHide.getAttribute("aria-pressed") !== "true") await basicHide.click();
    await button(page.locator("#tabletop-action-panel-action .tabletop-action-description:visible"), "躲藏").click();
    await decide("力量 +4，有優勢");
    await die(2, 12);
    await decide("擲 2 顆取高");
    assert.match(await dialog.innerText(), /不屈之力[\s\S]*2、12 取高 \+ 4 = 16/u);
    await decide("改用力量值 18");
    await decide("開始躲藏");
    assert.equal(await hiding(), 18);

    // 一般火焰箭在判定攻擊前就會結束躲藏。取消施法或用精妙法術免詠唱則不會。
    await setup(5, { class: "sorcerer", subclass: "draconic", cha: "16", "spellcasting-ability": "cha", "metamagic-option-8": true,
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "fire-bolt", spellClass: "sorcerer", ring: 0 }] } });
    const fireBolt = async () => {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("spells"); });
      await page.locator('#tabletop-selected-spells button[data-spell-id="fire-bolt"]').first().click();
      await decide("施法");
    };
    const begin = () => page.evaluate(() => TabletopMode.startState("rogue-cunning-action", { silent: true }).ok);
    assert.equal(await begin(), true);
    await fireBolt();
    assert.match(await dialog.innerText(), /詠唱後結束/u);
    await decide("取消");
    assert.equal(await page.evaluate(() => TabletopMode.isInvisible()), true);
    await fireBolt();
    await dialog.locator('[data-cast-metamagic="subtle"]').check();
    assert.doesNotMatch(await dialog.innerText(), /詠唱後結束/u);
    await decide("施法");
    await dialog.getByRole("heading", { name: "目標看得見你嗎？" }).waitFor();
    await decide("擲 2 顆取高");
    await decide("未命中");
    await decide("完成");
    assert.equal(await page.evaluate(() => TabletopMode.isInvisible()), false);
    assert.equal(await begin(), true);
    await fireBolt();
    await decide("施法");
    await page.locator("#dice-roller-modal").waitFor();
    assert.equal(await page.evaluate(() => TabletopMode.isInvisible()), false);
    await page.locator("#dice-roller-close").click();
    await page.locator("#dice-roller-modal").waitFor({ state: "hidden" });

    // 用工具熟練時，不再重複計算萬事通。
    const tools = () => page.evaluate(() => [TabletopMode.getRogueSkillCheck("巧手", true).bonus, TabletopMode.getRogueSkillCheck("巧手", false).bonus]);
    await setup(3, { "prof-巧手": false, __multiclass: { enabled: true, classes: [{ classId: "bard", level: 2 }] } });
    assert.deepEqual(await tools(), [7, 5]);
    await setup(3, { "prof-巧手": false });
    assert.deepEqual(await tools(), [6, 4]);

    // 工具熟練只加一次。跑團中雙熟練抵銷中毒，角色卡不帶入跑團狀態。
    await setup(5, { __inventory: { version: 1, items: [{ uid: "tools", itemId: "盜賊工具", quantity: 1 }] } });
    await page.evaluate(() => {
      TabletopMode.applyState({ activeConditions: ["poisoned"] });
      TabletopMode.setPanel("resources");
    });
    await page.locator("#tabletop-resource-tab-inventory").click();
    await page.locator('[data-inventory-uid="tools"]').click();
    const toolCheck = () => button(page, "擲盜賊工具的敏捷檢定").click();
    const useBoth = () => page.getByRole("checkbox", { name: /這次也用到熟練的技能/u });
    await die(17, 3);
    await toolCheck();
    await decide("擲 2 顆取低");
    assert.match(await toast("盜賊工具"), /17、3 取低 \+ 7 = 10/u);
    await useBoth().check();
    await toolCheck();
    assert.match(await toast("盜賊工具"), /3 \+ 7 = 10/u);
    assert.equal((await lastRoll()).expression, "1d20+7");
    await page.keyboard.press("Escape");
    await page.evaluate(() => { TabletopMode.setMode("sheet"); InventoryUI.openItemDialog("tools"); });
    assert.equal(await useBoth().isChecked(), false);
    await useBoth().check();
    await die(3, 17);
    await toolCheck();
    await decide("擲 2 顆取高");
    assert.match(await toast("盜賊工具"), /3、17 取高 \+ 7 = 24/u);
    await page.keyboard.press("Escape");

    // 醫療包是使用物件動作，妙手的急救處置提醒可用快手，其他盜賊不提醒。
    const kit = async level => {
      await setup(level, { "feat-choice-human-origin": "醫療兵" });
      await page.evaluate(() => TabletopActions.setMode("action"));
      const panel = page.locator("#tabletop-action-panel-action");
      const option = panel.locator('[data-action-option-key="dynamic-action-feat-curated-wg0piw"]');
      if (await option.getAttribute("aria-pressed") !== "true") await option.click();
      return panel.locator(".tabletop-action-description:visible").innerText();
    };
    assert.match(await kit(3), /快手：可用附贈動作/u);
    assert.doesNotMatch(await kit(2), /快手/u);
    await setup(3);
    assert.match(await (await card("dynamic-bonus-rogue-curated-fast-hands")).innerText(), /醫療包[\s\S]*法術卷軸也適用，請先和 DM 確認/u);

    // 真擊術改成光耀，偷襲仍是武器原本的類型。
    await setup(5);
    const types = await page.evaluate(() => {
      const read = radiant => TabletopActions.getResolutionAttack({ kind: "weapon", hand: "main", ability: "spellcasting" },
        { spellcastingModifier: 3, spellcastingAbility: "int", trueStrike: true, radiant });
      return [read(true), read(false)].map(attack => [attack.damage[0].damageType, attack.weaponDamageType]);
    });
    assert.deepEqual(types, [["radiant", "piercing"], ["piercing", undefined]]);
    await die(12);
    void page.evaluate(() => {
      const weapon = TabletopActions.getResolutionAttack({ kind: "weapon", hand: "main", ability: "spellcasting" },
        { spellcastingModifier: 3, spellcastingAbility: "int", trueStrike: true, radiant: true });
      void TabletopResolution.run([
        { check: { kind: "attack", attack: "weapon", ability: "spellcasting", mode: weapon.mode, hand: "main", bonus: weapon.attackBonus } },
        { when: { step: 0, result: "hit" }, effect: { kind: "damage", formula: "1d6+3", damageType: "radiant" } }
      ], { title: "真擊術", spellWeapon: weapon, builtInSpell: true, numbers: { attackBonus: 6, saveDc: 14, modifier: 3, ability: "int" } });
    });
    await sneak.check();
    await decide("命中");
    const struck = await dialog.innerText();
    assert.match(struck, /光耀[\s\S]*偷襲｜穿刺/u);
    assert.doesNotMatch(struck, /偷襲｜光耀/u);
    await decide("完成");

    // 兼職聖騎士：斬技和偷襲一起結算，靈巧打擊的豁免排在兩筆傷害之後。
    const multiclass = (classId, level, subclassId = "", values = {}) =>
      ({ __multiclass: { enabled: true, classes: [{ classId, level, subclassId, options: { values, lists: {} } }] } });
    await setup(5, { cha: "16", str: "14", ...multiclass("paladin", 2) });
    await die(5);
    await attack.click();
    await sneak.check();
    await strike.selectOption("摔絆");
    await dialog.getByLabel("命中後施放斬技（附贈動作）").selectOption({ label: "至聖斬" });
    assert.ok(await fits());
    await decide("命中");
    const smitten = await dialog.innerText();
    assert.ok(smitten.indexOf("靈巧打擊・摔絆") > Math.max(smitten.indexOf("偷襲｜"), smitten.indexOf("至聖斬｜")), smitten);
    assert.ok(smitten.includes("偷襲｜") && smitten.includes("至聖斬｜"));
    await decide("完成");

    // 兼職遊俠：躲藏在第一擊後結束，破陣者接著打的那一擊不再詢問。
    await setup(5, { wis: "14", ...multiclass("ranger", 3, "hunter", { "ranger-hunters-prey-horde-breaker": true }) });
    await start();
    await die(5);
    await attack.click();
    await decide("擲 1 顆");
    await dialog.getByRole("checkbox", { name: /破陣者/u }).check();
    await decide("命中");
    assert.match(await dialog.innerText(), /躲藏：攻擊後結束/u);
    await decide("完成");
    await dialog.getByRole("heading", { name: /^破陣者/u }).waitFor();
    assert.doesNotMatch(await dialog.innerText(), /目標看得見你嗎/u);
    assert.equal(await dialog.getByRole("button", { name: "命中", exact: true }).count(), 1, "第二擊直接確認命中");
    await decide("未命中");
    assert.equal(await hiding(), null);

    // 物盡其用的卷軸檢定直接寫出成敗與該按哪一顆。
    const scroll = async (level, face, dc) => {
      await setup(level);
      await die(face);
      void page.evaluate(dc => {
        const trigger = document.getElementById("tabletop-action-tab-bonus");
        void TabletopSpells.castSpellScroll("fireball", { scroll: { saveDc: 15, attackBonus: 7, ability: "int", checkDc: dc, feature: "物盡其用" }, trigger, commit: () => null });
      }, dc);
      await dialog.getByRole("button", { name: /^擲奧祕檢定/u }).click();
      const text = await dialog.getByRole("status").first().innerText()
        + "｜" + await dialog.locator(".app-dialog__button--primary, .app-dialog__button--danger").allInnerTexts();
      await decide("取消");
      return text;
    };
    assert.match(await scroll(13, 12, 13), /檢定成功，請按「施法」。｜施法$/u);
    assert.match(await scroll(13, 11, 13), /檢定失敗，請按「卷軸瓦解」。｜卷軸瓦解$/u);
    assert.match(await scroll(20, 11, 13), /檢定失敗，請按「卷軸瓦解」，或先用逢凶化吉。/u);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

module.exports = { verifyRogueHiding };
