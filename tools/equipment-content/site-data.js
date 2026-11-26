// 網站讀取的裝備與工具資料：npm run build 由 content/srd/equipment/ 產生根目錄的三個檔案（衍生產物，不提交）。
// 三個檔案取代原本手寫的資料檔，全域名稱、內容、凍結與否和原本一樣，index.html 照原本的位置以 defer 載入：
// - tool-content.generated.js（原 tool-data.js 的位置）：ToolProficiencyCatalog（工具名稱、工具組與 isTool()）。
// - equipment-text.generated.js（equipment-notes.js 之前）：WEAPON_RULE_DESCRIPTIONS（武器屬性、精通與防具規則的說明）、
//   EQUIPMENT_NOTE_SECTIONS（裝備頁三段說明原文，equipment-notes.js 放進版面並從中整理商店品項）。
// - equipment-content.generated.js（原 equipment-data.js 的位置）：weapons_simple_melee 等武器清單、特殊武器 weapons_special、
//   武器定義 EQUIPMENT_WEAPON_DEFINITIONS 與屬性名稱 EQUIPMENT_WEAPON_PROPERTIES（weapons.js）、armors、shield、
//   EQUIPMENT_ENGLISH_NAMES、WEAPON_MASTERY_ENGLISH_NAMES、EQUIPMENT_PACK_CONTENTS、EQUIPMENT_CONTAINER_ITEMS、EQUIPMENT_WIELDED_AS、
//   EQUIPMENT_ITEM_ACTIONS，以及 EQUIPMENT_SHOP_LAYOUT（商店分類、冒險用品排列、整理商店品項用的區塊與群組分類；
//   equipment-shop.js 與 equipment-notes.js 讀取）。
// 快取版本（?v=）是檔案內容的雜湊，只在上線建置（--stamp-version）時改寫 index.html。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { template, writeIfChanged, contentVersion, stampScriptVersion } = require("../content/output");

const TOOL_OUTPUT = "tool-content.generated.js";
const TEXT_OUTPUT = "equipment-text.generated.js";
const CONTENT_OUTPUT = "equipment-content.generated.js";
const INDEX_FILE = path.join(ROOT, "index.html");
// 工具組 id → ToolProficiencyCatalog 上另外的名稱（和工具組共用同一個陣列）。
const TOOL_GROUP_NAMES = Object.freeze({ artisan: "artisanTools", other: "otherTools", instrument: "instruments", gaming: "gamingSets" });

// 值的 JS 原始碼：freeze 層數內的陣列、物件包 Object.freeze，以下照 JSON；lines 為 true 時第一層一項一行。
function js(value, freeze = 0, lines = false, indent = "") {
  if (!value || typeof value !== "object" || freeze <= 0) return JSON.stringify(value);
  const inner = `${indent}  `;
  const parts = Array.isArray(value)
    ? value.map(item => js(item, freeze - 1, false, inner))
    : Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${js(item, freeze - 1, false, inner)}`);
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  const body = lines ? `\n${parts.map(part => `${inner}${part}`).join(",\n")}\n${indent}` : parts.join(", ");
  return `Object.freeze(${open}${body}${close})`;
}

// 在沙箱執行產物，確認讀回來的值和資料相同（含鍵的順序）。
function verify(name, source, expected) {
  const context = {};
  context.window = context;
  vm.runInNewContext(source, context, { filename: name });
  for (const [key, value] of Object.entries(expected)) {
    if (JSON.stringify(context[key]) !== JSON.stringify(value)) throw new ContentError(`${name}：${key} 的產生結果與資料不同`);
  }
  return context;
}

function renderTools({ tools }) {
  const groups = tools.groups;
  const source = `// ${TOOL_OUTPUT}：由 npm run build 從 content/srd/equipment/tools.yaml 產生，請勿手動修改。
// 工具目錄 ToolProficiencyCatalog：工具組（groups）與各組的工具名稱；職業、背景內容檔的工具熟練寫工具名稱或工具組 id。
(() => {
  "use strict";

${groups.map(group => `  const ${TOOL_GROUP_NAMES[group.id]} = ${js(group.options, 1)};`).join("\n")}
  const groups = Object.freeze([
${groups.map(group => `    Object.freeze({ id: ${JSON.stringify(group.id)}, label: ${JSON.stringify(group.label)}, options: ${TOOL_GROUP_NAMES[group.id]} })`).join(",\n")}
  ]);
  const allTools = Object.freeze(groups.flatMap(group => group.options));
  const allToolSet = new Set(allTools);

  globalThis.ToolProficiencyCatalog = Object.freeze({
${Object.values(TOOL_GROUP_NAMES).map(name => `    ${name},`).join("\n")}
    groups,
    allTools,
    isTool(value) {
      return allToolSet.has(value);
    }
  });
})();
`;
  const { ToolProficiencyCatalog: catalog } = verify(TOOL_OUTPUT, source, {});
  const expected = { groups, allTools: groups.flatMap(group => group.options) };
  Object.entries(TOOL_GROUP_NAMES).forEach(([id, name]) => { expected[name] = groups.find(group => group.id === id).options; });
  if (JSON.stringify({ groups: catalog.groups, allTools: catalog.allTools }) !== JSON.stringify({ groups: expected.groups, allTools: expected.allTools })
    || Object.values(TOOL_GROUP_NAMES).some(name => JSON.stringify(catalog[name]) !== JSON.stringify(expected[name]))) {
    throw new ContentError(`${TOOL_OUTPUT}：產生結果與資料不同`);
  }
  return source;
}

function renderText({ notes }) {
  const sections = Object.entries(notes.sections).map(([title, text]) => `  ${JSON.stringify(title)}: ${template(text)}`).join(",\n");
  const source = `// ${TEXT_OUTPUT}：由 npm run build 從 content/srd/equipment/notes.yaml 產生，請勿手動修改。
// WEAPON_RULE_DESCRIPTIONS：武器屬性、精通與防具規則的說明（裝備頁表格與物品詳情的規則按鈕）。
// EQUIPMENT_NOTE_SECTIONS：裝備頁三個區塊的說明原文（HTML 片段），equipment-notes.js 放進版面，並從中整理商店品項。
globalThis.WEAPON_RULE_DESCRIPTIONS = ${js(notes.weaponRules, 2, true)};

globalThis.EQUIPMENT_NOTE_SECTIONS = Object.freeze({
${sections}
});
`;
  verify(TEXT_OUTPUT, source, { WEAPON_RULE_DESCRIPTIONS: notes.weaponRules, EQUIPMENT_NOTE_SECTIONS: notes.sections });
  return source;
}

// 原本 equipment-data.js 的全域（名稱、順序與凍結層數相同），加上商店的分類與排列。
// weapons_special、EQUIPMENT_WEAPON_DEFINITIONS、EQUIPMENT_WEAPON_PROPERTIES 是 3d-乙 新增（weapons.js）。
function contentGlobals({ weapons, weaponData, armor, names, inventory, shop }) {
  return [
    ["weapons_simple_melee", weapons.simpleMelee, 0],
    ["weapons_simple_ranged", weapons.simpleRanged, 0],
    ["weapons_martial_melee", weapons.martialMelee, 0],
    ["weapons_martial_ranged", weapons.martialRanged, 0],
    ["weapons_special", weaponData.special, 0],
    ["EQUIPMENT_WEAPON_DEFINITIONS", weaponData.definitions, 4],
    ["EQUIPMENT_WEAPON_PROPERTIES", weaponData.properties, 2],
    ["armors", armor.armor, 0],
    ["shield", armor.shield, 0],
    ["EQUIPMENT_ENGLISH_NAMES", names.english, 1],
    ["WEAPON_MASTERY_ENGLISH_NAMES", names.masteryEnglish, 1],
    ["EQUIPMENT_PACK_CONTENTS", inventory.packs, 2],
    ["EQUIPMENT_CONTAINER_ITEMS", inventory.containers, 1],
    ["EQUIPMENT_WIELDED_AS", inventory.wieldedAs, 1],
    ["EQUIPMENT_ITEM_ACTIONS", inventory.itemActions, 3],
    ["EQUIPMENT_SHOP_LAYOUT", {
      categories: shop.categories, curated: shop.curated, allViewHomes: shop.allViewHomes,
      noteSections: shop.noteSections, groupCategories: shop.groupCategories, itemCategories: shop.itemCategories
    }, 2]
  ];
}

function renderContent(data) {
  const globals = contentGlobals(data);
  // 商店的分類與排列：每一項只凍結第一層（和原本 equipment-shop.js、equipment-notes.js 的常數相同）。
  const shopLayout = ([name, value]) => `globalThis.${name} = Object.freeze({\n${Object.entries(value)
    .map(([key, item]) => `  ${key}: ${js(item, 1, true, "  ")}`).join(",\n")}\n});`;
  const statements = globals.map(([name, value, freeze]) => name === "EQUIPMENT_SHOP_LAYOUT"
    ? shopLayout([name, value])
    : freeze ? `globalThis.${name} = ${js(value, freeze, true)};` : `globalThis.${name} = ${JSON.stringify(value)};`);
  const source = `// ${CONTENT_OUTPUT}：由 npm run build 從 content/srd/equipment/ 產生，請勿手動修改。
// 武器、護甲、盾牌、英文名、物品欄用的套組內容、容器、可持用的法器與物品互動（原 equipment-data.js），
// 以及商店的分類與排列 EQUIPMENT_SHOP_LAYOUT（equipment-shop.js、equipment-notes.js 讀取）。
// 重量、價格與分類取自裝備說明（EQUIPMENT_SHOP_ITEMS，由 equipment-notes.js 從 equipment-text.generated.js 的說明原文整理）。

${statements.join("\n\n")}
`;
  return { source, globals: verify(CONTENT_OUTPUT, source, Object.fromEntries(globals.map(([name, value]) => [name, value]))) };
}

function renderEquipmentSources(data) {
  return { tools: renderTools(data), text: renderText(data), content: renderContent(data) };
}

// 寫入產生檔；stampIndex 為 true 時一併更新 index.html 的快取版本。內容沒變時不改檔案。回傳有變更的檔名。
function writeEquipmentData({ sources }, { stampIndex = false } = {}) {
  const files = [[TOOL_OUTPUT, sources.tools], [TEXT_OUTPUT, sources.text], [CONTENT_OUTPUT, sources.content.source]];
  const changed = [];
  const html = fs.readFileSync(INDEX_FILE, "utf8");
  const updated = files.reduce((text, [name, source]) => stampScriptVersion(text, name, contentVersion(source)), html);
  files.forEach(([name, source]) => writeIfChanged(path.join(ROOT, name), source, changed));
  if (stampIndex && updated !== html) {
    fs.writeFileSync(INDEX_FILE, updated);
    changed.push("index.html");
  }
  return changed;
}

module.exports = { renderEquipmentSources, writeEquipmentData, TOOL_OUTPUT, TEXT_OUTPUT, CONTENT_OUTPUT };
