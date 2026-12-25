"use strict";

const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet } = require("./regression-workspace");

const INSPIRATION = "bard-inspiration";

async function openBard(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  return {
    page, errors, dialog,
    button: name => dialog.getByRole("button", { name, exact: true }),
    setup: (level, extra = {}, used = 0) => page.evaluate(async ([level, extra, used, key]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "bard", subclass: "lore", level: String(level), race: "human", background: "soldier",
        str: "10", dex: "14", con: "14", int: "10", wis: "12", cha: "18", hp: "30", armor: "", mainHand: "匕首", offHand: "",
        "spellcasting-ability": "cha", "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: { [key]: used }, activeStates: [], activeConditions: [], exhaustionLevel: 0, ...extra
      });
      document.querySelectorAll(".spell-overview-slot-checks input:checked").forEach(input => input.click());
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      AppDialog.dismissToasts();
    }, [level, extra, used, INSPIRATION]),
    // 依序指定接下來的骰點，用完後固定擲出最後一個數字。
    dice: (...values) => page.evaluate(values => {
      let index = 0;
      crypto.getRandomValues = target => {
        for (let i = 0; i < target.length; i++) target[i] = values[Math.min(index++, values.length - 1)] - 1;
        return target;
      };
    }, values),
    spent: () => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), INSPIRATION),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    // 視窗關閉後才更新訊息，等到文字出現再比對。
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
    async cast(spellId) {
      await page.evaluate(id => {
        AppDialog.dismissToasts();
        TabletopMode.setPanel("spells");
        const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === id);
        TabletopSpells.showSpellDetail(entry, document.querySelector(`[data-spell-id="${id}"]`));
      }, spellId);
      await dialog.getByRole("button", { name: "施法", exact: true }).click();
    },
    closeRoll: () => page.locator("#dice-roller-close").click(),
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

async function verifySuperiorInspiration({ page, dialog, button, setup, dice, spent, history, toast, panel, fits }) {
  const initiative = page.locator("#tabletop-initiative button").first();
  const roll = async (level, used, extra) => {
    await setup(level, extra, used);
    await panel("overview");
    await dice(9);
    await initiative.click();
  };
  await roll(18, 4);
  assert.match(await dialog.innerText(), /激勵剩 0／4 次。「卓越激勵」可恢復到 2 次/u);
  assert.ok(await fits());
  const before = await history(1);
  await button("取消").click();
  assert.deepEqual([await spent(), await history(1)], [4, before], "取消不擲骰也不恢復");
  await initiative.click();
  await button("不恢復，直接擲").click();
  assert.deepEqual([await spent(), (await history(1))[0]], [4, "1d20+2"]);
  await initiative.click();
  await button("恢復並擲先攻").click();
  assert.deepEqual([await spent(), (await history(1))[0]], [2, "1d20+2"]);
  await page.evaluate(() => AppDialog.dismissToasts());
  await initiative.click();
  assert.equal(await dialog.count(), 0, "已有 2 次時直接擲");
  await roll(17, 4);
  assert.equal(await dialog.count(), 0, "18 級才有卓越激勵");
  await roll(18, 1, { cha: "10" });
  assert.match(await dialog.innerText(), /激勵剩 0／1 次。「卓越激勵」可恢復到 1 次/u, "不超過使用次數上限");
  // 視窗開著時次數改變，原先的選擇作廢。
  await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 0, 1), INSPIRATION);
  await button("恢復並擲先攻").click();
  await toast(/角色或資源已變更，請重新擲先攻/u);
}

async function verifyPeerlessSkill({ page, dialog, button, setup, dice, spent, history, toast, action, panel, cast, closeRoll, fits }) {
  const attack = page.locator('[data-weapon-resolution="main"]').first();
  const offer = "未命中，用無雙絕技";
  await setup(14);
  await dice(3, 6, 4);
  await attack.click();
  assert.match(await dialog.innerText(), /武器攻擊 3 \+ 7 = 10\n[\s\S]*未命中時可加 1d10，變成命中才消耗 1 次激勵/u);
  assert.ok(await fits());
  await button(offer).click();
  assert.match(await dialog.innerText(), /武器攻擊 10 \+ 激勵骰 6 = 16。把 16 報給 DM，命中了嗎？/u);
  assert.equal(await spent(), 0, "確認命中前不消耗");
  await button("仍未命中，不消耗").click();
  assert.match(await dialog.innerText(), /未命中/u);
  assert.deepEqual([await spent(), await history(2)], [0, ["1d10", "1d20+7"]], "仍未命中不擲傷害");
  await button("完成").click();

  await dice(3, 6, 4);
  await attack.click();
  await button(offer).click();
  await button("命中，消耗 1 次激勵").click();
  assert.match(await dialog.innerText(), /無雙絕技加 6 點，攻擊總值 16，命中。激勵剩 3／4 次[\s\S]*4 \+ 2 = 6/u);
  assert.deepEqual([await spent(), await history(3)], [1, ["1d4+2", "1d10", "1d20+7"]]);
  await button("完成").click();

  // 原骰 1 必定失手，20 必定命中，都不提供加骰。
  for (const die of [1, 20]) {
    await dice(die, 2);
    await attack.click();
    assert.equal(await button(offer).count(), 0, `原骰 ${die}`);
    await button("取消").click();
    await button("完成").click();
  }

  // 等待判定時次數有變，不扣用也不當成命中。
  await dice(3, 6);
  await attack.click();
  await button(offer).click();
  await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 3, 4), INSPIRATION);
  await button("命中，消耗 1 次激勵").click();
  await toast(/未消耗無雙絕技的激勵/u);
  await page.evaluate(() => AppDialog.dismissToasts());
  assert.equal(await spent(), 3);
  await button("完成").click();

  for (const [level, used] of [[14, 4], [13, 0]]) {
    await setup(level, {}, used);
    await attack.click();
    assert.equal(await dialog.count(), 0, "沒有次數或能力時直接列出命中與傷害");
    await closeRoll();
  }

  // 兼職盜賊先勾選偷襲，加骰命中後一併結算。
  await setup(14, { __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 1, subclassId: "" }] } });
  await dice(5, 8, 3);
  await attack.click();
  await dialog.getByRole("checkbox", { name: /偷襲/u }).check();
  assert.match(await dialog.innerText(), /變成命中才消耗 1 次激勵。請先勾好命中時的效果/u);
  await button(offer).click();
  await button("命中，消耗 1 次激勵").click();
  assert.match(await dialog.innerText(), /偷襲/u);
  assert.deepEqual((await history(4)).slice(0, 2), ["1d6", "1d4+2"]);
  await button("完成").click();

  // 法術攻擊沿用同一個選項。手擲時由玩家輸入骰點。
  await setup(15, { __bardMagicalDiscoverySelection: [{ classValue: "wizard", ring: "cantrips", spellId: "fire-bolt" }, {}] });
  await dice(4, 12, 5);
  await cast("fire-bolt");
  await button(offer).click();
  assert.match(await dialog.innerText(), /\+ 激勵骰 12 = /u);
  await button("命中，消耗 1 次激勵").click();
  assert.match(await dialog.innerText(), /火焰箭[\s\S]*無雙絕技加 12 點/u);
  assert.equal(await spent(), 1);
  await button("完成").click();
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await panel("actions");
  await attack.click();
  await dialog.getByLabel("手動擲骰總值").fill("9");
  await button("確定").click();
  await button(offer).click();
  const manual = dialog.getByLabel("激勵骰點數");
  assert.match(await dialog.innerText(), /請擲 1 顆 d12，網站會加到武器攻擊總值 9[\s\S]*只填骰子點數，不用自己加/u);
  assert.deepEqual(await manual.evaluate(input => [input.min, input.max]), ["1", "12"]);
  await manual.fill("7");
  await button("確定").click();
  assert.match(await dialog.innerText(), /武器攻擊 9 \+ 激勵骰 7 = 16/u);
  await button("仍未命中，不消耗").click();
  await button("完成").click();
  assert.equal(await spent(), 1);

  // 技能頁與動作頁共用同一份加骰。
  await setup(14);
  await panel("skills");
  const use = page.getByRole("button", { name: "使用無雙絕技", exact: true });
  // 手機上剛擲完檢定，訊息還在時也要按得到視窗的按鈕。
  await dice(6, 7);
  await page.locator(".tabletop-skill-value button").filter({ hasText: "遊說" }).click();
  await toast(/遊說技能檢定/u);
  await use.click();
  await button("擲 1d10").click();
  assert.match(await dialog.innerText(), /擲出 7 點。把剛才的總值加 7，報給 DM。這次成功了嗎？/u);
  await button("成功，消耗 1 次激勵").click();
  await toast(/無雙絕技（逸聞子職）成功/u);
  assert.equal(await spent(), 1);
  await setup(14, {}, 4);
  await panel("skills");
  assert.equal(await use.count(), 0, "用完時不列按鈕");

  // 語出驚人與無雙絕技用完激勵時，可以當場用法術位換。
  for (const [tab, key] of [["reaction", "1y0uv3b"], ["action", "peerless-skill"]]) {
    await setup(14, {}, 4);
    const description = await action(tab, key);
    assert.match(await description.innerText(), /激勵已用完 · 可先用法術位換/u);
    const recover = description.getByRole("button", { name: /用法術位換激勵/u });
    await recover.click();
    assert.match(await dialog.innerText(), /激勵之源：消耗 1 個法術位，恢復 1 次激勵。不用花動作/u);
    await button("換 1 次激勵").click();
    await recover.waitFor({ state: "detached" });
    assert.equal(await spent(), 3);
    assert.equal(await description.getByRole("button", { name: /補至/u }).count(), 0);
  }
  await setup(4, {}, 4);
  const early = await action("reaction", "1y0uv3b");
  assert.equal(await early.getByRole("button", { name: /法術位換激勵/u }).count(), 0, "5 級才能轉換");
  assert.match(await early.innerText(), /激勵已用完/u);
  assert.doesNotMatch(await early.innerText(), /可先用法術位換/u);
}

async function verifyCountercharm({ page, dialog, button, setup, dice, history, toast, action, panel, spent, fits }) {
  const use = page.getByRole("button", { name: "重擲自己的豁免", exact: true });
  await setup(7, { exhaustionLevel: 1 });
  await panel("skills");
  await page.locator(".tabletop-saving-throw button").filter({ hasText: "感知" }).click();
  await use.click();
  const select = dialog.getByRole("combobox", { name: "失敗的豁免" });
  assert.equal(await select.inputValue(), "wis", "帶入剛擲過的豁免");
  assert.match(await dialog.innerText(), /只能用在對抗魅惑或恐慌效果的豁免[\s\S]*已帶入剛才擲的豁免，可改選。會擲 2 顆 d20 取高。剛才的總值請自行扣力竭 2，重擲會自動扣/u);
  assert.doesNotMatch(await dialog.innerText(), /另一顆保留/u);
  assert.ok(await fits());
  await dice(4, 17);
  await button("確認失敗，重擲").click();
  await toast(/反迷惑・感知豁免採用新結果/u);
  assert.deepEqual(await history(1), ["2d20 取高-1"], "感知 +1 扣除力竭 2");
  await use.click();
  await dialog.getByRole("checkbox", { name: /同時有劣勢，改擲 1 顆/u }).check();
  await button("確認失敗，重擲").click();
  await toast(/採用新結果/u);
  assert.deepEqual(await history(1), ["1d20+1-2"]);
  assert.equal(await spent(), 0, "反迷惑不消耗激勵");

  await setup(7);
  const reroll = (await action("reaction", "ul9dq")).getByRole("button", { name: "重擲自己的豁免" });
  await reroll.click();
  assert.ok(await button("確認失敗，重擲").isDisabled(), "要先選剛才失敗的豁免");
  await select.selectOption("cha");
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await button("確認失敗，重擲").click();
  assert.match(await dialog.innerText(), /擲 2 顆 d20 取高/u);
  await button("取消").click();
  await setup(7, { activeConditions: ["stunned"] });
  assert.match(await (await action("reaction", "ul9dq")).innerText(), /失能時無法使用反應/u);
  assert.ok(await reroll.isDisabled());
  await panel("skills");
  assert.equal(await use.count(), 0);
}

async function verifyInspirationMessage({ button, dialog, setup, action, toast, spent }) {
  for (const [level, die] of [[1, 6], [15, 12]]) {
    await setup(level);
    await (await action("bonus", "r7asqs")).getByRole("button", { name: /給予激勵/u }).click();
    assert.match(await dialog.innerText(), new RegExp(`消耗 1 次激勵（4 → 3），給另一個生物 1 顆 d${die}`, "u"));
    await button("給予激勵").click();
    await toast(new RegExp(`對方獲得 1 顆 d${die} 激勵骰。1 小時內，檢定、攻擊或豁免失敗時可擲骰加上去，擲過就用掉。你的激勵剩 3／4 次`, "u"));
    assert.equal(await spent(), 1);
  }
}

async function verifyWordsOfCreation({ page, dialog, button, setup, dice, cast, closeRoll, fits }) {
  const target = dialog.getByRole("combobox");
  const OTHER = "對方：請補滿 HP，解除魅惑、恐慌、麻痺、中毒、震懾。倒地時可用反應動作起身。";
  const lines = () => dialog.locator("li").allTextContents();
  const status = () => page.evaluate(() => [TabletopMode.getLifeStatus(), TabletopMode.getRemovableConditions(["charmed", "frightened", "poisoned", "prone"])]);
  // 錯誤和第二個目標的說明都在選單下方，不必捲動就看得到。
  const nearTarget = text => dialog.getByText(text).evaluate(node => {
    const box = node.getBoundingClientRect();
    const footer = node.closest(".app-dialog__surface").querySelector(".app-dialog__actions").getBoundingClientRect();
    return box.height > 0 && box.bottom <= footer.top;
  });
  await setup(20, { activeConditions: ["frightened", "poisoned", "prone"] });
  const [{ maximumHp }] = await status();
  assert.ok(maximumHp > 30);
  await cast("power-word-heal");
  assert.ok(await nearTarget(/創世之言：可多選 1 個目標，須在第一個目標 10 呎內，效果相同/u));
  assert.ok(await fits());
  await button("施法").click();
  assert.ok(await nearTarget("請先選這次治療的對象。"));
  assert.ok(await target.evaluate(node => node === document.activeElement), "焦點回到治療對象");
  assert.deepEqual(await target.locator("option").allTextContents(), ["選擇治療對象", "自己", "他人", "自己和他人"]);
  await target.selectOption("both");
  await button("施法").click();
  await button("完成").waitFor();
  assert.deepEqual(await lines(), [`自己：HP 30 → ${maximumHp}，解除恐慌、中毒。可用反應動作起身。`, OTHER]);
  assert.match(await dialog.innerText(), /已施放律令醫療（9 環；9 環法術位）/u);
  await button("完成").click();
  const [life, conditions] = await status();
  assert.equal(life.currentHp, maximumHp);
  assert.equal(conditions.length, 1, "只留下倒地");

  await setup(20, { activeConditions: ["frightened"] });
  await cast("power-word-heal");
  await target.selectOption("display");
  await button("施法").click();
  await button("完成").waitFor();
  assert.deepEqual(await lines(), [OTHER]);
  await button("完成").click();
  assert.deepEqual((await status()).map((item, index) => index ? item.length : item.currentHp), [30, 1], "治療他人不改自己的 HP 與狀態");

  await setup(20, { hp: "" });
  await cast("power-word-heal");
  await target.selectOption("self");
  await button("施法").click();
  assert.ok(await nearTarget(/請先填寫目前與最大 HP/u));
  assert.equal(await page.evaluate(() => TabletopMode.getActionSpellSlotChoices(9).length), 1, "沒有扣法術位");
  await button("取消").click();

  await setup(20);
  await dice(6);
  await cast("power-word-kill");
  assert.ok(await nearTarget(/創世之言：可多選 1 個目標[\s\S]*兩個都受傷時，用同一次傷害骰/u));
  await button("施法").click();
  // 施法結果下一個動畫影格才出現，等到說明文字再關閉。
  const stage = page.locator("#dice-roller-stage");
  await stage.getByText(/創世之言：第二個目標也用這次的傷害骰/u).waitFor();
  await stage.getByText("HP 100 以下直接死亡，超過 100 才受這次傷害").waitFor();
  await closeRoll();

  // 牧師的律令醫療沒有第二個目標。生命領域治療他人時觸發神佑醫者，補滿 HP 不另列生命門徒。
  const cleric = { class: "cleric", subclass: "life", wis: "18", "spellcasting-ability": "wis",
    __spellManagement: { version: 2, manual: false, entries: [{ spellId: "power-word-heal", spellClass: "cleric" }] } };
  for (const [choice, expected] of [["display", 41], ["self", 0]]) {
    await setup(17, cleric);
    await cast("power-word-heal");
    assert.deepEqual(await target.locator("option").allTextContents(), ["選擇治療對象", "自己", "他人"]);
    await target.selectOption(choice);
    assert.doesNotMatch(await dialog.innerText(), /創世之言|生命門徒/u);
    assert.match(await dialog.innerText(), choice === "display" ? /神佑醫者\s*施法後回復 11 點 HP/u : /神佑醫者\s*不套用/u);
    await button("施法").click();
    await button("完成").waitFor();
    if (choice === "display") assert.match(await dialog.innerText(), /神佑醫者/u);
    await button("完成").click();
    const [current] = await status();
    assert.equal(current.currentHp, expected || current.maximumHp);
  }
}

async function verifyBardActions(browser, url) {
  for (const width of [320, 720]) {
    const context = await openBard(browser, url, width);
    try {
      await verifyPeerlessSkill(context);
      await verifyWordsOfCreation(context);
      if (width === 320) {
        await verifySuperiorInspiration(context);
        await verifyCountercharm(context);
        await verifyInspirationMessage(context);
      }
      assert.deepEqual(context.errors, []);
    } finally {
      await context.page.close();
    }
  }
  console.log("Bard: Superior Inspiration, Peerless Skill, Countercharm, inspiration messages, slot recovery and Words of Creation passed.");
}

module.exports = { verifyBardActions };
