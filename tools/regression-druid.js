"use strict";

const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet } = require("./regression-workspace");

const SHAPE = "druid-wild-shape";
const PRIMAL = { "druid-elemental-fury-primal-strike": true };
const POTENT = { "druid-elemental-fury-potent-spellcasting": true };
const inForm = (key, extra = {}) => ({ druid: { knownForms: [key], formKey: key, ...extra } });

async function openDruid(browser, url, width) {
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
    setup: (level, extra = {}, panel = "actions") => page.evaluate(async ([level, extra, panel]) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "druid", subclass: "land", "druid-land": "arid", level: String(level), race: "human", background: "soldier",
        str: "14", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40", armor: "", mainHand: "長棍", offHand: "",
        __inventory: { version: 1, items: [{ uid: "staff", itemId: "長棍", quantity: 1 }] },
        "spellcasting-ability": "wis", "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        "druid-shaman": true, "druid-elemental-fury-primal-strike": false, "druid-elemental-fury-potent-spellcasting": false,
        __spellManagement: { version: 2, manual: false, entries: [] }, __spellSlotsUsed: {}, temporaryHp: 0, concentrationSpellId: "",
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, activeStates: [], activeConditions: [], exhaustionLevel: 0,
        druid: { knownForms: ["wolf"] }, ...extra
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
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    remaining: () => page.evaluate(() => TabletopMode.getDruidContext().remaining),
    showSpell: spellId => page.evaluate(id => {
      AppDialog.dismissToasts();
      TabletopMode.setPanel("spells");
      const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === id);
      TabletopSpells.showSpellDetail(entry, document.querySelector(`[data-spell-id="${id}"]`));
    }, spellId),
    rest: kind => page.evaluate(kind => {
      const context = TabletopMode.getRestContext({ includeCraftedExpiration: kind === "longRest", kind });
      return TabletopMode.commitRest(kind, {}, context.token).ok;
    }, kind),
    fits: () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1))
  };
}

// 常青荒野形態：次數用完才提醒，選恢復或直接擲都只擲一次先攻，取消則不擲也不恢復。
async function verifyInitiative({ page, dialog, button, setup, dice, history, remaining, fits }) {
  const initiative = page.locator("#tabletop-initiative button").first();
  const start = async (level, used) => {
    await setup(level, { builtInResourceUsage: { [SHAPE]: used } }, "overview");
    await dice(9);
    await initiative.click();
  };
  await start(20, 4);
  assert.match(await dialog.innerText(), /荒野形態剩 0／4 次。可用「常青荒野形態」恢復 1 次。/u);
  assert.ok(await fits());
  const before = await history(1);
  await button("取消").click();
  assert.deepEqual([await remaining(), await history(1)], [0, before], "取消不擲骰也不恢復");
  await initiative.click();
  await button("不恢復，直接擲").click();
  assert.deepEqual([await remaining(), (await history(1))[0]], [0, "1d20+2"]);
  await initiative.click();
  await button("恢復並擲先攻").click();
  assert.deepEqual([await remaining(), (await history(1))[0]], [1, "1d20+2"]);
  await page.evaluate(() => AppDialog.dismissToasts());
  await initiative.click();
  assert.equal(await dialog.count(), 0, "還有次數時直接擲");
  await start(19, 4);
  assert.equal(await dialog.count(), 0, "20 級才有常青荒野形態");
}

// 獸形施法只擋材料標價或會消耗的法術，不需要材料的來源不受限。
async function verifyBeastSpells({ page, dialog, button, setup, showSpell }) {
  const spells = { __spellManagement: { version: 2, manual: false,
    entries: ["stoneskin", "greater-restoration", "cure-wounds"].map(spellId => ({ spellId, spellClass: "druid" })) } };
  const blocked = () => page.evaluate(() => Object.fromEntries(["stoneskin", "greater-restoration", "cure-wounds", "find-familiar"].map(id => {
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === id);
    return [id, TabletopMode.getCastingBlocker(entry).blocked];
  })));
  await setup(18, { ...spells, ...inForm("wolf") }, "spells");
  assert.deepEqual(await blocked(), { stoneskin: true, "greater-restoration": true, "cure-wounds": false, "find-familiar": false });
  assert.deepEqual(await page.evaluate(() => [
    TabletopMode.getCastingBlocker({ spellId: "stoneskin", itemSpell: {} }).blocked, TabletopMode.getCastingBlocker().blocked,
    TabletopMode.commitSpellCastResource(TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "stoneskin"), {}).ok
  ]), [false, false, false], "物品與卷軸不需要材料，受限法術不能扣法術位");
  const hint = id => page.locator(`.tabletop-spell-card:has([data-spell-id="${id}"])`).first().innerText();
  assert.match(await hint("stoneskin"), /變形中不能施放。/u);
  assert.doesNotMatch(await hint("cure-wounds"), /變形中不能施放/u);
  await showSpell("stoneskin");
  assert.match(await dialog.innerText(), /荒野形態中不能施放：這個法術的材料有標價或會消耗。解除形態後就能施放。/u);
  assert.equal(await button("施法").count(), 0);
  await button("關閉").click();
  await showSpell("cure-wounds");
  assert.doesNotMatch(await dialog.innerText(), /獸形施法|變形期間/u);
  await button("施法").waitFor();
  await button("關閉").click();
  await setup(18, spells, "spells");
  assert.deepEqual(await blocked(), { stoneskin: false, "greater-restoration": false, "cure-wounds": false, "find-familiar": false }, "原形照常施法");
  await setup(17, { ...spells, ...inForm("wolf") }, "spells");
  assert.equal((await blocked())["cure-wounds"], true, "17 級變形中仍不能施法");
}

// 強化元素狂怒：射程 10 呎以上的德魯伊戲法加 300 呎，卡片與說明都列出換算後的距離。
async function verifyCantripRange({ page, dialog, button, setup, showSpell }) {
  const spells = { __spellManagement: { version: 2, manual: false, entries: [{ spellId: "shillelagh", spellClass: "druid" }] } };
  const card = id => page.locator(`.tabletop-spell-card:has([data-spell-id="${id}"])`).first();
  const note = /強化元素狂怒：射程 120 呎延長為 420 呎。/u;
  await setup(15, { ...POTENT, ...spells }, "spells");
  assert.match(await card("fire-bolt").innerText(), note);
  assert.doesNotMatch(await card("shillelagh").innerText(), /延長為/u);
  await showSpell("fire-bolt");
  assert.match(await dialog.innerText(), note);
  await button("關閉").click();
  for (const [level, option] of [[14, POTENT], [15, PRIMAL]]) {
    await setup(level, { ...option, ...spells }, "spells");
    assert.doesNotMatch(await card("fire-bolt").innerText(), /延長為/u);
  }
}

// 原初打擊和神聖打擊一樣列在武器命中視窗，重擊時加倍，反應攻擊不列。
async function verifyPrimalStrike({ page, dialog, button, setup, dice, history, fits }) {
  const attack = async () => {
    await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-panel-actions").getByRole("button", { name: /長棍攻擊結算/u }).click();
  };
  await setup(15, PRIMAL);
  await dice(15, 4, 5, 6);
  await attack();
  assert.match(await dialog.innerText(), /^主手長棍・攻擊[\s\S]*原初打擊：命中生物時可多造成 2d8 傷害，自己的回合限 1 次。[\s\S]*要加原初打擊，就按下方的傷害類型。[\s\S]*原初打擊傷害 2d8/u);
  assert.ok(await fits());
  await button("命中＋火焰").click();
  await button("完成").waitFor();
  assert.match(await dialog.innerText(), /原初打擊｜火焰/u);
  assert.ok((await history(4)).includes("2d8"));
  await button("完成").click();

  await dice(20, 4, 5, 6, 7);
  await attack();
  assert.match(await dialog.innerText(), /原初打擊傷害 4d8（重擊）/u);
  await button("命中＋雷鳴").click();
  await button("完成").waitFor();
  assert.ok((await history(4)).includes("4d8"));
  await button("完成").click();

  await dice(15, 4);
  await attack();
  await button("命中，不加原初打擊").click();
  await button("完成").waitFor();
  assert.doesNotMatch(await dialog.innerText(), /原初打擊｜/u);
  await button("完成").click();

  await page.evaluate(() => { TabletopMode.setPanel("actions"); TabletopActions.setMode("reaction"); });
  const option = page.locator('#tabletop-action-panel-reaction [data-action-option-key$="opportunity-attack"]').first();
  if (await option.getAttribute("aria-expanded") !== "true") await option.click();
  await page.locator("#tabletop-action-panel-reaction .tabletop-action-description:visible").getByRole("button", { name: /攻擊結算/u }).click();
  await button("擲 1 顆").click();
  assert.doesNotMatch(await dialog.allInnerTexts().then(texts => texts.join()), /原初打擊/u, "藉機攻擊不在自己的回合");
  await button("未命中").click();
  await button("完成").click();

  // 單獨擲額外傷害時也能選重擊。
  await setup(7, PRIMAL);
  await dice(3, 4);
  await page.locator("#tabletop-druid-actions").getByRole("button", { name: "原初打擊 +1d8", exact: true }).click();
  await dialog.getByLabel("傷害類型").selectOption("閃電");
  await dialog.getByLabel("重擊（傷害骰加倍）").check();
  await button("擲額外傷害").click();
  assert.deepEqual(await history(1), ["2d8"]);
}

// 野獸攻擊卡的攻擊結算：確認命中與重擊、原初打擊、多段傷害、受創時改用的傷害、攻擊說明的骰子，以及次數。
async function verifyBeastAttack({ page, dialog, button, setup, dice, history, fits }) {
  const card = page.locator("#tabletop-weapon-summary .druid-beast-attack-card");
  const attack = (name = "") => card.getByRole("button", { name: new RegExp(`${name}攻擊結算$`, "u") }).first().click();
  const text = () => dialog.innerText();
  const finish = async () => {
    await button("完成").waitFor();
    assert.ok(await fits(), "結果不溢出");
    const result = await text();
    await button("完成").click();
    return result;
  };
  const pageFits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

  // 還沒有原初打擊時也要確認命中，未命中不擲傷害，也不列命中後的說明。
  await setup(4, inForm("wolf"));
  assert.ok(await pageFits());
  await dice(12, 3);
  await attack("狼咬擊");
  assert.match(await text(), /狼・咬擊[\s\S]*近戰命中檢定[\s\S]*重擊（傷害骰加倍）/u);
  assert.doesNotMatch(await text(), /原初打擊/u);
  await button("未命中").click();
  const missed = await finish();
  assert.match(missed, /咬擊｜未命中/u);
  assert.doesNotMatch(missed, /倒地|傷害｜/u);
  await attack("狼咬擊");
  await button("命中").click();
  const hit = await finish();
  assert.match(hit, /咬擊｜傷害｜穿刺[\s\S]*命中效果：若目標是中型或更小的生物，目標陷入倒地狀態。/u);
  assert.deepEqual(await history(2), ["1d6+2", "1d20+4"]);

  // 重擊加倍每一段傷害骰與原初打擊，固定加值不變。
  await setup(15, { ...PRIMAL, ...inForm("giant_spider") });
  await dice(20, 2);
  await attack();
  assert.match(await text(), /原初打擊：命中生物時可多造成[\s\S]*原初打擊傷害 4d8（重擊）/u);
  assert.ok(await fits());
  await button("命中＋火焰").click();
  assert.match(await finish(), /穿刺[\s\S]*毒素[\s\S]*原初打擊｜火焰/u);
  assert.deepEqual(await history(4), ["4d8", "4d6", "2d8+3", "1d20+5"]);
  await dice(12, 2);
  await attack();
  await button("命中，不加原初打擊").click();
  assert.doesNotMatch(await finish(), /原初打擊｜/u);

  // 沒有骰子的固定傷害照原值，重擊也不加倍。
  await setup(8, inForm("rat"));
  await dice(20);
  await attack();
  await button("命中").click();
  assert.match(await finish(), /傷害｜穿刺 1/u);

  // 說明裡的骰子留給玩家決定，重擊時一起加倍。
  await setup(8, inForm("elk"));
  await dice(20, 2);
  await attack();
  await button("命中").click();
  await button("完成").waitFor();
  assert.match(await text(), /目標額外受到\s*2d6\s*鈍擊傷害，並陷入倒地狀態。（重擊，傷害骰已加倍）/u);
  await dialog.getByRole("button", { name: /擲麋鹿頂撞：2d6/u }).click();
  assert.deepEqual(await history(1), ["2d6"]);
  await button("完成").click();

  // 目標受創時整組傷害改用另一組。
  await setup(8, inForm("blood_hawk"));
  await dice(12, 2);
  await attack();
  await dialog.getByLabel("這一擊的傷害").selectOption({ label: "受創目標的傷害：1d8+2 穿刺" });
  assert.ok(await fits());
  await button("命中").click();
  await finish();
  assert.deepEqual(await history(2), ["1d8+2", "1d20+4"]);

  // 祝福術加在命中，不加在傷害。
  await setup(8, { ...inForm("wolf"), concentrationSpellId: "bless", concentrationCast: { spellId: "bless", effectiveLevel: 1, onSelf: true } });
  await dice(12, 3);
  await attack();
  await button("命中").click();
  assert.match(await finish(), /祝福術加 1d4/u);
  assert.deepEqual(await history(2), ["1d6+2", "1d20+4+1d4"]);

  // 充能攻擊擲命中後自動標記已使用，恢復前不能再結算。
  await setup(8, inForm("ape"));
  await dice(12, 2);
  await attack("石塊");
  await button("先不擲傷害").click();
  assert.match(await finish(), /石塊已標記為「已使用」。/u);
  const rock = card.filter({ hasText: "石塊" });
  assert.equal(await rock.getByLabel("石塊已使用").isChecked(), true, "已擲命中就算用掉");
  assert.equal(await rock.getByRole("button", { name: /攻擊結算/u }).isDisabled(), true);
  assert.equal(await card.getByRole("button", { name: /拳擊攻擊結算/u }).isDisabled(), false);
  await rock.getByLabel("石塊已使用").uncheck();
  await attack("石塊");
  await button("命中").click();
  assert.match(await finish(), /遠程命中檢定[\s\S]*石塊已標記為「已使用」。/u);

  // 沒開擲骰時手動輸入總值。取消輸入不算用掉。
  await rock.getByLabel("石塊已使用").uncheck();
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await attack("石塊");
  await button("取消").click();
  assert.equal(await rock.getByLabel("石塊已使用").isChecked(), false);
  await attack("石塊");
  await dialog.getByRole("textbox").or(dialog.getByRole("spinbutton")).fill("18");
  await button("確定").click();
  await dialog.getByLabel("重擊（傷害骰加倍）").check();
  await button("命中").click();
  assert.match(await text(), /4d6\+3/u);
  await dialog.getByRole("textbox").or(dialog.getByRole("spinbutton")).fill("16");
  await button("確定").click();
  assert.match(await finish(), /16/u);
}

// 變形後的藉機攻擊列出野獸的近戰攻擊。這是反應，不列原初打擊，用掉的攻擊也不列。
async function verifyBeastOpportunity({ page, dialog, button, setup, dice, history, fits }) {
  const open = async () => {
    await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("actions"); TabletopActions.setMode("reaction"); });
    const panel = page.locator("#tabletop-action-panel-reaction");
    const option = panel.locator('[data-action-option-key$="opportunity-attack"]').first();
    if (await option.getAttribute("aria-expanded") !== "true") await option.click();
    await panel.locator(".tabletop-action-description:visible").getByRole("button", { name: /攻擊結算/u }).click();
  };
  const labels = () => dialog.getByLabel("攻擊方式").locator("option").allTextContents();
  await setup(8, { ...PRIMAL, ...inForm("wolf") });
  await dice(20, 3);
  await open();
  assert.equal((await labels())[0], "狼咬擊");
  assert.match(await dialog.innerText(), /命中 \+4，傷害 1d6\+2 穿刺/u);
  assert.ok(await fits());
  await button("擲 2 顆取高").click();
  assert.match(await dialog.innerText(), /^藉機攻擊・狼咬擊/u);
  assert.doesNotMatch(await dialog.innerText(), /原初打擊/u);
  await button("命中").click();
  await button("完成").waitFor();
  assert.match(await dialog.innerText(), /命中效果：若目標是中型或更小的生物/u);
  assert.deepEqual(await history(2), ["2d6+2", "2d20 取高+4"]);
  await button("完成").click();
  // 猿猴的石塊是遠程攻擊，不能用來藉機攻擊。
  await setup(8, inForm("ape"));
  await open();
  const ape = await labels();
  assert.ok(ape.includes("猿猴拳擊") && !ape.some(label => label.includes("石塊")), ape.join());
  await button("取消").click();
  await setup(8, {});
  await open();
  assert.ok(!(await dialog.innerText()).includes("咬擊"), "原形只列自己的攻擊");
  await button("取消").click();
}

// 變形會消耗次數，視窗不預選，選好野獸才能按。
async function verifyShapeChoice({ page, dialog, button, setup, remaining }) {
  for (const extra of [{ druid: { knownForms: ["rat", "wolf"] } }, { druid: { knownForms: ["rat", "wolf"], formKey: "wolf" } }]) {
    await setup(4, extra, "overview");
    const before = await remaining();
    assert.equal((await page.locator("#tabletop-druid-overview").innerText()).includes("更換會消耗 1 次荒野形態"), Boolean(extra.druid.formKey));
    await page.locator("#tabletop-druid-overview").getByRole("button", { name: extra.druid.formKey ? "更換形態" : "變形", exact: true }).click();
    assert.equal(await dialog.locator(".druid-form-card.is-selected").count(), 0);
    assert.equal(await button("先選一種野獸").isDisabled(), true);
    await dialog.locator('.druid-form-card[data-beast="rat"]').click();
    await button("變成老鼠").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual([await page.evaluate(() => TabletopMode.collectState().druid.formKey), await remaining()], ["rat", before - 1]);
  }
}

// 子職給的傷害類型與額外傷害也進結算。房規變身不是荒野形態，不列原初打擊。
async function verifyBeastAttackSources({ page, dialog, button, setup, dice, history }) {
  const card = page.locator("#tabletop-weapon-summary .druid-beast-attack-card");
  const attack = () => card.getByRole("button", { name: /攻擊結算$/u }).first().click();
  await setup(8, PRIMAL);
  await page.evaluate(() => {
    getSelectedSubclass("druid").features.push({ id: "test-shape-grants", level: 4, name: "試驗", stateGrants: [{ state: "druid-wild-shape",
      grants: { wildShapeDamageType: "cold", wildShapeExtraDamage: { formula: "1d4", damageType: "fire" } } }] });
    markClassContentChanged();
  });
  try {
    await setup(8, { ...PRIMAL, ...inForm("wolf") });
    await page.getByLabel("將野獸攻擊的傷害改為冷凍傷害").check();
    await dice(20, 2);
    await attack();
    await dialog.getByLabel(/（條件成立時）＋2d4 火焰傷害/u).check();
    await button("命中＋雷鳴").click();
    await button("完成").waitFor();
    assert.match(await dialog.innerText(), /咬擊｜傷害｜冷凍[\s\S]*｜火焰[\s\S]*/u);
    assert.deepEqual((await history(4)).sort(), ["1d20+4", "2d4", "2d6+2", "2d8"]);
    await button("完成").click();
  } finally {
    await page.evaluate(() => { getSelectedSubclass("druid").features.pop(); markClassContentChanged(); });
  }

  await page.evaluate(async () => {
    const saved = await UserContent.replaceLibrary({ ...UserContent.getExportState(), subclasses: [{ id: "user-sc-beast001", class: "druid",
      name: "試驗結社", shortName: "試驗", featureSeq: 1, features: [{ n: 1, level: 3, name: "獸化", text: "變成野獸。",
        resource: { label: "獸化次數", uses: { kind: "fixed", count: 2 }, recover: { short: 0 } },
        transformation: { types: ["beast"], maxCr: "2", known: 4, flight: true, mode: "bonus", hours: 1, tempHp: 5, casting: false, spend: true } }] }] });
    if (!saved.ok) throw new Error("測試房規無法儲存");
  });
  await setup(8, { ...PRIMAL, subclass: "user-sc-beast001", druid: {} });
  assert.deepEqual(await page.evaluate(() => {
    const id = "user-sc-beast001-f1";
    return [TabletopMode.setTransformationKnown(id, ["ape"]).ok, TabletopMode.commitTransformation(id, { formId: "ape",
      equipment: { armor: "merge", main: "merge", off: "merge", other: "wear" } }).ok];
  }), [true, true]);
  await dice(15, 2);
  await card.getByRole("button", { name: /石塊攻擊結算/u }).click();
  assert.doesNotMatch(await dialog.innerText(), /原初打擊/u);
  await button("命中").click();
  await button("完成").click();
  assert.equal(await card.getByRole("button", { name: /石塊攻擊結算/u }).isDisabled(), true);
  // 房規變身也在長休結束，視窗列出能力名稱。短休不會結束。
  await page.evaluate(() => TabletopMode.setPanel("resources"));
  await page.locator("#tabletop-resource-tab-rest").click();
  for (const [kind, ends] of [["shortRest", false], ["longRest", true]]) {
    await page.locator(`[data-rest="${kind}"]`).click();
    assert.equal((await dialog.innerText()).includes("獸化結束。"), ends, kind);
    await button("取消").click();
  }
}

// 攻擊備註存檔用原文，跑團寫完整，PDF 欄位窄改印短版，玩家自己寫的部分保留。
async function verifyAttackNote({ page, setup }) {
  await page.addScriptTag({ url: "/pdf-field-map.js" });
  for (const [level, dice] of [[7, "1d8"], [15, "2d8"]]) {
    await setup(level, { ...PRIMAL, "atk-main-note": "家傳武器" });
    const card = page.locator("#tabletop-weapon-summary .tabletop-weapon-note-text").first();
    assert.match(await card.innerText(), new RegExp(`家傳武器.*原初打擊：可加 ${dice} 冷凍、火焰、閃電或雷鳴傷害`, "u"));
    const [stored, ...printed] = await page.evaluate(() => {
      const state = collectStateObject();
      return [state["atk-main-note"], buildPdfFieldPayload(state)["wp-note-1"], buildPdfFieldPayload(state, { sheetTemplate: "official" }).note1];
    });
    assert.match(stored, new RegExp(`家傳武器.*\\+${dice}冷凍/火焰/閃電/雷鳴傷害`, "u"));
    for (const note of printed.filter(Boolean)) {
      assert.match(note, new RegExp(`\\+${dice}冷/火/電/雷`, "u"));
      assert.doesNotMatch(note, /冷凍|雷鳴/u);
    }
    assert.ok(printed[0]);
  }
}

// 長休：提醒可改選的項目，只列實際結束的形態與夥伴，野獸的每日能力恢復可用。短休不清除。
async function verifyRest({ page, dialog, button, setup, rest }) {
  const open = async kind => {
    await page.evaluate(() => TabletopMode.setPanel("resources"));
    await page.locator("#tabletop-resource-tab-rest").click();
    await page.locator(`[data-rest="${kind}"]`).click();
    const text = await dialog.innerText();
    await button("取消").click();
    return text;
  };
  await setup(6, {}, "resources");
  const idle = await open("longRest");
  assert.match(idle, /長休後可以做[\s\S]*施法：到角色卡的「準備法術」可重選德魯伊的準備法術，數量不限。/u);
  assert.match(idle, /荒野形態：可將 1 種已知形態換成另一種/u);
  assert.match(idle, /可以換一種地貌/u);
  assert.doesNotMatch(idle, /荒野夥伴|荒野形態結束/u);
  assert.doesNotMatch(await open("shortRest"), /已知形態|準備法術/u);
  await setup(6, inForm("wolf"), "resources");
  assert.match(await open("longRest"), /荒野形態結束。/u);
  await setup(6, inForm("wolf", { companion: true, beastUsed: ["octopus:ink_cloud"] }), "resources");
  assert.match(await open("longRest"), /荒野形態、荒野夥伴結束。/u);
  const druid = () => page.evaluate(() => { const { formKey, companion, beastUsed } = TabletopMode.collectState().druid; return [formKey, companion, beastUsed]; });
  assert.ok(await rest("shortRest"));
  assert.deepEqual(await druid(), ["wolf", true, ["octopus:ink_cloud"]]);
  assert.ok(await rest("longRest"));
  assert.deepEqual(await druid(), ["", false, []]);
  // 房規變身的每日能力同樣在長休恢復，已知形態保留。
  const transformations = { known: { "user-sc-beast001-f1": ["octopus"] }, used: { "user-sc-beast001-f1": ["octopus:ink_cloud"] } };
  const read = () => page.evaluate(() => TabletopMode.collectState().transformations);
  await setup(6, { transformations }, "resources");
  assert.ok(await rest("shortRest"));
  assert.deepEqual(await read(), transformations);
  assert.ok(await rest("longRest"));
  assert.deepEqual(await read(), { known: transformations.known });
}

// 自然聖域寫出掩蔽的數值與目前地貌的抗性。自然恢復的消耗寫法和其他免費施法一致。
async function verifyLandText({ page, dialog, button, setup, showSpell }) {
  for (const [land, type] of [["arid", "火焰傷害"], ["tropical", "毒素傷害"]]) {
    await setup(14, { "druid-land": land }, "overview");
    assert.ok(await page.evaluate(() => TabletopMode.startState("druid-natures-sanctuary").ok));
    await page.locator("#tabletop-panel-overview").getByText(`盟友在聖域內也有${type}抗性，和你的自然守護相同。`).waitFor();
    const card = await page.locator('[data-tabletop-state="druid-natures-sanctuary"]').first().innerText();
    assert.match(card, /荒野形態剩 2／3[\s\S]*重新啟動會再消耗 1 次荒野形態。/u);
  }
  await setup(6, {}, "spells");
  const free = page.locator('.tabletop-spell-card:has([data-spell-id="burning-hands"]) .tabletop-spell-card__use').first();
  assert.equal((await free.innerText()).trim(), "免費（共用）");
  // 320px 的兩欄卡片也要維持一行，不能擠成直排蓋住法術名稱。
  await page.setViewportSize({ width: 320, height: 800 });
  assert.ok(await free.evaluate(node => {
    const box = node.getBoundingClientRect();
    return box.height <= 30 && node.scrollHeight <= node.clientHeight + 1 && box.right <= node.closest(".tabletop-spell-card").getBoundingClientRect().right;
  }));
  await showSpell("burning-hands");
  await button("施法").click();
  assert.match(await dialog.innerText(), /1 次自然恢復免費施法（1 → 0），不消耗法術位。所有結社法術共用這 1 次，長休後恢復/u);
  await button("取消").click();
}

async function verifyDruidActions(browser, url) {
  // 兩種寬度各開自己的頁面，在同一個瀏覽器裡一起跑。
  const run = async (width, checks) => {
    const context = await openDruid(browser, url, width);
    try {
      for (const check of checks) await check(context);
      assert.deepEqual(context.errors, []);
    } finally {
      await context.page.close();
    }
  };
  await Promise.all([
    run(320, [verifyInitiative, verifyPrimalStrike, verifyBeastAttack, verifyBeastSpells, verifyShapeChoice, verifyBeastOpportunity]),
    run(720, [verifyInitiative, verifyPrimalStrike, verifyCantripRange, verifyAttackNote, verifyRest, verifyLandText, verifyBeastAttack, verifyBeastAttackSources])
  ]);
  console.log("Druid: Evergreen Wild Shape, Beast Spells, cantrip range, Primal Strike, beast attack resolution, rest reminders and Circle of the Land text passed.");
}

module.exports = { verifyDruidActions };
