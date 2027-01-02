// 建置讀取的既有網站資料：專案根目錄、提示框詞表（[[名稱]]，野獸名取自建置中的怪物內容）、德魯伊野獸清單，以及背景檢查用的技能、內容來源標籤、工具（取自建置中的裝備內容）與 index.html 選單。
// 網站資料檔照網站載入方式整份執行（獨立的 vm 沙箱，沒有 document），再讀取頂層常數或檔案公開的全域；不截取原始碼。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { parseDocument, DomUtils } = require("htmlparser2");
const { loadUserContent } = require("../user-content-scripts");

const ROOT = path.resolve(__dirname, "../..");

// 執行網站資料檔，回傳 names 列出的頂層常數，以及檔案指派到全域的值（globals）。
// 以 IIFE 掛在 window 上的檔案（例如 character-rules.js）讓 window 指向沙箱本身。
function runSiteScript(file, names = [], globals = {}) {
  globals.window = globals;
  const values = vm.runInNewContext(`${fs.readFileSync(path.join(ROOT, file), "utf8")}\n;({ ${names.join(", ")} });`, globals, { filename: file });
  return { ...values, globals };
}

// 建置時讀取本次 YAML，不需執行前端的提示框或狀態介面。
const referenceData = () => require("../reference-data").loadReferenceData();
let tipTables = null;
function loadTipTables() {
  if (tipTables) return tipTables;
  const { entries: skills, aliases } = referenceData().tips;
  const conditions = new Map(referenceData().conditions.map(condition => [condition.zh, condition.key]));
  // 法術召喚物（summon，例如異界坐騎）不列在怪物資料的清單，也不當成 [[名稱]]（和網站的 {生物名稱} 一樣）。
  const beasts = new Map(loadBestiaryRows().filter(row => !row.summon).map(row => [row.name, row.id]));
  tipTables = { skills: new Set([...Object.keys(skills), ...Object.keys(aliases)]), conditions, beasts };
  return tipTables;
}

// 怪物資料庫（content/srd/bestiary）的清單列：建置載入資料庫後以 useBestiaryContent 指定，不讀舊的產生檔；
// 建置以外的呼叫（例如回歸測試直接產生職業頁）沒有指定時，自行讀取內容檔、只算清單列（完整檢查要先有法術目錄，在建置裡做）。
let bestiaryRows = null;
function useBestiaryContent(bestiary) {
  bestiaryRows = bestiary.rows;
  tipTables = null;
}
function loadBestiaryRows() {
  if (!bestiaryRows) {
    const { indexRow, sortRows, BESTIARY_DIR } = require("../bestiary/load");
    const { readYamlFile, listYaml } = require("./yaml");
    useBestiaryContent({ rows: sortRows(listYaml(BESTIARY_DIR).filter(file => path.basename(file) !== "_shared.yaml").map(file => indexRow(readYamlFile(file)))) });
  }
  return bestiaryRows;
}

const crValue = cr => String(cr).includes("/") ? String(cr).split("/").reduce((a, b) => Number(a) / Number(b)) : Number(cr);
const crOrderOf = beasts => [...new Set(beasts.map(beast => beast.cr))].sort((a, b) => crValue(a) - crValue(b));

// 荒野形態的野獸清單與 CR 順序（職業頁「查看其他動物」）：怪物資料庫的清單列，用網站同一個判斷與排序
// （character-rules.js 的 isDruidWildShapeCandidate、sortDruidBeastForms；跑團的 getDruidBeastForms() 也是）。
function loadWildShapeBeasts() {
  const { isDruidWildShapeCandidate, sortDruidBeastForms } = loadCharacterRules();
  const beasts = sortDruidBeastForms(loadBestiaryRows().filter(isDruidWildShapeCandidate)
    .map(row => ({ key: row.id, label: row.name, cr: String(row.cr), ...(row.fly ? { hasFlight: true } : {}) })));
  return { beasts, crOrder: crOrderOf(beasts) };
}

// 只供查閱的野獸（職業頁「查看其他動物」的第二層收合）：怪物資料庫裡類型為野獸、但不在荒野形態清單的野獸（集群不列），依 CR 分組。
// 這些野獸無法用荒野形態變身，跑團模式不顯示。
function loadReferenceOnlyBeasts() {
  const { isDruidWildShapeCandidate } = loadCharacterRules();
  const beasts = loadBestiaryRows().filter(row => row.type === "beast" && !row.swarm && !isDruidWildShapeCandidate(row))
    .map(row => ({ key: row.id, label: row.name, cr: String(row.cr) }));
  return { beasts, crOrder: crOrderOf(beasts) };
}

// 只帶入本次建置中的共用規則，dev-server 重建時一併刷新沙箱。
let characterRules = null;
function loadCharacterRules() {
  const CoreRules = require("../core-rules").loadCoreRules();
  if (characterRules?.CoreRules !== CoreRules) {
    const { UserFormulas } = runSiteScript("user-content-formulas.js", ["UserFormulas"]);
    characterRules = runSiteScript("character-rules.js", [], { CoreRules, UserFormulas }).globals;
  }
  return characterRules;
}

// 跑團按鈕骰式的檢查（user-content-templates.js 的 parseDiceTemplate，純函式）：專長內容檔的 actions[].dice 和角色卡自訂專長用同一個。
let userContentApi = null;
function loadUserContentApi() {
  if (!userContentApi) {
    const globals = { getFeatTypes: loadCharacterRules().getFeatTypes };
    globals.window = globals;
    userContentApi = loadUserContent(vm.createContext(globals));
  }
  return userContentApi;
}
const loadDiceTemplateParser = () => loadUserContentApi().parseDiceTemplate;

// 自訂內容說明的數值名稱（user-content-templates.js 的 TEXT_NAMES 與舊名稱別名：{熟練}、{力量DC}…）：describeUserText 認得就換成文字。
// 怪物資料庫的中文名（之後的 {生物名稱}）不得和這些名稱相撞。
const isUserTextName = name => loadUserContentApi().describeUserText(`{${name}}`) !== `{${name}}`;

function loadConditionLabels() {
  return referenceData().labels;
}

// 技能 ID（character-rules.js 的 CharacterSkillAbilities：中文名 → 屬性）。
const loadSkillAbilities = () => loadCharacterRules().CharacterSkillAbilities;
// 內容檔 advantage 可寫的擲骰（技能 ID、「先攻」、「力量豁免」等六項豁免；character-rules.js 的 CharacterRollModeTargets）。
const loadRollModeTargets = () => loadCharacterRules().CharacterRollModeTargets;

// 內容來源的顯示標籤與說明（character-rules.js 的 getContentSourceLabel、getContentSourceNotice，例如 extended →「擴充」），
// 以及加上標籤的名稱（formatContentSourceName，例如「耕者(擴充)」）。
const contentSourceLabel = source => loadCharacterRules().getContentSourceLabel(source);
const contentSourceName = (name, source, tags) => loadCharacterRules().formatContentSourceName(name, source, tags);
const contentSourceNotice = source => loadCharacterRules().getContentSourceNotice(source);

// 傷害類型的顯示名稱（character-rules.js 的 getDamageTypeLabel，例如 poison →「毒素」）。
const damageTypeLabel = id => loadCharacterRules().getDamageTypeLabel(id);

// 專長類別的顯示名稱（character-rules.js 的 getFeatTypeLabel，例如 origin →「起源」／「起源專長」）。
const featTypeLabel = type => loadCharacterRules().getFeatTypeLabel(type);
// 專長類別的等級門檻（character-rules.js 的 getFeatTypeMinLevel，例如 epic → 19）。
const featTypeMinLevel = type => loadCharacterRules().getFeatTypeMinLevel(type);

// 法術目錄（spell-list.js 的 SpellCatalog）：種族法術的 ID、環階與中文名。
// 資料來自建置中的法術內容檔：建置先以 useSpellContent 指定 spell-content.generated.js 的原始碼（不必先寫檔）。
let spellContentSource = null;
let spellCatalog = null;
function useSpellContent(source) {
  spellContentSource = source;
  spellCatalog = null;
}
function loadSpellCatalog() {
  if (spellContentSource === null) throw new Error("法術目錄尚未建置：先載入法術內容檔（useSpellContent）");
  if (!spellCatalog) {
    const globals = {};
    vm.runInNewContext(`${spellContentSource}\n${fs.readFileSync(path.join(ROOT, "spell-list.js"), "utf8")}`, globals, { filename: "spell-list.js" });
    spellCatalog = globals.SpellCatalog;
  }
  return spellCatalog;
}

// 裝備與工具（content/srd/equipment）：建置先載入裝備內容檔，再以 useEquipmentContent 指定產物的原始碼（不讀舊的產生檔）。
// 建置以外的呼叫（例如回歸測試直接產生職業頁）沒有指定時，自行讀取內容檔。
let equipmentSources = null;
let equipmentData = null;
let toolCatalog = null;
function useEquipmentContent(sources) {
  equipmentSources = sources;
  equipmentData = null;
  toolCatalog = null;
}
function loadEquipmentSources() {
  if (!equipmentSources) useEquipmentContent(require("../equipment-content/load").loadEquipment().sources);
  return equipmentSources;
}
// 執行產物原始碼（獨立的 vm 沙箱），回傳指派到全域的值。
function runGeneratedSource(source, filename) {
  const globals = {};
  globals.window = globals;
  vm.runInNewContext(source, globals, { filename });
  return globals;
}

// 套組名稱（equipment-content.generated.js 的 EQUIPMENT_PACK_CONTENTS）：職業起始裝備的套組加上內容物提示框。
const loadPackNames = () => new Set(Object.keys(loadEquipmentData().EQUIPMENT_PACK_CONTENTS));

// 工具目錄（tool-content.generated.js 的 ToolProficiencyCatalog：工具名稱與工具組）。
function loadToolCatalog() {
  toolCatalog ||= runGeneratedSource(loadEquipmentSources().tools, "tool-content.generated.js").ToolProficiencyCatalog;
  return toolCatalog;
}

// 網站的語言清單（sheet-utils.js 的 BASE_LANGUAGE_OPTIONS、RARE_LANGUAGE_OPTIONS）；只讀不複製。
function loadLanguageOptions() {
  const { BASE_LANGUAGE_OPTIONS: base, RARE_LANGUAGE_OPTIONS: rare } = runSiteScript("sheet-utils.js", ["BASE_LANGUAGE_OPTIONS", "RARE_LANGUAGE_OPTIONS"]);
  return { base, rare };
}

// 核對表單是否支援 YAML 的選項，快速創角也沿用靜態陣營選單。首頁有變才重解析。
let indexSource;
let indexSelects;
function indexSelect(id) {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  if (html !== indexSource) {
    const selects = DomUtils.getElementsByTagName("select", parseDocument(html).children);
    indexSelects = new Map(selects.filter(select => select.attribs.id).map(select => {
      const entries = DomUtils.getElementsByTagName("option", select.children)
        .filter(option => Object.hasOwn(option.attribs, "value"))
        .map(option => ({ value: option.attribs.value, label: DomUtils.textContent(option) }));
      return [select.attribs.id, { select, entries }];
    }));
    indexSource = html;
  }
  return indexSelects.get(id) ?? null;
}

function readIndexSelectOptions(id) {
  return indexSelect(id)?.entries ?? null;
}

// 選項由目錄填入。表單仍須有可保存的欄位，血統還要由正確的種族控制顯示。
function checkCatalogSelects(races) {
  const { ContentError } = require("./errors");
  function check(id, owner, empty = false) {
    const entry = indexSelect(id);
    const where = (owner ? owner.file + "：" : "") + "index.html #" + id;
    if (!entry || !Object.hasOwn(entry.select.attribs, "data-character-field")) {
      throw new ContentError(where + " 缺少可存檔的 select");
    }
    const { select, entries } = entry;
    let row = select.parent;
    while (row && !row.attribs?.["data-race-option-for"]) row = row.parent;
    if (owner && row?.attribs["data-race-option-for"] !== owner.id) {
      throw new ContentError(where + " 不在對應的種族選項列");
    }
    if (empty ? entries.length : entries.length !== 1 || entries[0].value !== "") {
      throw new ContentError(where + " 的內容選項由 YAML 產生，主選單與戲法只保留空白項，血統選單留空");
    }
  }
  for (const id of ["class", "background", "race"]) check(id);
  for (const race of races.values()) {
    if (!race.choice) continue;
    check(race.choice.id, race, true);
    for (const option of race.choice.options) {
      if (option.cantripChoice) check(option.cantripChoice.field, race);
    }
  }
}

// equipment-content.generated.js 的裝備清單（魔法物品檢查基本款用）；只讀不複製。
function loadEquipmentData() {
  equipmentData ||= runGeneratedSource(loadEquipmentSources().content.source, "equipment-content.generated.js");
  return equipmentData;
}

// 以本次建置的裝備資料建立獨立物品欄，供目錄 ID 比對與快速創角的起始裝備驗證使用。
function loadInventory(globals) {
  return runSiteScript("inventory.js", [], { ...globals }).globals.Inventory;
}
const loadInventoryCatalog = globals => loadInventory(globals).getCatalog();

// 魔法物品目錄（magic-items.js 的 MagicItemCatalog）：檢查裝備欄位的魔法款名稱用，規則來自建置中的內容檔。
function loadMagicItemCatalog(rules, baseLists) {
  const globals = { magicItemRules: rules, magicItemBaseLists: baseLists, magicItemLabels: { category: {}, group: {}, rarity: {} }, magicItemTextFile: "" };
  globals.window = globals;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "magic-items.js"), "utf8"), globals, { filename: "magic-items.js" });
  return globals.MagicItemCatalog;
}

// 怪物翻譯分批使用最高級距；與角色卡共用規則和判斷函式。
function loadBeastCompanionCriteria() {
  const { companion } = require("../feat-content/load").loadFeats().get("異獸之友");
  return loadCharacterRules().getBeastCompanionCriteria(companion, companion.crCaps[companion.crCaps.length - 1].level);
}

module.exports = { ROOT, crValue, loadBeastCompanionCriteria, loadDiceTemplateParser, isUserTextName, loadMagicItemCatalog, loadEquipmentData, useEquipmentContent, loadInventory, loadInventoryCatalog, useBestiaryContent, loadTipTables, loadWildShapeBeasts, loadReferenceOnlyBeasts, loadSkillAbilities, loadRollModeTargets, loadConditionLabels, contentSourceLabel, contentSourceName, contentSourceNotice, damageTypeLabel, featTypeLabel, featTypeMinLevel, useSpellContent, loadSpellCatalog, loadToolCatalog, loadPackNames, loadLanguageOptions, readIndexSelectOptions, checkCatalogSelects };
