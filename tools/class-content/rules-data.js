// 網站讀取的職業機制資料（class-content.generated.js 的 classRules）：內容檔去掉說明文字後的結構化資料，
// 由 character-rules.js 等網站程式計算資源次數、法術位、特性表數值、跑團數值、選項與動作。
"use strict";
const { renderInline, tableValuesByLevel, slotCreationRows } = require("../content/markdown");
const { orderedSubclasses } = require("./render");
const { getPickFields, getSpellChoiceKeys } = require("./load");
const { equipmentRules } = require("./equipment");

const { loadCoreRules } = require("../core-rules");
// 只供職業頁與跑團說明使用的文字與排版欄位：機制資料不含這些欄位。
const TEXT_FIELDS = new Set(["text", "reference", "referenceEn", "tabletop", "summary", "attackSummary", "afterFeatChoice", "collapsible", "tables", "mount"]);

function stripText(value) {
  if (Array.isArray(value)) return value.map(stripText);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !TEXT_FIELDS.has(key))
    .map(([key, item]) => [key, stripText(item)]));
}

// 選項的 text 是勾選框說明，網站程式不需要；select 只保留 ID 與選項（值、名稱）。
// 選擇（picks）補上存檔欄位 ID 與最多欄位數，網站不必再推算。
function featureRules(feature, classDef) {
  const rules = stripText(feature);
  if (feature.state) rules.state = { ...feature.state };
  if (feature.surgeTable) rules.surgeTable = feature.surgeTable;
  feature.parts?.forEach((part, index) => {
    if (part.state) rules.parts[index].state = { ...part.state, label: part.name, start: { resource: part.actions[0].resource } };
  });
  if (rules.options) rules.options = rules.options.map(option => stripText(option));
  if (rules.select) {
    const { id, choices, castManifestation, rollTable, fallbackSave } = feature.select;
    rules.select = { id, choices, ...(castManifestation ? { castManifestation } : {}), ...(rollTable ? { rollTable } : {}), ...(fallbackSave ? { fallbackSave } : {}) };
  }
  if (rules.picks) rules.picks = rules.picks.map(pick => ({ ...pick, fields: getPickFields(classDef, feature, pick) }));
  if (rules.spellChoices) rules.spellChoices = { recover: "long", ...rules.spellChoices, keys: getSpellChoiceKeys(feature) };
  // 生成法術位表：網站拿到結構化的列（tabletop-resource-pools.js 的 getFontOfMagicContext 讀），表格本身只寫在能力文字。
  if (rules.slotCreation) rules.slotCreation = slotCreationRows(feature, `${classDef.file} ${feature.id}`);
  return rules;
}

// 創角資訊欄位的純文字（PDF 用）：行尾「\」換行改為「,」，提示框與粗體只留文字。
function profileText(text, where) {
  return text.split("\\\n").map(line => renderInline(line, {}, where)).join(",").replace(/<[^>]+>/g, "");
}

// 只有文字的等級補充說明（沒有 name）沒有機制，不輸出。
function namedFeatures(features, classDef) {
  return features.filter(feature => feature.name).map(feature => featureRules(feature, classDef));
}

// fromTable 在建置時由表格組成各等級可用的文字，網站照一般 byLevel 讀取。
function siteValues(classDef) {
  const features = [classDef, ...classDef.subclasses].flatMap(owner => owner.features);
  return Object.fromEntries(Object.entries(classDef.values || {}).map(([name, value]) => [name, value.fromTable
    ? { byLevel: tableValuesByLevel(features, value.fromTable, `${classDef.file} values.${name}`) }
    : value]));
}

// appendixHtml：render.js 依附錄、小節順序產生的小節內文 HTML（選擇卡片與跑團說明使用）。
function classRules(classDef, appendixHtml = []) {
  const { abilityCodes } = loadCoreRules();
  return {
    id: classDef.id,
    name: classDef.name,
    // 兼職時特性視窗職業頁籤的縮寫（全名 → medium → narrow）。
    ...(classDef.shortName ? { shortName: classDef.shortName } : {}),
    maxLevel: classDef.maxLevel,
    subclassLevel: classDef.subclassLevel,
    defaultSubclass: classDef.defaultSubclass,
    hitDie: classDef.hitDie,
    saves: classDef.saves.map(name => abilityCodes[name]),
    spellcasting: classDef.spellcasting.progression,
    // 職業通常用的施法屬性（屬性代號）：只用來提示，角色的施法屬性照舊由玩家選（兼職 C6，12-02）。
    ...(classDef.spellcasting.ability ? { spellcastingAbility: abilityCodes[classDef.spellcasting.ability] } : {}),
    profile: {
      weapons: profileText(classDef.weapons, `${classDef.file} weapons`),
      armor: profileText(classDef.armor, `${classDef.file} armor`)
    },
    // 起始裝備（職業頁的（A）（B）與快速創角加入物品欄）。
    equipment: equipmentRules(classDef),
    // 創角的技能選擇與熟練機制資料（快速創角、武器與護甲熟練、武器精通可選的武器、職業工具欄位）。
    skills: classDef.skills,
    ...(classDef.proficiencies ? { proficiencies: classDef.proficiencies } : {}),
    // 兼職：關鍵屬性（先決條件；all 全部、any 擇一，屬性代號）與之後加入這個職業時取得的熟練（形狀同內容檔的 multiclass）。
    primaryAbility: Object.fromEntries(Object.entries(classDef.primaryAbility).map(([mode, names]) => [mode, names.map(name => abilityCodes[name])])),
    ...(classDef.multiclass ? { multiclass: classDef.multiclass } : {}),
    progression: classDef.progression || {},
    values: siteValues(classDef),
    features: namedFeatures(classDef.features, classDef),
    // 升級額外戲法選單（等級、標籤）：有名稱的能力與無名補充段落都可以寫 cantripChoiceLabel。
    cantripChoices: classDef.features.filter(feature => feature.cantripChoiceLabel)
      .map(feature => ({ level: feature.level, label: feature.cantripChoiceLabel })).sort((a, b) => a.level - b.level),
    // 子職（預設子職在前）：網站的子職選單依此順序。
    subclasses: orderedSubclasses(classDef).map(subclass => ({
      id: subclass.id,
      name: subclass.name,
      shortName: subclass.shortName,
      ...(subclass.pdfName ? { pdfName: subclass.pdfName } : {}),
      ...(subclass.spellSourceKey ? { spellSourceKey: subclass.spellSourceKey } : {}),
      ...(subclass.pack === "private" ? { source: "private" } : {}),
      ...(subclass.srd ? { hasSrd: true } : {}),
      // 子職讓不會施法的職業施法（"third"，形狀同職業的 spellcasting）；SRD 子職都沒有。
      ...(subclass.spellcasting ? { spellcasting: subclass.spellcasting.progression,
        // 成為施法者（B2）：法術清單、施法屬性、戲法與準備法術的每級數字（{ 等級: 數量 }）；自創子職掛上時同一個形狀。
        spellcastingRules: { list: subclass.spellcasting.list, ability: subclass.spellcasting.ability,
          ...(subclass.spellcasting.changeNote ? { changeNote: subclass.spellcasting.changeNote } : {}),
          cantrips: { ...(subclass.spellcasting.cantrips || {}) }, prepared: { ...subclass.spellcasting.prepared } } } : {}),
      features: namedFeatures(subclass.features, classDef)
    })),
    appendix: (classDef.appendix || []).map((item, index) => ({
      name: item.name,
      ...(item.kind ? { kind: item.kind } : {}),
      parts: (item.parts || []).map((part, partIndex) => ({ ...stripText(part), html: appendixHtml[index]?.[partIndex] ?? "" }))
    }))
  };
}

module.exports = { classRules };
