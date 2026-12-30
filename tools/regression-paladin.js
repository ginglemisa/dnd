"use strict";

const assert = require("node:assert/strict");
const { closeDiceRoller, disableClassPrompts, gotoWorkspaceSheet, swipeToastsAway, targetPicker } = require("./regression-workspace");

const CHANNEL = "paladin-channel-divinity";
const NIMBUS = "paladin-holy-nimbus";
const SACRED = "paladin-sacred-weapon";
const FAVOR = "spell-divine-favor";
const SEARING = "spell-searing-smite";
const FREE_SMITE = "class-paladin-divine-smite";
const BOW = { mainHand: "長弓", __inventory: { version: 1, items: [
  { uid: "bow", itemId: "長弓", quantity: 1 }, { uid: "arrows", itemId: "箭矢", quantity: 20, ammo: true }] } };
const prepared = (...ids) => ({ __spellManagement: { version: 2, manual: true, entries: ids.map(spellId => ({ spellId })) } });

async function openPaladin(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const button = name => dialog.getByRole("button", { name, exact: true });
  const panel = name => page.evaluate(name => { AppDialog.dismissToasts(); TabletopMode.setPanel(name); }, name);
  return {
    page, errors, dialog, button, panel,
    text: () => dialog.innerText(),
    smite: dialog.getByLabel("命中後施放斬技（附贈動作）"),
    critical: dialog.getByLabel("重擊（傷害骰加倍）"),
    // 力量 +3、魅力 +4。兇蠻打手會另外詢問，背景改用沒有它的賢者。
    setup: (level, extra = {}, dice = true) => page.evaluate(async ([level, extra, dice]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "paladin", subclass: "devotion", level: String(level), race: "human", background: "sage",
        str: "16", dex: "12", con: "14", int: "10", wis: "10", cha: "18", hp: "20", armor: "", mainHand: "長劍", offHand: "",
        "spellcasting-ability": "cha", "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, activeStates: [], activeConditions: [], concentrationSpellId: "",
        temporaryHp: 0, exhaustionLevel: 0, __spellSlotsUsed: {}, __spellManagement: { version: 2, manual: false, entries: [] }, ...extra
      });
      DiceRoller.setEnabled(dice);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("action");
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
    attack: (hand = "main") => page.locator(`[data-weapon-resolution="${hand}"]`).first().click(),
    spent: key => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key),
    casting: () => page.evaluate(() => {
      const state = collectStateObject();
      return [state.__spellSlotsUsed || {}, state.__spellManagement.freeUses || {}, TabletopMode.getConcentrationSpellId()];
    }),
    active: id => page.evaluate(id => TabletopMode.isStateActive(id), id),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    async toast(pattern) {
      const read = () => page.locator("#app-toast").innerText().catch(() => "");
      for (let i = 0; i < 40 && !pattern.test(await read()); i++) await page.waitForTimeout(25);
      assert.match(await read(), pattern);
    },
    async action(tab, key) {
      await page.evaluate(tab => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); TabletopActions.setMode(tab); }, tab);
      const list = page.locator(`#tabletop-action-panel-${tab}`);
      const option = list.locator(`[data-action-option-key$="${key}"]`).first();
      if (await option.getAttribute("aria-expanded") !== "true") await option.click();
      return list.locator(".tabletop-action-description:visible").last();
    },
    async cast(spellId) {
      await panel("spells");
      await page.locator(`#tabletop-selected-spells button[data-spell-id="${spellId}"]`).first().click();
      await button("施法").click();
      await dialog.getByRole("heading", { name: /^施放/u }).waitFor();
    },
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

// 傷害、重擊與法術位在同一次命中一起結算。未命中、取消或法術位已變動時不扣。
async function verifySmites({ page, dialog, button, setup, dice, attack, casting, history, text, smite, critical, fits, action }) {
  await setup(5);
  await dice(12, 4, 5);
  await attack();
  assert.deepEqual(await smite.locator("option").allTextContents(), ["不施放", "至聖斬"], "只列已準備的斬技，預設不施放");
  await button("命中").click();
  assert.doesNotMatch(await text(), /至聖斬/u);
  await button("完成").click();
  assert.deepEqual(await casting(), [{}, {}, ""]);

  await attack();
  await smite.selectOption({ label: "至聖斬" });
  const payment = dialog.getByLabel("用什麼施放");
  assert.deepEqual(await payment.locator("option").allTextContents(), ["免費施法（剩 1）", "1 環法術位（剩 4）", "2 環法術位（剩 2）"]);
  assert.match(await text(), /按「命中」後追加 2d8 光耀傷害。/u);
  await payment.selectOption({ index: 2 });
  await dialog.getByLabel("目標是邪魔或不死生物（+1d8）").check();
  assert.match(await text(), /追加 4d8 光耀傷害。/u);
  await critical.check();
  assert.match(await text(), /追加 8d8 光耀傷害（重擊加倍）/u);
  assert.ok(await fits(), "命中視窗沒有橫向溢出");
  await button("未命中").click();
  assert.deepEqual(await casting(), [{}, {}, ""], "未命中不施放");
  await swipeToastsAway(page);

  await attack();
  await smite.selectOption({ label: "至聖斬" });
  await payment.selectOption({ index: 2 });
  await dialog.getByLabel("目標是邪魔或不死生物（+1d8）").check();
  await critical.check();
  await button("命中").click();
  assert.match(await text(), /重擊[\s\S]*至聖斬｜光耀[\s\S]*含邪魔或不死生物的加骰[\s\S]*消耗 1 個 2 環法術位（2 → 1）。這回合的附贈動作用掉了/u);
  await button("完成").click();
  assert.deepEqual([await casting(), await history(2)], [[{ 2: 1 }, {}, ""], ["8d8", "2d10+3"]]);

  // 免費次數排第一。視窗開著時次數被用掉，只略過斬技，武器傷害照算。
  await attack();
  await smite.selectOption({ label: "至聖斬" });
  await page.evaluate(id => {
    const [control] = getSpellFreeUseControls(TabletopSpells.getSelectedSpellEntries().find(entry => entry.sourceKey === id));
    control.canonical.checked = true;
    control.canonical.dispatchEvent(new Event("change", { bubbles: true }));
  }, FREE_SMITE);
  await button("命中").click();
  assert.match(await text(), /至聖斬所需的資源已變更，這次沒有追加/u);
  await button("完成").click();
  assert.deepEqual((await casting())[0], { 2: 1 });

  // 徒手可以，弓與反應攻擊不行。
  await setup(5, BOW);
  await attack();
  assert.match(await text(), /重型武器（長弓），敏捷未達 13/u);
  await button("劣勢").click();
  await button("未命中").waitFor();
  assert.deepEqual(await history(1), ["2d20 取低+4"]);
  assert.equal(await smite.count(), 0, "遠程武器不能用斬技");
  await button("未命中").click();
  await setup(5);
  const reaction = await action("reaction", "opportunity-attack");
  await reaction.locator(".tabletop-action-resource-use").click();
  await button("D20檢定").click();
  await button("命中").waitFor();
  assert.equal(await smite.count(), 0, "別人的回合不能用附贈動作");
  await button("未命中").click();
  await page.evaluate(() => { void TabletopActions.runUnarmedStrike("unarmed", { title: "徒手" }); });
  await button("未命中").waitFor();
  assert.equal(await smite.count(), 1, "徒手打擊可以用斬技");
  await button("未命中").click();

  // 1 級也能用準備好的熾焰斬。兼職契術師多一種契約法術位。
  await setup(1, prepared("searing-smite"));
  await attack();
  assert.deepEqual(await smite.locator("option").allTextContents(), ["不施放", "熾焰斬"]);
  await smite.selectOption({ label: "熾焰斬" });
  assert.match(await text(), /消耗：1 環法術位（剩 2）/u, "只有一種方式時直接寫出來");
  await button("未命中").click();
  await setup(5, { __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 3 }] } });
  await attack();
  await smite.selectOption({ label: "至聖斬" });
  assert.ok((await payment.locator("option").allTextContents()).includes("2 環契約法術位（剩 2）"));
  await button("未命中").click();
}

// 祝聖武器改傷害類型、聖光打擊與斬技可以同時用，重擊時各自加倍一次。
async function verifyCombined({ page, dialog, button, setup, dice, attack, casting, history, text, smite, critical, spent, action }) {
  await setup(15);
  await page.evaluate(id => TabletopMode.startState(id, { choices: { weapon: "main" }, silent: true }), SACRED);
  await dice(12, 4);
  await attack();
  await dialog.getByLabel("這一擊的傷害類型").selectOption("radiant");
  await smite.selectOption({ label: "至聖斬" });
  await critical.check();
  await button("命中").click();
  assert.match(await text(), /武器傷害｜光耀[\s\S]*聖光打擊｜光耀[\s\S]*至聖斬｜光耀[\s\S]*已使用 1 次免費施法。[\s\S]*護佑斬技：[\s\S]*半掩蔽/u);
  assert.doesNotMatch(await text(), /｜傷害｜|來源為職業/u);
  await button("完成").click();
  assert.deepEqual(await history(4), ["4d8", "2d8", "2d10+3", "1d20+12"]);
  assert.deepEqual([(await casting())[1], await spent(CHANNEL)], [{ [FREE_SMITE]: 1 }, 1]);
  const healing = await action("bonus", "lay-on-hands");
  assert.match(await healing.innerText(), /附贈動作 · 聖療剩餘 75\/75 點/u);
  await healing.locator(".tabletop-action-resource-use").click();
  assert.match(await text(), /這回合施放過斬技，就不能再用聖療/u);
  await button("取消").click();

  // 手擲時取消與未命中都不扣，按命中就一次扣完，不管結果視窗怎麼關。
  await setup(5, {}, false);
  for (const name of ["取消", "未命中"]) {
    await attack();
    await smite.selectOption({ label: "至聖斬" });
    await button(name).click();
    assert.deepEqual((await casting())[1] || {}, {}, name + "不扣免費施法");
  }
  await attack();
  await smite.selectOption({ label: "至聖斬" });
  await button("命中").click();
  assert.match(await text(), /至聖斬｜光耀 2d8[\s\S]*已使用 1 次免費施法/u);
  await page.keyboard.press("Escape");
  assert.deepEqual((await casting())[1], { [FREE_SMITE]: 1 });
}

// 熾焰斬與閃耀斬原本在重擊時沒有加倍。法術頁的入口也要能選重擊。
async function verifySmiteCasting({ page, dialog, button, setup, history, text, cast }) {
  await setup(5, prepared("searing-smite", "shining-smite"));
  for (const [id, expression] of [["searing-smite", "2d6"], ["shining-smite", "4d6"]]) {
    await cast(id);
    assert.match(await text(), /按「攻擊結算」時已經選過的話，不用再施放/u);
    await dialog.getByLabel("觸發攻擊結果").selectOption("critical");
    await button("施法").click();
    await page.waitForFunction(() => document.getElementById("dice-roller-modal").getAttribute("aria-hidden") === "false");
    assert.deepEqual(await history(1), [expression], id);
    await closeDiceRoller(page);
  }
}

// 熾焰斬的後續記在狀態卡：環階與 DC 用施法當時的，跟著存檔，分享不帶，短休結束。
async function verifyBurn({ page, button, setup, panel, dice, attack, active, history, text, smite, critical, dialog, toast }) {
  const card = page.locator(`#tabletop-state-overview [data-tabletop-state="${SEARING}"]`);
  await setup(5, prepared("searing-smite"));
  await panel("overview");
  assert.equal(await card.count(), 0, "還沒施放時不占總覽");
  await panel("actions");
  await dice(12, 4);
  await attack();
  await smite.selectOption({ label: "熾焰斬" });
  await dialog.getByLabel("用什麼施放").selectOption({ index: 1 });
  assert.match(await text(), /追加 2d6 火焰傷害。/u);
  await critical.check();
  await button("命中").click();
  assert.match(await text(), /目標的每個回合開始時受到 2d6 火焰傷害，接著做體質豁免（DC 15）/u, "後續傷害不隨重擊加倍");
  await button("完成").click();
  await panel("overview");
  assert.match(await card.innerText(), /熾焰斬[\s\S]*目標燃燒中[\s\S]*2d6 火焰傷害[\s\S]*DC 15[\s\S]*擲燃燒傷害[\s\S]*目標的回合開始時/u);
  assert.deepEqual(await page.evaluate(async id => {
    const data = JSON.parse(collectJsonExportText().text);
    validateCharacterState(data);
    const shared = collectShareState().activeStates;
    await applyStateObject(data);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
    return [data.activeStates, shared === undefined, TabletopMode.isStateActive(id)];
  }, SEARING), [[{ id: SEARING, choices: { "cast-level": "level-2", "save-dc": "dc-15" } }], true, true]);
  const burn = card.getByRole("button", { name: "擲燃燒傷害" });
  await burn.click();
  assert.match(await text(), /4 \+ 4 = 8 點火焰傷害[\s\S]*DM 為目標擲體質豁免（DC 15）/u);
  assert.deepEqual(await history(1), ["2d6"]);
  await button("失敗，繼續燃燒").click();
  assert.equal(await active(SEARING), true);
  await burn.click();
  await button("成功，熄滅").click();
  assert.equal(await active(SEARING), false);
  await toast(/熾焰斬結束/u);
  // 手擲時一個視窗處理完，不問傷害總值。
  await page.evaluate(id => TabletopMode.recordGrantedSpellState(id, "searing-smite", { "cast-level": "level-2", "save-dc": "dc-15" }), SEARING);
  await burn.waitFor();
  await page.evaluate(() => DiceRoller.setEnabled(false));
  const settle = card.getByRole("button", { name: "結算燃燒" });
  await settle.click();
  assert.match(await text(), /目標受到 2d6 火焰傷害。[\s\S]*體質豁免（DC 15）/u);
  await button("失敗，繼續燃燒").click();
  assert.equal(await active(SEARING), true);
  await settle.click();
  await button("成功，熄滅").click();
  assert.equal(await active(SEARING), false);
  await page.evaluate(() => DiceRoller.setEnabled(true));
  // 再次施放只留最近一次，並提醒另一個目標要自己記。
  await panel("actions");
  for (const again of [false, true]) {
    await attack();
    await smite.selectOption({ label: "熾焰斬" });
    await button("命中").click();
    assert.equal(/狀態卡只記最近一次/u.test(await text()), again);
    await button("完成").click();
  }
  const result = await page.evaluate(async () => TabletopMode.commitRest("shortRest", {}, TabletopMode.getRestContext({ kind: "shortRest" }).token));
  assert.ok(result.ok, result.message);
  assert.equal(await active(SEARING), false);
}

// 神恩只加在武器攻擊，遠程也算，徒手不算。提早結束先確認。
async function verifyDivineFavor({ page, button, setup, panel, cast, active, text, toast }) {
  await setup(5, prepared("divine-favor"));
  await cast("divine-favor");
  await button("施法").click();
  await toast(/已施放神恩[\s\S]*攻擊結算會自動加擲/u);
  assert.equal(await active(FAVOR), true);
  const labels = () => page.evaluate(() => [TabletopActions.getResolutionAttack({ hand: "main" }), TabletopActions.getResolutionAttack({ kind: "unarmed" })]
    .map(attack => attack.damage.filter(part => part.label === "神恩").map(part => part.expression + part.damageType)));
  assert.deepEqual(await labels(), [["1d4radiant"], []]);
  await setup(5, { ...BOW, activeStates: [{ id: FAVOR }] });
  assert.deepEqual(await labels(), [["1d4radiant"], []], "遠程武器也算");
  await panel("overview");
  const end = page.locator(`#tabletop-state-overview [data-tabletop-state="${FAVOR}"]`).getByRole("button", { name: "結束神恩" });
  await end.click();
  assert.match(await text(), /效果會立刻結束，用掉的法術位或免費次數不會退回/u);
  await button("取消").click();
  assert.equal(await active(FAVOR), true);
  await end.click();
  await button("結束").click();
  assert.equal(await active(FAVOR), false);
  assert.deepEqual(await labels(), [[], []]);
}

// 閃耀斬專注期間每次攻擊都問，停止專注後不再問。從命中視窗施放會先說明要結束的專注。
async function verifyShiningSmite({ page, button, setup, dice, attack, casting, history, text, smite }) {
  await setup(5, { ...prepared("shining-smite", "shield-of-faith"), concentrationSpellId: "shield-of-faith" });
  await dice(12, 4);
  await attack();
  await smite.selectOption({ label: "閃耀斬" });
  assert.match(await text(), /施放後，虔誠護盾會結束/u);
  await button("命中").click();
  assert.match(await text(), /閃耀斬｜光耀[\s\S]*任何人攻擊這個目標都有優勢[\s\S]*虔誠護盾已結束/u);
  await button("完成").click();
  assert.deepEqual(await casting(), [{ 2: 1 }, {}, "shining-smite"]);
  for (const [choice, expression] of [["優勢", "2d20 取高+6"], ["D20檢定", "1d20+6"], ["劣勢", "2d20 取低+6"]]) {
    await attack();
    assert.match(await text(), /打的是被閃耀斬照亮的目標嗎？[\s\S]*同時有劣勢就擲 1 顆[\s\S]*擲 2 顆取低/u);
    await button(choice).click();
    await button("未命中").click();
    assert.deepEqual(await history(1), [expression]);
  }
  await page.evaluate(() => TabletopMode.stopConcentration());
  await attack();
  await button("命中").waitFor();
  await button("未命中").click();
}

// 英雄氣概用施法屬性調整值。1 環只有 1 個目標，選自己和他人要升環。
async function verifyHeroism({ page, dialog, button, setup, panel, cast, casting, text, fits, toast }) {
  await setup(5, prepared("heroism"));
  await cast("heroism");
  const target = targetPicker(dialog, "這次對誰施放？");
  await target.choose("both");
  const single = "1 環只能選 1 個目標。要選自己和他人，請改用 2 環以上。";
  assert.ok((await text()).includes(single));
  await button("施法").click();
  assert.equal((await text()).split(single).length, 2, "同一句錯誤只列一次");
  assert.deepEqual(await casting(), [{}, {}, ""], "目標數不符時不扣法術位");
  await dialog.getByLabel("使用環位").selectOption("2");
  assert.match(await text(), /最多 2 個目標，你也算 1 個/u);
  assert.ok(await fits());
  await button("施法").click();
  assert.match(await text(), /自己：免疫恐慌。[\s\S]*「回合開始：獲得 4 點臨時 HP」[\s\S]*其他目標：免疫恐慌，對方的每個回合開始時獲得 4 點臨時 HP/u);
  await button("完成").click();
  assert.deepEqual(await casting(), [{ 2: 1 }, {}, "heroism"]);
  await panel("overview");
  const card = page.locator("#tabletop-concentration-overview");
  const gain = card.getByRole("button", { name: "回合開始：獲得 4 點臨時 HP" });
  const temporaryHp = () => page.evaluate(() => TabletopMode.getLifeStatus().temporaryHp);
  await gain.click();
  await toast(/英雄氣概：獲得 4 點臨時 HP/u);
  assert.equal(await temporaryHp(), 4);
  await gain.click();
  await toast(/已有 4 點臨時 HP，維持不變/u);
  // 還有剩的臨時 HP 不會自動相加或取代。
  await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), temporaryHp: 6 }));
  await gain.click();
  await button("保留原有 6 點").click();
  assert.equal(await temporaryHp(), 6);
  // 只對他人施放時，自己的專注卡沒有這個按鈕。
  await setup(5, prepared("heroism"));
  await cast("heroism");
  await target.choose("other");
  await button("施法").click();
  assert.match(await text(), /對方：免疫恐慌，對方的每個回合開始時獲得 4 點臨時 HP/u);
  await button("完成").click();
  await panel("overview");
  assert.equal(await card.getByRole("button", { name: /臨時 HP/u }).count(), 0);
}

async function verifyAbjure({ page, button, setup, action, spent, text, fits }) {
  await setup(9);
  const card = await action("action", "abjure-foes");
  const use = card.getByRole("button", { name: "使用聖威懾敵" });
  assert.match(await card.innerText(), /魔法動作，消耗 1 次引導神力 · 剩 2／2 次/u);
  await use.click();
  assert.match(await text(), /引導神力（2 → 1）[\s\S]*最多 4 個[\s\S]*感知豁免（DC 16）/u);
  await button("取消").click();
  assert.equal(await spent(CHANNEL), 0);
  await use.click();
  await button("使用能力").click();
  assert.match(await text(), /目標：最多 4 個[\s\S]*DM 為每個目標擲感知豁免（DC 16）[\s\S]*恐慌 1 分鐘，受到任何傷害就提前結束[\s\S]*每回合只能選一種[\s\S]*不能主動靠近你[\s\S]*剩 1／2 次/u);
  assert.ok(await fits());
  await button("完成").click();
  assert.equal(await spent(CHANNEL), 1);
  // 確認時次數已用掉就不扣。
  await use.click();
  await page.evaluate(id => TabletopMode.setBuiltInResourceSpent(id, 2, 2), CHANNEL);
  await button("使用能力").click();
  assert.equal(await spent(CHANNEL), 2);
  assert.ok(await (await action("action", "abjure-foes")).getByRole("button", { name: "使用聖威懾敵" }).isDisabled());
  await setup(9, { cha: "8", activeConditions: ["stunned"] });
  assert.ok(await (await action("action", "abjure-foes")).getByRole("button", { name: "使用聖威懾敵" }).isDisabled());
}

// 聖潔光輪：固定傷害、豁免詢問與結束確認。失能時靈氣不生效。
async function verifyNimbus({ page, button, setup, panel, action, spent, active, history, text, toast }) {
  await setup(20, { activeStates: [{ id: NIMBUS }], builtInResourceUsage: { [NIMBUS]: 1 } });
  const label = "造成 10 點光耀傷害";
  await (await action("bonus", "holy-nimbus")).getByRole("button", { name: label }).click();
  await toast(/請告訴 DM，這個敵人受到 10 點光耀傷害，不用豁免/u);
  assert.deepEqual(await history(1), ["10"]);
  await panel("overview");
  const card = page.locator(`#tabletop-state-overview [data-tabletop-state="${NIMBUS}"]`);
  assert.equal(await card.getByRole("button", { name: label }).count(), 1);
  const end = card.getByRole("button", { name: "結束聖潔光輪" });
  await end.click();
  assert.match(await text(), /用掉的 1 次不會退回/u);
  await button("取消").click();
  assert.deepEqual([await active(NIMBUS), await spent(NIMBUS)], [true, 1]);
  await panel("skills");
  const save = page.getByRole("button", { name: /^擲感知豁免/u });
  for (const [choice, expression] of [["優勢", /^2d20 取高/u], ["D20檢定", /^1d20/u], ["劣勢", /^2d20 取低/u]]) {
    await save.click();
    assert.match(await text(), /這次豁免是邪魔或不死生物造成的嗎？[\s\S]*擲 2 顆取低/u);
    await button(choice).click();
    await page.waitForFunction(() => !document.querySelector(".app-dialog__surface:not([hidden])")?.checkVisibility?.());
    assert.match((await history(1))[0], expression);
  }
  await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["stunned"] }));
  await panel("overview");
  assert.ok(await card.getByRole("button", { name: label }).isDisabled());
  assert.match(await card.innerText(), /失能時靈氣不生效/u);
}

// 攻擊提示可以直接祝聖武器。引導神力的三種效果共用次數，提早結束都先確認。
async function verifySacredHint({ page, button, setup, spent, active, text }) {
  await setup(5);
  const hints = page.locator("#tabletop-weapon-rules, #tabletop-panel-actions").first();
  await hints.getByText("攻擊提示", { exact: true }).click();
  const start = hints.getByRole("button", { name: "啟動祝聖武器", exact: true });
  assert.equal(await start.evaluate(node => getComputedStyle(node.closest(".tabletop-action-resource-control")).borderTopWidth), "0px", "說明和按鈕之間沒有分隔線");
  await start.click();
  await button("啟動祝聖武器").click();
  assert.deepEqual([await active(SACRED), await spent(CHANNEL)], [true, 1]);
  // 啟動後收起提示的按鈕。畫面在下一個影格才重繪。
  await start.waitFor({ state: "detached" });
  await page.locator(`#tabletop-state-actions [data-tabletop-state="${SACRED}"]`).getByRole("button", { name: "結束祝聖武器" }).click();
  assert.match(await text(), /效果會立刻結束，花掉的 1 次引導神力不會退回/u);
  await button("取消").click();
  assert.equal(await active(SACRED), true);
  await page.locator(`#tabletop-state-actions [data-tabletop-state="${SACRED}"]`).getByRole("button", { name: "結束祝聖武器" }).click();
  await button("結束").click();
  assert.deepEqual([await active(SACRED), await spent(CHANNEL)], [false, 1]);
}

async function verifyPaladinActions(browser, url) {
  for (const width of [320, 390]) {
    const sheet = await openPaladin(browser, url, width);
    try {
      for (const check of [verifySmites, verifyCombined, verifySmiteCasting, verifyBurn, verifyDivineFavor, verifyShiningSmite, verifyHeroism,
        verifyAbjure, verifyNimbus, verifySacredHint]) {
        await check(sheet).catch(error => { error.message = `${check.name}（${width}px）：${error.message}`; throw error; });
      }
      assert.deepEqual(sheet.errors, []);
    } finally { await sheet.page.close(); }
  }
  console.log("Paladin regression passed: smites in the hit window, critical dice, Searing Smite follow-up, Divine Favor, Shining Smite advantage, Heroism, Abjure Foes, Holy Nimbus and Sacred Weapon shortcuts at 320/390px.");
}

module.exports = { verifyPaladinActions };
