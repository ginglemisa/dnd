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
  const saveOptions = async items => {
    const work = { ...base, name: "引航者", spellcasting: { progression: "none" }, featureSeq: 1, features: [
      { n: 1, level: 1, name: "引航", text: "選擇航線。", optionSet: { mode: "single", changeOn: "rest", itemSeq: 3, items } }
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
    assert.deepEqual(errors, []);
    console.log("自創職業共用、選項重排與重算、缺失復原及角色選擇隔離通過。");
  } finally {
    await page.close();
  }
}

module.exports = { verifyUserApplication };
