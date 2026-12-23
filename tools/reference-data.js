"use strict";

const path = require("node:path");
const { ROOT } = require("./content/site-sources");
const { CONTENT_DIR, createSchemaValidators, readYamlFile, schemaErrors } = require("./content/yaml");
const { ContentError } = require("./content/errors");
const { writeDataScript } = require("./content/output");
const { loadCoreRules } = require("./core-rules");
const { writeReferenceBook } = require("./reference-book");

const files = {
  actions: "rules/actions.yaml",
  conditions: "rules/conditions.yaml",
  tips: "rules/tips.yaml",
  deities: "deities.yaml",
  ritual: "class-ritual.yaml"
};
const schema = key => "reference#/definitions/" + key;
let cached;

// 同一動作只維護一個 key。拆出角色卡的差異，讓 ActionPanel 的公開選項和跑團摘要維持原格式。
function buildActions({ modes, movement, other }, tips) {
  const meta = {}, options = {}, tabletop = {}, sheet = {};
  for (const [mode, { options: rows, tabletop: extra = [], ...info }] of Object.entries(modes)) {
    meta[mode] = info;
    tabletop[mode] = extra;
    options[mode] = rows.map(({ sheet: override, ...option }) => {
      if (override) sheet[option.key] = override;
      return option;
    });
  }
  // 共用動作以 key 查找。兩個畫面各自的補充條目可同名（例如「掩蔽」）。
  const shared = Object.values(options).flat();
  for (const entries of [[...shared, ...Object.values(tabletop).flat()], [...shared, movement, ...other]]) {
    const seen = new Set();
    for (const { key } of entries) {
      if (seen.has(key)) throw new ContentError(`actions.yaml：動作 key 重複「${key}」`);
      seen.add(key);
    }
  }
  const rules = other.map(({ tip, ...rule }) => {
    if (!tip) return rule;
    if (!Object.hasOwn(tips.entries, tip)) throw new ContentError(`actions.yaml：${rule.key} 的提示詞條不存在「${tip}」`);
    return { ...rule, description: tips.entries[tip].replace(/\*\*/g, "") + "\n\n" + rule.description };
  });
  return { meta, options, tabletop, sheet, movement, other: rules };
}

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
  const actions = buildActions(read("actions"), tips);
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
  cached = { conditions, hazards, tips, deities, ritual, labels, actions };
  return cached;
}

// 查閱索引僅取公開的英文名稱。職業的完整譯文及原文仍由原查閱視窗按需載入。
function classReferenceNames(classes) {
  const names = {};
  for (const [classId, rules] of classes) {
    for (const owner of [rules, ...rules.subclasses]) {
      if (!owner.srd) continue;
      if (owner !== rules) names[`subclass:${classId}:${owner.id}`] = owner.srd.titleEn.replace(/^.*?Subclass: /, "");
      for (const feature of owner.features) {
        if (!feature.name) continue;
        const source = owner.srd.features.find(row => row.name === `${feature.name} ${row.nameEn}`);
        if (source) names[`class-feature:${classId}:${feature.id}`] = source.nameEn;
      }
    }
  }
  return names;
}

function writeReferenceData(classes, options) {
  const { labels, ...data } = loadReferenceData();
  for (const key of Object.keys(data.ritual.opening)) {
    if (!classes.has(key)) throw new ContentError(`class-ritual.yaml：開場句的職業不存在「${key}」`);
  }
  const { file, changed } = writeReferenceBook();
  data.bookFile = file;
  data.classReferenceNames = classReferenceNames(classes);
  return changed.concat(writeDataScript(ROOT, "reference-data.generated.js", "ReferenceData", data, options));
}

module.exports = { loadReferenceData, writeReferenceData };
