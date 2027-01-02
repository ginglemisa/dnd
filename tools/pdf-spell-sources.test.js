"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { serve } = require("./performance/server");

async function openSheet(t, pack) {
  const site = await serve();
  t.after(() => site.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  if (pack) await page.route("**/class-content.private.generated.js", route =>
    route.fulfill({ contentType: "application/javascript", body: pack }));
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

test("單一非職業施法來源共用主欄，數值不同或兼職才需要總覽", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(async () => {
    await loadScriptOnce("pdf-field-map.js");
    const state = { class: "fighter", level: "5", race: "tiefling", "tiefling-legacy": "infernal",
      "spellcasting-ability": "wis", "spell-adjustment": "+3", "spell-save-dc": "14", "spell-attack-bonus": "+6",
      wis: "16", int: "18", cha: "12" };
    applyStateObject(state);
    const lineage = { spellId: "fire-bolt", spellSource: "race", castAbility: "wis" };
    const feature = { spellId: "minor-illusion", spellSource: "subclass", spellClass: "fighter", castAbility: "wis" };
    const feat = { spellId: "sacred-flame", spellSource: "magic-initiate", spellClass: "cleric", castAbility: "cha" };
    const other = { racial: true, ability: "int", modifier: "+4", saveDc: "15", attack: "+7" };
    function check(entries, spellCastingRows = [], extra = {}) {
      return ["official", "third-party"].map(sheetTemplate => {
        const details = {};
        const p = buildPdfFieldPayload({ ...state, ...extra, __spellManagement: { version: 2, manual: false, entries } },
          { sheetTemplate, landscapeDetails: details, spellCastingRows });
        const main = sheetTemplate === "official" ? [p.cast_atri, p.cast_m, p.cast_dc, p.cast_hit]
          : [p.spell_cast_attri1, p.spell_cast_Mod1, p.spell_cast_DC1, p.spell_cast_toHit1];
        return [main, details.hasOverview, details.casters.map(r => r.ability)];
      });
    }
    return {
      shared: check([lineage, feature]),
      feature: check([feat, { ...lineage, castAbility: "int" }, feature], [other]),
      race: check([feat, { ...lineage, castAbility: "int" }], [other]),
      feat: check([feat]),
      differentHit: check([feature], [{ ...other, ability: "wis", modifier: "+3", saveDc: "14" }]),
      multiclass: check([lineage], [{ ...other, racial: false, classId: "wizard" }],
        { __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 1 }] } })
    };
  });
  const wis = ["感知", "+3", "14", "+6"], int = ["智力", "+4", "15", "+7"];
  for (const value of cases.shared) assert.deepEqual(value, [wis, false, ["感知"]]);
  for (const value of cases.feature) assert.deepEqual(value, [wis, true, ["感知", "智力", "魅力"]]);
  for (const value of cases.race) assert.deepEqual(value, [int, true, ["智力", "魅力"]]);
  for (const value of cases.feat) assert.deepEqual(value, [["魅力", "+1", "12", "+4"], false, ["魅力"]]);
  for (const value of cases.differentHit) assert.deepEqual(value, [wis, true, ["感知", "感知"]]);
  for (const value of cases.multiclass) assert.deepEqual(value, [int, true, ["智力", "感知"]]);
});

test("擴充戲法由目錄取得傷害、條件與備註，兩版皆依總等級及來源結算", async t => {
  const { renderPrivateSpells } = require("./spell-content/site-data");
  const spell = { source: "private", level: 0, school: "evocation", classes: ["cleric"], castingTime: ["action"],
    range: { feet: 45 }, components: ["V"], duration: "instantaneous" };
  const roll = { kind: "damage", formula: "1d4", cantripAt11: "3d4", damageType: "cold" };
  const check = { ...roll, save: "dex", onSuccess: "none" };
  const pack = new Map([
    ["test-ice", { ...spell, id: "test-ice", name: "測試冰槌", nameEn: "Test Ice",
      site: { body: "測試", pdfAttackNote: "移動受限", outcomes: [{ ...roll, attack: "spell", attackMode: "melee" }] } }],
    ["test-frost", { ...spell, id: "test-frost", name: "測試霜痕", nameEn: "Test Frost", save: "dex",
      site: { body: "測試", outcomes: [{ ...check, targetHealth: "full" }, { ...check, targetHealth: "injured", cantripAt11: "3d10" }] } }]
  ]);
  const page = await openSheet(t, renderPrivateSpells(pack));
  const results = await page.evaluate(async () => {
    await loadScriptOnce("pdf-field-map.js");
    const state = { class: "cleric", level: "7", wis: "16", "spellcasting-ability": "wis",
      "spell-attack-bonus": "+7", "spell-save-dc": "15", "cleric-blessed-strikes-potent-spellcasting": true,
      __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 4 }] },
      __spellManagement: { version: 2, manual: false, entries: ["test-ice", "test-frost", "guidance"].map(spellId =>
        ({ spellId, spellClass: "cleric", spellSource: "class" })) } };
    return ["official", "third-party"].map(sheetTemplate => {
      const p = buildPdfFieldPayload(state, { sheetTemplate, landscapeDetails: {} });
      return sheetTemplate === "official"
        ? [p["attack-wp-name1"], p.tohit1, p["dmg-type1"], p.note1, p.tohit2, p["dmg-type2"], p.note2, p["spn-1"]]
        : [p["attack-weap-name-1"], p.toHit1, p.dmg_type_1, p["wp-note-1"], p.toHit2, p.dmg_type_2, p["wp-note-2"], p["sp-name-1"]];
    });
  });
  for (const [name, hit, damage, note, save, full, condition, next] of results) {
    assert.deepEqual([name, hit, damage, save, full, next], ["測試冰槌", "+7", "3d4+3 冷凍", "DC15", "3d4+3 冷凍", "神導術"]);
    assert.equal(note, "45呎近戰 移動受限");
    assert.equal(condition, "45呎敏豁 未滿血3d10+3");
  }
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
    const grantHits = sheets(granted).map(s => s.attacks.map(row => [row[1], row[3]]));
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
    assert.equal(attacks[0][3], "提夫林 | 120呎");
    assert.match(attacks[1][3], /書之魔契/);
    assert.equal(attacks[2][3], "60呎/敏捷豁免", "只有一個來源時不重複寫來源");
  }
  for (const hits of cases.grantHits) assert.deepEqual(hits,
    [["+4", "契術師 魅力 | 120呎"], ["+7", "契術師 智力 | 120呎"], ["+6", "契術師 感知 | 120呎"]],
    "契術師預設、指定智力、指定感知");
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
    assert.match(spells.find(([name]) => name === "燃燒之手")[1], /^魔法學徒 \| /);
    assert.match(spells.find(([name]) => name === "命令術")[1], /^魔法學徒 \| /);
  }
  for (const { feats } of cases.stale) assert.doesNotMatch(feats[0], /施法屬性/);
});

test("兩版主表、續表使用相同來源簡稱，橫式摘要和子職欄的短名不影響詳頁", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(async () => {
    await loadScriptOnce("pdf-field-map.js");
    const sub = classRules.warlock.subclasses[0];
    sub.pdfName = "紙本簡稱";
    sub.features[0].pdfHeading = "短標題";
    const sources = [
      { spellSource: "magic-initiate", spellClass: "cleric" },
      { spellSource: "race", sourceLabel: "來源：提夫林（血統）" },
      { spellSource: "subclass", spellClass: "warlock", sourceLabel: "來源：" + sub.name },
      { spellSource: "granted", sourceLabel: "來源：自訂（保留括號）" }
    ];
    const group = ids => ids.map((spellId, i) => ({ spellId, ...sources[i] }));
    const entries = [...group(["guidance", "light", "mage-hand", "message"]),
      ...Array.from({ length: 26 }, () => ({ spellId: "resistance" })),
      ...group(["mending", "thaumaturgy", "minor-illusion", "prestidigitation"])];
    const state = { class: "warlock", level: "5", race: "tiefling", subclass: sub.id,
      __spellManagement: { version: 2, manual: true, entries } };
    const original = JSON.stringify(entries);
    return ["official", "third-party"].flatMap(sheetTemplate => ["editable", "compact"].map(outputMode => {
      const details = {};
      const p = buildPdfFieldPayload(state, { sheetTemplate, outputMode, landscapeDetails: details });
      const official = sheetTemplate === "official";
      return {
        official, name: official ? p.sub : p.Class1, full: details.classes[0].subclass, expected: sub.name,
        summary: details.classSummary.join("\n"), sections: JSON.stringify(details.sections),
        primary: [1, 2, 3, 4].map(n => (official ? p["spnt-" + n] : p["note" + n]).split(" | ")[0]),
        continuation: details.spells.slice(-4).map((row, i) => row["sp-source-" + (31 + i)]),
        unchanged: JSON.stringify(entries) === original
      };
    }));
  });
  for (const item of cases) {
    assert.equal(item.name, "紙本簡稱");
    assert.equal(item.full, item.expected);
    assert.equal(item.summary.includes("等級 3：短標題"), !item.official);
    assert.doesNotMatch(item.sections, /短標題|紙本簡稱/);
    assert.deepEqual(item.primary, ["魔法學徒", "提夫林", "紙本簡稱", "自訂（保留括號）"]);
    assert.deepEqual(item.continuation, item.primary);
    assert.ok(item.unchanged);
  }
});

test("同一戲法分在攻擊列與法術表時仍能區分來源，同名同屬性的來源也可區分", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(async () => {
    await loadScriptOnce("pdf-field-map.js");
    const fillers = ["acid-splash", "sacred-flame", "vicious-mockery", "produce-flame", "starry-wisp", "chill-touch"];
    return ["official", "third-party"].map(sheetTemplate => {
      const official = sheetTemplate === "official";
      const entries = [
        { spellId: "fire-bolt", spellSource: "magic-initiate", spellClass: "wizard" },
        ...fillers.slice(0, official ? 5 : 6).map(spellId => ({ spellId })),
        { spellId: "fire-bolt", spellSource: "class", spellClass: "sorcerer" },
        ...["cleric", "wizard"].map(spellClass => ({ spellId: "light", spellSource: "magic-initiate", spellClass, castAbility: "wis" }))
      ];
      const p = buildPdfFieldPayload({ class: "sorcerer", level: "11",
        __spellManagement: { version: 2, manual: true, entries } }, { sheetTemplate, landscapeDetails: {} });
      return {
        first: official ? p.note1 : p["wp-note-1"],
        rest: [1, 2, 3].map(i => (official ? p["spnt-" + i] : p["note" + i]).split(" | ")[0])
      };
    });
  });
  for (const { first, rest } of cases) {
    assert.equal(first, "魔法學徒 | 120呎");
    assert.equal(rest[0], "術士");
    assert.ok(rest.slice(1).every(source => source.startsWith("魔法學徒 感知")));
    assert.notEqual(rest[1], rest[2]);
  }
});
