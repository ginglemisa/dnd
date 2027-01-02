"use strict";

// Uses the host's existing Playwright installation, like validate-action-metadata.js.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { keepD20Prompt } = require("./tools/regression-d20-prompt");
const { expandAction, gotoWorkspaceSheet, reloadAsOwner, disableClassPrompts, targetPicker, clickTabletopUndo, clickMenuEntry } = require("./tools/regression-workspace");

// 狀態卡的結束按鈕縮在右上角，可點範圍仍有 44px。
async function checkEndButton(card, name) {
  const end = card.locator(".tabletop-effect-card__end");
  await end.waitFor();
  assert.equal(await end.innerText(), name);
  assert.deepEqual(await end.evaluate(button => {
    const box = button.getBoundingClientRect();
    const card = button.closest(".tabletop-effect-card");
    const bounds = card.getBoundingClientRect();
    const reach = -parseFloat(getComputedStyle(button, "::after").top);
    return [bounds.right - box.right < 16, box.top - bounds.top < 16, box.height + reach * 2 >= 44, card.scrollWidth <= card.clientWidth + 1];
  }), [true, true, true, true], name);
}

async function checkFormActionArea(card, name, { end = false, disabled = false } = {}) {
  const main = card.locator(".tabletop-action-main").getByRole("button", { name, exact: true });
  await main.waitFor();
  assert.equal(await card.locator(".tabletop-action-resource-use").count(), 1, "one primary button per area");
  const result = await main.evaluate(button => {
    const area = button.closest(".tabletop-action-resource-control");
    const row = button.closest(".tabletop-action-main");
    const box = button.getBoundingClientRect();
    const bounds = area.getBoundingClientRect();
    const copy = area.parentElement.querySelector(".tabletop-action-description__copy");
    const info = row.querySelector(".tabletop-action-resource-status");
    return {
      end: button.classList.contains("tabletop-action-end"), disabled: button.disabled,
      described: Boolean(info?.innerText && button.getAttribute("aria-describedby")?.split(" ").includes(info.id)),
      afterCopy: !copy || copy.nextElementSibling === area, mainLast: row === area.lastElementChild,
      fits: area.scrollWidth <= area.clientWidth + 1 && button.scrollWidth <= button.clientWidth + 1,
      aligned: Math.abs(box.right - bounds.right) < 1 && box.height >= 46 &&
        (innerWidth > 520 || Math.abs(box.width - bounds.width) < 1)
    };
  });
  assert.deepEqual(result, { end, disabled, described: true, afterCopy: true, mainLast: true, fits: true, aligned: true }, name);
}

async function exportRoleJson(page) {
  await clickMenuEntry(page, "#export-json-btn");
  const [download] = await Promise.all([
    page.waitForEvent("download"), page.getByRole("button", { name: "角色備份", exact: true }).click()
  ]);
  return fs.promises.readFile(await download.path(), "utf8");
}

async function importRoleJson(page, file) {
  const previousRoleId = new URL(page.url()).searchParams.get("character");
  await page.locator("#import-json-file").setInputFiles(file);
  await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
  await page.waitForURL(next => next.searchParams.has("character") && next.searchParams.get("character") !== previousRoleId);
  await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() &&
    document.getElementById("alignment")?.dataset.autosaveBound === "true");
}

async function checkLandCircle(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const setup = extra => page.evaluate(extra => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "druid", subclass: "land", level: "14", "druid-land": "arid",
      race: "human", background: "soldier", wis: "18", int: "12", hp: "5", "hp-display": "50",
      "auto-calculate-key-stats-toggle": false, "spellcasting-ability": "wis", "spell-save-dc": "17", ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
    DiceRoller.setEnabled(false);
  }, extra);
  const action = page.locator("#tabletop-action-panel-action");
  const choose = key => expandAction(action.locator(`[data-action-option-key="${key}"]`));
  const use = action.locator(".tabletop-action-resource-use");
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const usage = () => page.evaluate(() => [TabletopMode.getDruidContext().remaining,
    TabletopMode.getLifeStatus().currentHp, TabletopMode.isStateActive("druid-natures-sanctuary")]);
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, `${baseUrl}/index.html?analytics=owner`);
    const ward = () => page.evaluate(() => [
      getActiveEffectValues("conditionImmunities", TabletopMode.getEffectSources()).map(item => item.value),
      getClassResistances("druid", TabletopMode.getDruidContext().level)
    ]);
    const poison = () => page.evaluate(() => {
      TabletopMode.applyState({ activeConditions: ["poisoned"] });
      const result = [TabletopMode.collectState().activeConditions,
        TabletopMode.getConditionRuleEntries("overview").map(item => item.conditionKey)];
      TabletopMode.applyState({});
      return result;
    });
    await setup({ level: "9" });
    assert.deepEqual(await ward(), [[], []]);
    assert.deepEqual(await poison(), [["poisoned"], ["poisoned"]]);
    await setup({});
    assert.deepEqual(await ward(), [["poisoned"], ["fire"]]);
    assert.deepEqual(await poison(), [["poisoned"], []], "保留手動標記，免疫期間不提示中毒劣勢");
    await choose("dynamic-action-class-lands-aid");
    const manual = dialog.getByLabel("手動擲骰總值");
    const startAid = async () => {
      await use.click();
      await targetPicker(dialog, "這次治療誰？").choose("self");
      await decide("輸入擲骰結果");
      assert.equal(await manual.getAttribute("max"), "24");
      await manual.fill("15");
      await decide("確定");
      await dialog.getByText(/治療量/u).waitFor();
    };
    await startAid();
    await decide("取消");
    assert.deepEqual(await usage(), [3, 5, false], "尚未完成第二次手擲，不扣荒野形態");
    await startAid();
    await manual.fill("11");
    await decide("確定");
    await dialog.getByText(/成功減半 7/u).waitFor();
    await decide("完成");
    assert.deepEqual(await usage(), [2, 16, false], "傷害與治療各擲一次，只扣一次並治療自己");

    const move = page.locator('#tabletop-action-panel-bonus [data-action-option-key="dynamic-bonus-druid-move-natures-sanctuary"]');
    await page.click("#tabletop-action-tab-bonus");
    assert.equal(await move.count(), 0);
    await page.click("#tabletop-action-tab-action");
    await choose("dynamic-action-druid-curated-natures-sanctuary");
    await use.click();
    await decide("取消");
    assert.deepEqual(await usage(), [2, 16, false]);
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("entangle"));
    await use.click();
    await decide("啟動自然聖域");
    assert.deepEqual(await usage(), [1, 16, true]);
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "entangle");
    await page.click("#tabletop-action-tab-bonus");
    await move.click();
    assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /60 呎.*120 呎/u);
    assert.deepEqual(await usage(), [1, 16, true], "移動聖域不再扣次數");
    assert.equal(await page.evaluate(() => "activeStates" in collectShareState()), false);
    const saved = await page.evaluate(() => TabletopMode.collectState());
    await page.evaluate(s => TabletopMode.applyState({ ...s, activeConditions: ["stunned"] }), saved);
    await move.waitFor({ state: "detached" });
    assert.deepEqual(await usage(), [1, 16, false], "失能結束聖域，不退次數");
    await page.evaluate(s => TabletopMode.applyState(s), saved);
    assert.deepEqual(await usage(), [1, 16, true]);
    assert.ok(await page.evaluate(() => TabletopMode.commitRest("shortRest", {}, TabletopMode.getRestContext().token).ok));
    assert.deepEqual(await usage(), [2, 16, false], "短休已過一分鐘，荒野形態只恢復一次");
    await page.evaluate(s => TabletopMode.applyState({ ...s, heroicSacrifice: true }), saved);
    assert.deepEqual(await usage(), [1, 0, false], "死亡結束聖域");

    await page.setViewportSize({ width: 1280, height: 900 });
    const multiclass = ability => setup({ class: "wizard", level: "2", subclass: "", "spellcasting-ability": "int", "spell-save-dc": "13",
      __spellManagement: { version: 2, manual: true, entries: [] },
      __multiclass: { enabled: true, classes: [{ classId: "druid", level: 10, subclassId: "land",
        options: { values: { "druid-land": "polar", "mc-spellcasting-ability": ability } } }] } });
    await multiclass("");
    assert.deepEqual(await page.evaluate(() => [getCharacterSpellcastingAbility("druid"),
      ActionPanel.getClassValueContext("druid").getSpellSaveDc()]), ["", 16], "未選兼職屬性時沿用感知公式，不套用法師 DC 13 或改動選項");
    await multiclass("wis");
    assert.deepEqual(await ward(), [["poisoned"], ["cold"]]);
    await page.evaluate(() => {
      AppDialog.dismissToasts();
      DiceRoller.setEnabled(true);
      window.landRolls = [];
      addEventListener("diceroll", event => window.landRolls.push(event.detail.expression));
    });
    await choose("dynamic-action-class-lands-aid");
    await use.click();
    await targetPicker(dialog, "這次治療誰？").choose("display");
    assert.match(await dialog.innerText(), /DC 16.*3d6/su, "手動法表仍採德魯伊感知、總等級熟練加值及德魯伊 10 級骰式");
    await decide("確認使用");
    await page.locator("#dice-roller-close").click();
    assert.deepEqual(await page.evaluate(() => window.landRolls), ["3d6", "3d6"]);
    assert.deepEqual(await usage(), [2, 5, false], "治療他人不改角色 HP");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function checkPolymorph(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await gotoWorkspaceSheet(page, `${baseUrl}/index.html?analytics=owner`);
    await page.waitForFunction(() => Boolean(window.TabletopPolymorph));
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    await page.evaluate(() => {
      applyStateObject({ __autoCalculatedChecks: true, class: "wizard", level: "7", hp: "20", con: "14", int: "18" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      TabletopMode.setConcentrationSpellId("bless");
    });
    const state = () => page.evaluate(() => TabletopMode.collectState());
    const spent = () => page.evaluate(() => document.querySelectorAll('[id^="spellslot"] input:checked').length);
    const openCast = async () => {
      await page.evaluate(() => {
        const spellId = "polymorph";
        void TabletopSpells.showSpellDetail({ spellId, spell: SpellCatalog.getSpell(spellId), source: "職業", spellClass: "wizard" });
      });
      await page.getByRole("button", { name: "施法", exact: true }).click();
      await page.getByLabel("自己").check();
      await page.getByRole("button", { name: "施法", exact: true }).click();
      await page.getByRole("heading", { name: "選擇變形後的野獸" }).waitFor();
    };
    const pick = id => page.locator(`[data-creature-id="${id}"] .bestiary-viewer__choose`).click();
    const usedBefore = await spent();
    await openCast();
    assert.equal(await spent(), usedBefore, "picking has not spent the slot");
    assert.equal((await state()).concentrationSpellId, "bless", "picking has not changed concentration");
    assert.equal(await page.locator('[data-creature-id="tyrannosaurus_rex"]').count(), 0, "cannot select CR above character level");
    assert.equal(await page.locator('[data-creature-id="swarm_of_rats"]').count(), 0, "cannot select a swarm");
    await page.keyboard.press("Escape");
    await page.getByText("已取消施放變形術。施法資源與目前的專注維持原狀。").waitFor();
    assert.equal(await spent(), usedBefore);
    assert.equal((await state()).concentrationSpellId, "bless");

    await page.evaluate(() => TabletopMode.setTemporaryHp(60));
    await openCast();
    await pick("brown_bear");
    const card = page.locator(".polymorph-card");
    await card.waitFor();
    const bearHp = await page.evaluate(() => BestiaryCatalog.getTabletopView("brown_bear").hpAverage);
    assert.match(await card.innerText(), new RegExp(`60／${bearHp}`), "higher temporary HP is preserved");
    assert.equal(await spent(), usedBefore + 1);
    assert.equal((await state()).concentrationSpellId, "polymorph");
    assert.equal(await page.evaluate(() => TabletopMode.getCastingBlocker().blocked), true);
    assert.equal(await page.evaluate(() => "activeStates" in collectShareState()), false);

    await card.getByRole("button", { name: "查看棕熊的資料卡" }).click();
    const creature = page.locator('.app-dialog[data-variant="creature-sheet"]');
    await creature.waitFor();
    const hp = creature.getByRole("textbox", { name: "輸入 HP 數值" });
    const applyHp = async (amount, name) => {
      await hp.fill(String(amount));
      await creature.getByRole("button", { name, exact: true }).click();
    };
    await applyHp(3, "受傷");
    assert.equal((await state()).temporaryHp, 57);
    await applyHp(2, "治療");
    assert.equal(await page.evaluate(() => TabletopMode.getLifeStatus().currentHp), 22);
    await applyHp(50, "設為臨時 HP");
    assert.equal((await state()).temporaryHp, 50);
    await applyHp(50, "受傷");
    await creature.waitFor({ state: "hidden" });
    assert.equal((await state()).activeStates, undefined);
    await clickTabletopUndo(page);
    await card.waitFor();
    assert.equal((await state()).temporaryHp, 50);
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("bless"));
    await card.waitFor({ state: "hidden" });
    assert.equal((await state()).temporaryHp, 0, "replacing concentration clears temporary HP");

    await page.locator("#tabletop-condition-manage").click();
    await page.locator("#tabletop-condition-modal").getByRole("button", { name: "選擇野獸" }).click();
    await pick("giant_octopus");
    await card.waitFor();
    assert.equal((await state()).concentrationSpellId, "bless", "another caster does not replace concentration");
    await card.getByRole("button", { name: /查看.*的資料卡/ }).click();
    await creature.locator('[data-creature-action="ink"]').getByRole("checkbox").check();
    assert.deepEqual((await state()).activeStates[0].used, { ink: 1 });
    await creature.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await page.evaluate(() => {
      const saved = JSON.parse(JSON.stringify(collectStateObject()));
      validateCharacterState(saved);
      TabletopMode.applyState(saved);
      return saveAllFields();
    }), true);
    await reloadAsOwner(page);
    await page.waitForFunction(() => TabletopMode.getActiveStateRecord("spell-polymorph")?.used?.ink === 1);
    assert.equal((await state()).activeStates[0].by, "other");
    await page.evaluate(() => {
      TabletopMode.endState("spell-polymorph");
      const result = TabletopMode.startState("spell-polymorph", { form: "ape", by: "other" });
      if (!result.ok) throw new Error(result.message);
      DiceRoller.setEnabled(false);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    });
    await card.getByRole("button", { name: /查看.*的資料卡/ }).click();
    const rechargeable = creature.locator('[data-creature-action="attack-1"]');
    const checkbox = rechargeable.getByRole("checkbox");
    await checkbox.check();
    const manualRecharge = rechargeable.getByRole("button", { name: "標記為已充能" });
    assert.equal(await rechargeable.locator(".tabletop-inline-roll").count(), 0);
    assert.ok(await rechargeable.locator(".tabletop-roll-value").count());
    await manualRecharge.click();
    assert.equal(await checkbox.isChecked(), false);
    assert.equal((await state()).activeStates[0].used, undefined);
    await creature.getByRole("button", { name: "關閉", exact: true }).click();
    await page.evaluate(() => {
      DiceRoller.setEnabled(true);
      TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["poisoned"] });
      const original = crypto.getRandomValues;
      window.restoreRechargeRandom = () => { crypto.getRandomValues = original; };
      crypto.getRandomValues = items => { items[0] = window.rechargeDieValue; return items; };
      window.rechargeDieValue = 2;
    });
    await card.getByRole("button", { name: /查看.*的資料卡/ }).click();
    await checkbox.check();
    const rollRecharge = rechargeable.getByRole("button", { name: /擲骰充能：.*擲出/ });
    await rollRecharge.click();
    assert.equal(await checkbox.isChecked(), true, "failed recharge leaves the ability used");
    await page.evaluate(() => { window.rechargeDieValue = 5; });
    await rollRecharge.click();
    assert.equal(await checkbox.isChecked(), false, "successful recharge restores the ability");
    await page.evaluate(() => window.restoreRechargeRandom());
    const expressions = () => page.evaluate(() => window.__creatureExpressions);
    await page.evaluate(() => {
      window.__creatureExpressions = [];
      addEventListener("diceroll", event => window.__creatureExpressions.push(event.detail.expression));
    });
    const rock = rechargeable.getByRole("button", { name: /命中/u });
    await rock.click();
    await page.getByText(/劣勢來源：.*中毒/u).waitFor();
    await page.getByRole("button", { name: "劣勢", exact: true }).click();
    assert.match((await expressions())[0], /^2d20 取低\+5/u, "自己的形態套用角色中毒");
    await creature.getByRole("button", { name: "關閉", exact: true }).click();
    await page.evaluate(() => { void CreatureDialog.open({ creatureId: "ape" }); });
    await rock.click();
    assert.equal((await expressions())[1], "1d20+5", "外部生物不套用角色劣勢或祝福");
    await keepD20Prompt(page);
    await rock.click();
    await page.getByRole("button", { name: "關閉訊息", exact: true }).last().click();
    assert.equal((await expressions()).length, 2);
    await rock.click();
    await page.getByRole("button", { name: "優勢", exact: true }).click();
    await rechargeable.getByRole("button", { name: /傷害/u }).click();
    assert.deepEqual((await expressions()).slice(2), ["2d20 取高+5", "2d6+3"]);
    await creature.getByRole("button", { name: "關閉", exact: true }).click();
    await page.evaluate(() => {
      const card = BestiaryViewer.createCardElement("otherworldly_steed", { cast: { values: { 法術環階: 3, 法術命中: 7 } } });
      void AppDialog.showContent({ title: "召喚物", renderContent: body => body.append(card) });
    });
    await page.locator('[data-bestiary-hit="7"]').click();
    await page.getByRole("button", { name: "劣勢", exact: true }).click();
    await page.locator('[data-bestiary-roll="1d8+3"]').click();
    assert.deepEqual((await expressions()).slice(4), ["2d20 取低+7", "1d8+3"], "法術召喚物只有命中詢問擲法");
    assert.deepEqual(pageErrors, [], "polymorph browser runtime errors");
    console.log("Polymorph: targets, cancellation, concentration, temporary HP, undo, save, sharing and creature usage passed.");
  } finally {
    await page.close();
  }
}

// The same browser harness covers persistent effects on normal and beast stats.
async function checkPersistentSpells(page) {
  await page.evaluate(() => {
    TabletopMode.applyState({});
    TabletopMode.setPanel("overview");
    document.getElementById("armor").value = "";
    document.getElementById("dex").value = "14";
    document.getElementById("ac-display").value = "12";
    document.getElementById("speed-display").value = "30";
    document.querySelectorAll('[id^="spellslot"] input[type="checkbox"]').forEach(input => { input.checked = false; });
    TabletopMode.setConcentrationSpellId("entangle");
  });
  const openCast = async spellId => {
    await page.evaluate(spellId => {
      void TabletopSpells.showSpellDetail({ spellId, spell: SpellCatalog.getSpell(spellId), source: "職業", sourceLabel: "職業" });
    }, spellId);
    await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
    await targetPicker(page.getByRole("dialog"), "這次對誰施放？").group.waitFor();
  };
  const spent = () => page.evaluate(() => document.querySelectorAll('[id^="spellslot"] input:checked').length);
  for (const id of ["barkskin", "longstrider"]) {
    await openCast(id);
    const before = await spent();
    await page.getByRole("dialog").getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await spent(), before, "cancel does not spend slots");
    assert.equal(await page.evaluate(id => TabletopMode.getPersistentSpellEffects().find(e => e.spellId === id).active, id), false);
    await openCast(id);
    await targetPicker(page.getByRole("dialog"), "這次對誰施放？").choose("other");
    await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
    assert.equal(await spent(), before + 1, "casting on others spends one slot");
    assert.equal(await page.evaluate(id => TabletopMode.getPersistentSpellEffects().find(e => e.spellId === id).active, id), false);
    await openCast(id);
    await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
    await page.waitForFunction(id => TabletopMode.getPersistentSpellEffects().find(e => e.spellId === id).active, id);
  }
  const effectNote = () => page.locator("#tabletop-stat-effect-note").innerText();
  assert.equal(await page.locator("#tabletop-ac").innerText(), "17");
  assert.equal(await page.locator("#tabletop-speed").innerText(), "40 呎");
  assert.match(await effectNote(), /^綠字＝樹膚術（AC 至少 17）；大步奔行（速度 \+10 呎）$/u, "temporary changes are listed once under the key stats");
  await page.evaluate(() => TabletopMode.setMageArmorActive(true));
  assert.equal(await page.locator("#tabletop-ac").innerText(), "17");
  assert.match(await effectNote(), /法師護甲（AC）；樹膚術（AC 至少 17）/u);
  await page.evaluate(() => TabletopMode.setPersistentSpellEffect("longstrider", true));
  assert.equal(await page.locator("#tabletop-speed").innerText(), "40 呎", "no repeated stacking");
  assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "entangle");
  assert.equal(await page.locator("#ac-display").inputValue(), "12");
  assert.equal(await page.locator("#speed-display").inputValue(), "30");
  for (const ui of ["classic", "warm"]) for (const theme of ["light", "dark"]) {
    const colors = await page.evaluate(({ ui, theme }) => {
      document.documentElement.dataset.uiTheme = ui;
      document.documentElement.dataset.theme = theme;
      return ["#tabletop-ac", "#tabletop-speed"].map(selector => {
        const stat = document.querySelector(selector);
        const value = stat.querySelector(".tabletop-stat--spell-effect");
        const note = document.querySelector("#tabletop-stat-effect-note strong");
        const probe = document.createElement("span"); probe.style.color = "var(--success)"; stat.append(probe);
        const result = [getComputedStyle(value).color, getComputedStyle(probe).color, getComputedStyle(note).color, getComputedStyle(probe).color, stat.querySelectorAll(".tabletop-ac-effect-label").length, 0];
        probe.remove(); return result;
      });
    }, { ui, theme });
    for (const c of colors) { assert.equal(c[0], c[1]); assert.equal(c[2], c[3]); assert.equal(c[4], c[5]); }
  }
  assert.equal(await page.evaluate(() => saveAllFields()), true);
  await reloadAsOwner(page);
  await page.waitForFunction(() => TabletopMode.collectState().longstriderActive);
  assert.equal(await page.evaluate(() => TabletopMode.collectState().barkskinActive), true);
  assert.equal(await page.evaluate(() => TabletopMode.collectState().mageArmorActive), true);
  const stateChecks = await page.evaluate(() => {
    const state = collectStateObject();
    TabletopMode.applyState(JSON.parse(JSON.stringify(state)));
    const share = collectShareState();
    const restored = TabletopMode.collectState();
    return [restored.barkskinActive, restored.longstriderActive, "barkskinActive" in share, "longstriderActive" in share];
  });
  assert.deepEqual(stateChecks, [true, true, false, false]);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
  await page.locator("#tabletop-concentration-overview").getByRole("button", { name: "解除樹膚術", exact: true }).click();
  assert.equal(await page.locator("#tabletop-ac").innerText(), "15");
  assert.match(await effectNote(), /法師護甲（AC）/u);
  assert.equal(await page.evaluate(() => TabletopMode.collectState().longstriderActive), true);
  await page.evaluate(() => {
    TabletopMode.setMageArmorActive(false);
    document.getElementById("ac-display").value = "20";
    TabletopMode.setPersistentSpellEffect("barkskin", true);
  });
  assert.equal(await page.locator("#tabletop-ac").innerText(), "20", "barkskin never lowers AC");
  await page.evaluate(() => {
    TabletopMode.commitDruidOperation("known", { keys: ["owl"] });
    const result = TabletopMode.commitDruidOperation("shape", { key: "owl" });
    if (!result.ok) throw new Error(result.message);
  });
  assert.equal(await page.locator("#tabletop-ac").innerText(), "17");
  assert.match(await effectNote(), /^綠字＝貓頭鷹的數值（力量、敏捷、體質、AC、速度）；樹膚術（AC 至少 17）；大步奔行（速度 \+10 呎）$/u, "the form comes before spell effects");
  const beastSpeeds = await page.evaluate(() => Object.entries(TabletopMode.getDruidForm().speeds).map(([key, speed]) => `${key} ${speed + 10} 呎`).join("\n"));
  assert.equal(await page.locator("#tabletop-speed").innerText(), beastSpeeds, "two speeds take one line each");
  assert.equal(await page.locator("#tabletop-speed .tabletop-speed-line").count(), 2);
  assert.equal(await page.locator("#tabletop-speed").evaluate(dd => [...dd.querySelectorAll(".tabletop-speed-line")].every(line => line.getClientRects().length === 1 && line.scrollWidth <= dd.clientWidth + 1)), true, "each speed line stays on one line");
  await page.locator("#tabletop-concentration-overview").getByRole("button", { name: "解除大步奔行", exact: true }).click();
  assert.doesNotMatch(await effectNote(), /大步/);
  assert.equal(await page.evaluate(() => TabletopMode.collectState().barkskinActive), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.evaluate(() => TabletopMode.applyState({}));
  assert.equal(await page.evaluate(() => TabletopMode.getPersistentSpellEffects().some(e => e.active)), false, "legacy state defaults inactive");
  console.log("Persistent spells: casting, targets, cancellation, stacking, themes, persistence, dismissal and beast stats passed.");
}

// 荒野形態：魔法物品跟著變身時每一格的選擇（使用者規則）。這裡「其他」格是預設的融入，所以戒指等其他物品（即使穿著、同調）
// 的加值不算，只有選了穿著的護甲與盾牌照算；法師護甲與樹膚術照常。
// 11–20 級：荒野形態 17 級 4 次、15 級原初打擊 2d8（按鈕與攻擊備註）、18 級獸形施法、20 級大德魯伊（常青荒野形態、自然術者）、
// 大地結社 14 級自然聖域。
async function checkWildShapeSpecies(page) {
  await page.evaluate(async () => {
    const mode = TabletopMode;
    const check = (value, message) => { if (!value) throw new Error(message); };
    const run = (op, data) => check(mode.commitDruidOperation(op, data, mode.getDruidContext().token).ok, op);
    const shape = () => run("shape", { key: "wolf" });
    const load = async (race, extra = {}) => {
      mode.setMode("sheet");
      mode.applyState({});
      await applyStateObject({ class: "druid", level: "18", subclass: "land", "druid-land": "arid", race, background: "soldier",
        str: "10", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "80", "spellcasting-ability": "wis",
        __autoCalculatedChecks: true, ...extra });
      mode.setMode("tabletop");
      mode.setPanel("overview");
      run("known", { keys: ["wolf"] });
    };
    const summary = () => document.getElementById("tabletop-overview-rule-summary").textContent;
    await load("dwarf");
    const ability = () => ActionPanel.getTabletopOptions("bonus").find(item => item.resourceKey === "dwarf-stonecunning");
    const old = ability();
    check(old && summary().includes("矮人（種族）"), "dwarf action and resistance");
    check(TabletopActions.consumeActionResource(old), "spend before shaping");
    const remaining = TabletopActions.getActionResourceState(old).remaining;
    shape();
    check(!ability() && !TabletopActions.consumeActionResource(old), "cannot activate a stale species action");
    check(!summary().includes("矮人（種族）") && summary().includes("自然守護（子職）"), "only species resistance suspended");
    run("end");
    check(ability() && TabletopActions.getActionResourceState(old).remaining === remaining, "no refund on reverting");

    await load("tiefling", { "tiefling-legacy": "abyssal",
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "hold-person", level: 2, spellClass: "druid" }] } });
    const spells = () => TabletopSpells.getSelectedSpellEntries();
    const hold = () => spells().find(entry => entry.spellId === "hold-person");
    const racial = hold();
    check(racial?.spellSource === "race" && mode.getSpellCastOptions(racial).methods.length, "racial spell available");
    mode.setConcentrationSpellId(racial.spellId);
    shape();
    check(!spells().some(entry => entry.spellSource === "race") && !mode.getSpellCastOptions(racial).methods.length, "beast spells exclude species");
    check(hold()?.spellSource === "manual" && mode.getSpellCastOptions(hold()).methods.length, "class preparation still available");
    check(mode.getConcentrationSpellId() === racial.spellId, "maintain prior concentration");
    run("end");
    check(hold()?.sourceKey === racial.sourceKey, "restore racial spell");

    mode.setMode("sheet");
    const race = "user-race-tidefolk", trait = race + "-t1", library = "user-ol-tidefolk";
    const work = { id: race, name: "潮裔", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
      traits: [{ n: 1, level: 1, name: "潮痕", text: "形成潮痕。", grants: { saveBonus: { value: 2 }, spellBonus: { dc: 1 } },
        spellSeq: 1, spells: [{ n: 1, spell: "fire-bolt", use: "prepared" }], spellAbility: { kind: "fixed", ability: "int" },
        state: { label: "潮痕", endsOn: ["shortRest"] }, stateGrants: [{ state: trait, grants: { acBonus: { value: 2 } } }] }] };
    const options = { id: library, name: "潮汐", shortName: "潮汐", attach: { kind: "race", id: race },
      picks: [{ level: 1, value: 1 }], optionSeq: 1, options: [{ n: 1, name: "潮聲", text: "潮聲。", grants: { resistances: ["cold"] },
        spellSeq: 1, spells: [{ n: 1, spell: "ray-of-frost", use: "prepared" }], spellAbility: { kind: "fixed", ability: "int" } }] };
    check((await UserContent.replaceLibrary({ version: UserContent.VERSION, races: [work], optionLibraries: [options] })).ok, "species fixture");
    await load(race, { __userClassOptions: { libraries: { [library]: [library + "-o1"] } } });
    const libraryActive = () => UserContent.getOptionLibraryTabletopBlocks().some(block => block.id === library);
    const granted = () => spells().filter(entry => entry.spellSource === "granted").length;
    check(libraryActive() && granted() === 2 && mode.startState(trait).ok, "custom race and library");
    const dc = Number(document.getElementById("spell-save-dc").value);
    const save = Number(mode.getDruidEffectiveValue("save-cha"));
    shape();
    check(!libraryActive() && !granted() && !summary().includes("潮聲"), "attached library and spells suspended");
    check(mode.isStateActive(trait) && mode.getEffectSources().some(entry => entry.state === trait && entry.effects.acBonus), "active effect remains");
    check(Number(mode.getDruidEffectiveValue("save-cha")) === save - 2, "passive save bonus suspended");
    check(TabletopSpells.getEntryCastNumbers(spells().find(entry => entry.spellId === "fire-bolt"))?.saveDc === dc - 1, "class spell loses species DC bonus");
    check(mode.endState(trait).ok && !mode.startState(trait).ok, "can end but not restart");
    run("end");
    check(libraryActive() && granted() === 2 && mode.getStateStartDetails(trait).ok, "custom species restored");
  });
}

async function checkDruidCastingAndFury(page) {
  const results = await page.evaluate(async () => {
    const mode = TabletopMode;
    const load = async (level, option) => {
      mode.setMode("sheet");
      mode.applyState({});
      await applyStateObject({ __autoCalculatedChecks: true, class: "wizard", level: "1", "spellcasting-ability": "int",
        str: "10", dex: "14", con: "14", int: "14", wis: "16", cha: "10", hp: "90",
        __spellManagement: { version: 2, manual: false, entries: [] },
        __multiclass: { enabled: true, classes: [{ classId: "druid", level, subclassId: "land",
          options: { values: { "druid-land": "arid", "mc-spellcasting-ability": "wis", [option]: true } } }] },
        __inventory: { version: 1, items: [{ uid: "insight", quantity: 1, attuned: true, worn: true,
          magic: { id: "ioun-stone", kind: "insight" } }] } });
      mode.setMode("tabletop");
      mode.setPanel("actions");
      TabletopActions.setMode("action");
      mode.commitDruidOperation("known", { keys: ["wolf"] });
    };
    const shape = other => {
      const change = mode.commitDruidOperation("shape", { key: "wolf", equipment: { other } });
      if (!change.ok) throw new Error(change.message);
    };
    const spell = id => TabletopSpells.getSelectedSpellEntries().find(entry => entry.spellClass === "druid" && entry.spellId === id);
    // 武器列在下一個畫格才重繪。
    const strike = async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return document.getElementById("tabletop-weapon-summary").textContent.includes("原初打擊：可加 2d8");
    };
    await load(17, "druid-elemental-fury-primal-strike");
    shape("merge");
    const output = { strike: await strike(), blocked: mode.getCastingBlocker(spell("find-familiar")).blocked,
      rejected: !mode.commitDruidOperation("companion", { method: "wild" }).ok, left: mode.getDruidContext().remaining };
    await load(18, "druid-elemental-fury-potent-spellcasting");
    const numbers = () => {
      const entry = spell("fire-bolt");
      const { modifier, saveDc } = TabletopSpells.getResolutionCastNumbers(entry);
      const rolls = TabletopSpells.logic.buildRollEntries(entry, { effectiveLevel: 0 });
      return [modifier, saveDc, ...rolls.map(roll => roll.expression)];
    };
    output.normal = numbers();
    shape("wear");
    output.worn = numbers();
    shape("merge");
    output.merged = numbers();
    output.sheet = getSpellCastingBreakdown("wis").saveDc.total;
    output.noStrike = !await strike();
    output.allowed = !mode.getCastingBlocker(spell("find-familiar")).blocked;
    return output;
  });
  assert.deepEqual(results, { strike: true, blocked: true, rejected: true, left: 3,
    normal: [4, 18, "1d20+10", "4d10+4"], worn: [4, 18, "1d20+10", "4d10+4"],
    merged: [3, 17, "1d20+9", "4d10+3"], sheet: 18, noStrike: true, allowed: true },
    "獸形施法看德魯伊等級，強力施法與法術命中只算獸形穿戴的物品，角色卡不變");
  const actions = page.locator("#tabletop-action-panel-action");
  await actions.locator('[data-action-option-key="dynamic-action-class-wild-companion"]').click();
  await actions.getByRole("button", { name: "召喚夥伴（荒野夥伴）", exact: true }).click();
  const dialog = page.locator(".app-dialog__surface:visible");
  await dialog.getByLabel("消耗方式").selectOption("wild");
  await dialog.getByRole("button", { name: "召喚荒野夥伴" }).click();
  assert.deepEqual(await page.evaluate(() => {
    const { druid, remaining } = TabletopMode.getDruidContext();
    return [druid.formKey, druid.companion, remaining];
  }), ["wolf", true, 1], "18 級獸形可從行動頁施放荒野夥伴，只消耗一次");
  assert.deepEqual(await page.evaluate(() => {
    const mode = TabletopMode;
    const familiar = TabletopSpells.getSelectedSpellEntries().find(entry => entry.spellId === "find-familiar");
    const { slots, rules } = mode.getDruidContext();
    const controls = slots.flatMap(group => group.controls);
    try {
      controls.forEach(slot => { document.getElementById(slot.id).checked = true; });
      const canUseWildShape = !mode.getCastingBlocker(familiar).blocked;
      mode.setBuiltInResourceSpent("druid-wild-shape", rules.maximum, rules.maximum);
      const resource = TabletopDruid.createResourceRow("druid-wild-resurgence-spell-slot");
      return [canUseWildShape, mode.getCastingBlocker(familiar).blocked,
        resource.querySelector('[aria-label="法術位 → 荒野形態"]').disabled];
    } finally {
      controls.forEach(slot => { document.getElementById(slot.id).checked = slot.checked; });
      mode.applyState({});
      mode.setMode("sheet");
    }
  }), [true, true, true], "法術位用完仍可花荒野形態召喚，兩者都用完時停用荒野夥伴和換回形態");
}

async function checkHighLevelDruid(page) {
  const results = await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    const load = (level, extra = {}) => applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: String(level), subclass: "land", "druid-land": "arid",
      str: "10", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "120", "weapon-attack-automation": true, mainHand: "巨劍", offHand: "",
      "druid-elemental-fury-primal-strike": true, ...extra });
    const rules = level => getDruidWildShapeRules(level);
    const output = {};
    output.rules = [14, 15, 17, 18, 20].map(level => { const r = rules(level); return [level, r.known, r.maxCr, r.maximum, r.primalStrikeDice, r.beastSpells, r.archdruid, r.aidDice]; });
    load(14);
    output.note14 = document.getElementById("atk-main-note").value;
    load(15);
    output.note15 = document.getElementById("atk-main-note").value;
    load(14);
    output.noteBack = document.getElementById("atk-main-note").value;
    // 17 級：只有 17 級的規則，荒野形態中仍不能施法。
    load(17);
    TabletopMode.setMode("tabletop");
    const c = () => TabletopMode.getDruidContext();
    const run = (op, data) => TabletopMode.commitDruidOperation(op, data, c().token);
    // 說明只寫在攻擊卡的備註和命中視窗，武器區下方不再重複。
    const primalHints = () => TabletopMode.getClassHintEntries("weapons").filter(item => item.label === "原初打擊").length;
    output.primalHints = [primalHints()];
    run("known", { keys: ["wolf"] });
    run("shape", { key: "wolf" });
    output.primalHints.push(primalHints());
    output.blocked17 = [TabletopMode.isWildShapeCastingBlocked(), TabletopMode.getSpellCastOptions({ spellId: "cure-wounds", spell: SpellCatalog.getSpell("cure-wounds") }).methods.length];
    // 只在這次測試的規則資料給予獸形限定法表與攻擊選項。
    const features = getSelectedSubclass("druid").features;
    features.push({ id: "test-shape-grants", level: 4, name: "試驗", separateSpellSource: true, wildShapeSpells: true,
      spells: [{ id: "detect-magic" }, { id: "jump", level: 19 }],
      stateGrants: [{ state: "druid-wild-shape", grants: {
        wildShapeDamageType: "cold", wildShapeExtraDamage: { formula: "1d4", damageType: "fire" }
      } }] });
    markClassContentChanged();
    // 核取方塊要接到文件上，瀏覽器才會在 click 後發出 change。
    const host = document.body.appendChild(document.createElement("div"));
    try {
      const allowed = (spellId, spellClass) => !TabletopMode.getCastingBlocker({ spellId, spellClass, spellSource: "subclass" }).blocked;
      TabletopDruid.renderBeastWeapons(host, () => ({}), () => document.createElement("div"));
      const attack = () => host.querySelector(".druid-beast-attack-card").textContent;
      const original = attack();
      host.querySelector(".druid-check input").click();
      output.grants = [allowed("detect-magic", "druid"), allowed("detect-magic", "wizard"), allowed("jump", "druid"),
        original.includes("穿刺傷害"), attack().includes("冷凍傷害"), host.textContent.includes("1d4 火焰傷害")];
      host.querySelector(".druid-check input").click();
      output.grants.push(original === attack());
    } finally {
      host.remove();
      features.pop();
      markClassContentChanged();
    }
    run("end");
    output.primalHints.push(primalHints());
    TabletopMode.setMode("sheet");
    load(20);
    TabletopMode.setMode("tabletop");
    TabletopMode.applyState({});
    run("known", { keys: ["wolf"] });
    output.shaped = run("shape", { key: "wolf" }).ok;
    const entry = SpellManagement.getEntries({ availableOnly: true }).find(item => item.spellId === "speak-with-animals");
    output.beastCasting = [TabletopMode.isWildShapeCastingBlocked(), TabletopMode.getSpellCastOptions(entry).methods.some(method => method.id === "slot")];
    run("end");
    output.evergreenFull = run("evergreen").ok;
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 4, 4);
    output.evergreen = [run("evergreen").ok, c().remaining];
    const fourth = c().slots.find(group => group.level === 4).controls[0];
    output.magicianNoSpent = run("magician", { count: 2 }).ok;
    document.getElementById(fourth.id).checked = true;
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 4);
    output.magicianTooMany = run("magician", { count: 5 }).ok;
    output.magician = [run("magician", { count: 2 }).ok, c().remaining, document.getElementById(fourth.id).checked, TabletopMode.getBuiltInResourceSpent("druid-nature-magician")];
    document.getElementById(fourth.id).checked = true;
    output.magicianOnce = run("magician", { count: 2 }).ok;
    output.specs = getCharacterResourceSpecs({ className: "druid", level: "20", wisdomScore: "18", charismaScore: "10" })
      .filter(spec => ["druid-wild-shape", "druid-nature-magician"].includes(spec.key)).map(spec => [spec.key, spec.maximum]);
    output.sanctuary = ActionPanel.getTabletopOptions("action").filter(option => option.key === "dynamic-action-druid-curated-natures-sanctuary").map(option => option.resourceKey);
    return output;
  });
  assert.deepEqual(results.rules, [
    [14, 8, 1, 3, "1d8", false, false, "4d6"],
    [15, 8, 1, 3, "2d8", false, false, "4d6"],
    [17, 8, 1, 4, "2d8", false, false, "4d6"],
    [18, 8, 1, 4, "2d8", true, false, "4d6"],
    [20, 8, 1, 4, "2d8", true, true, "4d6"]
  ], "wild shape rules through level 20");
  assert.ok(results.note14.includes("+1d8冷凍/火焰/閃電/雷鳴傷害"), `primal strike note at 14: ${results.note14}`);
  assert.ok(results.note15.includes("+2d8冷凍/火焰/閃電/雷鳴傷害"), "primal strike note at 15");
  assert.ok(!results.note15.includes("+1d8冷凍"), "the level 7 note is replaced, not duplicated");
  assert.ok(!results.noteBack.includes("+2d8冷凍") && results.noteBack.includes("+1d8冷凍"), "lowering the level restores the 1d8 note");
  assert.deepEqual(results.blocked17, [true, 0], "no casting in beast form before Beast Spells");
  assert.deepEqual(results.grants, [true, false, false, true, true, true, true], "shape-specific spells and reversible beast damage types");
  assert.deepEqual(results.primalHints, [0, 0, 0]);
  assert.equal(results.shaped, true);
  assert.deepEqual(results.beastCasting, [false, true], "Beast Spells allows slot casting in beast form");
  assert.equal(results.evergreenFull, false, "Evergreen Wild Shape needs zero uses left");
  assert.deepEqual(results.evergreen, [true, 1], "Evergreen Wild Shape regains one use");
  assert.equal(results.magicianNoSpent, false, "Nature Magician needs an expended slot of that level");
  assert.equal(results.magicianTooMany, false, "at most four uses (level 8 slot)");
  assert.deepEqual(results.magician, [true, 2, false, 1], "two uses become a level 4 slot, once per long rest");
  assert.equal(results.magicianOnce, false, "Nature Magician is once per long rest");
  assert.deepEqual(results.specs, [["druid-wild-shape", 4], ["druid-nature-magician", 1]]);
  assert.deepEqual(results.sanctuary, ["druid-wild-shape"], "Nature's Sanctuary spends Wild Shape");
  // 畫面：資源頁的大德魯伊列、荒野形態用完時總覽的「常青荒野形態」、變形中法術頁的獸形施法提示。
  await page.evaluate(() => {
    TabletopMode.applyState({});
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 4, 4);
    TabletopMode.setPanel("resources");
  });
  const row = page.locator(".druid-archdruid");
  await row.waitFor();
  assert.match(await row.innerText(), /大德魯伊[\s\S]*自然術者/u);
  assert.equal(await row.getByRole("button", { name: "擲先攻：常青荒野形態" }).isDisabled(), false);
  await page.evaluate(() => TabletopMode.setPanel("overview"));
  const exhausted = page.locator("#tabletop-druid-overview");
  const evergreen = exhausted.locator(".tabletop-action-secondary").getByRole("button", { name: "常青荒野形態", exact: true });
  await evergreen.waitFor();
  await checkFormActionArea(exhausted, "變形", { disabled: true });
  assert.match(await exhausted.locator(".tabletop-action-main").innerText(), /荒野形態已用完/u);
  await evergreen.click();
  await page.getByRole("dialog").getByRole("button", { name: "恢復 1 次", exact: true }).click();
  await page.waitForFunction(() => TabletopMode.getDruidContext().remaining === 1);
  await page.evaluate(() => {
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, TabletopMode.getDruidContext().token);
    TabletopMode.commitDruidOperation("shape", { key: "wolf" }, TabletopMode.getDruidContext().token);
    TabletopMode.setPanel("spells");
  });
  await page.locator("#tabletop-druid-spells").getByText(/獸形施法/u).waitFor();
  await page.evaluate(() => { TabletopMode.applyState({}); TabletopMode.setMode("sheet"); });
}

async function checkMagicItemsInWildShape(page) {
  const results = await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "8", str: "8", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40", armor: "皮甲+1", mainHand: "", offHand: "盾牌+2", offHandAsMain: false, "prof-wis": true,
      __inventory: { version: 1, items: [
        { uid: "hide", itemId: "皮甲", quantity: 1, magic: { id: "armor-plus", bonus: 1 } },
        { uid: "shield", itemId: "盾牌", quantity: 1, magic: { id: "shield-plus", bonus: 2 } },
        { uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-protection" } }
      ] } });
    TabletopMode.setMode("tabletop");
    const c = () => TabletopMode.getDruidContext();
    const run = (op, data) => TabletopMode.commitDruidOperation(op, data, c().token);
    const equipment = (armor, off) => ({ armor, main: "merge", off, other: "merge" });
    const value = id => TabletopMode.getDruidEffectiveValue(id, document.getElementById(id).value);
    const output = { sheetAc: document.getElementById("ac-display").value, sheetWis: document.getElementById("save-wis").value, attacks: calculateHandAttacks({ ignoreMagicEffects: true })[1].hit };
    output.known = run("known", { keys: ["wolf"] }).ok;
    output.merged = [run("shape", { key: "wolf", equipment: equipment("merge", "merge") }).ok, value("ac-display"), value("save-wis")];
    output.ended = run("end").ok;
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    output.worn = [run("shape", { key: "wolf", equipment: equipment("wear", "wear") }).ok, value("ac-display")];
    run("end");
    return output;
  });
  assert.deepEqual(results, { sheetAc: "19", sheetWis: "+8", attacks: "", known: true, merged: [true, "12", "+7"], ended: true, worn: [true, "18"] }, "with the other slot merged, wild shape keeps only the worn magic armor and shield");
  assert.deepEqual(await page.evaluate(async () => {
    TabletopMode.setMode("sheet");
    applyStateObject({ __autoCalculatedChecks: true, class: "wizard", level: "5", str: "10", dex: "14", armor: "", mainHand: "", offHand: "",
      __inventory: { version: 1, items: [{ uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-protection" } }] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
    TabletopMode.setMageArmorActive(true);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const mage = document.getElementById("tabletop-ac").innerText;
    TabletopMode.setMageArmorActive(false);
    TabletopMode.setPersistentSpellEffect("barkskin", true);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return [mage, document.getElementById("tabletop-ac").innerText];
  }), ["16", "17"], "persistent spells still work with a magic ring");
}

// 荒野形態：屬性、技能加值、檢定加值、熟練加值、豁免加值、提示與「優勢」標籤跟著變身時每一格的選擇。這裡只有副手選穿著、
// 其他格是預設的融入，所以只算警戒之盾：心智屬性用原值，力敏體用野獸數值，速度格不加游泳戒指。角色卡的數字不變。
async function checkMagicEffectsInWildShape(page) {
  const read = () => page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const value = id => TabletopMode.getDruidEffectiveValue(id, id === "int-mod" ? document.querySelector("#int-mod .modifier-main").textContent : document.getElementById(id).value);
    const tags = Array.from(document.querySelectorAll("#tabletop-skill-values .magic-advantage-tag"), tag => tag.title);
    return {
      checks: [value("int-mod"), value("skill-調查"), value("save-wis"), value("save-dex"), value("initiative-input")],
      sources: Array.from(document.querySelectorAll("#tabletop-ability-modifiers .tabletop-ability-modifier__source"), item => item.textContent),
      tags, initiative: document.querySelector("#tabletop-initiative .magic-advantage-tag")?.title || "",
      hints: Array.from(document.querySelectorAll("#tabletop-overview-rule-summary .tabletop-defense-summary__item"), item => item.textContent).filter(text => /精靈之靴|警戒之盾|幸運石|游泳戒指/.test(text)).map(text => text.split("：")[0]),
      speed: document.getElementById("tabletop-speed").innerText
    };
  });
  await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "8", str: "8", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40", armor: "", mainHand: "", offHand: "警戒之盾", offHandAsMain: false, "prof-wis": true, "speed-input": "30",
      __inventory: { version: 1, items: [
        { uid: "headband", quantity: 1, attuned: true, worn: true, magic: { id: "headband-of-intellect" } },
        { uid: "luck", quantity: 1, attuned: true, magic: { id: "stone-of-good-luck" } },
        { uid: "mastery", quantity: 1, attuned: true, worn: true, magic: { id: "ioun-stone", kind: "mastery" } },
        { uid: "boots", quantity: 1, worn: true, magic: { id: "boots-of-elvenkind" } },
        { uid: "ring", quantity: 1, worn: true, magic: { id: "ring-of-swimming" } },
        { uid: "sentinel", itemId: "盾牌", quantity: 1, magic: { id: "sentinel-shield" } }
      ] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  });
  const sheet = await page.evaluate(() => ["int-mod", "skill-調查", "save-wis", "save-dex", "initiative-input"].map(id => id === "int-mod" ? document.querySelector("#int-mod .modifier-main").textContent : document.getElementById(id).value));
  assert.deepEqual(sheet, ["+4", "+5", "+9", "+3", "+3"], "the sheet counts the headband, luckstone (initiative too) and Ioun Stone of Mastery");
  const normal = await read();
  assert.deepEqual([normal.checks, normal.sources.includes("(頭冠：智力頭帶)") || normal.sources.some(text => text.includes("智力頭帶")), normal.tags, normal.initiative, normal.hints, normal.speed],
    [["+4", "+5", "+9", "+3", "+3"], true, ["優勢：精靈之靴", "優勢：警戒之盾"], "優勢：警戒之盾", ["精靈之靴", "警戒之盾"], "30 呎\n游泳 40"], "outside wild shape every active item counts (other movement on the speed box's second line)");
  const shape = off => page.evaluate((off) => {
    const c = () => TabletopMode.getDruidContext();
    TabletopMode.commitDruidOperation("end", {}, c().token);
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, c().token);
    return TabletopMode.commitDruidOperation("shape", { key: "wolf", equipment: { armor: "merge", main: "merge", off, other: "merge" } }, c().token).ok;
  }, off);
  assert.equal(await shape("wear"), true);
  const worn = await read();
  // 狼：敏捷 15（+2）；智力、感知用角色原值（12、18），熟練加值 3；幸運石（含先攻）、艾恩石、頭帶不算。
  assert.deepEqual(worn, {
    checks: ["+1", "+1", "+7", "+2", "+2"], sources: [], tags: ["優勢：警戒之盾"], initiative: "優勢：警戒之盾", hints: ["警戒之盾"], speed: "步行 40 呎"
  }, "with only the shield worn, wild shape keeps the shield's hints and advantage and mental scores use the raw values");
  assert.equal(await shape("merge"), true);
  const merged = await read();
  assert.deepEqual([merged.tags, merged.initiative, merged.hints], [[], "", []], "a merged shield's hints and advantage are hidden too");
  await page.evaluate(() => { TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token); TabletopMode.setMode("sheet"); });
  assert.deepEqual(await page.evaluate(() => document.getElementById("skill-調查").value), "+5", "the sheet numbers are unchanged after wild shape");
}

// 荒野形態的魔法物品跟著變身時每一格的選擇（使用者規則，取代原本「只算穿戴中的護甲與盾牌」）：
// 護甲欄→armor、主手→main、副手與主手 2→off、其他穿戴或帶在身上的物品→other；選穿著的那一格照平常規則生效。
// 力敏體：設定值類物品和野獸數值取較高。預設全部融入時和原本一樣。
async function checkWildShapeEquipmentChoices(page) {
  await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "8", str: "8", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40", armor: "", offHand: "", offHandAsMain: false, "prof-wis": true, "speed-input": "30",
      mainHand: MagicItemCatalog.getDisplayName("staff-of-power", { base: "長棍" }),
      __inventory: { version: 1, items: [
        { uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-protection" } },
        { uid: "boots", quantity: 1, worn: true, magic: { id: "boots-of-elvenkind" } },
        { uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-giant-strength", giant: "hill" } },
        { uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id: "staff-of-power" } }
      ] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  });
  const shape = equipment => page.evaluate(async (equipment) => {
    const c = () => TabletopMode.getDruidContext();
    TabletopMode.commitDruidOperation("end", {}, c().token);
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, c().token);
    const ok = TabletopMode.commitDruidOperation("shape", { key: "wolf", equipment: { armor: "merge", main: "merge", off: "merge", other: "merge", ...equipment } }, c().token).ok;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const value = id => TabletopMode.getDruidEffectiveValue(id, document.getElementById(id).value);
    const strength = document.querySelector("#tabletop-ability-modifiers .tabletop-ability-modifier");
    return {
      ok, ac: value("ac-display"), dexSave: value("save-dex"), str: value("str-mod"),
      strSource: strength.querySelector(".tabletop-ability-modifier__source")?.textContent || "",
      tags: Array.from(document.querySelectorAll("#tabletop-skill-values .magic-advantage-tag"), tag => tag.title)
    };
  }, equipment);
  // 角色卡：戒指 +1、威力法杖（拿在主手）AC 與豁免 +2、腰帶力量 21。
  assert.deepEqual(await page.evaluate(() => [document.getElementById("save-dex").value, document.querySelector("#str-mod .modifier-main").textContent]), ["+5", "+5"], "the sheet counts every active item");
  // 狼：AC 12、力量 14、敏捷 15。
  assert.deepEqual(await shape({}), { ok: true, ac: "12", dexSave: "+2", str: "+2", strSource: "", tags: [] }, "all slots merged: no magic item counts, as before");
  assert.deepEqual(await shape({ other: "wear" }), { ok: true, ac: "13", dexSave: "+3", str: "+5", strSource: "(巨人之力腰帶（山丘）)", tags: ["優勢：精靈之靴"] },
    "other worn: the ring adds AC and saves, the boots give stealth advantage, the belt's Strength 21 beats the wolf's 14");
  assert.deepEqual(await shape({ main: "wear" }), { ok: true, ac: "14", dexSave: "+4", str: "+2", strSource: "", tags: [] }, "main hand worn: the Staff of Power adds AC and saves");
  await page.evaluate(() => { TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token); TabletopMode.setMode("sheet"); });
}

// 裝備劣勢也依形態與各欄的處置判斷，和魔法物品優勢相抵。拿著重型武器不影響野獸自己的攻擊。
async function checkWildShapeRollModes(page) {
  const enabled = await page.evaluate(async () => {
    const enabled = DiceRoller.isEnabled();
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    await applyStateObject({ class: "druid", level: "8", str: "8", dex: "16", con: "14", int: "12", wis: "18", cha: "10", hp: "40",
      __autoCalculatedChecks: true, "weapon-attack-automation": true, armor: "鱗甲", mainHand: "巨劍", offHand: "長弓", offHandAsMain: true,
      __inventory: { version: 1, items: [
        { uid: "armor", itemId: "鱗甲", quantity: 1 }, { uid: "sword", itemId: "巨劍", quantity: 1 }, { uid: "bow", itemId: "長弓", quantity: 1 },
        { uid: "cloak", quantity: 1, worn: true, attuned: true, magic: { id: "cloak-of-elvenkind" } },
        { uid: "belt", quantity: 1, worn: true, attuned: true, magic: { id: "belt-of-giant-strength", giant: "hill" } }
      ] } });
    DiceRoller.setEnabled(true);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("skills");
    return enabled;
  });
  const shape = (key, equipment) => page.evaluate(async ({ key, equipment }) => {
    const run = (action, options) => TabletopMode.commitDruidOperation(action, options, TabletopMode.getDruidContext().token);
    run("end", {});
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    run("known", { keys: [key] });
    const result = run("shape", { key, equipment: { armor: "merge", main: "merge", off: "merge", other: "merge", ...equipment } });
    if (!result.ok) throw Error(result.message);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const sources = request => getTabletopRollSources(request).disadvantages;
    const weapon = hand => sources({ d20Kind: "attack", attack: "weapon", d20Target: "attack:" + hand });
    return { stealth: sources({ d20Kind: "check", d20Target: "隱匿" }), dex: sources({ d20Kind: "self-save", d20Target: "save:dex" }),
      main: weapon("main"), off: weapon("off") };
  }, { key, equipment });
  const stealth = page.locator(".tabletop-skill-value button").filter({ hasText: "隱匿" });
  const dialog = page.locator(".app-dialog__surface:visible");
  const last = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0]);
  const worn = await shape("wolf", { armor: "wear", other: "wear" });
  assert.ok(worn.stealth.includes("隱匿劣勢（鱗甲）"));
  assert.deepEqual(worn.dex, ["未受訓的護甲（鱗甲）"]);
  assert.equal(await stealth.locator(".magic-advantage-tag").count(), 0);
  await stealth.click();
  assert.match(await dialog.innerText(), /優勢和劣勢抵銷，擲 1 顆/u);
  await dialog.getByRole("button", { name: "D20檢定" }).click();
  assert.match((await last()).expression, /^1d20/u, "精靈斗篷抵銷鱗甲的隱匿劣勢和未受訓劣勢");
  await shape("wolf", { armor: "wear", other: "drop" });
  await stealth.click();
  assert.match(await dialog.innerText(), /隱匿劣勢（鱗甲）/u);
  await dialog.getByRole("button", { name: "劣勢" }).click();
  assert.match((await last()).expression, /^2d20 取低/u);
  assert.deepEqual((await shape("wolf", { other: "wear" })).stealth, []);
  await stealth.click();
  assert.match(await dialog.innerText(), /精靈斗篷/u);
  await dialog.getByRole("button", { name: "優勢" }).click();
  assert.match((await last()).expression, /^2d20 取高/u);

  await page.evaluate(() => TabletopMode.setPanel("actions"));
  assert.deepEqual(await shape("wolf", { armor: "drop", main: "wear" }), { stealth: [], dex: [], main: [], off: [] },
    "掉落的護甲無效，力量 14 的狼使用巨劍不受原身力量 8 影響");
  const cat = await shape("cat", { main: "wear" });
  assert.deepEqual(cat.main, ["重型武器（巨劍），力量未達 13"]);
  const attacks = page.locator("#tabletop-weapon-summary");
  await attacks.getByRole("button", { name: /擲主手 巨劍命中/u }).click();
  assert.match(await dialog.innerText(), /重型武器（巨劍）/u);
  await dialog.getByRole("button", { name: "劣勢" }).click();
  assert.match((await last()).expression, /^2d20 取低/u);
  await attacks.locator(".druid-beast-attacks").getByRole("button", { name: /命中/u }).first().click();
  assert.match((await last()).expression, /^1d20/u, "貓的攻擊不套用巨劍的劣勢");
  assert.deepEqual((await shape("cat", { main: "wear", other: "wear" })).main, [], "穿戴腰帶的貓使用力量 21");
  const bear = await shape("brown_bear", { main: "drop", off: "wear" });
  assert.deepEqual(bear.off, ["重型武器（長弓），敏捷未達 13"], "持用主手 2 的長弓看棕熊敏捷，原身敏捷 16 不適用");
  assert.deepEqual((await shape("brown_bear", { off: "drop" })).off, []);
  await page.evaluate(enabled => {
    TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token);
    TabletopMode.setMode("sheet");
    DiceRoller.setEnabled(enabled);
  }, enabled);
}

// 荒野形態的武器攻擊卡：主手選持用時列在野獸攻擊下方，用野獸的力量算，魔法武器的加值照算（變身選擇的新規則）；預設融入時沒有武器卡。
async function checkWildShapeMagicWeaponCard(page) {
  await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "8", str: "8", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40", armor: "", offHand: "", offHandAsMain: false, mainHand: "長劍+1",
      __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } }] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
  });
  const card = main => page.evaluate(async (main) => {
    const c = () => TabletopMode.getDruidContext();
    TabletopMode.commitDruidOperation("end", {}, c().token);
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, c().token);
    TabletopMode.commitDruidOperation("shape", { key: "wolf", equipment: { armor: "merge", main, off: "merge", other: "merge" } }, c().token);
    for (let i = 0; i < 20 && !document.querySelector("#tabletop-weapon-summary .druid-beast-attacks"); i += 1) await new Promise(resolve => setTimeout(resolve, 50));
    await new Promise(resolve => setTimeout(resolve, 100));
    const section = document.querySelector('#tabletop-weapon-summary section[aria-label="主手武器攻擊"]');
    return section ? section.innerText.replace(/\s+/gu, " ") : "";
  }, main);
  // 德魯伊不熟練長劍；狼的力量 14（+2）。副手空著，長劍是兩用武器，用雙手骰 1d10。
  const worn = await card("wear");
  assert.match(worn, /長劍\+1/u, "the held magic sword gets a weapon card in wild shape");
  assert.match(worn, /命中 \+3/u, "the card adds the sword's +1 to the wolf's Strength modifier");
  assert.match(worn, /1d10\+3揮砍/u, "the damage adds the sword's +1 to the wolf's Strength modifier");
  assert.equal(await card("merge"), "", "a merged main hand has no weapon card");
  await page.evaluate(() => { TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token); TabletopMode.setMode("sheet"); });

  // 持用的弓仍由玩家選擇是否追蹤。只有已裝備的相符彈藥才受融入限制。
  await page.evaluate(() => {
    applyStateObject({ class: "druid", level: "8", wis: "18", hp: "40", mainHand: "短弓", offHand: "",
      __inventory: { version: 1, items: [{ uid: "bow", itemId: "短弓", quantity: 1 }, { uid: "arrows", itemId: "箭矢", quantity: 2 }] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
  });
  assert.match(await card("wear"), /短弓/u);
  const blocker = () => page.evaluate(() => TabletopActions.getAttackAmmoBlocker([{ check: { kind: "attack", attack: "weapon", hand: "main" } }]));
  assert.equal(await blocker(), "", "背包裡沒裝備的箭矢不影響持用的短弓");
  await page.evaluate(() => Inventory.setAmmo("arrows", true));
  assert.match(await blocker(), /彈藥已融入荒野形態/u);
  await page.evaluate(() => { TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token); TabletopMode.setMode("sheet"); });
}

// 魔法物品的跑團按鈕（第 5 步）也跟著變身時每一格的選擇：只有副手選穿著時只剩騎士之盾的按鈕（隱身斗篷在「其他」格，預設融入），併入時都沒有。
async function checkMagicItemButtonsInWildShape(page) {
  await page.evaluate(() => {
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    applyStateObject({ class: "druid", level: "8", str: "8", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40", armor: "", mainHand: "", offHand: "騎士之盾", offHandAsMain: false,
      __inventory: { version: 1, items: [
        { uid: "cloak", quantity: 1, attuned: true, worn: true, magic: { id: "cloak-of-invisibility" } },
        { uid: "shield", itemId: "盾牌", quantity: 1, attuned: true, magic: { id: "shield-of-the-cavalier" } }
      ] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
  });
  const keys = () => page.evaluate(async () => {
    const result = [];
    for (const mode of ["action", "reaction"]) {
      document.getElementById(`tabletop-action-tab-${mode}`).click();
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 30)));
      result.push(...[...document.querySelectorAll(`#tabletop-action-panel-${mode} [data-action-option-key^="magic-item-"]`)].map(button => button.dataset.actionOptionKey));
    }
    return result;
  });
  assert.deepEqual(await keys(), ["magic-item-cloak-of-invisibility-hood", "magic-item-shield-of-the-cavalier-bash", "magic-item-shield-of-the-cavalier-protective-field"], "outside wild shape every active item has its buttons");
  const shape = off => page.evaluate((off) => {
    const c = () => TabletopMode.getDruidContext();
    TabletopMode.commitDruidOperation("end", {}, c().token);
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, c().token);
    return TabletopMode.commitDruidOperation("shape", { key: "wolf", equipment: { armor: "merge", main: "merge", off, other: "merge" } }, c().token).ok;
  }, off);
  assert.equal(await shape("wear"), true);
  assert.deepEqual(await keys(), ["magic-item-shield-of-the-cavalier-bash", "magic-item-shield-of-the-cavalier-protective-field"], "wild shape keeps only the worn shield's buttons");
  assert.equal(await shape("merge"), true);
  assert.deepEqual(await keys(), [], "a merged shield's buttons are hidden too");
  await page.evaluate(() => { TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token); TabletopMode.setMode("sheet"); });
}

// 護甲的力量需求：力量低於需求時自動計算的速度 -10 呎；盾牌與無甲不扣，跑團與 PDF 用同一個速度，關閉自動計算時不動手填速度。
async function checkArmorStrengthSpeed(page) {
  await page.evaluate(() => {
    TabletopMode.applyState({});
    TabletopMode.setMode("sheet");
    Inventory.add([{ itemId: "鎖子甲" }, { itemId: "條板甲" }, { itemId: "盾牌" }]);
  });
  await page.addScriptTag({ path: path.join(__dirname, "pdf-field-map.js") });
  const speedFor = (armor, str, offHand = "") => page.evaluate(({ armor, str, offHand }) => {
    for (const [id, value] of [["armor", armor], ["offHand", offHand]]) {
      const select = document.getElementById(id);
      select.value = value;
      if (select.value !== value) throw new Error(`${id} option missing: ${value}`);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const strInput = document.getElementById("str");
    strInput.value = str;
    strInput.dispatchEvent(new Event("input", { bubbles: true }));
    const sheet = document.getElementById("speed-display").value;
    return { sheet, pdf: buildPdfFieldPayload(collectStateObject()).speed1 };
  }, { armor, str, offHand });
  for (const [armor, str, expected, message, offHand] of [
    ["鎖子甲", "12", "20", "chain mail below STR 13 slows by 10"],
    ["鎖子甲", "13", "30", "chain mail at STR 13 keeps speed"],
    ["條板甲", "14", "20", "splint below STR 15 slows by 10"],
    ["條板甲", "15", "30", "splint at STR 15 keeps speed"],
    ["", "8", "30", "a shield is not armor", "盾牌"],
    ["", "8", "30", "no armor keeps speed"]
  ]) {
    assert.deepEqual(await speedFor(armor, str, offHand), { sheet: expected, pdf: expected }, message);
  }
  // 只改力量也要重算：同一件鎖子甲從 13 降到 12。
  await speedFor("鎖子甲", "13");
  assert.equal((await speedFor("鎖子甲", "12")).sheet, "20", "STR input alone recalculates speed");
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
  assert.equal(await page.locator("#tabletop-speed").innerText(), "20 呎", "tabletop speed follows the sheet");
  await page.evaluate(() => TabletopMode.setMode("sheet"));
  // 迅捷步法（第 7 步起寫在內容檔的給予）：PDF 用匯出流程傳入的效果來源速度加值，速度和角色卡一致（也和護甲降速一起算）。
  await page.selectOption("#derived-feat-druid-level-4", "迅捷步法");
  const speedyPdf = () => page.evaluate(() => ({
    usable: hasSelectedFeat("迅捷步法"),
    sheet: document.getElementById("speed-display").value,
    pdf: buildPdfFieldPayload(collectStateObject(), { effectSpeedBonuses: getEffectSpeedBonuses() }).speed1
  }));
  await speedFor("", "8");
  assert.deepEqual(await speedyPdf(), { usable: true, sheet: "40", pdf: "40" }, "PDF speed includes Speedy like the sheet");
  await speedFor("鎖子甲", "12");
  assert.deepEqual(await speedyPdf(), { usable: true, sheet: "30", pdf: "30" }, "Speedy and the armor penalty stack in both");
  await page.selectOption("#derived-feat-druid-level-4", "");
  await speedFor("", "8");
  // 關閉自動計算：保留玩家手填的速度，PDF 也照填。
  await page.evaluate(() => {
    const toggle = document.getElementById("auto-calculate-key-stats-toggle");
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    document.getElementById("speed-display").value = "35";
  });
  assert.deepEqual(await speedFor("條板甲", "8"), { sheet: "35", pdf: "35" }, "manual speed is left alone");
  await page.evaluate(() => {
    document.getElementById("auto-calculate-key-stats-toggle").checked = true;
    syncAutomaticKeyStatsMode();
  });
  assert.deepEqual(await speedFor("", "8"), { sheet: "30", pdf: "30" }, "automatic speed restored");
  console.log("Armor strength requirement: speed penalty, shield/no armor, STR recalculation, tabletop, PDF and manual speed passed.");
}

async function checkWildShapeUnarmoredDefense(page) {
  // 棕熊 AC 11、敏捷 12、體質 15、感知 13。讓原角三項調整值都不同，以辨識取值來源。
  const ac = (classes, options = {}) => page.evaluate(({ classes, wis = "18", key = "brown_bear", armor = "merge", off = "merge",
    automatic = true, acOverride = null }) => {
    applyStateObject({ "auto-calculate-key-stats-toggle": automatic, __autoCalculatedChecks: automatic,
      class: "druid", level: "8", subclass: "land", race: "human",
      str: "14", dex: "16", con: "20", int: "10", wis, cha: "10", hp: "40",
      armor: "皮甲", mainHand: "", offHand: "盾牌", offHandAsMain: false,
      __inventory: { version: 1, items: [{ uid: "leather", itemId: "皮甲", quantity: 1 }, { uid: "shield", itemId: "盾牌", quantity: 1 }] },
      __multiclass: { enabled: true, classes: classes.map(classId => ({ classId, level: 1 })) },
      druid: { knownForms: [key], formKey: key, acOverride, equipment: { armor, main: "merge", off, other: "merge" } } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
    if (TabletopMode.getDruidForm()?.key !== key) throw new Error(`未成功變為 ${key}`);
    return TabletopMode.getDruidEffectiveValue("ac-display", document.getElementById("ac-display").value);
  }, { classes, ...options });
  const both = ["monk", "barbarian"];
  assert.equal(await ac(["monk"]), "15", "武僧用棕熊敏捷 +1 和原角感知 +4");
  assert.equal(await ac(["barbarian"]), "13", "野蠻人用棕熊敏捷 +1 和體質 +2");
  assert.equal(await ac(both), "15", "兩種無甲防禦擇高，感知較高時採武僧");
  const trigger = page.locator("#tabletop-ac button");
  const modal = page.getByRole("dialog", { name: "荒野形態 AC 比較" });
  const readComparison = async () => {
    await trigger.click();
    const values = await modal.locator("tbody tr").evaluateAll(rows => rows.map(row => [
      row.querySelector("th").firstChild.textContent, row.querySelector("td").textContent
    ]));
    assert.equal(await modal.locator("tfoot td").innerText(), await trigger.innerText());
    assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
    return values;
  };
  assert.equal(await trigger.innerText(), "15");
  assert.deepEqual(await readComparison(), [["棕熊", "11"], ["武僧的無甲防禦", "15"], ["野蠻人的無甲防禦", "13"]]);
  assert.match(await modal.innerText(), /野獸敏捷 \+1、角色感知 \+4/);
  assert.match(await modal.innerText(), /野獸敏捷 \+1、野獸體質 \+2/);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement === document.querySelector("#tabletop-ac button"));
  assert.equal(await ac(both, { wis: "13" }), "13", "棕熊體質較高時採野蠻人");
  assert.equal(await ac(both, { wis: "13", key: "giant_crab" }), "15", "巨蟹本身的 AC 較高時保留獸形 AC");
  assert.equal(await ac(["monk"], { off: "wear" }), "13", "持盾排除武僧，棕熊 AC 11 加盾牌 2");
  assert.equal(await ac(both, { off: "wear" }), "15", "持盾仍適用野蠻人，盾牌加值只算一次");
  assert.deepEqual(await readComparison(), [["棕熊", "13"], ["野蠻人的無甲防禦", "15"]]);
  assert.match(await modal.innerText(), /盾牌 \+2/);
  await page.keyboard.press("Escape");
  assert.equal(await ac(both, { armor: "wear" }), "12", "穿皮甲排除兩種無甲防禦，只加棕熊敏捷");
  assert.equal(await trigger.count(), 0);
  assert.equal(await ac(both, { acOverride: 9 }), "9", "保留指定的獸形 AC");
  assert.equal(await trigger.count(), 0);
  assert.equal(await ac(both, { automatic: false }), "11", "手填模式保留原獸形 AC");
  assert.equal(await trigger.count(), 0);
  await ac(both);
  await page.evaluate(() => TabletopMode.applyState({}));
  assert.equal(await trigger.count(), 0, "解除變身後移除比較入口");
}

// B 層固定加值（第 7 步 7a）在荒野形態：速度加值加在野獸的速度上；AC 加值照變身時的穿戴算條件、熟練加值照算；
// 自創專長的無甲 AC 不和野獸的 AC 比；PDF 速度欄和角色卡一樣帶效果來源的速度加值。
async function checkWildShapeFixedBonuses(page) {
  const feat = { id: "user-feat-wildwall", name: "荒原護體", type: "general", effects: [{ name: "護體", text: "測試用。" }],
    grants: { speedBonus: { value: 10 }, acBonus: { value: "proficiency", condition: "noArmor" }, unarmoredAc: { ability: "wis", condition: "noArmor" } } };
  if (await page.evaluate(() => typeof buildPdfFieldPayload !== "function")) await page.addScriptTag({ path: path.join(__dirname, "pdf-field-map.js") });
  await page.evaluate(async (feat) => {
    await UserContent.useWorkspace({ onRemoval: () => true });
    TabletopMode.setMode("sheet");
    TabletopMode.applyState({});
    await UserContent.replaceLibrary({ version: 1, feats: [feat] });
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "8", str: "10", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40",
      armor: "獸皮甲", offHand: "", mainHand: "", "speed-input": "30", "derived-feat-druid-level-4": "user-feat-wildwall" });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  }, feat);
  // 角色卡：速度 30＋10；PDF 用同一份速度加值。
  assert.deepEqual(await page.evaluate(() => [document.getElementById("speed-display").value,
    buildPdfFieldPayload(collectStateObject(), { effectSpeedBonuses: getEffectSpeedBonuses() }).speed1]), ["40", "40"], "the sheet and the PDF add the speed bonus");
  const shape = armor => page.evaluate(async (armor) => {
    const c = () => TabletopMode.getDruidContext();
    TabletopMode.commitDruidOperation("end", {}, c().token);
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
    TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, c().token);
    const ok = TabletopMode.commitDruidOperation("shape", { key: "wolf", equipment: { armor, main: "merge", off: "merge", other: "merge" } }, c().token).ok;
    const value = id => TabletopMode.getDruidEffectiveValue(id, document.getElementById(id).value);
    return { ok, ac: value("ac-display"), speed: value("speed-display") };
  }, armor);
  // 狼：AC 12、步行 40。護甲融入：沒穿護甲，+熟練加值 3；無甲 AC（10＋敏捷＋感知）不和野獸比。
  assert.deepEqual(await shape("merge"), { ok: true, ac: "15", speed: "步行 50 呎" }, "merged armor: the no-armor AC bonus and the speed bonus apply; unarmored AC is not compared");
  // 穿著獸皮甲（中甲 12＋敏捷 +2）：沒穿護甲的加值不算。
  assert.deepEqual(await shape("wear"), { ok: true, ac: "14", speed: "步行 50 呎" }, "worn armor: the armor formula without the no-armor bonus");
  await page.evaluate(async () => {
    TabletopMode.commitDruidOperation("end", {}, TabletopMode.getDruidContext().token);
    TabletopMode.setMode("sheet");
    await UserContent.replaceLibrary(undefined);
  });
  console.log("Fixed bonuses in wild shape: speed, AC conditions, no unarmored AC comparison and PDF speed passed.");
}

async function openSubclassGrantMenu(editor) {
  const feature = editor.locator(".user-subclass-feature").first();
  if (await feature.getAttribute("open") === null) await feature.locator("summary").first().click();
  const grants = feature.locator("details.user-editor-fold").filter({ has: editor.page().locator("fieldset.user-content-grants") }).first();
  if (await grants.getAttribute("open") === null) await grants.locator("summary").first().click();
  return feature.locator("fieldset.user-content-grants > select[id$='-grant-add']").first();
}

async function checkCustomAcMinimum(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 375, height: 820 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"));
  try {
    await gotoWorkspaceSheet(page, `${baseUrl}/index.html?analytics=owner`);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    const druid = { id: "user-sc-acfloor1", class: "druid", name: "星沼結社", shortName: "星沼", featureSeq: 1,
      features: [{ n: 1, level: 3, name: "星沼形態", text: "星光庇護你的荒野形態。" }] };
    const fighter = { id: "user-sc-acfloor2", class: "fighter", name: "燼鐵衛士", shortName: "燼鐵", featureSeq: 1,
      features: [{ n: 1, level: 3, name: "燼鐵姿態", text: "餘燼護住你。", state: { label: "燼鐵" },
        stateGrants: [{ state: "user-sc-acfloor2-f1", grants: { acMinimum: { base: 16 } } }] }] };
    await page.evaluate(subclasses => UserContent.replaceLibrary({ version: 1, subclasses }), [druid, fighter]);
    await page.evaluate(id => { void UserContent.openSubclassEditor(id); }, druid.id);
    const editor = page.locator('.app-dialog[data-variant="user-subclass-editor"]');
    const feature = editor.locator(".user-subclass-feature").first();
    await (await openSubclassGrantMenu(editor)).selectOption("acMinimum");
    const row = feature.locator('[data-grant="acMinimum"]');
    assert.equal(await row.getByLabel("基礎 AC 下限").inputValue(), "13");
    assert.deepEqual(await row.getByLabel("加上屬性調整值").locator("option").evaluateAll(options => options.map(option => option.value)),
      ["", "str", "dex", "con", "int", "wis", "cha"]);
    await row.getByLabel("生效形態").selectOption("wildShape");
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await row.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `the grant fits at ${width} px`);
    }
    await editor.getByRole("button", { name: "儲存子職" }).click();
    await editor.waitFor({ state: "hidden" });
    const grant = { base: 13, ability: "wis", wildShapeOnly: true };
    const state = { __autoCalculatedChecks: true, class: "druid", level: "3", subclass: druid.id, race: "human",
      str: "10", dex: "12", con: "10", int: "10", wis: "16", cha: "8", hp: "24" };
    const ac = () => page.locator("#tabletop-ac").innerText();
    const sheetAc = () => page.locator("#ac-display").inputValue();
    const shape = (key, equipment) => page.evaluate(({ key, equipment }) => {
      TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 2);
      const result = TabletopMode.commitDruidOperation("shape", { key, equipment });
      if (!result.ok) throw new Error(result.message);
    }, { key, equipment });
    await page.evaluate(state => {
      applyStateObject(state);
      TabletopMode.applyState({ druid: { knownForms: ["cat", "giant_crab"] } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    }, state);
    assert.equal(await ac(), "11");
    await shape("cat");
    assert.equal(await ac(), "16");
    assert.equal(await sheetAc(), "11");
    await page.evaluate(() => TabletopMode.setMageArmorActive(true));
    assert.equal(await ac(), "16", "Mage Armor and the grant are competing base AC formulas");
    await page.evaluate(() => TabletopMode.setMageArmorActive(false));
    await page.evaluate(() => saveAllFields());
    await reloadAsOwner(page);
    await page.waitForFunction(() => TabletopMode.getDruidForm()?.key === "cat");
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
    assert.equal(await ac(), "16", "autosave restores the current form and its floor");
    const exported = {
      text: await exportRoleJson(page),
      hash: await page.evaluate(() => encodeStateToHash(collectShareState()))
    };
    assert.ok(exported.text, "the backup passes export validation");
    for (const kind of ["JSON", "share"]) {
      const restored = await browser.newPage();
      restored.on("pageerror", error => errors.push(error.message));
      try {
        await restored.addInitScript(() => localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"));
        await gotoWorkspaceSheet(restored, `${baseUrl}/index.html?analytics=owner${kind === "share" ? exported.hash : ""}`);
        if (kind === "JSON") {
          await importRoleJson(restored, {
            name: "ac-minimum.json", mimeType: "application/json", buffer: Buffer.from(exported.text)
          });
        }
        await restored.waitForFunction(id => document.getElementById("subclass")?.value === id, druid.id);
        assert.deepEqual(await restored.evaluate(id =>
          getActiveEffectSources().find(entry => entry.source.id === id + "-f1")?.effects.acMinimum, druid.id), grant);
        assert.equal(await restored.evaluate(() => TabletopMode.getDruidForm()?.key || ""), kind === "JSON" ? "cat" : "");
      } finally {
        await restored.close();
      }
    }

    await page.evaluate(() => {
      TabletopMode.commitDruidOperation("end");
      document.getElementById("wis").value = "8";
      document.getElementById("wis").dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(await ac(), "11", "leaving the form removes the floor");
    await shape("giant_crab");
    assert.equal(await ac(), "15", "a higher beast AC wins against a floor with a negative modifier");

    const item = { id: "user-item-acfloor3", kind: "wondrous", name: "星沼護石", rarity: "rare", use: "worn",
      grants: { acMinimum: { base: 17, ability: "dex" } } };
    await page.evaluate(async ({ state, item }) => {
      TabletopMode.applyState({});
      await UserContent.replaceLibrary({ ...UserContent.getExportState(), items: [item] });
      applyStateObject({ ...state, offHand: "盾牌", __inventory: { version: 1, items: [
        { uid: "shield", itemId: "盾牌", quantity: 1 },
        { uid: "charm", quantity: 1, worn: true, magic: { id: item.id } }
      ] } });
      TabletopMode.commitDruidOperation("known", { keys: ["cat"] });
    }, { state, item });
    assert.equal(await sheetAc(), "20", "the item uses the character's Dexterity in the original form");
    await shape("cat", { armor: "merge", main: "merge", off: "wear", other: "merge" });
    assert.equal(await ac(), "18", "the merged item grants nothing and the shield adds 2 once");
    await shape("cat", { armor: "merge", main: "merge", off: "wear", other: "wear" });
    assert.equal(await ac(), "21", "the higher worn item floor uses the beast's Dexterity, plus the shield");

    await page.evaluate(({ state, fighter }) => {
      TabletopMode.applyState({});
      applyStateObject({ ...state, class: "fighter", subclass: fighter, offHand: "", __inventory: { version: 1, items: [] } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    }, { state, fighter: fighter.id });
    assert.equal(await ac(), "11");
    assert.equal(await page.evaluate(id => TabletopMode.startState(id).ok, fighter.id + "-f1"), true);
    assert.equal(await ac(), "16", "a non-Druid's custom state can grant a fixed AC floor");
    await page.evaluate(id => TabletopMode.endState(id), fighter.id + "-f1");
    assert.equal(await ac(), "11");
    assert.equal(await page.evaluate(id => {
      document.getElementById("auto-calculate-key-stats-toggle").checked = false;
      syncAutomaticKeyStatsMode();
      document.getElementById("ac-display").value = "20";
      TabletopMode.startState(id);
      return TabletopMode.getDruidEffectiveValue("ac-display");
    }, fighter.id + "-f1"), "20", "a lower state floor does not raise a higher manually entered AC");

    assert.deepEqual(await page.evaluate(subclass => {
      const shapeGrant = { state: "druid-wild-shape", grants: { wildShapeAc: { base: 13, ability: "wis" } } };
      const legacy = { ...subclass, features: [{ ...subclass.features[0], stateGrants: [shapeGrant] }] };
      return [
        UserContent.normalizeLibrary({ version: 1, subclasses: [legacy] })?.subclasses[0].features[0].stateGrants[0],
        ...[{ base: 0 }, { base: 13.5 }, { base: 13, ability: "invalid" }, { base: 13, wildShapeOnly: "true" }]
          .map(acMinimum => UserContent.normalizeGrants({ acMinimum }))
      ];
    }, druid), [{ state: "druid-wild-shape", grants: { wildShapeAc: { base: 13, ability: "wis" } } }, null, null, null, null]);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Custom AC minimum: editor, Wild Shape, gear, Mage Armor, autosave, JSON import, share and a Fighter's custom state passed.");
}

// 舊存檔的德魯伊狀態（5d：荒野形態改讀怪物資料庫，生物 ID 與條目 ID 沿用舊的 91 隻，不遷移）：
// 第 0 版到目前版本的已知形態（含清單外的北極熊與查不到資料的 key）、變形中的形態、野獸資源 beastUsed、裝備處置與跑團動作偏好，
// 在 autosave、JSON 匯入、分享連結三條路都照原值還原；查不到資料的 key 不丟掉。
// 5e（規劃 21.31）：自創野獸接進荒野形態（集群與非野獸不列、「自創」標籤、找不到時保留並標示、移除、分享、刪除作品）、
// 子職給予「荒野形態 CR 上限」（等級 ÷ N、清單放寬、已知形態視窗的上限來源、編輯視窗只有德魯伊子職出現）、
// 句子裡的骰子可以按、怪物資料「N 呎」空一格、操作後狀態列立刻更新、自創文字一律純文字。
async function checkCustomBeastsAndCrGrant(browser, baseUrl) {
  const wolf = {
    id: "user-creature-fenwolf1", name: "霧沼狼", self: "霧狼", size: "medium", type: "beast", alignment: "unaligned", cr: "1/2",
    ac: 13, initiative: 3, hp: { dice: "4d8+4" }, speed: { walk: 40, swim: 30 },
    abilities: { str: 13, dex: 16, con: 12, int: 3, wis: 12, cha: 7 }, skills: [{ skill: "察覺", bonus: 3 }], senses: { darkvision: 60 }, passivePerception: 13,
    languages: { understands: ["common"] },
    traits: [{ id: "e1", name: "群攻", std: "pack-tactics" }, { id: "e2", name: "霧中潛行", text: "在霧氣裡 30呎內也可以躲藏。" }],
    actions: [{ id: "e3", name: "咬擊", attack: { kind: "melee", bonus: 5, reach: 5 }, hit: [{ dice: "1d8+3", type: "piercing" }] }],
    entrySeq: 3
  };
  const xss = { ...wolf, id: "user-creature-xssbeast", name: "<b>霧</b>", self: "<i>霧",
    traits: [{ id: "e1", name: "<img src=x>", text: "<img src=x onerror=window.__druidXss=1>" }] };
  const notBeast = { ...wolf, id: "user-creature-notbeast", name: "霧魔", self: "霧魔", type: "monstrosity" };
  const flyer = { ...wolf, id: "user-creature-flyer001", name: "霧鷹", self: "霧鷹", cr: "1/4", speed: { walk: 10, fly: 60 } };
  const subclass = { id: "user-sc-moonlit1", class: "druid", name: "月影結社", shortName: "月影", featureSeq: 1,
    features: [{ n: 1, level: 3, name: "月影形態", text: "荒野形態可以變成更強的野獸。", grants: { wildShapeMaxCr: { divisor: 3, minimum: "1" } } }] };
  const library = { version: 1, feats: [], subclasses: [subclass], races: [], spells: [], items: [], backgrounds: [], classOptions: [], creatures: [wolf, xss, notBeast, flyer] };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.addInitScript(value => {
    try {
      if (!sessionStorage.getItem("druid5e-seeded")) {
        localStorage.setItem("dnd.userContentLibrary.v1", JSON.stringify(value));
        sessionStorage.setItem("druid5e-seeded", "1");
      }
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
      localStorage.setItem("dnd.diceSystemEnabled.v1", "true");
    } catch {}
  }, library);
  const goto = async () => {
    await gotoWorkspaceSheet(page, `${baseUrl}/index.html?analytics=owner`);
    await page.waitForFunction(() => Boolean(window.TabletopDruid && window.UserContent));
    await page.evaluate(() => document.getElementById("legal-close-btn")?.click());
  };
  await goto();
  const setup = level => page.evaluate(level => {
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: String(level), subclass: "land", "druid-land": "arid", race: "human",
      str: "10", dex: "12", con: "12", int: "10", wis: "16", cha: "10", hp: "40" });
    TabletopMode.applyState({});
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  }, level);
  await setup(4);

  // 清單：自創野獸照內建條件列進來（排在同 CR 最後、帶 user），不是野獸的不列；飛行照樣要 8 級。
  const listing = await page.evaluate(ids => {
    const forms = getDruidBeastForms();
    const keys = forms.map(form => form.key);
    const halfs = forms.filter(form => form.cr === "1/2").map(form => form.key);
    const flyer = forms.find(form => form.key === ids.flyer);
    return { normalized: ids.all.map(id => Boolean(UserContent.normalizeCreature(UserContent.getCreatures().find(item => item.id === id)))),
      wolf: forms.find(form => form.key === ids.wolf), lastHalf: halfs.at(-1), hasNotBeast: keys.includes(ids.notBeast),
      flyer4: isDruidBeastAllowed(flyer, 4), flyer8: isDruidBeastAllowed(flyer, 8) };
  }, { wolf: wolf.id, flyer: flyer.id, notBeast: notBeast.id, all: library.creatures.map(item => item.id) });
  assert.deepEqual(listing.normalized, [true, true, true, true], "fixture creatures are valid library items");
  assert.deepEqual(listing.wolf, { key: wolf.id, label: "霧沼狼", cr: "1/2", user: true }, "a custom beast joins the wild shape list");
  assert.equal(listing.lastHalf, xss.id, "custom beasts sort after the bestiary beasts of the same CR");
  assert.equal(listing.hasNotBeast, false, "custom creatures that are not beasts are not listed");
  assert.deepEqual([listing.flyer4, listing.flyer8], [false, true], "flying custom beasts still need level 8");

  // 變形視窗與已知形態：「自創」標籤；名稱與特性一律純文字。
  await page.evaluate(ids => {
    const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
    if (!run("known", { keys: ["wolf", ids.wolf, ids.xss] }).ok) throw new Error("known");
  }, { wolf: wolf.id, xss: xss.id });
  const overview = page.locator("#tabletop-druid-overview");
  await overview.getByRole("button", { name: "變形", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const wolfCard = dialog.locator(`.druid-form-card[data-beast="${wolf.id}"]`);
  await wolfCard.waitFor();
  assert.match(await wolfCard.innerText(), /霧沼狼[\s\S]*CR 1\/2・中型野獸[\s\S]*自創[\s\S]*AC 13[\s\S]*速度 40 呎、游泳 30 呎[\s\S]*黑暗視覺 60 呎[\s\S]*咬擊 \+5・1d8\+3 穿刺傷害[\s\S]*資料卡/u);
  assert.equal(await dialog.locator('.druid-form-card[data-beast="wolf"] .druid-tag--user').count(), 0, "bestiary beasts have no custom tag");
  const xssCard = dialog.locator(`.druid-form-card[data-beast="${xss.id}"]`);
  assert.equal(await xssCard.locator(".druid-form-card__name").innerText(), "<b>霧</b>", "custom names are plain text");
  assert.equal(await xssCard.locator("b, img").count(), 0);
  await wolfCard.getByRole("button", { name: "霧沼狼的資料卡" }).click();
  const cardDialog = page.locator(".app-dialog").last();
  await cardDialog.getByText("霧中潛行", { exact: false }).first().waitFor();
  await cardDialog.locator(".app-dialog__close").click();
  await page.locator(".app-dialog").nth(1).waitFor({ state: "detached" });
  assert.equal(await wolfCard.evaluate(card => card.classList.contains("is-selected")), false, "opening the data card does not select the form");
  await wolfCard.click();
  await dialog.getByRole("button", { name: "變成霧沼狼", exact: true }).click();
  await page.waitForFunction(id => TabletopMode.getDruidForm()?.key === id, wolf.id);
  await overview.locator(".druid-card__traits").waitFor();
  assert.match(await overview.innerText(), /霧沼狼\s*中型野獸・CR 1\/2[\s\S]*群攻：[\s\S]*霧中潛行：在霧氣裡 30呎內也可以躲藏。/u, "custom text keeps what the player typed");
  assert.equal(await overview.locator(".druid-tag--user").count(), 0, "the status card only writes the name");
  await page.evaluate(() => TabletopMode.setPanel("actions"));
  await page.locator("#tabletop-weapon-summary").getByText("霧沼狼的攻擊", { exact: true }).waitFor();
  await page.evaluate(id => { TabletopMode.commitDruidOperation("shape", { key: id, keepTemporaryHp: true }, TabletopMode.getDruidContext().token); TabletopMode.setPanel("overview"); }, xss.id);
  await page.waitForFunction(id => TabletopMode.getDruidForm()?.key === id, xss.id);
  await overview.locator(".druid-card__traits").waitFor();
  assert.equal(await overview.locator("h3").innerText().then(text => text.startsWith("<b>霧</b>")), true);
  assert.equal(await overview.locator("img, b").count(), 0, "custom traits are not parsed as HTML");
  assert.equal(await page.evaluate(() => window.__druidXss), undefined, "no script from custom text");

  // 分享：已知形態用到的自創野獸跟著帶。
  const shared = await page.evaluate(() => (UserContent.getShareState(collectShareState())?.creatures || []).map(item => item.id).sort());
  assert.deepEqual(shared, [wolf.id, xss.id].sort(), "share links carry the custom beasts the known forms use");

  // 找不到（別台裝置、作品不在了）：已知形態保留、不算數量；變身中數值照原形，狀態卡與狀態列標示；可以移除。
  await page.evaluate(ids => {
    TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, TabletopMode.getDruidContext().rules.maximum);
    if (!TabletopMode.commitDruidOperation("shape", { key: ids.wolf, keepTemporaryHp: true }, TabletopMode.getDruidContext().token).ok) throw new Error("reshape wolf");
    BestiaryCatalog.setUserCreatures(UserContent.getCreatures().filter(item => item.id !== ids.wolf && item.id !== ids.xss).map(UserContent.toCreatureCard));
    TabletopMode.refresh();
    TabletopDruid.render();
  }, { wolf: wolf.id, xss: xss.id });
  await overview.getByText("找不到的自創生物", { exact: true }).waitFor();
  const missing = await page.evaluate(() => ({ form: TabletopMode.getDruidForm(), key: TabletopMode.getDruidMissingFormKey(), known: TabletopMode.collectState().druid.knownForms,
    ac: document.getElementById("tabletop-ac").innerText, note: document.getElementById("tabletop-stat-effect-note").hidden }));
  assert.deepEqual([missing.form, missing.key, missing.known.includes(wolf.id), missing.note], [null, wolf.id, true, true], "a missing custom beast is kept and counts as the original form");
  assert.match(await overview.innerText(), /被刪除了，或不在這台裝置上/u);
  await page.evaluate(() => TabletopMode.setPanel("skills"));
  await page.locator("#tabletop-druid-skills strong").filter({ hasText: "找不到的自創生物" }).waitFor();
  assert.match(await page.locator("#tabletop-druid-skills").innerText(), /荒野形態・找不到的自創生物[\s\S]*解除形態/u);
  await page.evaluate(() => TabletopMode.setPanel("overview"));
  await overview.getByRole("button", { name: "更換形態", exact: true }).click();
  await dialog.getByRole("button", { name: "管理已知形態" }).click();
  const missingRows = dialog.locator(".druid-known-missing__row");
  await missingRows.first().waitFor();
  assert.match(await dialog.locator(".druid-known-missing").innerText(), /找不到的形態（不算進 6 種）[\s\S]*找不到的自創生物/u);
  // 兩隻都找不到：清單與「移除」接上作品 ID 的尾碼，分得出來。
  assert.deepEqual(await missingRows.locator("button").evaluateAll(list => list.map(button => button.getAttribute("aria-label"))),
    ["移除找不到的自創生物（fenwolf1）", "移除找不到的自創生物（xssbeast）"], "same-named missing forms are distinguishable");
  assert.match(await dialog.locator(".app-dialog__header .druid-known-count").innerText(), /^已選 1／6$/u, "missing forms do not count");
  await dialog.getByRole("button", { name: "移除找不到的自創生物（fenwolf1）" }).click();
  await missingRows.nth(1).waitFor({ state: "detached" });
  assert.match(await missingRows.first().innerText(), /^找不到的自創生物（xssbeast）\s*移除$/u, "the other row keeps its label");
  assert.deepEqual(await page.evaluate(() => { const druid = TabletopMode.collectState().druid; return [druid.knownForms.sort(), druid.formKey]; }),
    [["wolf", xss.id].sort(), ""], "removing a missing form also ends it without refunding");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await dialog.locator(".app-dialog__close").first().click().catch(() => {});

  // 刪除作品：比照異獸夥伴，從目前角色的已知形態拿掉（正變成它時一起解除）。
  await goto();
  await setup(4);
  await page.evaluate(async ids => {
    const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
    run("known", { keys: ["wolf", ids.wolf] });
    run("shape", { key: ids.wolf });
    if (!await saveAllFields()) throw new Error("無法儲存使用自創野獸的角色");
    void UserContent.openCreatureEditor(ids.wolf);
  }, { wolf: wolf.id });
  await page.getByRole("button", { name: "刪除這個生物" }).click();
  const confirm = page.locator(".app-dialog").last();
  await confirm.getByText(/荒野形態已知形態有「霧沼狼」。刪除後，已知形態會移除這隻生物；角色目前正變成它，也會一併解除/u).waitFor();
  await confirm.getByRole("button", { name: "刪除", exact: true }).click();
  const affected = page.getByRole("alertdialog", { name: "移除「霧沼狼」？", exact: true });
  await affected.getByRole("heading", { name: "受影響的角色", exact: true }).waitFor();
  await affected.getByRole("button", { name: "移除作品", exact: true }).click();
  await page.waitForFunction(id => !TabletopMode.collectState().druid.knownForms.includes(id), wolf.id);
  assert.equal(await page.evaluate(() => TabletopMode.collectState().druid.formKey), "", "deleting the creature ends the shape");

  // 子職給予「荒野形態 CR 上限」：德魯伊等級 ÷ 3（至少 1），和本身的上限取高；清單放寬、已知形態視窗寫出來源。
  const grants = await page.evaluate(() => [
    UserContent.normalizeGrants({ wildShapeMaxCr: { divisor: 5 } }), UserContent.normalizeGrants({ wildShapeMaxCr: { cr: "11" } }),
    UserContent.normalizeGrants({ wildShapeMaxCr: { cr: "2" } }), UserContent.grantItemText("wildShapeMaxCr", { wildShapeMaxCr: { divisor: 3, minimum: "1" } }, []),
    [3, 6, 9, 20].map(level => wildShapeCrOfGrant({ divisor: 3, minimum: "1" }, level))
  ]);
  assert.deepEqual(grants, [null, null, { wildShapeMaxCr: { cr: "2" } }, "荒野形態 CR 上限：德魯伊等級 ÷ 3（無條件捨去，至少 1）", [1, 2, 3, 6]]);
  await page.evaluate(() => {
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "9", subclass: "user-sc-moonlit1", race: "human", str: "10", dex: "12", con: "12", int: "10", wis: "16", cha: "10", hp: "60" });
    TabletopMode.applyState({});
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  });
  const cap = await page.evaluate(() => {
    const max = getDruidWildShapeMaxCr(9);
    const forms = getDruidBeastForms();
    const polar = forms.find(form => form.key === "polar_bear");
    return { maxCr: max.maxCr, base: max.base, label: max.sources[0]?.label, at6: getDruidWildShapeMaxCr(6).maxCr, crs: [...new Set(forms.map(form => form.cr))],
      polar9: isDruidBeastAllowed(polar, 9), swarm: forms.some(form => BestiaryCatalog.getRowForTabletop(form.key).swarm) };
  });
  assert.deepEqual(cap, { maxCr: 3, base: 1, label: "月影形態（子職）", at6: 2, crs: ["0", "1/8", "1/4", "1/2", "1", "2", "3"], polar9: true, swarm: false }, "the grant raises the cap and the list follows it");
  await overview.getByRole("button", { name: /^已知形態/u }).click();
  assert.match(await dialog.locator(".druid-known__cap").innerText(), /^CR 上限 3（月影形態（子職）：德魯伊等級 ÷ 3（無條件捨去，至少 1））・可以飛行（8 級起）$/u);
  await dialog.getByRole("checkbox", { name: "已知形態：北極熊", exact: true }).check();
  await dialog.getByRole("button", { name: "儲存已知形態" }).click();
  await page.waitForFunction(() => TabletopMode.collectState().druid.knownForms.includes("polar_bear"));
  assert.equal(await page.evaluate(() => TabletopMode.commitDruidOperation("shape", { key: "polar_bear" }, TabletopMode.getDruidContext().token).ok), true, "a CR 2 beast is allowed at level 9");
  // 換回大地結社：北極熊照 5d 算清單外（保留、不顯示），目前形態當原形。
  const landState = await page.evaluate(() => {
    document.getElementById("subclass").value = "land";
    document.getElementById("subclass").dispatchEvent(new Event("change", { bubbles: true }));
    return { known: TabletopMode.collectState().druid.knownForms, form: TabletopMode.getDruidForm(), cap: getDruidWildShapeMaxCr(9).maxCr };
  });
  assert.deepEqual([landState.known.includes("polar_bear"), landState.form, landState.cap], [true, null, 1], "without the grant the CR 2 form is kept but hidden");

  // 怪物資料的文字：「N 呎」空一格（產生的句子與內容檔的句子），玩家打的字照原樣。
  const spacing = await page.evaluate(id => {
    const wolfCard = BestiaryCatalog.renderCard("wolf").replace(/<[^>]+>/g, "");
    const custom = BestiaryCatalog.renderCard(id).replace(/<[^>]+>/g, "");
    return [wolfCard.includes("觸及 5 呎"), wolfCard.includes("黑暗視覺 60 呎"), wolfCard.includes("某生物 5 呎內"), /\d呎/u.test(wolfCard), custom.includes("30呎內")];
  }, flyer.id);
  assert.deepEqual(spacing, [true, true, true, false, true], "bestiary distances read as 「N 呎」; typed text stays");

  // 句子裡的骰子：巨海馬頂撞的衝鋒傷害在說明裡可以按，不另放按鈕；操作後狀態列與攻擊卡立刻換成新形態。
  const immediate = await page.evaluate(() => {
    applyStateObject({ __autoCalculatedChecks: true, class: "druid", level: "8", subclass: "land", "druid-land": "arid", race: "human", str: "10", dex: "12", con: "12", int: "10", wis: "16", cha: "10", hp: "60" });
    TabletopMode.applyState({});
    TabletopMode.setMode("tabletop");
    const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
    run("known", { keys: ["wolf", "giant_seahorse"] });
    TabletopMode.setPanel("skills");
    run("shape", { key: "wolf" });
    const first = document.getElementById("tabletop-druid-skills").innerText;
    run("shape", { key: "giant_seahorse", keepTemporaryHp: true });
    return [first.includes("狼"), document.getElementById("tabletop-druid-skills").innerText.includes("巨海馬")];
  });
  assert.deepEqual(immediate, [true, true], "the strip updates right after the operation");
  await page.evaluate(() => TabletopMode.setPanel("actions"));
  const ram = page.locator('#tabletop-weapon-summary .druid-beast-attack-card[data-beast-action="ram"], #tabletop-weapon-summary .druid-beast-attack-card').first();
  await page.locator("#tabletop-weapon-summary").getByText("巨海馬的攻擊", { exact: true }).waitFor();
  assert.match(await ram.innerText(), /至少 20 呎，改為2d8\+2 鈍擊傷害。/u, "the charge damage sits in the sentence");
  assert.equal(await ram.locator(".tabletop-dice-expression").count(), 1);
  assert.equal(await page.locator("#tabletop-weapon-summary").getByText(/說明中的傷害|條件成立時/u).count(), 0, "no second button for the same dice");
  await page.evaluate(() => { window.__druidRolls5e = []; addEventListener("diceroll", event => window.__druidRolls5e.push(event.detail.label)); });
  await ram.locator(".tabletop-dice-expression").click();
  assert.deepEqual(await page.evaluate(() => window.__druidRolls5e), ["巨海馬頂撞：2d8+2 鈍擊傷害"]);
  // 野獸動作的按鈕：名稱是動作名稱，來源小字是形態名稱；附贈不再列「解除荒野形態」。
  await page.click("#tabletop-action-tab-bonus");
  const dash = page.locator('#tabletop-action-panel-bonus [data-action-option-key="druid-beast-giant_seahorse-dash"]');
  assert.match(await dash.innerText(), /^泡泡衝刺\s*巨海馬$/u);
  assert.equal(await page.locator('#tabletop-action-panel-bonus [data-action-option-key="druid-end-wild-shape"]').count(), 0);
  // 編輯視窗：「荒野形態 CR 上限」只在德魯伊的自訂子職出現。
  await page.evaluate(() => { TabletopMode.setMode("sheet"); void UserContent.openSubclassEditor(); });
  const editor = page.locator(".app-dialog").last();
  const menu = await openSubclassGrantMenu(editor);
  await menu.waitFor();
  const optionHidden = () => menu.evaluate(select => select.querySelector('option[value="wildShapeMaxCr"]').hidden);
  const classSelect = editor.locator("#user-sc-class");
  await classSelect.selectOption("fighter");
  assert.equal(await optionHidden(), true, "fighter subclasses do not offer the wild shape cap");
  await classSelect.selectOption("druid");
  assert.equal(await optionHidden(), false, "druid subclasses offer the wild shape cap");
  await menu.selectOption("wildShapeMaxCr");
  const grantRow = editor.locator('.user-content-grant[data-grant="wildShapeMaxCr"]');
  assert.match(await grantRow.innerText(), /荒野形態 CR 上限[\s\S]*德魯伊等級 ÷ 3[\s\S]*無條件捨去/u);

  assert.deepEqual(errors, [], "custom beast runtime errors");
  await context.close();
  console.log("Wild shape 5e: custom beasts, missing forms, sharing, deletion, CR grant, inline dice, distance spacing and immediate strips passed.");
}

// 只借用公開蜘蛛的動作，測試包切換、複數類型，以及最長生物 ID 和合成用量。
async function checkPackForms(page, featureId) {
  await page.evaluate(featureId => {
    const mode = TabletopMode;
    const original = window.privateBestiaryData;
    const id = "mm_" + "x".repeat(97);
    const meta = { id, name: "星雲蛛", nameEn: "Test Spider", type: ["beast", "celestial"] };
    const pack = {
      rows: [{ ...BestiaryCatalog.getRow("giant_spider"), ...meta }],
      creatures: { [id]: { ...BestiaryCatalog.get("giant_spider"), ...meta, source: "mm", self: meta.name } }
    };
    const state = () => mode.collectState();
    const run = (op, options) => mode.commitDruidOperation(op, options, mode.getDruidContext().token);
    const listed = () => getDruidBeastForms().some(form => form.key === id);
    const check = (value, message) => { if (!value) throw new Error(message); };
    function restore(data) {
      const saved = JSON.parse(JSON.stringify(data));
      validateCharacterState(saved);
      mode.applyState(saved);
    }
    const before = state();
    try {
      mode.applyState({ druid: { beastUsed: ["octopus:ink"] } });
      check(!listed(), "測試包未載入時不能選用");
      window.privateBestiaryData = pack;
      check(listed() && !BestiaryCatalog.get(id), "同一 CR 上限下，補包後只更新跑團清單");
      check(run("known", { keys: [id] }).ok && run("shape", { key: id }).ok && run("beast-use", { actionId: "web" }).ok, "荒野形態套用及用量");
      const wild = state();
      check(wild.druid.beastUsed.includes(id + ":web") && mode.getDruidFormName(id) === meta.name, "長 ID 合成用量及名稱");
      const attacks = document.createElement("div");
      TabletopDruid.renderBeastWeapons(attacks, () => null, () => null);
      const damage = attacks.querySelectorAll(".druid-beast-attack-card .tabletop-inline-roll")[1];
      check(damage?.getAttribute("aria-label").includes(meta.name), "攻擊卡的按鈕要能辨認形態");
      damage.click();
      const last = JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0];
      check(last.label === "形態：" + damage.textContent, "擲骰紀錄不保留私人形態名稱或動作名");
      window.privateBestiaryData = null;
      restore(wild);
      check(!listed() && !mode.getDruidForm() && !mode.getCastingBlocker().blocked
        && mode.getDruidMissingFormKey() === id && mode.getDruidMissingForms()[0]?.key === id, "缺包的荒野形態暫停且可解除");
      check(!run("shape", { key: id }).ok && state().druid.beastUsed.includes(id + ":web")
        && mode.getDruidContext().remaining === 2, "缺包時不消耗荒野形態");
      check(run("forget", { key: id }).ok && !state().druid.formKey && state().druid.beastUsed.includes("octopus:ink"), "移除缺包形態不重置其他用量");
      window.privateBestiaryData = pack;
      restore(wild);
      check(mode.getDruidForm()?.key === id && state().druid.beastUsed.includes(id + ":web") && run("end").ok, "補包後還原荒野形態");

      const spell = "spell-polymorph";
      check(mode.startState(spell, { form: id, by: "self" }).ok, "變形術套用");
      const polymorph = state();
      check(mode.getCastingBlocker().blocked && polymorph.concentrationSpellId === "polymorph", "變形術限制與專注");
      window.privateBestiaryData = null;
      restore(polymorph);
      check(mode.getActiveStateRecord(spell)?.form === id && !mode.getCastingBlocker().blocked
        && state().temporaryHp === polymorph.temporaryHp && state().concentrationSpellId === "polymorph", "缺包時保留變形術紀錄、專注與臨時 HP，不阻擋施法");
      check(mode.endState(spell).ok && !state().temporaryHp && !state().concentrationSpellId, "缺包時解除變形術");
      window.privateBestiaryData = pack;
      restore(polymorph);
      check(mode.getCastingBlocker().blocked && mode.endState(spell).ok, "補包後還原變形術");

      const equipment = { main: "merge", off: "merge", armor: "merge", other: "merge" };
      const transform = () => mode.commitTransformation(featureId, { formId: id, equipment });
      check(mode.setTransformationKnown(featureId, [id]).ok && transform().ok && mode.setTransformationActionUsed("web", true).ok, "自創變身可選第二種生物類型");
      const custom = state();
      check(!JSON.stringify(collectShareState()).includes(id), "分享略過自創變身的私人形態與用量");
      window.privateBestiaryData = null;
      restore(custom);
      check(!mode.getShapeForm() && !mode.getCastingBlocker().blocked && !transform().ok && mode.getBuiltInResourceSpent(featureId + "-r") === 1
        && mode.getActiveTransformation()?.formId === id && mode.isTransformationActionUsed("web"), "缺包時保留自創變身和用量，不再扣資源");
      check(mode.endTransformation(featureId).ok && mode.setTransformationKnown(featureId, []).ok, "缺包時解除與移除自創變身");
      window.privateBestiaryData = pack;
      restore(custom);
      check(mode.getShapeForm()?.key === id && mode.isTransformationActionUsed("web") && mode.endTransformation(featureId).ok, "補包後還原自創變身");
    } finally {
      window.privateBestiaryData = original;
      mode.applyState(before);
    }
  }, featureId);
}

async function checkTransformations(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, `${baseUrl}/index.html?analytics=owner`);
    await page.evaluate(() => document.getElementById("legal-close-btn")?.click());
    const featureId = "user-sc-celest01-f1";
    await page.evaluate(async () => {
      const feature = { n: 1, level: 3, name: "天界化身", text: "變成已知的天界生物。",
        resource: { label: "化身次數", uses: { kind: "fixed", count: 2 }, recover: { short: 0 } },
        transformation: { types: ["celestial"], maxCr: "2", known: 4, flight: true, mode: "bonus",
          hours: 1, tempHp: 5, casting: false, spend: true } };
      const subclass = { id: "user-sc-celest01", class: "druid", name: "星界結社", shortName: "星界", featureSeq: 1, features: [feature] };
      const ring = { id: "user-item-celest01", kind: "wondrous", name: "天界戒指", rarity: "rare", use: "worn", attunement: true,
        transformationCr: { target: "user-sc-celest01-f1", maxCr: "4" } };
      const all = { ...ring, id: "user-item-celest02", name: "原型戒指", transformationCr: { target: "all", maxCr: "2" } };
      const testName = features => UserContent.normalizeLibrary({ ...UserContent.getExportState(), subclasses: [{ ...subclass, features }] });
      if (testName([{ ...feature, name: "荒野形態" }])) throw new Error("接受了內建名稱");
      if (!testName([{ n: 1, level: 3, name: "荒野形態", text: "自訂說明。" }])) {
        throw new Error("拒絕了舊的純文字能力");
      }
      const library = { ...UserContent.getExportState(), subclasses: [subclass], items: [ring, all] };
      const local = { ...library, subclasses: [{ ...subclass, features: [{ ...feature, text: "原本的裝置房規。" }] }] };
      const merge = UserContent.planMerge(local, library);
      const importedSubclass = merge.renamed?.find(entry => entry.kind === "subclasses" && entry.sourceId === subclass.id);
      const importedRing = merge.renamed?.find(entry => entry.kind === "items" && entry.sourceId === ring.id);
      if (!merge.ok || !importedSubclass || !importedRing
          || merge.library.items.find(item => item.id === importedRing.id)?.transformationCr.target !== importedSubclass.id + "-f1"
          || merge.library.items.find(item => item.id === ring.id)?.transformationCr.target !== ring.transformationCr.target) {
        throw new Error("撞號匯入未將新戒指和原戒指分別指向各自的變身能力");
      }
      const repeated = UserContent.planMerge(merge.library, library);
      if (!repeated.ok || repeated.added.length) throw new Error("重複匯入建立了多餘的變身能力或戒指");
      if (!(await UserContent.replaceLibrary(library)).ok) throw new Error("測試房規無法儲存");
      applyStateObject({ class: "druid", level: "8", subclass: subclass.id, race: "human", hp: "40",
        str: "10", dex: "12", con: "12", int: "10", wis: "16", cha: "10",
        __inventory: { version: 1, items: [
          { uid: "celest-ring", quantity: 1, worn: true, attuned: true, magic: { id: ring.id } },
          { uid: "all-ring", quantity: 1, worn: true, attuned: true, magic: { id: all.id } }
        ] } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    });

    const card = page.locator("#tabletop-transformation-overview").locator(".tabletop-effect-card").filter({ hasText: "天界化身" });
    await checkFormActionArea(card, "變身", { disabled: true });
    assert.match(await card.locator(".tabletop-action-main").innerText(), /新增已知形態/u);
    await card.getByRole("button", { name: "已知形態 0／4" }).click();
    const knownCount = page.getByRole("dialog", { name: "天界化身・已知形態", exact: true }).locator(".app-dialog__header .dialog-header-note");
    assert.equal(await knownCount.innerText(), "已選 0／4");
    await page.getByRole("button", { name: "新增形態", exact: true }).click();
    const picker = page.getByRole("dialog").last();
    assert.equal(await picker.getByRole("button", { name: "選擇狼", exact: true }).count(), 0);
    assert.equal(await picker.getByRole("button", { name: "選擇獨角獸", exact: true }).count(), 0);
    await picker.getByRole("button", { name: "選擇羽蛇", exact: true }).click();
    assert.equal(await knownCount.innerText(), "已選 1／4");
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await card.getByRole("button", { name: "變身", exact: true }).click();
    await page.getByRole("button", { name: "選擇羽蛇", exact: true }).click();
    const shape = page.getByRole("dialog", { name: "變成羽蛇" });
    await shape.getByRole("button", { name: "變身", exact: true }).click();
    await shape.getByText(/超過目前 CR 上限/u).waitFor();
    await shape.getByLabel("其他物品").selectOption("wear");
    await shape.getByRole("button", { name: "變身", exact: true }).click();
    await card.getByText("羽蛇", { exact: true }).waitFor();
    await checkEndButton(card, "解除形態");
    assert.match(await card.locator(".tabletop-action-secondary").innerText(), /消耗化身次數 1 次/u);
    assert.deepEqual(await page.evaluate(id => [
      TabletopMode.getShapeForm()?.key, TabletopMode.getBuiltInResourceSpent(id + "-r"),
      TabletopMode.getCastingBlocker().id, getDruidWildShapeMaxCr(8).maxCr
    ], featureId), ["couatl", 1, featureId, 2]);
    assert.deepEqual(await page.evaluate(() => getTabletopAttackAbilityModifiers()), await page.evaluate(() => {
      const { str, dex } = TabletopMode.getShapeForm().abilities;
      return { strModifier: calculateAbilityModifier(str), dexModifier: calculateAbilityModifier(dex) };
    }), "held weapons use the active form's physical abilities");

    await page.evaluate(async () => {
      Inventory.setWorn("celest-ring", false);
      if (!await saveAllFields()) throw new Error("角色無法存檔");
    });
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getShapeForm()?.key, Inventory.entries().find(item => item.uid === "celest-ring")?.worn]), ["couatl", undefined]);
    await reloadAsOwner(page);
    await page.waitForFunction(() => TabletopMode.getShapeForm()?.key === "couatl");
    const state = await page.evaluate(() => ({ character: collectStateObject(), shared: collectShareState() }));
    assert.equal(state.character.transformations.active.formId, "couatl");
    assert.equal(state.shared.transformations.active, undefined);
    assert.deepEqual(state.shared.transformations.known[featureId], ["couatl"]);
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    const json = await exportRoleJson(page);
    const fresh = await browser.newPage();
    try {
      await gotoWorkspaceSheet(fresh, `${baseUrl}/index.html?analytics=owner`);
      await fresh.evaluate(() => document.getElementById("legal-close-btn")?.click());
      await importRoleJson(fresh, { name: "celestial.json", mimeType: "application/json", buffer: Buffer.from(json) });
      await fresh.waitForFunction(() => TabletopMode.getShapeForm()?.key === "couatl");
      assert.deepEqual(await fresh.evaluate(id => [
        TabletopMode.getBuiltInResourceSpent(id + "-r"), Boolean(Inventory.entries().find(item => item.uid === "celest-ring")?.worn)
      ], featureId), [1, false]);
    } finally {
      await fresh.close();
    }
    await page.evaluate(id => TabletopMode.endTransformation(id), featureId);
    assert.equal(await page.evaluate(id => TabletopMode.commitTransformation(id, {
      formId: "couatl", equipment: { armor: "merge", main: "merge", off: "merge", other: "wear" }
    }).ok, featureId), false);
    assert.equal(await page.evaluate(id => TabletopMode.getBuiltInResourceSpent(id + "-r"), featureId), 1);

    await page.evaluate(() => {
      const context = TabletopMode.getDruidContext();
      if (!TabletopMode.commitDruidOperation("known", { keys: ["polar_bear"] }, context.token).ok) {
        throw new Error("全部變身戒指未提高荒野形態的上限");
      }
      if (!TabletopMode.commitDruidOperation("shape", { key: "polar_bear", equipment: { other: "wear" } }).ok) {
        throw new Error("荒野形態未使用戒指選到北極熊");
      }
      Inventory.setWorn("all-ring", false);
      const snapshot = TabletopMode.collectState();
      TabletopMode.applyState(snapshot);
    });
    assert.equal(await page.evaluate(() => TabletopMode.getDruidForm()?.key), "polar_bear");

    await checkPackForms(page, featureId);
    await page.evaluate(() => { void UserClassEditor.open(); });
    const author = page.getByRole("dialog");
    await page.locator("#user-cl-name").fill("星旅者");
    await author.getByRole("group", { name: "關鍵屬性（至少選一項）", exact: true }).getByLabel("感知", { exact: true }).check();
    for (const ability of ["感知", "敏捷"]) await author.getByRole("group", { name: "豁免熟練" }).getByLabel(ability, { exact: true }).check();
    for (const skill of ["察覺", "求生", "運動"]) await author.getByLabel(skill, { exact: true }).check();
    await author.getByRole("button", { name: "＋新增能力", exact: true }).click();
    await page.locator("#user-cl-feature-1-name").fill("荒野形態");
    await page.locator("#user-cl-feature-1-text").fill("變成已知的天界生物。");
    const fold = author.locator(".user-editor-fold > summary").filter({ hasText: "變身能力" });
    await fold.click();
    const editor = author.locator(".user-editor-fold[open]").getByRole("group", { name: "變身能力", exact: true });
    await editor.getByLabel("設定為變身能力（使用能力名稱）").check();
    await editor.getByLabel("天界生物", { exact: true }).check();
    await fold.click();
    assert.match(await fold.innerText(), /1 種生物類型，最高 CR 2/u);
    await author.getByRole("button", { name: "儲存職業", exact: true }).click();
    await author.getByText(/請為自創變身填寫名稱/u).waitFor();
    await page.locator("#user-cl-feature-1-name").fill("星火變身");
    await author.getByRole("button", { name: "儲存職業", exact: true }).click();
    await page.waitForFunction(() => UserContent.getClasses().some(record => record.features.some(feature =>
      feature.name === "星火變身" && feature.transformation?.types.includes("celestial"))));
    assert.deepEqual(errors, []);
    console.log("Transformations: class editor, naming, celestial picker, targeted and all-form item caps, equipment, resource spending, reload, JSON, sharing and Wild Shape passed.");
  } finally {
    await page.close();
  }
}

async function checkLegacyDruidSaves(browser, baseUrl) {
  const hiddenKeys = ["official:action:druid-beast-giant_spider-web", "official:bonus:druid-beast-giant_spider-web"];
  const druid = { knownForms: ["wolf", "giant_spider", "polar_bear", "lost_beast_5d"], formKey: "giant_spider",
    equipment: { armor: "merge", main: "drop", off: "merge", other: "wear" }, acOverride: null, companion: false,
    beastUsed: ["giant_spider:web", "octopus:ink", "lost_beast_5d:bite"] };
  const base = { class: "druid", level: "8", race: "human", background: "soldier", druid };
  const preferences = { version: 1, customActions: [], hiddenKeys, notes: "" };
  const openPage = async (hash = "") => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    return { context, page, errors, goto: async () => {
      await gotoWorkspaceSheet(page, `${baseUrl}/index.html?analytics=owner${hash}`);
      await page.waitForFunction(() => Boolean(window.TabletopDruid && window.TabletopMode));
    } };
  };
  const readDruid = page => page.evaluate(() => {
    const options = ["action", "bonus", "reaction"].flatMap(mode => TabletopDruid.getActionOptions(mode));
    return { druid: TabletopMode.collectState().druid, form: TabletopMode.getDruidForm()?.key || null,
      web: options.find(option => option.key === "druid-beast-giant_spider-web")?.preferenceKey || null,
      hidden: [...TabletopMode.getTabletopActionPreferences().hiddenKeys] };
  });

  // 每一版的轉換都不動德魯伊狀態（ID 不用換）。
  {
    const { context, page, goto } = await openPage();
    await goto();
    const migrated = await page.evaluate(data => Array.from({ length: CHARACTER_STATE_VERSION + 1 }, (_, version) =>
      JSON.stringify(migrateCharacterState(validateCharacterState(version ? { ...data, __saveVersion: version } : data)).druid)), base);
    assert.deepEqual(migrated, migrated.map(() => JSON.stringify(druid)), "every save version keeps the druid state as is");
    await context.close();
  }

  const current = await (async () => {
    const { context, page, goto } = await openPage();
    await goto();
    const version = await page.evaluate(() => CHARACTER_STATE_VERSION);
    await context.close();
    return version;
  })();
  for (const version of [0, current]) {
    const saved = version ? { ...base, __saveVersion: version } : base;
    // autosave：裝置上的存檔與跑團動作偏好（偏好不進 autosave，是裝置的一格）。
    {
      const { context, page, errors, goto } = await openPage();
      await page.addInitScript(([state, prefs]) => {
        if (sessionStorage.getItem("druid-legacy-seeded")) return;
        localStorage.setItem("dndchar_autosave_v1", JSON.stringify(state));
        localStorage.setItem("dnd.tabletopActionPreferences.v1", JSON.stringify(prefs));
        sessionStorage.setItem("druid-legacy-seeded", "1");
      }, [saved, preferences]);
      await goto();
      await page.waitForFunction(() => document.getElementById("class").value === "druid" && TabletopMode.getDruidForm()?.key === "giant_spider");
      const restored = await readDruid(page);
      assert.deepEqual(restored.druid, druid, `version ${version} autosave restores the druid state, keeping unknown keys`);
      assert.equal(restored.form, "giant_spider", `version ${version} autosave keeps the current form`);
      assert.ok(restored.web && restored.hidden.includes(restored.web), `version ${version} autosave keeps the hidden beast action`);
      assert.deepEqual(errors, [], "autosave restore runtime errors");
      await context.close();
    }
    // JSON 匯入：整份檔案（跑團動作偏好放在 __tabletopActionPreferences）。
    {
      const { context, page, errors, goto } = await openPage();
      await goto();
      const file = { ...saved, __tabletopActionPreferences: preferences };
      await importRoleJson(page, { name: `druid-v${version}.json`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
      await page.waitForFunction(() => document.getElementById("class").value === "druid" && TabletopMode.getDruidForm()?.key === "giant_spider" && !autosaveRestoreBlocked);
      const restored = await readDruid(page);
      assert.deepEqual(restored.druid, druid, `version ${version} JSON import restores the druid state, keeping unknown keys`);
      assert.ok(restored.web && restored.hidden.includes(restored.web), `version ${version} JSON import keeps the hidden beast action`);
      const exported = JSON.parse(await exportRoleJson(page)).character.state.druid;
      assert.deepEqual(exported, druid, `version ${version} JSON import exports the same druid state`);
      assert.deepEqual(errors, [], "JSON import runtime errors");
      await context.close();
    }
    // 分享連結：只帶已知形態（目前形態、beastUsed 照原本的規則不分享）與動作偏好。
    {
      const builder = await openPage();
      await builder.goto();
      const hash = await builder.page.evaluate(([state, prefs]) => encodeStateToHash({ ...state, druid: { knownForms: [...state.druid.knownForms] },
        __tabletopActionPreferences: prefs, __shareStateVersion: 1 }), [saved, preferences]);
      await builder.context.close();
      const { context, page, errors, goto } = await openPage(hash);
      await goto();
      await page.waitForFunction(() => window.SHARE_MODE === true && document.getElementById("class").value === "druid");
      const restored = await readDruid(page);
      assert.deepEqual(restored.druid.knownForms, druid.knownForms, `version ${version} share link restores known forms, keeping unknown keys`);
      assert.deepEqual([restored.druid.formKey, restored.druid.beastUsed], ["", []], "share links keep omitting the live form");
      assert.deepEqual(restored.hidden, hiddenKeys, `version ${version} share link keeps the beast action preferences`);
      assert.deepEqual(errors, [], "share restore runtime errors");
      await context.close();
    }
  }
}

async function main() {
  const root = __dirname;
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.setHeader("Content-Type", { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" }[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    if (process.argv.includes("--transformations-only")) {
      await checkTransformations(browser, `http://127.0.0.1:${server.address().port}`);
      return;
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    await page.addInitScript(() => { try { if (localStorage.getItem("dnd.diceSystemEnabled.v1") === null) localStorage.setItem("dnd.diceSystemEnabled.v1", "false"); } catch {} });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(page, `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`);
    await page.waitForFunction(() => Boolean(window.TabletopDruid));
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    await page.selectOption("#class", "druid");
    await page.selectOption("#level", "8");
    await page.selectOption("#race", "human");
    await page.selectOption("#background", "soldier");
    await page.selectOption("#druid-land", "arid");
    await page.evaluate(() => {
      for (const [id, value] of Object.entries({ str: "8", dex: "14", con: "14", int: "12", wis: "18", cha: "10", hp: "40" })) {
        const input = document.getElementById(id); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      fillSkills();
      TabletopMode.applyState({});
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    });
    const checks = await page.evaluate(() => {
      let checks = 0;
      const check = (value, message) => { if (!value) throw new Error(message); checks++; };
      const state = () => TabletopMode.collectState();
      const c = () => TabletopMode.getDruidContext();
      const run = (op, data) => TabletopMode.commitDruidOperation(op, data, c().token);
      const slot = level => c().slots.find(group => group.level === level)?.controls.find(control => !control.checked && !control.disabled)?.id;
      // 公開建置也要測到可游泳的私人野獸，保留目前包的其他形態一起核對。
      const swimmer = { id: "mm_test_swimmer", name: "測試漣漪蛙", nameEn: "Test Ripple Frog" };
      const pack = window.privateBestiaryData;
      const frog = BestiaryCatalog.get("frog");
      window.privateBestiaryData = {
        rows: [...(pack?.rows || []), { ...BestiaryCatalog.getRow("frog"), ...swimmer }],
        creatures: { ...pack?.creatures, [swimmer.id]: { ...frog, ...swimmer, source: "mm", self: swimmer.name, speed: { ...frog.speed, swim: 35 } } }
      };
      const DruidBeastForms = getDruidBeastForms();
      const beastView = key => BestiaryCatalog.getTabletopViewForPlay(key);
      const srdIds = new Set(BestiaryCatalog.list({ includeUser: false }).map(row => row.id));
      check(DruidBeastForms.filter(form => srdIds.has(form.key)).length === 64, "64 SRD wild shape forms");
      check(DruidBeastForms.some(form => form.key === swimmer.id && form.label === swimmer.name && form.cr === "0")
        && beastView(swimmer.id)?.speeds.游泳 === 35 && !BestiaryCatalog.get(swimmer.id), "private swimmer in tabletop forms only");
      for (const item of DruidBeastForms) {
        const beast = beastView(item.key);
        check(Boolean(beast), `${item.key}: missing metadata`);
        check(Object.keys(beast.abilities).length === 6, `${item.key}: abilities`);
        check(Object.keys(beast.speeds).length > 0, `${item.key}: speeds`);
        for (const action of beast.actions) for (const damage of action.damage || []) {
          check(damage.expression ? DiceRoller.canRollExpression(damage.expression) : Number.isFinite(damage.fixed), `${item.key}: invalid damage`);
        }
      }
      check(!isDruidBeastAllowed(DruidBeastForms.find(f => f.key === "owl"), 7), "flight below 8");
      check(isDruidBeastAllowed(DruidBeastForms.find(f => f.key === "owl"), 8), "flight at 8");
      check(!isDruidBeastAllowed(DruidBeastForms.find(f => f.key === "brown_bear"), 4), "CR limit");
      for (const key of ["frog", "giant_fire_beetle", "giant_venomous_snake", "giant_seahorse"]) check(DruidBeastForms.some(f => f.key === key), `${key} is a wild shape form`);
      check(!isDruidBeastAllowed(DruidBeastForms.find(f => f.key === "giant_seahorse"), 2) && isDruidBeastAllowed(DruidBeastForms.find(f => f.key === "giant_seahorse"), 4), "giant seahorse CR 1/2");
      const seahorse = beastView("giant_seahorse");
      check(seahorse.actions.find(a => a.id === "dash")?.mode === "bonus" && seahorse.conditionalDamage[0]?.expression === "2d8+2", "giant seahorse bonus dash and charge damage");
      check(beastView("goat").saves?.str === 2 && JSON.stringify(beastView("badger").speeds) === JSON.stringify({ 步行: 20, 挖掘: 5 }), "beast saves and burrow speed");
      check(!DruidBeastForms.some(f => f.key === "tyrannosaurus_rex") && beastView("tyrannosaurus_rex")?.actions.length === 3, "CR 2+ beasts are reference-only");
      check(!DruidBeastForms.some(f => f.key.startsWith("swarm_of_")) && beastView("swarm_of_rats"), "swarms are never wild shape forms");
      // 衝鋒（句子裡的骰子記號）與吞下的持續傷害照舊有按鈕。
      check(beastView("boar").actions[0].conditional?.[0]?.expression === "1d6" && beastView("giant_frog").actions.find(a => a.id === "swallow")?.damage?.[0]?.expression === "2d4", "charge and swallow dice from the bestiary text");
      check(BestiaryCatalog.getTabletopView("otherworldly_steed") === null && BestiaryCatalog.has("otherworldly_steed"), "variable steed has no tabletop stats");
      check(run("known", { keys: ["wolf", "rat", "spider", "riding_horse", "giant_spider", "owl"] }).ok, "save known forms");
      const originalStr = document.getElementById("str").value;
      TabletopMode.setConcentrationSpellId("entangle");
      check(run("shape", { key: "wolf" }).ok, "shape");
      check(c().remaining === 2 && state().temporaryHp === 8, "wild shape cost and temp HP");
      check(state().concentrationSpellId === "entangle", "shape preserves concentration");
      check(document.getElementById("str").value === originalStr && document.getElementById("hp").value === "40", "canonical HP and scores unchanged");
      check(TabletopMode.getDruidEffectiveValue("str-mod") === "+2", "wolf strength");
      check(TabletopMode.getDruidEffectiveValue("skill-察覺", "4") === "+5", "higher beast perception");
      check(TabletopMode.getDruidEffectiveValue("skill-隱匿", "8") === "+8", "retained expertise");
      check(TabletopMode.getDruidEffectiveValue("save-con", "5") === "+4", "constitution save uses beast constitution and character proficiency");
      check(TabletopMode.getDruidEffectiveValue("save-wis", "7") === "+7", "mental save retained");
      check(TabletopMode.getDruidEffectiveValue("ac-display") === "12", "wolf AC");
      check(!run("companion", { method: "wild" }).ok && c().remaining === 2, "companion blocked while shaped");
      check(TabletopMode.getSpellCastOptions({ spellId: "cure-wounds" }).methods.length === 0, "spell slots blocked while shaped");
      check(run("aid").ok && c().remaining === 1 && state().druid.formKey === "wolf", "aid shares pool without changing shape");
      check(run("shape", { key: "rat", keepTemporaryHp: true }).ok && c().remaining === 0, "reshaping costs a use");
      check(state().temporaryHp === 8, "temp HP does not stack");
      check(!run("shape", { key: "wolf" }).ok && state().druid.formKey === "rat", "exhausted pool does not end form");
      const beforeInvalid = JSON.stringify(state());
      check(!run("resurge-shape", { slotId: "invalid" }).ok && JSON.stringify(state()) === beforeInvalid, "failed conversion is atomic");
      check(run("resurge-shape", { slotId: slot(2) }).ok && c().remaining === 1, "slot to wild shape");
      check(!run("resurge-shape", { slotId: slot(1) }).ok, "conversion requires exactly zero uses");
      check(run("end").ok && c().remaining === 1, "end without refund");
      check(run("companion", { method: "slot", slotId: slot(3) }).ok && c().remaining === 1 && state().druid.companion, "companion slot payment");
      const levelOne = slot(1);
      document.getElementById(levelOne).checked = true;
      check(run("resurge-slot").ok && !document.getElementById(levelOne).checked && c().remaining === 0, "wild to first level slot");
      TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 2, 3);
      document.getElementById(levelOne).checked = true;
      check(!run("resurge-slot").ok && c().remaining === 1, "daily conversion limit");
      const spent = c().slots.flatMap(group => group.controls.filter(control => control.checked).map(control => control.id));
      const recoveryBefore = JSON.stringify(state());
      check(!run("recover", { slotIds: spent }).ok && JSON.stringify(state()) === recoveryBefore, "over-budget recovery rejected atomically");
      check(run("recover", { slotIds: [levelOne] }).ok && !document.getElementById(levelOne).checked, "recovery restores selected slot");
      check(c().remaining === 1, "natural recovery must not alter wild shape uses");
      check(!document.getElementById("druid-natural-recovery-used").checked, "recovery independent of free casting");
      const entry = SpellManagement.getEntries({ availableOnly: true })
        .find(entry => entry.sourceKey.startsWith("subclass-druid-") && SpellCatalog.getSpell(entry.spellId)?.level > 0);
      const free = TabletopMode.getSpellCastOptions(entry).methods.find(method => method.id === "free");
      check(Boolean(free), "natural recovery free method available");
      check(TabletopMode.commitSpellCastResource(entry, { method: "free", resourceId: free.resourceId }).ok, "free cast");
      check(document.getElementById("druid-natural-recovery-used").checked, "free cast updates shared canonical control");
      check(!TabletopMode.getSpellCastOptions(entry).methods.some(method => method.id === "free"), "shared free use exhausted");
      const token = c().token;
      TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3);
      check(!TabletopMode.commitDruidOperation("companion", { method: "wild" }, token).ok && c().remaining === 3, "stale confirmation rejected");
      const beforeRest = JSON.stringify(state());
      check(!run("short-rest").ok && !run("long-rest").ok && JSON.stringify(state()) === beforeRest, "no class-specific rest mechanism");
      TabletopMode.setBuiltInResourceSpent("druid-natural-recovery-spell-slots", 0, 1);
      check(document.getElementById("druid-natural-recovery-used").checked && c().remaining === 3, "manual recovery reset does not alter other resources");
      check(run("shape", { key: "giant_spider" }).ok, "giant spider shape");
      check(run("beast-use", { actionId: "web" }).ok, "web use");
      check(!run("beast-use", { actionId: "web" }).ok, "web recharge gate");
      check(run("end").ok && run("shape", { key: "giant_spider" }).ok, "reenter same beast");
      check(!run("beast-use", { actionId: "web" }).ok, "reshaping cannot reset beast resource");
      check(run("beast-recharge", { actionId: "web" }).ok, "manual recharge");
      const saved = state();
      TabletopMode.applyState({ ...saved, activeConditions: ["paralyzed"] });
      check(!TabletopMode.getDruidForm() && !state().druid.formKey, "indirect incapacitation ends shape");
      TabletopMode.applyState(saved);
      check(TabletopMode.getDruidForm()?.key === "giant_spider", "JSON state restore");
      const share = collectShareState();
      check(share.druid.knownForms.length === 6 && !share.druid.formKey && !share.druid.beastUsed, "share choices only, consistent with other combat state");
      return checks;
    });
    console.log(`Druid: ${checks} metadata, mechanics and state assertions passed.`);

    // Exercise dialogs through actual UI: status card, known forms, shape cards, attack cards, strips and ending.
    await page.evaluate(() => {
      TabletopMode.applyState({});
      TabletopMode.setPanel("overview");
      window.__druidRolls = [];
      addEventListener("diceroll", event => window.__druidRolls.push(event.detail.label));
    });
    const overview = page.locator("#tabletop-druid-overview");
    await overview.getByText("原形", { exact: true }).waitFor();
    assert.match(await overview.innerText(), /荒野形態[\s\S]*原形[\s\S]*剩 3／3/u, "status card shows the original form and remaining uses");
    assert.deepEqual([await overview.locator(".druid-uses__box").count(), await overview.locator(".druid-uses__box.is-used").count()], [3, 0], "uses are boxes, checked means spent");
    await checkFormActionArea(overview, "變形");
    await overview.getByRole("button", { name: "變形", exact: true }).click();
    const dialog = page.getByRole("dialog");
    assert.match(await dialog.innerText(), /還沒有可用的已知形態/u, "no known forms is explained inside the shape dialog");
    assert.equal(await dialog.locator(".druid-known-list").count(), 0, "shape no longer jumps to the known-form manager");
    await dialog.getByRole("button", { name: "選擇已知形態" }).click();
    await dialog.getByRole("button", { name: "套用推薦組合" }).click();
    const knownCount = dialog.locator(".app-dialog__header .druid-known-count");
    assert.match(await knownCount.innerText(), /^已選 4／\d+$/u, "known-form count sits in the fixed dialog header");
    assert.equal(await dialog.locator(".app-dialog__body .druid-known-count").count(), 0);
    assert.deepEqual(await dialog.locator(".druid-known-group__title").allInnerTexts(), ["CR 0", "CR 1/8", "CR 1/4", "CR 1/2", "CR 1"], "known forms are grouped by CR");
    const wolfCheckbox = dialog.getByRole("checkbox", { name: "已知形態：狼", exact: true });
    assert.equal(await wolfCheckbox.isChecked(), true);
    const swimmers = await page.evaluate(() => getDruidBeastForms().filter(item => BestiaryCatalog.getForTabletop(item.key).speed.swim).length);
    await dialog.getByRole("button", { name: "游泳", exact: true }).click();
    assert.equal(await dialog.getByRole("button", { name: "游泳", exact: true }).getAttribute("aria-pressed"), "true");
    assert.equal(await dialog.locator(".druid-known-form:visible").count(), swimmers, "swim filter uses structured speeds");
    const swimmer = dialog.locator('.druid-known-form[data-beast="mm_test_swimmer"]');
    assert.equal(await swimmer.getByRole("checkbox", { name: "已知形態：測試漣漪蛙" }).isVisible(), true);
    await swimmer.getByRole("button", { name: "測試漣漪蛙" }).click();
    assert.match(await swimmer.locator(".druid-known-detail").innerText(), /Test Ripple Frog[\s\S]*游泳 35 呎/u);
    assert.equal(await dialog.locator('.druid-known-form[data-beast="wolf"]').isVisible(), false);
    await dialog.getByRole("button", { name: "全部", exact: true }).click();
    assert.equal(await wolfCheckbox.isChecked(), true, "filters do not change selections");
    const wolfName = dialog.getByRole("button", { name: "狼", exact: true });
    await wolfName.click();
    const wolfDetail = dialog.locator('.druid-known-form[data-beast="wolf"] .druid-known-detail');
    await wolfDetail.getByText(/Wolf/).waitFor();
    assert.equal(await wolfName.getAttribute("aria-expanded"), "true");
    assert.doesNotMatch(await wolfDetail.innerText(), /\[object Object\]/);
    assert.match(await wolfDetail.innerText(), /察覺 \+5，隱匿 \+4/);
    assert.equal(await wolfCheckbox.isChecked(), true, "opening the beast card must not toggle the known form");
    assert.equal(await wolfDetail.locator(".spell-version__tab").count(), 0, "the bestiary card has only the SRD version");
    await wolfName.click();
    assert.equal(await wolfDetail.isVisible(), false, "the name toggles the inline beast card");
    await dialog.getByRole("button", { name: "儲存已知形態" }).click();
    // Back in the shape dialog: comparable form cards.
    const wolfCard = dialog.locator('.druid-form-card[data-beast="wolf"]');
    await wolfCard.waitFor();
    assert.match(await dialog.locator(".app-dialog__header").innerText(), /變成哪一種？[\s\S]*附贈動作・剩 3／3/u);
    assert.equal(await dialog.locator(".druid-form-card").count(), 4);
    assert.match(await wolfCard.innerText(), /狼[\s\S]*CR 1\/4・中型野獸[\s\S]*AC 12[\s\S]*速度 40 呎[\s\S]*黑暗視覺 60 呎[\s\S]*咬擊 \+4・1d6\+2 穿刺傷害/u);
    await wolfCard.click();
    assert.equal(await wolfCard.evaluate(card => card.classList.contains("is-selected")), true);
    assert.equal(await dialog.getByRole("button", { name: "變成狼", exact: true }).count(), 1, "confirm button names the selected beast");
    assert.match(await dialog.locator(".druid-shape__effects").innerText(), /變形後：臨時 HP 8・最長 4 小時・不能施法（專注照常維持）/u);
    assert.equal(await dialog.getByText(/保留目前的/u).count(), 0, "temporary HP choice only appears with existing temporary HP");
    const advanced = dialog.locator(".druid-advanced");
    assert.equal(await advanced.evaluate(details => details.open), false, "equipment rulings start collapsed");
    assert.match(await advanced.locator("summary").innerText(), /進階：裝備與 AC（目前全部融入）/u);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await page.evaluate(() => TabletopMode.getDruidContext().remaining), 3, "cancel does not spend");
    await page.evaluate(() => { TabletopMode.setPanel("actions"); });
    assert.equal(await page.locator("#tabletop-druid-actions").isHidden(), true, "no repeated status card on other tabs in the original form");
    // 兇蠻打手的提示：原形時顯示，荒野形態中隱藏，解除後恢復。
    const weaponRules = page.locator("#tabletop-weapon-rule-summary");
    assert.equal(await page.evaluate(() => hasSelectedFeat("兇蠻打手")), true, "fixture has Savage Attacker");
    await weaponRules.getByText("兇蠻打手").waitFor();
    await page.click("#tabletop-action-tab-bonus");
    await page.locator('[data-action-option-key="dynamic-bonus-class-3u4zp1"]').click();
    const shapeDescription = page.locator("#tabletop-action-panel-bonus .tabletop-action-description");
    await checkFormActionArea(shapeDescription, "變形");
    assert.equal(await shapeDescription.locator("ul").count(), 2, "shape rules have two real bullet lists");
    assert.deepEqual(await shapeDescription.locator("ul").evaluateAll(lists => lists.map(list => list.children.length)), [4, 6], "four usage rules and six transformation rules");
    assert.match(await shapeDescription.innerText(), /個性與記憶，也能說話[\s\S]*物體操作[\s\S]*野獸的肢體[\s\S]*裝備互動/u);
    assert.doesNotMatch(await shapeDescription.innerText(), /最大挑戰等級|建議選擇：|查看其他動物/);
    if (process.env.DND_SCREENSHOT_DIR) {
      await shapeDescription.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, "druid-shape-description.png") });
    }
    await shapeDescription.getByRole("button", { name: "變形", exact: true }).click();
    await dialog.locator('.druid-form-card[data-beast="wolf"]').click();
    await dialog.getByRole("button", { name: "變成狼", exact: true }).click();
    await page.waitForFunction(() => TabletopMode.getDruidForm()?.key === "wolf");
    const actionStrip = page.locator("#tabletop-druid-actions");
    await actionStrip.waitFor();
    await checkFormActionArea(shapeDescription, "解除形態", { end: true });
    assert.match(await shapeDescription.locator(".tabletop-action-secondary").innerText(), /消耗 1 次荒野形態[\s\S]*剩 2／3/u);
    assert.match(await actionStrip.innerText(), /荒野形態・狼[\s\S]*剩 2／3/u, "other tabs show a one-line status strip with the same label as the card");
    assert.deepEqual(await actionStrip.getByRole("button").allInnerTexts(), ["解除形態"], "the strip uses the same button label as the status card");
    await weaponRules.getByText("兇蠻打手").waitFor({ state: "detached" });
    const beastAttacks = page.locator("#tabletop-weapon-summary .druid-beast-attacks");
    await beastAttacks.getByText("狼的攻擊", { exact: true }).waitFor({ timeout: 3000 });
    const bite = beastAttacks.locator('.druid-beast-attack-card[data-beast-action="attack-0"]');
    assert.match(await bite.innerText(), /咬擊[\s\S]*\+4[\s\S]*1d6\+2 穿刺傷害[\s\S]*近戰・觸及 5 呎[\s\S]*若目標是中型或更小的生物，目標陷入倒地狀態。/u, "beast attack uses the weapon card layout");
    assert.equal(await page.locator("#tabletop-panel-actions .druid-beast-trait, #tabletop-panel-actions .druid-card__traits").count(), 0, "traits are written once, on the overview card");
    assert.equal(await page.locator('[data-action-option-key^="druid-beast-wolf-"]').count(), 0, "the attack is listed once, not again in the options");
    assert.deepEqual(await bite.getByRole("button").allInnerTexts(), ["攻擊結算"], "the numbers are plain text while dice are off");
    await page.evaluate(() => DiceRoller.setEnabled(true));
    await bite.getByRole("button", { name: /命中/u }).click();
    await bite.getByRole("button", { name: /1d6\+2 穿刺傷害/u }).click();
    assert.deepEqual(await page.evaluate(() => window.__druidRolls), ["狼咬擊命中", "狼咬擊：1d6+2 穿刺傷害"]);
    // 原初打擊：勾選時野獸攻擊卡的備註和武器卡同一段字，取消就消失。
    const primalNote = "原初打擊：可加 1d8 冷凍、火焰、閃電或雷鳴傷害";
    const setPrimalStrike = checked => page.evaluate(value => {
      const box = document.getElementById("druid-elemental-fury-primal-strike");
      box.checked = value;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }, checked);
    assert.equal(await bite.getByText(primalNote, { exact: true }).count(), 0, "no primal strike note unless the option is chosen");
    await setPrimalStrike(true);
    await bite.getByText(primalNote, { exact: true }).waitFor({ timeout: 3000 });
    await actionStrip.getByRole("button", { name: "原初打擊 +1d8", exact: true }).waitFor({ timeout: 3000 });
    await setPrimalStrike(false);
    await bite.getByText(primalNote, { exact: true }).waitFor({ state: "detached", timeout: 3000 });
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    assert.equal(await page.locator("#tabletop-ac").innerText(), "12", "AC has no text mark");
    assert.equal(await page.locator("#tabletop-ac .tabletop-stat--spell-effect").count(), 1, "AC from the form is green");
    assert.match(await page.locator("#tabletop-speed").innerText(), /^步行 40 呎$/u, "a single speed stays on one line");
    assert.equal(await page.locator("#tabletop-speed .tabletop-speed-line").count(), 0);
    assert.match(await page.locator("#tabletop-stat-effect-note").innerText(), /^綠字＝狼的數值（力量、敏捷、體質、AC、速度）$/u);
    const abilityMarks = await page.evaluate(() => Array.from(document.querySelectorAll("#tabletop-ability-modifiers .tabletop-ability-modifier"), item => Boolean(item.querySelector(".tabletop-stat--spell-effect")) && !item.querySelector(".tabletop-ac-effect-label")));
    assert.deepEqual(abilityMarks, [true, true, true, false, false, false], "only strength, dexterity and constitution are green");
    // 狀態卡在下一個動畫影格才重畫，切回總覽後要等它更新。
    await page.locator("#tabletop-druid-overview.tabletop-effect-card--benefit").waitFor({ timeout: 3000 });
    assert.match(await overview.innerText(), /荒野形態[\s\S]*狼\s*中型野獸・CR 1\/4[\s\S]*最長 4 小時・不能施法（專注照常維持）[\s\S]*群攻：若狼至少有一名盟友位於某生物 5 呎內[\s\S]*剩 2／3/u, "status card: name, CR, limits, traits and remaining uses at the controls");
    assert.doesNotMatch(await overview.innerText(), /臨時 HP|荒野形態中/u, "no duplicated temporary HP tag");
    await checkEndButton(overview, "解除形態");
    await overview.getByRole("button", { name: "資料卡", exact: true }).click();
    await dialog.locator(".beast-card").getByText(/Wolf/).waitFor();
    assert.equal(await dialog.locator(".beast-card .spell-version__tab").count(), 0, "beast data shows the bestiary's SRD card only");
    await dialog.getByRole("button", { name: "關閉", exact: true }).click();
    await overview.getByRole("button", { name: "更換形態", exact: true }).click();
    assert.equal(await dialog.locator('.druid-form-card[data-beast="wolf"] .druid-tag--current').count(), 1);
    assert.equal(await dialog.getByRole("button", { name: "先選一種野獸", exact: true }).isDisabled(), true, "changing form also waits for a choice");
    assert.equal(await dialog.getByRole("checkbox", { name: /保留目前的 8 點臨時 HP/u }).isChecked(), true);
    await dialog.locator('.druid-form-card[data-beast="rat"]').click();
    await dialog.getByRole("button", { name: "變成老鼠", exact: true }).click();
    await page.waitForFunction(() => TabletopMode.getDruidForm()?.key === "rat");
    await page.evaluate(() => { TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-weapon-summary").getByText("老鼠的攻擊", { exact: true }).waitFor({ timeout: 3000 });
    assert.equal(await page.locator("#tabletop-weapon-summary").getByText("狼的攻擊", { exact: true }).count(), 0, "changing shape replaces the attack cards");
    await page.evaluate(() => { TabletopMode.setPanel("skills"); });
    await page.locator("#tabletop-druid-skills strong").filter({ hasText: "老鼠" }).waitFor();
    assert.match(await page.locator("#tabletop-saving-throw-note").innerText(), /^綠字＝老鼠的數值（力量、敏捷、體質；豁免與技能取較高的）$/u);
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("#tabletop-saving-throw-values .tabletop-saving-throw"), item => item.classList.contains("tabletop-value--form"))), [true, true, true, false, false, false], "physical saves use the form");
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("#tabletop-panel-skills .tabletop-skill-value.tabletop-value--form .tabletop-skill-value__label")].map(item => item.textContent).includes("隱匿")), true, "dexterity skills use the form");
    assert.doesNotMatch(await page.locator("#tabletop-panel-skills").innerText(), /以總覽重算/u, "no developer note on the skills tab");
    await page.evaluate(() => { TabletopMode.setPanel("spells"); });
    const spellStrip = page.locator("#tabletop-druid-spells");
    await spellStrip.locator("strong").filter({ hasText: "老鼠" }).waitFor();
    assert.match(await spellStrip.innerText(), /荒野形態・老鼠[\s\S]*剩 1／3[\s\S]*荒野形態中不能施法；正在維持的專注照常維持。/u, "spell tab adds one casting line under the same strip");
    await spellStrip.getByRole("button", { name: "解除荒野形態" }).click();
    await dialog.getByRole("button", { name: "解除形態", exact: true }).click();
    await spellStrip.waitFor({ state: "hidden" });
    await page.evaluate(() => { TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-weapon-summary .druid-beast-attacks").waitFor({ state: "detached", timeout: 3000 });
    await page.locator('#tabletop-action-panel-bonus [data-action-option-key="druid-end-wild-shape"]').waitFor({ state: "detached", timeout: 3000 });
    assert.equal(await shapeDescription.getByRole("button", { name: "變形", exact: true }).count(), 1, "state refresh preserves the selected action");
    await weaponRules.getByText("兇蠻打手").waitFor();
    // 充能能力（巨蜘蛛的蛛網）：可用選項裡只有一個「已使用」勾選與「擲充能」。
    await page.evaluate(() => {
      const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
      if (!run("known", { keys: ["wolf", "rat", "spider", "riding_horse", "giant_spider"] }).ok || !run("shape", { key: "giant_spider" }).ok) throw new Error("giant spider");
      if (TabletopMode.collectState().druid.beastUsed.includes("giant_spider:web")) run("beast-recharge", { actionId: "web" });
    });
    await page.click("#tabletop-action-tab-action");
    await page.locator('[data-action-option-key="druid-beast-giant_spider-web"]').click();
    const actionDetail = page.locator("#tabletop-action-panel-action .tabletop-action-description");
    assert.match(await actionDetail.innerText(), /敏捷豁免：\s*DC 13[\s\S]*充能 5–6/u);
    await actionDetail.getByRole("checkbox", { name: "蛛網已使用" }).check();
    await page.waitForFunction(() => TabletopMode.collectState().druid.beastUsed.includes("giant_spider:web"));
    await actionDetail.getByRole("button", { name: /擲蛛網充能/u }).click();
    assert.equal(await page.evaluate(() => window.__druidRolls.at(-1)), "蛛網充能（5–6 成功）");
    await actionDetail.getByRole("checkbox", { name: "蛛網已使用" }).uncheck();
    await page.waitForFunction(() => !TabletopMode.collectState().druid.beastUsed.includes("giant_spider:web"));
    assert.equal(await page.locator('[data-action-option-key^="druid-beast-giant_spider-attack"]').count(), 0);
    await page.evaluate(() => {
      const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
      run("end");
      DiceRoller.setEnabled(false);
    });
    await page.click("#tabletop-action-tab-action");
    await page.locator('#tabletop-action-panel-action [data-action-option-key="dynamic-action-class-lands-aid"]').click();
    await checkFormActionArea(actionDetail, "使用大地之援", { disabled: true });
    assert.match(await actionDetail.locator(".tabletop-action-secondary").innerText(), /野性復甦/u);
    await page.getByRole("button", { name: "荒野夥伴", exact: false }).first().click();
    const summon = "召喚夥伴（荒野夥伴）";
    await checkFormActionArea(actionDetail, summon);
    const companionButton = actionDetail.getByRole("button", { name: summon, exact: true });
    assert.equal(await companionButton.innerText(), "召喚夥伴");
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await checkFormActionArea(actionDetail, summon);
    const payment = actionDetail.locator(".tabletop-action-resource-status");
    assert.match(await payment.innerText(), /消耗 1 次荒野形態[\s\S]*剩 0／3\s*\n或消耗 1 個法術位$/u);
    assert.equal(await payment.evaluate(info => {
      const line = document.createRange();
      line.selectNodeContents(info.querySelector("br").nextSibling);
      return line.getClientRects().length;
    }), 1, "the alternative payment fits on one line at 390px");
    await page.setViewportSize(desktop);
    assert.equal(await actionDetail.locator(".tabletop-action-resource-control + .druid-companion-spell").count(), 1,
      "Wild Companion is usable before the spell appendix, even when Wild Shape is depleted");
    const companionSpell = page.locator(".tabletop-action-description:visible .druid-companion-spell");
    assert.match(await companionSpell.locator(".druid-companion-spell__title").innerText(), /尋獲魔寵\s*Find Familiar/, "wild companion action names the spell");
    assert.match(await companionSpell.innerText(), /心靈連結/, "wild companion action shows the spell text");
    assert.equal(await companionSpell.locator(".spell-version__tab").count(), 3, "wild companion action offers all three spell versions");
    assert.equal(await companionSpell.locator("button.spell-readonly-reference[data-beast]").count(), 11, "wild companion action links the familiar forms");
    const assertWildCompanionText = (text, label) => {
      assert.match(text, /施法時間: 魔法動作，消耗 1 個法術位或 1 次荒野形態/, `${label}: casting time follows Wild Companion`);
      assert.match(text, /成分: V、S\n/, `${label}: no material component`);
      assert.match(text, /持續時間: 在你完成長休後消失/, `${label}: lasts until a long rest`);
      assert.match(text, /生物類型改為精類/, `${label}: familiar is always Fey`);
      assert.doesNotMatch(text, /1小時|儀式|焚香|天界生物|邪魔/, `${label}: general casting rules are replaced`);
    };
    assertWildCompanionText(await companionSpell.locator(".spell-version__site").innerText(), "action tab");
    await companionSpell.locator('.spell-version__tab[data-spell-version="srd"]').click();
    await companionSpell.locator(".spell-version__attribution").waitFor();
    assert.match(await companionSpell.locator(".spell-version__srd:visible").innerText(), /1小時或儀式[\s\S]*天界生物、精類或邪魔/, "SRD version stays the original spell text");
    await companionSpell.locator('.spell-version__tab[data-spell-version="site"]').click();
    await companionButton.click();
    await dialog.getByLabel("消耗方式").selectOption("slot");
    await dialog.getByRole("button", { name: "召喚荒野夥伴" }).click();
    assert.equal(await page.evaluate(() => TabletopMode.collectState().druid.companion), true);
    // 法術頁的尋獲魔寵和其他法術一樣先看說明，按施法才進荒野夥伴的消耗視窗。
    await page.evaluate(() => { TabletopMode.setPanel("spells"); });
    const familiarButton = page.locator('.tabletop-spell-button[data-spell-source-key="class-druid-wild-companion-find-familiar"]');
    assert.equal(await familiarButton.locator(".tabletop-spell-button__timing").innerText(), "動作", "spell tab timing follows Wild Companion (Magic action, no ritual)");
    await familiarButton.click();
    const familiarDetail = dialog.locator(".tabletop-spell-detail");
    assert.match(await familiarDetail.innerText(), /Find Familiar[\s\S]*來源：荒野夥伴[\s\S]*心靈連結/, "spell tab shows the spell text");
    assertWildCompanionText(await familiarDetail.locator(".spell-version__site").innerText(), "spell tab");
    await dialog.getByRole("button", { name: "施法", exact: true }).click();
    await dialog.getByRole("button", { name: "召喚荒野夥伴" }).waitFor();
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    // 特例只限荒野夥伴：不是從荒野夥伴來源開啟的法術詳情仍是一般版本。
    await page.evaluate(() => { void TabletopSpells.showSpellDetail("find-familiar"); });
    assert.match(await familiarDetail.locator(".spell-version__site").innerText(), /施法時間: 1小時或儀式[\s\S]*焚香[\s\S]*天界生物、精類或邪魔/, "other entries keep the general spell text");
    await dialog.locator(".app-dialog__close").click();
    await dialog.waitFor({ state: "detached" });
    await page.evaluate(() => { TabletopMode.setPanel("resources"); });
    const recoveryRow = page.locator('[data-resource-key="druid-natural-recovery-spell-slots"]');
    const recoveryButton = recoveryRow.getByRole("button", { name: "恢復法術位", exact: true });
    const recoveryCheckbox = recoveryRow.getByRole("checkbox", { name: "自然恢復：恢復法術位已使用" });
    assert.match(await recoveryRow.innerText(), /每次長休各 1 次[\s\S]*短休後恢復法術位[\s\S]*限目前地貌的 1 環以上法術/u);
    assert.match(await recoveryRow.innerText(), /環階總和上限 \d+、每個最高 5 環/u, "natural recovery displays a maximum, not a required total");
    // 德魯伊資源只在資源列裡操作：野性復甦一列（兩種轉換＋已使用勾選），自然恢復一列（恢復法術位＋免費施法）。
    assert.equal(await page.getByText("德魯伊資源操作").count(), 0, "no separate druid resource section");
    const resurgenceRow = page.locator('[data-resource-key="druid-wild-resurgence-spell-slot"]');
    assert.equal(await page.locator("#tabletop-panel-resources").getByRole("button", { name: /野性復甦/u }).count(), 0, "wild resurgence has one entry");
    assert.equal(await resurgenceRow.getByRole("checkbox").count(), 1);
    assert.equal(await resurgenceRow.getByRole("checkbox", { name: "野性復甦：荒野形態 → 1 環法術位已使用", exact: true }).count(), 1, "the resurgence checkbox names the conversion it records");
    assert.match(await resurgenceRow.locator(".druid-resource-line").nth(1).innerText(), /荒野形態 1 次 → 一環法術位[\s\S]*每次長休 1 次[\s\S]*已用/u, "one line per use: name, limit, used box, button");
    assert.match(await resurgenceRow.locator(".druid-resource-row__head").innerText(), /野性復甦[\s\S]*無需動作/u);
    const resourceCheckLabels = await page.locator("#tabletop-panel-resources .druid-resource-row input[type=checkbox]").evaluateAll(list => list.map(input => input.getAttribute("aria-label")));
    assert.equal(new Set(resourceCheckLabels).size, resourceCheckLabels.length, "druid resource checkboxes have distinct accessible names");
    assert.equal(await page.locator("#tabletop-panel-resources .druid-resource-row").evaluateAll(rows => rows.every(row => [...row.querySelectorAll("p, span")].every(node => Number(getComputedStyle(node).fontWeight) < 700 || node.closest("strong, .druid-resource-row__when, .druid-check, .druid-resource-line__hint")))), true, "descriptions are not bold");
    const freeCast = recoveryRow.getByRole("checkbox", { name: "自然恢復：免費施法已使用" });
    const freeBefore = await page.evaluate(() => document.getElementById("druid-natural-recovery-used").checked);
    await freeCast.setChecked(!freeBefore);
    assert.equal(await page.evaluate(() => document.getElementById("druid-natural-recovery-used").checked), !freeBefore, "free cast checkbox writes the canonical control");
    await page.locator('[data-resource-key="druid-natural-recovery-spell-slots"]').getByRole("checkbox", { name: "自然恢復：免費施法已使用" }).setChecked(freeBefore);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 3, 3));
    const toShape = resurgenceRow.getByRole("button", { name: "法術位 → 荒野形態" });
    await page.waitForFunction(() => document.querySelector('[data-resource-key="druid-wild-resurgence-spell-slot"] button')?.disabled === false);
    assert.equal(await resurgenceRow.getByRole("button", { name: "荒野形態 → 1 環法術位" }).isDisabled(), true, "converting to a slot needs a wild shape use");
    await toShape.click();
    await dialog.getByRole("button", { name: "確認使用", exact: true }).click();
    await page.waitForFunction(() => TabletopMode.getDruidContext().remaining === 1);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 3));
    const wildBeforeRecovery = await page.evaluate(() => TabletopMode.getDruidContext().remaining);
    assert.equal(await recoveryButton.isEnabled(), true);
    assert.equal(await page.getByRole("button", { name: /德魯伊.*休.*結算/ }).count(), 0);
    await recoveryCheckbox.check();
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("druid-natural-recovery-spell-slots")), 1);
    await page.waitForFunction(() => document.querySelector('.druid-natural-recovery button')?.disabled === true);
    assert.equal(await recoveryButton.isDisabled(), true);
    await recoveryCheckbox.uncheck();
    await recoveryButton.click();
    await dialog.getByRole("checkbox").first().check();
    await dialog.getByRole("button", { name: "恢復所選法術位" }).click();
    await page.waitForFunction(() => document.querySelector('.druid-natural-recovery input[type="checkbox"]')?.checked === true);
    assert.equal(await recoveryCheckbox.isChecked(), true, "using recovery checks resource");
    await page.waitForFunction(() => document.querySelector('.druid-natural-recovery button')?.disabled === true);
    assert.equal(await recoveryButton.isDisabled(), true);
    assert.equal(await page.evaluate(() => TabletopMode.getDruidContext().remaining), wildBeforeRecovery, "recovery does not affect wild shape");
    await recoveryCheckbox.uncheck();
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("druid-natural-recovery-spell-slots")), 0);
    await page.waitForFunction(() => document.querySelector('.druid-natural-recovery button')?.disabled === false);
    assert.equal(await recoveryButton.isEnabled(), true, "manual reset enables recovery");
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("druid-natural-recovery-spell-slots", 1, 1));
    await page.waitForFunction(() => document.querySelector('.druid-natural-recovery button')?.disabled === true);
    assert.equal(await recoveryButton.isDisabled(), true);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("druid-natural-recovery-spell-slots", 0, 1));
    await page.waitForFunction(() => document.querySelector('.druid-natural-recovery button')?.disabled === false);
    assert.equal(await recoveryButton.isEnabled(), true, "shared resource API can reset recovery without a class rest system");
    if (process.env.DND_SCREENSHOT_DIR) {
      await recoveryRow.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, "druid-recovery.png") });
    }

    const flameModes = await page.evaluate(() => {
      if (!SpellManagement.addPlayerSpell("produce-flame", { spellClass: "druid" })) throw new Error("Produce Flame must prepare through the shared spell API");
      const name = SpellCatalog.getSpell("produce-flame").nameZh;
      return ["action", "bonus", "reaction"].map(mode => ActionPanel.getTabletopOptions(mode).filter(option => option.spellId === "produce-flame" || option.label === name).length);
    });
    // 法術不放進任何動作按鈕，燃火術只在跑團法術頁施放。
    assert.deepEqual(flameModes, [0, 0, 0], "produce flame stays out of action buttons");
    await page.evaluate(async () => {
      TabletopMode.commitDruidOperation("shape", { key: "wolf" });
      await saveAllFields();
    });
    await reloadAsOwner(page);
    await page.waitForFunction(() => TabletopMode.getDruidForm()?.key === "wolf");
    assert.equal(await page.evaluate(() => TabletopMode.collectState().druid.companion), true, "autosave restores companion");

    // 不在荒野形態清單的野獸（私人內容的形態，例如北極熊）：存檔保留 key，跑團不顯示、不能變形、不計入已知數量。
    const beforeHidden = await page.evaluate(() => TabletopMode.collectState());
    await page.evaluate(() => {
      TabletopMode.applyState({ druid: { knownForms: ["wolf", "polar_bear"], formKey: "polar_bear" } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      document.getElementById("str").dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(100);
    const hiddenState = await page.evaluate(() => ({
      druid: TabletopMode.collectState().druid, form: TabletopMode.getDruidForm(),
      overview: document.getElementById("tabletop-druid-overview").innerText,
      options: ["action", "bonus", "reaction"].flatMap(mode => TabletopDruid.getActionOptions(mode).map(option => option.key))
    }));
    assert.deepEqual(hiddenState.druid.knownForms, ["wolf", "polar_bear"], "hidden known form survives load");
    assert.equal(hiddenState.druid.formKey, "polar_bear", "hidden current form is kept, not cleared by character sync");
    assert.equal(hiddenState.form, null, "hidden current form counts as the original form");
    assert.match(hiddenState.overview, /原形/u);
    assert.equal(hiddenState.options.some(key => key.includes("polar_bear")), false, "hidden form has no tabletop actions");
    await page.locator("#tabletop-druid-overview").getByRole("button", { name: /^已知形態 1／\d+$/u }).click();
    const hiddenDialog = page.getByRole("dialog");
    assert.match(await hiddenDialog.locator(".druid-known-count").innerText(), /^已選 1／\d+$/u, "hidden forms do not count toward known forms");
    assert.equal(await hiddenDialog.getByText("北極熊").count(), 0, "hidden forms are not listed");
    await hiddenDialog.getByRole("checkbox", { name: "已知形態：老鼠", exact: true }).check();
    await hiddenDialog.getByRole("button", { name: "儲存已知形態" }).click();
    await hiddenDialog.waitFor({ state: "hidden" });
    const roundTrips = await page.evaluate(() => {
      const saved = TabletopMode.collectState().druid;
      const json = JSON.parse(JSON.stringify(collectStateObject()));
      TabletopMode.applyState({});
      TabletopMode.applyState(json);
      const restored = TabletopMode.collectState().druid;
      const share = collectShareState();
      return { saved, restored, shareKnown: share.druid?.knownForms };
    });
    assert.deepEqual([...roundTrips.saved.knownForms].sort(), ["polar_bear", "rat", "wolf"], "saving known forms keeps hidden keys");
    assert.equal(roundTrips.saved.formKey, "polar_bear");
    assert.deepEqual(roundTrips.restored, roundTrips.saved, "JSON round trip keeps hidden forms");
    assert.ok(roundTrips.shareKnown.includes("polar_bear"), "share link keeps hidden known form");
    await page.evaluate(() => saveAllFields());
    await reloadAsOwner(page);
    await page.waitForFunction(() => TabletopMode.collectState().druid.formKey === "polar_bear");
    const reloaded = await page.evaluate(() => {
      const druid = TabletopMode.collectState().druid;
      const json = JSON.parse(JSON.stringify(collectStateObject()));
      TabletopMode.applyState({ druid: collectShareState().druid });
      const fromShare = TabletopMode.collectState().druid.knownForms;
      return { druid, json: JSON.stringify(json), fromShare };
    });
    assert.ok(reloaded.druid.knownForms.includes("polar_bear") && reloaded.druid.formKey === "polar_bear", "autosave keeps hidden forms");
    assert.match(reloaded.json, /polar_bear/u, "JSON export keeps hidden forms");
    assert.ok(reloaded.fromShare.includes("polar_bear"), "share restore keeps hidden known form");
    await page.evaluate(state => { TabletopMode.applyState(state); return saveAllFields(); }, beforeHidden);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); window.scrollTo(0, 0); });
    if (process.env.DND_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.DND_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, "druid-desktop.png") });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "mobile overflow");
    if (process.env.DND_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, "druid-mobile.png") });
    // 變形中從「更換形態」視窗的「管理已知形態」進入。
    await page.evaluate(() => { TabletopMode.setPanel("overview"); window.scrollTo(0, 0); });
    await checkEndButton(overview, "解除形態");
    await page.locator("#tabletop-druid-overview").getByRole("button", { name: "更換形態", exact: true }).click();
    await dialog.getByRole("button", { name: "管理已知形態", exact: true }).click();
    // The count stays visible while the list scrolls and turns red above the limit.
    const mobileCount = dialog.locator(".app-dialog__header .druid-known-count");
    const knownLimit = Number((await mobileCount.innerText()).match(/／(\d+)$/u)[1]);
    while (await dialog.locator(".druid-known-form input:checked").count() <= knownLimit) {
      await dialog.locator(".druid-known-form input:not(:checked)").first().check();
    }
    assert.equal(await mobileCount.evaluate(el => el.classList.contains("is-over-limit")), true);
    assert.equal(await mobileCount.evaluate(el => {
      const probe = document.createElement("span"); probe.style.color = "var(--danger)"; el.after(probe);
      const danger = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(el).color === danger;
    }), true, "over-limit count uses the danger color");
    assert.equal(await dialog.locator(".app-dialog__body").evaluate(body => { body.scrollTop = body.scrollHeight; return body.scrollTop > 0; }), true, "mobile list scrolls");
    const countBounds = await mobileCount.boundingBox();
    assert(countBounds.y >= 0 && countBounds.y + countBounds.height <= 844 && countBounds.x + countBounds.width <= 390, "count stays visible after scrolling");
    await dialog.locator(".druid-known-form input:checked").first().uncheck();
    assert.equal(await mobileCount.evaluate(el => el.classList.contains("is-over-limit")), false, "returning to the limit clears the warning");
    await dialog.getByRole("button", { name: "狼", exact: true }).click();
    const inlineCard = dialog.locator('.druid-known-form[data-beast="wolf"] .druid-known-detail');
    await inlineCard.waitFor({ state: "visible" });
    await inlineCard.scrollIntoViewIfNeeded();
    const bounds = await inlineCard.boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 390, "inline beast card fits the mobile width");
    assert.equal(await dialog.evaluate(surface => surface.scrollWidth <= surface.clientWidth), true, "known-form dialog has no horizontal scroll");
    if (process.env.DND_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, "druid-known-mobile.png") });
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    // 取消管理已知形態後回到原本的變形視窗。
    await dialog.locator(".druid-form-card").first().waitFor();
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    // 等級不夠的形態上鎖並標出解鎖等級；取消不改存檔。
    const setLevel = level => page.evaluate(level => {
      const select = document.getElementById("level"); select.value = level; select.dispatchEvent(new Event("change", { bubbles: true }));
    }, level);
    await setLevel("4");
    await page.evaluate(() => { TabletopMode.applyState({ druid: { knownForms: ["wolf"] } }); TabletopMode.setPanel("overview"); });
    await page.locator("#tabletop-druid-overview").getByRole("button", { name: /^已知形態/u }).click();
    const owlRow = dialog.locator('.druid-known-form[data-beast="owl"]');
    assert.equal(await owlRow.evaluate(row => row.classList.contains("is-locked")), true);
    assert.equal(await owlRow.getByRole("checkbox").isDisabled(), true);
    assert.match(await owlRow.innerText(), /8 級解鎖/u, "locked forms show the unlock level");
    assert.match(await dialog.locator('.druid-known-form[data-beast="brown_bear"]').innerText(), /8 級解鎖/u);
    assert.equal(await dialog.locator('.druid-known-form[data-beast="ape"]').getByRole("checkbox").isDisabled(), false, "CR 1/2 is open at level 4");
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await setLevel("8");
    await checkPersistentSpells(page);
    await checkArmorStrengthSpeed(page);
    await checkWildShapeFixedBonuses(page);
    await checkWildShapeUnarmoredDefense(page);
    await checkMagicItemsInWildShape(page);
    await checkMagicEffectsInWildShape(page);
    await checkWildShapeEquipmentChoices(page);
    await checkWildShapeRollModes(page);
    await checkWildShapeMagicWeaponCard(page);
    await checkMagicItemButtonsInWildShape(page);
    await checkHighLevelDruid(page);
    await checkDruidCastingAndFury(page);
    await checkWildShapeSpecies(page);
    await checkCustomAcMinimum(browser, `http://127.0.0.1:${server.address().port}`);
    await checkLandCircle(browser, `http://127.0.0.1:${server.address().port}`);
    await checkPolymorph(browser, `http://127.0.0.1:${server.address().port}`);
    await checkLegacyDruidSaves(browser, `http://127.0.0.1:${server.address().port}`);
    await checkCustomBeastsAndCrGrant(browser, `http://127.0.0.1:${server.address().port}`);
    await checkTransformations(browser, `http://127.0.0.1:${server.address().port}`);
    assert.deepEqual(errors, [], "browser runtime errors");
    console.log("Druid status card, strips, known forms, shape cards, attack cards, recharge, resources, cancellation, alternate payment, autosave and responsive layout passed.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
