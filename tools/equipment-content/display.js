// 數值轉成裝備圖鑑與搜尋詳情共用的顯示資料。防具與武器清單保留既有文字格式。
"use strict";
const { loadCoreRules } = require("../core-rules");
const { spellLabel } = require("./shop-items");

function formatPrice({ amount, currency }, compact = false) {
  return `${amount}${compact && amount >= 10 ? "" : " "}${loadCoreRules().currency.labels[currency]}`;
}

function formatWeight(weight, zero = "--") {
  if (weight === 0) return zero;
  return `${weight === 0.25 ? "1/4" : weight === 0.5 ? "1/2" : weight} 磅`;
}

function armorDisplay(entry) {
  return { ...entry, 重量: formatWeight(entry.重量), 價格: formatPrice(entry.價格, true) };
}

function noteDisplay(entry, ability) {
  const { name, variants, spellPrices, tableHeader, weightNote } = entry;
  const meta = variants ? "多種" : spellPrices
    ? spellPrices.map(item => `${spellLabel(item.spellLevel)} ${formatPrice(item.price)}`).join("；")
    : formatPrice(entry.price);
  const lines = [];
  if (ability) lines.push(`屬性：${loadCoreRules().abilities[ability]}`);
  const varyingWeight = variants?.some(item => item.weight !== variants[0].weight);
  if (!tableHeader) {
    const weight = varyingWeight ? "多種" : formatWeight(variants ? variants[0].weight : entry.weight, "無");
    lines.push(`重量：${weight}${weightNote ? `（${weightNote}）` : ""}`);
  }
  lines.push(entry.description);
  const data = { name, meta, description: lines.join("\n") };
  if (tableHeader) {
    const bundled = Boolean(variants[0].bundle);
    if (bundled) data.tableCaption = `${name}表`;
    else data.description += `\n${name}表`;
    data.headers = [tableHeader, ...(bundled ? ["數量", "存儲"] : []), "重量", "價格"];
    data.variants = variants.map(item => ({
      name: item.name,
      cells: [...(bundled ? [item.bundle, item.storage] : []), formatWeight(item.weight), formatPrice(item.price)]
    }));
  } else if (variants) {
    data.variants = variants.map(item => ({
      name: item.name,
      meta: formatPrice(item.price) + (varyingWeight ? `，${item.weight}磅` : "")
    }));
  }
  return data;
}

function noteSections({ notes, shop, inventory }) {
  return Object.fromEntries(Object.entries(notes.sections).map(([key, section]) => {
    const tool = shop.noteSections[key].category === "tool";
    const items = section.items.map(entry => noteDisplay(entry, tool && inventory.itemActions[entry.name]?.check?.ability));
    return [key, { intro: section.intro || "", items }];
  }));
}

module.exports = { formatPrice, formatWeight, armorDisplay, noteSections };
