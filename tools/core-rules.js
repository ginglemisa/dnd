"use strict";

const path = require("path");
const { ROOT } = require("./content/site-sources");
const { CONTENT_DIR, createSchemaValidators, readYamlFile, schemaErrors } = require("./content/yaml");
const { ContentError } = require("./content/errors");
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
  const missing = [...ids].filter(id => !Object.hasOwn(map, id));
  const extra = Object.keys(map).filter(id => !ids.has(id));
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

function loadQuickBuild(classes, backgrounds, races) {
  const { equipmentRules } = require("./class-content/equipment");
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
  checkKeys(data.loadouts, ids, "loadouts");
  checkKeys(data.raceCards, new Set(races.keys()), "raceCards");
  const lineages = [...races.values()].filter(race => ["lineage", "legacy"].includes(race.choice?.draftField))
    .flatMap(race => race.choice.options.map(optionDraftValue));
  checkKeys(data.lineages, new Set(lineages), "lineages");
  for (const [id, definition] of classes) {
    checkScores(pointBuy.presets[id], "rules/core.yaml pointBuy.presets." + id);
    const options = equipmentRules(definition).A;
    checkKeys(data.loadouts[id], new Set(options.map(option => option.id)), "loadouts." + id);
    for (const option of options) {
      const loadout = data.loadouts[id][option.id];
      const label = `loadouts.${id}.${option.id}`;
      checkKeys(loadout.off, new Set(loadout.main), label + ".off");
      for (const [key, choice] of Object.entries(loadout.pick || {})) {
        if (!option.items.some(item => item.choose === key && item.from?.includes(choice))) fail(`${label} 沒有 ${key} 選項「${choice}」`);
      }
    }
  }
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
  return { ...data, sizeHeights };
}

function writeCoreRules(quickBuild, options) {
  return writeDataScript(ROOT, "core-rules.generated.js", "CoreRules", { ...loadCoreRules(), quickBuild }, options);
}

module.exports = { loadCoreRules, loadQuickBuild, checkAbilityPresetKeys, writeCoreRules };
