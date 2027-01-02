"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");

const POINTS = "sorcerer-sorcery-points";
const INNATE = "sorcerer-innate-sorcery";
const WINGS = "sorcerer-dragon-wings";
const DRAGON = "grant:sorcerer-dragon-companion:summon-dragon";
// 職業頁勾選框的順序與內容檔一致。
const OPTIONS = ["careful", "distant", "empowered", "extended", "heightened", "quickened", "seeking", "subtle", "transmuted", "twinned"];
const SPELLS = [["fire-bolt", 0], ["sorcerous-burst", 0], ["charm-person", 1], ["detect-magic", 1], ["hold-person", 2], ["scorching-ray", 2],
  ["fireball", 3], ["haste", 3]];

async function openSorcerer(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible");
  const results = page.locator(".dice-roller-automated-results");
  const helpers = {
    page, errors, dialog, results,
    setup: (level, metamagic = [], extra = {}) => page.evaluate(async state => {
      TabletopMode.setMode("sheet");
      await applyStateObject(state);
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
      AppDialog.dismissToasts();
    }, {
      class: "sorcerer", level: String(level), subclass: "draconic", race: "human", background: "soldier",
      cha: "16", dex: "14", con: "14", int: "10", hp: "20", "spellcasting-ability": "cha",
      "sorcerer-elemental-affinity-damage-type": "cold", "auto-calculate-key-stats-toggle": true,
      __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, __spellSlotsUsed: {},
      __spellManagement: { version: 2, manual: false, entries: SPELLS.map(([spellId, ring]) => ({ spellId, spellClass: "sorcerer", ring })) },
      ...Object.fromEntries(OPTIONS.map((key, index) => ["metamagic-option-" + (index + 1), metamagic.includes(key)])), ...extra
    }),
    checked: () => page.locator("#metamagicOptions input:checked").evaluateAll(inputs => inputs.map(input => input.dataset.metamagicName)),
    // 每顆骰依序取 values 的值，用完後重複最後一個。
    rollValues: values => page.evaluate(values => {
      const queue = [...values];
      crypto.getRandomValues = target => target.fill((queue.length > 1 ? queue.shift() : queue[0]) - 1);
    }, values),
    spent: key => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key),
    setSpent: (key, value, maximum) => page.evaluate(args => TabletopMode.setBuiltInResourceSpent(...args), [key, value, maximum]),
    innate: () => page.evaluate(id => { const { ok } = TabletopMode.startState(id); AppDialog.dismissToasts(); return ok; }, INNATE),
    button: name => page.getByRole("button", { name, exact: true }),
    option: key => dialog.locator(`[data-cast-metamagic="${key}"]`),
    available: () => dialog.locator("[data-cast-metamagic]").evaluateAll(inputs => inputs.map(input => input.dataset.castMetamagic)),
    async open(spellId) {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("spells"); });
      await page.locator(`#tabletop-selected-spells button[data-spell-id="${spellId}"]`).first().click();
      await dialog.getByRole("button", { name: "施法", exact: true }).click();
    },
    confirm: () => dialog.getByRole("button", { name: "施法", exact: true }).click(),
    // 擲骰視窗開啟時才換上這次的結果，避免讀到前一次。
    async roll() {
      await dialog.getByRole("button", { name: "施法", exact: true }).click();
      await page.locator("#dice-roller-modal").waitFor();
    },
    async close() {
      await page.keyboard.press("Escape");
      await page.locator("#dice-roller-modal").waitFor({ state: "hidden" });
    }
  };
  return helpers;
}

async function verifyMetamagicCasting(browser, url) {
  const { page, errors, dialog, results, setup, rollValues, spent, setSpent, innate, button, option, available, checked, open, confirm, roll, close } =
    await openSorcerer(browser, url, 320);
  try {
    // 沒有適用選項的戲法照舊直接擲骰，1 級也不出現超魔法。
    await setup(2, ["careful", "heightened"]);
    await open("fire-bolt");
    await button("未命中").waitFor();
    assert.match(await dialog.innerText(), /命中檢定/u, "謹慎與升階不適用於火焰箭，不多開施法視窗");
    await button("未命中").click();
    await button("完成").click();
    await setup(1, ["quickened"]);
    await open("charm-person");
    assert.deepEqual(await available(), []);
    await button("取消").click();

    // 10 級可學 4 個。資格由法術資料判斷，一次只能選一個。取消不扣任何資源。
    await setup(10, ["careful", "quickened", "twinned", "extended"]);
    await open("fireball");
    assert.deepEqual(await available(), ["careful", "quickened"]);
    assert.match(await dialog.locator(".tabletop-cast-metamagic__note").innerText(), /延效法術（持續時間不到 1 分鐘）.*孿生法術（升環不會增加目標）/u);
    await option("careful").check();
    assert.equal(await option("quickened").isDisabled(), true);
    assert.match(await dialog.locator(".tabletop-cast-summary").innerText(), /另消耗 1 點術法點[\s\S]*最多 3 個其他生物/u);
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), "320px 不產生橫向捲動");
    assert.equal(await dialog.locator(".app-dialog__actions button").evaluateAll(buttons =>
      new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top))).size), 1, "放得下時，取消和施法維持一排");
    await button("取消").click();
    assert.deepEqual([await spent(POINTS), await page.locator("#spellslot3-row input:checked").count()], [0, 0]);

    // 視窗開著時術法點已花掉，法術位和術法點都不扣。
    await open("fireball");
    await option("quickened").check();
    await setSpent(POINTS, 9, 10);
    await confirm();
    assert.match(await dialog.locator(".tabletop-cast-form__error").innerText(), /術法點不足/u);
    assert.deepEqual([await spent(POINTS), await page.locator("#spellslot3-row input:checked").count()], [9, 0]);
    await button("取消").click();

    // 孿生提高有效環階，仍只扣原本的法術位。
    await setSpent(POINTS, 0, 10);
    await open("hold-person");
    await option("twinned").check();
    assert.match(await dialog.locator(".tabletop-cast-summary").innerText(), /消耗\s*1 個 2 環法術位[\s\S]*施放環階\s*3 環/u);
    await confirm();
    await page.locator("#app-toast", { hasText: "已施放人型定身術（3 環）。消耗 1 個 2 環法術位（3 → 2）、1 點術法點。" }).waitFor();
    assert.deepEqual([await spent(POINTS), await page.locator("#spellslot2-row input:checked").count()], [1, 1]);

    // 儀式另加 10 分鐘，不能瞬發。
    await open("detect-magic");
    assert.deepEqual(await available(), ["extended", "quickened"]);
    const ritual = dialog.getByRole("radio", { name: /儀式施法/u });
    if (await ritual.count()) {
      await ritual.check();
      assert.deepEqual(await available(), ["extended"]);
    }
    await button("取消").click();

    // 轉化後的類型決定元素親和是否生效，並沿用擲骰總值。
    await setup(6, ["transmuted", "empowered"]);
    await rollValues([1, 2, 3, 4, 5, 6, 1, 2, 6]);
    await open("fireball");
    await roll();
    assert.match(await results.innerText(), /火焰\n1 \+ 2 \+ 3 \+ 4 \+ 5 \+ 6 \+ 1 \+ 2 = 24/u);
    await close();
    await rollValues([1, 2, 3, 4, 5, 6, 1, 2, 6]);
    await open("fireball");
    await option("transmuted").check();
    await dialog.getByLabel("轉化後的傷害類型", { exact: true }).selectOption("cold");
    await roll();
    assert.match(await results.innerText(), /冷凍\n1 \+ 2 \+ 3 \+ 4 \+ 5 \+ 6 \+ 1 \+ 2 \+ 3 = 27[\s\S]*元素親和/u);

    // 強效法術最多選魅力調整值顆，扣點後更新總值，同一次施法只能使用一次。
    const pay = button("花 1 點重擲");
    await results.locator("summary", { hasText: "強效法術" }).click();
    assert.equal(await pay.isDisabled(), true);
    for (const index of [0, 1, 6]) await results.locator(".tabletop-spell-followup__die").nth(index).click();
    assert.equal(await results.locator(".tabletop-spell-followup__die").nth(2).isDisabled(), true);
    await pay.click();
    assert.match(await results.locator(".tabletop-spell-followup__totals").innerText(), /6 \+ 6 \+ 3 \+ 4 \+ 5 \+ 6 \+ 6 \+ 2 \+ 3 = 41/u);
    assert.equal(await spent(POINTS), 2);
    assert.equal(await pay.count(), 0);
    assert.ok(await results.evaluate(node => node.contains(document.activeElement)), "用完後焦點留在結果");
    await close();

    // 同頁換成另一張術士時，前一張的勾選不能占住名額。
    await setup(7, ["seeking", "quickened"]);
    assert.deepEqual(await checked(), ["瞬發法術", "追蹤法術"]);

    // 天生術法只給術士法術優勢，追蹤法術保留較高的骰子。
    await setup(7, ["seeking", "quickened"], { __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 1 }] } });
    assert.equal(await innate(), true);
    await rollValues([3, 9, 18, 5, 5]);
    await open("fire-bolt");
    assert.equal(await dialog.getByLabel("法術攻擊檢定", { exact: true }).inputValue(), "advantage");
    assert.match(await dialog.innerText(), /5 呎內有能看見你且未失能的敵人時，遠程攻擊有劣勢/u);
    // 施法視窗已選過優勢，直接擲命中，不再問一次。
    await confirm();
    await dialog.getByText(/3、9 取高 \+ 6 = 15/u).waitFor();
    await button("未命中").click();
    await pay.click();
    await button("命中").click();
    await dialog.getByText(/重擲 18，與保留的 9 取高，18 \+ 6 = 24/u).waitFor();
    await button("完成").click();
    assert.equal(await spent(POINTS), 1);
    await rollValues([3, 9]);
    await open("fire-bolt");
    await dialog.getByLabel("法術攻擊檢定", { exact: true }).selectOption("");
    await confirm();
    await dialog.getByText(/命中檢定[\s\S]*3 \+ 6 = 9/u).first().waitFor();
    await button("未命中").click();
    await button("保留未命中").click();
    await button("完成").click();
    assert.deepEqual(await page.evaluate(() => ["sorcerer", "wizard", ""].map(spellClass =>
      TabletopSpells.hasInnateAdvantage({ spellClass, spellSource: "class" }))), [true, false, false]);
    assert.equal(await page.evaluate(() => TabletopSpells.hasInnateAdvantage({ spellClass: "sorcerer", spellSource: "granted" })), false);
    // 術法化身在天生術法期間放寬成兩個。
    await open("scorching-ray");
    assert.match(await dialog.locator(".tabletop-cast-metamagic legend").innerText(), /最多選 2 個/u);
    await button("取消").click();

    // 天生術法和中毒同時生效時，直接擲一顆並保留逐擊的命中判定。
    await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["poisoned"] }));
    await open("fire-bolt");
    assert.match(await dialog.innerText(), /天生術法的優勢與中毒的劣勢抵銷/u);
    await confirm();
    await button("命中").waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression), "1d20+6");
    await button("命中").click();
    await button("完成").click();

    // 自創術士戲法也會在施法時看到相抵，不再問第二次。
    const customAttack = await page.evaluate(async () => {
      const saved = await UserContent.saveSpell({ nameZh: "測試星光", nameEn: "", level: 0, school: "塑能", castingTime: "action", castingTimeText: "",
        ritual: false, rangeType: "60", rangeFeet: 5, rangeText: "", verbal: true, somatic: true, material: false, materials: "", duration: "instant",
        durationText: "", concentration: false, description: "發射一束星光。", classes: ["sorcerer"], resolution: [{
          check: { kind: "attack", attack: "spell" }, effect: { kind: "damage", formula: "1d8", damageType: "radiant" }
        }] });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      return saved.spell.spellId;
    });
    await setup(7, [], { activeConditions: ["poisoned"], __spellManagement: { version: 2, manual: false,
      entries: [{ spellId: customAttack, spellClass: "sorcerer" }] } });
    assert.equal(await innate(), true);
    await open(customAttack);
    assert.match(await dialog.innerText(), /天生術法的優勢與中毒的劣勢抵銷/u);
    await confirm();
    await button("命中").waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression), "1d20+6");
    await button("命中").click();
    await button("完成").click();

    // 多道射線的元素親和只計一次，未命中時可改加到另一道。
    await setup(6, [], { "sorcerer-elemental-affinity-damage-type": "fire" });
    await rollValues([10]);
    await open("scorching-ray");
    await confirm();
    for (const ray of [1, 2, 3]) {
      await dialog.getByText(`灼熱射線｜射線 ${ray}/3`).first().waitFor();
      await button("命中").click();
    }
    await button("完成").waitFor();
    assert.equal((await dialog.innerText()).match(/元素親和可改加到另一次命中/gu)?.length, 1);
    await button("完成").click();

    // 術法衝擊追加骰以施法屬性調整值為限，追加的 8 也能再追加。
    await setup(5);
    await rollValues([8]);
    await open("sorcerous-burst");
    await confirm();
    await button("命中").click();
    await button("擲出 8，追加 2d8").click();
    await button("擲出 8，追加 1d8").click();
    assert.match(await dialog.locator(".tabletop-spell-followup__totals").innerText(), /8 \+ 8 \+ 8 \+ 8 \+ 8 = 40/u);
    assert.equal(await button(/擲出 8/u).count(), 0);
    await button("完成").click();

    // 奧術昇華免除消耗最多的選項，仍可照常再付一個。
    await setup(20, ["quickened", "careful", "empowered"]);
    await innate();
    await open("fireball");
    await option("free").check();
    await option("quickened").check();
    await option("careful").check();
    await roll();
    assert.match(await results.innerText(), /1 點術法點，奧術昇華免除瞬發法術的消耗/u);
    await results.locator("summary", { hasText: "強效法術" }).click();
    assert.equal(await button("奧術昇華，免消耗").count(), 0, "同一次施法不能再免除第二個選項");
    await close();
    assert.equal(await spent(POINTS), 1);

    // 逐擊判定時，選定未命中後才詢問追蹤法術。
    await setup(5, ["seeking"]);
    await rollValues([4, 17]);
    const pending = page.evaluate(() => TabletopResolution.run([
      { check: { kind: "attack", attack: "spell" }, effect: { kind: "healing", fixed: 2, target: "self" } }
    ], { title: "測試", numbers: { modifier: 3, saveDc: 14, attackBonus: 6 }, onMiss: TabletopMetamagic.createMissHandler("測試", {}) }));
    await button("未命中").click();
    await button("花 1 點重擲").click();
    await button("命中").click();
    assert.deepEqual((await pending).results.map(row => row.total), [10, 23, 2]);
    await button("完成").click();
    assert.equal(await spent(POINTS), 1);

    // 卷軸與物品同樣能在擲骰後使用，只多一句詢問 DM 的提醒。
    assert.deepEqual(await page.evaluate(() => [{ method: "slot" }, { method: "scroll" }, { method: "item" }, { storedSpell: true }].map(castResult =>
      TabletopMetamagic.createRollFollowup([{ row: { check: "attack" }, result: { values: [4], modifier: 6, total: 10 } }], { spellName: "測試", castResult })
        .querySelector(".tabletop-cast-metamagic__warning")?.textContent.match(/^(?:卷軸|魔法物品)/u)?.[0] || "")), ["", "卷軸", "魔法物品", "魔法物品"]);

    // 擲骰停用時仍能選超魔法，不提供需要原骰的後續操作。
    await setup(5, ["careful", "empowered"]);
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await open("fireball");
    await option("careful").check();
    await confirm();
    await page.waitForFunction(key => TabletopMode.getBuiltInResourceSpent(key) === 1, POINTS);
    await button("完成").waitFor();
    assert.equal(await dialog.locator(".tabletop-spell-followup").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyDraconicActions(browser, url) {
  const { page, errors, dialog, setup, spent, setSpent, button, option, open, confirm } = await openSorcerer(browser, url, 390);
  const save = () => page.evaluate(() => JSON.parse(JSON.stringify(collectStateObject())));
  try {
    // 延效的專注隨存檔保留，分享排除。結束專注後不影響下一個法術。
    await setup(5, ["extended"]);
    await open("haste");
    await option("extended").check();
    await confirm();
    await page.waitForFunction(() => TabletopMode.getConcentrationCast()?.extended === true);
    const saved = await save();
    assert.equal(await page.evaluate(() => "concentrationCast" in collectShareState()), false);
    await page.evaluate(async state => { await applyStateObject(state); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); AppDialog.dismissToasts(); }, saved);
    const card = page.locator("#tabletop-panel-spells .tabletop-concentration");
    assert.match(await card.innerText(), /加速術[\s\S]*延效法術：持續時間加倍/u);
    await button("擲加速術專注體質豁免").click();
    await dialog.getByRole("button", { name: "優勢", exact: true }).click();
    assert.match((await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0])).expression, /^2d20 取高/u);

    // 龍翼花 3 點恢復，點數不足時停用，也不會直接展開。
    await setup(14);
    await page.evaluate(id => { TabletopMode.startState(id); TabletopMode.endState(id); TabletopMode.setPanel("actions"); }, WINGS);
    await page.locator("#tabletop-action-tab-bonus").click();
    await page.locator('[data-action-option-key="dynamic-bonus-sorcerer-curated-dragon-wings"]').click();
    const restore = page.getByRole("button", { name: /^恢復 1 次，花 3 點術法點恢復龍族之翼/u });
    await setSpent(POINTS, 12, 14);
    await page.waitForFunction(() => document.querySelector('#tabletop-action-panel-bonus button[aria-label^="恢復 1 次，花 3 點"]')?.disabled);
    await setSpent(POINTS, 11, 14);
    await page.waitForFunction(() => document.querySelector('#tabletop-action-panel-bonus button[aria-label^="恢復 1 次，花 3 點"]')?.disabled === false);
    await page.evaluate(() => AppDialog.dismissToasts());
    await restore.click();
    assert.match(await dialog.innerText(), /消耗 3 點術法點（3 → 0）。無須動作/u);
    await button("恢復 1 次").click();
    await page.waitForFunction(id => TabletopMode.getBuiltInResourceSpent(id) === 0, WINGS);
    assert.deepEqual([await spent(POINTS), await page.evaluate(id => TabletopMode.isStateActive(id), WINGS)], [14, false]);

    // 與龍同行 18 級才有，免專注的召喚保留原本的專注，另以狀態卡計時。
    await setup(17);
    await open("summon-dragon");
    assert.equal(await dialog.getByLabel("專注", { exact: true }).count(), 0);
    await button("取消").click();
    await setup(18, ["extended"]);
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("haste"));
    await open("summon-dragon");
    assert.match(await dialog.innerText(), /施放後，加速術會結束。[\s\S]*無須材料成分（與龍同行）/u);
    await dialog.getByLabel("專注", { exact: true }).selectOption("free");
    await option("extended").check();
    assert.match(await dialog.locator(".tabletop-cast-summary").innerText(), /不需專注（與龍同行）[\s\S]*2 分鐘/u);
    assert.doesNotMatch(await dialog.innerText(), /加速術會結束/u, "免專注施放不換掉原本的專注");
    await confirm();
    await page.waitForFunction(id => TabletopMode.isStateActive(id), DRAGON);
    await button("關閉").click();
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "haste");
    const summoned = await save();
    assert.deepEqual(summoned.activeStates, [{ id: DRAGON, choices: { "cast-level": "level-5", "damage-type": "cold", duration: "extended" } }]);
    await page.evaluate(async state => { await applyStateObject(state); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); AppDialog.dismissToasts(); }, summoned);
    const state = page.locator(`#tabletop-state-overview [data-tabletop-state="${DRAGON}"]`);
    await state.getByRole("button", { name: "龍族靈體", exact: true }).click();
    await dialog.locator(".beast-card", { hasText: "19" }).waitFor();
    await button("關閉").click();
    assert.match(await page.evaluate(id => TabletopMode.getStateDefinitions().find(item => item.id === id).duration, DRAGON), /2 分鐘/u);
    assert.equal(await page.evaluate(() => TabletopMode.commitRest("shortRest", {}, TabletopMode.getRestContext().token).ok), true);
    assert.equal(await page.evaluate(id => TabletopMode.isStateActive(id), DRAGON), false, "短休後結束");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// 自創超魔法和內建選項共用名額與扣點。卷軸、魔法物品與儲存法術也能選用，消耗要和來源一起定案。
async function verifyMetamagicSources(browser, url) {
  const { page, errors, dialog, results, setup, rollValues, spent, setSpent, innate, button, option, available, open, confirm, roll, close } =
    await openSorcerer(browser, url, 320);
  const TEXT = "user-co-textonly", DICE = "user-co-dicerol1", STEPS = "user-co-resolve1", SECOND = "user-co-resolve2", LONG = "user-co-longtxt1";
  const HEAL = "user-co-formula1", BURST = "user-co-formula2";
  const user = ids => ({ __userClassOptions: { metamagic: ids } });
  const summary = () => dialog.locator(".tabletop-cast-summary").innerText();
  const warning = root => root.locator(".tabletop-cast-metamagic__warning");
  const settle = name => page.getByRole("button", { name: `結算${name}`, exact: true });
  const SCROLL = "卷軸施法可能會影響超魔法的運作，請詢問 DM 是否適用。";
  const ITEM = "魔法物品施法要看文字裁定，敘述如果是產生魔法效果而非自身施放法術，有可能不能搭配超魔法，請詢問 DM。";
  try {
    const customId = await page.evaluate(async ids => {
      const make = (id, name, extra) => ({ id, kind: "metamagic", name, text: "目標的影子慢半拍。", cost: 1, ...extra });
      const merged = await UserContent.mergeLibrary({ version: UserContent.VERSION, classOptions: [
        make(ids[0], "殘影法術", { text: "目標的影子慢 {魅力} 拍" }), make(ids[1], "回響法術", { dice: "1d4", cost: 2 }),
        make(ids[2], "餘燼法術", { resolution: [{ effect: { kind: "damage", formula: "1d6", damageType: "fire" } }] }),
        make(ids[4], "雙生餘燼", { resolution: [{ effect: { kind: "damage", formula: "1d8", damageType: "cold" } }] }),
        make(ids[5], "癒光法術", { resolution: [{ effect: { kind: "healing", amountFormula: "{智力}d6", target: "self" } }] }),
        make(ids[6], "星爆法術", { dice: "〔星爆〕", formulaSeq: 1, formulas: [{ n: 1, name: "星爆", expr: "{智力}d6" }] }),
        make(ids[3], "長篇法術", { text: "第一段說明。\n" + "很長的效果。".repeat(30) })
      ] });
      if (!merged.ok) throw new Error(JSON.stringify(merged));
      const saved = await UserContent.saveSpell({ nameZh: "測試寒潮", nameEn: "", level: 1, school: "塑能", castingTime: "action", castingTimeText: "",
        ritual: false, rangeType: "60", rangeFeet: 5, rangeText: "", verbal: true, somatic: true, material: true, materials: "一片冰", duration: "minute",
        durationText: "", concentration: true, description: "寒氣襲來。", classes: ["sorcerer"], resolution: [{ check: { kind: "target-save",
          abilities: ["con"], dc: { source: "spell" } }, effect: { kind: "damage", formula: "2d6", damageType: "cold" }, scaling: { perSlot: { dice: "1d6" } } }] });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      return saved.spell.spellId;
    }, [TEXT, DICE, STEPS, LONG, SECOND, HEAL, BURST]);

    // 同時選兩個超魔法，第二個的結算或單次骰式錯誤時，整次施法維持原狀。
    await setup(10, [], user([STEPS, HEAL, BURST]));
    assert.equal(await innate(), true);
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("detect-magic"));
    const beforeCast = () => page.evaluate(key => ({
      points: TabletopMode.getBuiltInResourceSpent(key), slots: collectStateObject().__spellSlotsUsed,
      concentration: TabletopMode.getConcentrationSpellId(), history: dndStorage.getItem("dnd.diceRollHistory.v1")
    }), POINTS);
    const before = await beforeCast();
    assert.equal(before.concentration, "detect-magic");
    for (const id of [HEAL, BURST]) {
      await open("haste");
      await option(STEPS).check();
      await option(id).check();
      await confirm();
      await dialog.getByText(/(?:癒光|星爆)法術：骰數須為 1～100/u).waitFor();
      assert.deepEqual(await beforeCast(), before);
      await button("取消").click();
    }

    // 沒有運算機制的也列出，數值照角色填入，並占用同一個名額。
    await setup(10, ["quickened"], user([TEXT, DICE, STEPS]));
    await open("fireball");
    assert.deepEqual(await available(), ["quickened", TEXT, DICE, STEPS]);
    await option(TEXT).focus();
    await page.keyboard.press("Space");
    assert.equal(await option(TEXT).evaluate(node => node === document.activeElement), true);
    assert.deepEqual(await Promise.all([option("quickened").isDisabled(), option(DICE).isDisabled()]), [true, true]);
    assert.match(await summary(), /另消耗 1 點術法點[\s\S]*殘影法術\s*目標的影子慢 3 拍。/u);
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), "320px 不產生橫向捲動");
    await roll();
    assert.match(await results.innerText(), /1 點術法點。殘影法術：目標的影子慢 3 拍。目標敏捷豁免/u);
    assert.equal(await settle("殘影法術").count(), 0, "沒有骰式就不需要結算");
    await close();
    assert.equal(await spent(POINTS), 1);

    // 有骰式的在施法結果下方結算，不蓋掉原本的傷害，也只能結算一次。
    await rollValues([3]);
    await open("fireball");
    await option(DICE).check();
    await roll();
    await rollValues([4]);
    await settle("回響法術").focus();
    await page.keyboard.press("Enter");
    await results.getByText("4 = 4").or(results.locator(".tabletop-spell-followup__user [role=status]", { hasText: "4" })).first().waitFor();
    assert.equal(await settle("回響法術").getAttribute("aria-disabled"), "true");
    assert.equal(await settle("回響法術").evaluate(node => node === document.activeElement), true);
    assert.match(await results.innerText(), /= 24/u, "原本的火球術傷害仍在");
    await close();
    assert.equal(await spent(POINTS), 3, "費用在施法時付清，結算不再扣點");
    await open("fireball");
    await option(STEPS).check();
    await roll();
    await settle("餘燼法術").click();
    await results.locator("h3", { hasText: "餘燼法術" }).waitFor();
    assert.equal(await results.locator(".dice-roller-automated-result").count(), 2, "結算接在火球術傷害下方");
    await close();
    assert.equal(await spent(POINTS), 4);

    // 沒有擲骰結果的法術，施法後直接結算。
    await open("haste");
    await option(STEPS).check();
    await roll();
    assert.match(await results.innerText(), /火焰/u);
    await close();
    assert.equal(await spent(POINTS), 5);

    // 術法化身可同時選兩個。沒有原本的擲骰結果時，兩筆結算都留在同一個視窗。
    await setup(10, [], user([STEPS, SECOND]));
    await page.evaluate(() => {
      const selection = { userRolls: ["user-co-resolve1", "user-co-resolve2"].map(id => ({ id, name: id })) };
      void TabletopMetamagic.resolveUserRolls({ metamagic: selection }, document.body);
    });
    await results.locator("h3", { hasText: "雙生餘燼" }).waitFor();
    assert.equal(await results.locator(".dice-roller-automated-result").count(), 2);
    await close();

    // 擲骰停用時，結算按鈕改放在摘要視窗。
    await setup(10, [], user([STEPS, LONG]));
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await open("fireball");
    // 長說明收在展開區，改選後仍維持展開。
    const more = dialog.locator(".tabletop-cast-metamagic__more");
    assert.equal(await more.locator("p").isVisible(), false);
    await more.locator("summary").click();
    await option(STEPS).check();
    assert.equal(await more.locator("p").isVisible(), true);
    await confirm();
    await settle("餘燼法術").waitFor();
    await button("完成").click();
    await page.evaluate(() => DiceRoller.setEnabled(true));

    // 自創法術的視窗會整塊重畫，焦點仍留在剛改的選項。
    const known = [...SPELLS, [customId, 1]].map(([spellId, ring]) => ({ spellId, spellClass: "sorcerer", ring }));
    await setup(10, ["subtle", "transmuted", "extended", "empowered"], { __spellManagement: { version: 2, manual: false, entries: known } });
    await open(customId);
    await option("transmuted").focus();
    await page.keyboard.press("Space");
    assert.equal(await option("transmuted").evaluate(node => node === document.activeElement), true);
    await button("取消").click();

    // 卷軸：說明在選項上方。取消、卷軸用不掉或術法點不足時都不扣點。
    const castScroll = (spellId, kept = false) => page.evaluate(([spellId, kept]) => {
      window.scrolls = 0;
      window.scrollCast = TabletopSpells.castSpellScroll(spellId, { scroll: { saveDc: 15, attackBonus: 7 },
        commit() { if (kept) return null; window.scrolls++; return document.body; } });
      return null;
    }, [spellId, kept]);
    const scrollResult = () => page.evaluate(async () => [await window.scrollCast, window.scrolls]);
    await castScroll("fireball");
    assert.equal(await warning(dialog).innerText(), SCROLL);
    assert.ok(await dialog.evaluate(node => {
      const box = selector => node.querySelector(selector).getBoundingClientRect();
      return box(".tabletop-cast-metamagic__warning").bottom <= box("[data-cast-metamagic]").top;
    }), "警示在選項上方");
    // 卷軸原本就不需要材料，仍要言語與姿勢。
    await option("subtle").check();
    assert.match(await summary(), /精妙法術\s*無須言語、姿勢成分。/u);
    await button("取消").click();
    assert.deepEqual([await scrollResult(), await spent(POINTS)], [[false, 0], 0]);
    await castScroll("fireball", true);
    await option("transmuted").check();
    await confirm();
    assert.deepEqual([await scrollResult(), await spent(POINTS)], [[false, 0], 0], "卷軸沒用掉就不扣術法點");
    await castScroll("fireball");
    await option("transmuted").check();
    await dialog.getByLabel("轉化後的傷害類型").selectOption("cold");
    await roll();
    assert.deepEqual([await scrollResult(), await spent(POINTS)], [[true, 1], 1]);
    assert.match(await results.innerText(), /冷凍/u);
    assert.equal(await warning(results).innerText(), SCROLL, "強效法術也提醒詢問 DM");
    await close();
    assert.deepEqual(await page.evaluate(spellId => TabletopSpells.getMetamagicContext({ spellId, spell: SpellCatalog.getSpell(spellId) },
      { methodId: "item" }).damageTypes, customId), ["cold"]);
    await castScroll(customId);
    assert.equal(await warning(dialog).innerText(), SCROLL);
    assert.match(await dialog.locator(".tabletop-cast-metamagic").innerText(), /持續時間由 1 分鐘增至 2 分鐘/u);
    await option("extended").check();
    await roll();
    assert.deepEqual([await scrollResult(), await spent(POINTS)], [[true, 1], 2]);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getConcentrationCast().spellId, TabletopMode.getConcentrationCast().extended]), [customId, true]);
    await close();

    const polymorph = async kept => {
      await castScroll("polymorph", kept);
      await option("extended").check();
      await confirm();
      await page.locator("[role=dialog]:visible button", { hasText: /^選擇$/u }).first().click();
    };
    await setup(10, ["extended"]);
    await polymorph(true);
    assert.deepEqual([await scrollResult(), await spent(POINTS)], [[false, 0], 0]);
    await polymorph(false);
    assert.deepEqual([await scrollResult(), await spent(POINTS)], [[true, 1], 1]);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.isStateActive("spell-polymorph"), TabletopMode.getConcentrationSpellId(),
      TabletopMode.getConcentrationCast()?.extended]), [true, "polymorph", true]);

    // 魔法物品：充能和術法點一起扣。從物品施法不需要成分，精妙法術沒有作用。
    const stored = (spellId, level) => ({ uid: "sword-" + spellId, itemId: "長劍", quantity: 1, storedSpell: { spellId, level,
      source: { key: "class:sorcerer", classId: "sorcerer" }, stats: { modifier: 4, saveDc: 16, attackBonus: 8, proficiencyBonus: 4, characterLevel: 10 },
      featureId: "user-cl-storetst-f1", maxUses: 2 } });
    const items = [{ uid: "wand", quantity: 1, magic: { id: "wand-of-fireballs" }, attuned: true, charges: { charges: 4 } },
      stored("charm-person", 1), stored("fireball", 3)];
    const castItem = uid => page.evaluate(uid => {
      TabletopMode.setPanel("spells");
      void TabletopSpells.castItemSpell(TabletopSpells.getItemSpellEntries().find(entry => entry.itemSpell.uid === uid));
    }, uid);
    await setup(10, ["subtle", "transmuted", "extended", "twinned"], { __inventory: { version: 1, items }, mainHand: "火球魔杖" });
    await castItem("wand");
    assert.equal(await warning(dialog).innerText(), ITEM);
    assert.deepEqual(await available(), ["transmuted"]);
    assert.match(await dialog.locator(".tabletop-cast-metamagic__note").innerText(), /精妙法術（沒有可免除的成分）/u);
    await option("transmuted").check();
    await dialog.getByLabel("轉化後的傷害類型").selectOption("thunder");
    await roll();
    assert.deepEqual([await spent(POINTS), await page.evaluate(() => Inventory.getCharges(Inventory.getEntry("wand"))[0].left)], [1, 3]);
    assert.match(await results.innerText(), /1 點術法點[\s\S]*雷鳴/u);
    await close();

    // 物品上的儲存法術同樣開放。次數、術法點與升環在同一次交易定案。
    const uses = uid => page.evaluate(uid => Inventory.getEntry(uid).storedSpell.used || 0, uid);
    await castItem("sword-charm-person");
    assert.equal(await warning(dialog).innerText(), ITEM);
    await option("twinned").check();
    assert.match(await summary(), /施放環階\s*2 環[\s\S]*消耗 1 點/u);
    await button("取消").click();
    assert.deepEqual([await uses("sword-charm-person"), await spent(POINTS)], [0, 1]);
    await castItem("sword-fireball");
    await option("transmuted").check();
    await dialog.getByLabel("轉化後的傷害類型").selectOption("acid");
    await setSpent(POINTS, 10, 10);
    await button("施放").click();
    await dialog.getByText("術法點不足，請重新選擇超魔法。").waitFor();
    assert.equal(await uses("sword-fireball"), 0, "術法點不足時不消耗儲存次數");
    await setSpent(POINTS, 2, 10);
    await button("施放").click();
    await results.waitFor();
    assert.match(await results.innerText(), /強酸/u);
    assert.deepEqual([await uses("sword-fireball"), await spent(POINTS)], [1, 3]);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifySorcererActions(browser, url) {
  await Promise.all([verifyMetamagicCasting(browser, url), verifyDraconicActions(browser, url), verifyMetamagicSources(browser, url)]);
}

module.exports = { verifySorcererActions };
