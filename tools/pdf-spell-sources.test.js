"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { serve } = require("./performance/server");

async function openSheet(t) {
  const site = await serve();
  t.after(() => site.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, site.url);
  return page;
}

test("PDF 預檢只要求用得到的施法屬性，並指向漏選的職業", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(() => {
    const caster = (classId, ability) => ({ classId, level: 1, options: { values: { "mc-spellcasting-ability": ability } } });
    function check(classes, data = {}) {
      applyStateObject({ class: "fighter", level: "1", background: "soldier", race: "dwarf", "spellcasting-ability": "",
        __multiclass: { enabled: true, classes }, __spellManagement: { version: 2, manual: false, entries: [] }, ...data });
      const reminders = buildPdfPrecheckMessages().filter(item => item.tab === "spells");
      return reminders.map(item => item.selector);
    }
    const cleric = caster("cleric", "wis");
    return {
      onlySecondary: check([cleric]),
      missingSecondary: check([cleric, caster("wizard", "")]),
      missingPrimary: check([caster("wizard", "int")], { class: "cleric" }),
      otherSource: check([cleric], { race: "elf", "elf-lineage": "drow" })
    };
  });
  assert.deepEqual(cases.onlySecondary, ["#spell-prepared-summary"], "戰士兼牧師只缺法術，不要求隱藏的主欄");
  assert.deepEqual(cases.missingSecondary, ["#spellcasting-ability-mc-wizard", "#spell-prepared-summary"]);
  assert.ok(cases.missingPrimary.includes("#spellcasting-ability"), "兼職已選仍須檢查會施法的主職");
  assert.ok(cases.otherSource.includes("#spellcasting-ability"), "種族法術仍使用其他來源欄");
});

test("直橫式 PDF 的戲法來源、魔法學徒施法屬性與單次傷害加值", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(async () => {
    await loadScriptOnce("pdf-field-map.js");
    const base = { class: "wizard", level: "4", race: "human", background: "soldier", int: "18", wis: "16", cha: "12",
      "spellcasting-ability": "int", "auto-calculate-key-stats-toggle": true, "manual-feat-management": false,
      __spellManagement: { version: 2, manual: false, entries: [] } };
    const collect = () => collectStateObject({ includeDerivedSpellRows: true });
    function sheets(state = collect()) {
      return ["official", "third-party"].map(sheetTemplate => {
        const details = {};
        const p = buildPdfFieldPayload(state, { sheetTemplate, landscapeDetails: details, spellCastingRows: getPdfSpellCastingRows() });
        const official = sheetTemplate === "official";
        return {
          main: official ? p.cast_hit : p.spell_cast_toHit1,
          attacks: [1, 2, 3].map(i => official
            ? [p["attack-wp-name"+i], p["tohit"+i], p["dmg-type"+i], p["note"+i]]
            : [p["attack-weap-name-"+i], p["toHit"+i], p["dmg_type_"+i], p["wp-note-"+i]]),
          spells: [1, 2, 3, 4].map(i => official ? [p["spn-"+i], p["spnt-"+i]] : [p["sp-name-"+i], p["note"+i]]),
          casters: details.casters.map(row => [row.name, row.ability, row.saveDc]),
          feats: details.sections.find(s => s.kind === "feats")?.items.map(item => item.text.split("\n")[0])
        };
      });
    }
    // 同一個火焰箭來自兩處，法師主欄、種族與契術師各用不同屬性。
    const index = classRules.warlock.appendix.find(item => item.kind === "invocations").parts
      .findIndex(item => item.id === "warlock-pact-of-the-tome");
    applyStateObject({ ...base, race: "tiefling", "tiefling-legacy": "infernal", "race-tiefling-spellcasting-ability": "wis",
      __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 3, subclassId: "", options: { values: {
        "mc-spellcasting-ability": "cha", ["eldritch-invocation-"+index+"-1"]: true, "pact-tome-invocation": true
      } } }] }, __pactTomeInvocationSelected: true,
      __pactTomeSpellSelection: { cantrips: ["fire-bolt", "sacred-flame", "guidance"], rituals: ["identify", "detect-magic"] } });
    const tome = sheets();
    // 兼職的自訂子職若指定使用和主欄相同的屬性，getEntryCastNumbers 會回傳 null。
    const granted = collect();
    granted.__spellManagement.entries = ["", "int", "wis"].map((castAbility, i) => ({
      spellId: "fire-bolt", level: 0, spellClass: "warlock", spellSource: "granted", sourceKey: "user-sc-magic001-f"+(i+1), castAbility
    }));
    const grantHits = sheets(granted).map(s => s.attacks.map(row => row[1]));
    function damage(state, ids) {
      applyStateObject({ ...base, level: "11", ...state });
      for (const id of ids) SpellManagement.addPlayerSpell(id, { spellClass: state.class });
      const bolt = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === "fire-bolt");
      const rolls = TabletopSpells.logic.buildRollEntries(bolt, { method: "cantrip", effectiveLevel: 0 });
      return { sheets: sheets(), damage: rolls.at(-1).expression };
    }
    const evoke = damage({ class: "wizard", subclass: "evoker" }, ["fire-bolt", "chill-touch"]);
    const affinity = damage({ class: "sorcerer", subclass: "draconic", "spellcasting-ability": "cha",
      "sorcerer-elemental-affinity-damage-type": "fire" }, ["fire-bolt", "ray-of-frost", "sorcerous-burst"]);
    applyStateObject({ ...base, background: "sage", "derived-feat-background": "魔法學徒",
      "derived-feat-background-magic-initiate-class": "wizard", "derived-feat-background-user-pick-spellAbility-1": "cha" });
    const auto = sheets();
    applyStateObject({ ...base, "manual-feat-management": true, __managedFeatRows: [
      { value: "魔法學徒", magic: { class: "wizard", cantrip1: "fire-bolt", cantrip2: "light", level1: "burning-hands" },
        userPicks: { spellAbility: ["cha"] } },
      { value: "魔法學徒", magic: { class: "cleric", cantrip1: "sacred-flame", cantrip2: "guidance", level1: "command" },
        userPicks: { spellAbility: ["wis"] } }
    ] });
    const manual = sheets();
    const stale = collect();
    stale.__managedFeatRows[0].userPicks.spellAbility = ["str"];
    return { tome, grantHits, evoke, affinity, auto, manual, stale: sheets(stale) };
  });
  for (const { main, attacks } of cases.tome) {
    assert.equal(main, "+7");
    assert.deepEqual(attacks.map(row => row.slice(0, 2)), [["火焰箭", "+6"], ["火焰箭", "+4"], ["聖火術", "DC12"]]);
    assert.match(attacks[0][3], /提夫林/);
    assert.match(attacks[1][3], /書之魔契/);
  }
  for (const hits of cases.grantHits) assert.deepEqual(hits, ["+4", "+7", "+6"], "契術師預設、指定智力、指定感知");
  assert.equal(cases.evoke.damage, "3d10+4");
  assert.equal(cases.affinity.damage, "3d10+1");
  for (const { attacks } of cases.evoke.sheets) {
    assert.equal(attacks[0][2], "3d10 火焰");
    assert.match(attacks[0][3], /強效塑能.*一次.*\+4/);
    assert.doesNotMatch(attacks[1][3], /強效塑能/);
  }
  for (const { attacks } of cases.affinity.sheets) {
    assert.equal(attacks[0][2], "3d10 火焰");
    assert.match(attacks[0][3], /元素親和.*一次傷害.*\+1/);
    assert.doesNotMatch(attacks[1][3], /元素親和/);
    assert.match(attacks[2][3], /一次火焰傷害.*\+1/, "自選類型的術法衝擊也標明火焰條件");
  }
  for (const { feats } of cases.auto) assert.match(feats[0], /法師表.*施法屬性：魅力/);
  for (const { casters, feats, spells } of cases.manual) {
    assert.deepEqual(casters.slice(1), [["魔法學徒（法師）", "魅力", "11"], ["魔法學徒（牧師）", "感知", "13"]]);
    assert.match(feats[0], /法師表.*施法屬性：魅力.*燃燒之手/);
    assert.match(feats[1], /牧師表.*施法屬性：感知.*命令術/);
    assert.match(spells.find(([name]) => name === "燃燒之手")[1], /魔法學徒（法師）/);
    assert.match(spells.find(([name]) => name === "命令術")[1], /魔法學徒（牧師）/);
  }
  for (const { feats } of cases.stale) assert.doesNotMatch(feats[0], /施法屬性/);
});
