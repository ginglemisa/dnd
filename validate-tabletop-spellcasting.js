"use strict";

const assert = require("assert/strict");
const fs = require("fs");
const vm = require("vm");
const { referenceOnlySpellPatch } = require("./tools/regression-reference-only-spells");
const { verifyCastingInBrowser } = require("./tools/regression-casting-browser");
const tabletopScripts = [
  "tabletop-casting.js", "tabletop-resource-pools.js", "tabletop-rest.js", "tabletop-effects.js",
  "tabletop-display.js", "tabletop-condition-dialog.js", "tabletop-mode.js"
];

// 每份傳統 script 獨立執行、共用同一個全域環境，與網站相同。
function loadScripts(sandbox, ...files) {
  const context = vm.createContext(sandbox);
  for (const filename of files) vm.runInContext(fs.readFileSync(filename, "utf8"), context, { filename });
  return context;
}

function loadSpellCatalog(prepare) {
  const sandbox = loadScripts({}, "spell-content.generated.js");
  if (prepare) prepare(sandbox);
  return loadScripts(sandbox, "spell-list.js").SpellCatalog;
}

function sorted(values) {
  return [...values].sort((left, right) => left.localeCompare(right));
}

function assertSameValues(actual, expected, message) {
  assert.deepEqual(sorted(actual), sorted(expected), message);
}

function canParseDiceExpression(expression) {
  const compact = String(expression || "").replace(/\s+/g, "").toLowerCase();
  return /^\d+d(?:100|20|12|10|8|6|4)(?:[+-](?:\d+d(?:100|20|12|10|8|6|4)|\d+))*$/.test(compact);
}

// 法術資料來自 npm run build 產生的 spell-content.generated.js（spell-list.js 只建立索引與 API）。
const catalog = loadSpellCatalog();
{
  const { renderPrivateSpells, renderSpellSources } = require("./tools/spell-content/site-data");
  const id = "test-pack-ritual";
  const fixture = { id, name: "測試儀式", nameEn: "Test Ritual", source: "private", level: 1, school: "divination",
    classes: ["bard"], castingTime: ["action"], ritual: true, range: "self", components: ["V"],
    duration: "instantaneous", site: { body: "測試說明" } };
  const spells = new Map([[id, fixture]]);
  assert.throws(() => renderSpellSources(spells), /公開法術產物不可包含私人法術/);
  const loadPack = () => loadSpellCatalog(context => vm.runInContext(renderPrivateSpells(spells), context));
  assert.equal(loadPack().getPrivateReferences(id), undefined);
  fixture.reference = { body: "測試直譯" };
  assert.deepEqual(Object.keys(loadPack().getPrivateReferences(id)), ["reference"]);
  fixture.referenceEn = { body: "Test reference" };
  const local = loadPack();
  assert.equal(local.getPrivateReferences(id).reference.body, fixture.reference.body);
  assert.equal(local.getPrivateReferences(id).referenceEn.body, fixture.referenceEn.body);
  assert.equal(local.getPrivateReferences(id).referenceEn.header,
    "School: Divination\nCasting Time: Action or Ritual\nRange: Self\nComponents: V\nDuration: Instantaneous");
  assert.equal(local.hasSrdText(id), false);
  assert.equal(catalog.getPrivateReferences(id), undefined);
  assert.throws(() => renderSpellSources(spells), /公開法術產物不可包含私人法術/);
  assert.equal(catalog.getSpell(id), undefined);
  assert(local.getSpellIds("bard", 1).includes(id));
  assert(!local.getSpellIds("wizard", 1).includes(id));
  assert(local.isRitual(id));
  const sandbox = { SpellCatalog: local, document: { querySelector: () => null },
    window: { getSelectedSubclass: () => ({ name: "測試", features: [
      { level: 3, spells: [{ id, ritualOnly: true, castAbility: "wis" }] }
    ] }) } };
  loadScripts(sandbox, "spell-sources.js");
  assert.equal(sandbox.getSubclassSpellGrantSpecsFor("bard", 2).length, 0);
  const [spec] = sandbox.getSubclassSpellGrantSpecsFor("bard", 3);
  const entry = sandbox.spellEntryFromSourceSpec(spec);
  assert.equal(entry.castMode, "ritual-only");
  assert.equal(entry.castAbility, "wis");
  assert.equal(entry.ritualAllowed, true);
}
// 私人名稱與公開名稱共用 ID，不能增加法術、改變施法或擋住舊名稱。
{
  const path = require("node:path");
  const { loadSpells, loadPrivateSpellNames } = require("./tools/spell-content/load");
  const { renderPrivateSpells } = require("./tools/spell-content/site-data");
  const spells = loadSpells();
  const id = "true-strike";
  const publicSpell = catalog.getSpell(id);
  const title = { name: "測試具名真擊", nameEn: "Named Test Strike", formerNames: ["測試舊譯真擊"] };
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "spell-names-"));
  const file = path.join(dir, "names.yaml");
  const read = data => {
    fs.writeFileSync(file, JSON.stringify(data));
    return loadPrivateSpellNames(spells, file);
  };
  try {
    assert.deepEqual(loadPrivateSpellNames(spells, file), {});
    const source = renderPrivateSpells(spells, read({ [id]: title }));
    const local = loadSpellCatalog(context => vm.runInContext(source, context));
    assert.equal(local.getDisplayName(id), `${title.name} ${title.nameEn}`);
    assert.equal(local.getItemSpell(id).nameZh, title.name);
    assert.equal(local.getReferenceSpell(id).nameEn, title.nameEn);
    assert.equal(local.getSpell(id).desc, publicSpell.desc);
    assert.equal(local.hasSrdText(id), true);
    assert.equal(local.privateSpellCount, 0);
    assert.deepEqual([...local.getSpellIds("wizard", 0)], [...catalog.getSpellIds("wizard", 0)]);
    assert.equal(JSON.stringify(local.resolveCastOutcomes(id)), JSON.stringify(catalog.resolveCastOutcomes(id)));
    for (const alias of [title.name, title.nameEn, local.getDisplayName(id), publicSpell.nameZh, publicSpell.nameEn,
      publicSpell.name, "克敵機先", "克敵機先 True Strike", "測試舊譯真擊", "測試舊譯真擊 Named Test Strike"])
      assert.equal(local.resolveSpellId(alias), id);
    assert.equal(catalog.resolveSpellId(title.name), undefined);
    assert.equal(spells.get(id).name, publicSpell.nameZh);
    assert.throws(() => read({ "missing-spell": title }), /missing-spell/);
    assert.throws(() => read({ [id]: { ...title, level: 9 } }), /level/);
    assert.throws(() => read({ [id]: { ...title, name: "人類定身術" } }), /重複/);
    assert.throws(() => read({ [id]: { ...title, formerNames: ["人類定身術"] } }), /重複/);
    assert.throws(() => read({ [id]: title, aid: title }), /重複/);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  }
}
assert.deepEqual([...catalog.getAllSpells()].filter(spell => catalog.getPersistentEffect(spell.spellId))
  .map(spell => spell.spellId).sort(), ["aid", "barkskin", "bless", "death-ward", "greater-invisibility", "heroism", "invisibility", "longstrider", "mage-armor", "mislead", "shield-of-faith", "shillelagh"]);
assert.deepEqual(["invisibility", "greater-invisibility", "mislead"].map(id => catalog.getPersistentEffect(id).invisibility),
  ["untilOffense", "forDuration", "keepDouble"]);
assert.equal(catalog.getPersistentEffect("custom-spell-longstrider"), undefined);
assert.equal(catalog.getPersistentEffect("__proto__"), undefined);
assert(Object.isFrozen(catalog.getPersistentEffect("shillelagh").weaponDamage.weapons));
// 只供查閱（只有 SRD 版）的路徑：目前全部法術都有網站版，沒有真實例子。改用假目錄：把幾個法術改成建置對沒有 site 的法術
// 產生的形狀（spellRules 沒有 playable、spellText 沒有這一筆，outcomes 照舊供物品施法），其餘與真實產物相同。
const referenceOnlySpellIds = ["chain-lightning", "disintegrate", "fire-storm", "heal", "prismatic-spray", "tsunami",
  "wall-of-ice", "wall-of-thorns", "wish"];
const referenceFixture = loadSpellCatalog(sandbox => vm.runInContext(referenceOnlySpellPatch(referenceOnlySpellIds), sandbox));
// 改過中文名的法術：舊存檔記的舊名（formerNames）與「舊名 英文名」仍轉回同一個 ID，新名照常顯示。
assert.equal(catalog.resolveSpellId("克敵機先 True Strike"), "true-strike", "舊名「克敵機先 True Strike」仍可轉成 ID");
assert.equal(catalog.resolveSpellId("人類定身術"), "hold-person", "舊名「人類定身術」仍可轉成 ID");
assert.equal(catalog.resolveSpellId("秘法鎖 Arcane Lock"), "arcane-lock", "舊名「秘法鎖 Arcane Lock」仍可轉成 ID");
assert.equal(catalog.resolveSpellId("御風而行"), "wind-walk");
assert.equal(catalog.resolveSpellId("御風而行 Wind Walk"), "wind-walk");
assert.equal(catalog.getDisplayName("wind-walk"), "乘雲御風 Wind Walk");
assert.equal(catalog.getDisplayName("true-strike"), "真擊術 True Strike", "改名後顯示新名");
for (let level = 1; level <= 9; level += 1) {
  const outcome = catalog.resolveCastOutcomes("false-life", { effectiveLevel: level })[0];
  assert.equal(outcome.autoOnCast, true, "虛假生命必須在施法後自動擲骰");
  assert.equal(outcome.expression, level === 1 ? "2d4+4" : `2d4+4+${5 * (level - 1)}`, "虛假生命每升一環增加 5 點臨時生命值");
  const maximized = catalog.resolveCastOutcomes("false-life", { effectiveLevel: level, maximizeDice: true })[0];
  assert.equal(maximized.expression, "", "邪魔活力不應擲隨機骰");
  assert.equal(maximized.fixed, 12 + 5 * (level - 1), "邪魔活力擲滿並套用升環加值");
}
// 生命領域 17 級「至高治療」（maximizeHealingDice）：恢復生命值的治療骰取最大值，加值照加；不是恢復生命值的結果照常擲骰。
{
  const healing = { id: "life", label: "生命門徒", value: 5, frequency: "once", kind: "healing", requiredTag: "restores-hit-points" };
  const cure = catalog.resolveCastOutcomes("cure-wounds", { effectiveLevel: 3, spellcastingModifier: 4, maximizeHealingDice: true, modifiers: [healing] })[0];
  assert.deepEqual([cure.expression, cure.fixed, cure.maximizedHealing], ["", 6 * 8 + 4 + 5, true], "至高治療：3 環療傷術 6d8 取最大值再加施法調整值與生命門徒");
  assert.equal(catalog.resolveCastOutcomes("cure-wounds", { effectiveLevel: 3, spellcastingModifier: 4 })[0].expression, "2d8+2d8+2d8+4", "沒有至高治療時照常擲骰");
  assert.equal(catalog.resolveCastOutcomes("regenerate", { effectiveLevel: 7, maximizeHealingDice: true })[0].fixed, 47, "至高治療：再生術 4d8+15 取 47");
  assert.equal(catalog.resolveCastOutcomes("mass-healing-word", { effectiveLevel: 5, spellcastingModifier: 3, maximizeHealingDice: true })[0].fixed, 2 * 4 + 2 * 4 + 3, "至高治療：群體治癒真言升環骰也取最大值");
  assert.equal(catalog.resolveCastOutcomes("heroes-feast", { effectiveLevel: 6, maximizeHealingDice: true })[0].expression, "2d10", "英雄宴提高生命值上限，不是恢復生命值，不受至高治療影響");
  assert.equal(catalog.resolveCastOutcomes("heal", { effectiveLevel: 6, maximizeHealingDice: true })[0].fixed, 70, "醫療術本來就是固定值");
  assert.equal(catalog.resolveCastOutcomes("false-life", { effectiveLevel: 1, maximizeHealingDice: true })[0].expression, "2d4+4", "臨時生命值不是治療");
}
const spells = [...catalog.getAllSpells()];
const spellIds = spells.map(spell => spell.spellId);
const spellsByLevel = Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(level => [
  level,
  spells.filter(spell => spell.level === level).length
]));

assert.equal(spells.length, 339, "法術總數應為 339");
assert.deepEqual(spellsByLevel, { 0: 27, 1: 57, 2: 57, 3: 42, 4: 34, 5: 38, 6: 31, 7: 20, 8: 17, 9: 16 });
assert.equal(catalog.getMaxLevel(), 9, "角色可用法術的最高環階是九環");
assert.equal(new Set(spellIds).size, spellIds.length, "spellId 不得重複");

const spellClasses = Object.keys(catalog.compatSpellList);
spells.forEach(spell => {
  const expected = spellClasses.filter(classId => catalog.getSpellIds(classId, spell.level).includes(spell.spellId));
  assert.deepEqual([...catalog.getClassIds(spell.spellId)], expected, `${spell.spellId} 法表歸屬與職業順序必須一致`);
});
assert.deepEqual([...catalog.getClassIds("light")], ["bard", "cleric", "sorcerer", "wizard"], "多職業法術保留法表順序");
assert.deepEqual([...catalog.getClassIds("eldritch-blast")], ["warlock"], "專屬法術僅屬於原職業");
["elementalism", "hideous-laughter", "ice-knife", "ray-of-sickness", "dragons-breath", "mind-spike", "phantasmal-force", "tiny-hut"].forEach(spellId => {
  assert.ok(catalog.getClassIds(spellId).includes("wizard"), `${spellId} 應在法師法表`);
});
spellClasses.forEach(classId => {
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(level => {
    const ids = [...catalog.getSpellIds(classId, level)];
    assert.deepEqual(ids, [...ids].sort(), `${classId} ${level} 環法表應依 spellId 字母排序`);
  });
});
const mutatedClasses = catalog.getClassIds("light");
mutatedClasses.splice(0, mutatedClasses.length, "invalid");
assert.deepEqual([...catalog.getClassIds("light")], ["bard", "cleric", "sorcerer", "wizard"], "呼叫端改動結果不得污染法表索引");
["", "unknown-spell", "toString", null, undefined, 0, {}].forEach(value => {
  assert.deepEqual([...catalog.getClassIds(value)], [], "未知或非法法術編號不得有法表歸屬");
});

const baselineSpellIds = JSON.parse(fs.readFileSync("spell-id-baseline.json", "utf8"));
assertSameValues(
  spellIds,
  baselineSpellIds,
  "既有 spellId 不得遺失或新增意外 ID"
);

// 同一個開發伺服器反覆建置，基準檔未變也要以本輪法術內容檢查引用。
{
  const { loadContent } = require("./tools/class-content/load");
  const { loadSpells } = require("./tools/spell-content/load");
  const current = loadSpells();
  const load = spells => loadContent({ packs: ["srd"], spells });
  const missing = new Map(current);
  missing.delete("hunters-mark");
  for (const id of ["bless", "fire-bolt", "mage-armor"]) missing.set(id, { ...current.get(id), site: undefined });
  assert.throws(() => load(missing), error => {
    for (const [file, id] of [["classes/ranger.yaml", "hunters-mark"], ["subclasses/cleric-life.yaml", "bless"],
      ["subclasses/druid-land.yaml", "fire-bolt"], ["classes/warlock.yaml", "mage-armor"]]) {
      assert.ok(error.message.split("\n").some(line => line.includes(file) && line.includes(id)), file + " 應拒絕 " + id);
    }
    return true;
  });
  const noCantrips = new Map(current);
  for (const [id, spell] of current) {
    if (!spell.level) noCantrips.set(id, { ...spell, classes: spell.classes.filter(name => name !== "cleric") });
  }
  assert.throws(() => load(noCantrips), /grants\.cantrips\.list「cleric」/u);
  const noConcentration = new Map(current);
  noConcentration.set("hunters-mark", { ...current.get("hunters-mark"), concentration: false });
  assert.throws(() => load(noConcentration), /classes\/ranger\.yaml.*hints\[1\]\.concentration.*hunters-mark/u);
  assert.doesNotThrow(() => load(current));
}

const expectedCantripIds = [
  "starry-wisp",
  "vicious-mockery",
  "sacred-flame",
  "poison-spray",
  "produce-flame",
  "acid-splash",
  "chill-touch",
  "fire-bolt",
  "ray-of-frost",
  "shocking-grasp",
  "sorcerous-burst",
  "eldritch-blast"
];
const castableCantripIds = spells
  .filter(spell => spell.level === 0 && catalog.canCastFromTabletop(spell.spellId))
  .map(spell => spell.spellId);
assertSameValues(catalog.tabletopDamageCantripIds, expectedCantripIds, "戲法白名單必須恰好為指定 13 個");
assertSameValues(castableCantripIds, [...expectedCantripIds, "true-strike", "dancing-lights", "guidance", "resistance"],
  "傷害戲法、真擊術和沒有擲骰結果的專注戲法可顯示施法按鈕");
assert.equal(
  spells.filter(spell => spell.level > 0 && catalog.canCastFromTabletop(spell.spellId)).length,
  312,
  "所有 1 環以上法術都必須可進入施法流程"
);
expectedCantripIds.forEach(spellId => {
  const lowLevel = [...catalog.resolveCastOutcomes(spellId, { characterLevel: 1 })];
  const highLevel = [...catalog.resolveCastOutcomes(spellId, { characterLevel: 5 })];
  assert(lowLevel.length > 0, `${spellId} 必須有戲法傷害 metadata`);
  assert(
    lowLevel.map(outcome => outcome.expression).join("|") !== highLevel.map(outcome => outcome.expression).join("|")
      || lowLevel.length !== highLevel.length,
    `${spellId} 必須依角色總等級處理 5 級成長`
  );
  const at11 = [...catalog.resolveCastOutcomes(spellId, { characterLevel: 11 })];
  const at17 = [...catalog.resolveCastOutcomes(spellId, { characterLevel: 17 })];
  assert(
    highLevel.map(outcome => outcome.expression).join("|") !== at11.map(outcome => outcome.expression).join("|") || highLevel.length !== at11.length,
    `${spellId} 必須處理 11 級成長`
  );
  assert(
    at11.map(outcome => outcome.expression).join("|") !== at17.map(outcome => outcome.expression).join("|") || at11.length !== at17.length,
    `${spellId} 必須處理 17 級成長`
  );
});
// 戲法升級逐級取已達到的最高一級：火焰箭 1d10／2d10／3d10／4d10，魔能爆 1／2／3／4 道能量束。
[[4, "1d10"], [5, "2d10"], [10, "2d10"], [11, "3d10"], [16, "3d10"], [17, "4d10"], [20, "4d10"]].forEach(([level, dice]) => {
  assert.equal(catalog.resolveCastOutcomes("fire-bolt", { characterLevel: level })[0].expression, dice, `火焰箭 ${level} 級為 ${dice}`);
});
[[4, 1], [5, 2], [11, 3], [17, 4], [20, 4]].forEach(([level, beams]) => {
  assert.equal(catalog.resolveCastOutcomes("eldritch-blast", { characterLevel: level }).length, beams, `魔能爆 ${level} 級為 ${beams} 道能量束`);
});
assert.equal(catalog.resolveCastOutcomes("produce-flame")[0].autoOnCast, true, "燃火術必須直接擲傷害");
assert.equal(catalog.resolveCastOutcomes("sorcerous-burst", { characterLevel: 5 }).length, 1, "術法衝擊只產生基礎傷害結果");

// 儀式、升環、專注與施法時間是內容檔的結構化欄位（建置核對升環與網站版說明）；網站讀欄位，不解析說明文字。
assert.equal(spells.filter(spell => catalog.isRitual(spell)).length, 29, "儀式法術應為 29 個");
assert.equal(spells.filter(spell => catalog.hasUpcastEffect(spell)).length, 109, "有升環效果的法術應為 109 個");
assert.deepEqual([...catalog.getCastingTimes("plant-growth")].map(time => JSON.stringify(time)), ["\"action\"", "{\"hours\":8}"], "植物滋長有動作與 8 小時兩種施法時間");
assert.deepEqual([...catalog.getCastingTimes("shield")], ["reaction"], "護盾術以反應動作施放");
assert.equal(catalog.getSpellHeader("shield").castingTime, "反應動作，當你被攻擊檢定命中或成為魔法飛彈的目標時", "觸發條件接在施法時間後");
const laughter = catalog.getSpellHeader("hideous-laughter");
assert.deepEqual({ school: laughter.school, range: laughter.range, components: laughter.components, material: laughter.material, duration: laughter.duration, concentration: laughter.concentration, ritual: laughter.ritual, hasMaterial: laughter.hasMaterial },
  { school: "惑控", range: "30呎", components: "V、S、M", material: "一個水果小餡餅和一片羽毛", duration: "專注，最長1分鐘", concentration: true, ritual: false, hasMaterial: true }, "法術標頭各項");
assert.equal(catalog.getSpellHeader("detect-magic").castingTime, "動作或儀式", "儀式顯示在施法時間後");
assert.equal(catalog.isConcentration({ spellId: "custom-spell-x", concentration: true }), true, "目錄外的法術物件讀其 concentration");
assert.equal(catalog.isConcentration({ spellId: "custom-spell-x", desc: "持續時間: 專注，最長1分鐘" }), false, "專注不從說明文字判斷");
assert.equal(catalog.getSpellHeader("wish").castingTime, "動作", "九環法術有網站版，是角色可用的法術");
assert.equal(referenceFixture.getSpellHeader("wish"), undefined, "只供查閱的法術沒有可用法術的標頭");
spells.forEach(spell => {
  assert.equal(catalog.getTabletopText(spell.spellId), spell.desc, `${spell.spellId} 沒有跑團版說明時用網站版說明`);
  assert(spell.desc.startsWith(`學派: ${catalog.getSpellHeader(spell.spellId).school}\n施法時間: `), `${spell.spellId} 說明開頭為規則欄位產生的標頭`);
});

const allowedDamageTypes = new Set(Object.keys(catalog.damageTypeLabels));
let outcomeCount = 0;
let autoOutcomeCount = 0;
spells.forEach(spell => {
  const metadata = catalog.getCastMetadata(spell.spellId);
  assert(metadata && typeof metadata === "object", `${spell.spellId} 缺少 cast metadata`);
  assert.equal(typeof metadata.ritual, "boolean", `${spell.spellId} ritual 必須為布林值`);
  assert.equal(typeof metadata.hasUpcastEffect, "boolean", `${spell.spellId} hasUpcastEffect 必須為布林值`);
  metadata.outcomes.forEach((outcome, outcomeIndex) => {
    outcomeCount += 1;
    assert(["damage", "healing", "temporary-hp", "attack"].includes(outcome.kind), `${spell.spellId} outcome ${outcomeIndex} kind 無效`);
    assert.equal(typeof outcome.autoOnCast, "boolean", `${spell.spellId} outcome ${outcomeIndex} autoOnCast 必須明確設定`);
    if (outcome.autoOnCast) autoOutcomeCount += 1;
    if (outcome.damageType) assert(allowedDamageTypes.has(outcome.damageType), `${spell.spellId} 傷害類型無效`);
    (outcome.damageTypes || []).forEach(type => assert(allowedDamageTypes.has(type), `${spell.spellId} 可選傷害類型無效`));
    (outcome.modifierTags || []).forEach(tag => assert.equal(typeof tag, "string", `${spell.spellId} modifier tag 無效`));
  });

  const damageTypes = catalog.getSelectableCastDamageTypes(spell.spellId);
  const selectedTypes = damageTypes.length ? damageTypes : [""];
  selectedTypes.forEach(damageType => {
    [1, 5].forEach(characterLevel => {
      const maximumLevel = Math.max(spell.level, 4);
      for (let effectiveLevel = spell.level; effectiveLevel <= maximumLevel; effectiveLevel += 1) {
        catalog.resolveCastOutcomes(spell.spellId, {
          characterLevel,
          effectiveLevel,
          damageType,
          spellcastingModifier: 3,
          modifiers: [{ id: "validation", label: "驗證加值", value: 2, frequency: "once" }]
        }).forEach((outcome, outcomeIndex) => {
          assert(
            outcome.expression ? canParseDiceExpression(outcome.expression) : Number.isFinite(outcome.fixed),
            `${spell.spellId} resolved outcome ${outcomeIndex} 無有效骰式或固定值`
          );
          if (outcome.autoOnCast) {
            assert(outcome.expression || Number.isFinite(outcome.fixed), `${spell.spellId} 自動結果不得為空白`);
          }
        });
      }
    });
  });
});
assertSameValues(
  spells
    .filter(spell => catalog.hasCastOutcomeTag(spell.spellId, "can-restore-other-creature-hit-points"))
    .map(spell => spell.spellId),
  ["cure-wounds", "healing-word", "prayer-of-healing", "mass-healing-word", "mass-cure-wounds", "heal", "regenerate", "conjure-celestial", "mass-heal"],
  "只有能在施法時實際治療其他生物的法術可觸發神佑醫者"
);

const numericOutcomeCandidates = spells.filter(spell => (
  /\b\d+d(?:4|6|8|10|12|20|100)\b|\d+點(?:傷害|生命值)|受到\d+/.test(spell.desc || "")
));
const candidatesWithoutOutcome = numericOutcomeCandidates
  .filter(spell => !catalog.getCastMetadata(spell.spellId).outcomes.length)
  .map(spell => spell.spellId);
assertSameValues(candidatesWithoutOutcome, [
  "guidance",
  "resistance",
  "bane",
  "bless",
  "blink",
  "ray-of-enfeeblement",
  "confusion",
  // 石牆術的數字是牆板的生命值；轉生術的 1d10 是種族表，都不是傷害或治療。
  "wall-of-stone",
  "reincarnate",
  // 操控天氣的 1d4 × 10 是生效時間、時間停止的 1d4+1 是回合數；擬像的「1點生命值」是修復花費，都不是傷害或治療。
  "control-weather",
  "time-stop",
  "simulacrum",
  // 橡棍術改的是武器傷害骰（17 級起 2d6），由武器攻擊列計算（character-rules.js 的 getShillelaghWeaponEffect）。
  "shillelagh"
],"只有明確排除或非傷害／治療結果的數字法術可沒有 outcome metadata");

const rulesSandbox = { window: { SpellCatalog: catalog } };
// character-rules.js reads class mechanics (spell slots) from the generated class content (npm run build).
loadScripts(rulesSandbox, "core-rules.generated.js", "class-content.generated.js", "user-content-formulas.js", "character-rules.js");
{
  const sandbox = { SpellCatalog: catalog, getMissionCantripChoices: () => [] };
  const { getClassRules, evaluateClassValue } = rulesSandbox.window;
  sandbox.window = { getClassRules, evaluateClassValue };
  loadScripts(sandbox, "spell-sources.js");
  const specs = (id, level) => Array.from(sandbox.getClassBaseSpellSpecs(id, level), spell =>
    [spell.key, spell.spellId, spell.freeUses, spell.ritualAllowed]);
  assert.deepEqual(specs("druid", 2), [
    ["class-druid-druidic-spells-speak-with-animals", "speak-with-animals", undefined, true],
    ["class-druid-wild-companion-find-familiar", "find-familiar", undefined, false]
  ]);
  assert.deepEqual(specs("paladin", 5), [
    ["class-paladin-divine-smite", "divine-smite", 1, true], ["class-paladin-find-steed", "find-steed", 1, true]
  ]);
  for (let level = 1; level <= 20; level++) {
    assert.deepEqual(specs("ranger", level), [["class-ranger-favored-enemy-hunters-mark", "hunters-mark", 2 + Math.floor((level - 1) / 4), true]],
      `遊俠 ${level} 級宿敵免費次數`);
  }
  const [mark] = catalog.getCastMetadata("hunters-mark").outcomes;
  assert.deepEqual({ ...catalog.getCastMetadata("hunters-mark").concentrationHours }, { 1: 1, 3: 8, 5: 24 });
  assert.deepEqual([mark.autoOnCast, mark.triggerLabel, mark.formula, mark.damageType], [false, "命中追加傷害", "1d6", "force"]);
  // 原本沒固定法術的職業新增一項能力，法術可晚於能力等級取得，次數採用特性表欄位。
  const granted = { id: "detect-magic", level: 3, sourceKey: "class-wizard-test-detect-magic", freeUses: "cantrips" };
  const feature = { id: "wizard-test", level: 2, name: "測試能力", spells: [granted] };
  sandbox.window.getClassRules = id => ({ ...getClassRules(id), features: [...getClassRules(id).features, feature] });
  assert.deepEqual(specs("wizard", 2), []);
  assert.deepEqual(specs("wizard", 3), [[granted.sourceKey, granted.id, evaluateClassValue("wizard", "cantrips", { level: 3 }), true]]);
}
const { TabletopMode } = loadScripts({
  getSpellSlotCounts: rulesSandbox.window.getSpellSlotCounts,
  getDamageTypeLabel: rulesSandbox.window.getDamageTypeLabel
}, ...tabletopScripts);
// 法師 11–20 級的法術位：11 級 6 環、13 級 7 環、15 級 8 環、17 級 9 環，18～20 級補到 SRD 特性表的數量。
[
  [10, [4, 3, 3, 3, 2, 0, 0, 0, 0]], [11, [4, 3, 3, 3, 2, 1, 0, 0, 0]], [13, [4, 3, 3, 3, 2, 1, 1, 0, 0]],
  [15, [4, 3, 3, 3, 2, 1, 1, 1, 0]], [17, [4, 3, 3, 3, 2, 1, 1, 1, 1]], [18, [4, 3, 3, 3, 3, 1, 1, 1, 1]],
  [19, [4, 3, 3, 3, 3, 2, 1, 1, 1]], [20, [4, 3, 3, 3, 3, 2, 2, 1, 1]]
].forEach(([level, slots]) => {
  assert.deepEqual([...rulesSandbox.window.getSpellSlotCounts("wizard", level)].slice(0, 9).map(count => count || 0), slots, `法師 ${level} 級法術位`);
});
assert.equal(rulesSandbox.window.getPreparedSpellLimit("wizard", 20), 25, "法師 20 級準備 25 個法術");
// 半施法者（聖騎士、遊俠）11–20 級：13 級 4 環、17 級 5 環，19 級 5 環 2 個；準備法術數照 SRD 特性表。
for (const className of ["paladin", "ranger"]) {
  [
    [10, [4, 3, 2, 0, 0], 9], [11, [4, 3, 3, 0, 0], 10], [13, [4, 3, 3, 1, 0], 11], [15, [4, 3, 3, 2, 0], 12],
    [17, [4, 3, 3, 3, 1], 14], [18, [4, 3, 3, 3, 1], 14], [19, [4, 3, 3, 3, 2], 15], [20, [4, 3, 3, 3, 2], 15]
  ].forEach(([level, slots, prepared]) => {
    assert.deepEqual([...rulesSandbox.window.getSpellSlotCounts(className, level)].slice(0, 9).map(count => count || 0), [...slots, 0, 0, 0, 0], `${className} ${level} 級法術位`);
    assert.equal(rulesSandbox.window.getPreparedSpellLimit(className, level), prepared, `${className} ${level} 級準備 ${prepared} 個法術`);
  });
}
// 術士 11–20 級：法術位同全施法者表、準備法術到 22、術法點等於等級；超魔法 2 → 10 級 4 → 17 級 6 個。
[
  [10, [4, 3, 3, 3, 2, 0, 0, 0, 0], 15], [11, [4, 3, 3, 3, 2, 1, 0, 0, 0], 16], [13, [4, 3, 3, 3, 2, 1, 1, 0, 0], 17],
  [15, [4, 3, 3, 3, 2, 1, 1, 1, 0], 18], [17, [4, 3, 3, 3, 2, 1, 1, 1, 1], 19], [18, [4, 3, 3, 3, 3, 1, 1, 1, 1], 20],
  [19, [4, 3, 3, 3, 3, 2, 1, 1, 1], 21], [20, [4, 3, 3, 3, 3, 2, 2, 1, 1], 22]
].forEach(([level, slots, prepared]) => {
  assert.deepEqual([...rulesSandbox.window.getSpellSlotCounts("sorcerer", level)].slice(0, 9).map(count => count || 0), slots, `術士 ${level} 級法術位`);
  assert.equal(rulesSandbox.window.getPreparedSpellLimit("sorcerer", level), prepared, `術士 ${level} 級準備 ${prepared} 個法術`);
  assert.equal(rulesSandbox.window.getClassProgressionValue("sorcerer", "sorceryPoints", level), level, `術士 ${level} 級術法點`);
});
assert.deepEqual([2, 9, 10, 16, 17, 20].map(level => rulesSandbox.window.getMetamagicSelectionLimit(level)), [2, 2, 4, 4, 6, 6], "超魔法數量 2／10／17 級");

// 兼職預備（A3）：職業與等級的讀法（給角色資料物件；角色卡欄位同樣的規則由 validate-ui.js 的 --data-only 經畫面驗證）。
{
  const rules = rulesSandbox.window;
  const plain = value => JSON.parse(JSON.stringify(value));
  const fighter = level => ({ class: "fighter", level, subclass: "" });
  assert.equal(rules.getCharacterTotalLevel(fighter("5")), 5, "總等級：單一職業就是職業等級");
  assert.equal(rules.getCharacterClassLevel("fighter", fighter("5")), 5, "戰士的職業等級");
  assert.equal(rules.getCharacterClassLevel("wizard", fighter("5")), 0, "沒有這個職業時職業等級是 0");
  assert.equal(rules.hasCharacterClass("fighter", fighter("5")), true, "有這個職業");
  assert.equal(rules.hasCharacterClass("wizard", fighter("5")), false, "沒有這個職業");
  // 空白、讀不懂、超過 20：照 getCharacterClassEntries（空白當 1 級、上限 20）；blank 給數字時照舊程式的讀法。
  for (const raw of ["", "abc", undefined]) {
    assert.equal(rules.getCharacterTotalLevel(fighter(raw)), 1, `等級「${raw}」的總等級當 1 級`);
    assert.equal(rules.getCharacterTotalLevel(fighter(raw), { blank: 0 }), 0, `等級「${raw}」給 blank: 0 時是 0`);
    assert.equal(rules.getCharacterClassLevel("fighter", fighter(raw), { blank: 0 }), 0, `等級「${raw}」的職業等級給 blank: 0 時是 0`);
    assert.equal(rules.getCharacterClassEntries(fighter(raw), { blank: 0 })[0].level, 0, `等級「${raw}」的清單給 blank: 0 時是 0`);
    assert.equal(rules.isCharacterLevelSet(fighter(raw)), false, `等級「${raw}」算沒填`);
  }
  assert.equal(rules.getCharacterTotalLevel(fighter("25")), 20, "超過 20 級當 20 級");
  assert.equal(rules.getCharacterTotalLevel(fighter("25"), { blank: 0 }), 20, "有填等級時 blank 不影響");
  assert.equal(rules.isCharacterLevelSet(fighter("3")), true, "有填等級");
  // 沒選職業：總等級預設 0，withoutClass 照樣讀等級欄（空白時同 blank，不給時當 1 級）；職業等級與起始職業都沒有。
  const noClass = level => ({ class: "", level, subclass: "" });
  assert.equal(rules.getCharacterTotalLevel(noClass("7")), 0, "沒選職業的總等級是 0");
  assert.equal(rules.getCharacterTotalLevel(noClass("7"), { withoutClass: true }), 7, "沒選職業時 withoutClass 讀等級欄");
  assert.equal(rules.getCharacterTotalLevel(noClass(""), { withoutClass: true }), 1, "沒選職業、等級空白時當 1 級");
  assert.equal(rules.getCharacterTotalLevel(noClass(""), { withoutClass: true, blank: 0 }), 0, "沒選職業、等級空白、blank: 0 時是 0");
  assert.equal(rules.getCharacterClassLevel("fighter", noClass("7")), 0, "沒選職業時職業等級是 0");
  assert.equal(rules.getCharacterStartingClassEntry(noClass("7")), null, "沒選職業時沒有起始職業");
  assert.deepEqual(plain(rules.getCharacterClassEntries({ class: "not-a-class", level: "3" })), [], "找不到的職業當成沒選");
  // 找不到的自訂子職當成沒有子職；子職空白時是預設子職。
  assert.deepEqual(plain(rules.getCharacterStartingClassEntry({ class: "fighter", level: "7", subclass: "user-sc-gone0000" })),
    { classId: "fighter", level: 7, subclassId: "" }, "找不到的自訂子職當成沒有子職");
  assert.equal(rules.getCharacterStartingClassEntry(fighter("3")).subclassId, rules.getClassRules("fighter").defaultSubclass, "子職空白時是預設子職");
  // 擲骰標記：classes／totalLevel 的寫法和舊的 className／level／subclassId 結果相同。
  const oldMarks = rules.getRollModeMarks({ className: "barbarian", level: "7", subclassId: "", race: "dwarf" });
  const newMarks = rules.getRollModeMarks({ classes: [{ classId: "barbarian", level: 7, subclassId: "" }], totalLevel: 7, race: "dwarf" });
  assert.ok(Object.keys(oldMarks).length > 0, "野蠻人 7 級有優勢標記");
  assert.deepEqual(plain(newMarks), plain(oldMarks), "擲骰標記的新舊寫法相同");
  // 兼職（C1）：開了兼職時清單是起始職業＋__multiclass 的其他職業，總等級加總；職業待選、找不到的、重複的不列；沒開或關著時只有起始職業。
  const multi = (classes, extra = {}) => ({ class: "fighter", level: "5", subclass: "", __multiclass: { enabled: true, classes }, ...extra });
  const mcState = multi([{ classId: "wizard", level: 3 }, { classId: "", level: 1 }, { classId: "not-a-class", level: 2 }, { classId: "rogue", level: 2, subclassId: "user-sc-gone0000" }]);
  assert.deepEqual(plain(rules.getCharacterClassEntries(mcState)), [
    { classId: "fighter", level: 5, subclassId: rules.getClassRules("fighter").defaultSubclass },
    { classId: "wizard", level: 3, subclassId: rules.getClassRules("wizard").defaultSubclass },
    { classId: "rogue", level: 2, subclassId: "" }], "兼職：起始職業在第一筆，接著其他職業；待選與找不到的職業不列，找不到的自訂子職當成沒有子職");
  assert.equal(rules.getCharacterTotalLevel(mcState), 10, "兼職的總等級是職業等級加總");
  assert.equal(rules.getCharacterClassLevel("wizard", mcState), 3, "兼職職業的職業等級");
  assert.equal(rules.hasCharacterClass("rogue", mcState), true, "有兼職的職業");
  assert.equal(rules.getCharacterStartingClassEntry(mcState).classId, "fighter", "起始職業還是第一筆");
  assert.equal(rules.getCharacterTotalLevel(multi([{ classId: "wizard", level: 3 }]), { blank: 0 }), 8, "blank 只影響起始職業的等級欄");
  assert.equal(rules.getCharacterTotalLevel({ ...multi([{ classId: "wizard", level: 3 }]), level: "" }, { blank: 0 }), 3, "起始職業等級空白、blank: 0 時只算兼職");
  assert.deepEqual(plain(rules.getCharacterClassEntries(multi([{ classId: "fighter", level: 2 }, { classId: "wizard", level: 1 }, { classId: "wizard", level: 4 }]))).map(entry => [entry.classId, entry.level]),
    [["fighter", 5], ["wizard", 1]], "和起始職業或前面重複的職業不列（預檢會擋，這裡只是不出錯）");
  assert.equal(rules.getCharacterClassEntries({ ...mcState, __multiclass: { enabled: false, classes: [] } }).length, 1, "兼職關著時只有起始職業");
  assert.equal(rules.getCharacterClassEntries(multi([])).length, 1, "開著但只有起始職業");
  assert.deepEqual(plain(rules.getCharacterClassEntries({ ...mcState, class: "" })), [], "沒選起始職業時兼職的職業也不算");
  assert.equal(rules.isCharacterMulticlassEnabled(mcState), true, "開了兼職");
  assert.equal(rules.isCharacterMulticlassEnabled(fighter("5")), false, "沒有 __multiclass 是沒開");
  // 預檢：不合格回傳說明，合格是空字串。
  const inspect = rules.inspectCharacterMulticlass;
  assert.equal(inspect(mcState), "", "合格的兼職資料");
  assert.equal(inspect(fighter("5")), "", "沒有兼職欄位");
  assert.match(inspect(multi([{ classId: "wizard", level: 1 }, { classId: "wizard", level: 1 }])), /兩次/u, "同一個職業兩次");
  assert.match(inspect(multi([{ classId: "fighter", level: 1 }])), /兩次/u, "和起始職業相同");
  assert.match(inspect(multi([{ classId: "wizard", level: 15 }, { classId: "", level: 1 }])), /超過 20/u, "待選的那一筆也算進 20 級");
  assert.match(inspect(multi([{ classId: "wizard", level: 1, subclassId: rules.getClassRules("fighter").defaultSubclass }])), /子職/u, "別的職業的子職");
  assert.equal(inspect(multi([{ classId: "wizard", level: 15 }])), "", "剛好 20 級");
  assert.match(inspect(multi([{ classId: "wizard", level: 1 }], { __hitDiceUsed: { wizard: 21 } })), /生命骰/u, "生命骰用量超過 20");
}
// 契術師 11–20 級：契約法術位 11 級 3 個、17 級 4 個，環階一直是 5 環；準備法術到 15；魔能祈喚 12／15／18 級 8／9／10 個；
// 巧取魔源恢復量：法術位一半（進位），20 級魔能大成改為全部。
[
  [10, 2, 10, 7, 1], [11, 3, 11, 7, 2], [12, 3, 11, 8, 2], [13, 3, 12, 8, 2], [15, 3, 13, 9, 2],
  [17, 4, 14, 9, 2], [18, 4, 14, 10, 2], [19, 4, 15, 10, 2], [20, 4, 15, 10, 4]
].forEach(([level, slots, prepared, invocations, cunning]) => {
  assert.deepEqual([...rulesSandbox.window.getSpellSlotCounts("warlock", level)].slice(0, 9).map(count => count || 0), [0, 0, 0, 0, slots, 0, 0, 0, 0], `契術師 ${level} 級契約法術位`);
  assert.equal(rulesSandbox.window.getPreparedSpellLimit("warlock", level), prepared, `契術師 ${level} 級準備 ${prepared} 個法術`);
  assert.equal(rulesSandbox.window.calculateWarlockInvocationSelectionLimit("warlock", level), invocations, `契術師 ${level} 級魔能祈喚 ${invocations} 個`);
  assert.equal(rulesSandbox.window.evaluateClassValue("warlock", "magicalCunningSlots", { level }), cunning, `契術師 ${level} 級巧取魔源恢復 ${cunning} 個法術位`);
  assert.equal(TabletopMode.logic.getFiendishVigorCastLevel({ spellId: "false-life", className: "warlock", characterLevel: level, selected: true }), 5, `邪魔活力 ${level} 級以 5 環施放`);
});
// 幽玄祕傳：11／13／15／17 級各 1 格，環階 6／7／8／9，每次長休免費 1 次。
assert.deepEqual(JSON.parse(JSON.stringify(rulesSandbox.window.getClassSpellChoices("warlock", 20).map(choice => [choice.from, choice.use, choice.recover, choice.slots.map(slot => [slot.key, slot.ring])]))), [
  ["class", "once", "long", [["class-warlock-mystic-arcanum-11-1", 6]]], ["class", "once", "long", [["class-warlock-mystic-arcanum-13-1", 7]]],
  ["class", "once", "long", [["class-warlock-mystic-arcanum-15-1", 8]]], ["class", "once", "long", [["class-warlock-mystic-arcanum-17-1", 9]]]
], "幽玄祕傳的自選法術格");
assert.deepEqual([10, 11, 12, 13, 15, 17].map(level => rulesSandbox.window.getClassSpellChoices("warlock", level).length), [0, 1, 1, 2, 3, 4], "幽玄祕傳隨等級增加");
// 魔能祈喚的勾選框依附錄小節順序編號寫進存檔：舊的 26 個順序不變，12 級饕餮魔刃、15 級洞幽燭微接在最後。
{
  const parts = rulesSandbox.window.getClassRules("warlock").appendix.find(item => item.kind === "invocations").parts;
  assert.deepEqual(JSON.parse(JSON.stringify(parts.map(part => [part.name, part.level || 1]))), [
    ["刃之魔契", 1], ["鏈之魔契", 1], ["書之魔契", 1], ["幽影護甲", 1], ["魔能意志", 1], ["邪魔活力", 2], ["千面女郎", 2], ["迷蹤幻象", 2],
    ["超凡跳躍", 2], ["魔鬼視界", 2], ["遠古者的教誨", 2], ["苦痛魔爆", 2], ["魔能長槍", 2], ["斥力魔爆", 2], ["凌空步法", 5], ["萬形之主", 5],
    ["與影合一", 5], ["深海饋贈", 5], ["雙心共感", 5], ["魔能斬擊", 5], ["饑渴魔刃", 5], ["鏈主賦能", 5], ["墳墓低語", 7], ["庇佑饋贈", 9],
    ["啜飲生機", 9], ["神遊遠域", 9], ["饕餮魔刃", 12], ["洞幽燭微", 15]
  ], "魔能祈喚小節順序（存檔編號）與可選等級");
}
// 兼職預備（A1、A2）：法術位函式也吃一筆 { classId, level, subclassId }；兼職施法者表；子職的三分之一施法。
{
  const rulesWindow = rulesSandbox.window;
  const plain = value => JSON.parse(JSON.stringify(value));
  const classRulesData = Object.fromEntries(rulesWindow.getCharacterClassCatalog().map(rules => [rules.id, rules]));
  // 十二個職業 1～20 級：舊寫法（職業 ID＋等級）與一筆的寫法（每個子職都試）都和特性表欄位相同（全施法、半施法照 spellSlots1～9，契約魔法照 spellSlots／spellSlotLevel）。
  const column = (className, name, level) => {
    let value = null;
    Object.entries(classRulesData[className].progression[name]?.byLevel || {}).forEach(([from, entry]) => { if (Number(from) <= level) value = entry; });
    return value;
  };
  assert.equal(Object.keys(classRulesData).length, 12, "十二個職業");
  for (const [className, rules] of Object.entries(classRulesData)) {
    for (let level = 1; level <= 20; level += 1) {
      const expected = rules.spellcasting === "none" ? Array(9).fill(0)
        : rules.spellcasting === "pact" ? Array.from({ length: 9 }, (_, index) => index + 1 === column(className, "spellSlotLevel", level) ? column(className, "spellSlots", level) || 0 : 0)
        : Array.from({ length: 9 }, (_, index) => column(className, `spellSlots${index + 1}`, level) || 0);
      assert.deepEqual(plain(rulesWindow.getSpellSlotCounts(className, level)), expected, `${className} ${level} 級法術位照特性表`);
      for (const subclassId of ["", ...rules.subclasses.map(subclass => subclass.id)]) {
        assert.deepEqual(plain(rulesWindow.getSpellSlotCounts({ classId: className, level, subclassId })), expected, `${className}（${subclassId || "沒有子職"}）${level} 級：一筆的寫法結果相同`);
      }
      const highest = expected.reduce((max, count, index) => count > 0 ? index + 1 : max, 0);
      for (let ring = 1; ring <= 9; ring += 1) {
        assert.equal(rulesWindow.classCanAccessSpellLevel({ classId: className, level, subclassId: rules.defaultSubclass }, ring), ring <= highest, `${className} ${level} 級可用 ${ring} 環（一筆的寫法）`);
        assert.equal(rulesWindow.classCanAccessSpellLevel(className, level, ring), ring <= highest, `${className} ${level} 級可用 ${ring} 環`);
      }
    }
  }
  // 兼職施法者表（SRD 5.2.1 Multiclass Spellcaster: Spell Slots per Spell Level）：20 列，超過 20 照 20 級、0 級沒有法術位。
  const multiclassTable = [
    [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
    [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
    [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]
  ].map(row => Array.from({ length: 9 }, (_, index) => row[index] || 0));
  assert.equal(Object.keys(rulesWindow.getMulticlassRules().spellSlots).length, 20, "兼職施法者表有 20 列");
  multiclassTable.forEach((row, index) => assert.deepEqual(plain(rulesWindow.getMulticlassSpellSlots(index + 1)), row, `兼職施法者表 ${index + 1} 級`));
  assert.deepEqual([0, -1, 2.5, "x"].map(level => plain(rulesWindow.getMulticlassSpellSlots(level))), Array(4).fill(Array(9).fill(0)), "兼職施法者表：不是 1 以上的整數時沒有法術位");
  assert.deepEqual(plain(rulesWindow.getMulticlassSpellSlots(25)), multiclassTable[19], "兼職施法者表：超過 20 照 20 級");
  assert.equal(rulesWindow.getMulticlassRules().minimumScore, 13, "兼職的關鍵屬性最低 13");
  // 全施法者自己的表和兼職施法者表一樣；半施法者是兼職施法者表查「等級除以 2 進位」（重現表格的算式，C6 的合併照這個）。
  for (let level = 1; level <= 20; level += 1) {
    assert.deepEqual(plain(rulesWindow.getSpellSlotCounts("wizard", level)), multiclassTable[level - 1], `法師 ${level} 級＝兼職施法者表`);
    assert.deepEqual(plain(rulesWindow.getSpellSlotCounts("paladin", level)), multiclassTable[Math.ceil(level / 2) - 1], `聖騎士 ${level} 級＝兼職施法者表 ${Math.ceil(level / 2)} 級`);
    assert.equal(rulesWindow.getClassEntryCasterLevel({ classId: "ranger", level, subclassId: "" }), Math.ceil(level / 2), `遊俠 ${level} 級的施法等級`);
    assert.equal(rulesWindow.getClassEntryCasterLevel("bard", level), level, `吟遊詩人 ${level} 級的施法等級`);
    assert.equal(rulesWindow.getClassEntryCasterLevel("warlock", level), 0, "契約魔法不算進兼職施法者表");
  }
  // 職業的縮寫、兼職熟練與關鍵屬性（A1）。
  assert.deepEqual(Object.keys(classRulesData).map(id => [rulesWindow.getClassShortName(id), rulesWindow.getClassShortName(id, "medium"), rulesWindow.getClassShortName(id, "narrow")]), [
    ["野蠻人", "野蠻", "蠻"], ["吟遊詩人", "吟遊", "詩"], ["牧師", "牧師", "牧"], ["德魯伊", "小德", "德"], ["戰士", "戰士", "戰"], ["武僧", "武僧", "武"],
    ["聖騎士", "聖騎", "聖"], ["遊俠", "遊俠", "遊"], ["盜賊", "盜賊", "盜"], ["術士", "術士", "術"], ["契術師", "契術", "契"], ["法師", "法師", "法"]
  ], "職業縮寫：全名、兩字、一字");
  // SRD 5.2.1 classes.md 各職業「As a Multiclass Character」：生命骰以外取得的熟練。
  assert.deepEqual(plain(Object.fromEntries(Object.keys(classRulesData).map(id => {
    const { skills, proficiencies = {} } = rulesWindow.getClassMulticlassProficiencies(id);
    return [id, { skills: skills || 0, weapons: proficiencies.weapons?.categories || [], armor: proficiencies.armor || [], tools: proficiencies.tools || null }];
  }))), {
    barbarian: { skills: 0, weapons: ["martial"], armor: ["shield"], tools: null },
    bard: { skills: 1, weapons: [], armor: ["light"], tools: { chooseFrom: ["instrument"], count: 1 } },
    cleric: { skills: 0, weapons: [], armor: ["light", "medium", "shield"], tools: null },
    druid: { skills: 0, weapons: [], armor: ["light", "shield"], tools: null },
    fighter: { skills: 0, weapons: ["martial"], armor: ["light", "medium", "shield"], tools: null },
    monk: { skills: 0, weapons: [], armor: [], tools: null },
    paladin: { skills: 0, weapons: ["martial"], armor: ["light", "medium", "shield"], tools: null },
    ranger: { skills: 1, weapons: ["martial"], armor: ["light", "medium", "shield"], tools: null },
    rogue: { skills: 1, weapons: [], armor: ["light"], tools: { fixed: "盜賊工具" } },
    sorcerer: { skills: 0, weapons: [], armor: [], tools: null },
    warlock: { skills: 0, weapons: [], armor: ["light"], tools: null },
    wizard: { skills: 0, weapons: [], armor: [], tools: null }
  }, "十二個職業的兼職熟練");
  assert.deepEqual(plain(["fighter", "monk", "wizard"].map(id => rulesWindow.getClassPrimaryAbilities(id))), [{ any: ["str", "dex"] }, { all: ["dex", "wis"] }, { all: ["int"] }], "兼職先決條件的關鍵屬性");
  // 假的三分之一施法子職（內容檔寫 spellcasting: { progression: third }，產物是 "third"）：子職取得的 3 級起，
  // 單職業照「職業等級除以 3 進位」查兼職施法者表，重現子職自己的表；兼職合併時除以 3 捨去。
  const fighterSubclasses = classRulesData.fighter.subclasses;
  classRulesData.fighter.subclasses = [...fighterSubclasses, { id: "test-third", name: "測試", shortName: "測試", spellcasting: "third", features: [] }];
  try {
    const third = level => ({ classId: "fighter", level, subclassId: "test-third" });
    const expectedThird = [[], [], [2], [3], [3], [3], [4, 2], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 1]];
    expectedThird.forEach((slots, index) => {
      const level = index + 1;
      assert.deepEqual(plain(rulesWindow.getSpellSlotCounts(third(level))), Array.from({ length: 9 }, (_, ring) => slots[ring] || 0), `三分之一施法子職 ${level} 級法術位`);
      assert.equal(rulesWindow.getClassEntrySpellcasting(third(level)), level >= 3 ? "third" : "none", `三分之一施法子職 ${level} 級的施法方式`);
      assert.equal(rulesWindow.getClassEntryCasterLevel(third(level), { multiclass: true }), Math.floor(level / 3), `三分之一施法 ${level} 級：兼職合併時除以 3 捨去`);
      assert.equal(rulesWindow.classCanAccessSpellLevel(third(level), 1), level >= 3, `三分之一施法子職 ${level} 級可用 1 環`);
      assert.equal(rulesWindow.classCanAccessSpellLevel(third(level), 4), level >= 19, `三分之一施法子職 ${level} 級可用 4 環`);
    });
    assert.deepEqual(plain(rulesWindow.getSpellSlotCounts("fighter", 7)), Array(9).fill(0), "舊寫法不看子職");
    assert.deepEqual(plain(rulesWindow.getSpellSlotCounts({ classId: "fighter", level: 7, subclassId: "champion" })), Array(9).fill(0), "不會施法的子職沒有法術位");
    assert.equal(rulesWindow.hasSpellcastingCapabilityForSelections({ classEntries: [third(3)] }), true, "三分之一施法子職 3 級具施法能力");
    assert.equal(rulesWindow.hasSpellcastingCapabilityForSelections({ className: "fighter", level: 3, subclass: "test-third" }), true, "只給職業 ID 時也可以帶子職與等級");
    // 兼職 C6：getCharacterSpellSlots(state) 合併法術位（決定 18）、契約另算、只有一個施法職業照自己的表。
    const state = (startClass, level, others = [], extra = {}) => ({ class: startClass, level: String(level), subclass: "", ...extra,
      ...(others.length || extra.on ? { __multiclass: { enabled: true, classes: others } } : {}) });
    const slots = value => plain(rulesWindow.getCharacterSpellSlots(value));
    const row = list => Array.from({ length: 9 }, (_, index) => list[index] || 0);
    assert.deepEqual(slots(state("druid", 5, [{ classId: "wizard", level: 3 }])), { slots: row([4, 3, 3, 2]), pact: null, slotsArePact: false }, "C6：全＋全 5＋3＝8");
    assert.deepEqual(slots(state("paladin", 3, [{ classId: "ranger", level: 3 }])).slots, row([4, 3]), "C6：半施法各自進位 2＋2＝4");
    assert.deepEqual(slots(state("wizard", 2, [{ classId: "paladin", level: 1 }])).slots, row([4, 2]), "C6：全 2＋半 1（進位 1）＝3");
    assert.deepEqual(slots(state("wizard", 4, [{ classId: "fighter", level: 5, subclassId: "test-third" }])).slots, row([4, 3, 2]), "C6：三分之一捨去 5→1，4＋1＝5");
    assert.deepEqual(slots(state("wizard", 4, [{ classId: "fighter", level: 2, subclassId: "test-third" }])).slots, row([4, 3]), "C6：三分之一還沒到子職等級不算施法職業（照法師自己的表）");
    assert.deepEqual(slots(state("barbarian", 3, [{ classId: "fighter", level: 4, subclassId: "test-third" }])).slots, row([3]),
      "C6：只有一個施法職業（三分之一）照自己的表（4 級進位 2）");
    assert.deepEqual(slots(state("wizard", 3, [{ classId: "fighter", level: 4, subclassId: "champion" }])).slots, row([4, 2]), "C6：不會施法的兼職職業不影響");
    assert.deepEqual(slots(state("warlock", 5, [{ classId: "paladin", level: 2 }])), { slots: row([2]), pact: { level: 3, count: 2 }, slotsArePact: false }, "C6：契約另算，聖騎士照自己的表");
    assert.deepEqual(slots(state("paladin", 2, [{ classId: "warlock", level: 5 }])).pact, { level: 3, count: 2 }, "C6：契術師不是起始職業也另算");
    assert.deepEqual(slots(state("warlock", 5, [{ classId: "fighter", level: 2 }])), { slots: row([0, 0, 2]), pact: null, slotsArePact: true }, "C6：只有契約時放在一般法術位、標 slotsArePact");
    assert.deepEqual(slots(state("warlock", 5)), { slots: row([0, 0, 2]), pact: null, slotsArePact: true }, "C6：單職業契術師和以前一樣");
    assert.deepEqual(slots(state("wizard", 5, [], { on: true })).slots, plain(rulesWindow.getSpellSlotCounts("wizard", 5)), "C6：開了兼職但只有起始職業時照單職業");
    assert.deepEqual(slots(state("fighter", 5)).slots, row([]), "C6：不會施法沒有法術位");
    assert.deepEqual(plain(rulesWindow.getCharacterCasterEntries(state("druid", 5, [{ classId: "wizard", level: 3 }, { classId: "fighter", level: 2 }]))
      .map(entry => [entry.classId, entry.progression])), [["druid", "full"], ["wizard", "full"]], "C6：會施法的職業（起始職業在前）");
    // 兼職職業的施法屬性存在那一筆的 options.values["mc-spellcasting-ability"]；起始職業讀 spellcasting-ability。
    const withAbility = state("druid", 5, [{ classId: "wizard", level: 3, options: { values: { "mc-spellcasting-ability": "int" } } },
      { classId: "cleric", level: 1, options: { values: { "mc-spellcasting-ability": "str" } } }], { "spellcasting-ability": "wis" });
    assert.deepEqual(["druid", "", "wizard", "cleric", "bard"].map(id => rulesWindow.getCharacterSpellcastingAbility(id, withAbility)), ["wis", "wis", "int", "", ""],
      "C6：各職業的施法屬性（不認得的值與沒有的職業是空字串）");
  } finally {
    classRulesData.fighter.subclasses = fighterSubclasses;
  }
  // 兼職 C6：法術位的短休恢復看契約旗標，不看起始職業（getCharacterResourceSpecs 的 spellSlotGroups[].pact、slotsArePact）。
  {
    const specs = options => plain(rulesWindow.getCharacterResourceSpecs({ className: "paladin", level: 7, race: "", ...options })
      .filter(spec => /slots/u.test(spec.key)).map(spec => [spec.key, spec.recovery.shortRest]));
    assert.deepEqual(specs({ spellSlotGroups: [{ level: 1, ids: ["spellslot1-1"] }, { level: 3, ids: ["pactslot-1"], pact: true }], slotsArePact: false }),
      [["spell-slots-1", null], ["pact-slots", "all"]], "C6：起始職業不是契術師時契約法術位也短休恢復");
    assert.deepEqual(specs({ className: "warlock", spellSlotGroups: [{ level: 1, ids: ["spellslot1-1"] }, { level: 3, ids: ["pactslot-1"], pact: true }], slotsArePact: false }),
      [["spell-slots-1", null], ["pact-slots", "all"]], "C6：起始職業是契術師時一般法術位不短休恢復");
    assert.deepEqual(specs({ className: "warlock", spellSlotGroups: [{ level: 3, ids: ["spellslot3-1"] }] }), [["spell-slots-3", "all"]], "C6：舊呼叫端（沒給 slotsArePact）照起始職業");
    assert.deepEqual(specs({ className: "fighter", spellSlotGroups: [{ level: 3, ids: ["spellslot3-1"] }], slotsArePact: true }), [["spell-slots-3", "all"]], "C6：只有契約法術位（起始職業不是契術師）短休恢復");
  }
  // 成為施法者（B2）：子職的 spellcastingRules（法術清單、施法屬性、戲法與準備法術的每級數字）。
  // 內容檔子職與自創子職掛上後都是這個形狀；準備數、戲法數、戲法可不可以選、法術清單都看子職，子職取得的等級以前沒有。
  const casterSubclass = (id, list, cantrips) => ({ id, name: "測試施法", shortName: "測施", spellcasting: "third",
    spellcastingRules: { list, ability: "int", cantrips, prepared: { 3: 3, 4: 4, 7: 5 } }, features: [] });
  classRulesData.fighter.subclasses = [...fighterSubclasses, casterSubclass("test-caster", "wizard", { 3: 2, 10: 3 }),
    casterSubclass("test-paladin-list", "paladin", {})];
  try {
    const entry = (level, subclassId = "test-caster") => ({ classId: "fighter", level, subclassId });
    [[1, null, 0], [2, null, 0], [3, 3, 2], [4, 4, 2], [6, 4, 2], [7, 5, 2], [10, 5, 3], [20, 5, 3]].forEach(([level, prepared, cantrips]) => {
      assert.equal(rulesWindow.getPreparedSpellLimit(entry(level)), prepared, `成為施法者 ${level} 級的準備法術數`);
      assert.equal(rulesWindow.getClassCantripLimit(entry(level)), cantrips, `成為施法者 ${level} 級的戲法數`);
      assert.equal(rulesWindow.classCanAccessSpellLevel(entry(level), 0), level >= 3, `成為施法者 ${level} 級可以選戲法`);
    });
    assert.deepEqual(plain(rulesWindow.getSpellSlotCounts(entry(3))), [2, 0, 0, 0, 0, 0, 0, 0, 0], "成為施法者 3 級法術位照三分之一施法");
    assert.deepEqual(plain(rulesWindow.getClassSpellListIds("fighter", 3, "test-caster")), ["wizard"], "成為施法者的法術清單是子職選的");
    assert.equal(rulesWindow.getClassBaseSpellListId("fighter", "test-caster"), "wizard", "戲法也用子職選的清單");
    assert.equal(rulesWindow.getClassBaseSpellListId("fighter", "champion"), "fighter", "不會施法的子職照職業自己");
    assert.equal(rulesWindow.getClassBaseSpellListId("wizard", "evoker"), "wizard", "會施法的職業照職業自己");
    assert.equal(rulesWindow.getSubclassSpellcastingRules("fighter", "test-third"), null, "只有 third、沒有設定的子職不算成為施法者");
    assert.equal(rulesWindow.getPreparedSpellLimit(entry(5, "test-paladin-list")), 4, "清單沒有戲法時準備數照常");
    assert.equal(rulesWindow.getClassCantripLimit(entry(5, "test-paladin-list")), 0, "清單沒有戲法時戲法數 0");
    assert.equal(rulesWindow.classCanAccessSpellLevel(entry(5, "test-paladin-list"), 0), false, "清單沒有戲法時不能選戲法");
    assert.equal(rulesWindow.getPreparedSpellLimit("fighter", 5), null, "舊寫法不看子職");
    assert.equal(rulesWindow.getPreparedSpellLimit(entry(5, "missing-subclass")), null, "找不到的子職沒有準備數");
    // 唯讀法術位預覽（從子職取得的等級列起）與 getSpellSlotCounts 的三分之一施法一致。
    for (let level = 3; level <= 20; level += 1) {
      assert.deepEqual(plain(rulesWindow.getThirdCasterSpellSlots(level)), plain(rulesWindow.getSpellSlotCounts(entry(level))), `成為施法者 ${level} 級的法術位預覽`);
    }
  } finally {
    classRulesData.fighter.subclasses = fighterSubclasses;
  }
  // 野蠻人、武僧、盜賊的子職也一樣（四個不會施法的職業都是 3 級取得子職）。
  ["barbarian", "monk", "rogue"].forEach(classId => {
    const original = classRulesData[classId].subclasses;
    classRulesData[classId].subclasses = [...original, casterSubclass("test-caster", "druid", { 3: 2 })];
    try {
      const entry = level => ({ classId, level, subclassId: "test-caster" });
      assert.deepEqual(plain(rulesWindow.getSpellSlotCounts(entry(2))), Array(9).fill(0), `${classId} 2 級還沒有法術位`);
      assert.deepEqual(plain(rulesWindow.getSpellSlotCounts(entry(7))).slice(0, 3), [4, 2, 0], `${classId} 成為施法者 7 級法術位`);
      assert.deepEqual([rulesWindow.getPreparedSpellLimit(entry(7)), rulesWindow.getClassCantripLimit(entry(7))], [5, 2], `${classId} 成為施法者 7 級準備數與戲法數`);
      assert.deepEqual(plain(rulesWindow.getClassSpellListIds(classId, 7, "test-caster")), ["druid"], `${classId} 成為施法者的法術清單`);
    } finally {
      classRulesData[classId].subclasses = original;
    }
  });
  // 會施法的職業：新寫法（帶子職）的準備數、戲法數、戲法與法術清單和舊寫法完全相同（單職業結果不變）。
  Object.keys(classRulesData).forEach(classId => {
    const subclasses = classRulesData[classId].subclasses.map(subclass => subclass.id);
    for (let level = 0; level <= 20; level += 1) {
      subclasses.forEach(subclassId => {
        const entry = { classId, level, subclassId };
        assert.equal(rulesWindow.getPreparedSpellLimit(entry), rulesWindow.getPreparedSpellLimit(classId, level), `${classId} ${level} 級（${subclassId}）準備數不變`);
        assert.equal(rulesWindow.getClassCantripLimit(entry), rulesWindow.getClassCantripLimit(classId, level), `${classId} ${level} 級（${subclassId}）戲法數不變`);
        assert.equal(rulesWindow.classCanAccessSpellLevel(entry, 0), rulesWindow.classCanAccessSpellLevel(classId, level, 0), `${classId} ${level} 級（${subclassId}）戲法不變`);
        assert.equal(rulesWindow.getClassBaseSpellListId(classId, subclassId), classId, `${classId}（${subclassId}）的法術清單是自己`);
      });
    }
  });
}
// 聖騎士守護靈氣的豁免加值到 20 級都照魅力調整值（至少 +1）。
assert.deepEqual([5, 6, 18, 20].map(level => rulesSandbox.window.getPaladinAuraSavingThrowBonus("paladin", level, 18)), [0, 4, 4, 4], "守護靈氣豁免加值 6～20 級");
assert.equal(rulesSandbox.window.getPaladinAuraSavingThrowBonus("paladin", 20, 8), 1, "守護靈氣豁免加值至少 +1");
// 橡棍術的戲法升級：傷害骰 1d8 → 5 級 1d10 → 11 級 1d12 → 17 級 2d6。
[[1, "1d8"], [5, "1d10"], [10, "1d10"], [11, "1d12"], [16, "1d12"], [17, "2d6"], [20, "2d6"]].forEach(([level, die]) => {
  const effect = rulesSandbox.window.getShillelaghWeaponEffect({ weaponName: "長棍", isPrepared: true, level, strengthModifier: 1, spellcastingModifier: 3 });
  assert.equal(effect.damageDie, die, `橡棍術 ${level} 級傷害骰為 ${die}`);
});
const vigorLevel = TabletopMode.logic.getFiendishVigorCastLevel;
for (let level = 2; level <= 8; level += 1) {
  assert.equal(vigorLevel({ spellId: "false-life", className: "warlock", characterLevel: level, selected: true }), Math.ceil(level / 2));
}
for (const override of [{ className: "wizard" }, { selected: false }, { characterLevel: 1 }, { spellId: "hex" }]) {
  assert.equal(vigorLevel({ spellId: "false-life", className: "warlock", characterLevel: 5, selected: true, ...override }), 0);
}
assert.equal(typeof TabletopMode.restoreHitPoints, "function", "TabletopMode 必須提供共用 HP 回復 API");
const {
  applyHealingState,
  buildSorcererElementalAffinityEntry,
  buildSpellCastOptions,
  validateSpellCastSelection
} = TabletopMode.logic;
assert.deepEqual(
  { ...buildSorcererElementalAffinityEntry({
    className: "sorcerer",
    characterLevel: 6,
    damageType: "lightning"
  }) },
  { label: "抗性", detail: "閃電傷害減半。" },
  "6 級術士選擇元素親和傷害類型後，跑團模式總覽必須顯示對應抗性"
);
assert.equal(
  buildSorcererElementalAffinityEntry({ className: "sorcerer", characterLevel: 5, damageType: "fire" }),
  null,
  "6 級前不得顯示元素親和抗性"
);
assert.equal(
  buildSorcererElementalAffinityEntry({ className: "wizard", characterLevel: 6, damageType: "fire" }),
  null,
  "非術士不得顯示元素親和抗性"
);
assert.equal(
  buildSorcererElementalAffinityEntry({ className: "sorcerer", characterLevel: 6, damageType: "" }),
  null,
  "尚未選擇傷害類型時不得顯示空白元素親和抗性"
);
assert.deepEqual(
  { ...applyHealingState(8, 10, 5) },
  { currentHp: 10, restoredHp: 2 },
  "共用 HP 回復邏輯不得超過最大生命值"
);
const { buildLifeDiscipleModifier, buildBlessedHealerRecovery } = loadScripts({}, "tabletop-spells.js").TabletopSpells.logic;
const lifeDiscipleAtLevel1 = buildLifeDiscipleModifier({
  className: "cleric",
  characterLevel: 3,
  castMethod: "slot",
  effectiveLevel: 1
});
assert.equal(lifeDiscipleAtLevel1.value, 3, "生命門徒以 1 環法術位施法時必須增加 3 點治療");
assert.equal(lifeDiscipleAtLevel1.kind, "healing", "生命門徒只能進入治療 modifier pipeline");
assert.equal(
  buildLifeDiscipleModifier({ className: "cleric", characterLevel: 3, castMethod: "free", effectiveLevel: 1 }),
  null,
  "免費施法不得套用生命門徒"
);
assert.equal(
  buildLifeDiscipleModifier({ className: "cleric", characterLevel: 2, castMethod: "slot", effectiveLevel: 1 }),
  null,
  "牧師 3 級前不得套用生命門徒"
);
assert.equal(
  buildLifeDiscipleModifier({ className: "druid", characterLevel: 3, castMethod: "slot", effectiveLevel: 1 }),
  null,
  "非牧師不得套用生命門徒"
);
assert.equal(
  catalog.resolveCastOutcomes("cure-wounds", {
    effectiveLevel: 1,
    spellcastingModifier: 3,
    modifiers: [lifeDiscipleAtLevel1]
  })[0].expression,
  "2d8+3+3",
  "生命門徒必須加入療傷術的自動治療骰式"
);
const lifeDiscipleAtLevel3 = buildLifeDiscipleModifier({
  className: "cleric",
  characterLevel: 5,
  castMethod: "slot",
  effectiveLevel: 3
});
assert.equal(
  catalog.resolveCastOutcomes("cure-wounds", {
    effectiveLevel: 3,
    spellcastingModifier: 3,
    modifiers: [lifeDiscipleAtLevel3]
  })[0].expression,
  "2d8+2d8+2d8+3+5",
  "生命門徒必須使用實際法術位環級計算 2＋環級"
);
assert.equal(
  catalog.resolveCastOutcomes("aid", { effectiveLevel: 2, modifiers: [lifeDiscipleAtLevel3] })[0].fixed,
  5,
  "生命門徒不得誤加到援助術的生命值上限提升"
);
assert.equal(
  catalog.resolveCastOutcomes("revivify", { effectiveLevel: 3, modifiers: [lifeDiscipleAtLevel3] })[0].fixed,
  1,
  "生命門徒不得誤加到回生術的固定復活生命值"
);
const blessedHealerAtLevel1 = buildBlessedHealerRecovery({
  className: "cleric",
  characterLevel: 6,
  castMethod: "slot",
  effectiveLevel: 1,
  restoresOtherCreatureHitPoints: true
});
assert.equal(blessedHealerAtLevel1.amount, 3, "神佑醫者以 1 環法術位治療其他生物後必須回復 3 HP");
assert.equal(
  buildBlessedHealerRecovery({
    className: "cleric",
    characterLevel: 6,
    castMethod: "slot",
    effectiveLevel: 4,
    restoresOtherCreatureHitPoints: true
  }).amount,
  6,
  "神佑醫者必須使用本次實際法術位環級"
);
assert.equal(
  buildBlessedHealerRecovery({
    className: "cleric",
    characterLevel: 5,
    castMethod: "slot",
    effectiveLevel: 1,
    restoresOtherCreatureHitPoints: true
  }),
  null,
  "牧師 6 級前不得套用神佑醫者"
);
assert.equal(
  buildBlessedHealerRecovery({
    className: "cleric",
    characterLevel: 6,
    castMethod: "free",
    effectiveLevel: 1,
    restoresOtherCreatureHitPoints: true
  }),
  null,
  "免費施法不得觸發神佑醫者"
);
assert.equal(
  buildBlessedHealerRecovery({
    className: "cleric",
    characterLevel: 6,
    castMethod: "slot",
    effectiveLevel: 1,
    restoresOtherCreatureHitPoints: false
  }),
  null,
  "沒有其他生物恢復生命值時不得觸發神佑醫者"
);
assert.equal(
  buildBlessedHealerRecovery({
    className: "druid",
    characterLevel: 6,
    castMethod: "slot",
    effectiveLevel: 1,
    restoresOtherCreatureHitPoints: true
  }),
  null,
  "非牧師不得觸發神佑醫者"
);
const freeAndSlots = buildSpellCastOptions({
  baseLevel: 1,
  castMode: "free-or-slot",
  fixedCastLevel: 1,
  hasUpcastEffect: false,
  freeControls: [{ id: "free-1", checked: false, disabled: false, label: "魔法學徒" }],
  slotGroups: [
    { level: 1, controls: [{ id: "slot-1-a", checked: false }] },
    { level: 2, controls: [{ id: "slot-2-a", checked: true }, { id: "slot-2-b", checked: false }] },
    { level: 3, controls: [{ id: "slot-3-a", checked: false }] }
  ]
});
assert.equal(freeAndSlots.defaultMethod, "free", "尚有免費次數時必須預設免費施法");
assert.equal(freeAndSlots.methods.find(method => method.id === "free").effectiveLevel, 1, "魔法學徒免費施法固定 1 環");
assert.deepEqual(Array.from(freeAndSlots.slots, slot => slot.level), [1, 2, 3], "法術位候選須包含所有大於等於基礎環位的可用環位");
assert(freeAndSlots.slots.filter(slot => slot.level > 1).every(slot => slot.noExtraEffect), "無升環效果仍須保留高環選項並標示");
assert.equal(freeAndSlots.defaultSlotLevel, 1, "多環位預設最低合法環位");
assert.equal(
  validateSpellCastSelection(freeAndSlots, { method: "free", resourceId: "free-1" }).ok,
  true,
  "相同 canonical 免費格才可提交"
);
assert.equal(
  validateSpellCastSelection(freeAndSlots, { method: "free", resourceId: "free-old" }).reason,
  "resource-changed",
  "提交前資源 ID 變更時不得改扣其他格"
);
assert.equal(
  validateSpellCastSelection(freeAndSlots, { method: "slot", slotLevel: 2, resourceId: "slot-2-a" }).reason,
  "resource-changed",
  "提交前法術位已改由下一格候選時不得沿用舊格"
);
assert.equal(
  validateSpellCastSelection(freeAndSlots, { method: "slot", slotLevel: 2, resourceId: "slot-2-b" }).ok,
  true,
  "重新確認後可提交目前 canonical 法術位"
);

const singleSlot = buildSpellCastOptions({
  baseLevel: 2,
  slotGroups: [{ level: 3, controls: [{ id: "slot-3-only", checked: false }] }]
});
assert.equal(singleSlot.slots.length, 1, "單一可用環位應形成單一選項");
assert.equal(singleSlot.defaultSlotLevel, 3, "單一可用環位應直接選定");

const grantSources = { baseLevel: 1, slotGroups: [{ level: 1, controls: [{ id: "ordinary-slot" }] }],
  pactGroup: { level: 2, controls: [{ id: "pact-slot" }] }, freeControls: [{ id: "free-use" }] };
const methodIds = options => Array.from(options.methods, method => method.id);
assert.deepEqual(methodIds(buildSpellCastOptions({ ...grantSources, castMode: "free-only", ritual: true, ritualAllowed: true })),
  ["free"], "關閉法術位的有限免費施法只列自己的次數");
assert.deepEqual(methodIds(buildSpellCastOptions({ ...grantSources, freeControls: [], castMode: "at-will-with-slots" })),
  ["at-will", "slot", "pact-slot"], "授予方開放法術位時可使用原環或契約法術位");

const ritualOnly = buildSpellCastOptions({ baseLevel: 1, ritual: true, ritualAllowed: true });
assert.deepEqual(methodIds(ritualOnly), ["ritual"], "儀式可在沒有法術位時單獨施放");
assert.equal(validateSpellCastSelection(ritualOnly, { method: "ritual" }).resourceId, "", "儀式不消耗法術位");

const atWill = buildSpellCastOptions({
  baseLevel: 1,
  castMode: "at-will",
  ritual: true,
  ritualAllowed: true,
  freeControls: [{ id: "free-at-will", checked: false }],
  slotGroups: [{ level: 1, controls: [{ id: "slot-at-will", checked: false }] }]
});
assert.deepEqual(methodIds(atWill), ["at-will"], "隨意來源不得重複提供免費、儀式或法術位方式");
assert.equal(validateSpellCastSelection(atWill, { method: "at-will" }).resourceId, "", "隨意施法不消耗資源");

const eldritchAt5 = catalog.resolveCastOutcomes("eldritch-blast", {
  characterLevel: 5,
  modifiers: [{ id: "agonizing", label: "苦痛魔爆", value: 3, frequency: "each-roll" }]
});
assert.equal(eldritchAt5.length, 2, "5 級魔能爆必須分成兩束");
assert(eldritchAt5.every(outcome => outcome.expression === "1d10+3"), "苦痛魔爆須套用到每束獨立傷害骰");
const eldritchOnce = catalog.resolveCastOutcomes("eldritch-blast", {
  characterLevel: 5,
  modifiers: [{ id: "once", label: "一次加值", value: 3, frequency: "once" }]
});
assert.deepEqual([...eldritchOnce].map(outcome => outcome.expression), ["1d10+3", "1d10"], "一次型 modifier 不得對多束重複加值");
assert.equal(catalog.resolveCastOutcomes("lightning-bolt")[0].damageType, "lightning");
assert.equal(catalog.resolveCastOutcomes("thunderwave")[0].damageType, "thunder");
assert.notEqual(catalog.damageTypeLabels.lightning, catalog.damageTypeLabels.thunder, "閃電與雷鳴必須為不同 canonical 類型");
const lightningAffinity = [{
  id: "elemental-affinity",
  label: "元素親和",
  value: 3,
  frequency: "once",
  damageType: "lightning"
}];
assert.equal(
  catalog.resolveCastOutcomes("lightning-bolt", { modifiers: lightningAffinity })[0].expression,
  "8d6+3",
  "元素親和必須套用到 canonical lightning"
);
assert.equal(
  catalog.resolveCastOutcomes("thunderwave", { modifiers: lightningAffinity })[0].expression,
  "2d8",
  "元素親和 lightning 不得錯套到 thunder"
);

// Exercise the actual UI roll builder with character form values, without a browser dependency.
const rollFields = { "spell-adjustment": "+3", "spell-attack-bonus": "+7", level: "5" };
const rollSandbox = {
  SpellCatalog: catalog,
  document: {
    getElementById: id => ({ value: rollFields[id] || "" }),
    querySelectorAll: () => [],
    addEventListener() {}
  },
  getProficiencyBonus: () => 3
};
loadScripts(rollSandbox, "tabletop-resolution.js", "tabletop-spells.js");
const buildRolls = (spellId, effectiveLevel = 0) => [...rollSandbox.TabletopSpells.logic.buildRollEntries({
  spellId, spell: catalog.getSpell(spellId), spellClass: "", spellSource: "manual"
}, { effectiveLevel })];
const attackSpellIds = [
  "starry-wisp", "poison-spray", "produce-flame", "chill-touch", "fire-bolt",
  "ray-of-frost", "shocking-grasp", "sorcerous-burst", "eldritch-blast",
  "guiding-bolt", "ice-knife", "chromatic-orb", "ray-of-sickness", "acid-arrow",
  "spiritual-weapon", "scorching-ray", "vampiric-touch", "arcane-sword", "conjure-fey"
];
assertSameValues(spells.filter(spell => catalog.getCastMetadata(spell.spellId).outcomes
  .some(outcome => outcome.attack === "spell")).map(spell => spell.spellId), attackSpellIds,
"攻擊 metadata 必須涵蓋施法時直接發動的法術攻擊");
attackSpellIds.forEach(spellId => {
  const rolls = buildRolls(spellId, catalog.getSpell(spellId).level);
  assert.equal(rolls[0].expression, "1d20+7", `${spellId} 必須先擲法術命中加值`);
  assert.match(rolls[0].label, /｜命中檢定(?:｜|$)/u);
  assert(rolls[1].label.includes("傷害"));
});
assert.deepEqual(buildRolls("eldritch-blast").map(roll => roll.expression), ["1d20+7", "1d10", "1d20+7", "1d10"]);
assert.deepEqual(buildRolls("scorching-ray", 3).map(roll => roll.expression),
  Array.from({ length: 4 }, () => ["1d20+7", "2d6"]).flat(), "升環射線每道各擲命中與傷害");
assert.deepEqual(buildRolls("ice-knife", 2).map(roll => roll.expression), ["1d20+7", "1d10", "2d6+1d6"], "冰刃爆裂不可另擲命中");
["shillelagh", "acid-splash", "sacred-flame", "inflict-wounds", "divine-smite", "magic-missile", "flame-blade"].forEach(spellId => {
  assert(!buildRolls(spellId).some(roll => roll.expression.startsWith("1d20")), `${spellId} 不應在施法時新增命中檢定`);
});
assert.deepEqual(buildRolls("true-strike").map(roll => roll.expression), ["1d20+6"], "真擊術使用施法屬性加熟練，而非法術命中加值");
{
  const spellId = "divine-smite";
  const entry = { spellId, spell: catalog.getSpell(spellId), spellClass: "paladin" };
  const smite = choices => rollSandbox.TabletopSpells.logic.buildRollEntries(entry, { effectiveLevel: 1, ...choices })[0];
  assert.equal(smite({}).expression, "2d8");
  assert.equal(smite({ fiendOrUndead: true }).expression, "2d8+1d8");
  assert.equal(smite({ critical: true }).expression, "4d8");
  rollSandbox.getActiveMagicEffects = () => ({ spellDamage: 2 });
  assert.equal(smite({ critical: true, fiendOrUndead: true, effectiveLevel: 3 }).expression,
    "4d8+2d8+2d8+2d8+2", "重擊只加倍骰數，包含升環及邪魔或不死生物的額外傷害");
  delete rollSandbox.getActiveMagicEffects;
}
// 同一名角色、同一個傷害戲法，只改實際法表來源。另一個法表與未指定來源都不能套用該職業的加值。
for (const [classId, spellId, checkbox, base, bonus] of [
  ["cleric", "sacred-flame", "cleric-blessed-strikes-potent-spellcasting", "2d8", "+3"],
  ["druid", "poison-spray", "druid-elemental-fury-potent-spellcasting", "2d12", "+3"],
  ["warlock", "poison-spray", null, "2d12", "+4"]
]) {
  const fields = { ...rollFields, class: classId, level: "7", wis: "16", cha: "18" };
  const caster = loadScripts({
    SpellCatalog: catalog,
    getAgonizingBlastSelections: () => classId === "warlock" ? [spellId] : [],
    document: {
      ...rollSandbox.document,
      getElementById: id => ({ value: fields[id] || "", checked: id === checkbox })
    }
  }, "tabletop-spells.js");
  function damageFrom(spellClass) {
    const entry = { spellId, spell: catalog.getSpell(spellId), spellClass, spellSource: "manual" };
    return caster.TabletopSpells.logic.buildRollEntries(entry, { effectiveLevel: 0 }).at(-1).expression;
  }
  assert.equal(damageFrom(classId), base + bonus, classId + " 本職法表加值");
  assert.equal(damageFrom("wizard"), base, classId + " 不替其他法表加值");
  assert.equal(damageFrom(""), base, classId + " 不替來源不明的戲法加值");
}
// 六到九環補上網站版後，全部法術都是角色可用的法術，spell-id-baseline.json 列出全部法術。
assert.deepEqual([...catalog.getAllReferenceSpells().filter(spell => !spell.playable).map(spell => spell.spellId)], [], "目前沒有只供查閱的法術");
assertSameValues(JSON.parse(fs.readFileSync("spell-id-baseline.json", "utf8")), spellIds, "spell-id-baseline.json 列出全部角色可用的法術");
referenceOnlySpellIds.forEach(spellId => {
  assert.equal(catalog.getItemSpell(spellId).playable, true, `${spellId} 有網站版`);
  assert.equal(catalog.canCastFromTabletop(spellId), true, `${spellId} 可從跑團施放`);
});
// 只有 SRD 版的法術（假目錄）：srd.outcomes 只供從魔法物品施放，不能變成角色可用的法術。
const fixtureSpellIds = referenceFixture.getAllSpells().map(spell => spell.spellId);
assert.equal(fixtureSpellIds.length, spellIds.length - referenceOnlySpellIds.length);
assert.equal(referenceFixture.getMaxLevel(), 9, "最高環階只看有網站版的法術");
referenceOnlySpellIds.forEach(spellId => {
  assert.equal(referenceFixture.getSpell(spellId), undefined, `${spellId} 只有 SRD 版，不是角色可用的法術`);
  assert.equal(referenceFixture.getDisplayName(spellId), undefined);
  assert.equal(referenceFixture.getTabletopText(spellId), undefined);
  assert.equal(referenceFixture.getReferenceSpell(spellId).playable, false);
  assert.equal(referenceFixture.getReferenceSpell(spellId).level, catalog.getSpell(spellId).level);
  assert(referenceFixture.getReferenceSpell(spellId).classIds.length, `${spellId} 仍可依職業查閱`);
  assert.equal(referenceFixture.hasSrdText(spellId), true, `${spellId} 有 SRD 版可查閱`);
  assert.equal(referenceFixture.canCastFromTabletop(spellId), false, `${spellId} 只能從魔法物品施放`);
  if (spellId !== "wish") assert(referenceFixture.getCastMetadata(spellId).outcomes.length, `${spellId} 要有擲骰資料`);
  assert.equal(referenceFixture.getItemSpell(spellId).playable, false);
  assert.equal(referenceFixture.getItemSpell(spellId).level, catalog.getSpell(spellId).level);
  // 職業法表與準備法術都讀 getSpellIds／getClassIds（只含角色可用的法術）。
  assert.deepEqual([...referenceFixture.getClassIds(spellId)], [], `${spellId} 不在任何職業法表`);
  ["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"].forEach(classId => {
    assert(!referenceFixture.getSpellIds(classId, referenceFixture.getItemSpell(spellId).level).includes(spellId), `${spellId} 不能在 ${classId} 準備`);
  });
});
assert(!fixtureSpellIds.some(spellId => referenceOnlySpellIds.includes(spellId)), "getAllSpells 不含只有 SRD 版的法術");
assert.equal(referenceFixture.getAllReferenceSpells().length, spellIds.length, "查閱清單仍含只有 SRD 版的法術");
assert.equal(catalog.getItemSpell("fireball").playable, true);
assert.equal(catalog.getItemSpell("wish").level, 9);
assert.equal(catalog.getItemSpell("scrying").concentration, true);
assert.equal(JSON.stringify(catalog.getItemSpell("scrying").castingTimes), JSON.stringify([{ minutes: 10 }]));
const buildItemRolls = (spellId, castResult = {}) => [...rollSandbox.TabletopSpells.logic.buildRollEntries({
  spellId, spell: catalog.getItemSpell(spellId), spellClass: "", spellSource: "magic-item"
}, { effectiveLevel: catalog.getItemSpell(spellId).level, ...castResult })];
assert.deepEqual(buildItemRolls("cone-of-cold").map(roll => roll.expression), ["8d8"]);
assert.deepEqual(buildItemRolls("disintegrate").map(roll => roll.expression), ["10d6+40"]);
assert.deepEqual(buildItemRolls("mass-cure-wounds").map(roll => roll.expression), ["5d8+3"], "群體療傷術加上角色的施法屬性調整值");
assert.deepEqual(buildItemRolls("heal").map(roll => roll.fixed), [70]);
assert.deepEqual(buildItemRolls("wall-of-ice").map(roll => roll.expression), ["10d6"], "之後才發生的傷害不在施法時擲");
assert.deepEqual(buildItemRolls("conjure-elemental"), [], "元素顯化沒有施法時擲的骰");
assert.deepEqual(buildItemRolls("wish"), []);
assert.deepEqual(buildItemRolls("scorching-ray", { numbers: { saveDc: 13, attackBonus: 5 } }).slice(0, 2).map(roll => roll.expression),
  ["1d20+5", "2d6"], "物品固定的攻擊加值取代角色的法術攻擊");
assert(buildItemRolls("scorching-ray", { numbers: { saveDc: 13, attackBonus: 5 } })[1].detail.includes("豁免 DC 13"), "物品的 DC 寫在擲骰說明");

rollSandbox.getActiveMagicEffects = () => ({ spellDamage: 4, spellHealing: 2, sources: [{ label: "護符", spellDamage: 4, spellHealing: 2 }] });
assert.deepEqual(buildRolls("eldritch-blast").map(roll => roll.expression), ["1d20+7", "1d10+4", "1d20+7", "1d10+4"]);
assert.match(buildRolls("fire-bolt")[1].detail, /護符 \+4/u);
assert.equal(buildItemRolls("heal")[0].fixed, 72);
assert.equal(buildRolls("cure-wounds", 1)[0].expression, "2d8+3+2");
assert.equal(buildRolls("false-life", 1)[0].expression, "2d4+4");
assert.equal(buildRolls("heroes-feast", 6)[0].expression, "2d10");
assert.equal(buildItemRolls("heal", { storedSpell: true, numbers: { modifier: 2, characterLevel: 5, proficiencyBonus: 3 } })[0].fixed, 70);
const strike = characterLevel => catalog.resolveCastOutcomes("true-strike", {
  characterLevel, spellcastingModifier: 4, proficiencyBonus: 3, modifiers: [{ kind: "damage", value: 4 }]
})[0];
assert.equal(strike(1).weaponBonusDamage, undefined);
assert.deepEqual([strike(5).expression, strike(5).weaponBonusDamage], ["1d20+7", "1d6+4"]);
rollSandbox.getActiveEffectSpellBonuses = () => [{ label: "星火專長", damage: 3, healing: 1 }, { label: "限定職業", classId: "other", damage: 9 }];
assert.equal(buildRolls("fire-bolt")[1].expression, "2d10+7", "the feat and item each contribute once to a damage roll");
assert.equal(buildItemRolls("heal")[0].fixed, 73, "fixed spell healing includes the feat and the equipped item");
assert.equal(buildRolls("false-life", 1)[0].expression, "2d4+4", "spell healing grants skip temporary HP");
rollSandbox.getActiveEffectSpellBonuses = () => [{ label: "治療專長", healing: "1d20" }];
rollSandbox.getActiveMagicEffects = () => ({ spellHealing: 2, sources: [{ label: "護符", spellHealing: 2 }, { label: "戒指", spellHealing: "1d3" }] });
assert.equal(buildRolls("cure-wounds", 1)[0].expression, "2d8+3+2+1d3+1d20");
assert.equal(buildItemRolls("heal")[0].expression, "1d3+1d20+72", "fixed healing becomes a roll with each bonus die once");
assert.equal(buildRolls("heroes-feast", 6)[0].expression, "2d10", "bonus dice skip maximum HP");
assert.equal(buildRolls("false-life", 1)[0].expression, "2d4+4", "bonus dice skip temporary HP");
assert.equal(catalog.resolveCastOutcomes("heal", { maximizeHealingDice: true, modifiers: [{ kind: "healing", dice: ["1d20"] }] })[0].fixed, 90);
delete rollSandbox.getActiveEffectSpellBonuses;
delete rollSandbox.getActiveMagicEffects;

rollFields["spell-attack-bonus"] = "-2";
assert.equal(buildRolls("fire-bolt")[0].expression, "1d20-2");
rollFields["spell-attack-bonus"] = "+0";
assert.equal(buildRolls("fire-bolt")[0].expression, "1d20+0");
rollFields["spell-attack-bonus"] = "";
assert.throws(() => buildRolls("fire-bolt"), /Missing spell attack bonus/);

// 改動記憶體中的法術規則，保留舊說明文字，驗證摘要、傷害骰與手持條件都跟著同一份資料走。
{
  const changed = loadSpellCatalog(context => {
    const spellRules = vm.runInContext("spellRules", context);
    spellRules.longstrider.persistentEffect.speedBonus = 15;
    spellRules.shillelagh.persistentEffect.weaponDamage.cantripAt11 = "2d4";
    spellRules.shillelagh.persistentEffect.weaponDamage.originalTypes = { "長棍": "bludgeoning" };
  });
  const sandbox = { SpellCatalog: changed };
  sandbox.window = sandbox;
  loadScripts(sandbox, ...tabletopScripts, "core-rules.generated.js", "class-content.generated.js", "user-content-formulas.js", "character-rules.js", "pdf-field-map.js");
  const effects = sandbox.TabletopMode.getPersistentSpellEffects();
  assert.deepEqual(Array.from(effects, effect => effect.stateKey), ["mageArmorActive", "barkskinActive", "longstriderActive", "shillelaghActive"]);
  assert.equal(effects[2].summary, "速度增加 15 呎；持續 1 小時，到期請手動解除，長休後自動結束。");
  assert.equal(effects[2].note, "速度 +15 呎");
  assert.match(effects[3].summary, /^長棍改用施法屬性.*11 級起 2d4/u);
  assert.equal(sandbox.getShillelaghTargetHand({ isPrepared: true, mainHandWeaponName: "短棒", offHandWeaponName: "長棍" }), "off");
  assert.equal(sandbox.getShillelaghWeaponEffect({ isPrepared: true, weaponName: "長棍", level: 11 }).damageDie, "2d4");
  const pdf = sandbox.buildPdfFieldPayload({ class: "druid", level: "11", "cantrips-area-class-0": "druid", "cantrips-area-spell-0": "shillelagh",
    "spell-adjustment": "+3" });
  assert.deepEqual([pdf["attack-weap-name-1"], pdf.dmg_type_1, pdf["wp-note-1"]], ["橡棍術", "2d4+3 自選", "力場or鈍擊/附贈/1分"]);
}

// 一環法術的儀式標記與原文刻意相反，書之魔契和施法選單都要跟著結構化資料。
{
  const changed = loadSpellCatalog(context => {
    const rules = vm.runInContext("spellRules", context);
    rules["magic-missile"].ritual = true;
    rules["detect-magic"].ritual = false;
  });
  const sandbox = { SpellCatalog: changed };
  sandbox.window = sandbox;
  loadScripts(sandbox, "spell-sources.js", ...tabletopScripts);
  const rituals = ["detect-magic", "magic-missile"];
  sandbox.setPactTomeSpellSelection({ rituals }, { sync: false });
  assert.deepEqual([...sandbox.getPactTomeSpellSelection().rituals], ["magic-missile"]);
  const mode = sandbox.TabletopMode;
  const offersRitual = spellId => mode.getSpellCastOptions({ spellId, ritualAllowed: true }).methods.some(method => method.id === "ritual");
  assert.deepEqual(rituals.map(offersRitual), [false, true]);

  // 施法視窗開著時，原本選定的免費格被用掉。提交必須重新讀取目前候選，不可改扣下一格。
  const entry = { spellId: "magic-missile", castMode: "free-only",
    freeUseControls: [{ canonical: { id: "free-a" } }, { canonical: { id: "free-b" } }] };
  const selection = { method: "free", resourceId: mode.getSpellCastOptions(entry).methods[0].resourceId };
  assert.equal(selection.resourceId, "free-a");
  entry.freeUseControls[0].canonical.checked = true;
  assert.equal(mode.getSpellCastOptions(entry).methods[0].resourceId, "free-b");
  const refused = mode.commitSpellCastResource(entry, selection);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "resource-changed");
}

verifyCastingInBrowser().then(() => {
  console.log(JSON.stringify({
    spells: spells.length,
    levels: spellsByLevel,
    uniqueSpellIds: new Set(spellIds).size,
    leveledCastable: spells.filter(spell => spell.level > 0 && catalog.canCastFromTabletop(spell.spellId)).length,
    castableCantrips: castableCantripIds.length,
    rituals: spells.filter(spell => catalog.isRitual(spell)).length,
    upcastSpells: spells.filter(spell => catalog.hasUpcastEffect(spell)).length,
    spellsWithOutcomes: spells.filter(spell => catalog.getCastMetadata(spell.spellId).outcomes.length).length,
    outcomes: outcomeCount,
    autoOnCastOutcomes: autoOutcomeCount,
    status: "ok"
  }, null, 2));
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
