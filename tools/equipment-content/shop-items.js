// 從結構化商品直接建立商店清單。圖鑑與搜尋使用相同欄位，不讀取網站 HTML。
"use strict";
const { loadCoreRules } = require("../core-rules");
const { ContentError } = require("../content/errors");

function spellLabel(level) {
  return level === 0 ? "戲法" : `${level} 環`;
}

function deriveShopItems({ weapons, armor, notes, shop, inventory }) {
  const { labels, rates } = loadCoreRules().currency;
  const items = [];
  const names = new Set();
  const keys = new Set();

  // 商品、群組與變體共用品名空間。卷軸只有一個物品欄 ID，商店按環階分列。
  function reserve(name) {
    if (names.has(name)) throw new ContentError(`裝備品名「${name}」重複`);
    names.add(name);
  }

  function add({ name, price, weight, bundle, spellLevel }, source, group = "") {
    const layout = shop.noteSections[source];
    if (!layout) throw new ContentError(`shop.yaml noteSections 缺少「${source}」`);
    const variant = spellLevel === undefined ? "" : spellLabel(spellLevel);
    const key = variant ? `${name}|${variant}` : name;
    if (keys.has(key)) throw new ContentError(`商店品項「${key}」重複`);
    keys.add(key);
    if (!price || weight === undefined) throw new ContentError(`商店品項「${key}」須有價格與重量`);
    const category = shop.itemCategories[name] || shop.groupCategories[group]
      || (Object.hasOwn(inventory.packs, name) ? "pack" : variant ? "scroll" : layout.category);
    const { amount, currency: coin } = price;
    const item = { key, name, variant, amount, currency: labels[coin], copper: amount * rates[coin],
      category, section: layout.section, group };
    if (variant) item.spellLevel = spellLevel;
    if (bundle) item.bundle = bundle;
    item.weight = weight;
    items.push(item);
  }

  for (const weapon of weapons.weapons) {
    reserve(weapon.name);
    if (weapon.category !== "special") add(weapon, weapon.category);
  }
  for (const entry of [...armor.shield, ...armor.armor]) {
    reserve(entry.名稱);
    if (entry.分類 !== "特殊") add({ name: entry.名稱, price: entry.價格, weight: entry.重量 }, entry.分類);
  }
  for (const [section, { items }] of Object.entries(notes.sections)) {
    for (const entry of items) {
      reserve(entry.name);
      if (entry.variants) {
        for (const child of entry.variants) {
          reserve(child.name);
          add(child, section, entry.name);
        }
      } else if (entry.spellPrices) {
        for (const price of entry.spellPrices) add({ ...price, name: entry.name, weight: entry.weight }, section);
      } else {
        add(entry, section);
      }
    }
  }
  return items;
}

module.exports = { deriveShopItems, spellLabel };
