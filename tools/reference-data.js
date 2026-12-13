"use strict";

const path = require("node:path");
const { ROOT } = require("./content/site-sources");
const { CONTENT_DIR, createSchemaValidators, readYamlFile, schemaErrors } = require("./content/yaml");
const { ContentError } = require("./content/errors");
const { writeDataScript } = require("./content/output");
const { loadCoreRules } = require("./core-rules");

const files = {
  conditions: "rules/conditions.yaml",
  tips: "rules/tips.yaml",
  deities: "deities.yaml",
  ritual: "class-ritual.yaml"
};
const schema = key => "reference#/definitions/" + key;
let cached;

function loadReferenceData({ reload = false } = {}) {
  if (!reload && cached) return cached;
  const validators = createSchemaValidators(Object.keys(files).map(schema));
  function read(key) {
    const data = readYamlFile(path.join(CONTENT_DIR, "srd", files[key]));
    const validate = validators[schema(key)];
    if (!validate(data)) throw new ContentError(schemaErrors(validate, files[key]).join("\n"));
    return data;
  }
  const { conditions, hazards } = read("conditions");
  const tips = read("tips");
  const { min, max, steps, background } = loadCoreRules().pointBuy;
  const pointBuy = {
    min, max, backgroundBudget: background.budget, backgroundMax: background.max,
    steps: steps.map(({ range, cost }) => `**升到 ${range}**：每 +1 花 ${cost} 點`).join("\n\n")
  };
  for (const [key, value] of Object.entries(tips.entries)) {
    tips.entries[key] = value.replace(/\{pointBuy\.([^}]+)\}/g, (token, field) => {
      if (!Object.hasOwn(pointBuy, field)) throw new ContentError(`tips.yaml：${key} 的購點記號「${token}」無效`);
      return pointBuy[field];
    });
  }
  const deities = read("deities");
  const ritual = read("ritual");
  const labels = Object.fromEntries(conditions.map(row => [row.key, row.zh]));
  const rows = [...conditions, ...hazards];
  if (new Set(rows.map(row => row.key)).size !== rows.length || new Set(rows.map(row => row.zh)).size !== rows.length) {
    throw new ContentError("conditions.yaml：狀態與危害的 key、中文名稱須各自唯一");
  }
  for (const row of rows) {
    for (const key of [...row.impliedConditions, ...row.removedConditions]) {
      if (!Object.hasOwn(labels, key) || key === row.key) throw new ContentError(`conditions.yaml：${row.key} 連動狀態錯誤「${key}」`);
    }
    for (const [panel, indexes] of Object.entries(row.summaryPanels)) {
      if (indexes.some(i => i >= row.effects.length)) throw new ContentError(`conditions.yaml：${row.key} 的 ${panel} 摘要超出 effects 範圍`);
    }
  }
  for (const [key, target] of Object.entries(tips.aliases)) {
    if (!Object.hasOwn(tips.entries, target)) throw new ContentError(`tips.yaml：${key} 指向不存在的詞條「${target}」`);
  }
  for (const { items } of deities.groups) {
    for (const item of items) {
      if (!Object.hasOwn(deities.alignments, item.alignment) || item.domains.some(d => !Object.hasOwn(deities.domains, d))) {
        throw new ContentError(`deities.yaml：${item.name} 的陣營或領域沒有對應譯名`);
      }
    }
  }
  cached = { conditions, hazards, tips, deities, ritual, labels };
  return cached;
}

function writeReferenceData(classes, options) {
  const { labels, ...data } = loadReferenceData();
  for (const key of Object.keys(data.ritual.opening)) {
    if (!classes.has(key)) throw new ContentError(`class-ritual.yaml：開場句的職業不存在「${key}」`);
  }
  return writeDataScript(ROOT, "reference-data.generated.js", "ReferenceData", data, options);
}

module.exports = { loadReferenceData, writeReferenceData };
