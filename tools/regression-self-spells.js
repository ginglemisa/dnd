"use strict";

const assert = require("node:assert/strict");
const { openCleric } = require("./regression-cleric");
const { reloadAsOwner, targetPicker, removeUsedWork } = require("./regression-workspace");

const SPELLS = ["shield-of-faith", "bless", "aid", "death-ward"];
const prepared = (spellClass, ...ids) => ({ __spellManagement: { version: 2, manual: false,
  entries: ids.map(spellId => ({ spellId, spellClass })) } });

function helpers(context) {
  const { page, dialog, button, setup, cast } = context;
  const target = targetPicker(dialog, "這次對誰施放？");
  return {
    target,
    prepare: (level = 9, extra = {}) => setup(level, { hp: "30", ...prepared("cleric", ...SPELLS), ...extra }),
    // 施法後停在結果視窗，回傳逐行內容並關閉。
    async castOn(spellId, who, { slot } = {}) {
      await cast(spellId);
      if (slot) await dialog.getByLabel("使用環位").selectOption(String(slot));
      await target.choose(who);
      await button("施法").click();
      await button("完成").waitFor();
      const lines = await dialog.locator("li").allTextContents();
      await button("完成").click();
      return lines;
    },
    read: () => page.evaluate(() => {
      const state = TabletopMode.collectState();
      const { currentHp, maximumHp } = TabletopMode.getLifeStatus();
      return { hp: [currentHp, maximumHp], ac: Number(document.getElementById("tabletop-ac").textContent),
        concentration: state.concentrationSpellId, aid: state.aidBonus || 0, ward: state.deathWardActive === true,
        slots: collectStateObject().__spellSlotsUsed || {} };
    }),
    async damage(amount) {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("overview"); });
      await page.locator("#tabletop-life-amount").fill(String(amount));
      await page.locator('#tabletop-life-form button[value="damage"]').click();
    },
    async rest(kind) {
      await page.evaluate(() => TabletopMode.setPanel("resources"));
      await page.locator("#tabletop-resource-tab-rest").click();
      await page.locator(`[data-rest="${kind}"]`).click();
      const text = await dialog.innerText();
      await button(kind === "longRest" ? "完成長休" : "完成短休").click();
      const finish = button("結束");
      if (await finish.isVisible().catch(() => false)) await finish.click();
      return text;
    },
    card: name => page.locator("#tabletop-concentration-overview .tabletop-concentration").filter({ hasText: name }),
    async showOverview() {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("overview"); });
    }
  };
}

// 沒選對象或取消時不扣法術位。對他人施放只列出請對方記錄的內容。
async function verifyTargets(context) {
  const { dialog, button, cast, fits } = context;
  const { prepare, castOn, read, target } = helpers(context);
  await prepare();
  const before = await read();
  for (const spellId of SPELLS) {
    await cast(spellId);
    await button("施法").click();
    assert.match(await dialog.innerText(), /請先選這次施放的對象/u);
    assert.deepEqual(await target.labels(), ["自己", "他人", ...(["bless", "aid"].includes(spellId) ? ["自己和他人"] : [])]);
    await target.choose("self");
    assert.ok(await fits());
    await button("取消").click();
    assert.deepEqual(await read(), before, spellId + " 取消後不變");
  }
  assert.deepEqual(await castOn("shield-of-faith", "other"), ["對方：請把 AC 加 2。", "你停止專注時結束，最長 10 分鐘。"]);
  assert.deepEqual(await castOn("aid", "other"), ["對方：請把目前 HP 和最大 HP 各加 5。", "持續 8 小時。"]);
  assert.deepEqual(await castOn("death-ward", "other"), ["對方：HP 第一次降到 0 時，請改為 1。", "擋下 1 次就結束，最長 8 小時。"]);
  assert.deepEqual(await castOn("bless", "other"), ["對方：每次攻擊檢定和豁免，請多擲 1d4 加上去。", "你停止專注時結束，最長 1 分鐘。",
    "虔誠護盾已結束。隊友也有效果的話，請通知他們。"]);
  const after = await read();
  assert.deepEqual([after.hp, after.ac, after.aid, after.ward], [before.hp, before.ac, 0, false]);
  assert.deepEqual(after.slots, { 1: 2, 2: 1, 4: 1 });
  assert.equal(await context.page.evaluate(() => TabletopMode.getBlessing()), null);

  // 升環時可選目標跟著增加，援助術增加的是點數。
  await cast("bless");
  await dialog.getByLabel("使用環位").selectOption("3");
  assert.match(await dialog.innerText(), /最多 5 個目標，你也算 1 個/u);
  await button("取消").click();
  await cast("aid");
  await target.choose("other");
  assert.match(await dialog.innerText(), /最多 3 個目標。/u);
  await target.choose("both");
  await dialog.getByLabel("使用環位").selectOption("4");
  assert.match(await dialog.innerText(), /最多 3 個目標，你也算 1 個。[\s\S]*目前 HP 和最大 HP 各 \+15/u);
  await button("取消").click();
}

async function verifyShieldOfFaith(context) {
  const { page, dialog, button, cast } = context;
  const { prepare, castOn, read, card, showOverview, target } = helpers(context);
  const note = () => page.locator("#tabletop-stat-effect-note").innerText();
  await prepare();
  const { ac } = await read();
  assert.deepEqual(await castOn("shield-of-faith", "self"), ["自己：AC +2，已自動計入。", "你停止專注時結束，最長 10 分鐘。"]);
  assert.equal((await read()).ac, ac + 2);
  await showOverview();
  assert.equal(await note(), "綠字＝虔誠護盾（AC）");
  assert.match(await card("虔誠護盾").innerText(), /對自己生效：AC \+2，已自動計入。最長 10 分鐘。/u);

  // 和法師護甲、樹膚術並存時，先加 2 再比較下限。
  await page.evaluate(() => TabletopMode.setMageArmorActive(true));
  assert.equal((await read()).ac, 13 + 1 + 2);
  await page.evaluate(() => TabletopMode.setPersistentSpellEffect("barkskin", true));
  assert.equal((await read()).ac, 17);
  await page.evaluate(() => {
    TabletopMode.setMageArmorActive(false);
    TabletopMode.setPersistentSpellEffect("barkskin", false);
  });

  // 重施給他人、換成其他專注或停止專注，都不再加到自己身上。
  await castOn("shield-of-faith", "self");
  assert.equal((await read()).ac, ac + 2, "重施不疊加");
  await castOn("shield-of-faith", "other");
  assert.deepEqual([(await read()).ac, (await read()).concentration], [ac, "shield-of-faith"]);
  await castOn("shield-of-faith", "self");
  await castOn("bless", "self");
  assert.equal((await read()).ac, ac);
  await castOn("shield-of-faith", "self");
  await showOverview();
  await card("專注：虔誠護盾").getByRole("button", { name: /停止專注/u }).click();
  assert.equal((await read()).ac, ac);

  // 自動計算關閉時加在玩家填的 AC 上，不改原欄位。
  await prepare(9, { "auto-calculate-key-stats-toggle": false, "ac-display": "19", "hp-display": "40" });
  await castOn("shield-of-faith", "self");
  assert.deepEqual([(await read()).ac, await page.locator("#ac-display").inputValue()], [21, "19"]);

  // 其他職業也用同一套流程。舊存檔只記專注時，不推測施法對象。
  await prepare(9, { class: "paladin", subclass: "", cha: "16", "spellcasting-ability": "cha", ...prepared("paladin", "shield-of-faith") });
  const paladin = (await read()).ac;
  await castOn("shield-of-faith", "self");
  assert.equal((await read()).ac, paladin + 2);
  await prepare(9, { concentrationSpellId: "shield-of-faith" });
  assert.equal((await read()).ac, ac);

  // 角色卡還沒有 AC 時據實說明。變形時加在形態的 AC 上。
  await prepare(1, { str: "", dex: "", con: "", int: "", wis: "", cha: "", hp: "8", subclass: "" });
  assert.equal((await castOn("shield-of-faith", "self"))[0], "自己：AC +2，目前的 AC 無法自動加上，請自行記錄。");
  await prepare(5, { __multiclass: { enabled: true, classes: [{ classId: "druid", level: 4, subclassId: "",
    options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }] } });
  await castOn("shield-of-faith", "self");
  await page.evaluate(() => {
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] });
    const result = TabletopMode.commitDruidOperation("shape", { key: "wolf" });
    if (!result.ok) throw new Error(result.message);
  });
  assert.equal((await read()).ac, 14, "狼的 AC 12 加 2");
  await page.evaluate(() => TabletopMode.stopConcentration());
  assert.equal((await read()).ac, 12);

  await prepare();
  await cast("shield-of-faith");
  assert.equal(await target.value(), "");
  await button("取消").click();
  assert.equal(await dialog.count(), 0);
}

async function verifyBless(context) {
  const { page, dialog, button, stage, dice, history, action, cast, closeRoll } = context;
  const { prepare, castOn, card, showOverview } = helpers(context);
  const roll = async (panel, selector) => {
    await page.evaluate(panel => { AppDialog.dismissToasts(); TabletopMode.setPanel(panel); }, panel);
    await dice(10, 3);
    await page.locator(selector).first().click();
    return (await history(1))[0];
  };
  const wisdomSave = "#tabletop-saving-throw-values > :nth-child(5) button";
  await prepare(9, prepared("cleric", ...SPELLS, "guiding-bolt"));
  assert.equal(await roll("skills", wisdomSave), "1d20+4");
  assert.deepEqual(await castOn("bless", "self"), ["自己：攻擊檢定和豁免會自動加 1d4。", "你停止專注時結束，最長 1 分鐘。"]);
  assert.equal(await roll("skills", wisdomSave), "1d20+4+1d4");
  await page.getByText("感知豁免：10 + 4 + 祝福術 3 = 17").first().waitFor();
  assert.match(await page.locator("#tabletop-saving-throw-note").innerText(), /祝福術：豁免會自動加 1d4。/u);
  assert.equal(await roll("skills", "#tabletop-skill-values button"), "1d20+3", "技能檢定不加");
  assert.equal(await roll("overview", "#tabletop-ability-modifiers button"), "1d20+3", "屬性檢定不加");
  assert.equal(await roll("overview", "#tabletop-initiative button"), "1d20+1", "先攻不加");
  assert.equal(await roll("overview", '#tabletop-concentration-overview [data-concentration-action="save"]'), "1d20+2+1d4", "專注豁免也是豁免");
  assert.equal(await roll("actions", '#tabletop-weapon-summary button[aria-label*="命中"]'), "1d20+7+1d4");
  assert.equal(await roll("spells", '#tabletop-casting-summary button[aria-label*="命中"]'), "1d20+8+1d4");

  // 攻擊結算與法術攻擊各擲一顆，傷害不加。重擊只看 d20。
  await prepare(9, { ...prepared("cleric", ...SPELLS, "guiding-bolt"), "cleric-blessed-strikes-divine-strike": true });
  await castOn("bless", "both");
  await page.evaluate(() => TabletopMode.setPanel("actions"));
  await dice(20, 4, 1);
  await page.locator("#tabletop-weapon-summary").getByRole("button", { name: /攻擊結算/u }).first().click();
  assert.match(await dialog.innerText(), /20 \+ 7 \+ 祝福術 4 = 31/u);
  assert.ok(await dialog.getByRole("checkbox", { name: /重擊/u }).isChecked());
  await button("命中，不加神聖打擊").click();
  await button("完成").click();
  assert.deepEqual(await history(2), ["2d6+3", "1d20+7+1d4"]);
  await dice(14, 2);
  await cast("guiding-bolt");
  await button("施法").click();
  // 法術攻擊先擲命中，由玩家確認後才擲傷害。
  await dialog.getByText("14 + 8 + 祝福術 2 = 24").waitFor();
  await button("命中").click();
  await button("完成").click();
  assert.deepEqual(await history(2), ["4d6", "1d20+8+1d4"]);

  // 藉機攻擊選兩顆取高時，加骰仍只有一顆。
  await dice(9, 15, 4);
  await (await action("reaction", "opportunity-attack")).getByRole("button", { name: /攻擊結算/u }).click();
  await button("優勢").click();
  await dialog.getByText("9、15 取高 + 7 + 祝福術 4 = 26").waitFor();
  assert.ok((await history(3)).includes("2d20 取高+7+1d4"));
  await button("命中").click();
  await button("完成").waitFor();
  assert.match(await dialog.innerText(), /祝福術加 1d4/u);
  await button("完成").click();

  // 擲骰停用時改提醒玩家自己加，手擲視窗的骰式也列出這一顆。
  await page.evaluate(() => { DiceRoller.setEnabled(false); TabletopMode.setPanel("skills"); });
  await page.locator("#tabletop-saving-throw-note").filter({ hasText: "豁免請多擲 1d4 加上去。" }).waitFor();
  await showOverview();
  await card("專注：祝福術").getByText(/攻擊檢定和豁免請多擲 1d4 加上去/u).waitFor();
  await page.evaluate(() => TabletopMode.setPanel("actions"));
  await page.locator("#tabletop-weapon-summary").getByRole("button", { name: /攻擊結算/u }).first().click();
  assert.match(await dialog.innerText(), /祝福術加 1d4[\s\S]*擲 1d20\+1d4，加 7，輸入總值。/u);
  await button("取消").click();
  await page.evaluate(() => DiceRoller.setEnabled(true));

  // 失敗後重擲的豁免也算豁免。停止專注後恢復原本的骰式。
  await prepare(9, { class: "fighter", subclass: "", __multiclass: { enabled: true, classes: [{ classId: "cleric", level: 1, subclassId: "",
    options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }] } });
  await castOn("bless", "self");
  assert.equal(await page.evaluate(() => TabletopMode.saveExpression(3, 9)), "1d20+3+9+1d4");
  await page.evaluate(() => TabletopMode.stopConcentration());
  assert.equal(await page.evaluate(() => TabletopMode.saveExpression(3)), "1d20+3");
}

async function verifySeekingSpell(context) {
  const { page, dialog, button, stage, dice, setup, cast, closeRoll } = context;
  const { castOn } = helpers(context);
  // 追蹤法術只換 d20，祝福術已擲出的點數留著。
  await setup(5, { class: "sorcerer", subclass: "", cha: "18", "spellcasting-ability": "cha", hp: "30", "metamagic-option-7": true,
    __multiclass: { enabled: true, classes: [{ classId: "cleric", level: 1, subclassId: "",
      options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }] },
    __spellManagement: { version: 2, manual: false, entries: [{ spellId: "fire-bolt", spellClass: "sorcerer" }, { spellId: "bless", spellClass: "cleric" }] } });
  await castOn("bless", "self");
  await dice(4, 3, 12, 5, 5);
  await cast("fire-bolt");
  if (await button("施法").count()) await button("施法").click();
  await dialog.getByText(/4 \+ 7 \+ 祝福術 3 = 14/u).waitFor();
  await button("未命中").click();
  await dialog.getByRole("button", { name: /花 1 點/u }).click();
  await button("命中").click();
  await dialog.getByText(/重擲 12，12 \+ 10 = 22/u).waitFor();
  await button("完成").click();
}

async function verifyAid(context) {
  const { page, dialog, button, cast, undo, status } = context;
  const { prepare, castOn, read, card, damage, rest, showOverview, target } = helpers(context);
  await prepare();
  const base = (await read()).hp[1];
  assert.deepEqual(await castOn("aid", "both"), [`你的 HP：30／${base} → 35／${base + 5}（已更新）`, "其他目標：請把目前 HP 和最大 HP 各加 5。", "持續 8 小時。"]);
  await showOverview();
  assert.equal(await page.locator("#tabletop-maximum-hp").innerText(), String(base + 5));
  assert.equal(await page.locator("#tabletop-stat-effect-note").innerText(), "綠字＝援助術（最大 HP +5）");
  assert.equal(await page.locator("#hp-display").inputValue(), String(base), "角色卡的最大 HP 不變");

  // 較強的一次只補差額，同樣或較弱的一次不再增加。
  await cast("aid");
  await target.choose("self");
  assert.match(await dialog.innerText(), /你已有援助術 \+5，效果不疊加。這次你的 HP 不會增加/u);
  await dialog.getByLabel("使用環位").selectOption("4");
  assert.match(await dialog.innerText(), /效果不疊加。這次只補上 10 點/u);
  await button("施法").click();
  await button("完成").waitFor();
  assert.equal((await dialog.locator("li").allTextContents())[0], `你的 HP：35／${base + 5} → 45／${base + 15}（已更新）`);
  await button("完成").click();
  assert.equal((await castOn("aid", "self"))[0], "自己：已有援助術 +15，效果不疊加，HP 不變。");
  await undo();
  assert.deepEqual((await read()).hp, [35, base + 5], "復原最近一次 HP 變化，前一次援助術留著");

  // 治療可以補到新的上限。解除時只有超過原上限的部分會消失，也能復原。
  await page.evaluate(() => TabletopMode.restoreHitPoints(999));
  assert.deepEqual((await read()).hp, [base + 5, base + 5]);
  await damage(2);
  await showOverview();
  await card("援助術").getByRole("button", { name: "解除援助術" }).click();
  assert.deepEqual((await read()).hp, [base, base]);
  await page.locator(".app-toast__message").filter({ hasText: `已解除援助術。HP ${base + 3}／${base + 5} → ${base}／${base}。` }).waitFor();
  await undo();
  assert.deepEqual([(await read()).hp, (await read()).aid], [[base + 3, base + 5], 5]);
  await damage(20);
  await showOverview();
  await card("援助術").getByRole("button", { name: "解除援助術" }).click();
  assert.deepEqual((await read()).hp, [base - 17, base], "低於原上限時目前 HP 不變");

  // 受傷復原不影響之前施放的援助術。大量傷害即死以提高後的上限判斷。
  await prepare(9, { hp: "5" });
  await castOn("aid", "self");
  await damage(10 + base);
  let now = await read();
  assert.deepEqual([now.hp, await page.evaluate(() => TabletopMode.collectState().heroicSacrifice)], [[0, base + 5], false]);
  await undo();
  assert.deepEqual((await read()).hp, [10, base + 5]);
  await damage(15 + base);
  assert.equal(await page.evaluate(() => TabletopMode.collectState().heroicSacrifice), true);

  // 短休保留。長休後援助術結束，HP 補到原本的上限。
  await prepare();
  await castOn("aid", "self");
  assert.match(await rest("shortRest"), /援助術仍有效，最長 8 小時。/u);
  assert.equal((await read()).aid, 5);
  assert.match(await rest("longRest"), /援助術結束。/u);
  now = await read();
  assert.deepEqual([now.hp, now.aid], [[base, base], 0]);
  await showOverview();
  assert.equal(await page.locator("#tabletop-undo").isDisabled(), true);

  // 生命骰與治療藥水都認得提高後的上限。
  await prepare(9, { hp: String(base), __inventory: { version: 1, items: [{ uid: "potion", itemId: "治療藥水", quantity: 2 }] } });
  await castOn("aid", "self");
  await damage(4);
  assert.equal(await page.evaluate(() => TabletopMode.getHitDiceContext().maximumHp), base + 5);
  assert.equal(await page.evaluate(() => TabletopMode.getRestContext().maximumHp), base + 5);

  // 沒填 HP 時不能套用在自己身上，也不扣法術位。
  await prepare(9, { hp: "", "auto-calculate-key-stats-toggle": false, "hp-display": "" });
  await cast("aid");
  await target.choose("self");
  await button("施法").click();
  assert.match(await dialog.innerText(), /請先填寫目前與最大 HP，才能對自己施放。未消耗資源。/u);
  assert.deepEqual((await status()).slots, {});
  await target.choose("other");
  await button("施法").click();
  await button("完成").click();
  assert.deepEqual((await status()).slots, { 2: 1 });
}

async function verifyDeathWard(context) {
  const { page, dialog, button, cast, undo, status } = context;
  const { prepare, castOn, read, card, damage, rest, showOverview, target } = helpers(context);
  const toast = text => page.getByText(text).first().waitFor();
  await prepare(9, { temporaryHp: 4 });
  assert.deepEqual(await castOn("death-ward", "self"), ["自己：HP 第一次降到 0 時，會自動改為 1。", "擋下 1 次就結束，最長 8 小時。"]);
  await cast("death-ward");
  await target.choose("self");
  assert.match(await dialog.innerText(), /你已有防死結界，再施放也只會擋下 1 次/u);
  await button("取消").click();

  // 傷害沒有降到 0 時不觸發。觸發時先扣臨時 HP，復原後全部回來。
  await damage(10);
  assert.deepEqual([(await read()).hp[0], (await read()).ward], [24, true]);
  await damage(500);
  await toast("防死結界生效：HP 沒有降到 0，改為 1。防死結界已結束。");
  let now = await read();
  assert.deepEqual([now.hp[0], now.ward, (await status()).conditions], [1, false, []], "大量傷害也只降到 1，不會死亡");
  await undo();
  now = await read();
  assert.deepEqual([now.hp[0], now.ward], [24, true]);
  await damage(24);
  assert.equal((await read()).hp[0], 1);
  await damage(1);
  assert.deepEqual([(await read()).hp[0], (await status()).conditions.includes("unconscious")], [0, true], "只擋下第一次");

  // 專注中的法術不會因此中斷，仍提醒進行專注豁免。
  await prepare();
  await castOn("death-ward", "self");
  await castOn("shield-of-faith", "self");
  await damage(60);
  assert.equal((await read()).concentration, "shield-of-faith");
  await page.waitForFunction(() => /防死結界生效/u.test(document.getElementById("tabletop-live-status").textContent));
  await card("專注：虔誠護盾").getByText("擲體質豁免，30 以上才能維持專注。").waitFor();

  // 頑強狂暴要降到 0 才判定，防死結界先生效。
  await prepare(11, { class: "barbarian", subclass: "", deathWardActive: true, activeStates: [{ id: "barbarian-rage" }] });
  await damage(30);
  assert.deepEqual([(await read()).hp[0], await dialog.count()], [1, 0]);

  // 手動解除、短休與長休。
  await prepare();
  await castOn("death-ward", "self");
  await rest("shortRest");
  assert.equal((await read()).ward, true);
  await showOverview();
  assert.match(await card("防死結界").innerText(), /若擋下的是直接致死效果，請按「解除」/u);
  await card("防死結界").getByRole("button", { name: "解除防死結界" }).click();
  assert.equal((await read()).ward, false);
  await castOn("death-ward", "self");
  assert.match(await rest("longRest"), /防死結界結束。/u);
  assert.equal((await read()).ward, false);
}

// 專注中斷、復原、休息、存讀與分享。
async function verifyLifecycle(context) {
  const { page, button, undo, cast, dialog, stage } = context;
  const { prepare, castOn, read, damage, rest } = helpers(context);
  await prepare();
  const { ac } = await read();
  await castOn("shield-of-faith", "self");
  await damage(30);
  let now = await read();
  assert.deepEqual([now.hp[0], now.ac, now.concentration], [0, ac, ""], "昏迷時專注中斷，AC 立即恢復");
  await undo();
  now = await read();
  assert.deepEqual([now.hp[0], now.ac, now.concentration], [30, ac + 2, "shield-of-faith"], "復原受傷時專注與 AC 一起回來");
  // 受傷後才由玩家停止的專注，不因復原又出現。
  await damage(3);
  await page.evaluate(() => TabletopMode.stopConcentration());
  await undo();
  now = await read();
  assert.deepEqual([now.hp[0], now.ac, now.concentration], [30, ac, ""]);
  await damage(30);
  await undo();
  assert.equal((await read()).concentration, "", "受傷前沒有專注就不還原");

  // 沒有對自己生效的專注法術同樣跟著復原。
  await prepare();
  await page.evaluate(() => TabletopMode.setConcentrationSpellId("spirit-guardians"));
  await damage(30);
  assert.equal((await read()).concentration, "");
  await undo();
  assert.equal((await read()).concentration, "spirit-guardians");

  // 法師護甲這類沒有專注的持續效果，短休保留，長休結束。
  await prepare();
  const lasting = () => page.evaluate(() => TabletopMode.getPersistentSpellEffects().filter(effect => effect.active).map(effect => effect.spellId));
  const spells = ["mage-armor", "barkskin", "longstrider"];
  await page.evaluate(spells => spells.forEach(id => TabletopMode.setPersistentSpellEffect(id, true)), spells);
  await rest("shortRest");
  assert.deepEqual(await lasting(), spells);
  assert.match(await rest("longRest"), /法師護甲、樹膚術、大步奔行/u);
  assert.deepEqual(await lasting(), []);

  // 短休 1 小時後，1 分鐘與 10 分鐘的專注都已結束。
  for (const [spellId, name] of [["shield-of-faith", "虔誠護盾"], ["bless", "祝福術"]]) {
    await prepare();
    await castOn(spellId, "self");
    assert.match(await rest("shortRest"), new RegExp(name + "結束。", "u"));
    now = await read();
    assert.deepEqual([now.ac, now.concentration], [ac, ""]);
  }
  // 治療禱言沒有經過 1 小時，效果留給玩家判斷。
  await prepare(9, prepared("cleric", ...SPELLS, "prayer-of-healing"));
  await castOn("shield-of-faith", "self");
  await cast("prayer-of-healing");
  await targetPicker(dialog, "這次治療誰？").choose("self");
  await button("施法").click();
  await stage.getByRole("button", { name: "結算我的短休", exact: true }).click();
  assert.match(await dialog.innerText(), /虔誠護盾仍在生效。若施法期間已到期，請自行結束。/u);
  await button("完成短休").click();
  await button("結束").click();
  assert.equal((await read()).ac, ac + 2);
  await rest("longRest");
  now = await read();
  assert.deepEqual([now.ac, now.concentration], [ac, ""]);

  // 存檔重讀後仍在，分享不帶出，也不留下超過上限的 HP。
  await prepare(9, { hp: "999" });
  await castOn("aid", "self");
  await castOn("death-ward", "self");
  await castOn("shield-of-faith", "self");
  await page.evaluate(() => TabletopMode.restoreHitPoints(999));
  const before = await read();
  const base = before.hp[1] - 5;
  const { restored, share } = await page.evaluate(async () => {
    const saved = JSON.parse(collectJsonExportText().text);
    validateCharacterState(saved);
    const shared = collectShareState();
    TabletopMode.applyState({});
    await applyStateObject(saved);
    const { aidBonus, deathWardActive, concentrationCast } = TabletopMode.collectState();
    return { restored: [aidBonus, deathWardActive, concentrationCast.onSelf],
      share: [Number(shared.hp), ...["aidBonus", "deathWardActive", "concentrationCast"].map(key => key in shared)] };
  });
  assert.deepEqual(restored, [5, true, true]);
  assert.deepEqual(share, [base, false, false, false]);
  assert.equal(await page.evaluate(() => saveAllFields()), true);
  await reloadAsOwner(page);
  await page.waitForFunction(() => document.getElementById("alignment")?.dataset.autosaveBound === "true" && TabletopMode.collectState().aidBonus === 5);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
  assert.deepEqual(await read(), before);
  assert.deepEqual(await page.evaluate(() => [{}, { aidBonus: -5, deathWardActive: "yes" }, { aidBonus: 9999 }].map(state => {
    TabletopMode.applyState(state);
    const { aidBonus = 0, deathWardActive = false } = TabletopMode.collectState();
    return [aidBonus, deathWardActive];
  })), [[0, false], [0, false], [40, false]], "舊存檔預設未生效，超出範圍的數字會收斂");
}

// 卷軸和儲存在物品上的法術走各自的視窗，效果相同。
async function verifyOtherSources(context) {
  const { page, dialog, button } = context;
  const { prepare, read, target } = helpers(context);
  await prepare();
  const { ac, hp } = await read();
  const fromScroll = async (spellId, who) => {
    await page.evaluate(spellId => {
      TabletopMode.setPanel("overview");
      window.scrollUsed = 0;
      void TabletopSpells.castSpellScroll(spellId, { scroll: { saveDc: 15, attackBonus: 7 }, commit: () => { window.scrollUsed += 1; return document.body; } });
    }, spellId);
    await target.choose(who);
    await button("施法").click();
    await button("完成").click();
    assert.equal(await page.evaluate(() => window.scrollUsed), 1);
  };
  await fromScroll("shield-of-faith", "self");
  await fromScroll("aid", "self");
  let now = await read();
  assert.deepEqual([now.ac, now.hp, now.slots], [ac + 2, [35, hp[1] + 5], {}]);

  const useStored = async (spellId, level, extra = {}) => {
    await prepare(9, { ...extra, __inventory: { version: 1, equipped: { mainHand: "mace" }, items: [{ uid: "mace", itemId: "硬頭錘", quantity: 1,
      storedSpell: { featureId: "user-cl-store001-f1", spellId, source: { key: "test", classId: "cleric" }, level, maxUses: 2,
        stats: { ability: "wis", modifier: 4, saveDc: 15, attackBonus: 7, characterLevel: 9, proficiencyBonus: 4 } } }] } });
    await page.evaluate(() => { void TabletopSpells.castItemSpell(TabletopSpells.getStoredSpellEntry(Inventory.getEntry("mace"))); });
    await button("施放").click();
    assert.match(await dialog.innerText(), /請先選這次施放的對象/u);
    assert.equal(await page.evaluate(() => Inventory.getEntry("mace").storedSpell.used), undefined);
    await target.choose("self");
    if (extra.aidBonus) assert.match(await dialog.innerText(), /你已有援助術 \+10，效果不疊加。這次你的 HP 不會增加。/u);
    await button("施放").click();
    await button("完成").waitFor();
    const [line] = await dialog.locator("li").allTextContents();
    await button("完成").click();
    assert.equal(await page.evaluate(() => Inventory.getEntry("mace").storedSpell.used), 1);
    return line;
  };
  assert.equal(await useStored("aid", 2), `你的 HP：30／${hp[1]} → 35／${hp[1] + 5}（已更新）`);
  assert.deepEqual((await read()).hp, [35, hp[1] + 5]);
  assert.equal(await useStored("aid", 2, { aidBonus: 10 }), "自己：已有援助術 +10，效果不疊加，HP 不變。");
  assert.equal(await useStored("shield-of-faith", 1), "自己：AC +2，已自動計入。");
  now = await read();
  assert.deepEqual([now.ac, now.concentration], [ac + 2, "shield-of-faith"]);
}

// 沒有施法方式時停用按鈕，原因留在畫面上。只有一種方式時不另外列出。
async function verifyCastMethods(context) {
  const { page, dialog, button, cast, fits } = context;
  const { prepare, target } = helpers(context);
  const setSlots = used => page.evaluate(used => TabletopMode.getCanonicalSpellSlotGroups().forEach(group => group.controls.forEach(({ id }) => {
    const box = document.getElementById(id);
    if (box.checked !== used) box.click();
  })), used);
  const rows = () => dialog.locator(".tabletop-cast-summary dt").allInnerTexts();
  await prepare(3);
  await setSlots(true);
  await cast("bless");
  assert.ok(await button("施法").isDisabled());
  assert.ok(await button("取消").evaluate(node => node === document.activeElement), "停用時焦點不留在背景");
  await target.choose("self");
  assert.ok(await button("施法").isDisabled(), "選完對象仍不能施放");
  assert.match(await dialog.locator(".tabletop-cast-form__error").first().innerText(), /^沒有可用的法術位，也沒有其他施法方式。$/u);
  assert.doesNotMatch(await dialog.innerText(), /不消耗資源|施放後開始專注/u);
  assert.deepEqual(await rows(), ["效果"]);
  await button("取消").click();
  await setSlots(false);

  await cast("bless");
  assert.ok(await button("施法").isEnabled());
  assert.doesNotMatch(await dialog.innerText(), /施法方式/u);
  assert.deepEqual(await rows(), ["消耗", "效果", "專注"]);
  await button("取消").click();

  // 視窗開著時最後一格被用掉，重新確認後同樣停用。
  await cast("bless");
  await target.choose("self");
  await setSlots(true);
  await button("施法").click();
  assert.match(await dialog.innerText(), /可用的施法資源已變更/u);
  assert.ok(await button("施法").isDisabled());
  await button("取消").click();
  await setSlots(false);

  // 有兩種方式時照常讓玩家選。儀式的消耗寫明時間。
  await prepare(9, prepared("cleric", "detect-magic"));
  await cast("detect-magic");
  assert.equal(await dialog.getByRole("radio").count(), 2);
  await dialog.getByRole("radio", { name: /儀式施法/u }).check();
  assert.match(await dialog.locator(".tabletop-cast-summary").innerText(), /不消耗法術位（儀式施法，額外 10 分鐘）/u);
  assert.ok(await fits());
  await button("施法").click();
  await page.locator(".app-toast", { hasText: "已施放偵測魔法。儀式施法，不消耗法術位。" }).waitFor();
}

// 換專注時施法前先警告，結果點名已結束的法術。
async function verifyConcentrationChange(context) {
  const { page, dialog, button, stage, cast, closeRoll, fits } = context;
  const { prepare, castOn, read, damage, target } = helpers(context);
  const warning = dialog.locator(".tabletop-cast-warning");
  const blessed = "祝福術已結束。隊友也有效果的話，請通知他們。";
  await prepare(9, prepared("cleric", ...SPELLS, "spirit-guardians", "detect-magic"));
  await cast("bless");
  assert.equal(await warning.isVisible(), false);
  assert.match(await dialog.innerText(), /施放後開始專注/u);
  await target.choose("self");
  await button("施法").click();
  await button("完成").click();
  await cast("shield-of-faith");
  assert.equal(await warning.innerText(), "施放後，祝福術會結束。你同時只能專注 1 個法術。");
  assert.ok(await fits());
  await button("取消").click();
  assert.equal((await read()).concentration, "bless");
  assert.deepEqual(await castOn("shield-of-faith", "self"), ["自己：AC +2，已自動計入。", "你停止專注時結束，最長 10 分鐘。", blessed]);

  // 重施同一個法術不算換專注。
  await cast("shield-of-faith");
  assert.equal(await warning.isVisible(), false);
  assert.match(await dialog.innerText(), /重新施放，時間重新計算/u);
  await button("取消").click();

  // 擲骰結果與訊息也會寫。
  await cast("spirit-guardians");
  await button("施法").click();
  await stage.getByText("虔誠護盾已結束。").waitFor();
  await closeRoll();
  await cast("detect-magic");
  await dialog.getByRole("radio", { name: "法術位" }).check();
  await button("施法").click();
  await page.locator(".app-toast", { hasText: /已施放偵測魔法。消耗 1 個 1 環法術位（2 → 1）。靈體衛士已結束。/u }).waitFor();

  // 卷軸與儲存的法術共用同一個提示。
  await castOn("bless", "self");
  await page.evaluate(() => void TabletopSpells.castSpellScroll("shield-of-faith", { scroll: { saveDc: 15, attackBonus: 7 }, commit: () => document.body }));
  assert.equal(await warning.innerText(), "施放後，祝福術會結束。你同時只能專注 1 個法術。");
  await target.choose("self");
  await button("施法").click();
  await button("完成").waitFor();
  assert.equal((await dialog.locator("li").allTextContents()).at(-1), blessed);
  await button("完成").click();
  await prepare(9, { concentrationSpellId: "bless", __inventory: { version: 1, equipped: { mainHand: "mace" }, items: [{ uid: "mace", itemId: "硬頭錘", quantity: 1,
    storedSpell: { featureId: "user-cl-store001-f1", spellId: "shield-of-faith", source: { key: "test", classId: "cleric" }, level: 1, maxUses: 2,
      stats: { ability: "wis", modifier: 4, saveDc: 15, attackBonus: 7, characterLevel: 9, proficiencyBonus: 4 } } }] } });
  await page.evaluate(() => { void TabletopSpells.castItemSpell(TabletopSpells.getStoredSpellEntry(Inventory.getEntry("mace"))); });
  assert.ok(await warning.isVisible());
  await target.choose("self");
  await button("施放").click();
  await button("完成").waitFor();
  assert.equal((await dialog.locator("li").allTextContents()).at(-1), blessed);
  await button("完成").click();

  // 受傷時由專注卡列出兩種結果與下一步，不替玩家判定。
  await damage(12);
  await page.waitForFunction(() => document.getElementById("tabletop-live-status").textContent === "受到 12 點傷害。");
  await context.page.locator("#tabletop-concentration-overview").getByText("擲體質豁免，10 以上才能維持專注。").waitFor();
  assert.equal((await read()).concentration, "shield-of-faith");
}

// 自創法術有自己的施法視窗，停用、警告與結果的寫法相同。
async function verifyCustomSpell(context) {
  const { page, dialog, button, fits } = context;
  const { prepare, read } = helpers(context);
  const id = await page.evaluate(async () => (await UserContent.saveSpell({ nameZh: "晨光護符", nameEn: "", level: 1, school: "防護",
    castingTime: "action", castingTimeText: "", ritual: false, rangeType: "self", rangeFeet: 5, rangeText: "", verbal: true, somatic: true, material: false, materials: "",
    duration: "tenMinutes", durationText: "", concentration: true, description: "光芒環繞你。", classes: ["cleric"] })).spell?.spellId);
  assert.ok(id, "測試用的自創法術已存入");
  const open = async () => {
    await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("spells"); });
    await page.locator(`#tabletop-selected-spells button[data-spell-id="${id}"]`).click();
    await button("施法").click();
  };
  const extra = { concentrationSpellId: "bless", ...prepared("cleric", "bless", id) };
  await prepare(1, extra);
  await open();
  assert.match(await dialog.innerText(), /施放後，祝福術會結束。你同時只能專注 1 個法術。[\s\S]*1 個 1 環法術位（2 → 1）/u);
  assert.doesNotMatch(await dialog.innerText(), /施法方式/u);
  assert.ok(await fits());
  await button("施法").click();
  await page.locator(".app-toast", { hasText: "已施放晨光護符。消耗 1 個 1 環法術位（2 → 1）。祝福術已結束。" }).waitFor();
  assert.equal((await read()).concentration, id);
  await prepare(1, { ...extra, __spellSlotsUsed: { 1: 2 } });
  await open();
  assert.ok(await button("施法").isDisabled());
  assert.match(await dialog.innerText(), /沒有可用的法術位，也沒有其他施法方式。/u);
  assert.doesNotMatch(await dialog.innerText(), /消耗|祝福術會結束/u);
  await button("取消").click();
  await removeUsedWork(page, id => UserContent.removeSpell(id), id);
}

// 治療自己後列出 HP 前後的數字。
async function verifyOwnHealing(context) {
  const { page, dialog, button, stage, dice, cast, closeRoll, undo } = context;
  const { prepare, read } = helpers(context);
  const heal = async (spellId, who, line) => {
    await cast(spellId);
    await targetPicker(dialog, "這次治療誰？").choose(who);
    await button("施法").click();
    if (line) await stage.getByText(line, { exact: true }).waitFor();
    else {
      await stage.locator(".dice-roller-automated-result").first().waitFor();
      assert.doesNotMatch(await stage.innerText(), /你的 HP/u);
    }
    await closeRoll();
  };
  await prepare(9, prepared("cleric", "cure-wounds", "mass-healing-word"));
  const [, maximum] = (await read()).hp;
  await dice(5);
  await heal("cure-wounds", "self", "你的 HP：30 → 47（已更新）");
  assert.deepEqual((await read()).hp, [47, maximum]);
  await undo();
  // 神佑醫者替自己恢復的 HP 算在同一次變化裡。
  await heal("cure-wounds", "display", "你的 HP：30 → 33（已更新）");
  await page.evaluate(() => TabletopMode.restoreHitPoints(999));
  await heal("cure-wounds", "self", `你的 HP：${maximum}（已滿）`);
  // 沒有治療自己時不列。
  await prepare(5, { subclass: "", hp: "20", ...prepared("cleric", "cure-wounds") });
  await heal("cure-wounds", "display");

  // 手動擲骰的結果視窗同樣列出。
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await cast("cure-wounds");
  await targetPicker(dialog, "這次治療誰？").choose("self");
  await button("施法").click();
  await dialog.getByLabel("手動擲骰總值").fill("9");
  await button("確定").click();
  await button("完成").waitFor();
  assert.ok((await dialog.locator("li").allTextContents()).includes("你的 HP：20 → 29（已更新）"));
  await button("完成").click();
  await page.evaluate(() => DiceRoller.setEnabled(true));
}

// 休息視窗寫出會恢復和結束的項目，完成後只留一則訊息。
async function verifyRestSummary(context) {
  const { page, dialog, button, fits } = context;
  const { prepare, castOn, read, rest } = helpers(context);
  const toasts = () => page.locator(".app-toast__message").allTextContents();
  await prepare(9, { temporaryHp: 5, exhaustionLevel: 2 });
  await castOn("aid", "self");
  await castOn("bless", "other");
  await page.evaluate(() => TabletopMode.setPanel("resources"));
  await page.locator("#tabletop-resource-tab-rest").click();
  await page.locator('[data-rest="longRest"]').click();
  const lines = await dialog.locator(".tabletop-rest-summary li").allTextContents();
  assert.deepEqual(lines.slice(0, 5), ["HP、生命骰、法術位全部回滿，長休恢復的能力也可以再用。", "力竭從 2 級降為 1 級。", "臨時 HP 5 點會消失。",
    "專注中的祝福術結束。", "援助術結束。"]);
  assert.ok(await fits());
  await page.evaluate(() => { AppDialog.notify("先前的訊息"); AppDialog.notify("另一則訊息"); });
  await button("完成長休").click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector(".app-toast__message")?.textContent);
  const [message, ...others] = await toasts();
  assert.deepEqual(others, [], "只留一則訊息");
  assert.match(message, /^完成長休，獲得英雄激勵。祝福術、援助術結束，最大 HP 回到 \d+。/u);
  const { concentration, aid, slots } = await read();
  assert.deepEqual([concentration, aid, slots], ["", 0, {}]);

  // 沒有法術位的職業不提法術位，也不列沒有發生的變化。
  await prepare(5, { class: "fighter", subclass: "", ...prepared("cleric") });
  const text = await rest("longRest");
  assert.match(text, /HP、生命骰全部回滿/u);
  assert.doesNotMatch(text, /法術位|力竭|臨時 HP|專注/u);

  // 短休同樣點名專注，完成後合成一則。
  await prepare();
  await castOn("bless", "self");
  assert.match(await rest("shortRest"), /休息 1 小時。完成後可用生命骰恢復 HP。[\s\S]*專注中的祝福術結束。/u);
  await page.waitForFunction(() => /^短休完成。祝福術結束。/u.test(document.querySelector(".app-toast__message")?.textContent || ""));
  assert.equal((await toasts()).length, 1);

  // 變化太多時一則訊息讀不完，改用視窗逐項列出，玩家自己關。
  await prepare(9);
  await castOn("aid", "self");
  await castOn("bless", "self");
  await page.evaluate(() => Inventory.restore({ version: 1, items: [["boots-of-speed", "minutes"], ["quarterstaff-of-the-acrobat", "deflect"], ["hat-of-many-spells", "unknown-spell"]]
    .map(([id, pool], index) => ({ uid: "rest" + index, quantity: 1, magic: { id }, charges: { [pool]: 0 } })) }));
  await rest("longRest");
  const result = page.getByRole("dialog", { name: "長休完成", exact: true });
  await result.waitFor();
  const changes = await result.locator("li").allTextContents();
  assert.equal(changes[0], "完成長休，獲得英雄激勵。");
  assert.match(changes[1], /^祝福術、援助術結束，最大 HP 回到 \d+。$/u);
  assert.match(changes[2], /的次數已恢復。$/u);
  assert.ok(await fits());
  assert.deepEqual(await toasts(), [], "不再另外跳訊息");
  await button("完成").click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.rest), "longRest");
  await page.evaluate(() => Inventory.restore({ version: 1, items: [] }));
}

// 專注中受傷後，專注卡列出還沒擲的體質豁免。擲完、停止專注或復原就恢復平常樣子，不寫進存檔。
async function verifyConcentrationSaves(context) {
  const { page, button, dice, undo } = context;
  const { prepare, castOn, read, card, damage, showOverview } = helpers(context);
  const focus = card("專注：祝福術");
  const live = page.locator("#tabletop-live-status");
  const attention = () => live.evaluate(node => node.classList.contains("tabletop-live-status--attention"));
  const pending = () => page.evaluate(() => TabletopMode.getConcentrationSaves());
  const save = focus.getByRole("button", { name: "擲祝福術專注體質豁免", exact: true });
  const done = focus.getByRole("button", { name: "已擲過", exact: true });
  const announced = text => page.waitForFunction(text => document.getElementById("tabletop-live-status").textContent === text, text);
  await prepare(9, { hp: "66" });
  await castOn("bless", "self");
  await showOverview();
  assert.equal(await attention(), false, "一般訊息不用強調色");
  assert.equal(await done.count(), 0);

  await damage(12);
  await announced("受到 12 點傷害。");
  assert.equal(await attention(), true);
  await focus.filter({ hasText: /擲體質豁免，10 以上才能維持專注。\s*低於 10 請按「停止專注」。/u }).waitFor();
  assert.equal(await focus.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await page.evaluate(() => /concentrationSaves|pendingSaves/u.test(JSON.stringify([collectStateObject(), collectShareState()]))), false, "提醒不存檔");

  // 每次受傷各擲一次，復原只收回最後一次。
  await damage(30);
  await focus.filter({ hasText: /還要擲 2 次體質豁免，依序要 10、15 以上。\s*有 1 次沒過，就按「停止專注」。/u }).waitFor();
  await page.evaluate(() => TabletopMode.setPanel("skills"));
  assert.match(await page.locator("#tabletop-glance").innerText(), /待擲體質豁免/u);
  await undo();
  assert.deepEqual(await pending(), [10]);

  // 連同難度說明結果。擲過的那次不會因為復原 HP 再出現。
  await damage(30);
  await dice(12, 1);
  await save.click();
  await announced("體質豁免 15，達到 10，繼續專注。");
  assert.match(await page.locator(".app-toast__message").last().innerText(), /= 15。達到 10，繼續專注$/u);
  assert.deepEqual([await attention(), await pending()], [false, [15]]);
  await dice(2, 1);
  await save.click();
  await announced("體質豁免 5，低於 15，請按「停止專注」。");
  assert.deepEqual([await attention(), await pending(), (await read()).concentration], [true, [], "bless"]);
  await undo();
  assert.deepEqual(await pending(), []);

  // 用實體骰的玩家按「已擲過」，停用擲骰時也有。
  await damage(12);
  await damage(12);
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await save.waitFor({ state: "hidden" });
  await done.click();
  await done.waitFor({ state: "detached" });
  assert.deepEqual([await pending(), (await read()).concentration], [[], "bless"]);
  await page.evaluate(() => DiceRoller.setEnabled(true));

  // 停止專注後重新施放，不留先前的提醒。
  await damage(5);
  await focus.getByRole("button", { name: "停止專注於祝福術", exact: true }).click();
  await castOn("bless", "self");
  assert.deepEqual(await pending(), []);

  // 失能中斷專注時沒有豁免可擲，復原後連同先前未擲的一起回來。
  await prepare(9, { hp: "30" });
  await castOn("bless", "self");
  await damage(12);
  await damage(25);
  assert.deepEqual([await pending(), (await read()).concentration], [[], ""]);
  await undo();
  assert.deepEqual([await pending(), (await read()).concentration], [[10], "bless"]);
}

// 增益在總覽是完整卡片，在法術頁一行一個，點開才看說明與解除。
async function verifyEffectCards(context) {
  const { page, button } = context;
  const { prepare, castOn, read, card, showOverview } = helpers(context);
  await prepare();
  await castOn("aid", "self");
  await castOn("death-ward", "self");
  await showOverview();
  await card("援助術").filter({ hasText: /生效中[\s\S]*目前 HP 和最大 HP 各 \+5/u }).waitFor();
  await page.evaluate(() => TabletopMode.setPanel("spells"));
  const row = name => page.locator(`#tabletop-concentration-spells details[aria-label="${name}持續效果"]`);
  await row("防死結界").locator("summary").waitFor();
  assert.deepEqual(await page.locator("#tabletop-concentration-spells summary span").allTextContents(),
    ["援助術", "HP +5", "防死結界", "HP 降到 0 時改為 1"]);
  const end = row("防死結界").getByRole("button", { name: "解除防死結界", exact: true });
  assert.equal(await end.isVisible(), false);
  await row("防死結界").locator("summary").click();
  await page.evaluate(() => TabletopMode.setPersistentSpellEffect("longstrider", true));
  await row("大步奔行").waitFor();
  assert.equal(await end.isVisible(), true, "畫面更新後保留展開的項目");
  await row("防死結界").getByRole("button", { name: "查看防死結界說明", exact: true }).click();
  await button("關閉").click();
  await end.click();
  await row("防死結界").waitFor({ state: "detached" });
  assert.deepEqual([(await read()).ward, (await read()).aid], [false, 5]);
}

// 職業狀態與自訂效果用同一種卡片。有利、專注、負面和找不到的效果各有標示，收合後仍看得出生效中。
async function verifyStateCards(context) {
  const { page } = context;
  const { prepare, showOverview } = helpers(context);
  const previous = await page.evaluate(async () => {
    const library = UserContent.getExportState();
    const feat = (id, name, grants) => ({ id, name, type: "general", effects: [{ name, text: name }], workState: { label: name, grants } });
    const result = await UserContent.replaceLibrary({ version: UserContent.VERSION, feats: [
      feat("user-feat-mistgood", "護身霧氣", { acBonus: { value: 2 } }), feat("user-feat-mistbadd", "沼氣", { disadvantage: ["隱匿"] })] });
    if (!result.ok) throw new Error("測試房規無法儲存");
    return library;
  });
  await prepare(5, { class: "barbarian", subclass: "", activeStates: [{ id: "barbarian-rage" }, { id: "ws:user-feat-mistgood" },
    { id: "ws:user-feat-mistbadd" }, { id: "ws:user-feat-mistgone" }] });
  await showOverview();
  const card = id => page.locator(`#tabletop-state-overview [data-tabletop-state="${id}"]`);
  const look = id => card(id).evaluate(node => [[...node.classList].find(name => name.startsWith("tabletop-effect-card--"))?.split("--")[1],
    node.querySelector(".tabletop-effect-card__tag").textContent, node.querySelector(".tabletop-effect-card__end").textContent]);
  await card("barbarian-rage").waitFor();
  assert.deepEqual(await look("barbarian-rage"), ["benefit", "生效中", "結束狂暴"]);
  assert.deepEqual(await look("ws:user-feat-mistgood"), ["benefit", "生效中", "關閉「護身霧氣」"]);
  assert.deepEqual(await look("ws:user-feat-mistbadd"), ["warning", "生效中", "關閉「沼氣」"]);
  assert.deepEqual(await look("ws:user-feat-mistgone"), ["warning", "已暫停", "結束找不到自訂效果"]);
  const toggle = page.locator('#tabletop-state-overview [data-state-disclosure="barbarian-rage"]');
  await toggle.click();
  await card("barbarian-rage").waitFor({ state: "detached" });
  assert.equal(await toggle.textContent(), "狂暴生效中");
  await toggle.click();
  await card("barbarian-rage").getByRole("button", { name: "結束狂暴", exact: true }).click();
  await card("barbarian-rage").getByRole("button", { name: "進入狂暴", exact: true }).waitFor();
  assert.equal(await card("barbarian-rage").locator(".tabletop-effect-card__tag, .tabletop-effect-card__end").count(), 0);
  await removeUsedWork(page, library => UserContent.replaceLibrary(library), previous);
}

const cases = { verifyConcentrationSaves, verifyEffectCards, verifyStateCards, verifyTargets, verifyShieldOfFaith, verifyBless, verifySeekingSpell, verifyAid, verifyDeathWard, verifyLifecycle, verifyOtherSources,
  verifyCastMethods, verifyConcentrationChange, verifyCustomSpell, verifyOwnHealing, verifyRestSummary };
const wide = [verifyTargets, verifyLifecycle, verifyConcentrationChange];

async function verifySelfSpells(browser, url) {
  for (const [width, list] of [[320, Object.values(cases)], [720, wide]]) {
    const context = await openCleric(browser, url, width);
    try {
      for (const verify of list) await verify(context);
      assert.deepEqual(context.errors, []);
    } finally {
      await context.page.close();
    }
  }
  console.log("Self spells: Shield of Faith AC, Bless rolls, Aid HP, Death Ward, targets, undo, rests, concentration, saves, sharing, scrolls, stored spells, cast availability, concentration changes, own HP, rest messages, concentration saves, effect cards and state cards passed.");
}

module.exports = { verifySelfSpells, cases };
