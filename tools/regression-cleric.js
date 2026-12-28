"use strict";

const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet, missedNotice, targetPicker, clickTabletopUndo } = require("./regression-workspace");

const CHANNEL = "cleric-channel-divinity";
const prepared = (...ids) => ({ __spellManagement: { version: 2, manual: false,
  entries: ids.map(id => typeof id === "string" ? { spellId: id, spellClass: "cleric" } : id) } });

async function openCleric(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const stage = page.locator("#dice-roller-stage");
  return {
    page, errors, dialog, stage,
    button: name => dialog.getByRole("button", { name, exact: true }),
    setup: (level, extra = {}, panel = "actions") => page.evaluate(async ([level, extra, panel]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "cleric", subclass: "life", level: String(level), race: "human", background: "soldier",
        str: "16", dex: "12", con: "14", int: "14", wis: "18", cha: "10", hp: "20", armor: "", mainHand: "硬頭錘", offHand: "",
        __inventory: { version: 1, items: [{ uid: "mace", itemId: "硬頭錘", quantity: 1 }] },
        "spellcasting-ability": "wis", "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        "cleric-blessed-strikes-divine-strike": false, "cleric-blessed-strikes-potent-spellcasting": false,
        __spellManagement: { version: 2, manual: false, entries: [] }, __spellSlotsUsed: {}, temporaryHp: 0, concentrationSpellId: "",
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, activeStates: [], activeConditions: [], exhaustionLevel: 0, ...extra
      });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel(panel);
      AppDialog.dismissToasts();
    }, [level, extra, panel]),
    // 依序指定接下來的骰點，用完後固定擲出最後一個數字。
    dice: (...values) => page.evaluate(values => {
      let index = 0;
      crypto.getRandomValues = target => {
        for (let i = 0; i < target.length; i++) target[i] = values[Math.min(index++, values.length - 1)] - 1;
        return target;
      };
    }, values),
    status: () => page.evaluate(key => {
      const { currentHp, temporaryHp } = TabletopMode.getLifeStatus();
      const state = TabletopMode.collectState();
      return { hp: currentHp, temporaryHp, conditions: state.activeConditions, exhaustion: state.exhaustionLevel,
        channel: TabletopMode.getBuiltInResourceSpent(key), slots: collectStateObject().__spellSlotsUsed || {} };
    }, CHANNEL),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    async action(tab, key) {
      await page.evaluate(tab => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); TabletopActions.setMode(tab); }, tab);
      const panel = page.locator(`#tabletop-action-panel-${tab}`);
      const option = panel.locator(`[data-action-option-key$="${key}"]`).first();
      if (await option.getAttribute("aria-expanded") !== "true") await option.click();
      return panel.locator(".tabletop-action-description:visible").last();
    },
    async cast(spellId) {
      await page.evaluate(id => {
        AppDialog.dismissToasts();
        TabletopMode.setPanel("spells");
        const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === id);
        TabletopSpells.showSpellDetail(entry, document.querySelector(`[data-spell-id="${id}"]`));
      }, spellId);
      await dialog.getByRole("button", { name: "施法", exact: true }).click();
    },
    undo: async () => {
      await page.evaluate(() => TabletopMode.setPanel("overview"));
      await clickTabletopUndo(page);
    },
    lines: () => dialog.locator("li").allTextContents(),
    closeRoll: () => page.locator("#dice-roller-close").click(),
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

async function verifyDivineStrike({ page, dialog, button, setup, dice, history, action, cast, fits }) {
  const strike = { "cleric-blessed-strikes-divine-strike": true };
  const wizard = { __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 1, subclassId: "",
    options: { values: { "mc-spellcasting-ability": "int" }, lists: {} } }] }, ...prepared({ spellId: "true-strike", spellClass: "wizard" }) };
  await setup(8, { ...strike, ...wizard });
  await dice(15, 4, 5);
  await cast("true-strike");
  await button("施法").click();
  assert.match(await dialog.innerText(), /^真擊術\n[\s\S]*神聖打擊：自己的回合限 1 次[\s\S]*要加神聖打擊，就按下方的傷害類型。[\s\S]*神聖打擊傷害 1d8/u);
  assert.ok(await fits());
  await button("命中＋光耀").click();
  await button("完成").waitFor();
  assert.match(await dialog.innerText(), /神聖打擊｜光耀/u);
  assert.ok((await history(4)).includes("1d8"));
  await button("完成").click();
  await cast("true-strike");
  await button("施法").click();
  await button("命中，不加神聖打擊").click();
  await button("完成").waitFor();
  assert.doesNotMatch(await dialog.innerText(), /神聖打擊｜/u);
  await button("完成").click();

  // 藉機攻擊用反應進行，不在自己的回合。
  await setup(8, strike);
  await (await action("reaction", "opportunity-attack")).getByRole("button", { name: /攻擊結算/u }).click();
  await button("D20檢定").click();
  assert.doesNotMatch(await dialog.innerText(), /神聖打擊/u);
  await button("未命中").click();
  assert.match(await missedNotice(page), /^藉機攻擊・.+：未命中。$/u);
}

// 攻擊備註存檔用原文，跑團寫完整，PDF 欄位窄改印短版。
async function verifyAttackNote({ page, setup }) {
  await page.addScriptTag({ url: "/pdf-field-map.js" });
  for (const [level, dice] of [[7, "1d8"], [14, "2d8"]]) {
    await setup(level, { "cleric-blessed-strikes-divine-strike": true });
    assert.equal(await page.locator("#tabletop-weapon-summary .tabletop-weapon-note-text").first().innerText(), `神聖打擊：可加 ${dice} 黯蝕或光耀傷害`);
    assert.deepEqual(await page.evaluate(() => {
      const state = collectStateObject();
      return [state["atk-main-note"], buildPdfFieldPayload(state)["wp-note-1"]];
    }), [`+${dice}光/黯傷害`, `+${dice}光/黯`]);
  }
}

async function verifyTurnUndead({ page, dialog, button, stage, setup, status, action, lines, closeRoll, fits }) {
  const use = async () => (await action("action", "xonbxu")).locator(".tabletop-action-resource-use").click();
  await setup(3);
  await use();
  assert.match(await dialog.innerText(), /^驅散不死生物[\s\S]*消耗 1 次引導神力（2 → 1）[\s\S]*感知豁免（DC 14）。失敗會恐慌並失能 1 分鐘/u);
  assert.doesNotMatch(await dialog.innerText(), /等級 2/u);
  await button("取消").click();
  assert.equal((await status()).channel, 0);
  await use();
  await button("使用能力").click();
  await button("完成").waitFor();
  assert.deepEqual((await lines()).slice(0, 2), ["請 DM 為你選的每個不死生物擲感知豁免（DC 14）。",
    "失敗：恐慌並失能 1 分鐘，在自己的回合會盡可能遠離你。"]);
  assert.ok(await fits());
  assert.equal((await status()).channel, 1);
  await button("完成").click();

  await setup(5);
  await use();
  await dialog.locator("select").selectOption("skip");
  await button("使用能力").click();
  assert.match(await dialog.innerText(), /DC 15[\s\S]*已消耗 1 次引導神力（2 → 1）/u);
  await button("完成").click();
  await use();
  await dialog.locator("select").selectOption("damage");
  await button("使用能力").click();
  await stage.getByText(/豁免失敗的不死生物另外恐慌並失能 1 分鐘/u).waitFor();
  await closeRoll();
  assert.equal((await status()).channel, 2);
  assert.equal(await page.locator('#tabletop-action-panel-action [data-action-option-key="dynamic-action-cleric-1ocjvx6"]').count(), 0, "生命門徒是被動能力，不列在動作頁");
}

async function verifyVitality({ page, stage, setup, status, cast, closeRoll }) {
  const potent = { "cleric-blessed-strikes-potent-spellcasting": true, ...prepared("sacred-flame") };
  const followup = stage.locator(".tabletop-spell-followup");
  await setup(14, potent);
  await cast("sacred-flame");
  await followup.getByText(/有生物受到傷害時，你可以給 1 個生物 8 點臨時 HP/u).waitFor();
  assert.ok(await followup.getByRole("button", { name: "給自己", exact: true }).evaluate(node =>
    node.getBoundingClientRect().bottom <= document.getElementById("dice-roller-stage").getBoundingClientRect().bottom), "不用捲動就看得到按鈕");
  await followup.getByRole("button", { name: "給自己", exact: true }).click();
  await followup.getByText("你獲得 8 點臨時 HP。").waitFor();
  assert.equal((await status()).temporaryHp, 8);
  assert.equal(await followup.getByRole("button").count(), 0, "每次施法只給一次");
  await closeRoll();

  await setup(14, { ...potent, temporaryHp: 12 });
  for (const [label, expected] of [["保留 12 點", 12], ["換成 8 點", 8]]) {
    await cast("sacred-flame");
    await followup.getByRole("button", { name: "給自己", exact: true }).click();
    await followup.getByText(/你已有 12 點臨時 HP，新舊不能相加/u).waitFor();
    await followup.getByRole("button", { name: label, exact: true }).click();
    assert.equal((await status()).temporaryHp, expected);
    await closeRoll();
  }
  await cast("sacred-flame");
  await followup.getByRole("button", { name: /給他人/u }).click();
  await followup.getByText(/請對方記錄 8 點臨時 HP/u).waitFor();
  assert.equal((await status()).temporaryHp, 8);
  await closeRoll();

  for (const [level, extra] of [[13, potent], [14, prepared("sacred-flame")]]) {
    await setup(level, extra);
    await cast("sacred-flame");
    await stage.getByText(/聖火術｜戲法｜傷害/u).waitFor();
    assert.equal(await followup.count(), 0);
    await closeRoll();
  }
  // 擲骰停用時仍列在結算視窗。
  await setup(14, potent);
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await cast("sacred-flame");
  const manual = page.locator(".app-dialog__surface:visible .tabletop-spell-followup");
  await manual.getByRole("button", { name: "給自己", exact: true }).click();
  assert.equal((await status()).temporaryHp, 8);
  await page.locator(".app-dialog__surface:visible").getByRole("button", { name: "完成", exact: true }).click();
}

async function verifyRestoration({ page, dialog, button, stage, setup, status, cast, undo, lines, closeRoll, fits }) {
  const healing = targetPicker(dialog, "這次治療誰？");
  const target = targetPicker(dialog, "這次對誰施放？");
  // 醫療術：自己的三種狀態一併解除，魅惑留著。復原時 HP 和狀態一起回來。
  const sick = { activeConditions: ["blinded", "charmed", "poisoned"] };
  await setup(17, { ...sick, ...prepared("heal") });
  const before = (await status()).conditions;
  await cast("heal");
  assert.match(await dialog.innerText(), /解除狀態\s*失明、耳聾、中毒/u);
  await healing.choose("self");
  await button("施法").click();
  await stage.getByText(/你的.*中毒.*已解除/u).waitFor();
  await closeRoll();
  let now = await status();
  assert.deepEqual([now.hp, now.conditions], [98, ["charmed"]]);
  await undo();
  now = await status();
  assert.deepEqual([now.hp, now.conditions], [20, before], "一次復原到施法前");
  await setup(17, { ...sick, ...prepared("heal") });
  await cast("heal");
  await healing.choose("display");
  await button("施法").click();
  await stage.getByText(/請對方一併解除失明、耳聾、中毒/u).waitFor();
  await closeRoll();
  assert.deepEqual((await status()).conditions, before, "治療他人不動自己的狀態");

  // 沒有生命領域的職業也會先問治療誰。
  await setup(11, { class: "druid", subclass: "", ...sick, __spellManagement: { version: 2, manual: false, entries: [{ spellId: "heal", spellClass: "druid" }] } });
  await cast("heal");
  await healing.choose("self");
  await button("施法").click();
  await stage.getByText(/已解除/u).waitFor();
  await closeRoll();
  now = await status();
  assert.deepEqual([now.hp > 20, now.conditions], [true, ["charmed"]]);

  // 次級復原術：沒選對象或項目時不扣法術位。
  await setup(5, { activeConditions: ["deafened", "poisoned"] });
  await cast("lesser-restoration");
  await button("施法").click();
  assert.match(await dialog.innerText(), /請先選這次施放的對象/u);
  await target.choose("self");
  assert.equal(await dialog.getByRole("radio", { name: /耳聾|中毒/u }).count(), 2);
  await button("施法").click();
  assert.match(await dialog.innerText(), /請先選要移除的項目/u);
  assert.deepEqual((await status()).slots, {});
  assert.ok(await fits());
  await dialog.getByRole("radio", { name: "中毒", exact: true }).check();
  await button("施法").click();
  await button("完成").waitFor();
  assert.deepEqual(await lines(), ["自己：解除中毒。"]);
  await button("完成").click();
  now = await status();
  assert.deepEqual([now.conditions, now.slots], [["deafened"], { 2: 1 }]);
  await cast("lesser-restoration");
  await target.choose("other");
  await button("施法").click();
  await button("完成").waitFor();
  assert.deepEqual(await lines(), ["請對方在自己的角色卡移除 1 項：失明、耳聾、麻痺或中毒。"]);
  await button("完成").click();
  assert.deepEqual((await status()).conditions, ["deafened"]);
  await setup(5);
  await cast("lesser-restoration");
  await target.choose("self");
  assert.match(await dialog.innerText(), /你目前沒有標記失明、耳聾、麻痺或中毒。仍可施放/u);
  await button("取消").click();

  // 高等復原術：力竭減 1 級，其他效果由玩家自行處理。
  await setup(9, { activeConditions: ["charmed"], exhaustionLevel: 3 });
  await cast("greater-restoration");
  await target.choose("self");
  assert.deepEqual(await dialog.locator("fieldset label").filter({ has: page.locator('[name="tabletop-cast-restoration"]') }).allInnerTexts(),
    ["魅惑", "力竭 3 級 → 2 級", "1 項詛咒", "被降低的屬性值", "被降低的生命值上限"]);
  await dialog.getByRole("radio", { name: /力竭/u }).check();
  await button("施法").click();
  await button("完成").click();
  now = await status();
  assert.deepEqual([now.exhaustion, now.conditions], [2, ["charmed"]]);
  await undo();
  assert.equal((await status()).exhaustion, 3);
}

async function verifyBlessedHealerUndo({ dialog, button, setup, status, cast, undo, closeRoll }) {
  await setup(6, { hp: "5" });
  await cast("mass-healing-word");
  await targetPicker(dialog, "這次治療誰？").choose("both");
  await button("施法").click();
  await closeRoll();
  assert.ok((await status()).hp > 10);
  await undo();
  assert.equal((await status()).hp, 5, "神佑醫者和治療一起復原");
}

async function verifyPrayerOfHealing({ page, dialog, button, stage, setup, status, cast, closeRoll, fits }) {
  const target = targetPicker(dialog, "這次治療誰？");
  const rest = stage.getByRole("button", { name: "結算我的短休", exact: true });
  for (const [classId, extra] of [["cleric", {}], ["paladin", { subclass: "", cha: "16", "spellcasting-ability": "cha" }]]) {
    await setup(9, { class: classId, ...extra, __spellManagement: { version: 2, manual: false, entries: [{ spellId: "prayer-of-healing", spellClass: classId }] },
      builtInResourceUsage: { [CHANNEL]: 2, "paladin-channel-divinity": 2 } });
    await cast("prayer-of-healing");
    await target.choose("both");
    await button("施法").click();
    await stage.getByText("你和其他受治療的生物立刻獲得短休的好處，不用休息 1 小時。").waitFor();
    await stage.getByText("請其他受治療的玩家各自結算短休。").waitFor();
    assert.equal(await dialog.count(), 0, "按下按鈕才開啟短休");
    await rest.click();
    // 誤按取消仍可回來結算。
    await button("取消").click();
    assert.match(await dialog.innerText(), /短休還沒結算/u);
    await button("結算短休").click();
    assert.match(await dialog.innerText(), /^治療禱言：短休[\s\S]*不用再休息 1 小時[\s\S]*引導神力：恢復 1 次/u);
    assert.ok(await fits());
    await button("完成短休").click();
    await button("結束").click();
    assert.equal(await page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), classId + "-channel-divinity"), 1);
  }
  // 直接關閉結果視窗也會提醒。
  await setup(9, prepared("prayer-of-healing"));
  await cast("prayer-of-healing");
  await target.choose("self");
  await button("施法").click();
  await rest.waitFor();
  await closeRoll();
  assert.match(await dialog.innerText(), /短休還沒結算/u);
  await button("不結算").click();
  // 沒有法術位時，選對象後說明仍留著。
  await setup(3);
  await page.evaluate(() => TabletopMode.getCanonicalSpellSlotGroups().forEach(group => group.controls.forEach(control => { document.getElementById(control.id).checked = true; })));
  await cast("bless");
  await targetPicker(dialog, "這次對誰施放？").choose("self");
  assert.match(await dialog.innerText(), /沒有可用的法術位，也沒有其他施法方式。/u);
  assert.ok(await button("施法").isDisabled());
  await button("取消").click();
  await page.evaluate(() => TabletopMode.getCanonicalSpellSlotGroups().forEach(group => group.controls.forEach(control => { document.getElementById(control.id).checked = false; })));
  await setup(9, prepared("prayer-of-healing"));
  await cast("prayer-of-healing");
  await target.choose("display");
  await button("施法").click();
  await stage.getByText("請其他受治療的玩家各自結算短休。").waitFor();
  assert.equal(await rest.count(), 0);
  await closeRoll();
  assert.equal((await status()).channel, 0);
}

async function verifyBeaconOfHope({ page, dialog, button, setup, status, history, action, cast, closeRoll }) {
  const target = targetPicker(dialog, "這次治療誰？");
  const beacon = dialog.getByRole("checkbox", { name: /目標有希望信標的效果/u });
  const roll = async () => { await button("施法").click(); await closeRoll(); return (await history(1))[0]; };
  await setup(6, prepared("beacon-of-hope", "heal"));
  await cast("cure-wounds");
  assert.equal(await beacon.count(), 0, "沒有專注時不提示");
  await button("取消").click();
  await cast("beacon-of-hope");
  await button("施法").click();
  await cast("cure-wounds");
  await target.choose("display");
  assert.ok(await beacon.isChecked());
  assert.equal(await roll(), "23", "2d8 取 16，加感知 4 與生命門徒 3");
  await cast("cure-wounds");
  await target.choose("display");
  await beacon.uncheck();
  assert.equal(await roll(), "2d8+4+3");
  await (await action("action", "1c18bru")).locator(".tabletop-action-resource-use").click();
  await button("治療 12 點（免擲）").click();
  assert.deepEqual([(await status()).channel, await history(1)], [1, ["12"]]);
  await page.evaluate(() => TabletopMode.setConcentrationSpellId(""));
  await (await action("action", "1c18bru")).locator(".tabletop-action-resource-use").click();
  assert.doesNotMatch(await dialog.innerText(), /希望信標/u);
  await button("取消").click();
}

async function verifyMassHeal({ dialog, button, setup, status, cast, undo, lines, fits }) {
  const target = targetPicker(dialog, "這次治療誰？");
  const own = dialog.getByLabel("分給自己幾點？");
  await setup(17, { activeConditions: ["poisoned"], ...prepared("mass-heal") });
  const { hp } = await status();
  await cast("mass-heal");
  assert.equal(await own.count() && await own.isVisible(), false);
  await target.choose("both");
  const missing = Number(await own.getAttribute("max"));
  assert.equal(Number(await own.inputValue()), missing - 22, "預填補滿所需，扣掉神佑醫者與生命門徒");
  await own.fill("0");
  await button("施法").click();
  assert.match(await dialog.innerText(), new RegExp("分給自己的點數請填 1～" + missing, "u"));
  assert.deepEqual((await status()).slots, {});
  await own.fill("10");
  assert.match(await dialog.innerText(), /其他生物共可分 690 點/u);
  assert.ok(await fits());
  await button("施法").click();
  await button("完成").waitFor();
  // 神佑醫者 11 點，加上分到的 10 點與生命門徒 11 點。
  assert.deepEqual(await lines(), [`你的 HP：${hp} → ${hp + 32}（已更新）`, "你的中毒已解除。",
    "其他生物：共可分配 690 點。每個受治療的生物另加 11 點。請對方解除失明、耳聾、中毒。"]);
  await button("完成").click();
  await undo();
  const now = await status();
  assert.deepEqual([now.hp, now.conditions], [hp, ["poisoned"]]);
}

// 摘要先列消耗，來源收在施法細節，不重複上方已有的環階與方式。重新選擇後仍保持展開。
async function verifyCastSummary({ dialog, button, setup, cast, fits }) {
  const rows = () => dialog.locator(".tabletop-cast-summary dt").allInnerTexts();
  const details = dialog.locator(".tabletop-cast-details");
  await setup(17, prepared("heal"));
  await cast("heal");
  assert.deepEqual((await rows()).slice(0, 2), ["消耗", "生命門徒"]);
  assert.match(await dialog.innerText(), /1 個 6 環法術位（1 → 0）/u);
  assert.doesNotMatch(await dialog.innerText(), /不需專注|職業法表|施法方式/u);
  await details.locator("summary").click();
  assert.match(await details.innerText(), /來源[\s\S]*不需專注/u);
  assert.doesNotMatch(await details.innerText(), /方式|施放環階|升環/u);
  await dialog.getByLabel("使用環位").selectOption("7");
  assert.equal(await details.getAttribute("open"), "");
  assert.match(await details.innerText(), /升環\s*效果會增強/u);
  assert.ok(await fits());
  await button("取消").click();
}

async function verifyWish({ page, dialog, button, setup, action }) {
  const spent = () => page.evaluate(() => TabletopMode.getBuiltInResourceSpent("cleric-divine-intervention"));
  await setup(20);
  const wish = (await action("action", "curated-divine-intervention")).getByRole("button", { name: /施放祈願術/u });
  await wish.click();
  assert.match(await dialog.innerText(), /施放後擲 2d4[\s\S]*施法時間/u, "消耗前看得到法術說明");
  await button("取消").click();
  assert.equal(await spent(), 0);
  await wish.click();
  await button("施放祈願術").click();
  await page.waitForFunction(() => TabletopMode.getDivineInterventionLockout() >= 2);
  assert.equal(await spent(), 1);
}

async function verifyLongRestReminder({ page, dialog, setup, button }) {
  await setup(9, {}, "resources");
  await page.locator("#tabletop-resource-tab-rest").click();
  await page.locator('[data-rest="longRest"]').click();
  assert.match(await dialog.innerText(), /長休後可以做[\s\S]*施法：到角色卡的「準備法術」可重選牧師的準備法術，數量不限。/u);
  await button("取消").click();
}

// 每個案例各自準備角色，可以單獨執行。版面會隨寬度改變的案例另跑 720px。
const cases = { verifyDivineStrike, verifyAttackNote, verifyRestoration, verifyTurnUndead, verifyVitality, verifyBlessedHealerUndo, verifyLongRestReminder,
  verifyPrayerOfHealing, verifyBeaconOfHope, verifyMassHeal, verifyWish, verifyCastSummary };
const wide = [verifyDivineStrike, verifyRestoration, verifyMassHeal, verifyCastSummary];

async function verifyClericActions(browser, url) {
  for (const [width, list] of [[320, Object.values(cases)], [720, wide]]) {
    const context = await openCleric(browser, url, width);
    try {
      for (const verify of list) await verify(context);
      assert.deepEqual(context.errors, []);
    } finally {
      await context.page.close();
    }
  }
  console.log("Cleric: Divine Strike timing, Turn Undead results, vitality, restoration spells, combined undo, rest reminder, Prayer of Healing, Beacon of Hope, Mass Heal and Wish passed.");
}

module.exports = { verifyClericActions, openCleric, cases };
