"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");

const OVERCHANNEL = "wizard-overchannel";
const RECOVERY = "wizard-arcane-recovery";
const SPELLS = ["fire-bolt", "acid-splash", "chill-touch", "true-strike", "magic-missile", "burning-hands", "scorching-ray", "acid-arrow",
  "flaming-sphere", "web", "fireball", "lightning-bolt", "blight", "contact-other-plane", "chain-lightning"];

async function openWizard(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const results = page.locator(".dice-roller-automated-results");
  const button = name => dialog.getByRole("button", { name, exact: true });
  const helpers = {
    page, errors, dialog, results, button,
    setup: (level, extra = {}) => page.evaluate(async ({ level, extra, spells }) => {
      TabletopMode.setMode("sheet");
      await applyStateObject({
        class: "wizard", level: String(level), subclass: "evoker", race: "human", background: "sage",
        int: "18", dex: "14", con: "14", str: "10", wis: "10", cha: "10", hp: "60", "spellcasting-ability": "int",
        "auto-calculate-key-stats-toggle": true, mainHand: "", offHand: "", __wizardSpellbook: { version: 2, spellIds: [], wizardSpellIds: [], manualSpellIds: [] },
        __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {}, __spellSlotsUsed: {}, __pactSlotsUsed: 0,
        temporaryHp: 0, activeConditions: [], concentrationSpellId: "",
        __spellManagement: { version: 2, manual: false, entries: spells.map(spellId => ({ spellId, spellClass: "wizard" })) }, ...extra
      });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
      AppDialog.dismissToasts();
    }, { level, extra, spells: SPELLS }),
    dice: value => page.evaluate(value => { crypto.getRandomValues = target => target.fill(value - 1); }, value),
    hp: () => page.evaluate(() => TabletopMode.getLifeStatus().currentHp),
    spent: key => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key),
    surge: () => dialog.locator("[data-cast-overchannel]"),
    // 有環階的法術會先開施法視窗，戲法直接結算。
    async open(spellId) {
      await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("spells"); });
      await page.locator(`#tabletop-selected-spells button[data-spell-id="${spellId}"]`).first().click();
      await button("施法").click();
    },
    async slot(level) { await dialog.getByLabel("使用環位", { exact: true }).selectOption(String(level)); },
    async roll() {
      await button("施法").click();
      await page.locator("#dice-roller-modal").waitFor();
      return results.innerText();
    },
    async close() {
      for (let index = 0; index < 5; index++) {
        if (!await page.locator(".app-dialog__surface:visible, #dice-roller-modal:visible").count()) return;
        await page.keyboard.press("Escape");
        await page.waitForTimeout(60);
      }
      throw new Error("視窗沒有關閉");
    }
  };
  return helpers;
}

const customSpell = (nameZh, level, resolution) => ({ nameZh, nameEn: "", level, school: "塑能", castingTime: "action", castingTimeText: "",
  ritual: false, rangeType: "60", rangeFeet: 60, verbal: true, somatic: false, material: false, materialText: "", duration: "instant",
  durationText: "", concentration: false, description: "測試用。", classes: ["wizard"], resolution });

// 強力戲法看施放戲法的角色，不看戲法屬於哪個職業。攻擊未命中與豁免成功各自減半。
async function verifyPotentCantrip(browser, url) {
  const { page, errors, dialog, results, button, setup, dice, open, close } = await openWizard(browser, url, 390);
  const cantrip = async id => {
    await open(id);
    // 法術攻擊逐段結算，未命中時看得到減半的傷害。豁免法術仍一次擲完。
    await button("未命中").or(results.filter({ visible: true })).first().waitFor();
    if (await button("未命中").count()) {
      await button("未命中").click();
      await button("完成").waitFor();
      const text = await dialog.innerText();
      await close();
      return text;
    }
    await page.locator("#dice-roller-modal").waitFor();
    const text = await results.innerText();
    await close();
    return text;
  };
  try {
    await setup(2);
    await dice(5);
    assert.doesNotMatch(await cantrip("fire-bolt"), /減半|強力戲法/u, "3 級才有強力戲法");
    await setup(5);
    assert.match(await cantrip("fire-bolt"), /未命中[\s\S]*5 \+ 5 = 10 → 5（未命中減半）；強力戲法：未命中仍受一半傷害/u);
    assert.match(await cantrip("acid-splash"), /敏捷豁免[\s\S]*5 \+ 5 = 10[\s\S]*強力戲法：豁免成功仍受一半傷害[\s\S]*成功減半 5/u);
    await setup(10);
    assert.match(await cantrip("fire-bolt"), /5 \+ 5 \+ 4 = 14 → 7（未命中減半）[\s\S]*強效塑能/u, "強效塑能先加入傷害再減半");
    const necrotic = await cantrip("chill-touch");
    assert.match(necrotic, /5 \+ 5 = 10 → 5（未命中減半）/u);
    assert.doesNotMatch(necrotic, /強效塑能|法術塑形/u, "死靈學派不套用強效塑能與法術塑形");

    // 真擊術不是直接對生物施放，只提醒詢問 DM。
    await setup(5, { mainHand: "匕首" });
    await open("true-strike");
    await button("施法").click();
    await button("未命中").click();
    await dialog.getByText(/詢問 DM/u).waitFor();
    assert.doesNotMatch(await dialog.innerText(), /減半）/u);
    await close();
    const strike = await page.evaluate(() => {
      const spell = SpellCatalog.getSpell("true-strike");
      return [TabletopWizard.getPotentCantrip(spell), TabletopWizard.getPotentCantrip(SpellCatalog.getSpell("produce-flame")),
        TabletopWizard.getPotentCantrip(SpellCatalog.getSpell("thunderwave"))];
    });
    assert.deepEqual(strike, ["ask", "ask", ""]);

    // 兼職契術師逐束判定。未命中的能量束減半，不追加詛咒傷害。
    await setup(5, { cha: "16", __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 1 }] },
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "eldritch-blast", spellClass: "warlock" }, { spellId: "hex", spellClass: "warlock" }] } });
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("hex"));
    await open("eldritch-blast");
    await button("未命中").click();
    await dialog.getByLabel(/脆弱詛咒（命中詛咒目標）/u).check();
    await button("命中").click();
    await dialog.getByText(/脆弱詛咒｜黯蝕/u).waitFor();
    assert.match(await dialog.innerText(), /能量束 1\/2 5 → 2（未命中減半）[\s\S]*脆弱詛咒｜黯蝕 5[\s\S]*能量束 2\/2 5/u);
    assert.equal((await dialog.innerText()).match(/脆弱詛咒｜黯蝕/gu).length, 1);
    await close();

    // 分段攻擊（荊棘之鞭）和自創戲法走同一套減半。
    const custom = await page.evaluate(async spells => {
      const ids = [];
      for (const spell of spells) {
        const result = await UserContent.saveSpell(spell);
        if (!result.ok) throw new Error(JSON.stringify(result));
        ids.push(result.spell.spellId);
      }
      return ids;
    }, [
      customSpell("測試火花", 0, [{ check: { kind: "attack", attack: "spell" }, effect: { kind: "damage", formula: "1d8", damageType: "fire" } }]),
      customSpell("測試連環火花", 0, [{ label: "攻擊", check: { kind: "attack", attack: "spell" } },
        { label: "灼燒", when: { step: 0, result: "hit" }, effect: { kind: "damage", formula: "2d6", damageType: "fire" } }]),
      customSpell("測試寒息", 0, [{ check: { kind: "target-save", abilities: ["con"], dc: { source: "spell" } }, onSuccess: "none",
        effect: { kind: "damage", formula: "1d8", damageType: "cold" } }])
    ]);
    await setup(3, { __spellManagement: { version: 2, manual: false, entries: custom.map(spellId => ({ spellId, spellClass: "wizard" })) } });
    assert.match(await cantrip(custom[0]), /5 → 2（未命中減半）/u);
    await open(custom[1]);
    await button("未命中").click();
    await dialog.getByText(/灼燒/u).waitFor();
    assert.match(await dialog.innerText(), /灼燒[\s\S]*5 \+ 5 = 10 → 5（未命中減半）/u);
    await close();
    assert.match(await cantrip(custom[2]), /成功減半 2/u);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// 法術塑形依實際環階計算人數，只看塑能學派與需要豁免的法術。
async function verifySculptSpells(browser, url) {
  const { page, errors, dialog, results, setup, dice, open, slot, roll, close } = await openWizard(browser, url, 320);
  const sculpt = async () => (await dialog.innerText()).match(/最多 (\d+) 個受影響/u)?.[1] || "";
  try {
    await setup(5);
    await open("fireball");
    assert.equal(await sculpt(), "", "6 級才有法術塑形");
    await close();
    await setup(9);
    await dice(3);
    await open("fireball");
    assert.equal(await sculpt(), "4");
    await slot(5);
    assert.equal(await sculpt(), "6", "升環依實際環階增加");
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), "320px 不產生橫向捲動");
    assert.match(await roll(), /法術塑形：最多 6 個受影響且你看得見的其他生物豁免自動成功，原本減半的傷害改為 0/u);
    await close();
    for (const id of ["magic-missile", "blight"]) {
      await open(id);
      assert.equal(await sculpt(), "", `${id} 不適用`);
      await close();
    }
    await open("acid-splash");
    await page.locator("#dice-roller-modal").waitFor();
    assert.match(await results.innerText(), /法術塑形：最多 1 個/u, "戲法可保護 1 個");
    await close();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyOverchannel(browser, url) {
  const { page, errors, dialog, button, setup, dice, hp, spent, surge, open, slot, roll, close } = await openWizard(browser, url, 390);
  const offered = async id => {
    await open(id);
    const visible = await surge().isVisible();
    await close();
    return visible;
  };
  try {
    await setup(13);
    assert.equal(await offered("fireball"), false, "14 級才有雷霆萬鈞");
    await setup(14);
    await dice(3);
    assert.equal(await offered("web"), false, "蛛網術在施法當回合不造成傷害");
    assert.equal(await offered("contact-other-plane"), false, "施法時間 1 分鐘");
    assert.equal(await offered("chain-lightning"), false, "只限 1 到 5 環法術位");

    // 取消與未勾選都不計次。改用 6 環時取消勾選，不把選擇帶過去。
    await open("fireball");
    await surge().check();
    assert.match(await dialog.innerText(), /長休後首次使用，沒有副作用/u);
    await button("取消").click();
    assert.equal(await spent(OVERCHANNEL), 0);
    await open("fireball");
    await surge().check();
    await slot(6);
    assert.equal(await surge().isVisible(), false);
    await slot(3);
    assert.equal(await surge().isChecked(), false);
    assert.match(await roll(), /(?:3 \+ ){8}4 = 28/u);
    await close();
    assert.deepEqual([await spent(OVERCHANNEL), await hp()], [0, 60]);

    // 首次沒有反噬。第 2 次每環 2d12，第 3 次每環 3d12，直接扣 HP。
    await open("fireball");
    await surge().check();
    assert.match(await roll(), /首次使用，沒有副作用[\s\S]*52（固定值）[\s\S]*8d6\+4 取最大值；成功減半 26/u);
    await close();
    assert.deepEqual([await spent(OVERCHANNEL), await hp()], [1, 60]);
    await open("fireball");
    await slot(4);
    await surge().check();
    assert.match(await dialog.innerText(), /長休前已用 1 次，施法後立即受到 8d12 黯蝕傷害，無視抗性與免疫/u);
    assert.match(await roll(), /受到 24 點黯蝕傷害（8d12）[\s\S]*58（固定值）/u);
    await close();
    assert.deepEqual([await spent(OVERCHANNEL), await hp()], [2, 36]);
    await open("scorching-ray");
    await surge().check();
    // 逐道確認命中，反噬與最大傷害照舊列在結果。
    await button("施法").click();
    for (let ray = 1; ray <= 3; ray++) {
      await dialog.getByText(`灼熱射線｜射線 ${ray}/3`).first().waitFor();
      await button("命中").click();
    }
    await button("完成").waitFor();
    const rays = await dialog.innerText();
    assert.match(rays, /受到 18 點黯蝕傷害（6d12）/u);
    assert.deepEqual(rays.match(/(?<=射線 \d\/3 )\d+(?=；)/gu), ["16", "12", "12"], "強效塑能只加一次");
    await close();
    assert.deepEqual([await spent(OVERCHANNEL), await hp()], [3, 18]);
    assert.equal(await page.evaluate(() => collectStateObject().builtInResourceUsage["wizard-overchannel"]), 3, "次數跟著角色保存");

    // 短休不重設，長休重設。
    const rest = kind => page.evaluate(kind => TabletopMode.commitRest(kind, {}, TabletopMode.getRestContext({ kind }).token).ok, kind);
    assert.equal(await rest("shortRest"), true);
    assert.equal(await spent(OVERCHANNEL), 3);
    assert.equal(await rest("longRest"), true);
    assert.equal(await spent(OVERCHANNEL), 0);

    // 施法後才擲的傷害列出最大值。專注中受反噬傷害時提醒豁免。
    await setup(14, { builtInResourceUsage: { [OVERCHANNEL]: 1 } });
    await open("flaming-sphere");
    await surge().check();
    await button("施法").click();
    const toast = page.locator(".app-toast", { hasText: "黯蝕" });
    await toast.waitFor();
    assert.match(await toast.innerText(), /受到 12 點黯蝕傷害（4d12）[\s\S]*體質豁免：10 以上可繼續專注[\s\S]*2d6 取 12/u);
    assert.deepEqual([await page.evaluate(() => TabletopMode.getConcentrationSpellId()), await hp()], ["flaming-sphere", 48]);

    // 視窗開著時改過次數，不扣法術位也不計次。
    await setup(14);
    await open("fireball");
    await surge().check();
    await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 2, 5), OVERCHANNEL);
    await button("施法").click();
    assert.match(await dialog.innerText(), /使用次數已變更，請重新確認/u);
    assert.equal(await page.locator('[id^="spellslot3-"]:checked').count(), 0);
    await close();

    // 停用網站擲骰時手動輸入反噬，傷害骰仍可直接列出最大值。
    await setup(14, { builtInResourceUsage: { [OVERCHANNEL]: 1 } });
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await open("lightning-bolt");
    await surge().check();
    await button("施法").click();
    await dialog.getByLabel("受到的傷害").fill("30");
    await button("承受傷害").click();
    await dialog.getByText(/取最大值/u).waitFor();
    assert.match(await dialog.innerText(), /52[\s\S]*成功減半 26[\s\S]*受到 30 點黯蝕傷害/u);
    await close();
    assert.equal(await hp(), 30);

    // 牧師法術與免費施放的成名法術不能使用。
    await setup(14, { wis: "16", __multiclass: { enabled: true, classes: [{ classId: "cleric", level: 5 }] },
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "guiding-bolt", spellClass: "cleric" }, { spellId: "fireball", spellClass: "wizard" }] } });
    assert.deepEqual([await offered("guiding-bolt"), await offered("fireball")], [false, true]);
    await setup(20, { __wizardSpellbook: { version: 2, spellIds: [], wizardSpellIds: ["fireball", "haste"], manualSpellIds: [] },
      __spellManagement: { version: 2, manual: false, entries: [], classFeatureCantrips: {
        "class-wizard-signature-spells-1": "fireball", "class-wizard-signature-spells-2": "haste" } } });
    await open("fireball");
    assert.equal(await surge().isVisible(), false, "免費次數不是法術位");
    await dialog.locator('input[name="tabletop-cast-method"][value="slot"]').check();
    assert.equal(await surge().isVisible(), true);
    await close();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// 逐擊判定時，重擊先加倍骰數再取最大值。強酸箭未命中取最大值的一半。
async function verifyOverchannelAttacks(browser, url) {
  const { page, errors, dialog, button, setup, dice, surge, open, close } = await openWizard(browser, url, 390);
  try {
    await setup(14, { cha: "16", __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 1 }] } });
    await dice(3);
    const attack = async (id, critical, result) => {
      await page.evaluate(() => TabletopMode.setConcentrationSpellId("hex"));
      await open(id);
      await surge().check();
      await button("施法").click();
      if (critical) await dialog.getByLabel(/重擊/u).check();
      await button(result).click();
    };
    await attack("acid-arrow", true, "命中");
    await dialog.getByText(/取最大值/u).waitFor();
    assert.match(await dialog.innerText(), /36[\s\S]*8d4\+4 取最大值/u);
    await close();
    await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 0, 5), OVERCHANNEL);
    await attack("acid-arrow", false, "未命中");
    await dialog.getByText(/取最大值/u).waitFor();
    assert.match(await dialog.innerText(), /10[\s\S]*4d4\+4 取最大值 20，未命中減半/u);
    await close();

    // 自創的法師法術也能選用。
    const id = await page.evaluate(async spell => (await UserContent.saveSpell(spell)).spell.spellId, customSpell("測試爆燃", 2,
      [{ check: { kind: "target-save", abilities: ["dex"], dc: { source: "spell" } }, onSuccess: "half", effect: { kind: "damage", formula: "4d6", damageType: "fire" } }]));
    await setup(14, { builtInResourceUsage: { [OVERCHANNEL]: 1 }, __spellManagement: { version: 2, manual: false, entries: [{ spellId: id, spellClass: "wizard" }] } });
    await open(id);
    await surge().check();
    assert.match(await dialog.innerText(), /受到 4d12 黯蝕傷害[\s\S]*最多 3 個受影響/u);
    await button("施法").click();
    const results = page.locator(".dice-roller-automated-results");
    await results.waitFor();
    assert.match(await results.innerText(), /受到 12 點黯蝕傷害（4d12）[\s\S]*28（固定值）[\s\S]*成功減半 14/u);
    await close();
    assert.equal(await page.evaluate(() => TabletopMode.getLifeStatus().currentHp), 48);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyWizardRests(browser, url) {
  const { page, errors, dialog, button, setup, spent, close } = await openWizard(browser, url, 390);
  const rest = async name => {
    await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("resources"); });
    await page.locator("#tabletop-resource-tab-rest").click();
    await page.locator(`[data-rest="${name}"]`).click();
    return dialog.innerText();
  };
  try {
    await setup(4, { __spellSlotsUsed: { 1: 2, 2: 2 } });
    assert.doesNotMatch(await rest("shortRest"), /記憶法術/u, "5 級才有記憶法術");
    await close();
    await setup(5, { __spellSlotsUsed: { 1: 2, 2: 2, 3: 1 } });
    const text = await rest("shortRest");
    assert.match(text, /短休後可以做[\s\S]*記憶法術：可將 1 個準備的 1 環以上法師法術，換成法術書中的另一個/u);
    assert.match(text, /奧術回想[\s\S]*勾選要恢復的法術位，環數加起來最多 3。每次長休限用 1 次。/u, "5 級的一半無條件進位");
    await dialog.getByLabel(/^2 環，第 1 格$/u).check();
    await dialog.getByLabel(/^1 環，第 1 格$/u).check();
    await button("完成短休").click();
    await page.waitForFunction(key => TabletopMode.getBuiltInResourceSpent(key) === 1, RECOVERY);
    assert.deepEqual(await page.evaluate(() => [1, 2, 3].map(level => document.querySelectorAll(`[id^="spellslot${level}-"]:checked`).length)), [1, 1, 1]);
    assert.equal(await spent(RECOVERY), 1);
    await close();
    await setup(17);
    assert.doesNotMatch(await rest("longRest"), /爐火純青/u);
    await close();
    await setup(18);
    assert.match(await rest("longRest"), /長休後可以做[\s\S]*爐火純青：可將其中 1 個換成法術書中同環階、施法時間為 1 個動作的法術/u);
    await close();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyWizardActions(browser, url) {
  await verifyPotentCantrip(browser, url);
  await verifySculptSpells(browser, url);
  await verifyOverchannel(browser, url);
  await verifyOverchannelAttacks(browser, url);
  await verifyWizardRests(browser, url);
}

module.exports = { verifyWizardActions };
