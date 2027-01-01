"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { serve } = require("./performance/server");

test("直式與橫式 PDF 的種族與專長詳頁依來源逐格讀取已選值", async t => {
  const site = await serve();
  t.after(() => site.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, site.url);
  const data = await page.evaluate(async () => {
    await loadScriptOnce("pdf-field-map.js");
    const race = "user-race-pdfcase1", feat = "user-feat-pdfcase2", mode = "user-feat-pdfcase3";
    const optionSet = { mode: "single", changeOn: "never", itemSeq: 2, items: [
      { n: 1, name: "霜紋", text: "不畏寒風。", grants: { resistances: ["cold"] } },
      { n: 2, name: "焰紋", text: "不畏熱浪。", grants: { resistances: ["fire"] } }
    ] };
    const traits = Array.from({ length: 7 }, (_, i) => ({ n: i + 1, level: 1, name: "羽翼" + (i + 1), text: "順風而行。" }));
    traits[0].grants = { resistances: { choose: 1, from: ["acid", "cold"] } };
    traits.push({ n: 9, level: 1, name: "紋路", text: "選擇紋路。", optionSet });
    const library = await UserContent.mergeLibrary({ version: 1,
      races: [{ id: race, name: "羽族", creatureType: "人型生物", sizes: ["中型"], speed: 30, darkvision: 60, traitSeq: 9, traits }],
      feats: [
        { id: feat, type: "general", name: "守護印記", repeatable: true,
          spellSeq: 1, spells: [{ n: 1, pick: { ring: 0, classes: ["wizard"] }, use: "prepared" }],
          spellAbility: { kind: "choose", from: ["int", "cha"] },
          grants: { resistances: { choose: 1, from: ["cold", "fire"] } }, effects: [{ name: "抵擋", text: "選了{抗性}。" }] },
        { id: mode, type: "origin", name: "羽飾", effects: [{ name: "外觀", text: "選擇紋路。" }], optionSet }
      ] });
    if (!library.ok) throw new Error(JSON.stringify(library));
    const id = race + "-t9";
    const state = {
      class: "wizard", level: "8", race,
      __userContentPicks: { [id]: { options: [id + "-o1"] }, [race + "-t1"]: { resistances: ["cold"] } },
      "derived-feat-wizard-level-4": feat, "derived-feat-wizard-level-4-user-pick-resistances-1": "cold",
      "derived-feat-wizard-level-4-user-pick-spell1-1": "fire-bolt", "derived-feat-wizard-level-4-user-pick-spellAbility-1": "cha",
      "derived-feat-wizard-level-8": feat, "derived-feat-wizard-level-8-user-pick-resistances-1": "fire",
      "derived-feat-wizard-level-8-user-pick-spell1-1": "mage-hand", "derived-feat-wizard-level-8-user-pick-spellAbility-1": "int",
      "derived-feat-background": mode, "derived-feat-background-user-pick-mode-1": "o2"
    };
    const manual = { "manual-feat-management": true, "feat-0": feat, "feat-1": "", "feat-2": feat,
      __managedFeatRows: [{ value: feat, userPicks: { resistances: ["fire"] } }, {}, { value: feat, userPicks: { resistances: ["cold"] } }] };
    return ["official", "third-party"].map(sheetTemplate => {
      const read = character => {
        const details = {};
        buildPdfFieldPayload(character, { sheetTemplate, landscapeDetails: details });
        return Object.fromEntries(details.sections.map(s => [s.kind, s.items]));
      };
      const auto = read(state);
      return { trait: auto.race.at(-1), pick: auto.race.find(item => item.title === "羽翼1"), feats: auto.feats, manual: read(manual).feats,
        stale: read({ ...state, __userContentPicks: { [id]: { options: [id + "-o3"] } } }).race.at(-1) };
    });
  });
  const attacks = await page.evaluate(() => {
    const id = "user-feat-pdfcase2";
    applyStateObject({
      class: "ranger", level: "5", background: "criminal", race: "human", wis: "12", cha: "16", int: "14",
      "auto-calculate-key-stats-toggle": true, "spellcasting-ability": "wis", "feat-choice-ranger-level-4": id,
      "derived-feat-ranger-level-4": id, "derived-feat-ranger-level-4-user-pick-spell1-1": "fire-bolt",
      "derived-feat-ranger-level-4-user-pick-spellAbility-1": "cha",
      "derived-feat-ranger-level-4-user-pick-resistances-1": "cold"
    });
    const state = collectStateObject({ includeDerivedSpellRows: true });
    return ["official", "third-party"].map(sheetTemplate => {
      const details = {};
      const fields = buildPdfFieldPayload(state, { sheetTemplate, landscapeDetails: details, spellCastingRows: getPdfSpellCastingRows() });
      return [fields.cast_hit || fields.spell_cast_toHit1, fields.tohit1 || fields.toHit1,
        details.casters.map(row => [row.ability, row.attack])];
    });
  });
  for (const attack of attacks) {
    assert.deepEqual(attack, ["+4", "+6", [["感知", "+4"], ["魅力", "+6"]]], "主職與專長指定的施法屬性分開計算");
  }
  for (const { trait, pick, feats, manual, stale } of data) {
    assert.match(pick.text, /已選抗性：冷凍/u);
    assert.match(trait.text, /已選：霜紋\n不畏寒風。\n冷凍抗性/u);
    assert.doesNotMatch(trait.text, /焰紋|火焰/u);
    assert.doesNotMatch(stale.text, /已選|抗性/u);
    assert.match(feats[0].text, /已選：焰紋/u);
    assert.doesNotMatch(feats[0].text, /霜紋/u);
    assert.match(feats[1].text, /施法屬性：魅力.*火焰箭/u);
    assert.match(feats[2].text, /法師之手/u);
    assert.doesNotMatch(feats[2].text, /施法屬性/u, "隱藏但保留的施法屬性不列印");
    assert.deepEqual(feats.slice(1).map(item => item.text.split("\n").at(-1)), ["抵擋：選了冷凍。", "抵擋：選了火焰。"]);
    assert.deepEqual(manual.map(item => item.text.split("\n").at(-1)), ["抵擋：選了火焰。", "抵擋：選了冷凍。"]);
  }
});
