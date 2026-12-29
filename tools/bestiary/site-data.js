// 網站讀取的怪物資料庫：npm run build 由 content/srd/bestiary 產生根目錄的兩個檔案（衍生產物，不提交）。
// - bestiary-index.generated.js（index.html 同步 defer 載入）：bestiaryIndex（清單用的列 creatures 與延遲載入的檔名 dataFile）、
//   bestiaryLabels（傷害類型、狀態、語言、類型標籤的中文名）、bestiaryBeasts（野獸 type: beast 的完整結構 creatures 與共用句 shared：
//   德魯伊荒野形態的規則同步讀）。
// - bestiary-data.generated.js（第一次需要時才載入，離線版內嵌）：bestiaryData（creatures：野獸以外每隻的完整結構與中文句；shared：共用句）。
// 資料卡不在建置時先做好 HTML，而是由網站的 bestiary.js 在瀏覽器裡畫（之後的自訂生物共用同一支）；建置已用同一支把每隻都畫過一次（load.js）。
// index.html 載入 bestiary-index.generated.js 的快取版本（?v=）是檔案內容的雜湊，只在上線建置（--stamp-version）時改寫。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { writeIfChanged, contentVersion, stampScriptVersion } = require("../content/output");

const INDEX_NAME = "bestiary-index.generated.js";
const DATA_NAME = "bestiary-data.generated.js";
const INDEX_FILE = path.join(ROOT, "index.html");

const lines = (ids, map) => ids.map(id => `    ${JSON.stringify(id)}: ${JSON.stringify(map[id])}`).join(",\n");

function renderData(data) {
  const ids = Object.keys(data.creatures);
  const source = `// ${DATA_NAME}：由 npm run build 從 content/srd/bestiary 產生，請勿手動修改。
// 怪物資料庫的完整資料（SRD 5.2.1 繁中翻譯，CC BY 4.0）：creatures 是野獸以外每隻的結構與中文句（野獸在 bestiary-index.generated.js），shared 是共用句；資料卡由 bestiary.js 畫。
// 網頁版在第一次需要時才載入（BestiaryCatalog.load()），離線版內嵌。
globalThis.bestiaryData = {
  creatures: {
${lines(ids, data.creatures)}
  },
  shared: ${JSON.stringify(data.shared)}
};
`;
  const context = {};
  vm.runInNewContext(source, context);
  if (JSON.stringify(context.bestiaryData) !== JSON.stringify(data)) throw new ContentError(`${DATA_NAME}：產生結果與資料不同`);
  return source;
}

function renderIndex(rows, labels, beasts, dataSource) {
  const index = { creatures: rows, dataFile: `${DATA_NAME}?v=${contentVersion(dataSource)}` };
  const source = `// ${INDEX_NAME}：由 npm run build 從 content/srd/bestiary 產生，請勿手動修改。
// bestiaryIndex：清單用的列（id、中文名、英文名、體型、類型、標籤、CR、陣營、智力、集群、有沒有飛行／游泳速度，依 CR 排序）與完整資料的檔名（dataFile，延遲載入）。
// bestiaryLabels：資料卡用的名稱（傷害類型、狀態、語言、類型標籤）。
// bestiaryBeasts：野獸（type: beast）的完整結構與共用句（SRD 5.2.1 繁中翻譯，CC BY 4.0），德魯伊荒野形態同步讀，不等延遲載入。
// 網站經 bestiary.js 的 BestiaryCatalog 讀取。
globalThis.bestiaryIndex = {
  creatures: [
${rows.map(row => `    ${JSON.stringify(row)}`).join(",\n")}
  ],
  dataFile: ${JSON.stringify(index.dataFile)}
};

globalThis.bestiaryLabels = ${JSON.stringify(labels)};

globalThis.bestiaryBeasts = {
  creatures: {
${lines(Object.keys(beasts.creatures), beasts.creatures)}
  },
  shared: ${JSON.stringify(beasts.shared)}
};
`;
  const context = {};
  vm.runInNewContext(source, context);
  if (JSON.stringify({ index: context.bestiaryIndex, labels: context.bestiaryLabels, beasts: context.bestiaryBeasts }) !== JSON.stringify({ index, labels, beasts })) throw new ContentError(`${INDEX_NAME}：產生結果與資料不同`);
  return source;
}

function renderBestiarySources(bestiary) {
  const { creatures, shared } = bestiary.data;
  if (bestiary.browse || Object.values(creatures).some(creature => creature.source !== "srd") || bestiary.rows.some(row => !Object.hasOwn(creatures, row.id))) {
    throw new ContentError("公開怪物產物不可包含私人怪物、私人查閱資料或未收錄的清單列");
  }
  const isBeast = id => creatures[id].type === "beast";
  const pick = test => Object.fromEntries(Object.keys(creatures).filter(test).map(id => [id, creatures[id]]));
  const dataSource = renderData({ creatures: pick(id => !isBeast(id)), shared });
  const indexSource = renderIndex(bestiary.rows, bestiary.labels, { creatures: pick(isBeast), shared }, dataSource);
  return { indexSource, dataSource };
}

// 寫入產生檔；stampIndex 為 true 時一併更新 index.html 的快取版本。內容沒變時不改檔案。回傳有變更的檔名。
function writeBestiaryData(bestiary, { stampIndex = false } = {}) {
  const { indexSource, dataSource } = renderBestiarySources(bestiary);
  const changed = [];
  const html = fs.readFileSync(INDEX_FILE, "utf8");
  const updated = stampScriptVersion(html, INDEX_NAME, contentVersion(indexSource));
  writeIfChanged(path.join(ROOT, INDEX_NAME), indexSource, changed);
  writeIfChanged(path.join(ROOT, DATA_NAME), dataSource, changed);
  if (stampIndex && updated !== html) {
    fs.writeFileSync(INDEX_FILE, updated);
    changed.push("index.html");
  }
  return changed;
}

function renderPrivateBestiaryData(bestiary) {
  if (!bestiary?.rows.length && !bestiary?.browse) return "";
  const data = { rows: bestiary.rows, creatures: bestiary.data.creatures };
  if (bestiary.privateLabels) data.labels = bestiary.privateLabels;
  if (bestiary.browse) data.browse = bestiary.browse;
  return `\nglobalThis.privateBestiaryData = ${JSON.stringify(data)};\n`;
}

function renderPrivateBestiaryDescriptions(descriptions) {
  return Object.keys(descriptions).length ? `\nglobalThis.privateBestiaryDescriptions = ${JSON.stringify(descriptions)};\n` : "";
}

module.exports = { renderBestiarySources, writeBestiaryData, renderPrivateBestiaryData, renderPrivateBestiaryDescriptions, INDEX_NAME, DATA_NAME };
