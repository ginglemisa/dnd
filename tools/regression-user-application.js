"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { makeWorkspaceLibrary } = require("./workspace-library-fixture");

// 兩張角色卡共用職業，各自保存同一能力的不同選項。先有存檔，再補回房規。
async function verifyUserApplication(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const [base] = makeWorkspaceLibrary().classes;
  const feature = base.id + "-f1";
  const first = feature + "-o1";
  const second = feature + "-o2";
  const wind = { n: 1, name: "順風", text: "速度增加。", grants: { speedBonus: { value: 5 } } };
  const tide = { n: 2, name: "順流", text: "速度增加。", grants: { speedBonus: { value: 10 } } };
  const calm = { n: 3, name: "平靜", text: "速度不變。" };
  const saveOptions = async (items, linked = []) => {
    const work = { ...base, name: "引航者", spellcasting: { progression: "none" }, featureSeq: 1 + linked.length, features: [
      { n: 1, level: 1, name: "引航", text: "選擇航線。", optionSet: { mode: "single", changeOn: "rest", itemSeq: 3, items } },
      ...linked
    ] };
    const result = await page.evaluate(record => UserContent.saveClass(record), work);
    assert.equal(result.ok, true, JSON.stringify(result));
  };
  const open = async id => {
    const address = new URL(url);
    address.searchParams.set("character", id);
    await gotoWorkspaceSheet(page, address.href);
    const close = page.locator("#legal-close-btn");
    if (await close.isVisible()) await close.click();
  };
  const check = async ({ pick, speed, active = false, missing = false }) => {
    const actual = await page.evaluate(feature => {
      const state = collectStateObject();
      return {
        classes: getCharacterClassEntries(),
        saved: state.__userContentPicks?.[feature],
        sources: getActiveEffectSources().map(entry => entry.source.id).filter(id => id?.startsWith(feature + "-o")),
        speed: document.getElementById("speed-display").value
      };
    }, feature);
    assert.deepEqual(actual, {
      classes: [{ classId: base.id, level: 3, subclassId: "", ...(missing ? { missing: true } : {}) }],
      saved: pick ? { options: [pick] } : undefined, sources: active ? [pick] : [], speed: String(speed)
    });
  };
  const saveCharacter = async pick => {
    assert.equal(await page.evaluate(() => saveAllFields()), true);
    const saved = await page.evaluate(async feature => {
      const { state } = await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id);
      return { classId: state.class, options: state.__userContentPicks?.[feature]?.options };
    }, feature);
    assert.deepEqual(saved, { classId: base.id, options: pick ? [pick] : undefined });
  };
  const library = () => page.evaluate(() => Twd20Data.readLibrary());
  try {
    await disableClassPrompts(page);
    await page.goto(url);
    await page.locator("#workspace-home").getByRole("button", { name: "新增角色", exact: true }).waitFor();
    const [a, b] = await page.evaluate(async ({ id, feature, first, second }) => {
      const create = async option => (await WorkspaceCharacters.create({
        __saveVersion: CHARACTER_STATE_VERSION, class: id, level: "3", race: "human",
        __userContentPicks: { [feature]: { options: [option] } }
      })).id;
      return [await create(first), await create(second)];
    }, { id: base.id, feature, first, second });

    await open(a);
    await check({ pick: first, speed: 30, missing: true });
    await saveCharacter(first);
    await saveOptions([wind, tide, calm]);
    await check({ pick: first, speed: 35, active: true });

    // 沿用選項序號，改名、重排及改給予時應立即重算，不能殘留原有加值。
    const revised = { ...wind, name: "乘風", grants: { speedBonus: { value: 15 } } };
    await saveOptions([tide, calm, revised]);
    await check({ pick: first, speed: 45, active: true });
    await saveOptions([tide, calm]);
    await check({ pick: first, speed: 30 });
    await saveCharacter(first);
    const before = await library();
    await open(b);
    await check({ pick: second, speed: 40, active: true });
    await open(a);
    await check({ pick: first, speed: 30 });
    assert.deepEqual(await library(), before, "切換與還原角色不應寫回共用作品");

    await saveOptions([tide, calm, revised]);
    await check({ pick: first, speed: 45, active: true });
    const restored = await library();
    await page.evaluate(() => { openCharacterFeatures("class"); });
    await page.locator("#" + first).uncheck();
    await check({ speed: 30 });
    await saveCharacter();
    await open(b);
    await check({ pick: second, speed: 40, active: true });
    await open(a);
    await check({ speed: 30 });
    assert.deepEqual(await library(), restored, "取消角色選擇不應改寫職業定義");

    // 同一個選擇跨級影響法術與給予。新增連動後預設在數值頁提供捷徑，未選時只有共通法術。
    const windOnly = { feature: 1, options: [1] };
    const tideOnly = { feature: 1, options: [2] };
    const hints = [{ panels: ["spells"], text: "乘風", modeCondition: windOnly }, { panels: ["spells"], text: "順流", modeCondition: tideOnly }];
    await saveOptions([tide, calm, revised], [
      { n: 2, level: 2, name: "引航法術", text: "依航線取得法術。", hints,
        spellSeq: 3, spells: [
        { n: 1, spell: "light", use: "prepared" },
        { n: 2, spell: "gust-of-wind", use: "prepared", modeCondition: windOnly },
        { n: 3, spell: "fog-cloud", use: "prepared", modeCondition: tideOnly }
      ] },
      { n: 3, level: 3, name: "順風守護", text: "獲得閃電抗性。", modeCondition: windOnly, grants: { resistances: ["lightning"] } }
    ]);
    const linkedLibrary = await library();
    const readMode = target => target.evaluate(classId => ({
      pick: document.getElementById("sheet-mode-" + classId + "-f1").value,
      spells: SpellManagement.getSourceEntries().filter(entry => entry.sourceKey?.startsWith(classId + "-f2-s"))
        .map(entry => entry.spellId).sort(),
      hints: TabletopMode.getClassHintEntries("spells").filter(entry => entry.label === "引航法術").map(entry => entry.detail),
      resistance: getActiveEffectSources().find(entry => entry.source.id === classId + "-f3")?.effects.resistances || []
    }), base.id);
    const windResult = { pick: first, hints: ["乘風"], spells: ["gust-of-wind", "light"], resistance: ["lightning"] };
    const tideResult = { pick: second, hints: ["順流"], spells: ["fog-cloud", "light"], resistance: [] };
    const choose = value => page.locator("#sheet-mode-" + feature).selectOption(value);
    assert.deepEqual(await readMode(page), { pick: "", hints: [], spells: ["light"], resistance: [] });
    await choose(first);
    assert.deepEqual(await readMode(page), windResult);
    await choose(second);
    assert.deepEqual(await readMode(page), tideResult);
    await choose(first);
    await saveCharacter(first);
    await open(b);
    assert.deepEqual(await readMode(page), tideResult);
    await open(a);
    assert.deepEqual(await readMode(page), windResult);
    assert.deepEqual(await library(), linkedLibrary, "角色改選不改寫共用能力及分支");

    const address = new URL(url);
    address.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage({ reducedMotion: "reduce" });
    viewer.on("pageerror", error => errors.push(error.message));
    try {
      await viewer.goto(address.href);
      const control = viewer.locator("#sheet-mode-" + feature);
      await control.waitFor({ state: "attached" });
      assert.deepEqual(await viewer.evaluate(id => UserContent.getLibrary().classes.find(work => work.id === id)
        .features.find(feature => feature.n === 2).hints, base.id), hints, "分享保留未選分支，只顯示目前符合的提示");
      assert.deepEqual(await readMode(viewer), windResult);
      assert.equal(await control.isDisabled(), true);
      assert.equal(await viewer.evaluate(([feature, value]) => UserContent.setSheetModeChoice(feature, value), [feature, second]), false);
      assert.deepEqual(await readMode(viewer), windResult);
      assert.equal(await viewer.evaluate(async () => (await indexedDB.databases()).some(record => record.name === Twd20Data.DATABASE)), false);
    } finally { await viewer.close(); }
    assert.deepEqual(errors, []);
    console.log("自創職業共用、選項重排與重算、缺失復原、模式連動、角色選擇隔離與唯讀分享通過。");
  } finally {
    await page.close();
  }
}

module.exports = { verifyUserApplication };
