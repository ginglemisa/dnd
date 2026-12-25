"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts, clickTabletopUndo } = require("./regression-workspace");

async function verifyRogueChecks(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const setup = (level, extra = {}) => page.evaluate(async state => {
    TabletopMode.setMode("sheet");
    await applyStateObject(state);
    DiceRoller.setEnabled(true);
    AppDialog.dismissToasts();
  }, {
    class: "rogue", level: String(level), subclass: "thief", race: "human", background: "soldier",
    dex: "16", int: "14", wis: "12", cha: "10", con: "12", hp: "20",
    "prof-巧手": true, "exp-隱匿": true, "prof-wis": false, "prof-cha": false,
    __multiclass: { enabled: false, classes: [] }, builtInResourceUsage: {},
    "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true, ...extra
  });
  const level = value => page.evaluate(value => {
    const input = document.getElementById("level");
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  const saves = () => page.evaluate(() => {
    const state = collectStateObject();
    return [state["save-wis"], state["save-cha"], state["prof-wis"], state["prof-cha"], state.__userGrantedSaves || []];
  });
  const open = panel => page.evaluate(panel => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel(panel); }, panel);
  const button = name => page.getByRole("button", { name, exact: true });
  const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
  const spent = () => page.evaluate(() => TabletopMode.getBuiltInResourceSpent("rogue-stroke-of-luck"));
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => window.onboardingTour?.finish?.());
    await setup(14, { "prof-wis": true });
    assert.deepEqual(await saves(), ["+6", "0", true, false, []]);
    await level(15);
    assert.deepEqual(await saves(), ["+6", "+5", true, true, ["cha"]]);
    await page.evaluate(() => applyStateObject(collectStateObject()));
    await level(14);
    assert.deepEqual(await saves(), ["+6", "0", true, false, []], "降級只移除滑溜心智自動勾上的熟練");
    await setup(2, { class: "fighter", subclass: "", __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 15, subclassId: "thief" }] } });
    assert.deepEqual(await saves(), ["+7", "+6", true, true, ["wis", "cha"]], "兼職用盜賊等級判定滑溜心智，熟練加值取總等級");
    await setup(15, { "auto-calculate-key-stats-toggle": false, "save-cha": "+2" });
    assert.equal(await page.locator("#save-cha").inputValue(), "+2", "載入手填角色不改豁免數值");
    await setup(6, { __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 1 }] } });
    await open("skills");
    await page.evaluate(() => { crypto.getRandomValues = values => values.fill(8); });
    const skill = button("擲巧手技能檢定；熟練");
    await skill.click();
    assert.ok(!(await history())[0].note, "總等級 7 不會提早取得可靠才能");
    await setup(7);
    await page.evaluate(() => Inventory.add([{ itemId: "盜賊工具" }]));
    await page.locator('[aria-controls="tab-equipment"]').click();
    await page.locator("#inventory-tags .inventory-tag", { hasText: "盜賊工具" }).first().click();
    await button("擲盜賊工具的敏捷檢定").click();
    assert.match((await history())[0].note, /可靠才能.*10.*總值 16/u, "角色卡工具檢定同樣可用可靠才能");
    await page.keyboard.press("Escape");
    await open("skills");
    await skill.click();
    const [check] = await history();
    assert.deepEqual([check.total, check.values[0].value], [15, 9]);
    assert.match(check.note, /可靠才能.*10.*總值 16/u, "保留原骰與原總值，另列玩家可選的結果");
    await button("擲隱匿技能檢定；專精").click();
    assert.match((await history())[0].note, /可靠才能.*總值 19/u);
    await button("擲體操技能檢定；未熟練").click();
    assert.ok(!(await history())[0].note);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getCheckDieMinimum("dex"),
      TabletopMode.getCheckDieMinimum("dex", { skill: "巧手" })?.minimum, TabletopMode.getCheckDieMinimum("concentration")]),
      [null, 10, null]);
    const advantage = await page.evaluate(() => DiceRoller.roll({
      count: 2, sides: 20, keepHighest: true, modifier: 6, includeModifier: true, label: "工具與巧手", notify: false,
      optionalMinimum: TabletopMode.getCheckDieMinimum("dex", { skill: "巧手" })
    }));
    assert.deepEqual([advantage.keptValue, advantage.total], [9, 15]);
    assert.match(advantage.note, /可靠才能.*總值 16/u, "有優勢時只比較取高後的原骰");
    await page.evaluate(() => { crypto.getRandomValues = values => values.fill(9); });
    await skill.click();
    assert.ok(!(await history())[0].note, "原骰 10 不必調整");
    await page.evaluate(() => { crypto.getRandomValues = values => values.fill(8); AppDialog.dismissToasts(); });
    const pending = page.evaluate(() => TabletopResolution.run([{
      check: { kind: "check", skill: "巧手", dc: 16 }, effect: { kind: "healing", fixed: 2, target: "self" }
    }]));
    await button("可靠才能改為 10，總值 16").click();
    assert.deepEqual((await pending).results.map(row => row.total), [15, 16, 2]);
    await button("完成").click();
    const damage = (dc, ability = "dex") => page.evaluate(({ dc, ability }) => TabletopResolution.run([{
      check: { kind: "self-save", ability, bonus: 2, dc }, onSuccess: "half",
      effect: { kind: "damage", fixed: 9, target: "self" }
    }]), { dc, ability });
    const hp = () => page.locator("#hp").inputValue();
    await damage(11);
    await button("完成").click();
    assert.equal(await hp(), "22", "反射閃避成功免傷");
    await damage(12);
    await button("完成").click();
    assert.equal(await hp(), "18", "反射閃避失敗只扣一半，向下取整");
    await damage(11, "con");
    await button("完成").click();
    assert.equal(await hp(), "14", "體質豁免維持原有的成功減半");
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["incapacitated"] }));
    await damage(12);
    await button("完成").click();
    assert.equal(await hp(), "5", "失能時無法反射閃避");
    const use = button("使用逢凶化吉");
    assert.equal(await use.count(), 0);
    await setup(20);
    await open("skills");
    const before = await history();
    await use.click();
    await button("取消").click();
    assert.equal(await spent(), 0);
    assert.deepEqual(await history(), before);
    await use.click();
    await page.evaluate(() => TabletopMode.applyState({}));
    await button("確認失敗，改為 20").click();
    assert.equal(await spent(), 0, "等待確認時角色已切換，不扣次數");
    assert.deepEqual(await history(), before);
    await page.evaluate(() => AppDialog.dismissToasts());
    await use.click();
    await page.getByLabel("本次加減值合計").fill("7");
    await button("確認失敗，改為 20").click();
    assert.equal(await spent(), 1);
    const records = await history();
    assert.equal(records.length, before.length + 1);
    assert.equal(records[0].total, 27);
    assert.match(records[0].label, /逢凶化吉/u);
    assert.deepEqual(await page.evaluate(() => ["skills", "weapons", "spells"].map(panel =>
      TabletopMode.getClassHintEntries(panel).some(entry => entry.label === "逢凶化吉"))), [false, false, false]);

    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(20);
    await open("skills");
    const failed = damage(23, "con");
    await button("確認失敗，改為 20").click();
    assert.deepEqual((await failed).results.map(row => row.total), [11, 22, 9], "逢凶化吉只改原骰，總值未達 DC 仍失敗");
    await button("完成").click();
    assert.equal(await hp(), "11");
    assert.equal(await spent(), 1);
    await setup(20, { hp: "0" });
    await open("overview");
    await page.evaluate(() => { crypto.getRandomValues = values => values.fill(0); });
    const death = page.locator("#tabletop-death-title .tabletop-death-roll");
    const life = () => page.evaluate(() => [TabletopMode.getLifeStatus().currentHp, TabletopMode.collectState().deathSaveFailures,
      TabletopMode.getBuiltInResourceSpent("rogue-stroke-of-luck")]);
    await death.click();
    await button("保留失敗").click();
    assert.deepEqual(await life(), [0, 2, 0]);
    await death.click();
    await button("改為 20，恢復 1 HP").click();
    assert.deepEqual(await life(), [1, 0, 1], "死亡豁免記入第三次失敗前，先決定是否改為 20");
    await clickTabletopUndo(page);
    assert.deepEqual(await life(), [0, 2, 0], "復原一併還原 HP、死亡豁免與次數");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

module.exports = { verifyRogueChecks };
