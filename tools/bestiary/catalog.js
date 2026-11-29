// 在 Node 執行網站的 bestiary.js（獨立 vm 沙箱），拿同一支資料卡產生器來檢查、核對（建置、M3 的寫回與核對腳本共用）。
// 傳入建置中的資料（不讀舊的產生檔）：rows（清單列）、labels（傷害類型、狀態、語言、類型標籤）、data（{ creatures, shared }）；
// 法術名取自建置中的法術目錄（spell-list.js 的 SpellCatalog.getReferenceSpell）。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT, loadSpellCatalog, loadConditionLabels, loadLanguageOptions } = require("../content/site-sources");

// 網站讀取的名稱表（bestiaryLabels）：傷害類型與狀態沿用網站，語言是網站語言清單加上 _shared.yaml 的 labels.languages。
function siteLabels(shared) {
  const { base, rare } = loadLanguageOptions();
  return {
    damage: { ...loadSpellCatalog().damageTypeLabels },
    condition: { ...loadConditionLabels() },
    language: { ...Object.fromEntries([...base, ...rare].map(option => [option.value, option.label])), ...shared.labels.languages },
    tag: { ...shared.labels.tags }
  };
}

function loadBestiaryCatalog({ rows, labels, data }) {
  const globals = { bestiaryIndex: { creatures: rows, dataFile: "" }, bestiaryLabels: labels, bestiaryData: data, SpellCatalog: loadSpellCatalog() };
  globals.window = globals;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "bestiary.js"), "utf8"), globals, { filename: "bestiary.js" });
  return globals.BestiaryCatalog;
}

module.exports = { siteLabels, loadBestiaryCatalog };
