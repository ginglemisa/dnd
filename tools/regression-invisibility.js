"use strict";

const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, disableClassPrompts, targetPicker } = require("./regression-workspace");

async function verifyInvisibility(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const tag = page.locator('#tabletop-active-conditions [data-condition-key="invisible"]');
  const panel = name => page.evaluate(name => { AppDialog.dismissToasts(); TabletopMode.setPanel(name); }, name);
  const cast = async (id, target) => {
    await panel("spells");
    await page.locator('#tabletop-selected-spells button[data-spell-id="' + id + '"]').first().click();
    await decide("施法");
    const picker = targetPicker(dialog, "這次對誰施放？");
    assert.equal(await picker.value(), "");
    if (!target) return decide("取消");
    await picker.choose(target);
    await decide("施法");
    await decide("完成");
  };
  const check = async (invisible, concentration) => {
    await panel("overview");
    assert.deepEqual(await page.evaluate(() => [TabletopMode.isInvisible(), TabletopMode.getConcentrationSpellId(),
      TabletopMode.collectState().activeConditions]), [invisible, concentration, []]);
    // 裝備變動會立即同步存檔，總覽標籤則在下一個畫面更新。
    await tag.waitFor({ state: invisible ? "visible" : "detached" });
    assert.equal(await tag.count(), invisible ? 1 : 0);
  };
  const attack = async () => {
    await panel("actions");
    await page.locator('#tabletop-weapon-summary [data-weapon-resolution="main"]').first().click();
    assert.match(await dialog.innerText(), /目標看得見你嗎/u);
    await decide("擲 2 顆取高");
    await decide("未命中");
    if (await dialog.getByRole("button", { name: "完成" }).count()) await decide("完成");
  };
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(async () => {
      await applyStateObject({ class: "sorcerer", subclass: "draconic", level: "9", race: "human", background: "soldier",
        str: "10", dex: "16", con: "14", int: "12", cha: "16", hp: "40", mainHand: "短劍", offHand: "",
        "spellcasting-ability": "cha", "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
        __spellManagement: { version: 2, manual: false, entries: [["invisibility", 2], ["greater-invisibility", 4], ["fire-bolt", 0]]
          .map(([spellId, ring]) => ({ spellId, ring, spellClass: "sorcerer" })) },
        __inventory: { version: 1, items: [
          { uid: "ring", quantity: 1, worn: true, attuned: true, magic: { id: "ring-of-invisibility" } },
          { uid: "potion", quantity: 2, magic: { id: "potion-of-invisibility" } },
          { uid: "dust", quantity: 1, magic: { id: "dust-of-disappearance" } }
        ] } });
      TabletopMode.setMode("tabletop");
      DiceRoller.setEnabled(true);
    });
    await cast("invisibility", null);
    await check(false, "");
    await cast("invisibility", "other");
    await check(false, "invisibility");
    await page.evaluate(() => TabletopMode.stopConcentration());
    await cast("invisibility", "self");
    await check(true, "invisibility");
    await page.evaluate(() => applyStateObject(collectStateObject()));
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await attack();
    await check(false, "");
    await cast("greater-invisibility", "self");
    await attack();
    await check(true, "greater-invisibility");
    await tag.click();
    await decide("停止專注");
    await check(false, "");

    // 只知道專注法術名稱的舊資料不推測對象。誤導假象現身後分身仍持續。
    await page.evaluate(() => TabletopMode.applyState({ concentrationSpellId: "invisibility" }));
    await check(false, "invisibility");
    await page.evaluate(() => TabletopMode.applyState({ concentrationSpellId: "mislead", concentrationCast: {
      spellId: "mislead", effectiveLevel: 5, onSelf: true, extended: true } }));
    await attack();
    await check(false, "mislead");
    assert.equal(await page.evaluate(() => TabletopMode.getStatesEndingAtRest("shortRest").some(item => item.id === "spell:mislead")), false);
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationCast().extended), true);
    await page.evaluate(() => TabletopMode.stopConcentration());

    await panel("actions");
    await page.evaluate(() => TabletopActions.setMode("action"));
    await page.locator('#tabletop-action-panel-action [data-action-option-key="magic-item-ring-of-invisibility-vanish"]').click();
    await page.getByRole("button", { name: "使用戒指", exact: true }).click();
    await check(true, "");
    const consume = async (uid, label) => {
      await panel("resources");
      await page.locator("#tabletop-resource-tab-inventory").click();
      await page.locator('[data-inventory-uid="' + uid + '"]').click();
      await page.getByRole("button", { name: label }).click();
      await page.keyboard.press("Escape");
      await panel("overview");
    };
    await consume("potion", "飲用隱形藥水");
    assert.equal(await page.evaluate(() => Inventory.getEntry("potion").quantity), 1);
    await tag.click();
    assert.match(await dialog.innerText(), /隱形戒指[\s\S]*隱形藥水在攻擊或施法後自動結束/u);
    await decide("關閉");
    await attack();
    await check(true, "");
    await tag.click();
    assert.doesNotMatch(await dialog.innerText(), /隱形藥水|已造成傷害/u);
    await decide("關閉");
    await consume("potion", "飲用隱形藥水");
    await page.evaluate(() => applyStateObject(collectStateObject()));
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    await check(true, "");
    await tag.click();
    await decide("已造成傷害");
    await check(true, "");
    await page.evaluate(() => Inventory.setWorn("ring", false));
    await check(false, "");
    await page.evaluate(() => Inventory.setWorn("ring", true));
    await check(false, "");
    // 混用時分別結束戒指、手動標記，讓玩家看見仍然有效的來源。
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["invisible"], activeStates: [
      { id: "item:ring-of-invisibility:ring" }, { id: "rogue-cunning-action", choices: { "find-dc": "dc-19" } }
    ] }));
    await tag.click();
    await decide("結束戒指效果");
    await page.locator("#app-toast .app-toast__message", { hasText: "仍有隱形（躲藏、手動標記）" }).waitFor();
    await panel("overview");
    await tag.click();
    await decide("移除手動標記");
    await page.locator("#app-toast .app-toast__message", { hasText: "仍有隱形（躲藏）" }).waitFor();
    await page.evaluate(() => TabletopMode.applyState({}));
    await consume("dust", "使用無蹤粉");
    await check(true, "");
    await tag.click();
    assert.match(await dialog.innerText(), /最長 [2-8] 分鐘/u);
    await decide("關閉");
    await panel("spells");
    await page.locator('#tabletop-selected-spells button[data-spell-id="fire-bolt"]').first().click();
    await decide("施法");
    await page.locator("#dice-roller-modal").waitFor();
    await check(false, "");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

module.exports = { verifyInvisibility };
