// 網站讀取的背景資料：npm run build 由 content/srd/backgrounds 產生根目錄的 background-content.generated.js（衍生產物，不提交）。
// backgroundRules 是結構化規則（網站以此判斷屬性、專長、技能、工具與裝備），backgroundText 是建置組好的顯示文字。
// index.html 載入此檔的快取版本（?v=）是檔案內容的雜湊，只在上線建置（--stamp-version）時改寫。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT, loadToolCatalog } = require("../content/site-sources");
const { sortByMenuOrder } = require("../content/menu-order");
const { loadCoreRules } = require("../core-rules");
const { ContentError } = require("../content/errors");
const { renderInline } = require("../content/markdown");
const { writeIfChanged, contentVersion, stampScriptVersion } = require("../content/output");

const OUTPUT_NAME = "background-content.generated.js";
const OUTPUT_FILE = path.join(ROOT, OUTPUT_NAME);
const INDEX_FILE = path.join(ROOT, "index.html");

function backgroundRules(background) {
  const feat = typeof background.feat === "string" ? { id: background.feat } : { ...background.feat };
  const tool = typeof background.tool === "string" ? { fixed: background.tool } : { chooseFrom: background.tool.chooseFrom };
  return {
    name: background.name,
    ...(background.nameEn ? { nameEn: background.nameEn } : {}),
    source: background.source,
    abilities: [...background.abilities],
    feat,
    skills: [...background.skills],
    tool,
    equipment: { A: { items: background.equipment.A.items, gold: background.equipment.A.gold }, B: { gold: background.equipment.B.gold } }
  };
}

const goldText = gold => `${gold} 金幣`;

// 背景專長的顯示名稱（例如「魔法學徒（牧師）」）；也是快速創角草稿的取得項目名稱（feat-id-baseline.json 把關）。
const backgroundFeatName = (feat, classes) => feat.spellList ? `${feat.id}（${classes.get(feat.spellList).name}）` : feat.id;
const inline = (text, where) => renderInline(text, { resolveValue: () => { throw new ContentError(`${where}：背景文字不可使用數值標記`); } }, where);

function backgroundText(background, rules, classes) {
  const where = background.file;
  const group = rules.tool.chooseFrom ? loadToolCatalog().groups.find(item => item.id === rules.tool.chooseFrom) : null;
  const items = rules.equipment.A.items.map(item => typeof item === "string" ? item : item.choose || `${group.label}擇一`);
  const displayItems = rules.equipment.A.items.map((item, index) =>
    item.toolChoice && rules.source === "private" ? `${group.label}（同上）` : items[index]);
  return {
    abilities: rules.abilities.map(id => loadCoreRules().abilities[id]).join("、"),
    feat: backgroundFeatName(rules.feat, classes),
    skills: rules.skills.map(skill => inline(`[[${skill}]]`, where)).join("、"),
    tool: group ? `擇一${group.label}：${group.options.join("、")}` : rules.tool.fixed,
    ...(group ? { toolGroup: group.label } : {}),
    equipmentAItems: items,
    equipmentA: [...displayItems, ...(rules.equipment.A.gold ? [goldText(rules.equipment.A.gold)] : [])].join("、"),
    equipmentB: goldText(rules.equipment.B.gold),
    description: inline(background.description.replace(/\n+$/, ""), `${where} description`)
  };
}

function backgroundData(backgrounds, classes) {
  const ids = [...backgrounds.keys()];
  const rules = Object.fromEntries(ids.map(id => [id, backgroundRules(backgrounds.get(id))]));
  const text = Object.fromEntries(ids.map(id => [id, backgroundText(backgrounds.get(id), rules[id], classes)]));
  return { rules, text };
}

function renderPrivateBackgrounds(backgrounds, classes) {
  const items = new Map([...backgrounds].filter(([, bg]) => bg.source === "private"));
  if (!items.size) return "";
  const data = {
    order: [...backgrounds.keys()],
    quickBuildOrder: [...sortByMenuOrder(backgrounds, "quickBuildOrder").keys()],
    ...backgroundData(items, classes)
  };
  return "\nconst privateBackgroundData = " + JSON.stringify(data) + ";\n";
}

function renderBackgroundData(backgrounds, classes) {
  if ([...backgrounds.values()].some(bg => bg.source === "private")) throw new ContentError("公開背景產物不可包含私人背景");
  const ids = [...backgrounds.keys()];
  const { rules, text } = backgroundData(backgrounds, classes);
  const entries = map => ids.map(id => `  ${JSON.stringify(id)}: ${JSON.stringify(map[id])}`).join(",\n");
  const source = `// ${OUTPUT_NAME}：由 npm run build 從 content/srd/backgrounds 的背景內容檔產生，請勿手動修改。
// backgroundRules：各背景的結構化規則（來源、屬性 ID、專長 ID 與魔法學徒法術列表、技能 ID、工具或工具組、裝備項目與金幣）。
// backgroundText：建置組好的顯示文字（技能含提示框 HTML；toolGroup 為擇一工具組的名稱；equipmentAItems 為裝備 A 各項，與規則的 items 同序）。
const backgroundRules = (() => {
  const rules = {
${entries(rules)}
  };
  if (typeof privateBackgroundData === "undefined") return rules;
  return Object.fromEntries(privateBackgroundData.order.map(id => [id, privateBackgroundData.rules[id] || rules[id]]));
})();

const backgroundText = {
${entries(text)}
};
if (typeof privateBackgroundData !== "undefined") Object.assign(backgroundText, privateBackgroundData.text);
`;
  // 確認產生的程式執行結果與資料相同。
  const context = {};
  vm.runInNewContext(`${source}\nthis.result = { backgroundRules, backgroundText };`, context);
  if (JSON.stringify(context.result) !== JSON.stringify({ backgroundRules: rules, backgroundText: text })) throw new ContentError(`${OUTPUT_NAME}：產生結果與資料不同`);
  return source;
}

// 寫入產生檔；stampIndex 為 true 時一併更新 index.html 的快取版本。內容沒變時不改檔案。回傳有變更的檔名。
function writeBackgroundData(backgrounds, classes, { stampIndex = false } = {}) {
  const source = renderBackgroundData(backgrounds, classes);
  const changed = [];
  const html = fs.readFileSync(INDEX_FILE, "utf8");
  const updated = stampScriptVersion(html, OUTPUT_NAME, contentVersion(source));
  writeIfChanged(OUTPUT_FILE, source, changed);
  if (stampIndex && updated !== html) {
    fs.writeFileSync(INDEX_FILE, updated);
    changed.push("index.html");
  }
  return changed;
}

module.exports = { renderBackgroundData, renderPrivateBackgrounds, writeBackgroundData, backgroundRules, backgroundFeatName };
