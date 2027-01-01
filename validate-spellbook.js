"use strict";

// Uses the existing Playwright installation. No project dependency is required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { importQuickBuild } = require("./tools/regression-quick-build");
const { routeReferenceOnlySpells } = require("./tools/regression-reference-only-spells");
const { gotoWorkspaceSheet, disableClassPrompts, removeUsedWork, clickMenuEntry, reloadAsOwner } = require("./tools/regression-workspace");
const { missingPrivateAssets, privateAssetsSkipped, MISSING_HELP } = require("./tools/copy-private-assets");
const MEMORY_KEY = "dnd.spellManagementMemories.v1";
const NOTICE_KEY = "dnd.spellManagementClassNoticeDisabled.v1";
const player = (spellId, spellClass, level) => ({ spellId, spellClass, ...(level === undefined ? {} : { level }) });
const modern = (state, entries = []) => ({ background: "soldier", race: "human", "spellcasting-ability": "int", ...state,
  __spellManagement: { version: 2, manual: state["manual-spell-management"] === true, entries } });
const pickerDialog = page => page.getByRole("dialog", { name: "管理已準備法術", exact: true });
const activeIds = page => page.evaluate(() => SpellManagement.getEntries().map(entry => entry.spellId));
const playerIds = page => page.evaluate(() => SpellManagement.getPlayerEntries().map(entry => entry.spellId));
const waitForLoadedSheet = page => page.waitForFunction(() => window.WorkspaceCharacters?.getActive()
  && document.getElementById("alignment")?.dataset.autosaveBound === "true");
async function apply(page, state) {
  await page.evaluate(state => {
    document.getElementById("legal-modal")?.style.setProperty("display", "none");
    window.onboardingTour?.finish?.();
    applyStateObject(state); TabletopMode.setMode("sheet"); showTab("spells");
  }, state);
}
async function selectCharacter(page, id, value) {
  await page.evaluate(() => showTab("basic"));
  if (["gnome-lineage", "druid-land"].includes(id)) {
    await page.locator(`[data-character-features-tab="${id === "gnome-lineage" ? "race" : "class"}"]`).click();
    await page.locator(`#${id}`).selectOption(value);
    await page.keyboard.press("Escape");
  } else await page.locator(`#${id}`).selectOption(value);
  await page.evaluate(() => showTab("spells"));
}
// Native keyboard selection is a trusted player change, unlike selectOption.
async function chooseAsPlayer(page, id, value) {
  // 角色能力視窗的入口教學（第一次選定就自動打開）不在這裡測，先標成看過，免得視窗打斷後面的操作。
  await page.evaluate(() => { showTab("basic"); markFieldDetailsIntroSeen(); });
  const key = await page.evaluate(({ id, value }) => {
    const select = document.getElementById(id);
    const index = Array.from(select.options).findIndex(option => option.value === value);
    if (index < 0) throw new Error(`Missing option ${id}: ${value}`);
    select.selectedIndex = index === 0 ? 1 : index - 1;
    return index === 0 ? "ArrowUp" : "ArrowDown";
  }, { id, value });
  await page.locator(`#${id}`).focus();
  await page.keyboard.press(key);
  assert.equal(await page.locator(`#${id}`).inputValue(), value, "native keyboard commits the player choice");
  await page.evaluate(() => showTab("spells"));
}
async function selectPicker(page, spellId, checked = true) {
  const dialog = pickerDialog(page);
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill(spellId.replaceAll("-", " "));
  // Catalog display names occasionally use punctuation, so search by the canonical English name.
  const name = await page.evaluate(id => SpellCatalog.getSpell(id)?.nameEn || id, spellId);
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill(name);
  const option = dialog.locator(`.spell-picker-option input[value="${spellId}"]`);
  if (checked) await option.check();
  else {
    assert.equal(await option.isChecked(), true, `${spellId} is selected before cancellation`);
    // An unavailable imported option can disappear once removed from the draft.
    await option.click();
    if (await option.count()) assert.equal(await option.isChecked(), false, `${spellId} is canceled`);
  }
}
// The manual-management toggle lives in the preparation dialog and only applies on save.
async function setManualInDialog(page, manual, { save = true } = {}) {
  await page.locator("#spell-prepare").click();
  const dialog = pickerDialog(page);
  const toggle = dialog.locator("#manual-spell-management");
  assert.equal(await toggle.isChecked(), !manual, "dialog toggle starts from the saved mode");
  await toggle.click();
  if (manual) await page.getByRole("alertdialog", { name: "啟用手動法術管理" }).getByRole("button", { name: "啟用手動管理", exact: true }).click();
  assert.equal(await toggle.isChecked(), manual);
  await dialog.getByRole("button", { name: save ? "儲存" : "取消", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
}
async function closeMigration(page) {
  const dialog = page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true });
  if (!await page.evaluate(() => SpellManagement.isManual())) {
    assert.equal(await dialog.count(), 0, "safe automatic migration stays quiet");
  }
  if (await dialog.isVisible()) {
    assert.match(await dialog.innerText(), /新版法術系統已支援自動管理，並會分別保存不同職業的法術清單。/);
    assert.match(await dialog.innerText(), /無法安全轉換為自動管理/);
    assert.match(await dialog.innerText(), /同名法術會合併，法術來源與免費施法次數請自行確認。/);
    assert.match(await dialog.innerText(), /先匯出 JSON 備份。.*再清除紀錄並重新創角。/s);
    await dialog.getByRole("button", { name: "知道了", exact: true }).click();
  }
}

async function verifyMigrationRules(browser, url) {
  const page = await browser.newPage();
  await disableClassPrompts(page);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.SpellManagement?.getEntries);
    const base = { class: "wizard", level: "5", background: "soldier", race: "human" };
    const legacy = { ...base, "level1spells-area-spell-0": "detect-magic", "level1spells-area-class-0": "wizard",
      __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "ice-storm"] } };
    await apply(page, modern(base, [player("mage-armor", "wizard")]));
    await apply(page, legacy); await closeMigration(page);
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), false);
    assert.deepEqual(await playerIds(page), ["detect-magic"], "incoming legacy choices override local class memory");
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().wizardSpellIds), ["detect-magic", "ice-storm"]);
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().manualSpellIds), []);
    const migrationNotice = page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true });
    for (const bookId of ["cure-wounds", "unknown-old-book"]) {
      await apply(page, { ...legacy, __wizardSpellbook: { version: 1, spellIds: [bookId] } });
      await migrationNotice.waitFor();
      await closeMigration(page);
      assert.equal(await page.evaluate(() => SpellManagement.isManual()), true, "foreign or unknown legacy book forces manual mode");
      assert.deepEqual(await page.evaluate(() => Spellbook.getState().wizardSpellIds), []);
      assert.deepEqual(await page.evaluate(() => Spellbook.getState().manualSpellIds), [bookId]);
    }
    const mixed = { ...legacy, "level1spells-area-spell-1": "cure-wounds", "level1spells-area-class-1": "cleric" };
    await apply(page, mixed);
    await migrationNotice.waitFor();
    await closeMigration(page);
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), true);
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().manualSpellIds), ["detect-magic", "ice-storm"]);
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().wizardSpellIds), []);
    assert(await page.evaluate(() => Spellbook.getRitualEntries().some(e => e.spellId === "detect-magic") === false),
      "prepared ritual is not duplicated from the manual book");
    await page.evaluate(() => SpellManagement.removePlayerSpell("detect-magic"));
    assert(await page.evaluate(() => Spellbook.getRitualEntries().some(e => e.spellId === "detect-magic")),
      "tabletop rituals read the migrated manual book");
    const migrated = await page.evaluate(() => collectStateObject());
    await apply(page, migrated);
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), true, "new manual preference survives restore");
    assert.equal(await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).count(), 0, "modern manual data does not repeat the migration notice");
    await apply(page, { ...base, background: "acolyte", "derived-feat-background-magic-initiate-level-1": "cure-wounds",
      "level1spells-area-spell-0": "detect-magic", "level1spells-area-class-0": "wizard" });
    await closeMigration(page);
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), false, "Magic Initiate sources do not count as foreign player selections");
    assert(await page.evaluate(() => SpellManagement.getSourceEntries().some(e => e.spellId === "cure-wounds")));
    const free = await page.evaluate(() => {
      const entry = SpellManagement.getSourceEntries().find(e => e.spellId === "cure-wounds");
      SpellManagement.setFreeUse(entry.sourceKey, 0, true);
      return { entry, key: entry.sourceKey };
    });
    await page.evaluate(async () => { SpellManagement.clearMemories(); await SpellManagement.setManual(true, { confirm: false }); });
    const manualState = await page.evaluate(() => collectStateObject());
    manualState.__spellManagement.entries.push({ ...free.entry, sourceKey: "second-source", freeUses: 2 });
    manualState.__spellManagement.freeUses["second-source"] = 1;
    await apply(page, manualState);
    assert.equal((await activeIds(page)).filter(id => id === "cure-wounds").length, 1, "manual spells deduplicate across sources");
    assert.equal(await page.locator(".free-spell-use-check").count(), 0);
    const result = await page.evaluate(key => {
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells");
      const entry = TabletopSpells.getSelectedSpellEntries().find(e => e.spellId === "cure-wounds");
      const before = JSON.stringify(SpellManagement.getState().freeUses);
      const options = TabletopMode.getSpellCastOptions({ ...entry, freeUseControls: [{ canonical: { id: "stale-free", checked: false } }] });
      const cast = TabletopMode.commitSpellCastResource(entry, { method: "free", resourceId: "stale-free" });
      return { methods: options.methods.map(m => m.id), rejected: !cast.ok, unchanged: before === JSON.stringify(SpellManagement.getState().freeUses),
        used: SpellManagement.getFreeUse(key, 0), archived: SpellManagement.getState().freeUses["second-source"] };
    }, free.key);
    assert(!result.methods.includes("free")); assert(result.methods.includes("slot"));
    assert.equal(result.rejected, true); assert.equal(result.unchanged, true); assert.equal(result.used, true);
    assert.equal(result.archived, 1, "manual mode keeps the archived used count");
    assert.equal(await page.locator(".tabletop-spell-card__uses").count(), 0);
    await page.evaluate(() => SpellManagement.setManual(false, { confirm: false }));
    assert(await page.locator(".free-spell-use-check").count() > 0, "automatic mode restores source controls");
    assert.equal(await page.evaluate(key => SpellManagement.getFreeUse(key, 0), free.key), true);
    for (const [data, expectedManual] of [[legacy, false], [mixed, true]]) {
      for (const method of ["autosave", "json"]) {
        const incoming = { ...data, "gear-extra": `migration-${method}-${expectedManual}` };
        if (method === "autosave") {
          await page.evaluate(async data => {
            cancelPendingAutosaveForClear();
            await WorkspaceCharacters.save(data);
          }, incoming);
          await reloadAsOwner(page);
        } else {
          await page.locator("#import-json-file").setInputFiles({ name: "legacy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(incoming)) });
          await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
        }
        await page.waitForFunction(({ marker, expectedManual }) => window.SpellManagement
          && document.getElementById("gear-extra").value === marker
          && !sessionStorage.getItem("dnd.pendingJsonImport.v1")
          && SpellManagement.isManual() === expectedManual, { marker: incoming["gear-extra"], expectedManual });
        const notice = page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true });
        if (expectedManual) await notice.waitFor();
        assert.equal(await notice.count(), expectedManual ? 1 : 0, `${method} warns only for forced manual migration`);
        await closeMigration(page);
        await page.waitForFunction(() => WorkspaceCharacters.getActive()?.state.__spellManagement?.version === 2);
        await reloadAsOwner(page);
        await waitForLoadedSheet(page);
        assert.equal(await notice.count(), 0, `${method} migration notice does not repeat after reload`);
      }
    }
    for (const outcome of [true, false]) {
      const settled = await page.evaluate(async ({ old, replacement, outcome }) => {
        const save = window.saveAllFields;
        let resolveSave;
        window.saveAllFields = () => new Promise(resolve => { resolveSave = resolve; });
        try {
          applyStateObject(old);
          applyStateObject(replacement);
          resolveSave(outcome);
          await Promise.resolve();
          return { writable: SpellManagement.canPersistCurrentState(), manual: SpellManagement.isManual() };
        } finally { window.saveAllFields = save; }
      }, { old: mixed, replacement: modern({ ...base, "manual-spell-management": true }), outcome });
      assert.deepEqual(settled, { writable: true, manual: true }, "an older migration save cannot alter the current spell state");
      assert.equal(await migrationNotice.count(), 0, "an older completed migration cannot interrupt the current character");
    }
    console.log("Migration policy: auto/manual classification, book ownership, incoming precedence, source deduplication and manual free-use isolation passed.");
  } finally { await page.close(); }
}

async function verifyManualSourceIsolation(browser, url) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  try {
    await gotoWorkspaceSheet(page, url);
    const base = { class: "wizard", level: "5", background: "sage", race: "elf", "elf-lineage": "high_elf",
      "high-elf-cantrip": "light", "manual-spell-management": true,
      "derived-feat-background-magic-initiate-cantrip-1": "mage-hand",
      "derived-feat-background-magic-initiate-level-1": "shield" };
    await apply(page, modern(base, [player("detect-magic", "wizard")]));
    assert.equal(await page.locator("#high-elf-cantrip").isDisabled(), true);
    for (const background of ["sage", "acolyte"]) {
      await selectCharacter(page, "background", background);
      await page.evaluate(() => showTab("basic"));
      const controls = page.locator("#feats-area .magic-initiate-controls");
      assert(await controls.count() > 0);
      for (const control of await controls.all()) assert.equal(await control.isVisible(), false);
      assert(await page.locator("#manual-spell-hint-basic").isVisible());
      assert.equal(await page.evaluate(() => buildPdfPrecheckMessages().some(i => /魔法學徒.*法術/.test(i.message))), false);
    }
    await page.locator("#manual-feat-management").check();
    await page.locator("#feat-add-empty").click();
    await page.selectOption("#feat-0-category", "origin");
    await page.selectOption("#feat-0", "魔法學徒");
    assert.equal(await page.locator("#feats-area .magic-initiate-controls:visible").count(), 0);
    assert(await page.locator('#feats-area select:not([id*="magic-initiate"]):enabled').count() > 0, "manual feats remain editable");
    for (const [race, option, lineage] of [["elf", "elf-lineage", "wood_elf"], ["tiefling", "tiefling-legacy", "infernal"], ["gnome", "gnome-lineage", "forest_gnome"], ["human", null, null]]) {
      await selectCharacter(page, "race", race);
      if (option) await page.evaluate(({ option, lineage }) => { const control = document.getElementById(option); control.value = lineage; control.dispatchEvent(new Event("change", { bubbles: true })); }, { option, lineage });
      for (const level of ["1", "3", "5"]) await selectCharacter(page, "level", level);
      assert.deepEqual(await activeIds(page), ["detect-magic"], `${race} and level changes leave manual spells alone`);
    }
    for (const state of [
      { class: "cleric", "cleric-trickster": true },
      { class: "druid", "druid-shaman": true },
      { class: "bard", level: "6" },
      { class: "paladin", "paladin-blessed-warrior": true },
      { class: "ranger", "ranger-druidic-warrior": true },
      { class: "fighter", "feat-choice-fighter-level-4": "魔法學徒" },
      { class: "warlock" }
    ]) {
      await apply(page, modern({ ...base, ...state }, [player("detect-magic", "wizard")]));
      await page.evaluate(() => { showTab("basic"); openCharacterFeatures("class"); });
      const modal = page.locator("#character-features-modal");
      assert.equal(await modal.locator(".class-feature-mission-cantrip:visible, #bard-magical-discoveries:visible, .class-feature-additional-choices:visible").count(), 0);
      assert.equal(await modal.locator(".manual-spell-source-hint").count(), 0);
      assert.equal(await page.evaluate(() => getClassFeatureChoiceIssues().some(i => /(?:戲法|魔法發現法術|魔法學徒法術).*尚未/.test(i.message))), false);
      if (state.class === "warlock") {
        await modal.locator('[data-feature-tab="invocations"]').click();
        await modal.locator('input[data-invocation-name="書之魔契"]').check();
        assert.equal(await page.locator(".spellbook-tome-manager").count(), 0, "manual Tome selection never opens an automatic spell picker");
        assert.equal(await modal.locator("[data-invocation-cantrip-settings]:visible").count(), 0);
        await modal.locator('input[data-invocation-name="苦痛魔爆"]').first().check();
        assert.equal(await page.evaluate(() => {
          const select = getInvocationCantripSelects()[0];
          select.value = "fire-bolt"; // A former Tome cantrip need not be on the warlock list.
          SpellManagement.setPlayerEntries(SpellManagement.getPlayerEntries());
          const saved = collectStateObject(); applyStateObject(saved);
          return getInvocationCantripSelects()[0].value;
        }), "fire-bolt", "hidden invocation targets survive manual list edits and restore");
        const restored = await page.evaluate(() => {
          const checked = collectStateObject();
          applyStateObject(checked);
          const input = document.querySelector('input[data-invocation-name="書之魔契"]');
          const selected = input.checked;
          input.checked = false; input.dispatchEvent(new Event("change", { bubbles: true }));
          setPactTomeSpellSelection({ cantrips: ["light", "mage-hand", "guidance"], rituals: ["detect-magic", "identify"] });
          const share = collectShareState();
          applyStateObject(share);
          return { selected, unchecked: !document.querySelector('input[data-invocation-name="書之魔契"]').checked,
            savedFalse: share.__pactTomeInvocationSelected === false };
        });
        assert.deepEqual(restored, { selected: true, unchecked: true, savedFalse: true }, "Tome checkbox is independent from hidden spell choices and survives sharing");
      }
      await page.keyboard.press("Escape");
      assert.deepEqual(await activeIds(page), ["detect-magic"]);
    }
    // 背景魔法學徒屬於自動那套專長；自行管理那套沒有來源列。
    await apply(page, modern({ ...base, "manual-feat-management": false }, [player("detect-magic", "wizard")]));
    const saved = await page.evaluate(async () => { await saveAllFields(); return collectStateObject(); });
    await reloadAsOwner(page); await waitForLoadedSheet(page); await closeMigration(page);
    assert.equal(await page.locator("#high-elf-cantrip").isDisabled(), true);
    await apply(page, saved);
    await page.evaluate(() => SpellManagement.setManual(false, { confirm: false }));
    assert.equal(await page.locator("#high-elf-cantrip").isDisabled(), false);
    assert.equal(await page.locator("#high-elf-cantrip").inputValue(), "light");
    assert.equal(await page.locator("#derived-feat-background-magic-initiate-level-1").inputValue(), "shield");
    assert((await activeIds(page)).includes("shield"), "returning to automatic mode restores source spells");
    assert.deepEqual(errors, []);
    console.log("Manual source isolation: race/level, both feat modes, background, class/Tome controls, reminders, persistence and automatic restoration passed.");
  } finally { await page.close(); }
}

async function verifySynchronousRestore(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  await disableClassPrompts(page);
  await page.addInitScript(() => {
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries);
    const state = modern({ class: "druid", level: "8", background: "acolyte", race: "tiefling",
      "druid-land": "polar", "tiefling-legacy": "infernal", "spellcasting-ability": "wis",
      mainHand: "匕首", offHand: "", str: "10", dex: "16", "weapon-attack-automation": true,
      "derived-feat-background-magic-initiate-cantrip-1": "light",
      "derived-feat-background-magic-initiate-cantrip-2": "guidance",
      "derived-feat-background-magic-initiate-level-1": "bless"
    }, ["mending", "cure-wounds", "lesser-restoration", "dispel-magic", "blight"].map(id => player(id, "druid")));
    await apply(page, state);
    const result = await page.evaluate(async () => {
      document.getElementById("spellslot1-1").checked = true;
      // 存檔只記每組勾了幾格、讀檔從左邊填回，所以這裡勾的都是每組的第一格。
      document.getElementById("spellslot3-1").checked = true;
      const free = document.querySelector(".free-spell-use-check");
      if (free) free.checked = true;
      const state = collectStateObject();
      const ids = Array.from(document.querySelectorAll(".free-spell-use-check"), box => box.id);
      const read = () => ({
        attacks: ["atk-main-name", "atk-main-hit", "atk-main-dmg"].map(id => document.getElementById(id).value),
        loadout: document.getElementById("equipment-loadout-summary-content").textContent,
        spellList: document.getElementById("spell-current-list").textContent,
        spells: SpellManagement.getEntries().map(entry => [entry.sourceKey, entry.spellId, entry.spellClass]),
        slots: ["spellslot1-1", "spellslot3-1"].map(id => document.getElementById(id).checked),
        uses: ids.map(id => [id, document.getElementById(id)?.checked])
      });
      const expected = read();
      applyStateObject({ class: "wizard", level: "8", background: "soldier", race: "human", mainHand: "", str: "8", dex: "8",
        __spellManagement: { version: 2, manual: false, entries: [] } });
      const missing = ids.filter(id => !document.getElementById(id));
      const reversed = Object.entries(state).reverse().filter(([id]) => !/^atk-(?:main|off)-(?:name|hit|dmg)$/.test(id));
      applyStateObject(Object.fromEntries(reversed));
      const immediate = read(), collected = collectStateObject();
      await saveAllFields();
      const saved = WorkspaceCharacters.getActive().state;
      const pick = data => ({ management: data.__spellManagement,
        fields: Object.fromEntries(["__spellSlotsUsed", "__raceResourcesUsed", "mainHand", "str", "dex", "atk-main-name", "atk-main-hit", "atk-main-dmg"].map(id => [id, data[id]])) });
      const { pendingSave, ...nested } = withCharacterUpdateBatch(() => withCharacterUpdateBatch(() => {
        applyStateObject({ class: "wizard", level: "1", background: "soldier", race: "human",
          __spellManagement: { version: 2, manual: false, entries: [] } });
        applyStateObject(state);
        updateSpellsByClassLevel(); updatePickedSpellBoxes();
        // Collection and saving inside an outer batch must settle the display
        // and preserve consumed slots/uses before that outer callback returns.
        const collected = collectStateObject(), pendingSave = saveAllFields();
        return { immediate: read(), collected: pick(collected), pendingSave };
      }));
      await pendingSave;
      return { expected, immediate, missing, state: pick(state), collected: pick(collected), saved: pick(saved),
        nested: { ...nested, saved: pick(WorkspaceCharacters.getActive().state) } };
    });
    assert(result.missing.length > 0, "fixture removes source-use controls before restoring sources");
    assert.deepEqual(result.expected.slots, [true, true]);
    assert(result.expected.uses.some(([, value]) => value), "fixture includes consumed free casting");
    assert.equal(result.expected.attacks[0], "匕首");
    assert.match(result.expected.loadout, /匕首/u);
    assert.match(result.expected.spellList, /德魯伊/u);
    assert(result.expected.attacks.slice(1).every(Boolean));
    assert.deepEqual(result.immediate, result.expected, "reverse-order restore completes all derived values synchronously");
    assert.deepEqual(result.collected, result.state);
    assert.deepEqual(result.saved, result.state);
    assert.deepEqual(result.nested.immediate, result.expected, "nested batch remains immediately readable");
    assert.deepEqual(result.nested.collected, result.state);
    assert.deepEqual(result.nested.saved, result.state);

    // 法表不變時重算專長只要更新「已準備」標記，避免一再替換所有 option。
    const magicChoices = await page.evaluate(() => {
      const controls = ["cantrip-1", "cantrip-2", "level-1"].map(field =>
        document.getElementById("derived-feat-background-magic-initiate-" + field));
      const selected = controls.map(select => select.selectedOptions[0]);
      controls.forEach(select => markPreparedSpellOptions(select, new Set()));
      syncDerivedFeatRows();
      return controls.map((select, index) => [select.value, select.selectedOptions[0] === selected[index],
        select.selectedOptions[0].textContent.endsWith("（已準備）")]);
    });
    assert.deepEqual(magicChoices, [["light", true, true], ["guidance", true, true], ["bless", true, true]]);

    // 快速創角等入口在首次開啟裝備頁前就能查規則。用已還原的匕首按鈕觸發同一個事件。
    const rule = await page.locator("#equipment-loadout-summary-content .weapon-rule-link").first().evaluate(button => {
      const { weaponRule, weaponRuleKind } = button.dataset;
      button.click();
      return { title: weaponRule, text: WEAPON_RULE_DESCRIPTIONS[weaponRuleKind][weaponRule] };
    });
    const popup = page.locator("#weaponRulePopup");
    assert.equal(await popup.isVisible(), true, "weapon rules work before the first equipment visit");
    assert.equal(await popup.locator(".title").textContent(), rule.title);
    assert.equal(await popup.locator(".monster-detail-line").textContent(), rule.text);
    await page.keyboard.press("Escape");
    assert.equal(await popup.isVisible(), false);

    const tabs = await page.evaluate(() => {
      const before = collectStateObject();
      const links = () => document.querySelectorAll("#equipment-notes-section .equipment-item-link");
      const lazy = links().length === 0;
      showTab("spells");
      showTab("equipment");
      const first = links()[0];
      showTab("basic");
      showTab("equipment");
      return { lazy, retained: Boolean(first) && links()[0] === first, before, after: collectStateObject() };
    });
    assert.equal(tabs.lazy, true, "restoring hidden sheet fields does not build the equipment catalog");
    assert.equal(tabs.retained, true, "the first equipment visit builds the catalog once");
    assert.deepEqual(tabs.after, tabs.before, "opening restored tabs leaves the saved character unchanged");
    const catalog = page.locator("#equipment-notes-section");
    await catalog.locator(":scope > details > summary").click();
    await catalog.locator(".equipment-catalog-details > summary").first().click();
    const property = catalog.locator('[data-weapon-catalog="simple"] .weapon-rule-link').first();
    await property.click();
    assert.equal(await popup.isVisible(), true);
    assert.equal(await popup.locator(".title").textContent(), await property.getAttribute("data-weapon-rule"));
    await page.keyboard.press("Escape");

    await apply(page, modern({ class: "warlock", level: "8", background: "acolyte",
      __pactTomeInvocationSelected: true,
      __pactTomeSpellSelection: { cantrips: ["fire-bolt", "light", "guidance"], rituals: ["detect-magic", "identify"] },
      "derived-feat-background-magic-initiate-cantrip-1": "light",
      "derived-feat-background-magic-initiate-cantrip-2": "guidance",
      "derived-feat-background-magic-initiate-level-1": "bless"
    }, [player("eldritch-blast", "warlock")]));
    const tome = await page.evaluate(async () => {
      const checkbox = document.querySelector('input[data-invocation-name="苦痛魔爆"]');
      checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true }));
      const target = getInvocationCantripSelects()[0];
      target.value = "fire-bolt"; syncInvocationCantripSelections({ notify: false });
      const checkboxId = checkbox.id, targetId = target.id;
      const pick = data => ({ target: data[targetId], invocation: data[checkboxId],
        backgroundClass: data["derived-feat-background-magic-initiate-class"],
        backgroundChoices: ["cantrip-1", "cantrip-2", "level-1"].map(key => data[`derived-feat-background-magic-initiate-${key}`]),
        sources: data.__spellManagement.entries.filter(entry => ["pact-tome", "magic-initiate"].includes(entry.spellSource))
          .map(entry => [entry.spellSource, entry.sourceKey, entry.spellId, entry.spellClass]) });
      const state = collectStateObject(), expected = pick(state);
      applyStateObject({ class: "wizard", level: "1", background: "soldier", race: "human",
        __spellManagement: { version: 2, manual: false, entries: [] } });
      const { pendingSave, ...restored } = withCharacterUpdateBatch(() => {
        applyStateObject(Object.fromEntries(Object.entries(state).reverse()));
        const immediate = pick(collectStateObject()), shared = pick(collectShareState());
        return { immediate, shared, pendingSave: saveAllFields() };
      });
      await pendingSave;
      return { expected, restored: { ...restored, saved: pick(WorkspaceCharacters.getActive().state) }, after: pick(collectStateObject()) };
    });
    assert.equal(tome.expected.target, "fire-bolt", "fixture uses a Tome cantrip as the automatic invocation target");
    assert.equal(tome.expected.invocation, true);
    assert.equal(tome.expected.backgroundClass, "cleric", "background establishes its default Magic Initiate spell list");
    assert.deepEqual(tome.expected.backgroundChoices, ["light", "guidance", "bless"]);
    assert.equal(tome.expected.sources.filter(entry => entry[0] === "pact-tome").length, 5);
    assert.equal(tome.expected.sources.filter(entry => entry[0] === "magic-initiate").length, 3);
    for (const [operation, snapshot] of Object.entries(tome.restored)) {
      assert.deepEqual(snapshot, tome.expected, `Tome sources and invocation target are complete for immediate ${operation} inside an outer batch`);
    }
    assert.deepEqual(tome.after, tome.expected, "outer-batch completion preserves the restored invocation target");
    assert.deepEqual(errors, []);
    console.log("Synchronous restore: reversed sources, consumed uses/slots, derived attacks, Tome invocation targets, immediate collection/share and autosave passed.");
  } finally { await page.close(); }
}

async function verifyClearPreparedSpells(page) {
  await apply(page, modern({ class: "druid", level: "8", background: "acolyte", race: "tiefling",
    "druid-land": "polar", "tiefling-legacy": "infernal", "spellcasting-ability": "wis",
    "derived-feat-background-magic-initiate-cantrip-1": "light",
    "derived-feat-background-magic-initiate-cantrip-2": "guidance",
    "derived-feat-background-magic-initiate-level-1": "bless",
    __wizardSpellbook: { version: 2, wizardSpellIds: ["detect-magic", "mage-armor"], manualSpellIds: [] }
  }, ["mending", "cure-wounds", "lesser-restoration", "dispel-magic", "blight"].map(id => player(id, "druid"))));
  await page.evaluate(() => {
    // 存檔只記每組勾了幾格、讀檔從左邊填回：勾每組的第一格，匯出再匯入後畫面才會完全相同。
    document.getElementById("spellslot1-1").checked = true; document.getElementById("spellslot3-1").checked = true;
    const use = document.querySelector(".free-spell-use-check"); if (use) use.checked = true;
  });
  const snapshot = () => page.evaluate(() => ({ entries: SpellManagement.getEntries(), book: Spellbook.getState(),
    slots: [...document.querySelectorAll("#spell-slot-management-wrap input:not(.spell-slot-placeholder)")].map(box => box.checked),
    uses: [...document.querySelectorAll(".free-spell-use-check")].map(box => [box.id, box.checked]) }));
  const original = await snapshot();
  for (const source of ["race", "class", "subclass", "magic-initiate"]) assert(original.entries.some(entry => entry.spellSource === source), `${source} fixed spells exist`);
  assert.deepEqual(await page.evaluate(() => TabletopMode.getCanonicalSpellSlotGroups().find(group => group.level === 3)?.controls.map(control => [control.id, control.checked, control.disabled])),
    [["spellslot3-1", true, false], ["spellslot3-2", false, false], ["spellslot3-3", false, false]]);
  const button = page.locator("#spell-prepare"), dialog = pickerDialog(page);
  await button.focus(); await page.keyboard.press("Enter");
  assert.equal(await dialog.locator('.app-dialog__actions').getByRole("button", { name: "清空準備", exact: true }).count(), 1);
  await dialog.locator(".spell-prepared-clear").click();
  assert.deepEqual(await snapshot(), original, "clear changes only the draft");
  await page.keyboard.press("Escape"); assert.deepEqual(await snapshot(), original);
  assert.equal(await button.evaluate(el => el === document.activeElement), true);
  await button.click(); await dialog.locator(".spell-prepared-clear").click();
  await dialog.getByRole("button", { name: "取消", exact: true }).click(); assert.deepEqual(await snapshot(), original);
  await button.click(); await dialog.locator(".spell-prepared-clear").click();
  await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  const cleared = await snapshot();
  assert.deepEqual(cleared.entries, original.entries.filter(entry => entry.spellSource || entry.level === 0));
  assert.deepEqual(cleared.book, original.book); assert.deepEqual(cleared.uses, original.uses); assert.deepEqual(cleared.slots, original.slots);
  assert.equal(await page.locator("#spell-prepared-counts").count(), 0, "counts live in the preparation manager");
  await page.evaluate(async () => { const json = JSON.parse(JSON.stringify(collectStateObject())); applyStateObject(json); await saveAllFields(); });
  assert.deepEqual(await snapshot(), cleared, "new JSON keeps clear result and protected resources");
  const reloadUrl = new URL(await page.url()); reloadUrl.searchParams.set("analytics", "owner");
  await page.goto(reloadUrl.href); await waitForLoadedSheet(page);
  assert.deepEqual(await snapshot(), cleared, "autosave keeps clear result and protected resources");
  await apply(page, modern({ class: "wizard", level: "8", __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "mage-armor"] } }, [player("detect-magic", "wizard")]));
  await button.click(); await dialog.locator(".spell-prepared-clear").click(); await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ["detect-magic", "mage-armor"]);
  assert.equal(await page.evaluate(() => Spellbook.getRitualEntries().some(entry => entry.spellId === "detect-magic")), true);
  console.log("Clear preparation: draft/cancel/Escape, four rings, protected sources/cantrips/book/resources and restore passed.");
}

async function verifySpellOverview(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  const page = await context.newPage();
  await disableClassPrompts(page);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const card = ring => page.locator(`[data-spell-disclosure="${ring}"]`);
  const toggle = ring => card(ring).locator(".spell-overview-toggle");
  const fixture = modern({ class: "druid", level: "8", background: "acolyte", race: "tiefling",
    "druid-land": "polar", "tiefling-legacy": "infernal", "spellcasting-ability": "wis",
    mainHand: "匕首", "weapon-attack-automation": true,
    "derived-feat-background-magic-initiate-cantrip-1": "light",
    "derived-feat-background-magic-initiate-cantrip-2": "guidance",
    "derived-feat-background-magic-initiate-level-1": "bless"
  }, ["mending", "cure-wounds", "lesser-restoration", "dispel-magic", "blight"].map(id => player(id, "druid")));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.SpellManagement?.getEntries);
    await apply(page, fixture);
    const privateCount = await page.evaluate(() => SpellCatalog.privateSpellCount);
    assert.equal(await page.locator("#spell-list-status-note").textContent(), privateCount
      ? `本機法術庫另含 ${privateCount} 道私人法術。` : "本頁僅提供 SRD 法術；部分 PHB 專屬內容未列入。");
    assert.equal(await page.locator("#manual-spell-management").count(), 0, "manual toggle moved into the preparation dialog");
    assert.equal(await page.locator("#no-spell-slots-message").isVisible(), false, "characters with slots hide the no-slot message");
    for (const ring of ["cantrips", "1", "2", "3", "4"]) {
      assert.equal(await card(ring).isVisible(), true);
      assert.equal(await toggle(ring).getAttribute("aria-expanded"), "true");
      await toggle(ring).click();
      assert.equal(await card(ring).locator(".spell-picked-content").isVisible(), false);
      assert.equal(await card(ring).isVisible(), true, "collapsed frame remains visible");
      await toggle(ring).focus(); await page.keyboard.press("Enter");
      assert.equal(await toggle(ring).getAttribute("aria-expanded"), "true");
    }
    await page.waitForFunction(() => getComputedStyle(document.getElementById("picked-cantrips")).gridTemplateColumns.split(" ").length > 1);
    // 各環清單的欄數是量出來的（依卡片寬度），格線欄數要與量到的一致。
    await page.waitForFunction(() => [...document.querySelectorAll("#spell-picked-grid-wrap .spell-picked-box:not([hidden]) .spell-picked-content")].every(list =>
      getComputedStyle(list).gridTemplateColumns.split(" ").length === Number(list.dataset.spellColumns)));
    assert.equal(await page.locator("#picked-cantrips .spell-picked-jump").first().evaluate(el => getComputedStyle(el).textDecorationStyle), "solid", "sheet spell links use a solid underline");
    assert.equal(await page.locator("#main-content .weapon-rule-link").first().evaluate(el => getComputedStyle(el).textDecorationStyle), "solid");
    assert.equal(await page.locator("#atk-main-hit").evaluate(el => getComputedStyle(el).textDecorationStyle), "solid");
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    assert.equal(await page.locator("#main-content .weapon-rule-link").first().evaluate(el => getComputedStyle(el).textDecorationStyle), "dotted", "shared tabletop link styling remains unchanged");
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("spells"); });
    assert.equal(await page.evaluate(() => [...document.querySelectorAll(".spell-picked-content")].every(list => {
      const flags = [...list.querySelectorAll(".spell-picked-item")].map(item => Boolean(item.querySelector(".spell-picked-source-tag")));
      return flags.every((value, index) => !value || flags.slice(0, index).every(Boolean));
    })), true, "automatic sources precede player spells in every ring");
    const firstSpell = page.locator("#picked-level1 [data-spell-read]").first();
    await firstSpell.click();
    assert.equal(await page.getByRole("dialog").isVisible(), true);
    await page.keyboard.press("Escape");
    assert.equal(await firstSpell.evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator(".free-spell-use-check").first().isVisible(), false);
    assert.equal(await page.evaluate(() => {
      const entry = SpellManagement.getEntries({ availableOnly: true }).find(entry => getFreeSpellUseSpec(entry));
      const spec = getFreeSpellUseSpec(entry);
      SpellManagement.setFreeUse(spec.key, 0, true);
      return getSpellFreeUseControls(entry)[0].canonical.checked && collectStateObject().__spellManagement.freeUses[spec.key] === 1;
    }), true, "hidden free-use controls retain canonical operations and saved consumption");
    const slotGroups = await page.evaluate(() => TabletopMode.getCanonicalSpellSlotGroups());
    await toggle("1").click();
    await page.locator("#spellslot1-1").check();
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false", "slot clicks do not toggle names");
    assert.equal(await page.locator("#spellslot1-1").isChecked(), true);
    assert.equal(await toggle("2").getAttribute("aria-expanded"), "true", "rings collapse independently");
    assert.deepEqual(await page.evaluate(() => TabletopMode.getCanonicalSpellSlotGroups().map(group => group.controls.map(control => control.id))),
      slotGroups.map(group => group.controls.map(control => control.id)), "collapse preserves tabletop slots");
    assert.equal(await page.evaluate(async () => {
      await saveAllFields();
      return [collectStateObject(), collectShareState(), WorkspaceCharacters.getActive().state]
        .every(state => !JSON.stringify(state).includes("spellOverviewDisclosure"));
    }), true, "layout preference is excluded from character/autosave/share data");
    await gotoWorkspaceSheet(page, url);
    await apply(page, fixture);
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false", "reload retains browser preference");
    await apply(page, modern({ class: "wizard", level: "8" }));
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false", "characters share layout preference");
    await toggle("1").focus(); await page.keyboard.press("Space");
    assert.equal(await page.locator("#picked-level1").innerText(), "未準備此環法術");
    await page.evaluate(() => { window.__overviewSetItem = dndStorage.setItem; dndStorage.setItem = () => false; });
    await toggle("1").click();
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false", "storage failure still permits toggling");
    await page.evaluate(() => { dndStorage.setItem = window.__overviewSetItem; delete window.__overviewSetItem; });
    await toggle("1").click();
    await apply(page, fixture);
    for (const uiTheme of ["classic", "warm"]) for (const theme of ["light", "dark"]) {
      await page.evaluate(({ uiTheme, theme }) => { document.documentElement.dataset.uiTheme = uiTheme; document.documentElement.dataset.theme = theme; }, { uiTheme, theme });
      for (const [width, columns] of [[1100, 4], [720, 4], [719, 2], [600, 2], [400, 2], [399, 1], [360, 1], [320, 1]]) {
        await page.setViewportSize({ width, height: 850 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal((await ringCardRows(page))[0].length, columns, `${width}px puts ${columns} ring cards in the first row`);
        assert.equal(await page.locator("#spell-overview-management-wrap").evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, `${uiTheme}/${theme}/${width} fits`);
        assert.equal(await page.locator("#spellslot1-1").evaluate(el => el.getBoundingClientRect().width), 20);
        assert.equal(await page.evaluate(() => [...document.querySelectorAll(".spell-picked-content")].every(list => {
          if (!list.children.length) return true;
          const style = getComputedStyle(list), columns = style.gridTemplateColumns.split(" ").length;
          const items = [...list.children], positions = items.map(item => item.getBoundingClientRect());
          if (Math.abs(parseFloat(style.columnGap) / parseFloat(style.fontSize) - 1.2) > 0.01) return false;
          return items.every((item, index) => item.scrollWidth <= item.clientWidth + 1
            && Math.abs(positions[index].left - positions[index % columns].left) < 1
            && (columns === 1 || positions[index].height <= parseFloat(style.lineHeight) + 1));
        })), true, "all rows align; names fit without wrapping unless one column remains");
      }
    }
    await verifyPackedSpellNames(page);
    await verifySpellRingLayout(page);
    await apply(page, modern({ class: "fighter", level: "1", background: "acolyte",
      "derived-feat-background-magic-initiate-cantrip-1": "light",
      "derived-feat-background-magic-initiate-cantrip-2": "guidance",
      "derived-feat-background-magic-initiate-level-1": "bless" }));
    assert.equal(await card("1").isVisible(), true, "source spell retains frame without slots");
    assert.equal(await page.locator("#spellslot1-row").isVisible(), false);
    assert.equal(await card("2").isVisible(), false, "empty ring without slots is hidden");
    await apply(page, modern({ class: "fighter", level: "1", race: "elf", "elf-lineage": "high_elf", "high-elf-cantrip": "light" }));
    assert.equal(await page.locator("#spell-picked-grid-wrap").isVisible(), false, "cantrip-only character has no ring frames");
    for (const width of [1100, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      assert.equal(await page.locator("#no-spell-slots-message").isVisible(), true, "cantrip-only character retains no-slot message");
      assert.equal(await page.locator("#no-spell-slots-message").evaluate(el => {
        const heading = el.previousElementSibling;
        return heading.classList.contains("spell-slot-heading")
          && el.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom
          && el.getBoundingClientRect().right <= innerWidth;
      }), true, `no-slot message sits below management heading at ${width}px`);
    }
    await apply(page, modern({ class: "fighter", level: "1" }));
    assert.equal(await page.locator("#spell-slot-management-wrap").isVisible(), false);
    assert.equal(await card("cantrips").isVisible(), false);
    await page.evaluate(() => { dndStorage.setItem("dnd.spellOverviewDisclosure.v1", "invalid JSON"); });
    await gotoWorkspaceSheet(page, url);
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "true", "invalid preference falls back to expanded");
    assert.equal(await page.evaluate(() => APP_STORAGE_KEYS.includes("dnd.spellOverviewDisclosure.v1")), true, "clear records includes preference");
    assert.deepEqual(errors, []);
    console.log("Spell overview: disclosure/keyboard/browser memory, source ordering, empty/no-slot frames, hidden free uses, data isolation, packed names/1.2em gaps and 720/400 boundaries across themes passed.");
  } finally { await context.close(); }
}

async function verifyPackedSpellNames(page) {
  const cantrips = ["light", "mage-hand", "fire-bolt", "mending"].map(id => player(id, "wizard"));
  cantrips[0].sourceTag = "自動來源";
  const leveled = ["cure-wounds", "bless", "shield", "detect-magic", "aid", "lesser-restoration"].map(id => player(id, "wizard"));
  const state = entries => modern({ class: "wizard", level: "8", "manual-spell-management": true,
    __wizardSpellbook: { version: 1, spellIds: [] } }, entries);
  const waitColumns = async (id, count) => page.waitForFunction(({ id, count }) =>
    document.getElementById(id).dataset.spellColumns === String(count), { id, count });
  await page.setViewportSize({ width: 320, height: 850 });
  await apply(page, state([...cantrips, ...leveled]));
  await waitColumns("picked-cantrips", 2);
  assert.equal(await page.locator("#picked-cantrips").evaluate(el => {
    const widths = getComputedStyle(el).gridTemplateColumns.split(" ").map(parseFloat);
    return widths[0] > widths[1] + 20;
  }), true, "unequal column widths preserve room for two cantrips");
  const longCantrips = cantrips.map(entry => ({ ...entry }));
  longCantrips[3].sourceTag = "非常長的來源標籤".repeat(6);
  await apply(page, state([...longCantrips, ...leveled]));
  await waitColumns("picked-cantrips", 1);
  assert.equal(await page.locator("#picked-cantrips").evaluate(el => {
    const last = el.lastElementChild;
    return last.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) * 2
      && last.scrollWidth <= last.clientWidth + 1;
  }), true, "a long later-row name reduces the entire list to one column and wraps without overflow");
  await page.setViewportSize({ width: 600, height: 850 });
  await apply(page, state([...cantrips, ...leveled]));
  await waitColumns("picked-level1", 3); await waitColumns("picked-level2", 2);
  const longLeveled = leveled.map(entry => ({ ...entry }));
  longLeveled[3].sourceTag = "這是較長的來源標籤".repeat(3);
  await apply(page, state([...cantrips, ...longLeveled]));
  await waitColumns("picked-level1", 1); await waitColumns("picked-level2", 2);
  await page.setViewportSize({ width: 720, height: 850 });
  await waitColumns("picked-level2", 1);
  await page.setViewportSize({ width: 399, height: 850 });
  await apply(page, state([...cantrips, ...leveled]));
  await waitColumns("picked-level1", 4);
  await page.locator('[data-spell-disclosure="1"] .spell-overview-toggle').click();
  await page.setViewportSize({ width: 720, height: 850 });
  await page.locator('[data-spell-disclosure="1"] .spell-overview-toggle').click();
  await waitColumns("picked-level1", 2);
  await page.evaluate(() => {
    const original = SpellManagement.getPlayerEntries();
    SpellManagement.setPlayerEntries(original.filter(entry => entry.level !== 1));
  });
  assert.equal(await page.locator("#picked-level1").getAttribute("data-spell-columns"), "1");
  assert.equal(await page.locator("#picked-level1").innerText(), "未準備此環法術");
}

// 可見的法術位卡片依列分組：每張的環階、位置大小與清單欄數。
async function ringCardRows(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(() => {
    const rows = [];
    document.querySelectorAll("#spell-picked-grid-wrap .spell-picked-box:not([hidden])").forEach(card => {
      const rect = card.getBoundingClientRect();
      const item = { ring: Number(card.dataset.spellDisclosure), left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        columns: Number(card.querySelector(".spell-picked-content").dataset.spellColumns) };
      const row = rows.find(row => Math.abs(row[0].top - item.top) < 1);
      if (row) row.push(item); else rows.push([item]);
    });
    return rows;
  });
}

async function verifySpellRingLayout(page) {
  const gridBox = () => page.locator("#spell-picked-grid-wrap").evaluate(el => { const rect = el.getBoundingClientRect(); return { left: rect.left, right: rect.right }; });
  const assertRows = async (expected, label) => {
    const rows = await ringCardRows(page), grid = await gridBox();
    assert.deepEqual(rows.map(row => row.length), expected, `${label}: cards per row`);
    rows.forEach((row, index) => {
      assert.ok(Math.abs(row[0].left - grid.left) < 1 && Math.abs(row[row.length - 1].right - grid.right) < 1, `${label}: row ${index + 1} fills the full width`);
      assert.ok(row.every(card => Math.abs(card.bottom - row[0].bottom) < 1), `${label}: row ${index + 1} cards share one height`);
      assert.ok(row.every(card => Math.abs((card.right - card.left) - (row[0].right - row[0].left)) < 1), `${label}: row ${index + 1} cards share one width`);
    });
    return rows;
  };
  const wizard = (level, entries, extra = {}) => modern({ class: "wizard", level: String(level), "manual-spell-management": true,
    __wizardSpellbook: { version: 1, spellIds: [] }, ...extra }, entries);
  // 三環角色（真實規則資料）：窄螢幕第三張撐滿整列並橫排多欄；同列等高，留白在卡片內。
  const threeRings = ["cure-wounds", "bless", "shield", "detect-magic", "aid", "fireball", "counterspell", "dispel-magic"].map(id => player(id, "wizard"));
  await page.setViewportSize({ width: 600, height: 850 });
  await apply(page, wizard(5, threeRings));
  await page.waitForFunction(() => document.getElementById("picked-level3").dataset.spellColumns === "3");
  let rows = await assertRows([2, 1], "3 rings at 600px");
  assert.ok(rows[0][0].columns < 4, "the half-width card wraps its four names instead of truncating them");
  assert.equal(await page.locator("#picked-level3").evaluate(el => {
    const tops = [...el.children].map(item => Math.round(item.getBoundingClientRect().top));
    return new Set(tops).size === 1 && [...el.children].every(item => item.scrollWidth <= item.clientWidth + 1);
  }), true, "the full-row card lays its spells out side by side without truncation");
  await page.locator('[data-spell-disclosure="2"] .spell-overview-toggle').click();
  await assertRows([2, 1], "collapsed neighbour at 600px");
  await page.locator('[data-spell-disclosure="2"] .spell-overview-toggle').click();
  await page.setViewportSize({ width: 1100, height: 850 });
  await assertRows([3], "3 rings at 1100px");
  await page.setViewportSize({ width: 390, height: 850 });
  await assertRows([1, 1, 1], "3 rings at 390px");
  const savedSlotState = () => page.evaluate(async () => {
    await saveAllFields();
    return [collectStateObject(), WorkspaceCharacters.getActive().state].map(state => [Object.keys(state).filter(key => /^spellslot/.test(key)), state.__spellSlotsUsed]);
  });
  const usedOnPage = await page.evaluate(() => Object.fromEntries(getSpellSlotBoxGroups().map(([ring, boxes]) => [ring, boxes.filter(box => box.checked).length]).filter(([, used]) => used)));
  assert.deepEqual(await savedSlotState(), [[[], usedOnPage], [[], usedOnPage]], "slot usage is saved as used counts per ring, never as per-box fields");
  assert.deepEqual(Object.keys(usedOnPage).filter(ring => Number(ring) > 3), [], "a level 5 wizard saves nothing for rings it does not have");
  const shareOmitsSlots = () => page.evaluate(() => Object.keys(collectShareState()).some(key => /^spellslot/.test(key) || key === "__spellSlotsUsed"));
  assert.equal(await shareOmitsSlots(), false, "share links still omit slot usage");
  // 規則資料目前只到四環：暫時覆寫法術位數量，確認五到九環不用再改版面就能顯示。
  await page.evaluate(() => {
    window.__ringLayoutSlotCounts = window.getSpellSlotCounts;
    window.__ringLayoutCharacterSlots = window.getCharacterSpellSlots;
    window.__ringLayoutRings = 0;
    window.getSpellSlotCounts = () => [4, 3, 3, 3, 3, 2, 2, 1, 1].map((count, index) => index < window.__ringLayoutRings ? count : 0);
    // 法術頁經 getCharacterSpellSlots()（兼職 C6）讀法術位：一起換成同一份假資料。
    window.getCharacterSpellSlots = () => ({ slots: window.getSpellSlotCounts(), pact: null, slotsArePact: false });
  });
  try {
    const desktop = [[1], [2], [3], [4], [3, 2], [3, 3], [4, 3], [4, 4], [3, 3, 3]];
    for (let rings = 1; rings <= 9; rings += 1) {
      await page.evaluate(rings => { window.__ringLayoutRings = rings; }, rings);
      await apply(page, wizard(8, [], { "spellslot5-1": true, "spellslot9-1": true }));
      for (const [width, expected] of [[1100, desktop[rings - 1]], [600, [...Array(Math.floor(rings / 2)).fill(2), ...(rings % 2 ? [1] : [])]], [390, Array(rings).fill(1)]]) {
        await page.setViewportSize({ width, height: 850 });
        rows = await assertRows(expected, `${rings} rings at ${width}px`);
        assert.deepEqual(rows.flat().map(card => card.ring), Array.from({ length: rings }, (_, index) => index + 1));
      }
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#spell-picked-grid-wrap .spell-picked-box:not([hidden])")].map(card =>
        [...card.querySelectorAll(".spell-overview-slot-checks input")].filter(box => box.offsetParent && !box.disabled).length)),
        [4, 3, 3, 3, 3, 2, 2, 1, 1].slice(0, rings), `${rings} rings show their slot boxes`);
      assert.equal(await page.evaluate(() => [...document.querySelectorAll("#spell-picked-grid-wrap .spell-picked-box:not([hidden]) .spell-overview-toggle")].pop().textContent),
        `▸${"一二三四五六七八九"[rings - 1]}環`);
      const saved = await page.evaluate(() => { const state = collectStateObject(); return [Object.keys(state).filter(key => /^spellslot/.test(key)), state.__spellSlotsUsed]; });
      assert.deepEqual(saved, [[], { ...(rings >= 5 ? { 5: 1 } : {}), ...(rings >= 9 ? { 9: 1 } : {}) }], `${rings} rings save used counts only for the higher slots the character has, and restore their usage`);
    }
    assert.equal(await shareOmitsSlots(), false, "higher slot usage stays out of share links");
  } finally {
    await page.evaluate(() => {
      window.getSpellSlotCounts = window.__ringLayoutSlotCounts; window.getCharacterSpellSlots = window.__ringLayoutCharacterSlots;
      delete window.__ringLayoutSlotCounts; delete window.__ringLayoutCharacterSlots; delete window.__ringLayoutRings;
    });
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  await apply(page, wizard(5, threeRings));
  assert.deepEqual(await savedSlotState(), [[[], {}], [[], {}]], "no slot usage is left in the save once higher slots are gone");
}

async function verifySpellManagement(page) {
  await page.evaluate(() => { SpellManagement.clearMemories(); dndStorage.removeItem("dnd.spellManagementClassNoticeDisabled.v1"); });
  await apply(page, modern({ class: "wizard", level: "5", __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "mage-armor"] } }, [player("mending", "wizard"), player("mage-armor", "wizard")]));
  const notice = page.getByRole("dialog", { name: "已建立職業法術清單", exact: true });
  await selectCharacter(page, "class", "cleric");
  assert.equal(await notice.count(), 0, "first class switch does not interrupt with a notice");
  assert.equal(await page.inputValue("#class"), "cleric");
  assert.deepEqual(await playerIds(page), []);
  assert.match(await page.locator("#spell-current-list").innerText(), /法術清單：牧師/);
  assert.equal(await page.locator("#spell-prepared-empty").isVisible(), false, "automatic domain spells keep the list non-empty");
  await selectCharacter(page, "level", "1");
  assert.equal(await page.locator("#spell-prepared-empty").isVisible(), true);
  assert.match(await page.locator("#spell-prepared-empty").innerText(), /尚未準備此職業的法術/);
  await page.locator("#spell-prepare").click();
  await pickerDialog(page).getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), "spell-prepare");
  await selectCharacter(page, "level", "5");
  await selectCharacter(page, "class", "wizard"); assert.deepEqual(await playerIds(page), ["mending", "mage-armor"]);
  await selectCharacter(page, "class", "cleric"); assert.equal(await notice.count(), 0, "initialized empty lists do not repeat the notice");
  await selectCharacter(page, "class", "druid");
  assert.equal(await notice.count(), 0);
  assert.equal(await page.evaluate(key => dndStorage.getItem(key), NOTICE_KEY), null, "switching needs no notice preference");
  await selectCharacter(page, "class", "ranger"); assert.equal(await notice.count(), 0);
  await selectCharacter(page, "class", "wizard");
  assert.match(await page.locator("#spell-current-list").innerText(), /法術清單：法師/);
  assert.equal(await page.locator("#spell-prepared-empty").isVisible(), false);
  const original = await activeIds(page);
  // The manual toggle is only inside the preparation dialog; the mode is a draft until saved.
  assert.equal(await page.locator("#tab-spells #manual-spell-management").count(), 0, "spell page no longer shows the manual toggle");
  await page.locator("#spell-prepare").click();
  const dialog = pickerDialog(page), toggle = dialog.locator("#manual-spell-management");
  const confirmDialog = page.getByRole("alertdialog", { name: "啟用手動法術管理" });
  assert.equal(await dialog.locator('label[for="manual-spell-management"]').textContent(), "手動管理所有「已準備」法術。");
  assert.equal(await dialog.getByText("手動管理：不限制法表、環階與準備數量。").count(), 0, "bold manual note is replaced by the toggle");
  assert.equal(await dialog.locator(".spell-prepared-manager > .spell-prepared-manual-toggle:first-child").count(), 1, "toggle is the first row of the dialog");
  assert.equal(await dialog.locator(".spell-picker-toolbar + .spell-prepared-count-summary + .spell-prepared-limit-warning + .spell-picker-results-summary").count(), 1,
    "counts and limit warning sit between the toolbar and the result count");
  assert.equal(await dialog.getByText("勾選要準備的法術", { exact: false }).count(), 0, "no instruction line above the toolbar");
  await toggle.click(); await confirmDialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await toggle.isChecked(), false);
  await toggle.click(); await page.keyboard.press("Escape");
  assert.equal(await toggle.isChecked(), false); assert.equal(await dialog.isVisible(), true, "Escape only closes the reminder");
  await selectPicker(page, "magic-missile");
  await toggle.click();
  assert.match(await confirmDialog.innerText(), /不限制法表、環階與準備數量/, "reminder carries the manual-mode note");
  await confirmDialog.getByRole("button", { name: "啟用手動管理", exact: true }).click();
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await dialog.locator(".spell-prepared-count-summary").isHidden(), true, "manual draft hides automatic counts");
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Cure Wounds");
  assert.equal(await dialog.locator('.spell-picker-option input[value="cure-wounds"]').isEnabled(), true, "manual draft lists every class spell");
  assert.equal(await page.evaluate(() => SpellManagement.isManual()), false, "confirming the reminder does not switch yet");
  await toggle.click();
  assert.equal(await confirmDialog.count(), 0, "unchecking needs no reminder");
  assert.equal(await dialog.locator(".spell-prepared-count-summary").isVisible(), true);
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Magic Missile");
  assert.equal(await dialog.locator('.spell-picker-option input[value="magic-missile"]').isChecked(), true, "automatic draft edits survive a mode round trip");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await page.evaluate(() => SpellManagement.isManual()), false); assert.deepEqual(await activeIds(page), original);
  await setManualInDialog(page, true, { save: false });
  assert.equal(await page.evaluate(() => SpellManagement.isManual()), false, "canceling the dialog discards the manual draft");
  await setManualInDialog(page, true);
  assert.equal(await page.locator("#spell-current-list").innerText(), "法術清單：手動管理");
  assert.deepEqual(await activeIds(page), original); assert.equal(await page.locator("#spellbook-card").isVisible(), true, "manual wizard keeps its independent spellbook");
  assert.equal(await page.locator("#spellbook-prepared-status").isHidden(), true, "manual books show neither the count nor the card clear");
  await page.evaluate(() => { SpellManagement.addPlayerSpell("cure-wounds", { spellClass: "cleric" }); SpellManagement.addPlayerSpell("ice-storm", { spellClass: "wizard" }); });
  const manual = await activeIds(page);
  await setManualInDialog(page, false, { save: false });
  assert.deepEqual(await activeIds(page), manual);
  await setManualInDialog(page, false);
  assert.deepEqual(await activeIds(page), original, "automatic list is restored without destroying manual memory");
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ["detect-magic", "mage-armor"]);
  const automaticExports = await page.evaluate(() => [collectStateObject(), collectShareState()]);
  assert.equal(automaticExports[0]["manual-spell-management"], false, "JSON keeps the legacy manual field");
  assert.equal(Object.hasOwn(automaticExports[1], "manual-spell-management"), false, "share still omits a false manual field");
  // Saving a manual draft with a new choice switches modes and keeps the choice.
  await page.locator("#spell-prepare").click();
  await toggle.click(); await confirmDialog.getByRole("button", { name: "啟用手動管理", exact: true }).click();
  await selectPicker(page, "bless");
  await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  assert.equal(await page.evaluate(() => SpellManagement.isManual()), true);
  assert.deepEqual(await activeIds(page), [...manual, "bless"], "subsequent manual activation loads its own memory plus the saved draft");
  await page.evaluate(() => SpellManagement.removePlayerSpell("bless"));
  const memories = await page.evaluate(key => JSON.parse(dndStorage.getItem(key)), MEMORY_KEY);
  assert.deepEqual(Object.keys(memories.classes).sort(), ["cleric", "druid", "ranger", "wizard"]);
  assert.equal(Object.hasOwn(memories.classes, ""), false);
  assert(memories.manual.entries.some(entry => entry.spellId === "cure-wounds"));
  const exports = await page.evaluate(() => [collectStateObject(), collectShareState()]);
  for (const data of exports) {
    assert.equal(data.__spellManagement.version, 2); assert.equal(data.__spellManagement.manual, true);
    assert.equal(data["manual-spell-management"], true, "JSON and share keep the legacy manual field");
    assert.equal(JSON.stringify(data).includes("spellManagementMemories"), false);
    assert.equal(JSON.stringify(data).includes("ClassNoticeDisabled"), false);
  }
  for (const key of ["class", "level", "background", "race"]) for (const manualMode of [false, true]) {
    const state = modern({ class: "wizard", level: "5", "manual-spell-management": manualMode, [key]: "" }, [player("mage-armor", "wizard")]);
    await apply(page, state);
    const before = await playerIds(page);
    assert.equal(await page.locator("#spell-prepare").isDisabled(), true, `${key} required in ${manualMode ? "manual" : "auto"}`);
    assert.equal(await page.locator("#spell-prepared-requirements").isVisible(), true);
    await page.evaluate(() => Spellbook.openPreparedManager(document.getElementById("spell-prepare")));
    assert.equal(await pickerDialog(page).count(), 0); assert.deepEqual(await playerIds(page), before);
  }
  console.log("Management: uninterrupted class switching, current-list/empty guidance, independent class/manual memories, non-destructive modes and four required selections passed.");
}

// 法師 18 級爐火純青、20 級成名法術（內容檔 spellChoices）：從法術書自選，存在 __spellManagement.classFeatureCantrips，
// 給予的來源法術依施放方式與恢復時機；書裡移除或等級不足時不給予；autosave、JSON 與分享都能還原。
async function verifyWizardSpellChoices(page) {
  const book = ["magic-missile", "shield", "invisibility", "misty-step", "fireball", "counterspell", "haste"];
  const chosen = { "class-wizard-spell-mastery-1": "magic-missile", "class-wizard-spell-mastery-2": "invisibility",
    "class-wizard-signature-spells-1": "fireball", "class-wizard-signature-spells-2": "haste" };
  const state = modern({ class: "wizard", level: "20", int: "18", __wizardSpellbook: { version: 2, wizardSpellIds: book, manualSpellIds: [] } });
  state.__spellManagement.classFeatureCantrips = chosen;
  await apply(page, state);
  const sources = () => page.evaluate(() => SpellManagement.getEntries({ availableOnly: true })
    .filter(entry => /^class-wizard-(?:spell-mastery|signature-spells)-/.test(entry.sourceKey))
    .map(entry => [entry.sourceKey, entry.spellId, entry.castMode, entry.freeUsesRecover || ""]));
  assert.deepEqual(await sources(), [
    ["class-wizard-spell-mastery-1", "magic-missile", "at-will-or-slot", ""],
    ["class-wizard-spell-mastery-2", "invisibility", "at-will-or-slot", ""],
    ["class-wizard-signature-spells-1", "fireball", "free-or-slot", "short"],
    ["class-wizard-signature-spells-2", "haste", "free-or-slot", "short"]
  ], "Spell Mastery and Signature Spells grant the chosen spellbook spells");
  const restSpecs = await page.evaluate(() => TabletopMode.getRestContext().specs
    .filter(spec => spec.key.startsWith("free-class-wizard-signature-spells-")).map(spec => spec.recovery.shortRest));
  assert.deepEqual(restSpecs, ["all", "all"], "Signature Spells free casts recover on a short rest");
  const issues = () => page.evaluate(() => getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => /爐火純青|成名法術/.test(message)));
  assert.deepEqual(await issues(), [], "complete spell choices raise no reminder");
  // 爐火純青限施法時間 1 個動作：迷蹤步（附贈動作）不能選。
  const candidates = await page.evaluate(() => getClassSpellChoices("wizard", 20).map(choice => choice.slots
    .map(slot => getClassSpellChoiceCandidates("wizard", choice, slot.ring).map(spell => spell.spellId))));
  assert.deepEqual(candidates, [[["magic-missile"], ["invisibility"]], [["counterspell", "fireball", "haste"], ["counterspell", "fireball", "haste"]]],
    "choices list only spellbook spells of the ring and casting time");
  const saved = await page.evaluate(() => JSON.parse(JSON.stringify(collectStateObject())));
  const shared = await page.evaluate(() => JSON.parse(JSON.stringify(collectShareState())));
  // 從法術書移除後不再給予，選擇保留並提醒；放回書裡就恢復。
  await page.evaluate(() => Spellbook.setState({ version: 2, wizardSpellIds: ["magic-missile", "invisibility", "haste"], manualSpellIds: [] }));
  assert.deepEqual((await sources()).map(entry => entry[1]), ["magic-missile", "invisibility", "haste"], "a spell removed from the spellbook stops being granted");
  assert.deepEqual(await issues(), ["法師成名法術尚未選完。"], "an ineligible choice is reminded");
  await selectCharacter(page, "level", "19");
  assert.deepEqual((await sources()).map(entry => entry[1]), ["magic-missile", "invisibility"], "Signature Spells waits for level 20");
  await selectCharacter(page, "level", "17");
  assert.deepEqual(await sources(), [], "Spell Mastery waits for level 18");
  for (const [label, data] of [["JSON", saved], ["share", shared]]) {
    await apply(page, data);
    assert.deepEqual((await sources()).map(entry => entry[1]), ["magic-missile", "invisibility", "fireball", "haste"], `${label} restores the chosen spells`);
  }
  await page.evaluate(() => saveAllFields());
  await reloadAsOwner(page);
  await waitForLoadedSheet(page);
  assert.deepEqual((await sources()).map(entry => entry[1]), ["magic-missile", "invisibility", "fireball", "haste"], "autosave restores the chosen spells");
}

// 契術師 9 級「直謁宗主」：始終準備異界探知（內容檔 spells，來源識別碼 class-warlock-contact-patron-contact-other-plane），
// 免費施放 1 次、長休恢復。衍生法術每次重算：舊存檔讀進來不會多出第二筆來源；玩家自己準備過的同一個法術保留（照既有的重複提示）。
async function verifyWarlockContactPatron(page) {
  const key = "class-warlock-contact-patron-contact-other-plane";
  const rows = () => page.evaluate(() => SpellManagement.getEntries({ availableOnly: true }).filter(entry => entry.spellId === "contact-other-plane")
    .map(entry => [entry.sourceKey || "player", entry.level, entry.castMode || "", Number(entry.freeUses) || 0]));
  const castMethods = () => page.evaluate(key => {
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.sourceKey === key);
    return entry ? TabletopMode.getSpellCastOptions(entry).methods.map(method => method.id) : null;
  }, key);
  await apply(page, modern({ class: "warlock", level: "8", con: "12", cha: "18", "hp-display": "42", "spellcasting-ability": "cha" }));
  assert.deepEqual(await rows(), [], "Contact Patron waits for level 9");
  await selectCharacter(page, "level", "9");
  const granted = [[key, 5, "free-or-slot", 1]];
  assert.deepEqual(await rows(), granted, "level 9 always prepares Contact Other Plane with one free cast");
  assert.equal(await castMethods().then(methods => methods.includes("free")), true, "the free cast is offered");
  const spent = await page.evaluate(key => {
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.sourceKey === key);
    const free = TabletopMode.getSpellCastOptions(entry).methods.find(method => method.id === "free");
    return TabletopMode.commitSpellCastResource(entry, { method: "free", resourceId: free.resourceId }).ok;
  }, key);
  assert.equal(spent, true);
  assert.equal(await castMethods().then(methods => methods.includes("free")), false, "a spent free cast is gone");
  const saved = await page.evaluate(() => JSON.parse(JSON.stringify(collectStateObject())));
  const shared = await page.evaluate(() => JSON.parse(JSON.stringify(collectShareState())));
  assert.equal(saved.__spellManagement.freeUses[key], 1, "the spent free cast is saved under the new source key");
  // 分享不帶免費次數的使用狀態（collectShareState 刻意拿掉 freeUses），所以分享開出來是滿的。
  for (const [label, data, freeLeft] of [["JSON", saved, false], ["share", shared, true]]) {
    await apply(page, modern({ class: "warlock", level: "1" }));
    await apply(page, data);
    assert.deepEqual([await rows(), await castMethods().then(methods => methods.includes("free"))], [granted, freeLeft], `${label} restores one source (JSON also the spent free cast)`);
  }
  await page.evaluate(() => saveAllFields());
  await reloadAsOwner(page);
  await waitForLoadedSheet(page);
  assert.deepEqual(await rows(), granted, "autosave restores exactly one Contact Patron source");
  const rest = await page.evaluate(() => TabletopMode.commitRest("longRest", {}, TabletopMode.getRestContext({ kind: "longRest", includeCraftedExpiration: true }).token));
  assert.equal(rest.ok, true, rest.reason);
  assert.equal(await castMethods().then(methods => methods.includes("free")), true, "a long rest recovers the free cast");
  // 1–10 級時期的舊存檔：玩家自己準備了異界探知。讀檔不出錯；玩家那筆保留在存檔（降到 8 級時照舊可用），
  // 有來源給予時照既有規則不另列一筆，可用的只有來源那一筆、不重複。
  await apply(page, modern({ class: "warlock", level: "9", cha: "18", "spellcasting-ability": "cha" }, [player("contact-other-plane", "warlock", 5)]));
  assert.deepEqual([await rows(), await page.evaluate(() => SpellManagement.getPlayerEntries().map(entry => entry.spellId))],
    [granted, ["contact-other-plane"]], "an old save keeps the player's own copy without a duplicate active entry");
  await page.evaluate(() => TabletopMode.setMode("sheet"));
}

// 契術師 11／13／15／17 級幽玄祕傳（spellChoices from: class, use: once）：各選 1 個 6～9 環契術師法術，
// 跑團只能用免費次數施放（契約法術位最高 5 環），短休不恢復、長休恢復；17 級起五環契約法術位 4 格。
// 龍族術法 18 級與龍同行：子職已給予的龍族喚靈術多 1 次免費施放，不另加一筆。
async function verifyHighLevelPactAndDraconicSpells(page) {
  const chosen = { "class-warlock-mystic-arcanum-11-1": "circle-of-death", "class-warlock-mystic-arcanum-13-1": "finger-of-death",
    "class-warlock-mystic-arcanum-15-1": "power-word-stun", "class-warlock-mystic-arcanum-17-1": "power-word-kill" };
  const state = modern({ class: "warlock", level: "20", cha: "18", con: "14", "spellcasting-ability": "cha" });
  state.__spellManagement.classFeatureCantrips = chosen;
  await apply(page, state);
  const sources = () => page.evaluate(() => SpellManagement.getEntries({ availableOnly: true })
    .filter(entry => entry.sourceKey.startsWith("class-warlock-mystic-arcanum-"))
    .map(entry => [entry.sourceKey, entry.spellId, entry.level, entry.castMode, entry.freeUsesRecover || "long"]));
  assert.deepEqual(await sources(), [
    ["class-warlock-mystic-arcanum-11-1", "circle-of-death", 6, "free-or-slot", "long"],
    ["class-warlock-mystic-arcanum-13-1", "finger-of-death", 7, "free-or-slot", "long"],
    ["class-warlock-mystic-arcanum-15-1", "power-word-stun", 8, "free-or-slot", "long"],
    ["class-warlock-mystic-arcanum-17-1", "power-word-kill", 9, "free-or-slot", "long"]
  ], "Mystic Arcanum grants the chosen warlock spells of rings 6 to 9");
  const candidates = await page.evaluate(() => getClassSpellChoices("warlock", 20).map(choice => choice.slots
    .map(slot => getClassSpellChoiceCandidates("warlock", choice, slot.ring).map(spell => [spell.level, SpellCatalog.getClassIds(spell.spellId).includes("warlock")]))));
  assert.equal(candidates.every((choice, index) => choice[0].length && choice[0].every(([level, warlock]) => level === index + 6 && warlock)), true,
    "each arcanum lists only warlock spells of its ring");
  const issues = () => page.evaluate(() => getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => /幽玄祕傳/.test(message)));
  assert.deepEqual(await issues(), [], "complete arcanum choices raise no reminder");
  assert.deepEqual(await page.evaluate(() => TabletopMode.getRestContext().specs
    .filter(spec => spec.key.startsWith("free-class-warlock-mystic-arcanum-")).map(spec => spec.recovery.shortRest)), [null, null, null, null],
    "arcanum free casts recover only on a long rest");
  const visibleBoxes = ring => page.evaluate(ring => [...document.querySelectorAll(`#spellslot${ring}-row input`)].filter(box => box.offsetParent && !box.disabled).length, ring);
  assert.equal(await visibleBoxes(5), 4, "level 17+ warlocks show four 5th-level pact slots");
  const cast = () => page.evaluate(() => {
    TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells");
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "circle-of-death");
    const options = TabletopMode.getSpellCastOptions(entry);
    const methods = options.methods.map(method => method.id);
    const free = options.methods.find(method => method.id === "free");
    const result = free ? TabletopMode.commitSpellCastResource(entry, { method: "free", resourceId: free.resourceId }) : { ok: false };
    return { methods, slots: options.slots.length, ok: result.ok };
  });
  assert.deepEqual(await cast(), { methods: ["free"], slots: 0, ok: true }, "an arcanum casts only with its free use; 5th-level pact slots cannot cast it");
  assert.deepEqual(await cast(), { methods: [], slots: 0, ok: false }, "a spent arcanum cannot be cast again");
  const restAndCheck = kind => page.evaluate(kind => {
    const ok = TabletopMode.commitRest(kind, {}, TabletopMode.getRestContext().token).ok;
    const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "circle-of-death");
    return [ok, TabletopMode.getSpellCastOptions(entry).methods.map(method => method.id)];
  }, kind);
  assert.deepEqual(await restAndCheck("shortRest"), [true, []], "a short rest does not recover the arcanum");
  assert.deepEqual(await restAndCheck("longRest"), [true, ["free"]], "a long rest recovers the arcanum");
  await page.evaluate(() => TabletopMode.setMode("sheet"));
  const saved = await page.evaluate(() => JSON.parse(JSON.stringify(collectStateObject())));
  const shared = await page.evaluate(() => JSON.parse(JSON.stringify(collectShareState())));
  await page.evaluate(() => setClassFeatureCantripChoice("class-warlock-mystic-arcanum-17-1", ""));
  assert.deepEqual(await issues(), ["契術師幽玄祕傳（9 環）法術尚未選完。"], "a missing arcanum names its ring");
  await page.evaluate(() => setClassFeatureCantripChoice("class-warlock-mystic-arcanum-17-1", "power-word-kill"));
  await selectCharacter(page, "level", "16");
  assert.deepEqual((await sources()).map(entry => entry[1]), ["circle-of-death", "finger-of-death", "power-word-stun"], "the 9th-level arcanum waits for level 17");
  assert.equal(await visibleBoxes(5), 3, "levels 11 to 16 show three pact slots");
  await selectCharacter(page, "level", "10");
  assert.deepEqual(await sources(), [], "Mystic Arcanum waits for level 11");
  for (const [label, data] of [["JSON", saved], ["share", shared]]) {
    await apply(page, data);
    assert.deepEqual((await sources()).map(entry => entry[1]), Object.values(chosen), `${label} restores the arcanum spells`);
  }
  const summon = () => page.evaluate(() => SpellManagement.getEntries({ availableOnly: true }).filter(entry => entry.spellId === "summon-dragon")
    .map(entry => [entry.sourceKey, entry.castMode, Number(entry.freeUses) || 0]));
  await apply(page, modern({ class: "sorcerer", level: "17", cha: "18", "spellcasting-ability": "cha" }));
  assert.deepEqual(await summon(), [["subclass-sorcerer-龍族術法-5-summon-dragon-9", "slot", 0]], "before level 18 Summon Dragon needs a slot");
  await selectCharacter(page, "level", "18");
  assert.deepEqual(await summon(), [["subclass-sorcerer-龍族術法-5-summon-dragon-9", "free-or-slot", 1]],
    "Dragon Companion adds one free cast to the same Draconic Spells entry");
}

async function verifyAutomaticSourceCleanup(page) {
  const set = state => apply(page, modern(state));
  await set({ class: "fighter", level: "8", race: "gnome", "gnome-lineage": "forest_gnome" });
  assert.deepEqual((await activeIds(page)).sort(), ["minor-illusion", "speak-with-animals"]);
  await selectCharacter(page, "gnome-lineage", "rock_gnome");
  assert.deepEqual((await activeIds(page)).sort(), ["mending", "prestidigitation"]);
  await selectCharacter(page, "race", "human"); assert.deepEqual(await activeIds(page), []);
  await set({ class: "druid", level: "8", race: "gnome", "gnome-lineage": "forest_gnome", "druid-land": "polar" });
  const duplicate = await page.evaluate(() => SpellManagement.getEntries().filter(entry => entry.spellId === "speak-with-animals"));
  assert.equal(duplicate.length, 2, "race and druid grants retain separate copies");
  assert.equal(new Set(duplicate.map(entry => entry.sourceKey)).size, 2);
  await page.evaluate(() => SpellManagement.setPlayerEntries([{ spellId: "speak-with-animals", spellClass: "druid" }]));
  assert.equal(await page.evaluate(() => SpellManagement.getPlayerEntries().length), 1, "source overlap preserves the player's remembered choice");
  assert.equal(await page.evaluate(() => SpellManagement.getEntries({ availableOnly: true }).filter(entry => entry.spellId === "speak-with-animals").length), 2,
    "source overlap activates each source without a duplicate player cast entry");
  assert.equal(await page.locator("#spell-prepared-counts").count(), 0);
  await page.locator("#spell-prepare").click();
  const dialog = pickerDialog(page);
  assert.equal(await dialog.locator('.spell-prepared-source input[data-source-key]').count(), (await page.evaluate(() => SpellManagement.getSourceEntries().length)));
  const showSources = dialog.getByRole("checkbox", { name: "顯示來源", exact: true });
  assert.equal(await showSources.isChecked(), false);
  await showSources.check();
  assert.deepEqual(await dialog.locator(".spell-prepared-source-name .spell-picked-source-tag").allTextContents(),
    await page.evaluate(() => SpellManagement.getSourceEntries().map(entry => `[${entry.sourceLabel || entry.source || entry.spellSource || "來源能力"}]`)),
    "each automatic grant shows its own source, including duplicate spells");
  assert.equal(await dialog.locator(".spell-prepared-source input").evaluateAll(inputs => inputs.every(input => input.checked && input.disabled)), true);
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Speak with Animals");
  const option = dialog.locator('.spell-picker-option input[value="speak-with-animals"]');
  assert.equal(await option.isDisabled(), true);
  assert.equal(await option.getAttribute("title"), null, "locked source candidates omit source text");
  await dialog.locator('.spell-picker-option .spell-picker-name[data-spell-id="speak-with-animals"]').click();
  const reader = page.locator('.app-dialog[data-variant="spell-readonly"]'); await reader.waitFor();
  assert.equal(await reader.getByRole("button", { name: /施法|擲骰|停止專注/ }).count(), 0);
  await page.keyboard.press("Escape"); assert.equal(await dialog.isVisible(), true);
  await page.keyboard.press("Escape");
  await selectCharacter(page, "druid-land", "arid"); assert.equal((await activeIds(page)).includes("ice-storm"), false);
  await set({ class: "paladin", level: "8" }); assert((await activeIds(page)).includes("divine-smite"));
  await set({ class: "ranger", level: "8" }); assert.deepEqual(await activeIds(page), ["hunters-mark"]);
  await set({ class: "fighter", level: "1" }); assert.deepEqual(await activeIds(page), []);
  assert.equal(await page.locator('#cantrips-area, #level1spells-area, #level2spells-area, #level3spells-area, #level4spells-area, #tab-spells .spell-entry').count(), 0);
  assert.equal(await page.locator('#tab-spells .spell-readonly-description').count(), 0, "main page never builds spell full text");
  console.log("Automatic sources: race, class, subclass removal, duplicate grants, locked readable candidates and absent legacy form passed.");
}

async function verifyUnavailableSpellRows(page) {
  // The previous unavailable-row tests now protect unknown data in the structured list.
  const unknown = "legacy-unknown-spell";
  await apply(page, modern({ class: "wizard", level: "1", "manual-spell-management": true }, [player(unknown, "druid", 1), player("ice-storm", "druid")]));
  assert.deepEqual(await activeIds(page), [unknown, "ice-storm"]);
  assert.equal(await page.evaluate(() => TabletopSpells.getSelectedSpellEntries().some(entry => entry.spellId === "ice-storm")), true,
    "manual mode keeps known spells available regardless of current class and level");
  assert.equal(await page.evaluate(() => TabletopSpells.getSelectedSpellEntries().some(entry => entry.spellId === "legacy-unknown-spell")), false);
  await page.evaluate(async () => { applyStateObject(JSON.parse(JSON.stringify(collectStateObject()))); await saveAllFields(); });
  assert.deepEqual(await activeIds(page), [unknown, "ice-storm"]);
  const reloadUrl = new URL(await page.url()); reloadUrl.searchParams.set("analytics", "owner"); await page.goto(reloadUrl.href);
  await page.waitForFunction(() => window.SpellManagement?.isManual()); assert.deepEqual(await activeIds(page), [unknown, "ice-storm"]);
  if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
  await page.evaluate(() => showTab("spells"));
  await page.locator("#spell-prepare").click(); await pickerDialog(page).getByRole("button", { name: "只看已選", exact: true }).click();
  const unknownOption = pickerDialog(page).locator(`.spell-picker-option input[value="${unknown}"]`);
  await unknownOption.click();
  assert.equal(await unknownOption.count(), 0, "unselected unknown entry leaves selected-only results");
  await pickerDialog(page).getByRole("button", { name: "儲存", exact: true }).click();
  assert.deepEqual(await activeIds(page), ["ice-storm"], "unknown entries can be removed without a hidden cache");
  await apply(page, modern({ class: "wizard", level: "5" }));
  await page.locator("#spell-prepare").click();
  for (const id of ["light", "mage-hand", "mending", "prestidigitation"]) await selectPicker(page, id);
  const limits = await page.evaluate(() => SpellManagement.getLimits());
  assert.equal(limits.cantrips, 4);
  await pickerDialog(page).getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Fire Bolt");
  assert.equal(await pickerDialog(page).locator('input[value="fire-bolt"]').isDisabled(), true);
  await selectPicker(page, "light", false); await selectPicker(page, "fire-bolt");
  await pickerDialog(page).getByRole("button", { name: "儲存", exact: true }).click();
  await page.evaluate(() => SpellManagement.setPlayerEntries([]));
  await page.locator("#spell-prepare").click();
  const candidates = await page.evaluate(() => SpellCatalog.getAllSpells().filter(spell => spell.level > 0 && spell.level <= 3 && SpellCatalog.getClassIds(spell.spellId).includes("wizard"))
    .sort((a, b) => a.level - b.level || a.nameEn.localeCompare(b.nameEn, "en")).slice(0, SpellManagement.getLimits().prepared + 1).map(spell => spell.spellId));
  for (const id of candidates.slice(0, limits.prepared)) await selectPicker(page, id);
  const finalName = await page.evaluate(id => SpellCatalog.getSpell(id).nameEn, candidates.at(-1));
  await pickerDialog(page).getByRole("searchbox", { name: "搜尋法術名稱" }).fill(finalName);
  assert.equal(await pickerDialog(page).locator(`input[value="${candidates.at(-1)}"]`).isDisabled(), true, "all rings share one preparation limit");
  await page.keyboard.press("Escape");
  for (const width of [1100, 320]) for (const theme of ["classic", "warm"]) for (const brightness of ["light", "dark"]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(({ theme, brightness }) => { document.documentElement.dataset.uiTheme = theme; document.documentElement.dataset.theme = brightness; }, { theme, brightness });
    await page.locator("#spell-prepare").click();
    assert.equal(await pickerDialog(page).evaluate(el => { const surface = el.matches('.app-dialog__surface') ? el : el.querySelector('.app-dialog__surface'); const rect = surface.getBoundingClientRect();
      return surface.scrollWidth <= surface.clientWidth + 1 && rect.left >= 0 && rect.right <= innerWidth; }), true, `${width}px ${theme}/${brightness}`);
    assert((await pickerDialog(page).locator(".spell-picker-option").count()) <= 50, "compact options are batched");
    assert.equal(await pickerDialog(page).locator(".spell-readonly-description").count(), 0);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  console.log("Selection: unknown compatibility/removal, manual unrestricted availability, separate cantrip/shared preparation caps and responsive themes passed.");
}

async function verifyPreparedPicker(page) {
  await apply(page, modern({ class: "druid", level: "5", race: "gnome", "gnome-lineage": "forest_gnome" }));
  await page.evaluate(async () => {
    const initial = SpellManagement.getEntries();
    await SpellManagement.setManual(true, { confirm: false });
    // This fixture deliberately includes retained sources; an existing manual
    // memory correctly takes precedence over copying the current auto list.
    SpellManagement.setPlayerEntries(initial);
    SpellManagement.addPlayerSpell("cure-wounds", { spellClass: "cleric" });
    SpellManagement.addPlayerSpell("mage-armor", { spellClass: "wizard" });
  });
  const before = await page.evaluate(() => collectStateObject());
  await page.locator("#spell-prepare").click();
  const dialog = pickerDialog(page), ringFilter = dialog.getByRole("combobox", { name: "篩選環階", exact: true });
  const selectedOnly = dialog.getByRole("button", { name: "只看已選", exact: true });
  assert.equal(await dialog.getByRole("combobox", { name: "篩選職業", exact: true }).count(), 0);
  assert.equal(await selectedOnly.getAttribute("aria-pressed"), "false");
  const countSuffix = (await dialog.locator(".spell-picker-count").innerText()).split(" | ").slice(1).join(" | ");
  const sourceIds = await dialog.locator(".spell-prepared-source input").evaluateAll(inputs => inputs.map(input => input.dataset.sourceKey));
  assert(sourceIds.length > 0);
  const showSources = dialog.getByRole("checkbox", { name: "顯示來源", exact: true });
  const sourceTags = dialog.locator(".spell-prepared-source-name .spell-picked-source-tag");
  assert.equal(await showSources.isChecked(), false);
  assert.equal(await sourceTags.evaluateAll(tags => tags.every(tag => tag.hidden)), true, "sources start hidden");
  assert.equal(await dialog.locator(".spell-prepared-source").evaluateAll(rows => rows.every(row => {
    const check = row.querySelector("input").getBoundingClientRect(), name = row.querySelector(".spell-prepared-source-name").getBoundingClientRect();
    return name.left >= check.right && name.top < check.bottom && name.bottom > check.top;
  })), true, "always-prepared names remain beside their checkboxes");
  const disclosure = dialog.locator(".spell-prepared-sources .spell-overview-toggle");
  await disclosure.click();
  assert.equal(await dialog.locator(".spell-prepared-source-options").isVisible(), false);
  await disclosure.click();
  assert.equal(await dialog.locator(".spell-prepared-source-options").isVisible(), true);
  await showSources.focus();
  await page.keyboard.press("Space");
  assert.equal(await showSources.isChecked(), true);
  assert.equal(await showSources.evaluate(el => el === document.activeElement), true, "visibility toggle preserves keyboard focus");
  assert.equal(await sourceTags.evaluateAll(tags => tags.every(tag => !tag.hidden && tag.textContent.length > 2)), true);
  assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "showing sources does not alter character data");
  for (const [width, columns] of [[1100, 4], [720, 4], [719, 3], [480, 3], [479, 2], [320, 2], [319, 1]]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await dialog.locator(".spellbook-options").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), columns);
    const geometry = await dialog.evaluate(el => {
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      const search = rect('input[type="search"]'), ring = rect('select[aria-label="篩選環階"]'), selected = rect('.spell-picker-selected-toggle');
      const row = el.querySelector(".spell-picker-option");
      const check = row.querySelector("input").getBoundingClientRect(), level = row.querySelector(".spell-picker-ring").getBoundingClientRect();
      const clear = rect(".spell-prepared-clear"), cancel = rect(".app-dialog__actions button:nth-child(2)"), save = rect(".app-dialog__button--primary");
      const header = el.querySelector(".app-dialog__header"), headerRect = header.getBoundingClientRect(), headerStyle = getComputedStyle(header);
      const title = rect(".app-dialog__header h2"), browse = rect(".spell-prepared-browse");
      const footer = el.querySelector(".app-dialog__actions");
      return { overflow: el.querySelector(".app-dialog__body").scrollWidth > el.querySelector(".app-dialog__body").clientWidth,
        equalFields: Math.abs(search.height - ring.height) < 1 && Math.abs(search.height - selected.height) < 1,
        sameLine: Math.abs(search.top - ring.top) < 1 && Math.abs(search.top - selected.top) < 1,
        levelAboveCheck: level.bottom <= check.top + 1,
        footerOrder: clear.right <= cancel.left && cancel.right <= save.left,
        sameFooterLine: Math.abs(clear.top - cancel.top) < 1 && Math.abs(cancel.top - save.top) < 1,
        footerFits: footer.scrollWidth <= footer.clientWidth,
        browseInHeader: header.contains(el.querySelector(".spell-prepared-browse")) && browse.top >= title.bottom - 1 && browse.bottom < headerRect.bottom,
        centeredHeaderLink: Math.abs((browse.top - title.bottom) - (headerRect.bottom - parseFloat(headerStyle.borderBottomWidth) - browse.bottom)) < 1 };
    });
    assert.deepEqual(geometry, { overflow: false, equalFields: true, sameLine: true, levelAboveCheck: true, footerOrder: true, sameFooterLine: true, footerFits: true, browseInHeader: true, centeredHeaderLink: true });
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  await showSources.uncheck();
  assert.equal(await sourceTags.evaluateAll(tags => tags.every(tag => tag.hidden)), true, "unchecking hides sources again");
  await ringFilter.selectOption("1");
  await selectedOnly.click();
  assert.equal(await selectedOnly.getAttribute("aria-pressed"), "true");
  assert.equal(await dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.every(input => input.checked && SpellCatalog.getSpell(input.value).level === 1)), true, "ring/selected filters intersect");
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Mage Armor");
  assert.deepEqual(await dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.map(input => input.value)), ["mage-armor"]);
  assert.equal((await dialog.locator(".spell-picker-count").innerText()).split(" | ").slice(1).join(" | "), countSuffix, "ring counts include the full draft regardless of filters");
  assert.deepEqual(await dialog.locator(".spell-prepared-source input").evaluateAll(inputs => inputs.map(input => input.dataset.sourceKey)), sourceIds, "sources stay visible independently of player filters");
  const browse = dialog.getByRole("button", { name: "全職業法術查詢", exact: true });
  await browse.click();
  const browserDialog = page.getByRole("dialog", { name: "查閱法術", exact: true });
  await browserDialog.waitFor();
  assert.equal(await dialog.evaluate(el => el.closest(".app-dialog").inert), true, "the manager is isolated behind the lookup dialog");
  await browserDialog.locator("#spell-browse-class").selectOption("cleric");
  await browserDialog.locator("#spell-browse-ring").selectOption("1");
  await browserDialog.locator("#spell-browse-name").selectOption("cure-wounds");
  assert.equal(await browserDialog.locator(".spell-browser-detail").innerText().then(text => text.length > 0), true);
  await page.keyboard.press("Escape");
  await browserDialog.waitFor({ state: "detached" });
  assert.equal(await browse.evaluate(el => el === document.activeElement), true);
  assert.equal(await ringFilter.inputValue(), "1", "lookup preserves manager filters");
  assert.equal(await selectedOnly.getAttribute("aria-pressed"), "true");
  assert.deepEqual(await dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.filter(input => input.checked).map(input => input.value)), ["mage-armor"]);
  const classTable = dialog.getByRole("button", { name: "職業特性表", exact: true });
  await classTable.focus();
  await page.keyboard.press("Enter");
  const featureDialog = page.getByRole("dialog", { name: "德魯伊特性表格", exact: true });
  assert.equal(await featureDialog.locator('[data-class-feature-table="druid"] .class-feature-table').isVisible(), true);
  assert.equal(await featureDialog.locator("h3, .class-feature-tagline, .class-core-creation-info").count(), 0, "only the class table opens");
  assert.equal(await page.locator("#character-features-modal").count(), 0, "the full class page stays closed");
  const tableLevel = await page.evaluate(() => Number(document.getElementById("level").value));
  assert.deepEqual(await featureDialog.locator(".class-feature-table tbody tr.is-current-level").evaluateAll(rows =>
    rows.map(row => [row.rowIndex, row.getAttribute("aria-current"), row.cells[0].textContent.trim()])), [[tableLevel, "true", String(tableLevel)]],
    "the character's level row is highlighted");
  assert.notEqual(await featureDialog.locator("tr.is-current-level").evaluate(row => getComputedStyle(row).backgroundColor),
    await featureDialog.locator(".class-feature-table tbody tr").nth(tableLevel === 1 ? 1 : 0).evaluate(row => getComputedStyle(row).backgroundColor),
    "the highlighted row uses its own background");
  assert.equal(await featureDialog.evaluate(el => {
    const child = el.closest(".app-dialog"), parent = document.querySelector('.app-dialog[data-variant="spellbook"]');
    const childZ = Number(getComputedStyle(child).zIndex), parentZ = Number(getComputedStyle(parent).zIndex);
    return childZ > parentZ || (childZ === parentZ && Boolean(parent.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING));
  }), true, "class table paints above its parent manager even though inert parents do not block hit testing");
  assert.equal(await dialog.evaluate(el => el.closest(".app-dialog").inert), true, "class table isolates its parent manager");
  await page.keyboard.press("Escape");
  await featureDialog.waitFor({ state: "detached" });
  assert.equal(await dialog.evaluate(el => getComputedStyle(el.closest(".app-dialog")).zIndex === getComputedStyle(document.documentElement).getPropertyValue("--z-dialog").trim()), true, "closing the class table restores the spell manager layer");
  assert.equal(await classTable.evaluate(el => el === document.activeElement), true);
  assert.equal(await ringFilter.inputValue(), "1", "class table preserves manager filters");
  assert.equal(await selectedOnly.getAttribute("aria-pressed"), "true");
  assert.deepEqual(await dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.filter(input => input.checked).map(input => input.value)), ["mage-armor"]);
  assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "filtering never changes character or spell selections");
  await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "saving a filtered view preserves hidden draft selections");
  await page.locator("#spell-prepare").click();
  assert.equal(await showSources.isChecked(), false, "reopening resets the transient visibility setting");
  await showSources.check();
  await dialog.locator(".spell-prepared-source input").first().uncheck();
  assert.equal(await showSources.isChecked(), true, "draft refresh preserves source visibility");
  assert.equal(await sourceTags.evaluateAll(tags => tags.every(tag => !tag.hidden)), true);
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "canceling preserves retained sources");
  await apply(page, modern({ class: "wizard", level: "3" }, [player("mage-armor", "wizard")]));
  await page.locator("#spell-prepare").click();
  assert.equal(await dialog.locator('.spell-picker-option input[value="cure-wounds"]').count(), 0, "automatic class filter does not open another class's spell list");
  assert.equal(await dialog.locator(".spell-picker-option .spell-picker-name").evaluateAll(buttons => buttons.every(button => SpellCatalog.getClassIds(button.dataset.spellId).includes("wizard"))), true);
  await page.keyboard.press("Escape");
  // Non-casters keep only the permanent list unless they switch to manual or must remove old choices.
  await apply(page, modern({ class: "fighter", level: "1" }));
  await page.locator("#spell-prepare").click();
  const pickerArea = dialog.locator(".spellbook-manager"), noPreparation = dialog.locator(".spell-prepared-none");
  const clearButton = dialog.locator(".spell-prepared-clear");
  assert.equal(await pickerArea.isHidden(), true, "non-casters hide the search and candidate area");
  assert.equal(await noPreparation.innerText(), "目前職業等級沒有可準備的法術。");
  assert.equal(await clearButton.isHidden(), true, "non-casters hide the clear button");
  await dialog.locator("#manual-spell-management").click();
  await page.getByRole("alertdialog", { name: "啟用手動法術管理" }).getByRole("button", { name: "啟用手動管理", exact: true }).click();
  assert.equal(await pickerArea.isVisible(), true, "manual drafts show the picker for non-casters");
  assert.equal(await noPreparation.isHidden(), true);
  assert.equal(await clearButton.isVisible(), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await apply(page, modern({ class: "fighter", level: "1" }, [player("mage-armor", "wizard")]));
  await page.locator("#spell-prepare").click();
  assert.equal(await pickerArea.isVisible(), true, "leftover automatic choices keep the picker so they can be removed");
  assert.equal(await noPreparation.isHidden(), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await apply(page, modern({ class: "wizard", level: "1", race: "elf", "elf-lineage": "high_elf", "high-elf-cantrip": "light" }, [player("cure-wounds", "cleric"), player("ice-storm", "wizard")]));
  await page.locator("#spell-prepare").click();
  assert.equal(await disclosure.getAttribute("aria-expanded"), "true");
  assert.equal(await dialog.getByRole("button", { name: "永久準備", exact: true }).count(), 1);
  assert.equal(await showSources.isChecked(), false, "reopening resets the transient visibility setting");
  // The count row lists only the rings a 1st-level wizard can prepare; the unavailable
  // cleric selection still counts on its ring, the retained 4th-level one stays out of it.
  assert.match(await dialog.locator(".spell-picker-count").innerText(), /個 \| 戲法 0 \| 1環 1 \|$/u, "unavailable selections on preparable rings remain in the draft counts");
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Ice Storm");
  assert.equal(await dialog.locator(".spell-picker-note").innerText(), "目前不可用：目前等級尚未開放此法術環階。");
  await dialog.locator('input[value="ice-storm"]').click();
  assert.match(await dialog.locator(".spell-picker-count").innerText(), /個 \| 戲法 0 \| 1環 1 \|$/u);
  await disclosure.click();
  await dialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Cure Wounds");
  await dialog.locator('input[value="cure-wounds"]').click();
  assert.equal(await disclosure.getAttribute("aria-expanded"), "false", "draft refresh preserves source collapse");
  assert.equal(await dialog.locator(".spell-prepared-source-options").isVisible(), false);
  await page.keyboard.press("Escape"); assert.deepEqual(await playerIds(page), ["cure-wounds", "ice-storm"]);
  console.log("Prepared picker: toggle/search/ring filters, 1–4 columns, source collapse, draft counts, nested lookup and eligibility passed.");
}

async function verifyPreparedRingRange(page) {
  const dialog = pickerDialog(page), ringFilter = dialog.getByRole("combobox", { name: "篩選環階", exact: true });
  const rings = () => ringFilter.locator("option").evaluateAll(options => options.map(option => option.value));
  const open = async state => {
    await apply(page, modern({ "spellcasting-ability": "cha", ...state }));
    await page.locator("#spell-prepare").click();
    await dialog.waitFor();
  };
  const close = async () => { await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" }); };
  const countSuffix = async () => (await dialog.locator(".spell-picker-count").innerText()).replace(/^\d+ 個法術，已顯示 \d+ 個/u, "");
  // Automatic management lists cantrips only with a cantrip allowance or a cantrip-granting
  // option, and leveled rings only up to the highest spell slot. The count row lists the
  // rings the class can prepare: cantrips only with an allowance (including class-option cantrips).
  for (const [state, expected, suffix, message] of [
    [{ class: "wizard", level: "1" }, ["", "0", "1"], " | 戲法 0 | 1環 0 |", "wizard 1"],
    [{ class: "wizard", level: "5" }, ["", "0", "1", "2", "3"], " | 戲法 0 | 1環 0 | 2環 0 | 3環 0 |", "wizard 5"],
    [{ class: "cleric", level: "8" }, ["", "0", "1", "2", "3", "4"], " | 戲法 0 | 1環 0 | 2環 0 | 3環 0 | 4環 0 |", "cleric 8"],
    [{ class: "cleric", level: "10" }, ["", "0", "1", "2", "3", "4", "5"], " | 戲法 0 | 1環 0 | 2環 0 | 3環 0 | 4環 0 | 5環 0 |", "cleric 10 counts 5th level"],
    [{ class: "paladin", level: "2" }, ["", "1"], " | 1環 0 |", "paladin without Blessed Warrior"],
    [{ class: "paladin", level: "8" }, ["", "1", "2"], " | 1環 0 | 2環 0 |", "paladin 8 never counts 3rd or 4th level"],
    [{ class: "paladin", level: "2", "paladin-blessed-warrior": true }, ["", "0", "1"], " | 戲法 0 | 1環 0 |", "Blessed Warrior before choosing cantrips"],
    [{ class: "paladin", level: "5", "paladin-blessed-warrior": true, __classFeatureCantrips: { "class-paladin-blessed-warrior-cantrip-1": "guidance" } },
      ["", "0", "1", "2"], " | 戲法 1 | 1環 0 | 2環 0 |", "Blessed Warrior with a chosen cantrip"],
    [{ class: "ranger", level: "2" }, ["", "1"], " | 1環 0 |", "ranger without Druidic Warrior"],
    [{ class: "ranger", level: "8" }, ["", "1", "2"], " | 1環 0 | 2環 0 |", "ranger 8 never counts 3rd or 4th level"],
    [{ class: "ranger", level: "2", "ranger-druidic-warrior": true }, ["", "0", "1"], " | 戲法 0 | 1環 0 |", "Druidic Warrior"]
  ]) {
    await open(state);
    assert.deepEqual(await rings(), expected, message);
    assert.equal(await countSuffix(), suffix, `${message} count row`);
    await close();
  }
  await open({ class: "fighter", level: "5" });
  assert.equal(await dialog.locator(".spellbook-manager").isHidden(), true, "non-caster hides the ring filter with the picker");
  await close();
  // Retained higher-ring choices stay visible under all rings even though their ring is not listed.
  await apply(page, modern({ class: "wizard", level: "1", "spellcasting-ability": "int" }, [player("fireball", "wizard")]));
  await page.locator("#spell-prepare").click();
  assert.deepEqual(await rings(), ["", "0", "1"]);
  assert.equal(await dialog.locator('.spell-picker-option input[value="fireball"]').isChecked(), true);
  assert.equal(await dialog.locator('.spell-picker-option input[value="ice-storm"]').count(), 0, "automatic candidates stop at the highest slot");
  await close();
  // Manual management never blocks a ring: every class lists and checks cantrips through the highest playable ring.
  const playableRings = await page.evaluate(() => Array.from({ length: SpellCatalog.getMaxLevel() }, (_, index) => String(index + 1)));
  assert.deepEqual(playableRings, ["1", "2", "3", "4", "5", "6", "7", "8", "9"], "playable spells reach 9th level");
  await open({ class: "paladin", level: "1" });
  assert.deepEqual(await rings(), ["", "1"]);
  await dialog.locator("#manual-spell-management").click();
  await page.getByRole("alertdialog", { name: "啟用手動法術管理" }).getByRole("button", { name: "啟用手動管理", exact: true }).click();
  assert.deepEqual(await rings(), ["", "0", ...playableRings], "manual draft lists every ring");
  assert.match(await countSuffix(), new RegExp(`^ \\| ${playableRings.map(ring => `${ring}環 \\d+`).join(" \\| ")} \\|$`, "u"), "manual count row lists every playable ring");
  await ringFilter.selectOption("4");
  await dialog.locator("#manual-spell-management").click();
  assert.deepEqual(await rings(), ["", "1"], "returning to the automatic draft restores its rings");
  assert.equal(await ringFilter.inputValue(), "", "a removed ring falls back to all rings");
  await close();
  for (const cls of ["paladin", "ranger", "fighter"]) {
    await apply(page, modern({ class: cls, level: "1", "spellcasting-ability": "cha", "manual-spell-management": true }));
    await page.locator("#spell-prepare").click();
    assert.deepEqual(await rings(), ["", "0", ...playableRings], `${cls} manual lists every ring`);
    await selectPicker(page, "light"); await selectPicker(page, "ice-storm"); await selectPicker(page, "cone-of-cold"); await selectPicker(page, "wish");
    await dialog.getByRole("button", { name: "儲存", exact: true }).click();
    assert.deepEqual(await playerIds(page), ["light", "ice-storm", "cone-of-cold", "wish"], `${cls} manual keeps cantrips through the highest playable ring`);
  }
  // 六至九環有網站版：自動管理的環階選單與勾選清單仍只到職業的法術位（法師 8 級到四環），手動管理列到九環；
  // 從準備視窗查閱法術不改勾選清單。只供查閱的法術見 verifyReferenceOnlyPreparation。
  const candidateIds = () => dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.map(input => input.value));
  const searchBox = dialog.getByRole("searchbox", { name: "搜尋法術名稱" });
  for (const state of [{ class: "wizard", level: "8", "spellcasting-ability": "int" }, { class: "wizard", level: "8", "spellcasting-ability": "int", "manual-spell-management": true }]) {
    await apply(page, modern(state));
    await page.locator("#spell-prepare").click();
    await dialog.waitFor();
    const manualState = Boolean(state["manual-spell-management"]);
    assert.deepEqual(await rings(), manualState ? ["", "0", ...playableRings] : ["", "0", "1", "2", "3", "4"],
      "the preparation ring menu stops at the class's slots (automatic) or the highest playable ring (manual)");
    const ids = await candidateIds();
    assert.ok(ids.length > 0);
    assert.deepEqual(await page.evaluate(list => list.filter(id => !SpellCatalog.getSpell(id)), ids), [], "every preparation candidate is a playable spell");
    // 勾選清單分頁顯示，用名稱搜尋確認個別法術在不在清單裡。
    for (const id of ["chain-lightning", "wish"]) {
      await searchBox.fill(await page.evaluate(spellId => SpellCatalog.getSpell(spellId).nameEn, id));
      assert.equal(await dialog.locator(`.spell-picker-option input[value="${id}"]`).count(), manualState ? 1 : 0,
        manualState ? `manual management lists ${id}` : `automatic candidates stop at the highest slot, without ${id}`);
    }
    await searchBox.fill("");
    const before = await candidateIds();
    await dialog.locator(".spell-prepared-browse").first().click();
    const lookup = page.getByRole("dialog", { name: "查閱法術", exact: true });
    await lookup.locator("#spell-browse-class").selectOption("wizard");
    await lookup.locator("#spell-browse-ring").selectOption("9");
    await lookup.locator("#spell-browse-name").selectOption("wish");
    assert.deepEqual(await lookup.locator(".spell-version__tab").allInnerTexts(), ["網站版", "SRD", "原文"], "ninth-level spells show all three versions");
    await page.keyboard.press("Escape");
    await lookup.waitFor({ state: "detached" });
    assert.deepEqual(await candidateIds(), before, "looking up all SRD spells leaves the preparation list unchanged");
    await close();
  }
  // 查閱列出聖騎士一至五環，準備視窗只列有法術位的環階（8 級聖騎士一、二環）。
  await open({ class: "paladin", level: "8" });
  assert.deepEqual(await rings(), ["", "1", "2"], "paladin preparation keeps first and second level");
  const paladinCandidates = await candidateIds();
  assert.equal(paladinCandidates.some(id => ["revivify", "dispel-magic", "aura-of-life", "banishment"].includes(id)), false, "paladin spells above the slot level cannot be checked");
  await dialog.locator(".spell-prepared-browse").first().click();
  const paladinLookup = page.getByRole("dialog", { name: "查閱法術", exact: true });
  await paladinLookup.locator("#spell-browse-class").selectOption("paladin");
  assert.deepEqual(await paladinLookup.locator("#spell-browse-ring option").evaluateAll(options => options.map(option => option.value)),
    ["", "1", "2", "3", "4", "5"], "paladin lookup lists first through fifth level");
  await paladinLookup.locator("#spell-browse-ring").selectOption("3");
  await paladinLookup.locator("#spell-browse-name").selectOption("revivify");
  await paladinLookup.locator(".spell-version__tab").first().waitFor();
  await page.keyboard.press("Escape");
  await paladinLookup.waitFor({ state: "detached" });
  assert.deepEqual(await rings(), ["", "1", "2"]);
  assert.deepEqual(await candidateIds(), paladinCandidates, "paladin lookup leaves the preparation list unchanged");
  await close();
  // 放大鏡搜尋的「聖騎士四環」：四環法術在 20 級擴充時列入聖騎士法表，8 級聖騎士準備時提示「等級不足」（13 級起）。
  const before = await playerIds(page);
  await page.locator('[aria-controls="tab-spells"]').click();
  await page.locator("#spell-search-fab").click();
  await page.locator("#spell-search").fill("聖騎士四環");
  await page.locator("#spell-search").press("Enter");
  await page.locator("#spell-search-result-list button", { hasText: "防死結界" }).click();
  await page.locator(".quick-build-spell-prepare-confirm").click();
  const paladinTooLow = page.getByRole("dialog", { name: "等級不足", exact: true });
  assert.match(await paladinTooLow.innerText(), /聖騎士：13 級起/u, "fourth-level paladin spells name the paladin level that unlocks them");
  await paladinTooLow.getByRole("button", { name: "關閉", exact: true }).click();
  assert.deepEqual(await playerIds(page), before, "a paladin without fourth-level slots cannot prepare Death Ward");
  await page.locator("#spell-search").fill("");
  await page.locator("#spell-search").press("Enter");
  // 自動管理：從放大鏡搜尋點六環法術，等級不夠時提示「等級不足」，不會準備（法師 10 級還沒有六環法術位）。
  await apply(page, modern({ class: "wizard", level: "10", "spellcasting-ability": "int" }));
  const beforeHighRing = await playerIds(page);
  if (!(await page.locator("#spell-search").isVisible())) await page.locator("#spell-search-fab").click();
  await page.locator("#spell-search").fill("Chain Lightning");
  await page.locator("#spell-search").press("Enter");
  await page.locator("#spell-search-result-list button", { hasText: "Chain Lightning" }).click();
  await page.locator(".quick-build-spell-prepare-confirm").click();
  const tooLow = page.getByRole("dialog", { name: "等級不足", exact: true });
  const tooLowText = await tooLow.innerText();
  assert.match(tooLowText, /法師：11 級起/u, "sixth-level spells name the wizard level that unlocks them");
  // 還沒開放到 11 級的職業（依內容檔 maxLevel）說明支援的等級還不到；開放後改列「11 級起」。
  const sorcererMax = await page.evaluate(() => classRules.sorcerer.maxLevel);
  assert.match(tooLowText, sorcererMax >= 11 ? /術士：11 級起/u : /術士：目前支援的等級尚未開放/u, "sixth-level spells explain classes whose supported levels do not reach them");
  await tooLow.getByRole("button", { name: "關閉", exact: true }).click();
  assert.deepEqual(await playerIds(page), beforeHighRing, "a wizard without sixth-level slots cannot prepare Chain Lightning");
  await page.locator("#spell-search").fill("");
  await page.locator("#spell-search").press("Enter");
  console.log("Prepared ring range: automatic cantrip/slot rings, class-option cantrips, retained high rings, unrestricted manual rings, ninth-level lookup, sixth-level spells blocked without slots and SRD-only paladin lookup spells kept out of preparation passed.");
}

// 只供查閱（只有 SRD 版）的法術：目前內容檔沒有，用假資料把祈願術、連鎖閃電改成只供查閱，測這條保留的路徑。
// 手動管理也不列進勾選清單（環階選單照樣到九環，其他九環法術仍可選），只在「全職業法術查詢」查得到 SRD 版。
async function verifyReferenceOnlyPreparation(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  await routeReferenceOnlySpells(context, ["wish", "chain-lightning"]);
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const dialog = pickerDialog(page);
  const candidateIds = () => dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.map(input => input.value));
  try {
    await gotoWorkspaceSheet(page, url); await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries);
    assert.deepEqual(await page.evaluate(() => [SpellCatalog.getSpell("wish"), SpellCatalog.getReferenceSpell("chain-lightning")?.playable]),
      [undefined, false], "the fixture turns Wish and Chain Lightning into lookup-only spells");
    assert.equal(await page.evaluate(() => {
      const reference = RuleReferences.findByName("spell", SpellCatalog.getReferenceSpell("wish").nameZh);
      return RuleReferences.open("spell", reference.key, document.getElementById("spell-prepare"));
    }), true);
    const reader = page.locator('.app-dialog[data-variant="spell-readonly"]');
    await reader.locator(".spell-version__attribution").waitFor();
    assert.equal(await reader.locator(".spell-version__tab").count(), 0, "a reference with only SRD text has no site edition");
    assert.deepEqual(await reader.locator(".app-dialog__actions button").allTextContents(), ["關閉"], "a reference permits only reading");
    await reader.getByRole("button", { name: "關閉", exact: true }).click();
    for (const manual of [false, true]) {
      await apply(page, modern({ class: "wizard", level: "8", "manual-spell-management": manual }));
      await page.locator("#spell-prepare").click();
      await dialog.waitFor();
      const ids = await candidateIds();
      assert.deepEqual(await page.evaluate(list => list.filter(id => !SpellCatalog.getSpell(id)), ids), [], "every preparation candidate is a playable spell");
      // 勾選清單分頁顯示，用名稱搜尋確認個別法術在不在清單裡。
      const searchBox = dialog.getByRole("searchbox", { name: "搜尋法術名稱" });
      for (const [id, name, expected] of [["wish", "Wish", 0], ["chain-lightning", "Chain Lightning", 0], ["time-stop", "Time Stop", manual ? 1 : 0]]) {
        await searchBox.fill(name);
        assert.equal(await dialog.locator(`.spell-picker-option input[value="${id}"]`).count(), expected,
          expected ? `other ninth-level spells stay selectable in manual management (${id})` : `${id} cannot be checked`);
      }
      await searchBox.fill("");
      assert.deepEqual(await candidateIds(), ids, "clearing the search restores the list");
      if (manual) assert.equal(await dialog.getByRole("combobox", { name: "篩選環階", exact: true }).locator('option[value="9"]').count(), 1, "manual management still lists ninth level");
      await dialog.locator(".spell-prepared-browse").first().click();
      const lookup = page.getByRole("dialog", { name: "查閱法術", exact: true });
      await lookup.locator("#spell-browse-class").selectOption("wizard");
      await lookup.locator("#spell-browse-ring").selectOption("9");
      await lookup.locator("#spell-browse-name").selectOption("wish");
      await lookup.locator(".spell-version__attribution").waitFor();
      assert.equal(await lookup.locator(".spell-version__tab").count(), 0, "lookup-only spells show only the SRD text");
      await page.keyboard.press("Escape");
      await lookup.waitFor({ state: "detached" });
      assert.deepEqual(await candidateIds(), ids, "looking up all SRD spells leaves the preparation list unchanged");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    }
    assert.deepEqual(errors, [], "no browser errors with lookup-only spells");
    console.log("Lookup-only spells (fixture): kept out of automatic and manual preparation, SRD text only in the lookup passed.");
  } finally {
    await context.close();
  }
}

// 受祝福的勇者／德魯伊教戰士：勾選時例外開放牧師／德魯伊戲法；準備視窗、職業特性頁連結與放大鏡搜尋
// 都寫入同一組選項戲法欄（名額 2），取消選項後例外消失。
async function verifyClassOptionCantrips(page) {
  const dialog = pickerDialog(page), ringFilter = dialog.getByRole("combobox", { name: "篩選環階", exact: true });
  const option = id => dialog.locator(`.spell-picker-option input[value="${id}"]`);
  const choices = () => page.evaluate(() => SpellManagement.collectClassFeatureCantrips());
  const open = async () => { await page.locator("#spell-prepare").click(); await dialog.waitFor(); };
  const save = async () => { await dialog.getByRole("button", { name: "儲存", exact: true }).click(); await dialog.waitFor({ state: "detached" }); };
  const paladinKeys = ["class-paladin-blessed-warrior-cantrip-1", "class-paladin-blessed-warrior-cantrip-2"];
  await apply(page, modern({ class: "paladin", level: "2", "spellcasting-ability": "cha", "paladin-blessed-warrior": true }, [player("bless", "paladin")]));
  await open();
  await ringFilter.selectOption("0");
  assert.equal(await dialog.locator(".spell-picker-option").count() > 0, true, "cleric cantrips are listed");
  assert.doesNotMatch(await dialog.innerText(), /此職業沒有職業戲法/u);
  assert.equal(await option("druidcraft").count(), 0, "only the option's spell list is opened");
  assert.match(await dialog.locator(".spell-prepared-draft-counts").innerText(), /^戲法 0／2｜/u);
  await option("guidance").check(); await option("sacred-flame").check();
  assert.match(await dialog.locator(".spell-prepared-draft-counts").innerText(), /^戲法 2／2｜/u);
  assert.equal(await option("thaumaturgy").isDisabled(), true, "the option's two cantrip fields are the limit");
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  assert.deepEqual(Object.values(await choices()).filter(Boolean), [], "canceling keeps the cantrip fields");
  await open(); await ringFilter.selectOption("0");
  await option("guidance").check(); await option("sacred-flame").check();
  await save();
  assert.deepEqual(await choices(), Object.fromEntries(paladinKeys.map((key, index) => [key, ["guidance", "sacred-flame"][index]])));
  assert.deepEqual((await activeIds(page)).sort(), ["bless", "divine-smite", "guidance", "sacred-flame"].sort(), "saved cantrips become source entries");
  assert.deepEqual(await playerIds(page), ["bless"], "class option cantrips never join the player list");
  await open();
  assert.equal(await dialog.locator(`#spell-prepared-source-options [data-source-key^="class-paladin-blessed-warrior"]`).count(), 0,
    "editable option cantrips are not repeated as permanent preparations");
  assert.equal(await option("guidance").isEnabled(), true);
  await option("guidance").uncheck(); await save();
  assert.deepEqual(await choices(), { [paladinKeys[0]]: "", [paladinKeys[1]]: "sacred-flame" });
  // 職業特性頁的紅色法術名稱與放大鏡搜尋填入空的戲法欄；欄位滿了提示上限。
  await page.evaluate(() => { showTab("basic"); openCharacterFeatures("class"); });
  const link = page.locator('#character-features-modal .spell-highlight-action[data-spell-id="guidance"]').first();
  await link.click();
  await page.locator(".quick-build-spell-prepare-confirm").click();
  assert.equal((await choices())[paladinKeys[0]], "guidance", "the feature link fills the empty cantrip field");
  await page.keyboard.press("Escape");
  await page.evaluate(() => showTab("spells"));
  await page.locator("#spell-search-fab").click();
  await page.locator("#spell-search").fill("奇術");
  await page.locator("#spell-search").press("Enter");
  await page.locator("#spell-search-result-list button", { hasText: "奇術" }).first().click();
  await page.locator(".quick-build-spell-prepare-confirm").click();
  const full = page.getByRole("dialog", { name: "已達準備上限", exact: true });
  assert.match(await full.innerText(), /最多可選 2 個牧師戲法/u, "search follows the same two-field limit");
  await full.getByRole("button", { name: "關閉", exact: true }).click();
  assert.deepEqual(Object.values(await choices()).sort(), ["guidance", "sacred-flame"]);
  await page.locator("#spell-search").fill(""); await page.locator("#spell-search").press("Enter");
  // 取消選項後例外消失：視窗沒有戲法，搜尋準備回到「職業不符」。
  await apply(page, modern({ class: "paladin", level: "2", "spellcasting-ability": "cha", "paladin-blessed-warrior": false }));
  await open();
  assert.deepEqual(await ringFilter.locator("option").evaluateAll(options => options.map(item => item.value)), ["", "1"]);
  assert.equal(await option("guidance").count(), 0);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
  await page.evaluate(() => { void autoPrepareSpellFromFeature("guidance", document.getElementById("spell-prepare")); });
  await page.locator(".quick-build-spell-prepare-confirm").click();
  const mismatch = page.getByRole("dialog", { name: "職業不符", exact: true });
  await mismatch.getByRole("button", { name: "關閉", exact: true }).click();
  assert.deepEqual(await activeIds(page), ["divine-smite"], "without the option a paladin cannot prepare cleric cantrips");
  // 遊俠的德魯伊教戰士開放德魯伊戲法。
  await apply(page, modern({ class: "ranger", level: "2", "spellcasting-ability": "wis", "ranger-druidic-warrior": true }));
  await open(); await ringFilter.selectOption("0");
  assert.equal(await option("sacred-flame").count(), 0);
  await option("druidcraft").check(); await save();
  assert.equal((await choices())["class-ranger-druidic-warrior-cantrip-1"], "druidcraft");
  assert.deepEqual(await activeIds(page), ["hunters-mark", "druidcraft"]);
  // 兩種戰鬥風格並存時，各自的兩個欄位、可選法表與施法職業不能合併。
  const rangerKey = "class-ranger-druidic-warrior-cantrip-1";
  const dual = modern({ class: "paladin", level: "2", "spellcasting-ability": "cha", "paladin-blessed-warrior": true,
    __multiclass: { enabled: true, classes: [{ classId: "ranger", level: 2,
      options: { values: { "ranger-druidic-warrior": true, "mc-spellcasting-ability": "wis" } } }] } });
  await apply(page, dual);
  await open();
  await ringFilter.selectOption("0");
  assert.equal(await option("druidcraft").count(), 0);
  await option("sacred-flame").check();
  await option("guidance").check();
  assert.match(await dialog.locator(".spell-prepared-draft-counts").innerText(), /^戲法 2／2｜/u);
  await dialog.locator('.spell-prepared-class-tab[data-class-id="ranger"]').click();
  await ringFilter.selectOption("0");
  assert.equal(await option("sacred-flame").count(), 0);
  assert.equal(await option("guidance").isDisabled(), true, "另一職業已選的共通戲法不再占用第二份名額");
  await option("druidcraft").check();
  assert.match(await dialog.locator(".spell-prepared-draft-counts").innerText(), /^戲法 1／2｜/u);
  await save();
  assert.deepEqual(await choices(), { [paladinKeys[0]]: "sacred-flame", [paladinKeys[1]]: "guidance", [rangerKey]: "druidcraft" });
  await page.evaluate(() => { void autoPrepareSpellFromFeature("shillelagh", document.getElementById("spell-prepare")); });
  await page.locator(".quick-build-spell-prepare-confirm").click();
  assert.equal((await choices())["class-ranger-druidic-warrior-cantrip-2"], "shillelagh");
  assert.deepEqual(await page.evaluate(() => TabletopSpells.getSelectedSpellEntries().filter(entry => entry.selectableSpellClass)
    .map(entry => [entry.spellId, entry.spellClass, entry.selectableSpellClass]).sort()),
  [["druidcraft", "ranger", "druid"], ["guidance", "paladin", "cleric"], ["sacred-flame", "paladin", "cleric"], ["shillelagh", "ranger", "druid"]]);
  const stale = { [paladinKeys[0]]: "druidcraft", [paladinKeys[1]]: "cure-wounds" };
  await apply(page, { ...dual, __spellManagement: { ...dual.__spellManagement, classFeatureCantrips: stale } });
  assert.deepEqual(await choices(), stale, "來源不符的既有選擇保留原 ID");
  assert.deepEqual((await activeIds(page)).sort(), ["divine-smite", "hunters-mark"], "非牧師戲法不能由受祝福的勇者授予");
  console.log("Class option cantrips: Blessed Warrior and Druidic Warrior open their cantrip lists in the dialog, feature links and search, share the two cantrip fields and disappear with the option passed.");
}

// Every path into the preparation dialog goes through #spell-prepare / openPreparedManager;
// the ability requirement follows the field's visibility so it can never become a dead end.
// 尋獲魔寵的一般形態在每個法術詳情入口都能點開資料，疊在原視窗上、關閉後回到原視窗。
async function verifyFamiliarReferences(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  const page = await context.newPage();
  await disableClassPrompts(page);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  // 魔寵資料卡（怪物資料庫的卡，標題「獵鷹 Hawk」）。
  const reference = page.locator('.app-dialog[data-variant="spell-readonly"]').filter({ has: page.locator('.beast-card[data-beast="hawk"]') });
  const isOnTop = locator => locator.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const x = Math.min(innerWidth - 1, rect.left + rect.width / 2);
    const y = Math.min(innerHeight - 1, rect.top + Math.min(rect.height / 2, 40));
    return !el.closest("[inert]") && el.contains(document.elementFromPoint(x, y));
  });
  const checkHawk = async (container, label) => {
    const names = container.locator("button.spell-readonly-reference[data-beast]");
    assert.equal(await names.count(), 11, `${label}: every familiar form is a reference`);
    assert.equal(await container.locator('button.spell-readonly-reference[data-beast="owl"]').textContent(), "貓頭鷹", `${label}: 貓頭鷹 is not split into 貓`);
    const hawk = container.locator('button.spell-readonly-reference[data-beast="hawk"]').first();
    await hawk.scrollIntoViewIfNeeded();
    await hawk.click();
    await reference.waitFor();
    assert.equal(await isOnTop(reference.locator(".app-dialog__surface")), true, `${label}: familiar stats appear above the spell detail`);
    await reference.locator(".app-dialog__button--primary").click();
    await reference.waitFor({ state: "detached" });
    assert.equal(await container.isVisible(), true, `${label}: closing the familiar keeps the spell detail open`);
    assert.equal(await hawk.evaluate(el => el === document.activeElement), true, `${label}: focus returns to the familiar name`);
  };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.Spellbook && window.quickBuild && window.TabletopSpells);
    for (const width of [1100, 360]) {
      await page.setViewportSize({ width, height: 850 });
      await apply(page, modern({ class: "warlock", level: "3", "spellcasting-ability": "cha" }));
      const chain = await page.evaluate(() => document.querySelector('#eldritch-invocations-output input[data-invocation-name="鏈之魔契"]')?.id);
      assert(chain, "chain pact invocation exists");
      await apply(page, modern({ class: "warlock", level: "3", "spellcasting-ability": "cha", [chain]: true }));

      // 法術書唯讀視窗
      await page.evaluate(() => { void Spellbook.openReadOnly("find-familiar", document.getElementById("spell-prepare")); });
      const readOnly = page.locator('.app-dialog[data-variant="spell-readonly"]').filter({ has: page.locator(".spell-readonly-detail") });
      await checkHawk(readOnly, "read-only spellbook detail");
      await readOnly.locator(".app-dialog__button--primary").click();
      await page.evaluate(() => { void Spellbook.openReadOnly("mage-armor", document.getElementById("spell-prepare")); });
      assert.equal(await readOnly.locator("button.spell-readonly-reference").count(), 0, "other spells get no familiar references");
      await readOnly.locator(".app-dialog__button--primary").click();
      await page.evaluate(() => { void Spellbook.openReadOnly("find-steed", document.getElementById("spell-prepare")); });
      assert.equal(await readOnly.locator('button.spell-readonly-reference[data-beast="otherworldly_steed"]').textContent(), "異界坐騎", "find steed links the otherworldly steed");
      // 異界坐騎是怪物資料庫裡的法術召喚物：按鈕開資料庫的資料卡（數值寫成隨法術環階的公式），怪物資料的清單、搜尋與 {生物名稱} 都不列它。
      if (width === 1100) {
        await readOnly.locator('button.spell-readonly-reference[data-beast="otherworldly_steed"]').click();
        const steed = page.locator('.app-dialog[data-variant="spell-readonly"]').filter({ has: page.locator('.beast-card[data-beast="otherworldly_steed"]') });
        await steed.locator(".monster-srd__type").waitFor();
        assert.match(await steed.locator(".beast-card").innerText(), /異界坐騎[\s\S]*Otherworldly Steed[\s\S]*天界生物、精類或邪魔（由你選擇）[\s\S]*AC 10 \+ 每法術環階1[\s\S]*需4環以上法術[\s\S]*兇惡凝視（長休後恢復；僅限邪魔）/u,
          "find steed opens the bestiary card with spell-level formulas");
        const previewLevel = steed.getByLabel("施法環階");
        assert.equal(await previewLevel.locator('option[value="1"]').count(), 0, "steed starts at its spell level");
        await previewLevel.selectOption("3");
        assert.doesNotMatch(await steed.locator(".monster-srd__stats").first().innerText(), /飛行/u);
        assert.equal(await steed.locator('[data-bestiary-roll^="1d20"]').count(), 0);
        assert.equal(await steed.locator('[data-bestiary-roll="1d8+3"]').count(), 1);
        await previewLevel.selectOption("4");
        assert.match(await steed.locator(".monster-srd__stats").first().innerText(), /AC 14[\s\S]*HP 45[\s\S]*飛行 60 呎/u);
        assert.equal(await steed.locator('[data-bestiary-roll="2d8+4"]').count(), 1);
        await steed.getByText("手填施法者數值", { exact: true }).click();
        await steed.getByLabel("法術命中", { exact: true }).fill("7");
        await steed.getByLabel("法術DC", { exact: true }).fill("15");
        assert.equal(await steed.locator('[data-bestiary-roll="1d20+7"]').count(), 1);
        assert.match(await steed.locator('[data-bestiary-entry="fell-glare"]').innerText(), /DC 15/u);
        await steed.locator(".app-dialog__button--primary").click();
        await steed.waitFor({ state: "detached" });
        assert.deepEqual(await page.evaluate(() => [BestiaryCatalog.list().some(row => row.id === "otherworldly_steed"),
          BestiaryCatalog.list({ includeSummons: true }).some(row => row.id === "otherworldly_steed"), BestiaryCatalog.findByName("異界坐騎"),
          BestiaryCatalog.getTabletopView("otherworldly_steed")]), [false, true, null, null], "the steed stays out of the bestiary list, search and name lookup");
      }
      assert.equal((await readOnly.locator(".spell-readonly-description").textContent()).includes("<span"), false, "find steed shows no raw markup");
      // 行內的野獸按鈕不套主題按鈕的最小高度，所在那一行和一般文字同高。
      assert.equal(await readOnly.locator('button.spell-readonly-reference[data-beast="otherworldly_steed"]').evaluate(el => {
        const line = parseFloat(getComputedStyle(el.parentElement).lineHeight);
        return el.getBoundingClientRect().height <= line + 1;
      }), true, "find steed: beast reference does not stretch its line");
      await readOnly.locator(".app-dialog__button--primary").click();
      if (width === 1100) {
        // open() 的 Promise 要等視窗關掉才結束，不能直接 await。
        await page.evaluate(() => { void BestiaryViewer.open(); });
        const viewer = page.locator(".app-dialog").filter({ has: page.locator(".bestiary-viewer__search") }).last();
        await viewer.locator(".bestiary-viewer__search").fill("Otherworldly");
        await page.waitForTimeout(300);
        assert.equal(await viewer.locator('[data-creature-id="otherworldly_steed"]').count(), 0, "bestiary search does not list the steed");
        assert.equal((await viewer.innerText()).includes("異界坐騎"), false, "bestiary search does not show the steed");
        await viewer.locator(".app-dialog__close").click();
        await viewer.waitFor({ state: "detached" });
      }
      await page.evaluate(() => { void Spellbook.openReadOnly("phantom-steed", document.getElementById("spell-prepare")); });
      assert.equal(await readOnly.locator('button.spell-readonly-reference[data-beast="riding_horse"]').textContent(), "騎乘馬", "phantom steed links the riding horse");
      await readOnly.locator(".app-dialog__button--primary").click();

      // 魔祈頁的「尋獲魔寵」：角色能力視窗上的法術詳情（快速創角視窗）
      await page.evaluate(() => { openCharacterFeatures("invocations", document.getElementById("spell-prepare")); });
      const abilities = page.locator("#character-features-modal");
      await abilities.locator('.spell-highlight-action[data-spell-id="find-familiar"]').first().click();
      const quickDetail = page.locator("#quick-build-spell-detail");
      await quickDetail.locator(".quick-build-spell-detail-shell").waitFor();
      await checkHawk(quickDetail, "invocation spell detail");
      await page.keyboard.press("Escape");
      assert.equal(await quickDetail.isVisible(), false, "Escape closes the spell detail after the familiar");
      assert.equal(await abilities.isVisible(), true, "the abilities dialog stays open");
      await abilities.locator(".app-dialog__close").click();

      // 跑團法術詳情
      await page.evaluate(() => { void TabletopSpells.showSpellDetail("find-familiar", document.getElementById("spell-prepare")); });
      const tabletop = page.locator(".app-dialog").filter({ has: page.locator(".tabletop-spell-detail") });
      await tabletop.waitFor();
      await checkHawk(tabletop, "tabletop spell detail");
      await tabletop.locator(".app-dialog__close").click();

      // 查閱法術
      await page.evaluate(() => { void openSpellBrowser(document.getElementById("spell-prepare")); });
      const browserDialog = page.locator('.app-dialog[data-variant="spell-browser"]');
      await browserDialog.locator("#spell-browse-name").selectOption("find-familiar");
      await checkHawk(browserDialog, "spell browser");
      await browserDialog.locator(".app-dialog__button--primary").click();
      await browserDialog.waitFor({ state: "detached" });
    }
    assert.deepEqual(errors, [], "browser runtime errors");
    console.log("Familiar references: read-only, invocation/quick-build, tabletop and spell browser details open stacked familiar stats at 1100/360 widths passed.");
  } finally {
    await context.close();
  }
}

// 兼職 C6：法術位合併與契約魔法卡、各職業的施法屬性與準備名額、準備法術視窗的職業頁籤、分享與存檔。
async function verifyMulticlassSpellcasting(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await disableClassPrompts(page);
    await page.addInitScript(() => {
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
    });
    await gotoWorkspaceSheet(page, url); await page.waitForFunction(() => window.SpellManagement?.getEntries && window.Spellbook);
    const base = { background: "sage", race: "human", wis: "16", int: "14", cha: "14" };
    const result = await page.evaluate(async base => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 150));
      const out = {};
      applyStateObject({ ...base, class: "druid", level: "5", "spellcasting-ability": "wis",
        __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 3 }, { classId: "fighter", level: 2 }] },
        __spellManagement: { version: 2, manual: false, entries: [{ spellId: "cure-wounds", spellClass: "druid", level: 1 }, { spellId: "magic-missile", spellClass: "wizard", level: 1 }] } });
      await wait();
      showTab("spells");
      out.slots = [1, 2, 3, 4, 5].map(ring => Array.from(document.querySelectorAll(`#spellslot${ring}-row input`)).filter(box => !box.disabled).length);
      out.pactHidden = document.getElementById("picked-pact").closest(".spell-picked-box").hidden;
      out.rows = [document.getElementById("spell-casting-primary-name").textContent,
        ...Array.from(document.querySelectorAll("#spell-casting-class-rows [data-casting-class]"), row => row.dataset.castingClass)];
      out.requirement = getPreparedSpellRequirement();
      out.listHidden = document.getElementById("spell-current-list").hidden;
      const hintOf = () => { const hint = document.getElementById("spellcasting-ability-mc-wizard-hint"); return hint.hidden ? "" : hint.textContent; };
      out.hintBefore = hintOf();
      const select = document.getElementById("spellcasting-ability-mc-wizard");
      select.value = "int"; select.dispatchEvent(new Event("change", { bubbles: true }));
      await wait();
      out.hintAfter = hintOf();
      out.requirementAfter = getPreparedSpellRequirement();
      out.wizardNumbers = Array.from(document.querySelectorAll('#spell-casting-class-rows [data-casting-class="wizard"] input'), input => input.value);
      out.savedAbility = collectStateObject().__multiclass.classes[0].options;
      out.sharedAbility = collectShareState().__multiclass?.classes?.[0]?.options;
      out.tags = Array.from(document.querySelectorAll("#picked-level1 .spell-picked-item"), item => item.textContent.trim());
      const selected = TabletopSpells.getSelectedSpellEntries();
      out.castNumbers = ["magic-missile", "cure-wounds"].map(id => TabletopSpells.getEntryCastNumbers(selected.find(entry => entry.spellId === id))?.text || null);
      out.limits = SpellManagement.getLimitsByClass().map(limits => [limits.classId, limits.cantrips, limits.prepared, limits.maxLevel]);
      out.addShield = SpellManagement.addPlayerSpell("shield", { spellClass: "wizard" });
      out.addSameSpell = SpellManagement.addPlayerSpell("cure-wounds", { spellClass: "wizard" });
      out.addFireball = SpellManagement.addPlayerSpell("fireball", { spellClass: "wizard" });
      out.counts = ["druid", "wizard"].map(classId => SpellManagement.getPreparationCounts(undefined, { classId }).prepared);
      // 拿掉法師：法師準備的法術保留、不能用（說明是哪個職業）。
      setCharacterMulticlassState({ enabled: true, classes: [{ classId: "fighter", level: 2 }] });
      out.removedReason = SpellManagement.getAvailabilityReason({ spellId: "shield", spellClass: "wizard", level: 1 });
      out.keptAfterRemove = SpellManagement.getPlayerEntries().map(entry => entry.spellId);
      // 契術師 5／聖騎士 2：一般法術位照聖騎士自己的表，契約另一張卡。
      applyStateObject({ ...base, class: "warlock", level: "5", "spellcasting-ability": "cha",
        __multiclass: { enabled: true, classes: [{ classId: "paladin", level: 2 }] }, __pactSlotsUsed: 1 });
      await wait();
      out.pact = { hidden: document.getElementById("picked-pact").closest(".spell-picked-box").hidden, title: document.getElementById("pactslot-title").textContent,
        boxes: Array.from(document.querySelectorAll("#pactslot-row input"), box => `${box.disabled ? "-" : box.checked ? "x" : "o"}`).join(""),
        ring1: Array.from(document.querySelectorAll("#spellslot1-row input")).filter(box => !box.disabled).length,
        ring3: Array.from(document.querySelectorAll("#spellslot3-row input")).filter(box => !box.disabled).length,
        saved: collectStateObject().__pactSlotsUsed, shared: Object.hasOwn(collectShareState(), "__pactSlotsUsed") };
      out.rejected = [5, -1, 1.5, "1"].map(value => { try { validateCharacterState({ __pactSlotsUsed: value }); return false; } catch (_error) { return true; } });
      out.restSpecs = TabletopMode.getRestContext().specs.filter(spec => /slots/u.test(spec.key)).map(spec => [spec.key, spec.recovery.shortRest]);
      const rebuke = { spellId: "hellish-rebuke", spellClass: "warlock", spell: SpellCatalog.getSpell("hellish-rebuke"), castMode: "slot", fixedCastLevel: 1 };
      const options = TabletopMode.getSpellCastOptions(rebuke);
      out.castMethods = options.methods.map(method => [method.id, method.effectiveLevel]);
      out.defaultMethod = options.defaultMethod;
      out.pactCommit = TabletopMode.commitSpellCastResource(rebuke, { method: "pact-slot", resourceId: options.methods.find(method => method.id === "pact-slot").resourceId }).ok;
      out.pactUsedAfter = collectStateObject().__pactSlotsUsed;
      return out;
    }, base);
    assert.deepEqual(result.slots, [4, 3, 3, 2, 0], "C6：德魯伊 5／法師 3 合併法術位（施法等級 8）");
    assert.equal(result.pactHidden, true, "C6：沒有契約時沒有契約魔法卡");
    assert.deepEqual(result.rows, ["德魯伊", "wizard"], "C6：施法能力第一列是起始職業，戰士不列");
    assert.equal(result.requirement, "請先選好法師的施法屬性，才能使用『準備法術』。", "C6：兼職職業沒選施法屬性時擋準備法術");
    assert.equal(result.listHidden, true, "施法能力表已顯示職業時收起法術清單");
    assert.equal(result.requirementAfter, "", "C6：選好後可以準備");
    assert.deepEqual([result.hintBefore, result.hintAfter], ["通常用智力", ""], "C6：兼職職業還沒選施法屬性時提示通常用的屬性，選了就收起（不自動帶入）");
    assert.deepEqual(result.wizardNumbers, ["+2", "14", "+6"], "C6：法師那一列用智力算（總等級 10，熟練 +4）");
    assert.deepEqual([result.savedAbility, result.sharedAbility], Array(2).fill({ values: { "mc-spellcasting-ability": "int" }, lists: {} }), "C6：兼職施法屬性存在那一筆的 options（autosave／JSON／分享）");
    assert.deepEqual(result.castNumbers, ["智力・豁免 DC 14・攻擊 +6", null], "C6：跑團的兼職職業法術用那個職業的施法屬性，起始職業的照角色卡");
    assert.deepEqual(result.tags.filter(text => /療傷術|魔法飛彈/u.test(text)), ["療傷術[德]", "魔法飛彈[法]"], "C6：玩家準備的法術標職業縮寫");
    assert.deepEqual(result.limits, [["druid", 3, 9, 3], ["wizard", 3, 6, 2]], "C6：各職業自己的名額與環階");
    assert.deepEqual([result.addShield, result.addSameSpell, result.addFireball], [true, false, false], "C6：同一個法術只能一個職業準備；法師 3 級不能準備三環");
    assert.deepEqual(result.counts, [1, 2], "C6：準備數逐職業");
    assert.equal(result.removedReason, "角色目前沒有法師這個職業。", "C6：拿掉職業後說明原因");
    assert.ok(result.keptAfterRemove.includes("shield"), "C6：拿掉職業後準備的法術保留");
    assert.deepEqual(result.pact, { hidden: false, title: "契約魔法・三環", boxes: "xo--", ring1: 2, ring3: 0, saved: 1, shared: false }, "C6：契約魔法卡與用量（autosave 帶、分享不帶）");
    assert.deepEqual(result.rejected, [true, true, true, true], "C6：契約法術位用量不合格整份拒絕");
    assert.deepEqual(result.restSpecs, [["spell-slots-1", null], ["pact-slots", "all"]], "C6：只有契約法術位短休恢復");
    assert.deepEqual(result.castMethods, [["slot", 1], ["pact-slot", 3]], "C6：施法方式有一般法術位與契約法術位");
    assert.equal(result.defaultMethod, "slot", "C6：預設環階低的那種");
    assert.deepEqual([result.pactCommit, result.pactUsedAfter], [true, 2], "C6：用契約法術位施法扣契約那一格");
    // 準備法術視窗的職業頁籤：換頁籤換名額；另一個職業準備的法術勾著、停用。
    await page.evaluate(async base => {
      applyStateObject({ ...base, class: "druid", level: "5", "spellcasting-ability": "wis",
        __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 3, options: { values: { "mc-spellcasting-ability": "int" } } }] },
        __spellManagement: { version: 2, manual: false, entries: [{ spellId: "cure-wounds", spellClass: "druid", level: 1 }, { spellId: "magic-missile", spellClass: "wizard", level: 1 }] } });
      await new Promise(resolve => setTimeout(resolve, 150));
      showTab("spells");
    }, base);
    await page.locator("#spell-prepare").click();
    const tabs = page.locator(".spell-prepared-class-tab");
    await tabs.first().waitFor();
    // 頁籤裡有全名、兩字、一字三段（照寬度只顯示一段），讀屏與滑鼠提示是全名（12-02 手機排版）。
    assert.deepEqual(await tabs.evaluateAll(items => items.map(tab => [tab.title, tab.getAttribute("aria-label")])),
      [["德魯伊 5 級", "德魯伊 5 級"], ["法師 3 級", "法師 3 級"]], "C6：準備法術視窗的職業頁籤");
    assert.equal(await page.locator(".spell-prepared-class-note").textContent(), "德魯伊和法師的準備名額分開計算；同一個法術只能由其中一個職業準備。", "C6：2 職業的說明句");
    assert.equal(await page.locator(".spell-prepared-draft-counts").textContent(), "戲法 0／3｜一至三環 1／9", "C6：德魯伊頁籤的名額");
    await tabs.nth(1).click();
    assert.equal(await tabs.nth(1).getAttribute("aria-selected"), "true", "C6：換到法師頁籤");
    assert.equal(await page.locator(".spell-prepared-draft-counts").textContent(), "戲法 0／3｜一至二環 1／6", "C6：法師頁籤的名額");
    await page.locator(".spellbook-manager input[type=search]").fill("Cure Wounds");
    const cure = page.locator('.spell-picker-option:has(button[data-spell-id="cure-wounds"])');
    assert.equal(await cure.count(), 0, "C6：療傷術不在法師清單（不出現在法師頁籤）");
    await page.locator(".spellbook-manager input[type=search]").fill("Shield");
    await page.locator('.spell-picker-option:has(button[data-spell-id="shield"]) input').check();
    await page.locator(".app-dialog__button--primary", { hasText: "儲存" }).click();
    assert.deepEqual(await page.evaluate(() => SpellManagement.getPlayerEntries().map(entry => [entry.spellId, entry.spellClass])),
      [["cure-wounds", "druid"], ["magic-missile", "wizard"], ["shield", "wizard"]], "C6：在法師頁籤勾的記法師");
    // 升級額外戲法（4 級）：兼職法師在它自己的容器有一份選單，選的戲法記法師、名額照法師（C3-a 留給 C6 的）。
    const levelUp = await page.evaluate(async base => {
      applyStateObject({ ...base, class: "druid", level: "4", "spellcasting-ability": "wis",
        __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 4, options: { values: { "mc-spellcasting-ability": "int" } } }] },
        __spellManagement: { version: 2, manual: false, entries: [] } });
      await new Promise(resolve => setTimeout(resolve, 150));
      const select = document.getElementById("class-level-up-cantrip-wizard-4");
      const out = { inContainer: Boolean(select?.closest("#classFeatures-wizard")), starting: Boolean(document.querySelector("#classFeatures #class-level-up-cantrip")),
        options: select ? Array.from(select.options).filter(option => option.value).length : 0 };
      // 法師戲法名額 4（4 級）：先放 3 個法師戲法，再用升級選單選第 4 個。
      SpellManagement.setPlayerEntries(["light", "mage-hand", "message"].map(spellId => ({ spellId, spellClass: "wizard", level: 0 })));
      out.set = setLevelUpCantrip(4, "fire-bolt", "wizard");
      out.entry = SpellManagement.getPlayerEntries().find(entry => entry.spellId === "fire-bolt");
      out.druidState = getLevelUpCantripStates().filter(state => state.className === "druid").map(state => Boolean(state.entry));
      return out;
    }, base);
    assert.deepEqual([levelUp.inContainer, levelUp.starting, levelUp.options > 0, levelUp.set], [true, true, true, true], "C6：兼職法師的升級額外戲法選單在它的容器、可以選");
    assert.deepEqual([levelUp.entry?.spellClass, levelUp.entry?.classFeatureCantrip], ["wizard", "class-wizard-level-4"], "C6：升級額外戲法記法師、帶法師的標記");
    assert.deepEqual(levelUp.druidState, [false], "C6：法師的戲法不算德魯伊的升級額外戲法");
    // 手機排版：施法能力表只顯示一次欄名，收起重複的清單，準備法術視窗不被頁籤撐寬。
    await page.setViewportSize({ width: 375, height: 812 });
    const eight = await page.evaluate(async base => {
      const classes = ["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock"].map(classId => ({ classId, level: 1,
        options: { values: { "mc-spellcasting-ability": classId === "bard" ? "cha" : "int" } } }));
      applyStateObject({ ...base, class: "wizard", level: "1", "spellcasting-ability": "int", __multiclass: { enabled: true, classes } });
      await new Promise(resolve => setTimeout(resolve, 200));
      showTab("spells");
      const blocks = [document.getElementById("spell-casting-stats-wrap"), ...document.querySelectorAll("#spell-casting-class-rows [data-casting-class]")];
      const list = document.getElementById("spell-current-list");
      return { heads: blocks.map(block => block.classList.contains("spell-casting-stats--head")),
        labelsShown: blocks.map(block => Array.from(block.querySelectorAll(".stat-label")).some(label => label.offsetParent)),
        rowHeight: Math.round(blocks[1].getBoundingClientRect().height),
        listHidden: list.getClientRects().length === 0 };
    }, base);
    assert.deepEqual(eight.heads, [true, ...Array(7).fill(false)], "C6 手機：表頭只在第一列");
    assert.deepEqual(eight.labelsShown, [true, ...Array(7).fill(false)], "C6 手機：兼職那幾列不重複欄名");
    assert.ok(eight.rowHeight < 60, `C6 手機：兼職一列不超過一行（${eight.rowHeight}px）`);
    assert.equal(eight.listHidden, true, "手機上的施法能力表也只顯示一次職業");
    await page.locator("#spell-prepare").click();
    await page.locator(".spell-prepared-class-tab").first().waitFor();
    const dialog = await page.evaluate(() => {
      const body = document.querySelector(".spell-prepared-manager");
      const tabList = body.querySelector(".spell-prepared-class-tabs");
      return { note: body.querySelector(".spell-prepared-class-note").textContent, fit: tabList.dataset.labelFit,
        bodyFits: body.scrollWidth <= body.clientWidth + 1, tabsFit: tabList.getBoundingClientRect().right <= body.getBoundingClientRect().right + 1 };
    });
    assert.equal(dialog.note, "各職業的準備名額分開計算；同一個法術只能由其中一個職業準備。", "C6 手機：3 個以上職業的說明句");
    assert.ok(["medium", "narrow", "scroll"].includes(dialog.fit), `C6 手機：8 個頁籤縮寫（${dialog.fit}）`);
    assert.deepEqual([dialog.bodyFits, dialog.tabsFit], [true, true], "C6 手機：頁籤不把視窗撐寬");
    await page.keyboard.press("Escape");
    // 跑團標題：兩個以上職業時「兼職LV<總等級> | 種族」，單職業顯示職業名稱與等級。
    const headers = await page.evaluate(async base => {
      const read = () => { TabletopMode.refresh(); return document.getElementById("tabletop-character-summary").textContent; };
      TabletopMode.setMode("tabletop");
      const multi = read();
      applyStateObject({ ...base, class: "wizard", level: "3", "spellcasting-ability": "int" });
      await new Promise(resolve => setTimeout(resolve, 150));
      const single = read();
      TabletopMode.setMode("sheet");
      return [multi, single];
    }, base);
    assert.deepEqual(headers, ["兼職LV8 | 人類", "法師LV3 | 人類"], "C6：跑團標題兼職時使用總等級");
    await page.setViewportSize({ width: 1100, height: 850 });
    assert.deepEqual(errors, [], "C6：沒有執行錯誤");
    console.log("Multiclass spellcasting (C6): merged slots, pact card, per-class abilities and limits, prepare tabs, rest and casting passed.");
  } finally { await page.close(); }
}

async function verifyPreparedAbilityGate(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  try {
    await disableClassPrompts(page);
    await page.addInitScript(() => {
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
    });
    await gotoWorkspaceSheet(page, url); await page.waitForFunction(() => window.SpellManagement?.getEntries && window.Spellbook);
    const button = page.locator("#spell-prepare"), requirement = page.locator("#spell-prepared-requirements");
    const ability = page.locator("#spellcasting-ability"), dialog = pickerDialog(page);
    const requirementText = requirement.locator(".spell-requirement-jump__text");
    const jump = requirement.getByRole("button", { name: /前往選擇$/ });
    // 「前往選擇」：只差施法屬性時留在法術頁標出它；角色選擇沒選完時到數值頁，只標出沒選的欄位。跳轉不改選擇。
    const jumpTo = async () => {
      await page.evaluate(() => showTab("spells"));
      await page.waitForFunction(() => !document.querySelector(".onboarding-jump-target"), null, { timeout: 5000 });
      await jump.click();
      await page.waitForFunction(() => document.querySelector(".onboarding-jump-target"));
      return page.evaluate(() => ({
        basic: !document.getElementById("tab-basic").hidden,
        spells: !document.getElementById("tab-spells").hidden,
        focused: document.activeElement?.id,
        highlighted: [...document.querySelectorAll(".onboarding-jump-target")].map(el => el.id)
      }));
    };
    await apply(page, modern({ class: "wizard", level: "5", "spellcasting-ability": "" }));
    assert.equal(await ability.isVisible(), true);
    assert.equal(await button.isDisabled(), true, "a visible empty ability blocks preparation");
    assert.equal(await requirementText.innerText(), "請先選好施法屬性，才能使用『準備法術』。");
    assert.deepEqual(await jumpTo(), { basic: false, spells: true, focused: "spellcasting-ability", highlighted: ["spellcasting-ability"] }, "only the ability is missing: highlight it on the spells tab");
    assert.equal(await ability.inputValue(), "", "jumping does not choose anything");
    await page.evaluate(() => Spellbook.openPreparedManager(document.getElementById("spell-prepare")));
    assert.equal(await dialog.count(), 0, "direct calls honor the ability requirement");
    await ability.selectOption("int");
    assert.equal(await button.isEnabled(), true); assert.equal(await requirement.isVisible(), false);
    await apply(page, modern({ class: "wizard", level: "5", race: "", "spellcasting-ability": "" }));
    assert.equal(await requirementText.innerText(), "請先選好職業、等級、背景、種族與施法屬性，才能使用『準備法術』。");
    assert.deepEqual(await jumpTo(), { basic: true, spells: false, focused: "race", highlighted: ["race"] }, "missing character choices: highlight only the empty ones on the stats tab");
    await apply(page, modern({ class: "", level: "5", background: "" }));
    const missingTwo = await jumpTo();
    assert.deepEqual([missingTwo.basic, missingTwo.focused, missingTwo.highlighted.sort()], [true, "class", ["background", "class"]], "every empty choice is highlighted, focus on the first");
    await apply(page, modern({ class: "wizard", level: "5", race: "" }));
    assert.equal(await requirementText.innerText(), "請先選好職業、等級、背景與種族，才能使用『準備法術』。", "a chosen ability keeps the original wording");
    await apply(page, modern({ class: "fighter", level: "5", background: "acolyte", "spellcasting-ability": "" }));
    assert.equal(await ability.isVisible(), true); assert.equal(await button.isDisabled(), true, "background Magic Initiate requires the ability");
    // 自創背景（第 8 步，作品在內容庫）依起源專長內容檔的 grantsSpellcasting 判斷施法來源：魔法學徒有，其他起源專長沒有。
    const custom = feat => page.evaluate(feat => UserContent.replaceLibrary({ version: 1, backgrounds: [{ id: "user-bg-adventur", name: "自訂冒險", abilities: ["str", "dex", "con"],
      feat: { id: feat }, skills: ["運動", "隱匿"], tool: { fixed: "里拉琴" }, equipmentA: "長劍" }] }), feat);
    await custom("強韌體魄");
    await apply(page, modern({ class: "fighter", level: "5", background: "user-bg-adventur", "spellcasting-ability": "" }));
    assert.equal(await ability.isVisible(), false, "a custom background without a spellcasting origin feat is not a source");
    assert.equal(await button.isEnabled(), true);
    assert.equal(await page.evaluate(() => hasSpellcastingCapability()), false);
    await custom("魔法學徒");
    await apply(page, modern({ class: "fighter", level: "5", background: "user-bg-adventur", "spellcasting-ability": "" }));
    assert.equal(await ability.isVisible(), true, "a custom background with Magic Initiate is a spellcasting source");
    assert.equal(await button.isDisabled(), true);
    assert.equal(await page.evaluate(() => hasSpellcastingCapabilityForSelections({ className: "fighter", background: "user-bg-adventur", race: "human" })), true,
      "the origin feat rule decides without the selected-feat shortcut");
    await removeUsedWork(page, () => UserContent.replaceLibrary({ version: 1 }));
    // Without any spellcasting source the field is hidden and not required, so manual management stays reachable.
    await apply(page, modern({ class: "fighter", level: "5", "spellcasting-ability": "" }));
    assert.equal(await ability.isVisible(), false); assert.equal(await button.isEnabled(), true);
    await setManualInDialog(page, true);
    assert.equal(await ability.isVisible(), true, "manual management shows the ability field");
    assert.equal(await button.isDisabled(), true);
    assert.deepEqual(await ability.locator("option").evaluateAll(options => options.filter(option => option.value && !option.disabled).map(option => option.value)),
      ["int", "wis", "cha"], "the required field always has choices");
    await ability.selectOption("wis"); assert.equal(await button.isEnabled(), true);
    // A legacy manual save without an ability or a source is never a dead end.
    await apply(page, modern({ class: "fighter", level: "5", "manual-spell-management": true, "spellcasting-ability": "" }));
    assert.equal(await ability.isEnabled(), true); assert.equal(await button.isDisabled(), true);
    await ability.selectOption("cha"); await setManualInDialog(page, false);
    assert.equal(await ability.isVisible(), false); assert.equal(await button.isEnabled(), true, "returning to automatic hides the field again");
    // Restoring a saved ability enables the button without a change event.
    await page.evaluate(state => applyStateObject(state), modern({ class: "cleric", level: "3", "spellcasting-ability": "wis" }));
    assert.equal(await button.isEnabled(), true);
    // Share mode locks identity selections but not the ability field.
    await apply(page, modern({ class: "wizard", level: "5", "spellcasting-ability": "" }));
    const shared = new URL(url); shared.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto(shared.href); await page.waitForFunction(() => window.SHARE_MODE === true && window.Spellbook);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); window.onboardingTour?.finish?.(); showTab("spells"); });
    assert.equal(await page.locator("#class").isDisabled(), true);
    assert.equal(await button.isDisabled(), true); assert.equal(await ability.isEnabled(), true);
    await ability.selectOption("int"); assert.equal(await button.isEnabled(), true, "share viewers can choose the ability to prepare");
    await button.click(); await dialog.waitFor(); await page.keyboard.press("Escape");
    console.log("Prepared ability gate: visible-field requirement, wording, origin sources, hidden field for non-casters, legacy manual saves, restore and share mode passed.");
  } finally { await page.close(); }
}

async function verifyLevelUpCantripChoice(page) {
  const choice = () => page.evaluate(() => {
    const select = document.getElementById("class-level-up-cantrip");
    const field = select?.closest(".class-feature-level-up-cantrip");
    return field ? { hidden: field.hidden, value: select.value, label: field.querySelector("label").textContent,
      afterNote: field.previousElementSibling?.matches("[data-after-feat-choice]") === true,
      disabled: Array.from(select.options).filter(option => option.disabled).map(option => option.value) } : null;
  });
  const missing = () => page.evaluate(() => getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => message.includes("額外戲法")));
  const bard = entries => modern({ class: "bard", level: "4" }, entries.map(id => player(id, "bard")));
  await apply(page, modern({ class: "bard", level: "3" }, [player("vicious-mockery", "bard")]));
  assert.equal(await choice(), null, "the extra cantrip appears from level 4");

  await apply(page, bard(["vicious-mockery", "minor-illusion"]));
  assert.deepEqual(await choice(), { hidden: false, value: "", label: "施法補充：額外吟遊詩人戲法", afterNote: true, disabled: ["minor-illusion", "vicious-mockery"] });
  assert.deepEqual(await missing(), ["吟遊詩人 4 級額外戲法尚未選擇。"]);
  await page.evaluate(() => showTab("basic"));
  await page.locator("#class-feature-choice-reminder button").filter({ hasText: "額外戲法" }).click();
  const modalSelect = page.locator("#character-features-modal #class-level-up-cantrip");
  await modalSelect.waitFor();
  for (let attempt = 0; attempt < 50 && !await page.evaluate(() => document.activeElement?.id === "class-level-up-cantrip"); attempt += 1) await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "class-level-up-cantrip", "the reminder focuses the dropdown");
  await modalSelect.selectOption("light");
  await page.keyboard.press("Escape");
  const saved = await page.evaluate(() => collectStateObject());
  assert.deepEqual(saved.__spellManagement.entries.map(entry => [entry.spellId, entry.classFeatureCantrip || ""]),
    [["vicious-mockery", ""], ["minor-illusion", ""], ["light", "class-level-4"]], "the dropdown edits the shared class cantrip list");
  assert.equal(Object.hasOwn(saved, "class-level-up-cantrip"), false, "the dropdown carries no field of its own");
  assert.deepEqual(await missing(), []);
  await apply(page, modern({ class: "wizard", level: "1" }));
  await apply(page, saved);
  assert.equal((await choice()).value, "light", "JSON/share restoration keeps the level 4 choice");
  await page.evaluate(() => SpellManagement.removePlayerSpell("light"));
  assert.equal((await choice()).value, "");

  // Older full lists have no marker: the last class cantrip fills the level 4 choice and is replaced in place.
  await apply(page, bard(["vicious-mockery", "minor-illusion", "mage-hand"]));
  assert.equal((await choice()).value, "mage-hand");
  assert.deepEqual(await missing(), []);
  await page.evaluate(() => { const select = document.getElementById("class-level-up-cantrip"); select.value = "light"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.deepEqual(await playerIds(page), ["vicious-mockery", "minor-illusion", "light"]);

  for (const [cls, label] of [["cleric", "施法補充：額外牧師戲法"], ["druid", "施法補充：額外德魯伊戲法"],
    ["sorcerer", "施法補充：額外術士戲法"], ["warlock", "契約魔法補充：額外契術師戲法"], ["wizard", "施法補充：額外法師戲法"]]) {
    await apply(page, modern({ class: cls, level: "4" }));
    assert.equal((await choice())?.label, label, `${cls} offers its level 4 cantrip`);
    assert.equal((await missing()).length, 1, `${cls} reminds the missing cantrip`);
  }
  for (const cls of ["paladin", "ranger"]) {
    await apply(page, modern({ class: cls, level: "4" }));
    assert.equal(await choice(), null, `${cls} has no class cantrip growth`);
  }
  await apply(page, modern({ class: "bard", level: "4", "manual-spell-management": true }));
  assert.equal((await choice())?.hidden, true, "manual management hides the dropdown");
  assert.deepEqual(await missing(), []);
  await page.evaluate(() => SpellManagement.setManual(false, { confirm: false }));
  assert.equal((await choice())?.hidden, false, "automatic management shows it again");

  // The dropdown is the one exception to the background/race gate: class and level are enough.
  await apply(page, modern({ class: "cleric", level: "4", background: "", race: "" }));
  assert.equal(await page.evaluate(() => SpellManagement.canManage()), false, "prepared spells stay locked");
  assert.equal(await page.locator("#class-level-up-cantrip").isDisabled(), false, "the level 4 cantrip can be chosen early");
  assert.deepEqual(await missing(), [], "the missing-cantrip notice waits for background and race");
  assert.equal(await page.locator("#class-feature-choice-reminder").isHidden(), true, "class reminders wait for all four selections");
  await page.evaluate(() => { const select = document.getElementById("class-level-up-cantrip"); select.value = "light"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.deepEqual(await playerIds(page), ["light"]);
  assert.equal(await page.locator(".class-feature-level-up-cantrip .feat-choice-view").isDisabled(), false, "the chosen cantrip can be viewed early");
  assert.equal(await page.evaluate(() => SpellManagement.addPlayerSpell("guidance")), false, "other prepared spell entry points keep the full gate");
  await chooseAsPlayer(page, "class", "wizard");
  await chooseAsPlayer(page, "class", "cleric");
  assert.equal((await choice()).value, "light", "class memory keeps an early choice across class changes");
  assert.deepEqual(await playerIds(page), ["light"]);
  // 10 級：第二個選單接在 10 級施法補充段落之後，用自己的標記（class-level-10），兩個選單各管各的戲法。
  const choice10 = () => page.evaluate(() => {
    const select = document.getElementById("class-level-up-cantrip-10");
    const field = select?.closest(".class-feature-level-up-cantrip");
    return field ? { hidden: field.hidden, value: select.value, label: field.querySelector("label").textContent,
      afterNote: field.previousElementSibling?.dataset.cantripChoiceLevel === "10" } : null;
  });
  const tags = () => page.evaluate(() => SpellManagement.getPlayerEntries().map(entry => [entry.spellId, entry.classFeatureCantrip || ""]));
  const wizard = (level, ids) => modern({ class: "wizard", level: String(level) }, ids.map(id => player(id, "wizard")));
  await apply(page, wizard(9, ["fire-bolt", "light", "mage-hand", "prestidigitation"]));
  assert.equal(await choice10(), null, "the level 10 cantrip appears from level 10");
  await apply(page, wizard(10, ["fire-bolt", "light", "mage-hand"]));
  assert.deepEqual(await choice10(), { hidden: false, value: "", label: "施法補充：額外法師戲法", afterNote: true });
  assert.deepEqual(await missing(), ["法師 4 級額外戲法尚未選擇。", "法師 10 級額外戲法尚未選擇。"], "each level reminds its own cantrip");
  await page.evaluate(() => { const select = document.getElementById("class-level-up-cantrip"); select.value = "prestidigitation"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await page.evaluate(() => { const select = document.getElementById("class-level-up-cantrip-10"); select.value = "ray-of-frost"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.deepEqual(await tags(), [["fire-bolt", ""], ["light", ""], ["mage-hand", ""], ["prestidigitation", "class-level-4"], ["ray-of-frost", "class-level-10"]], "the two dropdowns tag their own cantrips");
  assert.deepEqual(await missing(), []);
  await page.evaluate(() => { const select = document.getElementById("class-level-up-cantrip-10"); select.value = "shocking-grasp"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.deepEqual(await tags(), [["fire-bolt", ""], ["light", ""], ["mage-hand", ""], ["prestidigitation", "class-level-4"], ["shocking-grasp", "class-level-10"]], "changing the level 10 cantrip leaves the level 4 one alone");
  const saved10 = await page.evaluate(() => collectStateObject());
  await apply(page, modern({ class: "bard", level: "1" }));
  await apply(page, saved10);
  assert.deepEqual([(await choice()).value, (await choice10()).value], ["prestidigitation", "shocking-grasp"], "JSON/share restoration keeps both choices");
  // 舊資料：沒有標記、戲法已選滿時，10 級選單認領最後一個、4 級認領倒數第二個。
  await apply(page, wizard(10, ["fire-bolt", "light", "mage-hand", "prestidigitation", "ray-of-frost"]));
  assert.deepEqual([(await choice()).value, (await choice10()).value], ["prestidigitation", "ray-of-frost"], "legacy full lists fill both dropdowns from the end");
  assert.deepEqual(await missing(), []);
  // 降到 9 級：10 級選單消失，4 級選單照舊。
  await chooseAsPlayer(page, "level", "9");
  assert.deepEqual([await choice10(), (await choice()).hidden], [null, false], "below level 10 only the level 4 dropdown remains");
  console.log("Level 4 / 10 cantrip: class detail dropdowns, shared cantrip cap, separate markers, reminder/jump, legacy full lists, manual mode, early choice before background/race and JSON/share restore passed.");
}

async function verifyWizardBookPicker(page) {
  const bookIds = ["mage-armor", "misty-step", "fireball", "ice-storm", "unknown-book-entry"];
  await apply(page, modern({ class: "wizard", level: "8", __wizardSpellbook: { version: 2, wizardSpellIds: bookIds, manualSpellIds: [] } }, [player("mage-armor", "wizard")]));
  const before = await page.evaluate(() => collectStateObject());
  const dialog = page.getByRole("dialog", { name: "管理法術書", exact: true });
  const search = dialog.getByRole("searchbox", { name: "搜尋法術名稱" });
  const school = dialog.getByRole("combobox", { name: "篩選學派", exact: true });
  const selected = dialog.getByRole("button", { name: "只看已選", exact: true });
  const rings = dialog.getByRole("group", { name: "篩選環階", exact: true });
  const visibleIds = () => dialog.locator(".spell-picker-option input").evaluateAll(inputs => inputs.map(input => input.value));
  await page.locator("#spellbook-manage").click();
  // Measure once the open motion has brought the window to its place.
  await page.waitForFunction(() => !document.querySelector(".app-dialog[data-entering]"));
  assert.equal(await dialog.getByRole("combobox").count(), 1, "book has only the school dropdown");
  assert.deepEqual(await rings.getByRole("checkbox").evaluateAll(inputs => inputs.map(input => [input.value, input.checked])), ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(ring => [ring, true]), "book rings reach the highest playable ring (ninth level)");
  assert.match(await dialog.innerText(), /勾選=新增法術；取消勾選=移出法術書，不影響準備法術清單。/u);
  const browse = dialog.getByRole("button", { name: "全職業法術查詢", exact: true });
  for (const width of [1100, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    assert.deepEqual(await dialog.evaluate(el => {
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      const search = rect('input[type="search"]'), school = rect('select'), selected = rect('.spell-picker-selected-toggle');
      const header = el.querySelector(".app-dialog__header"), title = rect(".app-dialog__header h2"), browse = rect(".spell-prepared-browse");
      const body = el.querySelector(".app-dialog__body");
      const row = el.querySelector(".spell-picker-option");
      const check = row.querySelector("input").getBoundingClientRect(), level = row.querySelector(".spell-picker-ring").getBoundingClientRect();
      const name = row.querySelector(".spell-picker-name").getBoundingClientRect();
      return { equalHeight: Math.abs(search.height - school.height) < 1 && Math.abs(search.height - selected.height) < 1,
        sameLine: Math.abs(search.top - school.top) < 1 && Math.abs(search.top - selected.top) < 1,
        order: search.right <= school.left && school.right <= selected.left,
        browseInHeader: header.contains(el.querySelector(".spell-prepared-browse")) && browse.top >= title.bottom - 1,
        centeredHeaderLink: Math.abs((browse.top - title.bottom) - (header.getBoundingClientRect().bottom - parseFloat(getComputedStyle(header).borderBottomWidth) - browse.bottom)) < 1,
        levelAboveCheck: level.bottom <= check.top + 1,
        nameBesideControls: name.left >= Math.max(level.right, check.right) && name.top < check.bottom,
        checkboxSize: Math.abs(check.width - 20) < 1 && Math.abs(check.height - 20) < 1,
        overflow: body.scrollWidth > body.clientWidth || el.getBoundingClientRect().right > innerWidth };
    }), { equalHeight: true, sameLine: true, order: true, browseInHeader: true, centeredHeaderLink: true,
      levelAboveCheck: true, nameBesideControls: true, checkboxSize: true, overflow: false }, `book filters and rows fit ${width}px`);
    if (width !== 320 && process.env.DND_SPELLBOOK_SCREENSHOTS) await dialog.screenshot({ path: path.join(process.env.DND_SPELLBOOK_SCREENSHOTS, `spellbook-filters-${width}.png`) });
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  assert.equal(await dialog.locator(".spell-picker-results-summary").evaluate(el => el.querySelector(".spell-picker-levels").getBoundingClientRect().right <= el.querySelector(".spell-picker-count").getBoundingClientRect().left), true, "ring checkboxes precede the result count");
  await selected.click();
  assert.equal(await selected.getAttribute("aria-pressed"), "true");
  assert.deepEqual((await visibleIds()).sort(), [...bookIds].sort(), "selected view retains unknown book entries");
  await selected.press("Space");
  assert.equal(await selected.getAttribute("aria-pressed"), "false");
  await dialog.getByRole("button", { name: "顯示更多法術", exact: true }).click();
  assert.equal(await dialog.locator(".spell-picker-option").count(), 100);
  await rings.getByRole("checkbox", { name: "2環", exact: true }).uncheck();
  await rings.getByRole("checkbox", { name: "4環", exact: true }).uncheck();
  for (const ring of [5, 6, 7, 8, 9]) await rings.getByRole("checkbox", { name: `${ring}環`, exact: true }).uncheck();
  assert.equal(await dialog.locator(".spell-picker-option").evaluateAll(rows => rows.length <= 50), true, "filter changes reset pagination");
  while (await dialog.getByRole("button", { name: "顯示更多法術", exact: true }).isVisible()) await dialog.getByRole("button", { name: "顯示更多法術", exact: true }).click();
  const expectedRings = await page.evaluate(() => SpellCatalog.getAllSpells().filter(spell => [1, 3].includes(spell.level) && SpellCatalog.getClassIds(spell.spellId).includes("wizard")).map(spell => spell.spellId).sort());
  assert.deepEqual((await visibleIds()).sort(), expectedRings, "one and three are shown together without other rings");
  await school.selectOption("防護");
  const expectedSchool = await page.evaluate(() => SpellCatalog.getAllSpells().filter(spell => [1, 3].includes(spell.level) && SpellCatalog.getClassIds(spell.spellId).includes("wizard") && SpellCatalog.getSpellHeader(spell).school === "防護").map(spell => spell.spellId).sort());
  assert.deepEqual((await visibleIds()).sort(), expectedSchool, "school and multiple rings intersect");
  await search.fill("Dispel Magic");
  assert.deepEqual(await visibleIds(), ["dispel-magic"]);
  await dialog.locator('.spell-picker-option input[value="dispel-magic"]').check();
  await selected.click();
  await browse.click();
  const browserDialog = page.getByRole("dialog", { name: "查閱法術", exact: true });
  await browserDialog.waitFor();
  assert.equal(await dialog.evaluate(el => el.closest(".app-dialog").inert), true);
  await page.keyboard.press("Escape");
  await browserDialog.waitFor({ state: "detached" });
  assert.equal(await browse.evaluate(el => el === document.activeElement), true);
  assert.equal(await school.inputValue(), "防護");
  assert.equal(await search.inputValue(), "Dispel Magic");
  assert.equal(await selected.getAttribute("aria-pressed"), "true");
  assert.equal(await rings.getByRole("checkbox", { name: "2環", exact: true }).isChecked(), false);
  assert.equal(await dialog.locator('.spell-picker-option input[value="dispel-magic"]').isChecked(), true, "lookup preserves the book draft");
  await dialog.getByRole("button", { name: "閱讀解除魔法", exact: true }).click();
  await page.keyboard.press("Escape");
  assert.equal(await dialog.getByRole("button", { name: "閱讀解除魔法", exact: true }).evaluate(el => el === document.activeElement), true);
  await search.fill("no matching spell");
  assert.equal(await dialog.locator(".spellbook-options").innerText(), "沒有符合條件的法術，請調整搜尋或篩選條件。");
  await dialog.getByRole("button", { name: "清除法術搜尋", exact: true }).click();
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  assert.deepEqual((await visibleIds()).sort(), ["dispel-magic", "mage-armor"]);
  await rings.getByRole("checkbox", { name: "1環", exact: true }).uncheck();
  await rings.getByRole("checkbox", { name: "3環", exact: true }).uncheck();
  assert.equal(await dialog.locator(".spell-picker-count").innerText(), "0 個法術，已顯示 0 個");
  assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "filters and draft do not change character state");
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => collectStateObject()), before, "cancel discards book additions");
  assert.equal(await page.locator("#spellbook-manage").evaluate(el => el === document.activeElement), true);
  await page.locator("#spellbook-manage").click();
  await search.fill("Mage Armor");
  await dialog.locator('.spell-picker-option input[value="mage-armor"]').uncheck();
  await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), bookIds.filter(id => id !== "mage-armor"), "save preserves hidden book entries");
  assert.deepEqual(await playerIds(page), ["mage-armor"], "removing a book spell leaves the prepared list intact");
}

async function verifyWizardRitualGroup(page) {
  const ritualIds = await page.evaluate(() => SpellCatalog.getAllSpells()
    .filter(spell => SpellCatalog.getClassIds(spell.spellId).includes("wizard") && SpellCatalog.isRitual(spell))
    .map(spell => spell.spellId));
  const state = modern({ class: "wizard", level: "1", "spellcasting-ability": "int",
    __wizardSpellbook: { version: 2, wizardSpellIds: [...ritualIds, "mage-armor", "unknown-book-entry"], manualSpellIds: [] }
  }, [player("fire-bolt", "wizard"), player("mage-armor", "wizard"), player("detect-magic", "wizard")]);
  await apply(page, state);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  const groups = page.locator("#tabletop-selected-spells .tabletop-spell-level");
  const rituals = groups.filter({ has: page.getByRole("heading", { name: "儀式", exact: true }) });
  await rituals.waitFor({ state: "visible" });
  assert.deepEqual(await groups.locator("h4").allTextContents(), ["戲法", "儀式", "一環"]);
  assert.deepEqual((await rituals.locator("button[data-spell-id]").evaluateAll(buttons => buttons.map(button => button.dataset.spellId))).sort(),
    ritualIds.filter(id => id !== "detect-magic").sort(), "all known wizard book rituals appear, including higher-level rituals");
  assert.equal(await page.locator('#tabletop-selected-spells button[data-spell-id="detect-magic"]').count(), 1);
  assert.equal(await groups.filter({ has: page.getByRole("heading", { name: "一環", exact: true }) })
    .locator('button[data-spell-id="detect-magic"]').count(), 1, "prepared rituals remain in their normal level");
  assert.equal(await page.evaluate(() => Spellbook.getRitualEntries().every(entry => {
    const options = TabletopMode.getSpellCastOptions(entry);
    return options.methods.length === 1 && options.methods[0].id === "ritual" && options.slots.length === 0
      && !TabletopMode.commitSpellCastResource(entry, { method: "slot", slotLevel: 1 }).ok
      && !TabletopMode.commitSpellCastResource(entry, { method: "free" }).ok;
  })), true, "book rituals cannot use slots or free uses");
  const before = await page.evaluate(() => JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups()));
  const button = rituals.locator('button[data-spell-id="identify"]');
  await button.focus();
  await page.evaluate(() => {
    dispatchEvent(new Event("tabletopstatechange"));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await button.evaluate(node => node === document.activeElement), true, "a refreshed ritual card retains keyboard focus");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  const cast = page.getByRole("dialog");
  assert.match(await cast.innerText(), /不消耗法術位（儀式施法，額外 10 分鐘）/);
  assert.equal(await cast.locator("[data-cast-slot-field]").count(), 0);
  await page.keyboard.press("Escape");
  await cast.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.dataset.spellId === "identify");
  assert.equal(await page.evaluate(() => JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups())), before, "cancel preserves slots");
  await button.click();
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector(".app-dialog"));
  assert.equal(await page.evaluate(() => JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups())), before, "ritual casting consumes no slots");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await rituals.isVisible(), true);
  assert.equal(await rituals.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth), true);
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.evaluate(() => SpellManagement.addPlayerSpell("identify", { spellClass: "wizard" }));
  await page.waitForFunction(() => !Array.from(document.querySelectorAll("#tabletop-selected-spells .tabletop-spell-level"))
    .find(group => group.querySelector("h4")?.textContent === "儀式")?.querySelector('[data-spell-id="identify"]'));
  assert.equal(await page.locator('#tabletop-selected-spells button[data-spell-id="identify"]').count(), 1);
  await page.evaluate(() => SpellManagement.removePlayerSpell(SpellManagement.getPlayerEntries().find(entry => entry.spellId === "identify")));
  await rituals.locator('button[data-spell-id="identify"]').waitFor();
  // An available preparation from another source also takes precedence over a book ritual.
  await apply(page, modern({ class: "wizard", level: "1", background: "acolyte",
    "derived-feat-background-magic-initiate-cantrip-1": "light",
    "derived-feat-background-magic-initiate-level-1": "detect-magic",
    __wizardSpellbook: { version: 1, spellIds: ["detect-magic"] }
  }));
  assert.equal(await page.evaluate(() => Spellbook.getRitualEntries().length), 0);
  assert.deepEqual(await page.evaluate(() => {
    const entries = TabletopSpells.getSelectedSpellEntries().filter(entry => entry.spellSource === "magic-initiate");
    return ["detect-magic", "light"].map(id => {
      const entry = entries.find(item => item.spellId === id);
      return [entry.ritualAllowed, TabletopMode.getSpellCastOptions(entry).methods.some(method => method.id === "ritual")];
    });
  }), [[true, true], [false, false]], "魔法學徒的一環儀式可用儀式施放，戲法不可");
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  await page.waitForFunction(() => !Array.from(document.querySelectorAll("#tabletop-selected-spells h4")).some(el => el.textContent === "儀式"));
  assert.equal(await page.locator('#tabletop-selected-spells button[data-spell-id="detect-magic"]').count(), 1);
  const custom = await page.evaluate(async () => {
    const result = await UserContent.saveSpell({ nameZh: "驗證書內儀式", level: 1, school: "預言", castingTime: "action", ritual: true,
      rangeType: "touch", rangeFeet: 10, verbal: true, somatic: true, material: false,
      duration: "instant", concentration: false, description: "驗證儀式來源。", classes: ["wizard"] });
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.spell.spellId;
  });
  await apply(page, modern({ class: "wizard", level: "1", "spellcasting-ability": "int", __wizardSpellbook: { version: 1, spellIds: [custom] } }));
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
  assert.deepEqual(await page.evaluate(id => {
    const entry = Spellbook.getRitualEntries().find(item => item.spellId === id);
    const options = TabletopMode.getSpellCastOptions(entry);
    const invocation = TabletopMode.getSpellCastOptions({ ...entry, spellSource: "eldritch-invocation", ritualAllowed: false, castMode: "slot" });
    return [options.methods.map(method => method.id), options.slots.length, invocation.methods.some(method => method.id === "ritual")];
  }, custom), [["ritual"], 0, false]);
  const customSlots = await page.evaluate(() => JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups()));
  await rituals.locator(`button[data-spell-id="${custom}"]`).click();
  await page.getByRole("dialog").getByRole("button", { name: "施法", exact: true }).click();
  assert.match(await cast.innerText(), /不消耗法術位（儀式施法，額外 10 分鐘）/);
  await cast.getByRole("button", { name: "施法", exact: true }).click();
  await cast.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups())), customSlots);
  await page.evaluate(id => UserContent.removeSpell(id), custom);
  await selectCharacter(page, "class", "fighter");
  assert.deepEqual(await page.evaluate(() => Spellbook.getRitualEntries()), []);
  console.log("Wizard ritual group: built-in and custom ritual-only casting, preparation/source deduplication, cancel/focus and narrow layout passed.");
}

async function verifyManualSpellbook(page) {
  await page.evaluate(() => dndStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"));
  const bookIds = ["detect-magic", "cure-wounds", "ice-storm", "unknown-book-entry"];
  await apply(page, modern({ class: "wizard", level: "1", "manual-spell-management": true,
    __wizardSpellbook: { version: 1, spellIds: bookIds } }, [player("mage-armor", "wizard")]));
  assert.equal(await page.locator("#spellbook-card").isVisible(), true);
  assert.equal(await page.locator("#spellbook-manage").isEnabled(), true);
  const ritual = await page.evaluate(() => {
    const entry = Spellbook.getRitualEntries().find(entry => entry.spellId === "detect-magic");
    const before = TabletopMode.getCanonicalSpellSlotGroups().flatMap(group => group.controls.map(control => [control.id, control.checked]));
    return { ids: Spellbook.getRitualEntries().map(entry => entry.spellId), methods: TabletopMode.getSpellCastOptions(entry).methods.map(method => method.id),
      slot: TabletopMode.commitSpellCastResource(entry, { method: "slot", slotLevel: 1 }).ok,
      ritual: TabletopMode.commitSpellCastResource(entry, { method: "ritual" }).ok,
      unchanged: JSON.stringify(before) === JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups().flatMap(group => group.controls.map(control => [control.id, control.checked]))),
      tabletop: TabletopSpells.getSelectedSpellEntries().filter(entry => entry.spellSource === "wizard-spellbook").map(entry => entry.spellId) };
  });
  assert.deepEqual(ritual, { ids: ["detect-magic"], methods: ["ritual"], slot: false, ritual: true, unchanged: true, tabletop: ["detect-magic"] }, "manual wizard retains unprepared book rituals without spending slots");
  const bookDialog = page.getByRole("dialog", { name: "管理法術書", exact: true });
  for (const save of [false, true]) {
    await page.locator("#spellbook-manage").click();
    await bookDialog.getByRole("combobox", { name: "篩選學派", exact: true }).selectOption("惑控");
    for (const level of [2, 3, 4]) await bookDialog.getByRole("group", { name: "篩選環階", exact: true }).getByRole("checkbox", { name: `${level}環`, exact: true }).uncheck();
    await bookDialog.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Bless");
    await bookDialog.locator('.spell-picker-option input[value="bless"]').check();
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), bookIds, "manual book edits use the shared draft picker");
    await bookDialog.getByRole("button", { name: save ? "儲存" : "取消", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), save ? [...bookIds, "bless"] : bookIds);
  }
  await selectCharacter(page, "class", "fighter");
  assert.equal(await page.locator("#spellbook-card").isVisible(), true, "manual non-wizard keeps an existing book visible");
  assert.equal(await page.locator("#spellbook-manage").isEnabled(), true);
  assert.deepEqual(await page.evaluate(() => Spellbook.getRitualEntries()), [], "book ownership alone does not grant wizard rituals to another class");
  await page.locator('#spellbook-list .spellbook-spell[data-spell-id="cure-wounds"]').click();
  await page.locator(".quick-build-spell-prepare-confirm").click();
  assert((await playerIds(page)).includes("cure-wounds"), "manual non-wizard can prepare from the existing book");
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), [...bookIds, "bless"]);
  await page.locator('#spellbook-list .spellbook-spell[data-spell-id="unknown-book-entry"]').click();
  assert.match(await page.locator('.app-dialog[data-variant="spell-readonly"]').innerText(), /unknown-book-entry/);
  await page.keyboard.press("Escape");
  await page.evaluate(() => Spellbook.setState({ spellIds: [] }));
  assert.equal(await page.locator("#spellbook-card").isVisible(), true, "manual mode keeps an editable empty book");
  await selectCharacter(page, "class", "wizard"); assert.equal(await page.locator("#spellbook-card").isVisible(), true, "wizard can manage an empty book in manual mode");
  console.log("Manual spellbook: existing books, shared all-class drafts, quick preparation, unknown records and wizard-only rituals passed.");
}

async function verifySeparateModeBooks(page) {
  await apply(page, modern({ class: "wizard", level: "5",
    __wizardSpellbook: { version: 2, wizardSpellIds: ["detect-magic"], manualSpellIds: ["cure-wounds"] } }));
  const book = () => page.evaluate(() => Spellbook.getState());
  assert.deepEqual((await book()).spellIds, ["detect-magic"]);
  assert.equal(await page.locator('#spellbook-list [data-spell-id="cure-wounds"]').count(), 0);
  await selectCharacter(page, "class", "cleric");
  assert.equal(await page.locator("#spellbook-card").isVisible(), false, "other automatic classes never display wizard's saved book");
  assert.deepEqual((await book()).wizardSpellIds, ["detect-magic"]);
  await selectCharacter(page, "class", "warlock");
  assert.equal(await page.locator("#spellbook-card").isVisible(), false, "warlock without Tome does not display either book");
  await selectCharacter(page, "class", "wizard");
  await setManualInDialog(page, true);
  assert.equal(await page.locator("#spellbook-card").isVisible(), true);
  assert.deepEqual((await book()).spellIds, ["cure-wounds"]);
  assert.equal(await page.locator('#spellbook-list [data-spell-id="detect-magic"]').count(), 0);
  assert.equal(await page.evaluate(() => Spellbook.addWizardSpell("mage-armor")), true);
  assert.deepEqual((await book()).manualSpellIds, ["cure-wounds", "mage-armor"],
    "wizard recommendation writes to the active manual archive");
  assert.deepEqual((await book()).wizardSpellIds, ["detect-magic"]);
  await page.evaluate(() => Spellbook.setState({ spellIds: ["bless"] }));
  assert.deepEqual((await book()).wizardSpellIds, ["detect-magic"], "editing manual book does not alter wizard book");
  const saved = await page.evaluate(() => collectStateObject());
  assert.deepEqual(saved.__wizardSpellbook.manualSpellIds, ["bless"]);
  assert.deepEqual(saved.__wizardSpellbook.wizardSpellIds, ["detect-magic"]);
  await setManualInDialog(page, false);
  assert.deepEqual((await book()).spellIds, ["detect-magic"]);
  await page.evaluate(state => applyStateObject(state), saved);
  assert.deepEqual((await book()).spellIds, ["bless"], "restoring character recovers the active manual book");
  await setManualInDialog(page, false);
  assert.deepEqual((await book()).spellIds, ["detect-magic"], "restored wizard book remains independent");
  await apply(page, modern({ class: "wizard", level: "5",
    __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "cure-wounds"] } }));
  await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).waitFor();
  await closeMigration(page);
  assert.deepEqual((await book()).wizardSpellIds, [], "legacy mixed book does not enter automatic wizard archive");
  assert.equal(await page.evaluate(() => SpellManagement.isManual()), true);
  assert.deepEqual((await book()).manualSpellIds, ["detect-magic", "cure-wounds"], "legacy mixed book belongs only to manual mode");
  const prior = await page.evaluate(() => collectStateObject());
  assert.equal(prior.__wizardSpellbook.version, 2);

  for (const [width, sameLine] of [[390, false], [480, true]]) {
    await page.setViewportSize({ width, height: 850 });
    const layout = await page.evaluate(() => {
      const first = document.getElementById("spell-primer-trigger").getBoundingClientRect();
      const second = document.getElementById("spell-prepare").getBoundingClientRect();
      const current = document.getElementById("spell-current-list").getBoundingClientRect();
      const summary = document.getElementById("spell-prepared-summary");
      return { sameHeight: Math.abs(first.height - second.height) < 1,
        buttonsSameLine: Math.abs(first.top - second.top) < 1,
        sameLine: Math.abs(first.top - current.top) < first.height,
        overflow: summary.scrollWidth > summary.clientWidth || current.right > innerWidth };
    });
    assert.deepEqual(layout, { sameHeight: true, buttonsSameLine: true, sameLine, overflow: false },
      `spell actions stay aligned and current class wraps only when needed at ${width}px`);
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  console.log("Separate spellbooks: mode isolation, class visibility, v1 migration, restore, and mobile button layout passed.");
}

async function verifyLevelChangesAndMigration(page, url) {
  await page.evaluate(() => { SpellManagement.clearMemories(); dndStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); });
  const spells = ["light", "mage-hand", "mending", "prestidigitation", "alarm", "burning-hands", "charm-person", "color-spray", "detect-magic", "fireball", "ice-storm"];
  await apply(page, modern({ class: "wizard", level: "8", "spell-notes": "preserve me", __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "ice-storm"] } }, spells.map(id => player(id, "wizard"))));
  await selectCharacter(page, "level", "1");
  assert.equal(await page.inputValue("#level"), "1"); assert.deepEqual(await playerIds(page), spells, "downgrades preserve all remembered selections");
  const removedDialog = page.getByRole("alertdialog", { name: "確認等級與準備法術調整", exact: true });
  assert.equal(await removedDialog.count(), 0, "changing level no longer asks to delete selections");
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ["detect-magic", "ice-storm"]);
  assert.equal(await page.inputValue("#spell-notes"), "preserve me");
  const lowLevel = await page.evaluate(() => ({ limits: SpellManagement.getLimits(),
    active: SpellManagement.getEntries({ availableOnly: true }).filter(entry => !entry.spellSource).map(entry => entry.spellId),
    tabletop: TabletopSpells.getSelectedSpellEntries().map(entry => entry.spellId),
    unavailable: SpellManagement.getPlayerEntries().filter(entry => !SpellManagement.isEntryAvailable(entry)).map(entry => entry.spellId) }));
  assert.equal(lowLevel.limits.cantrips, 3); assert.equal(lowLevel.limits.prepared, 4);
  assert.deepEqual(lowLevel.unavailable, ["fireball", "ice-storm"]);
  assert.equal(lowLevel.active.length, 9, "available over-limit choices remain active until the player cancels them");
  for (const id of lowLevel.unavailable) assert.equal(lowLevel.tabletop.includes(id), false, "unavailable high rings cannot cast in tabletop");
  await page.addScriptTag({ url: "/pdf-field-map.js" });
  assert.deepEqual(await page.evaluate(() => Object.entries(buildPdfFieldPayload(collectStateObject(), { includeSpellbook: false }))
    .filter(([key]) => /^sp-name-/.test(key)).map(([, value]) => String(value).replace(/\n/g, "")).filter(Boolean)),
  await page.evaluate(() => SpellManagement.getEntries({ availableOnly: true }).map(entry => SpellCatalog.getSpell(entry.spellId)?.nameZh).filter(Boolean)),
  "PDF preparation rows exclude unavailable high rings while retaining over-limit usable spells");
  assert.equal(await page.locator("#spellbook-prepared-count").innerText(), "一環 5／4", "the spellbook card shares the dialog's 1st-ring count");
  assert.equal(await page.locator("#spellbook-prepared-count").evaluate(el => el.classList.contains("is-over-limit")), true);
  assert.match(await page.locator("#spellbook-prepared-warning").innerText(), /^一環準備超過上限 1 個。/u, "the card explains the over-limit list");
  const prepare = page.locator("#spell-prepare"), manager = pickerDialog(page);
  await prepare.click();
  assert.equal(await manager.getByRole("button", { name: "儲存", exact: true }).isEnabled(), true, "over-limit lists can still be saved");
  assert.equal(await manager.locator(".spell-prepared-limit-warning").isVisible(), true, "over-limit state is explained without deleting selections");
  assert.equal(await manager.locator(".spell-prepared-draft-counts").evaluate(el => el.classList.contains("is-over-limit")), true);
  assert.match(await manager.locator(".spell-prepared-draft-counts").innerText(), /4\s*[/／]\s*3/);
  assert.match(await manager.locator(".spell-prepared-draft-counts").innerText(), /5\s*[/／]\s*4/);
  assert.match(await manager.locator(".spell-prepared-draft-counts").innerText(), /｜一環 5／4$/u, "level 1 shows only the 1st ring");
  assert.match(await manager.locator(".spell-prepared-limit-warning").innerText(), /一環準備超過上限 1 個/u);
  await manager.getByRole("button", { name: "儲存", exact: true }).click();
  assert.deepEqual(await playerIds(page), spells, "saving an untouched over-limit draft never trims selections");
  await page.evaluate(() => { window.__limitPrepare = autoPrepareSpellFromFeature("sleep", null); });
  await page.locator(".quick-build-spell-prepare-confirm").click();
  const limitMessage = page.getByRole("dialog", { name: "已達準備上限", exact: true });
  assert.match(await limitMessage.innerText(), /一環最多可準備 4 個法術，請先取消其他法術。/u, "level 1 limit names only the 1st ring");
  await limitMessage.getByRole("button", { name: "關閉", exact: true }).click();
  await page.evaluate(() => window.__limitPrepare);
  assert.deepEqual(await playerIds(page), spells);
  await prepare.click();
  const disabledCandidate = async (id, expected) => {
    const name = await page.evaluate(id => SpellCatalog.getSpell(id).nameEn, id);
    await manager.getByRole("searchbox", { name: "搜尋法術名稱" }).fill(name);
    assert.equal(await manager.locator(`.spell-picker-option input[value="${id}"]`).isDisabled(), expected);
  };
  await disabledCandidate("fire-bolt", true); await disabledCandidate("mage-armor", true);
  await selectPicker(page, "light", false); await disabledCandidate("fire-bolt", true);
  await selectPicker(page, "mending", false); await disabledCandidate("fire-bolt", false); await selectPicker(page, "fire-bolt");
  await selectPicker(page, "alarm", false); await disabledCandidate("mage-armor", true);
  await selectPicker(page, "burning-hands", false); await disabledCandidate("mage-armor", false); await selectPicker(page, "mage-armor");
  await manager.getByRole("searchbox", { name: "搜尋法術名稱" }).fill("Ice Storm");
  const highRing = manager.locator('.spell-picker-option:has(input[value="ice-storm"])');
  assert.equal(await highRing.evaluate(el => el.classList.contains("is-unavailable")), true, "high rings are visibly unavailable while retained");
  assert.equal(await highRing.locator("input").isEnabled(), true, "players may cancel an unavailable selection");
  await highRing.locator(".spell-picker-name").click();
  await page.locator('.app-dialog[data-variant="spell-readonly"]').waitFor(); await page.keyboard.press("Escape");
  await selectPicker(page, "ice-storm", false);
  assert.deepEqual(await playerIds(page), spells, "canceling even unavailable selections changes only the draft");
  await page.keyboard.press("Escape"); assert.deepEqual(await playerIds(page), spells);
  await selectCharacter(page, "level", "8"); assert.deepEqual(await playerIds(page), spells);
  for (const id of ["fireball", "ice-storm"]) assert.equal(await page.evaluate(id => TabletopSpells.getSelectedSpellEntries().some(entry => entry.spellId === id), id), true, "raising level restores previously unavailable spells");
  await selectCharacter(page, "level", "1");
  await prepare.click(); await selectPicker(page, "ice-storm", false); await selectPicker(page, "alarm", false);
  await manager.getByRole("button", { name: "儲存", exact: true }).click();
  const manuallyReduced = spells.filter(id => !["ice-storm", "alarm"].includes(id));
  assert.deepEqual(await playerIds(page), manuallyReduced, "players can save cancellations while still above another limit");
  await selectCharacter(page, "level", "8"); assert.deepEqual(await playerIds(page), manuallyReduced, "explicitly canceled choices do not return on upgrade");
  await apply(page, modern({ class: "wizard", level: "5" }, [player("fireball", "wizard"), player("mage-armor", "wizard")]));
  await selectCharacter(page, "class", "cleric"); await selectCharacter(page, "level", "1");
  const wizardMemory = await page.evaluate(key => JSON.parse(dndStorage.getItem(key)).classes.wizard, MEMORY_KEY);
  await selectCharacter(page, "class", "wizard");
  assert.equal(await removedDialog.count(), 0); assert.equal(await page.inputValue("#level"), "1");
  assert.deepEqual(await playerIds(page), ["fireball", "mage-armor"], "low-level loading preserves a higher-level class backup");
  assert.deepEqual(await page.evaluate(key => JSON.parse(dndStorage.getItem(key)).classes.wizard.entries, MEMORY_KEY), wizardMemory.entries);
  assert.equal(await page.evaluate(() => SpellManagement.isEntryAvailable(SpellManagement.getPlayerEntries()[0])), false);
  await selectCharacter(page, "level", "5"); assert.equal(await page.evaluate(() => SpellManagement.isEntryAvailable(SpellManagement.getPlayerEntries()[0])), true);
  await page.evaluate(() => SpellManagement.setManual(true, { confirm: false }));
  const manualBeforeLevelChange = await page.evaluate(() => SpellManagement.getPlayerEntries());
  await selectCharacter(page, "level", "1");
  await setManualInDialog(page, false);
  assert.equal(await removedDialog.count(), 0); assert.deepEqual(await playerIds(page), ["fireball", "mage-armor"], "manual-to-auto at a lower level preserves the class list");
  assert.deepEqual(await page.evaluate(key => JSON.parse(dndStorage.getItem(key)).manual.entries, MEMORY_KEY), manualBeforeLevelChange, "manual backup is independent of lower-level automatic availability");
  await apply(page, modern({ class: "wizard", level: "5" }, [player("fireball", "wizard"), player("mage-armor", "wizard")]));
  await selectCharacter(page, "background", "");
  const completeMemory = await page.evaluate(key => JSON.parse(dndStorage.getItem(key)).classes.wizard, MEMORY_KEY);
  await selectCharacter(page, "level", "1");
  assert.deepEqual(await playerIds(page), ["fireball", "mage-armor"], "incomplete character keeps its list");
  // Class memory only needs class and level, so an incomplete character records its level but keeps the list.
  assert.deepEqual(await page.evaluate(key => JSON.parse(dndStorage.getItem(key)).classes.wizard, MEMORY_KEY), { ...completeMemory, level: 1 });
  await selectCharacter(page, "background", "soldier");
  assert.equal(await removedDialog.count(), 0); assert.equal(await page.inputValue("#background"), "soldier");
  assert.deepEqual(await playerIds(page), ["fireball", "mage-armor"], "completing required fields does not trim the retained low-level list");
  await apply(page, modern({ class: "wizard", level: "5", race: "elf", "elf-lineage": "high_elf", "high-elf-cantrip": "prestidigitation" },
    ["light", "mage-hand", "mending", "prestidigitation"].map(id => player(id, "wizard"))));
  await selectCharacter(page, "race", ""); await selectCharacter(page, "level", "1");
  await page.evaluate(() => { document.getElementById("high-elf-cantrip").value = "prestidigitation"; });
  await selectCharacter(page, "race", "elf");
  assert.equal(await removedDialog.count(), 0, "new race sources change availability without a deletion prompt");
  assert.equal(await page.evaluate(() => SpellManagement.getPlayerEntries().length), 4);
  assert.equal(await page.evaluate(() => SpellManagement.getEntries({ availableOnly: true }).filter(e => !e.spellSource).length), 3);
  const legacy = { class: "druid", level: "1", race: "gnome", background: "soldier", "gnome-lineage": "forest_gnome", "spell-notes": "legacy notes",
    "cantrips-area-count": 1, "cantrips-area-class-0": "wizard", "cantrips-area-spell-0": "fire-bolt",
    "level1spells-area-count": 2, "level1spells-area-class-0": "wizard", "level1spells-area-spell-0": "mage-armor",
    "level1spells-area-class-1": "cleric", "level1spells-area-spell-1": "legacy-unknown-spell",
    "level4spells-area-count": 1, "level4spells-area-class-0": "wizard", "level4spells-area-spell-0": "ice-storm",
    __wizardSpellbook: { version: 1, spellIds: ["detect-magic"] } };
  await apply(page, legacy);
  const migrated = await activeIds(page);
  for (const id of ["fire-bolt", "mage-armor", "legacy-unknown-spell", "ice-storm", "minor-illusion", "speak-with-animals"]) assert(migrated.includes(id), `legacy ${id} preserved`);
  assert.equal(await page.evaluate(() => SpellManagement.isManual()), true);
  assert.equal(await page.inputValue("#class"), "druid"); assert.equal(await page.inputValue("#level"), "1");
  assert.equal(migrated.includes("detect-magic"), false, "unprepared book contents remain separate");
  await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).waitFor();
  await closeMigration(page);
  const saved = await page.evaluate(async () => { await saveAllFields(); return collectStateObject(); });
  assert.equal(saved.__spellManagement.version, 2);
  await page.evaluate(data => applyStateObject(data), saved); assert.equal(await page.getByText("舊版法術資料已轉為手動管理", { exact: true }).count(), 0);
  const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
  const memoryBefore = await page.evaluate(key => dndStorage.getItem(key), MEMORY_KEY);
  const id = new URL(page.url()).searchParams.get("character");
  const sharedUrl = new URL(url); sharedUrl.searchParams.set("analytics", "owner"); sharedUrl.hash = hash;
  await page.goto(sharedUrl.href); await page.waitForFunction(() => window.SpellManagement?.isManual());
  assert.deepEqual(await activeIds(page), migrated);
  assert.equal(await page.evaluate(async ({ id, key }) => (await WorkspaceCharacters.get(id)).settings[key] ?? null, { id, key: MEMORY_KEY }),
    memoryBefore, "share reads/writes no local memories");
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => {
    document.getElementById("legal-modal")?.style.setProperty("display", "none");
    const ownerUrl = new URL(location.href); ownerUrl.searchParams.set("analytics", "owner"); history.replaceState(null, "", ownerUrl);
  });
  await clickMenuEntry(page, "#clear-storage-btn");
  await page.getByRole("button", { name: "刪除角色", exact: true }).click();
  await page.locator("#workspace-home").waitFor();
  assert.equal(await page.evaluate(key => dndStorage.getItem(key), MEMORY_KEY), null);
  assert.equal(await page.evaluate(key => dndStorage.getItem(key), NOTICE_KEY), "true", "deleting a character retains the device-wide preference");
  console.log("Level changes and migration: preserved over-limit/high-ring lists, editable drafts, upgrade recovery, class/manual backups, legacy versioning, share isolation and clearing passed.");
}
async function verifyLegacyPersistenceEdges(page, url) {
  await gotoWorkspaceSheet(page, url);
  const owner = new URL(page.url()); owner.searchParams.set("analytics", "owner"); owner.hash = "";
  const characterId = owner.searchParams.get("character");
  await apply(page, modern({ class: "druid", level: "1", race: "gnome", "gnome-lineage": "forest_gnome" }));
  const grant = await page.evaluate(() => {
    const entry = SpellManagement.getSourceEntries().find(e => e.spellId === "speak-with-animals" && e.spellSource === "race");
    return { key: entry.sourceKey, label: entry.sourceLabel, useId: getFreeSpellUseInputId(getFreeSpellUseSpec(entry), 0) };
  });
  const legacy = { class: "druid", level: "1", background: "soldier", race: "gnome", "gnome-lineage": "forest_gnome",
    "spell-notes": "old autosave notes", "spellcasting-ability": "wis", "spellslot1-1": true,
    "cantrips-area-class-0": "wizard", "cantrips-area-spell-0": "fire-bolt",
    "level1spells-area-class-0": "druid", "level1spells-area-spell-0": "speak-with-animals",
    "level1spells-area-class-1": "cleric", "level1spells-area-spell-1": 712345,
    "level1spells-area-class-2": "warlock", "level1spells-area-spell-2": "old-unknown-id",
    "level4spells-area-class-0": "wizard", "level4spells-area-spell-0": "ice-storm",
    __retainedSpells: [{ areaId: "level1spells-area", index: 0, key: grant.key, label: grant.label, source: "race" }],
    __wizardSpellbook: { version: 1, spellIds: ["detect-magic"] }, [grant.useId]: true };
  const raw = JSON.stringify(legacy);
  await page.evaluate(async data => { cancelPendingAutosaveForClear(); await WorkspaceCharacters.save(data); }, legacy);
  await page.goto(owner.href); await waitForLoadedSheet(page);
  await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).waitFor();
  await closeMigration(page);
  const migrated = await page.evaluate(key => {
    const source = SpellManagement.getEntries().find(e => e.sourceKey === key);
    return { ids: SpellManagement.getEntries().map(e => e.spellId), source, used: SpellManagement.getFreeUse(key, 0),
      count: getFreeSpellUseSpec(source)?.count, saved: WorkspaceCharacters.getActive().state,
      notes: document.getElementById("spell-notes").value, slot: document.getElementById("spellslot1-1").checked };
  }, grant.key);
  for (const id of ["fire-bolt", "712345", "old-unknown-id", "ice-storm", "speak-with-animals"]) assert(migrated.ids.includes(id));
  assert.equal(migrated.ids.includes("detect-magic"), false);
  assert.equal(migrated.source.castMode, "free-or-slot"); assert.equal(migrated.count, undefined, "manual migration preserves archived uses without exposing free-use controls"); assert.equal(migrated.used, true);
  assert.equal(migrated.saved.__spellManagement.version, 2); assert.equal(migrated.saved.__spellManagement.manual, true);
  assert.equal(migrated.notes, "old autosave notes"); assert.equal(migrated.slot, true);
  if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
  await page.evaluate(() => showTab("spells")); await page.locator("#spell-prepare").click();
  const retainedControl = pickerDialog(page).locator(`.spell-prepared-source input[data-source-key="${grant.key}"]`);
  assert.equal(await retainedControl.isEnabled(), true, "formerly automatic source is editable in manual mode");
  await retainedControl.uncheck(); await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(key => SpellManagement.getEntries().some(e => e.sourceKey === key), grant.key), true);
  await page.goto(owner.href); await waitForLoadedSheet(page);
  assert.equal(await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).count(), 0);
  const storageSnapshot = () => page.evaluate(async ({ id, noticeKey }) => ({
    role: await WorkspaceCharacters.get(id),
    notice: dndStorage.raw.getItem(noticeKey)
  }), { id: characterId, noticeKey: NOTICE_KEY });
  const storageBefore = await storageSnapshot();
  const bytes = Buffer.from(raw, "utf8");
  for (const hash of [`#s=${bytes.toString("base64")}`, `#s2=${require("node:zlib").gzipSync(bytes).toString("base64url")}`]) {
    const share = new URL(owner); share.hash = hash;
    await page.goto(share.href); await page.waitForFunction(() => window.SHARE_MODE && window.SpellManagement?.isManual());
    await closeMigration(page); assert((await activeIds(page)).includes("712345"));
    assert.deepEqual(await storageSnapshot(), storageBefore, "old shares migrate only in memory");
  }
  await page.goto(owner.href); await waitForLoadedSheet(page);
  for (const failure of ["memory", "character"]) {
    await page.evaluate(async ({ legacy, memoryKey, failure }) => {
      document.getElementById("legal-modal")?.style.setProperty("display", "none"); window.onboardingTour?.finish?.();
      cancelPendingAutosaveForClear();
      autosaveClearing = false;
      await WorkspaceCharacters.save(legacy);
      window.__restoreReviewStorage = (() => {
        if (failure === "memory") {
          const storage = dndStorage;
          window.dndStorage = { ...storage, setItem(key, value) { return key === memoryKey ? false : storage.setItem(key, value); } };
          return () => { window.dndStorage = storage; };
        }
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === "characters") throw new DOMException("Synthetic quota", "QuotaExceededError");
          return put.apply(this, args);
        };
        return () => { IDBObjectStore.prototype.put = put; };
      })();
      applyStateObject(legacy);
    }, { legacy, memoryKey: MEMORY_KEY, failure });
    await page.waitForFunction(() => !SpellManagement.canPersistCurrentState());
    assert.deepEqual(await page.evaluate(async id => (await WorkspaceCharacters.get(id)).state, characterId), legacy, "failed migration preserves original autosave");
    assert.equal(await page.evaluate(() => SpellManagement.canPersistCurrentState()), false);
    assert.equal(await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).count(), 0);
    assert((await activeIds(page)).includes("712345"));
    await page.evaluate(() => {
      window.__restoreReviewStorage();
      delete window.__restoreReviewStorage;
      SpellManagement.setPlayerEntries(SpellManagement.getPlayerEntries());
    });
    await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).waitFor();
    await closeMigration(page);
    assert.equal(await page.evaluate(() => SpellManagement.canPersistCurrentState()), true);
    assert.equal(await page.evaluate(() => WorkspaceCharacters.getActive().state.__spellManagement.version), 2);
  }
  console.log("Legacy persistence: autosave startup, retained source uses, numeric/unknown IDs, old s/s2 share isolation and failed-storage retry passed.");
}

async function verifyWizardSpellbookWrite(page) {
  const ids = ["detect-magic", "feather-fall", "mage-armor", "magic-missile", "sleep", "thunderwave"];
  await page.evaluate(() => {
    document.getElementById("legal-modal")?.style.setProperty("display", "none");
    window.onboardingTour?.finish?.();
    applyStateObject({ class: "wizard", level: "1", background: "soldier", race: "human",
      "spellcasting-ability": "int", "spell-notes": "玩家原有筆記",
      __spellManagement: { version: 2, manual: false, entries: [{ spellId: "mage-armor", spellClass: "wizard", level: 1 }] },
      __wizardSpellbook: { version: 1, spellIds: [] } });
    showTab("basic");
  });
  await page.locator('[data-character-features-tab="class"]').click();
  const featureModal = page.locator("#character-features-modal");
  const recommendations = featureModal.locator("#classFeatures .spell-highlight-action");
  assert.equal(await recommendations.evaluateAll(elements => elements.length > 0 && elements.every(el => getComputedStyle(el).textDecorationStyle === "solid")), true, "sheet feature links use solid underlines");
  const detail = page.locator("#quick-build-spell-detail");
  const writeButton = detail.getByRole("button", { name: "寫入法術書", exact: true });
  const trigger = id => featureModal.locator(`#classFeatures .spell-highlight-action[data-spell-id="${id}"]`).first();
  const preparedIds = () => page.evaluate(() => SpellManagement.getPlayerEntries().filter(entry => entry.level === 1).map(entry => entry.spellId));
  const initialPrepared = await preparedIds();

  await trigger(ids[0]).focus();
  await page.keyboard.press("Enter");
  assert.equal(await writeButton.isEnabled(), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await writeButton.evaluate(el => el === document.activeElement), true, "focus wraps to the new last action");
  await page.keyboard.press("Tab");
  assert.equal(await detail.locator(".quick-build-spell-detail-close").evaluate(el => el === document.activeElement), true);
  await detail.locator(".quick-build-spell-prepare-cancel").click();
  assert.equal(await trigger(ids[0]).evaluate(el => el === document.activeElement), true);
  await trigger(ids[0]).click();
  await page.keyboard.press("Escape");
  assert.equal(await featureModal.isVisible(), true);
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), []);

  for (const width of [1100, 650, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await trigger(ids[0]).click();
    assert.equal(await detail.evaluate(el => {
      const shell = el.querySelector(".quick-build-spell-detail-shell");
      const actions = [...el.querySelectorAll(".quick-build-spell-prepare-actions button")];
      const shellRect = shell.getBoundingClientRect();
      const boxes = actions.map(button => button.getBoundingClientRect());
      const cancel = getComputedStyle(actions[0]);
      const write = getComputedStyle(actions[2]);
      return shell.scrollWidth <= shell.clientWidth + 1 && shellRect.left >= 0 && shellRect.right <= innerWidth
        && boxes.every(box => box.left >= shellRect.left && box.right <= shellRect.right && box.bottom <= innerHeight)
        && cancel.backgroundColor === write.backgroundColor && cancel.color === write.color
        && cancel.borderColor === write.borderColor
        && (innerWidth <= 620 || boxes[2].left >= boxes[1].right);
    }), true, `write action matches cancel and fits ${width}px`);
    await detail.locator(".quick-build-spell-prepare-cancel").click();
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  for (const id of ids) {
    await trigger(id).click();
    assert.equal(await writeButton.isEnabled(), true, `${id} can be written from its class page link`);
    await writeButton.focus();
    await page.keyboard.press("Enter");
    assert.equal(await detail.isVisible(), false);
    assert.equal(await trigger(id).evaluate(el => el === document.activeElement), true);
  }
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ids);
  assert.deepEqual(await preparedIds(), initialPrepared, "writing does not prepare or cancel existing spells");
  assert.equal(await page.locator("#spell-notes").inputValue(), "玩家原有筆記");
  await trigger(ids[0]).click();
  assert.equal(await writeButton.isDisabled(), true);
  assert.equal(await detail.getByText("此法術已在法術書中。", { exact: true }).isVisible(), true);
  await page.keyboard.press("Escape");
  await trigger(ids[0]).click();
  await detail.locator(".quick-build-spell-prepare-confirm").click();
  assert((await preparedIds()).includes(ids[0]), "class page link still supports preparing a spell");
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ids, "preparing does not duplicate book entries");
  await featureModal.locator('#classFeatures .spell-highlight-action[data-spell-id="light"]').first().click();
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), false, "wizard cantrip uses the regular modal");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.evaluate(() => showTab("spells"));
  await page.locator('#spellbook-list [data-spell-id="detect-magic"]').click();
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), false, "book detail has no write action");
  await page.keyboard.press("Escape");
  await page.evaluate(() => { quickBuild.openSpellPrepareDetail("detect-magic", document.getElementById("spellbook-manage")); });
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), false, "opening prepare detail directly has no write action");
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => [Spellbook.addWizardSpell("detect-magic"), Spellbook.addWizardSpell("light"),
    Spellbook.addWizardSpell("cure-wounds"), Spellbook.addWizardSpell("invalid-spell")]), [false, false, false, false]);
  await page.waitForFunction(() => WorkspaceCharacters.getActive()?.state.__wizardSpellbook?.spellIds.length === 6);
  assert.equal(await page.evaluate(async () => {
    const sheetUrl = location.href;
    const json = JSON.parse(JSON.stringify(collectStateObject()));
    Spellbook.setState({ spellIds: [] });
    applyStateObject(json);
    if (Spellbook.getState().spellIds.length !== 6) return false;
    history.replaceState(null, "", await encodeStateToHash(collectShareState()));
    const decoded = await decodeStateFromHash();
    Spellbook.setState({ spellIds: [] });
    applyStateObject(decoded.data);
    history.replaceState(null, "", sheetUrl);
    await saveAllFields();
    return Spellbook.getState().spellIds.length === 6;
  }), true, "written recommendations survive JSON and sharing");
  await reloadAsOwner(page);
  await page.waitForFunction(() => window.Spellbook?.getState().spellIds.length === 6);
  assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ids, "written recommendations survive autosave reload");
  await page.evaluate(() => {
    document.getElementById("legal-modal")?.style.setProperty("display", "none");
    applyStateObject({ class: "sorcerer", level: "1", background: "soldier", race: "human", __spellManagement: { version: 2, manual: false, entries: [] } });
    showTab("basic");
  });
  await page.locator('[data-character-features-tab="class"]').click();
  await featureModal.locator('#classFeatures .spell-highlight-action[data-spell-id="detect-magic"]').first().click();
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), false, "other classes never show the write action");
  assert.equal(await page.evaluate(() => Spellbook.addWizardSpell("feather-fall")), false, "write API rejects non-wizards");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // 手動管理法術的任何職業都有法術書，但仍只收法師法表的 1 環以上法術。
  await page.evaluate(() => {
    applyStateObject({ class: "fighter", level: "1", background: "soldier", race: "human",
      "manual-spell-management": true, __spellManagement: { version: 2, manual: true, entries: [] } });
    showTab("basic");
  });
  const openDetail = id => page.evaluate(spellId => { void autoPrepareSpellFromFeature(spellId, document.body); }, id);
  await openDetail("burning-hands");
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), true, "manual mode shows the write action for wizard-list spells");
  await page.keyboard.press("Escape");
  await openDetail("cure-wounds");
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), false, "manual mode keeps the wizard list restriction");
  await page.keyboard.press("Escape");
  await openDetail("light");
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), false, "cantrips never offer the write action");
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.evaluate(() => [Spellbook.addWizardSpell("cure-wounds"), Spellbook.addWizardSpell("light"), Spellbook.addWizardSpell("burning-hands")]), [false, false, true]);
  await page.evaluate(() => {
    applyStateObject({ class: "wizard", level: "1", background: "soldier", race: "human",
      __spellManagement: { version: 2, manual: false, entries: [] } });
  });
  await openDetail("fireball");
  assert.equal(await detail.locator(".quick-build-spellbook-write").isVisible(), true, "wizard sees the write action outside the class page");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  console.log("Wizard spellbook write: wizard/manual-only entries, wizard-list leveled spells only, duplicate guard, keyboard/focus, responsive styling and JSON/share/autosave passed.");
}

async function verifyPdfSpellbookOptions(page) {
  await page.addScriptTag({ url: "/pdf-field-map.js" });
  await page.addScriptTag({ url: "/pdf-export.js" });
  assert.equal(await page.evaluate(() => buildPdfFieldPayload({ class: "fighter", "manual-spell-management": true,
    __wizardSpellbook: { version: 1, spellIds: ["cure-wounds"] } }, { includeSpellbook: true }).extra1.includes("療傷術(1環)")), true,
  "manual all-class spellbook is included in PDF notes");
  assert.equal(await page.evaluate(() => buildPdfFieldPayload({ class: "wizard", "manual-spell-management": true,
    __spellManagement: { version: 2, manual: true, entries: [] },
    __wizardSpellbook: { version: 1, spellIds: ["detect-magic"] } }, { includeSpellbook: true }).extra1?.includes("法術書：") === true), true,
  "manual wizard's preserved book remains exportable");
  assert.equal(await page.evaluate(() => buildPdfFieldPayload({ class: "fighter", "manual-spell-management": true,
    __spellManagement: { version: 2, manual: true, entries: [] },
    __wizardSpellbook: { version: 1, spellIds: ["cure-wounds"] } }, { includeSpellbook: true }).extra1?.includes("療傷術(1環)") === true), true,
  "manual non-wizard's existing book remains exportable");
  const dual = { version: 2, wizardSpellIds: ["detect-magic"], manualSpellIds: ["cure-wounds"] };
  const notesFor = (classId, manual) => page.evaluate(({ classId, manual, dual }) =>
    buildPdfFieldPayload({ class: classId, __spellManagement: { version: 2, manual, entries: [] },
      __wizardSpellbook: dual }, { includeSpellbook: true }).extra1 || "", { classId, manual, dual });
  assert.match(await notesFor("wizard", false), /偵測魔法/, "automatic wizard exports wizard book");
  assert.doesNotMatch(await notesFor("wizard", false), /療傷術/);
  assert.match(await notesFor("wizard", true), /療傷術/, "manual wizard exports manual book");
  assert.doesNotMatch(await notesFor("wizard", true), /偵測魔法/);
  assert.match(await notesFor("fighter", true), /療傷術/, "manual non-wizard exports manual book");
  assert.doesNotMatch(await notesFor("fighter", true), /偵測魔法/);
  assert.doesNotMatch(await notesFor("cleric", false), /法術書：/, "automatic other classes cannot export wizard book");

  const results = await page.evaluate(async () => {
    const originalNotes = "玩家原有筆記第一行\n玩家原有筆記第二行";
    const state = { class: "wizard", level: "1", "spell-notes": originalNotes,
      __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "mage-armor"] } };
    const original = { fetch: window.fetch, PDFLib: window.PDFLib, mapper: window.buildPdfFieldPayload };
    const results = [];
    try {
      // Stop at the real exporter's payload boundary; this test does not author PDFs.
      window.fetch = async () => new Response(new Uint8Array([0]));
      window.PDFLib = { PDFDocument: { load: async () => ({ getForm: () => ({}) }) } };
      for (const outputMode of ["editable", "compact"]) {
        for (const includeSpellbook of [true, false]) {
          window.buildPdfFieldPayload = (data, options) => {
            const payload = original.mapper(data, options);
            results.push({ outputMode, includeSpellbook: options.includeSpellbook,
              book: payload.extra1.includes("法術書："), notes: payload.extra1.includes(originalNotes),
              orderAndNewline: !includeSpellbook || (payload.extra1.indexOf("法術書：") < payload.extra1.indexOf(originalNotes)
                && payload.extra1.includes(`\n${originalNotes}`)),
              noAddedPrefix: !payload.extra1.includes("法術筆記："),
              sourceUnchanged: data['spell-notes'] === originalNotes });
            throw new Error("payload-captured");
          };
          try { await exportCharacterPdfFromState(state, { outputMode, includeSpellbook }); }
          catch (error) { if (error.message !== "payload-captured") throw error; }
        }
      }
    } finally {
      window.fetch = original.fetch; window.PDFLib = original.PDFLib; window.buildPdfFieldPayload = original.mapper;
    }
    window.__pdfTestState = state;
    window.ensurePdfExportReady = async () => {};
    window.preloadPdfExportAssets = async () => {};
    window.validatePdfCharacterName = async () => ({ fits: true });
    window.validatePdfEnglishName = async (_value, outputMode) => { window.__pdfTestEnglishMode = outputMode; return { fits: true }; };
    window.exportCharacterPdfFromState = async (_state, options) => { window.__pdfTestOptions = options; };
    return results;
  });
  assert.deepEqual(results, ["editable", "compact"].flatMap(outputMode => [true, false].map(includeSpellbook => ({
    outputMode, includeSpellbook, book: includeSpellbook, notes: true, orderAndNewline: true, noAddedPrefix: true, sourceUnchanged: true
  }))));
  const titles = { editable: "可編輯表單版", compact: "美觀易讀版" };
  for (const [mode, title] of Object.entries(titles)) {
    for (const include of [true, false]) {
      await page.evaluate(() => { window.__pdfTestOptions = null; window.__pdfTestDone = showPdfExportModal(__pdfTestState, [], null); });
      const modal = page.locator('.pdf-export-flow-modal');
      await modal.getByRole('button', { name: '繼續', exact: true }).click();
      await modal.locator('.pdf-export-choice-option').filter({ hasText: '赤赤AkaA 橫式角色卡' }).click();
      assert.equal(await modal.locator('.pdf-export-name-field__optional').count(), 2, "both names are marked optional");
      await modal.locator('#pdf-export-english-name').fill("Enix Zakarum");
      await modal.getByRole('button', { name: '下一步', exact: true }).click();
      assert.equal(await modal.locator('#pdf-export-title').innerText(), "是否將法術書寫入法術 notes？");
      await modal.locator('.pdf-export-choice-option').nth(include ? 0 : 1).click();
      await modal.locator('.pdf-export-format-option').filter({ has: page.getByText(title, { exact: true }) }).click();
      await page.evaluate(() => __pdfTestDone);
      assert.deepEqual(await page.evaluate(() => ({ mode: __pdfTestOptions.outputMode, include: __pdfTestOptions.includeSpellbook,
        englishName: __pdfTestOptions.englishName, checkedMode: __pdfTestEnglishMode })), { mode, include, englishName: "Enix Zakarum", checkedMode: mode });
    }
  }
  // The official sheet offers the device's avatar only when one is saved,
  // unchecked by default, and links its own blank sheet.
  // The dialog only checks (HEAD) that the official files exist and the export is stubbed, so without
  // the private repo (npm test -- --no-private-assets) the files are answered as present.
  if (privateAssetsSkipped()) {
    await page.route(/\/(5e_char_sheet_of\.pdf|fonts\/AdobeFanHeitiStd-Bold\.otf)(\?|$)/, route => route.fulfill({ status: 200, body: "" }));
  } else {
    assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
  }
  const avatar =await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = canvas.height = 4; return canvas.toDataURL("image/png"); });
  for (const savedAvatar of [false, true]) {
    await page.evaluate(([savedAvatar, avatar]) => {
      if (savedAvatar) window.dndStorage.setItem("dnd.tabletopAvatar.v1", avatar); else window.dndStorage.removeItem("dnd.tabletopAvatar.v1");
      window.__pdfTestOptions = null; window.__pdfTestEnglishMode = null;
      window.__pdfTestDone = showPdfExportModal({ ...__pdfTestState, class: "fighter" }, [], null);
    }, [savedAvatar, avatar]);
    const officialModal = page.locator('.pdf-export-flow-modal');
    await officialModal.getByRole('button', { name: '繼續', exact: true }).click();
    // 直式角色卡是非官方中譯：選項不稱「官方」，並附 Fan Content Policy 的非官方聲明。
    assert.equal((await officialModal.locator('.pdf-export-choice-option').allInnerTexts()).some(text => /官方角色卡|官方版面/.test(text)), false, "sheet options do not claim to be official");
    assert.match(await officialModal.locator('.pdf-export-format-note').innerText(), /非官方中文翻譯.*Fan Content Policy.*未經 Wizards 核准或背書/, "unofficial notice on the sheet step");
    await officialModal.locator('.pdf-export-choice-option').filter({ hasText: '原版直式角色卡（非官方中翻）' }).click();
    assert.equal(await officialModal.locator('#pdf-export-english-name').count(), 0, "official sheet omits the English name");
    const avatarOption = officialModal.locator('#pdf-export-include-avatar');
    assert.equal(await avatarOption.count(), savedAvatar ? 1 : 0, "avatar option follows the saved avatar");
    if (savedAvatar) {
      assert.equal(await avatarOption.isChecked(), false, "avatar option starts unchecked");
      await avatarOption.check();
    }
    await officialModal.locator('#pdf-export-character-name').fill("官方角色");
    await officialModal.locator('#pdf-export-character-name').press('Enter');
    assert.deepEqual(await officialModal.locator('.pdf-export-format-option__heading strong').allInnerTexts(), ["可編輯版", "不可編輯版"]);
    assert.equal(await officialModal.locator('.pdf-export-format-note a').getAttribute('href'), "https://drive.google.com/file/d/1g_t-5WBbZPvCWXFo4gM0s6ZoDQR7Djf1/view?usp=sharing");
    // Analytics is off here, so track() returns false; the click handler must not pass that on and cancel the link.
    assert.equal(await officialModal.locator('.pdf-export-format-note a').evaluate(link => {
      let prevented = null;
      const record = event => { prevented = event.defaultPrevented; event.preventDefault(); };
      window.addEventListener("click", record);
      link.click();
      window.removeEventListener("click", record);
      return prevented;
    }), false, "the blank sheet link opens even when analytics is off");
    await officialModal.locator('.pdf-export-format-option').filter({ has: page.getByText("不可編輯版", { exact: true }) }).click();
    await page.evaluate(() => __pdfTestDone);
    assert.deepEqual(await page.evaluate(() => ({ mode: __pdfTestOptions.outputMode, sheet: __pdfTestOptions.sheetTemplate,
      characterName: __pdfTestOptions.characterName, englishName: __pdfTestOptions.englishName, checkedMode: __pdfTestEnglishMode,
      avatar: __pdfTestOptions.avatarDataUrl, includeAvatar: "includeAvatar" in __pdfTestOptions })),
    { mode: "compact", sheet: "official", characterName: "官方角色", englishName: "", checkedMode: "compact", avatar: savedAvatar ? avatar : "", includeAvatar: false });
  }

  // 直式角色卡的檔案從網站移除（404）時，不提供這個選項。
  await page.route("**/fonts/AdobeFanHeitiStd-Bold.otf", route => route.fulfill({ status: 404, body: "" }));
  await page.evaluate(() => { window.__pdfTestDone = showPdfExportModal({ ...__pdfTestState, class: "fighter" }, [], null); });
  const missingOfficialModal = page.locator('.pdf-export-flow-modal');
  await missingOfficialModal.getByRole('button', { name: '繼續', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.pdf-export-flow-modal .pdf-export-choice-option').length === 1);
  assert.match(await missingOfficialModal.locator('.pdf-export-choice-option').innerText(), /赤赤AkaA 橫式角色卡/, "only the third-party sheet remains");
  assert.equal(await missingOfficialModal.locator('.pdf-export-format-note').count(), 0, "the unofficial notice goes away with the sheet it describes");
  await missingOfficialModal.locator('.pdf-export-flow-modal__close').click();
  await page.evaluate(() => __pdfTestDone);
  await page.unroute("**/fonts/AdobeFanHeitiStd-Bold.otf");
  await page.evaluate(() => window.dndStorage.removeItem("dnd.tabletopAvatar.v1"));
  for (const classId of ["warlock", "cleric", "fighter"]) {
    await page.evaluate(classId => { window.__pdfTestDone = showPdfExportModal({...__pdfTestState, class: classId}, [], null); }, classId);
    const modal = page.locator('.pdf-export-flow-modal');
    await modal.getByRole('button', {name: '繼續', exact: true}).click();
    await modal.locator('.pdf-export-choice-option').filter({ hasText: '赤赤AkaA 橫式角色卡' }).click();
    await modal.getByRole('button', {name: '下一步', exact: true}).click();
    assert.equal(await modal.locator('#pdf-export-title').innerText(), "選擇 PDF 格式", `${classId} skips the wizard-only question`);
    await modal.getByRole('button', {name: '關閉 PDF 匯出', exact: true}).click();
    await page.evaluate(() => __pdfTestDone);
  }
  for (const classId of ["wizard", "fighter"]) {
    await page.evaluate(classId => { window.__pdfTestDone = showPdfExportModal({ ...__pdfTestState, class: classId,
      __spellManagement: { version: 2, manual: true, entries: [] } }, [], null); }, classId);
    const modal = page.locator('.pdf-export-flow-modal');
    await modal.getByRole('button', { name: '繼續', exact: true }).click();
    await modal.locator('.pdf-export-choice-option').filter({ hasText: '赤赤AkaA 橫式角色卡' }).click();
    await modal.getByRole('button', { name: '下一步', exact: true }).click();
    assert.equal(await modal.locator('#pdf-export-title').innerText(), "是否將法術書寫入法術 notes？", `${classId} manual mode with an existing book keeps the book export choice`);
    await modal.locator('.pdf-export-choice-option').first().click();
    assert.equal(await modal.locator('#pdf-export-title').innerText(), "選擇 PDF 格式");
    await modal.getByRole('button', { name: '關閉 PDF 匯出', exact: true }).click(); await page.evaluate(() => __pdfTestDone);
  }
  await page.evaluate(() => { window.__pdfTestDone = showPdfExportModal({ ...__pdfTestState, class: "fighter",
    __spellManagement: { version: 2, manual: true, entries: [] }, __wizardSpellbook: { version: 1, spellIds: [] } }, [], null); });
  const emptyBookModal = page.locator('.pdf-export-flow-modal');
  await emptyBookModal.getByRole('button', { name: '繼續', exact: true }).click();
  await emptyBookModal.locator('.pdf-export-choice-option').filter({ hasText: '赤赤AkaA 橫式角色卡' }).click();
  await emptyBookModal.getByRole('button', { name: '下一步', exact: true }).click();
  assert.equal(await emptyBookModal.locator('#pdf-export-title').innerText(), "選擇 PDF 格式", "manual non-wizard without a book skips the irrelevant book question");
  await emptyBookModal.getByRole('button', { name: '關閉 PDF 匯出', exact: true }).click(); await page.evaluate(() => __pdfTestDone);
  await page.evaluate(() => { window.__pdfTestOptions = null; window.__pdfTestDone = downloadQuickBuildCompactPdf(); });
  await page.getByRole('button', { name: '下載 PDF', exact: true }).click();
  await page.evaluate(() => __pdfTestDone);
  assert.deepEqual(await page.evaluate(() => ({mode: __pdfTestOptions.outputMode, sheet: __pdfTestOptions.sheetTemplate, include: __pdfTestOptions.includeSpellbook})), {mode: "compact", sheet: "official", include: true});
  console.log("PDF spellbook option: yes/no in both formats, exporter/notes mapping, and quick-build default passed.");
}

// 刪除自創法術後，能力自選（魔法學徒）的選擇照留：選單多一個停用的「找不到的自創法術（舊資料）」選著它，不清值、不觸發 change；
// autosave、重新整理、換等級都還在；作品回來（例如從 JSON 檔加入）就恢復成原本的名稱。
async function verifyMissingCustomSpellChoices(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const FIELD = "derived-feat-background-magic-initiate-level-1";
  const work = { spellId: "custom-spell-lost", nameZh: "會被刪的法術", level: 1, school: "防護", castingTime: "action", castingTimeText: "", ritual: false,
    rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: false, material: false, materials: "", duration: "instant", durationText: "",
    concentration: false, description: "說明", classes: ["cleric"] };
  try {
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries && window.UserContent);
    await page.evaluate(spell => UserContent.replaceLibrary({ version: 1, feats: [], spells: [spell] }), work);
    await apply(page, modern({ class: "wizard", level: "1", int: "16", background: "acolyte" }));
    const select = page.locator(`#${FIELD}`);
    await page.evaluate(([field, id]) => { const node = document.getElementById(field); node.value = id; node.dispatchEvent(new Event("change", { bubbles: true })); }, [FIELD, work.spellId]);
    await page.waitForFunction(id => SpellManagement.getSourceEntries().some(entry => entry.spellId === id), work.spellId);
    const view = () => page.evaluate(field => {
      const node = document.getElementById(field);
      const option = node.selectedOptions[0];
      return { value: node.value, text: option?.textContent || "", disabled: option?.disabled === true, saved: collectStateObject()[field] };
    }, FIELD);
    const kept = { value: work.spellId, text: "找不到的自創法術", disabled: true, saved: work.spellId };
    let changes = 0;
    await select.evaluate(node => node.addEventListener("change", () => { window.missingChoiceChanges = (window.missingChoiceChanges || 0) + 1; }));
    await page.evaluate(spell => UserContent.saveSpell({ ...spell, nameZh: "改名的法術" }, spell.spellId), work);
    assert.match((await view()).text, /^改名的法術/u, "renaming a spell refreshes its label even when the list of IDs is unchanged");
    // 刪除（和總覽刪除一樣經 UserContent.removeSpell，選單隨法術目錄重畫）。
    await removeUsedWork(page, id => UserContent.removeSpell(id), work.spellId);
    await page.waitForFunction(field => document.getElementById(field).selectedOptions[0]?.dataset.missingCustomSpell === "true", FIELD);
    assert.deepEqual(await view(), kept, "deleting the work keeps the ability choice as an old-data option");
    changes = await page.evaluate(() => window.missingChoiceChanges || 0);
    assert.equal(changes, 0, "keeping the missing value fires no change");
    assert.equal(await page.evaluate(id => SpellManagement.getSheetEntries({ availableOnly: true }).some(entry => entry.spellId === id), work.spellId), false,
      "a missing custom spell is not castable");
    assert.equal(await page.evaluate(async field => {
      await saveAllFields();
      return WorkspaceCharacters.getActive().state[field];
    }, FIELD), work.spellId, "autosave keeps the value");
    await reloadAsOwner(page);
    await waitForLoadedSheet(page);
    await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries && !autosaveRestoreBlocked);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); showTab("spells"); });
    assert.deepEqual(await view(), kept, "a reload keeps the old-data option");
    // 換等級（選單重算）也還在。
    await page.evaluate(() => { const level = document.getElementById("level"); level.value = "3"; level.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(200);
    assert.deepEqual(await view(), kept, "changing level keeps the old-data option");
    // 作品回來就恢復名稱；玩家改選別的才換掉。
    // 「存回去」（另一個分頁刪了時）同樣寫回原編號、重畫選單。
    await page.evaluate(spell => UserContent.saveSpell(spell, spell.spellId, { restore: true }), work);
    await page.waitForFunction(field => !document.getElementById(field).selectedOptions[0]?.dataset.missingCustomSpell, FIELD);
    assert.match((await view()).text, /^會被刪的法術(?!\(自創\))/u, "the original name comes back with the work");
    await page.evaluate(field => { const node = document.getElementById(field); node.value = "bless"; node.dispatchEvent(new Event("change", { bubbles: true })); }, FIELD);
    assert.equal((await view()).value, "bless");
    assert.deepEqual(errors, []);
    console.log("Missing custom spells in ability choices: delete keeps the value as a disabled old-data option, no change event, autosave/reload/level change, restored work and player re-pick passed.");
  } finally { await context.close(); }
}

// 自創法術（第 2 步）：舊的跑團偏好自創法術本機搬家（成功、失敗、重做）、轉換表五種狀態、準備視窗與名額、額外法術（舊資料）的移除、
// 手動管理、法師法術書、能力自選（魔法學徒）與免費次數、PDF、JSON 與分享。
async function verifyCustomSpellPreparation(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const PREFS = "dnd.tabletopActionPreferences.v1";
  const base = { version: 1, level: 1, school: "塑能", castingTime: "action", castingTimeText: "", ritual: true,
    rangeType: "60", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: true, materials: "水晶",
    duration: "minute", durationText: "", concentration: true, description: "造成 2d6 傷害", hidden: false };
  const legacySpells = [
    { ...base, spellId: "custom-spell-tt", nameZh: "僅跑團" },
    { ...base, spellId: "custom-spell-perm", nameZh: "永久自創", level: 4, showOnSheet: true, hidden: true },
    { ...base, spellId: "custom-spell-count", nameZh: "計數自創", showOnSheet: true, countsAsPrepared: true },
    { ...base, spellId: "custom-spell-cantrip", nameZh: "計數戲法", level: 0, showOnSheet: true, countsAsPrepared: true },
    { ...base, spellId: "custom-spell-hidden", nameZh: "藏起來", hidden: true },
    { ...base, spellId: "custom-spell-same", nameZh: "護盾術", showOnSheet: true }];
  const autosave = { ...modern({ class: "wizard", level: "1", int: "16" }), __saveVersion: 4,
    __wizardSpellbook: { version: 2, spellIds: [], wizardSpellIds: [], manualSpellIds: [] } };
  try {
    // 第一次開頁：內容庫寫不進去（搬家失敗），跑團偏好與角色存檔都不動，下次開頁重做。
    await page.addInitScript(({ prefsKey, prefs, save }) => {
      if (!sessionStorage.getItem("custom-move-seeded")) {
        sessionStorage.setItem("custom-move-seeded", "1");
        localStorage.setItem(prefsKey, JSON.stringify(prefs));
        localStorage.setItem("dndchar_autosave_v1", JSON.stringify(save));
        localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
        sessionStorage.setItem("custom-move-fail", "1");
      }
      if (sessionStorage.getItem("custom-move-fail")) {
        const original = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (...args) {
          if (this.name === "characters") throw new DOMException("Synthetic quota", "QuotaExceededError");
          return original.apply(this, args);
        };
      }
    }, { prefsKey: PREFS, prefs: { version: 1, customActions: [], hiddenKeys: [], notes: "", customSpells: legacySpells }, save: autosave });
    await page.goto(url);
    await page.getByRole("heading", { name: "無法開啟本機資料", exact: true }).waitFor();
    const failed = await page.evaluate(async key => ({ prefs: JSON.parse(dndStorage.raw.getItem(key)).customSpells?.length,
      library: (await Twd20Data.readLibrary()).value?.spells.length || 0,
      save: JSON.parse(dndStorage.raw.getItem("dndchar_autosave_v1")).__saveVersion }), PREFS);
    assert.deepEqual(failed, { prefs: legacySpells.length, library: 0, save: 4 }, "a failed move leaves preferences and autosave untouched");
    await page.evaluate(() => sessionStorage.removeItem("custom-move-fail"));
    await gotoWorkspaceSheet(page, url);
    const moved = await page.evaluate(key => {
      const save = WorkspaceCharacters.getActive().state;
      return { prefs: Object.hasOwn(JSON.parse(dndStorage.getItem(key)), "customSpells"),
        library: UserContent.getSpells().map(spell => [spell.spellId, spell.nameZh, spell.classes.length]),
        entries: save.__spellManagement.entries.map(entry => [entry.spellId, entry.spellClass]),
        legacy: save.__spellManagement.legacyCustomSpellIds, book: save.__wizardSpellbook.wizardSpellIds, version: save.__saveVersion,
        counts: SpellManagement.getPreparationCounts() };
    }, PREFS);
    assert.deepEqual(moved, {
      prefs: false,
      library: legacySpells.map(spell => [spell.spellId, spell.nameZh === "護盾術" ? "護盾術(2)" : spell.nameZh, 8]),
      entries: [["custom-spell-count", "wizard"], ["custom-spell-cantrip", "wizard"]],
      legacy: ["custom-spell-tt", "custom-spell-perm", "custom-spell-same"],
      book: ["custom-spell-count"], version: await page.evaluate(() => CHARACTER_STATE_VERSION), counts: { cantrips: 1, prepared: 1 }
    }, "local move: library (all casting classes, built-in name numbered), prepared, legacy extras and wizard book");
    // 重做也沒關係：再搬一次（例如舊分頁把 customSpells 寫回跑團偏好）不會多出作品或選擇。
    await page.evaluate(([key, spells]) => {
      const prefs = JSON.parse(dndStorage.raw.getItem(key));
      dndStorage.raw.setItem(key, JSON.stringify({ ...prefs, customSpells: spells }));
    },
      [PREFS, legacySpells]);
    await reloadAsOwner(page);
    await waitForLoadedSheet(page);
    assert.deepEqual(await page.evaluate(() => [UserContent.getSpells().length, SpellManagement.getPlayerEntries().length,
      SpellManagement.getLegacySpellIds().length, Spellbook.getState().wizardSpellIds.length]), [legacySpells.length, 2, 3, 1], "the move is idempotent");
    await page.evaluate(() => { document.getElementById("legal-modal").style.display = "none"; TabletopMode.setMode("sheet"); showTab("spells"); });
    const sheetName = id => page.locator(`[data-spell-read="${id}"]`);
    await sheetName("custom-spell-perm").waitFor();
    assert.equal(await sheetName("custom-spell-hidden").count(), 0, "hidden-only spells only enter the library");
    assert.match(await sheetName("custom-spell-perm").locator("xpath=..").innerText(), /永久自創\s*\[舊\]/);
    await sheetName("custom-spell-perm").click();
    await page.getByRole("dialog", { name: "永久自創", exact: true }).getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await sheetName("custom-spell-perm").evaluate(node => document.activeElement === node), true);
    // 準備視窗：自創法術排在該環最後、只寫名稱，和內建法術一樣勾選、算名額；額外法術（舊資料）在最上面，取消勾選後儲存就移除。
    await page.locator("#spell-prepare").click();
    const picker = pickerDialog(page);
    await picker.getByRole("combobox", { name: "篩選環階" }).selectOption("1");
    assert.equal(await picker.locator(".spell-picker-option").last().locator("input").inputValue(), "custom-spell-same");
    assert.equal(await picker.locator('.spell-picker-option input[value="custom-spell-count"]').isChecked(), true);
    assert.equal(await picker.locator('.spell-picker-option input[value="custom-spell-count"]').isDisabled(), false, "custom spells are ordinary choices");
    assert.match(await picker.locator('.spell-picker-option', { has: page.locator('input[value="custom-spell-count"]') }).innerText(), /計數自創(?!\(自創\))/);
    const legacyRow = id => picker.locator(".spell-prepared-source").filter({ has: page.locator(`[data-spell-id="${id}"]`) });
    assert.match(await picker.locator(".spell-prepared-sources").innerText(), /額外法術（舊資料）/);
    assert.equal(await legacyRow("custom-spell-perm").locator("input").isDisabled(), false);
    await legacyRow("custom-spell-perm").locator("input").uncheck();
    await picker.getByRole("button", { name: "儲存", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => SpellManagement.getLegacySpellIds()), ["custom-spell-tt", "custom-spell-same"]);
    assert.equal(await sheetName("custom-spell-perm").count(), 0);
    // 名額：自創法術占一個準備名額；不在職業清單（只給牧師）的法術不能準備。
    await page.evaluate(() => UserContent.saveSpell({ nameZh: "牧師專用", level: 1, school: "防護", castingTime: "action", castingTimeText: "", ritual: false,
      rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: false, material: false, materials: "", duration: "instant", durationText: "",
      concentration: false, description: "只有牧師能準備", classes: ["cleric"] }));
    const clericOnly = await page.evaluate(() => UserContent.getSpells().find(spell => spell.nameZh === "牧師專用").spellId);
    assert.equal(await page.evaluate(id => SpellManagement.addPlayerSpell(id), clericOnly), false, "class list limits automatic preparation");
    assert.equal(await page.evaluate(id => SpellManagement.getAvailabilityReason({ spellId: id, spellClass: "wizard" }), clericOnly), "目前職業法表不包含此法術。");
    // 手動管理：照職業清單列出所有環階的自創法術。
    await page.evaluate(() => SpellManagement.setManual(true, { confirm: false }));
    await page.locator("#spell-prepare").click();
    await picker.getByRole("combobox", { name: "篩選環階" }).selectOption("4");
    assert.equal(await picker.locator('.spell-picker-option input[value="custom-spell-perm"]').isDisabled(), false, "manual mode lists every ring");
    await picker.getByRole("button", { name: "取消", exact: true }).click();
    await page.evaluate(() => SpellManagement.setManual(false, { confirm: false }));
    // 法師法術書：法師法表上的一環以上自創法術能寫進法術書。
    assert.equal(await page.evaluate(() => Spellbook.canWriteSpell("custom-spell-tt")), true);
    assert.equal(await page.evaluate(id => Spellbook.canWriteSpell(id), clericOnly), false);
    const preparedState = await page.evaluate(() => collectStateObject());
    // 能力自選（魔法學徒，牧師法表）：選得到自創法術，免費次數照算。
    await apply(page, { ...modern({ class: "wizard", level: "1", int: "16", background: "acolyte" }) });
    const magicInitiate = page.locator("#derived-feat-background-magic-initiate-level-1");
    assert.equal(await magicInitiate.locator(`option[value="${clericOnly}"]`).count(), 1, "ability choices list custom spells");
    assert.deepEqual(await magicInitiate.locator(`option[value="${clericOnly}"]`).evaluate(option => [option.textContent, option.parentElement.label]), ["牧師專用", "自創法術"],
      "magic initiate groups custom spells last under 自創法術");
    await page.evaluate(id => {
      const select = document.getElementById("derived-feat-background-magic-initiate-level-1");
      select.value = id; select.dispatchEvent(new Event("change", { bubbles: true }));
    }, clericOnly);
    await page.waitForFunction(id => SpellManagement.getSourceEntries().some(entry => entry.spellId === id), clericOnly);
    const sourceView = await page.evaluate(id => {
      const entry = SpellManagement.getSourceEntries().find(item => item.spellId === id);
      return { free: getFreeSpellUseSpec(entry)?.count || 0, usage: TabletopCustomSpells.getUsageLabels(id),
        tabletop: TabletopSpells.getSelectedSpellEntries().some(item => item.spellId === id && item.customSpell) };
    }, clericOnly);
    assert.deepEqual(sourceView, { free: 1, usage: ["魔法學徒"], tabletop: true }, "free uses and tabletop entry for an ability-chosen custom spell");
    // PDF：從角色選的法術讀（額外法術也列），作品不進存檔。
    await apply(page, preparedState);
    await page.addScriptTag({ url: new URL("pdf-field-map.js", url).href });
    const pdf = await page.evaluate(() => JSON.stringify(buildPdfFieldPayload(collectStateObject())));
    assert.match(pdf, /計數自創/);
    assert.match(pdf, /計數戲法/);
    assert.match(pdf, /僅跑團/);
    assert.doesNotMatch(pdf, /藏起來|牧師專用/);
    // 完整房規備份帶整庫。角色的 IndexedDB 快照與法術記憶仍只記作品 ID。
    assert.equal(await page.evaluate(() => saveAllFields()), true);
    const pendingDownload = page.waitForEvent("download");
    assert.equal(await page.evaluate(() => WorkspaceBackup.download("library")), true);
    const downloaded = await pendingDownload;
    const exported = JSON.parse(fs.readFileSync(await downloaded.path(), "utf8"));
    await downloaded.delete();
    assert.equal(exported.library.spells.length, legacySpells.length + 1);
    assert.equal(await page.evaluate(() => JSON.stringify(WorkspaceCharacters.getActive().state).includes("造成 2d6 傷害")), false);
    assert.equal(await page.evaluate(() => (dndStorage.getItem("dnd.spellManagementMemories.v1") || "").includes("造成 2d6 傷害")), false);
    // 分享：只帶用到的作品；看的人看得到、能用，但不能新增、修改或刪除，也不寫自己的內容庫。
    const localView = await page.evaluate(() => ({ counts: SpellManagement.getPreparationCounts(),
      sheet: document.querySelectorAll('[data-spell-read^="custom-spell-"]').length, shared: collectShareState().__userContent.spells.map(spell => spell.spellId).sort() }));
    assert.deepEqual(localView.shared, ["custom-spell-cantrip", "custom-spell-count", "custom-spell-same", "custom-spell-tt"], "share carries only used spells");
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto(`${url}${hash}`);
    await page.waitForFunction(() => window.SHARE_MODE === true && !autosaveSuspended);
    assert.equal(await page.locator('[data-spell-read^="custom-spell-"]').count(), localView.sheet, "shared custom spells show on the sheet");
    assert.deepEqual(await page.evaluate(() => SpellManagement.getPreparationCounts()), localView.counts);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    assert.notEqual(await page.locator('#tabletop-selected-spells [data-spell-id^="custom-spell-"]').count(), 0, "shared custom spells can be used in tabletop mode");
    assert.equal(await page.evaluate(() => TabletopCustomSpells.openEditor()), false);
    assert.equal(await page.evaluate(async () => (await UserContent.removeSpell("custom-spell-tt")).ok), false);
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !autosaveSuspended && window.UserContent);
    assert.equal(await page.evaluate(() => UserContent.getSpells().length), legacySpells.length + 1, "share mode never touches the local library");
    assert.deepEqual(errors, []);
    console.log("Custom spell preparation: local move (fail/succeed/redo), conversion table, picker and limits, legacy extras, manual mode, wizard book, Magic Initiate free use, PDF, JSON and share passed.");
  } finally { await context.close(); }
}

async function main() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = path.resolve(__dirname, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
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
    const restoreUrl = new URL(`http://127.0.0.1:${server.address().port}/index.html`);
    restoreUrl.searchParams.set("analytics", "owner");
    await verifyCustomSpellPreparation(browser, restoreUrl.href);
    await verifyMissingCustomSpellChoices(browser, restoreUrl.href);
    await verifyMigrationRules(browser, restoreUrl.href);
    await verifyManualSourceIsolation(browser, restoreUrl.href);
    await verifySynchronousRestore(browser, restoreUrl.href);
    await verifyPreparedAbilityGate(browser, restoreUrl.href);
    await verifyMulticlassSpellcasting(browser, restoreUrl.href);
    await verifyFamiliarReferences(browser, restoreUrl.href);
    await verifyReferenceOnlyPreparation(browser, restoreUrl.href);
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
    await disableClassPrompts(page);
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("spellbook-test-seeded")) {
        localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
        sessionStorage.setItem("spellbook-test-seeded", "true");
      }
    });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(page, `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`);
    await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries);
    await verifyWizardSpellbookWrite(page);
    await verifySpellOverview(browser, restoreUrl.href);
    await verifyClearPreparedSpells(page);
    await verifySpellManagement(page);
    await verifyAutomaticSourceCleanup(page);
    await verifyWizardSpellChoices(page);
    await verifyHighLevelPactAndDraconicSpells(page);
    await verifyWarlockContactPatron(page);
    await verifyUnavailableSpellRows(page);
    await verifyPreparedPicker(page);
    await verifyPreparedRingRange(page);
    await verifyClassOptionCantrips(page);
    await verifyLevelUpCantripChoice(page);
    await verifyWizardBookPicker(page);
    await verifyManualSpellbook(page);
    await verifySeparateModeBooks(page);
    await verifyWizardRitualGroup(page);
    await verifyLevelChangesAndMigration(page, restoreUrl.href);
    await gotoWorkspaceSheet(page, restoreUrl.href);
    await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries);
    await page.evaluate(() => {
      document.getElementById("legal-modal")?.style.setProperty("display", "none");
      window.onboardingTour?.finish?.();
      applyStateObject({ class: "ranger", level: "8", background: "soldier", race: "human", "spellcasting-ability": "wis",
        __spellManagement: { version: 2, manual: false, entries: [] } });
      showTab("spells", document.getElementById("spells-tab-button"));
    });
    await page.locator("#spell-prepare").click();
    assert.match(await pickerDialog(page).locator(".spell-prepared-draft-counts").innerText(), /^戲法 0／0｜一至二環 0／\d+$/u);
    const rangerRings = pickerDialog(page).getByRole("combobox", { name: "篩選環階" });
    assert.deepEqual(await rangerRings.locator("option").evaluateAll(options => options.map(option => option.value)), ["", "1", "2"],
      "automatic ranger lists neither cantrips nor rings above its highest slot");
    await page.keyboard.press("Escape");
    await pickerDialog(page).waitFor({ state: "detached" });
    await gotoWorkspaceSheet(page, restoreUrl.href);
    await page.waitForFunction(() => window.Spellbook && window.SpellManagement?.getEntries);
    await page.evaluate(() => {
      document.getElementById("legal-modal")?.style.setProperty("display", "none");
      window.onboardingTour?.finish?.();
      applyStateObject({ class: "wizard", level: "1", background: "soldier", race: "human", "spellcasting-ability": "int",
        __spellManagement: { version: 2, manual: false, entries: [{ spellId: "mage-armor", spellClass: "wizard", level: 1 }] },
        __wizardSpellbook: { version: 1, spellIds: ["detect-magic", "mage-armor", "sleep"] } });
      showTab("spells", document.getElementById("spells-tab-button"));
    });
    assert.equal(await page.locator("#spellbook-card").isVisible(), true);
    assert.equal(await page.locator("#spellbook-list .spellbook-ring").count(), 1);
    assert.equal(await page.locator("#spellbook-list .is-prepared").count(), 1);
    assert.equal(await page.locator("#spell-prepared-counts").count(), 0);
    const cardCount = page.locator("#spellbook-prepared-count"), cardClear = page.locator("#spellbook-clear-prepared");
    assert.equal(await cardCount.innerText(), "一環 1／4", "the spellbook card shows the 1st-4th preparation count");
    assert.equal(await page.locator("#spellbook-prepared-warning").isVisible(), false);
    assert.equal(await cardClear.isEnabled(), true);
    const clearDecision = page.getByRole("alertdialog", { name: "清空準備？", exact: true });
    await cardClear.click();
    assert.match(await clearDecision.innerText(), /將取消 1 個一環已準備法術，法術書內容不變。/u);
    await clearDecision.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await page.locator("#spellbook-list .is-prepared").count(), 1, "canceling the card clear keeps preparation");
    await cardClear.click();
    await clearDecision.getByRole("button", { name: "清空準備", exact: true }).click();
    assert.equal(await page.locator("#spellbook-list .is-prepared").count(), 0, "the card clear applies immediately");
    assert.equal(await cardCount.innerText(), "一環 0／4");
    assert.equal(await cardClear.isDisabled(), true, "nothing left to clear");
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ["detect-magic", "mage-armor", "sleep"], "clearing never edits the book");
    await page.evaluate(() => SpellManagement.setPlayerEntries([{ spellId: "mage-armor", spellClass: "wizard", level: 1 }]));
    assert.equal(await cardCount.innerText(), "一環 1／4");
    await page.locator("#spell-prepare").click();
    assert.equal(await pickerDialog(page).locator(".spell-prepared-draft-counts").innerText(), "戲法 0／3｜一環 1／4");
    assert.match(await pickerDialog(page).locator(".spell-picker-count").innerText(), /^\d+ 個法術，已顯示 \d+ 個 \| 戲法 0 \| 1環 1 \|$/u);
    const ringFilter = pickerDialog(page).getByRole("combobox", { name: "篩選環階" });
    assert.deepEqual(await ringFilter.locator("option").evaluateAll(options => options.map(option => option.value)), ["", "0", "1"]);
    await page.keyboard.press("Escape");
    await page.locator('#spellbook-list [data-spell-id="detect-magic"]').click();
    await page.locator(".quick-build-spell-prepare-confirm").click();
    assert.equal(await page.locator('#spellbook-list [data-spell-id="detect-magic"].is-prepared').count(), 1);
    await page.locator('#spellbook-list [data-spell-id="detect-magic"]').click();
    assert.equal(await page.locator(".quick-build-spell-prepare-confirm").innerText(), "取消準備");
    await page.locator(".quick-build-spell-prepare-confirm").click();
    assert.equal(await page.locator('#spellbook-list [data-spell-id="detect-magic"].is-prepared').count(), 0);
    assert.equal(await page.evaluate(() => Spellbook.getState().spellIds.includes("detect-magic")), true);

    const casting = await page.evaluate(() => {
      const entry = Spellbook.getRitualEntries()[0];
      const before = JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups());
      const methods = TabletopMode.getSpellCastOptions(entry).methods.map(method => method.id);
      const slot = TabletopMode.commitSpellCastResource(entry, { method: "slot", slotLevel: 1 });
      const ritual = TabletopMode.commitSpellCastResource(entry, { method: "ritual" });
      const after = JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups());
      return { id: entry.spellId, methods, slot: slot.ok, ritual: ritual.ok, unchanged: before === after,
        tabletop: TabletopSpells.getSelectedSpellEntries().filter(item => item.spellSource === "wizard-spellbook").map(item => item.spellId) };
    });
    assert.deepEqual(casting, { id: "detect-magic", methods: ["ritual"], slot: false, ritual: true, unchanged: true, tabletop: ["detect-magic"] });

    await page.locator("#spellbook-manage").click();
    assert.equal(await page.locator("#spellbook-card").getAttribute("open"), "");
    await page.locator('.spellbook-options input[value="sleep"]').uncheck();
    await page.locator('.app-dialog__button--secondary').click();
    assert.equal(await page.evaluate(() => Spellbook.getState().spellIds.includes("sleep")), true);
    await page.locator("#spellbook-manage").click();
    await page.locator('.spellbook-options input[value="sleep"]').uncheck();
    await page.locator('.spellbook-options input[value="shield"]').check();
    await page.locator('.app-dialog__button--primary').click();
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), ["detect-magic", "mage-armor", "shield"]);
    // Preparation can select a class spell without writing it into the book.
    assert.equal(await page.evaluate(() => {
      return SpellManagement.addPlayerSpell("sleep", { spellClass: "wizard" }) && !Spellbook.getState().spellIds.includes("sleep");
    }), true);

    await page.addScriptTag({ url: "/pdf-field-map.js" });
    assert.equal(await page.evaluate(() => {
      const state = collectStateObject();
      const payload = buildPdfFieldPayload(state);
      return Object.values(payload).some(value => String(value).includes("法術書：") && String(value).includes("偵測魔法"));
    }), true);
    assert.equal(await page.evaluate(async () => {
      const sheetUrl = location.href;
      const original = Spellbook.getState();
      const state = JSON.parse(JSON.stringify(collectStateObject()));
      Spellbook.setState({ spellIds: [] }); applyStateObject(state);
      if (JSON.stringify(original) !== JSON.stringify(Spellbook.getState())) return false;
      const share = collectShareState();
      const hash = await encodeStateToHash(share);
      history.replaceState(null, "", hash);
      const decoded = await decodeStateFromHash();
      applyStateObject(decoded.data);
      history.replaceState(null, "", sheetUrl);
      await saveAllFields();
      return JSON.stringify(original) === JSON.stringify(Spellbook.getState());
    }), true);
    await gotoWorkspaceSheet(page, restoreUrl.href);
    await page.waitForFunction(() => window.Spellbook?.getState().spellIds.includes("shield"));

    await page.evaluate(() => SpellManagement.setManual(true, { confirm: false }));
    const wizard = await importQuickBuild(page, { class: "wizard", background: "soldier", race: "human" });
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), false, "quick build forces automatic spell management");
    assert.equal(wizard.spellbookSpells.length, 6);
    assert.equal(wizard.preparedSpells.length, 4);
    assert.deepEqual(await page.evaluate(() => Spellbook.getState().spellIds), wizard.spellbookSpells);
    assert.equal(await page.evaluate(() => Spellbook.getRitualEntries().some(entry => entry.spellId === "detect-magic")), true);
    assert.equal(await page.locator("#spell-notes").inputValue(), "");
    await page.addScriptTag({ url: "/pdf-field-map.js" });
    assert.equal(await page.evaluate(() => {
      const state = collectStateObject({includeDerivedSpellRows: true});
      const original = JSON.stringify(state);
      return ["editable", "compact"].every(outputMode => {
        const options = {outputMode, includeSpellbook: true};
        const first = buildPdfFieldPayload(state, options).extra1;
        const second = buildPdfFieldPayload(state, options).extra1;
        return (first.match(/法術書：/g) || []).length === 1
          && state.__wizardSpellbook.spellIds.every(id => first.replace(/\n/g, "").split(SpellCatalog.getSpell(id).nameZh).length - 1 === 1)
          && first === second && JSON.stringify(state) === original;
      });
    }), true, "quick-build book is emitted once; repeated exports do not append duplicate notes");

    await page.evaluate(() => {
      document.getElementById("legal-modal")?.style.setProperty("display", "none");
      showTab("spells", document.getElementById("spells-tab-button"));
    });
    for (const width of [1100, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator("#spellbook-manage").click();
      assert.equal(await page.evaluate(() => {
        const surface = document.querySelector('.app-dialog__surface');
        return surface.scrollWidth <= surface.clientWidth + 1 && surface.getBoundingClientRect().right <= innerWidth;
      }), true, `manager fits ${width}px`);
      if (process.env.DND_SPELLBOOK_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.DND_SPELLBOOK_SCREENSHOTS, `spellbook-manager-${width}.png`) });
      await page.locator('.app-dialog__button--secondary').click();
      if (process.env.DND_SPELLBOOK_SCREENSHOTS) await page.locator("#spellbook-card").screenshot({ path: path.join(process.env.DND_SPELLBOOK_SCREENSHOTS, `spellbook-card-${width}.png`) });
    }

    const warlock = await importQuickBuild(page, {
      class: "warlock", background: "soldier", race: "human",
      levelOne: { tome: { cantrips: ["light", "mage-hand", "guidance"], rituals: ["detect-magic", "identify"] } }
    });
    assert.equal(warlock.tome.cantrips.length, 3);
    assert.equal(await page.locator("#spellbook-list .spellbook-spell").count(), 5);
    assert.equal(await page.locator("#spellbook-list .is-prepared").count(), 5);
    assert.equal(await page.evaluate(() => Spellbook.getState().spellIds.length), 0, "new character import clears prior book");
    assert.deepEqual(await page.evaluate(() => {
      const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellSource === "pact-tome" && item.spell.level === 1);
      return { cls: entry.spellClass, methods: TabletopMode.getSpellCastOptions(entry).methods.map(method => method.id) };
    }), { cls: "warlock", methods: ["ritual", "slot"] });
    await page.locator('#spellbook-list [data-spell-id="detect-magic"]').click();
    assert.equal(await page.locator('.quick-build-spell-prepare').isVisible(), false);
    await page.locator('.app-dialog[data-variant="spell-readonly"]').getByRole("button", { name: "關閉", exact: true }).click();
    await page.locator("#spellbook-manage").click();
    await page.locator('.spellbook-tome-field select').first().selectOption("");
    assert.equal(await page.locator('.app-dialog__button--primary').isDisabled(), true);
    await page.locator('.app-dialog__button--secondary').click();
    assert.equal(await page.locator("#spellbook-list .spellbook-spell").count(), 5);
    await page.locator("#spellbook-manage").click();
    await page.locator('.spellbook-tome-field select').first().selectOption("mending");
    await page.locator('.app-dialog__button--primary').click();
    assert.equal(await page.locator('#spellbook-list [data-spell-id="mending"]').count(), 1);
    assert.equal(await page.evaluate(() => {
      const state = JSON.parse(JSON.stringify(collectStateObject()));
      setPactTomeSpellSelection({cantrips: [], rituals: []});
      applyStateObject(state);
      const checkbox = document.querySelector('#eldritch-invocations-output input[data-invocation-name="書之魔契"]');
      checkbox.checked = false; checkbox.dispatchEvent(new Event("change", {bubbles: true}));
      const hidden = document.getElementById("spellbook-card").hidden;
      checkbox.checked = true; checkbox.dispatchEvent(new Event("change", {bubbles: true}));
      return hidden && !document.getElementById("spellbook-card").hidden
        && getPactTomeSpellSelection().cantrips[0] === "mending";
    }), true, "tome edits survive JSON and invocation toggles");

    assert.equal(await page.evaluate(() => {
      for (const classId of ["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"]) {
        const root = document.createElement("div"); root.innerHTML = classFeatures[classId];
        const table = Array.from(root.querySelectorAll("table")).find(table => Array.from(table.querySelectorAll("th")).some(th => th.textContent.trim() === "準備法術"));
        const index = Array.from(table.querySelectorAll("th")).findIndex(th => th.textContent.trim() === "準備法術");
        for (const row of table.querySelectorAll("tbody tr")) {
          const cells = row.querySelectorAll("td");
          if (cells.length && getPreparedSpellLimit(classId, Number(cells[0].textContent)) !== Number(cells[index].textContent)) return false;
        }
      }
      const legacy = {class: "wizard", level: "1", background: "soldier", race: "human",
        __spellManagement: { version: 2, manual: false, entries: [{ spellId: "mage-armor", spellClass: "wizard", level: 1 }] } };
      applyStateObject(legacy);
      if (Spellbook.getState().spellIds.join() !== "mage-armor") return false;
      applyStateObject({...legacy, __wizardSpellbook: {version: 1, spellIds: []}});
      return Spellbook.getState().spellIds.length === 0;
    }), true, "prepared limits match source tables; legacy and explicit empty books differ");
    await page.evaluate(() => {
      document.getElementById("spell-notes").value = "法術書（一環）：偵測魔法（儀式）、法師護甲\n玩家自訂筆記";
      showTab("spells", document.getElementById("spells-tab-button"));
    });
    await page.locator("#spellbook-manage").click();
    await page.getByRole("button", {name: "勾選舊筆記法術"}).click();
    await page.locator('.app-dialog__button--primary').click();
    assert.equal(await page.evaluate(() => {
      const entry = Spellbook.getRitualEntries()[0];
      const note = document.getElementById("spell-notes").value;
      Spellbook.setState({spellIds: []});
      return note.endsWith("玩家自訂筆記") && !TabletopMode.commitSpellCastResource(entry, {method: "ritual"}).ok;
    }), true, "legacy notes stay intact; removed book spells cannot cast from stale entries");
    await verifyPdfSpellbookOptions(page);
    await verifyLegacyPersistenceEdges(page, restoreUrl.href);
    assert.deepEqual(errors, [], "browser runtime errors");
    console.log("Spellbook: preparation, ritual-only casting, management, quick-build wizard/tome imports, PDF data, JSON/share/autosave and responsive UI passed.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
