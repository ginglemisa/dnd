"use strict";

const path = require("path");
const { ROOT, loadEquipmentData, loadInventory, loadSpellCatalog, checkCatalogSelects, readIndexSelectOptions, damageTypeLabel } = require("./content/site-sources");
const { CONTENT_DIR, createSchemaValidators, readYamlFile, schemaErrors } = require("./content/yaml");
const { ContentError } = require("./content/errors");
const { sortByMenuOrder } = require("./content/menu-order");
const { writeDataScript } = require("./content/output");

function read(file, validate) {
  const data = readYamlFile(path.join(CONTENT_DIR, "srd", file));
  if (!validate(data)) throw new ContentError(schemaErrors(validate, file).join("\n"));
  return data;
}

// 建置的 VM 與裝備等建置工具使用同一份來源。dev-server 每次重建都重讀，不能依賴舊產物。
let cached;
function loadCoreRules({ reload = false } = {}) {
  if (cached && !reload) return cached;
  const { abilities, skills, pointBuy, currency } = read("rules/core.yaml", createSchemaValidators(["core-rules"])["core-rules"]);
  const fail = message => { throw new ContentError("rules/core.yaml：" + message); };
  if (Object.keys(abilities).join() !== "str,dex,con,int,wis,cha" || new Set(Object.values(abilities)).size !== 6) {
    fail("屬性依 str、dex、con、int、wis、cha 排列且名稱不得重複");
  }
  const { costs } = pointBuy;
  const scores = Object.keys(costs).map(Number);
  if (costs[scores[0]] !== 0 || scores.some((score, index) => index && (score !== scores[index - 1] + 1 || costs[score] <= costs[score - 1]))) {
    fail("購點分數須連續，成本從 0 開始遞增");
  }
  // 導覽與提示框將每升一級花費相同的連續分數合併成一行。
  const tiers = [];
  for (const score of scores.slice(1)) {
    const cost = costs[score] - costs[score - 1];
    const last = tiers[tiers.length - 1];
    if (last?.cost === cost) last.end = score;
    else tiers.push({ start: score, end: score, cost });
  }
  const steps = tiers.map(({ start, end, cost }) => ({
    range: start === end ? String(start) : start + (end === start + 1 ? "、" : "～") + end, cost
  }));
  const coins = ["cp", "sp", "gp", "pp"].map(id => ({ id, ...currency[id] }));
  if (coins[0].copper !== 1 || new Set(coins.map(coin => coin.label)).size !== coins.length
      || coins.some(({ copper }, index) => index && (copper <= coins[index - 1].copper || copper % coins[index - 1].copper))) {
    fail("銅幣面額須為 1，幣名不得重複，較大面額須為前一面額的整數倍");
  }
  const by = (key, value) => Object.fromEntries(coins.map(coin => [coin[key], coin[value]]));
  cached = {
    abilities, skills,
    abilityCodes: Object.fromEntries(Object.entries(abilities).map(([id, label]) => [label, id])),
    pointBuy: { ...pointBuy, min: scores[0], max: scores[scores.length - 1], steps },
    currency: {
      labels: by("id", "label"), rates: by("id", "copper"),
      currencyIds: by("label", "id"), copperByLabel: by("label", "copper")
    }
  };
  return cached;
}

function checkKeys(map, ids, label) {
  const keys = new Set(Array.isArray(map) ? map : Object.keys(map));
  const missing = [...ids].filter(id => !keys.has(id));
  const extra = [...keys].filter(id => !ids.has(id));
  if (missing.length || extra.length) {
    throw new ContentError(`quick-build.yaml：${label} 缺少：${missing.join("、") || "無"}；多出：${extra.join("、") || "無"}`);
  }
}

// 創角卡片與配點表使用同一份類型 ID。每種可選組合都要有配點，無類型的職業只接受職業 ID。
function checkAbilityPresetKeys({ classCards, classTypes, abilityPresets }) {
  const expected = new Set();
  for (const id of Object.keys(classTypes)) {
    if (!Object.hasOwn(classCards, id)) throw new ContentError(`quick-build.yaml：classTypes 職業不存在「${id}」`);
  }
  for (const id of Object.keys(classCards)) {
    if (!Object.hasOwn(classTypes, id)) {
      expected.add(id);
      continue;
    }
    for (const type of classTypes[id]) {
      const key = id + ":" + type.id;
      if (expected.has(key)) throw new ContentError(`quick-build.yaml：classTypes 重複「${key}」`);
      expected.add(key);
    }
  }
  checkKeys(abilityPresets, expected, "abilityPresets");
}

// 創角只列內建內容。卡片順序與短評可以獨立編輯，涵蓋的選項須與各自的目錄一致。
function checkQuickBuildGuidance(data, feats) {
  const featIds = type => new Set([...feats.values()].filter(feat => feat.type === type).map(feat => feat.id));
  checkKeys(data.originFeatBlurbs, featIds("origin"), "originFeatBlurbs");
  checkKeys(data.fightingStyleIntros, featIds("style"), "fightingStyleIntros");
  checkKeys(data.classTypeCopy, new Set(Object.keys(data.classTypes)), "classTypeCopy");
  const weapons = loadEquipmentData().EQUIPMENT_WEAPON_DEFINITIONS;
  checkKeys(data.weaponMasterySummaries, new Set(weapons.map(weapon => weapon.mastery).filter(Boolean)), "weaponMasterySummaries");

  const mainHands = new Map();
  for (const [id, loadouts] of Object.entries(data.loadouts)) {
    const choices = Object.values(loadouts).filter(loadout => loadout.main.length > 1).flatMap(loadout => loadout.main);
    if (choices.length) mainHands.set(id, new Set(choices));
  }
  checkKeys(data.mainHandNotes, new Set(mainHands.keys()), "mainHandNotes");
  for (const [id, names] of mainHands) checkKeys(data.mainHandNotes[id], names, "mainHandNotes." + id);
}

// 只檢查實際指定的推薦。實際可選欄位與已從其他來源習得的法術仍由創角流程判斷。
function checkLevelOneDefaults(defaults, classes, catalog) {
  const { EQUIPMENT_WEAPON_DEFINITIONS: weapons, EQUIPMENT_WEAPON_PROPERTIES: properties } = loadEquipmentData();
  for (const [id, choices] of Object.entries(defaults)) {
    const definition = classes.get(id);
    const fail = message => { throw new ContentError(`quick-build.yaml：levelOneDefaults.${id} ${message}`); };
    if (!definition) fail("職業不存在");
    const count = key => definition.progression?.[key]?.byLevel[1] || 0;
    for (const field of ["cantrips", "preparedSpells", "invocations"]) {
      if (choices[field]?.length > count(field)) fail(`${field} 超過 1 級名額`);
    }
    if (choices.spellbookSpells?.length > count("initialSpellbook")) fail("spellbookSpells 超過起始法術書名額");
    for (const field of ["cantrips", "preparedSpells", "spellbookSpells"]) {
      if (!choices[field]) continue;
      const spells = catalog.getSpellIds(id, field === "cantrips" ? "cantrips" : "1");
      for (const spell of choices[field]) {
        if (!spells.includes(spell)) fail(`${field} 的「${spell}」不在對應的職業法表或環階`);
        if (id === "wizard" && field === "preparedSpells" && !choices.spellbookSpells?.includes(spell)) fail(`準備的「${spell}」不在推薦法術書`);
      }
    }
    if (choices.weaponMasteries) {
      const picks = definition.features.filter(feature => feature.level === 1)
        .flatMap(feature => feature.picks || []).filter(pick => pick.kind === "weaponMastery");
      const slots = picks.reduce((sum, pick) => sum + (typeof pick.count === "number" ? pick.count : count(pick.count)), 0);
      if (choices.weaponMasteries.length > slots) fail("weaponMasteries 超過 1 級名額");
      const meleeOnly = picks.some(pick => pick.weapons === "melee");
      const { categories = [], martialWithProperty = [] } = definition.proficiencies?.weapons || {};
      const allowed = martialWithProperty.map(label => properties.find(property => property.label === label)?.id);
      for (const name of choices.weaponMasteries) {
        const weapon = weapons.find(item => item.name === name);
        if (!weapon?.mastery || (meleeOnly && weapon.kind !== "melee")) fail(`「${name}」不是可精通的武器`);
        const trained = categories.includes(weapon.category)
          || (weapon.category === "martial" && allowed.some(id => weapon.properties.includes(id)));
        if (!trained) fail(`職業不熟練「${name}」`);
      }
    }
    if (choices.invocations) {
      const parts = definition.appendix?.find(item => item.kind === "invocations")?.parts || [];
      for (const choice of choices.invocations) {
        if (!parts.some(part => part.id === "warlock-" + choice && (part.level || 1) === 1)) fail(`「${choice}」不是 1 級祈喚`);
      }
    }
  }
}

// 推薦配置必須只靠選定的職業起始包就能裝備，不假設玩家選了特定背景或購物。
function checkQuickBuildLoadouts(loadouts, classes) {
  const { equipmentRules } = require("./class-content/equipment");
  const equipment = loadEquipmentData();
  const inventory = loadInventory(equipment);
  const twoHanded = new Set(equipment.EQUIPMENT_WEAPON_DEFINITIONS.filter(item => item.properties.includes("twoHanded")).map(item => item.name));
  checkKeys(loadouts, new Set(classes.keys()), "loadouts");
  for (const [id, definition] of classes) {
    const options = equipmentRules(definition).A;
    checkKeys(loadouts[id], new Set(options.map(option => option.id)), "loadouts." + id);
    for (const option of options) {
      const loadout = loadouts[id][option.id];
      const label = `loadouts.${id}.${option.id}`;
      const fail = message => { throw new ContentError(`quick-build.yaml：${label} ${message}`); };
      checkKeys(loadout.off, new Set(loadout.main), label + ".off");
      for (const [key, choice] of Object.entries(loadout.pick || {})) {
        if (!option.items.some(item => item.choose === key && item.from?.includes(choice))) fail(`沒有 ${key} 選項「${choice}」`);
      }
      // 同 classEquipmentDefinition，from 未指定時取第一項。工具熟練由玩家選擇，不能預設持有。
      const requests = option.items.filter(item => !item.tools).map(item => ({
        text: typeof item === "string" ? item : item.name || loadout.pick?.[item.choose] || item.from[0]
      }));
      inventory.clear();
      if (!inventory.add(requests, { source: "initial" })) fail("起始裝備超出物品欄上限");
      const { weapons, shields, armors } = inventory.getEquippableCounts();
      // 特殊武器只有另獲熟練時才會列入角色卡選單，不能靠起始包保證。
      for (const weapon of equipment.EQUIPMENT_WEAPON_DEFINITIONS) {
        if (weapon.category === "special") weapons.delete(weapon.name);
      }
      const fixed = name => name === (id === "monk" ? "武藝" : "徒手") || name === "臨時武器";
      if (loadout.armor && !armors.has(loadout.armor)) fail(`起始包沒有可穿的護甲「${loadout.armor}」`);
      for (const main of loadout.main) {
        if (!fixed(main) && !weapons.has(main)) fail(`起始包沒有主手武器「${main}」`);
        const [off] = loadout.off[main];
        if (!off) continue;
        if (twoHanded.has(main) || twoHanded.has(off)) fail(`雙手武器無法搭配副手「${main}／${off}」`);
        const count = off === "盾牌" ? shields : weapons.get(off) || 0;
        if (!fixed(off) && count < (main === off ? 2 : 1)) fail(`起始包沒有足夠的副手裝備「${off}」（主手「${main}」）`);
      }
    }
  }
}

function loadQuickBuild(classes, backgrounds, races, feats) {
  checkCatalogSelects(races);
  const { optionDraftValue } = require("./race-content/load");
  const { pointBuy } = loadCoreRules();
  const data = read("quick-build.yaml", createSchemaValidators(["core-rules", "quick-build"])["quick-build"]);
  const fail = message => { throw new ContentError("quick-build.yaml：" + message); };
  function checkScores(scores, label) {
    if (scores.reduce((sum, score) => sum + pointBuy.costs[score], 0) !== pointBuy.budget) {
      throw new ContentError(`${label} 的推薦屬性須在購點範圍內並用完 ${pointBuy.budget} 點`);
    }
  }
  const ids = new Set(classes.keys());
  checkKeys(pointBuy.presets, ids, "rules/core.yaml pointBuy.presets");
  checkKeys(data.classCards, ids, "classCards");
  checkQuickBuildLoadouts(data.loadouts, classes);
  checkKeys(data.raceCards, new Set(races.keys()), "raceCards");
  checkQuickBuildGuidance(data, feats);
  checkLevelOneDefaults(data.levelOneDefaults, classes, loadSpellCatalog());
  // 陣營的值、文字與順序沿用角色卡靜態選單，快速創角只補一句短評。
  const alignmentOptions = (readIndexSelectOptions("alignment") || []).filter(option => option.value).map(({ value, label }) => [value, label]);
  const alignmentIds = new Set(alignmentOptions.map(([id]) => id));
  if (!alignmentIds.size || alignmentIds.size !== alignmentOptions.length) fail("角色卡的陣營選項缺漏或重複");
  checkKeys(data.alignmentDescriptions, alignmentIds, "alignmentDescriptions");
  const alignmentDescriptions = Object.fromEntries(alignmentOptions.map(([id, label]) => [id, label + "：" + data.alignmentDescriptions[id]]));
  const weaponMasterySummaries = Object.fromEntries(Object.entries(data.weaponMasterySummaries).map(([name, text]) => [name, name + "：" + text]));

  for (const race of races.values()) {
    if (race.id !== "dragonborn" && race.id !== "tiefling") continue;
    if (!race.choice) fail(`種族「${race.id}」缺少血統選項`);
    for (const option of race.choice.options) {
      if (!damageTypeLabel(option.resistance) || (race.id === "tiefling" && !option.short)) {
        fail(`種族「${race.id}」的血統「${option.value}」缺少摘要用的抗性或簡稱`);
      }
    }
  }
  const lineages = [...races.values()].filter(race => ["lineage", "legacy"].includes(race.choice?.draftField))
    .flatMap(race => race.choice.options.map(optionDraftValue));
  checkKeys(data.lineages, new Set(lineages), "lineages");
  for (const id of ids) checkScores(pointBuy.presets[id], "rules/core.yaml pointBuy.presets." + id);
  checkAbilityPresetKeys(data);
  for (const [key, presets] of Object.entries(data.abilityPresets)) {
    for (const [id, [scores, bonuses]] of Object.entries(presets)) {
      const label = `abilityPresets.${key}.${id}`;
      checkScores(scores, "quick-build.yaml " + label);
      const allowed = backgrounds.get(id)?.abilities;
      if (!allowed || Object.entries(bonuses).some(([ability, bonus]) => !allowed.includes(ability) || bonus > pointBuy.background.max) ||
          Object.values(bonuses).reduce((sum, bonus) => sum + bonus, 0) !== pointBuy.background.budget) fail(label + " 的背景或加值不合法");
    }
  }
  // 只有多種體型可選的種族需要在創角選單列身高。
  const sizeHeights = Object.fromEntries([...races.values()].filter(race => race.sizes.length > 1)
    .map(race => [race.id, Object.fromEntries(race.sizes.map(size => [size.size, size.height]))]));
  const backgroundOrder = [...sortByMenuOrder(backgrounds, "quickBuildOrder").keys()];
  return { backgroundOrder, ...data, sizeHeights, alignmentOptions, alignmentDescriptions, weaponMasterySummaries };
}

function writeCoreRules(quickBuild, options) {
  return writeDataScript(ROOT, "core-rules.generated.js", "CoreRules", { ...loadCoreRules(), quickBuild }, options);
}

module.exports = { loadCoreRules, loadQuickBuild, checkAbilityPresetKeys, checkQuickBuildGuidance, checkLevelOneDefaults, checkQuickBuildLoadouts, writeCoreRules };
