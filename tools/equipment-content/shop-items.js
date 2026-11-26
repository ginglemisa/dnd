// 建置用：照網站 equipment-notes.js 整理商店品項的方式，從裝備內容檔算出 EQUIPMENT_SHOP_ITEMS（物品欄目錄 ID 的來源）。
// 網站在 DOMContentLoaded 時從裝備頁的 DOM 整理（武器、護甲表格與三段說明原文）；建置沒有 DOM，這裡照同樣的步驟走內容檔：
// 區塊依 shop.yaml 的 noteSections 順序（= 裝備頁版面順序），武器、護甲區塊的表格列取自 weapons.yaml、armor.yaml，
// 說明區塊把內文切成文字與 <table>，文字套用同一個品名價格的寫法、表格取 tbody 每一列。
// 兩邊要算出一樣的結果：validate-spell-search.js 的物品欄檢查比對網站的目錄 ID 與 equipment-id-baseline.json，建置比對這裡算的。
"use strict";
const { ContentError } = require("../content/errors");

const COPPER_RATES = Object.freeze({ 銅幣: 1, 銀幣: 10, 金幣: 100 });
// 與 equipment-notes.js 的 pricedNamePattern 相同。
const PRICED_NAME_PATTERN = /(^|[\n：，；])([ \t]*)([^（\n：，；]+?)（(?:(\d+)\s*(金幣|銀幣|銅幣)(?=[，；）])|((?:[^（）\n；]+?\s*\d+\s*(?:金幣|銀幣|銅幣)；)+[^（）\n；]+?\s*\d+\s*(?:金幣|銀幣|銅幣))(?=）)|(多種)(?=）))/gu;
// 武器表格（renderCatalogTable）的欄位：名稱、類型、傷害、屬性、精通、重量、價格；護甲：名稱、AC、力量需求、隱匿、重量、價格。
const WEAPON_SECTIONS = Object.freeze({ 簡易武器: ["simpleMelee", "simpleRanged"], 軍用武器: ["martialMelee", "martialRanged"] });
const ENTITIES = Object.freeze({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'" });

const parseWeight = (text) => {
  const value = String(text ?? "").trim();
  if (/^(?:無|-+)$/u.test(value)) return 0;
  const match = value.match(/^(\d+(?:\.\d+)?)(?:\/(\d+))?\s*磅(?:（[^）]*）)?$/u);
  return match ? Number(match[1]) / Number(match[2] || 1) : null;
};

// 表格儲存格的文字（textContent）：拿掉標籤、還原實體。
function cellText(html, where) {
  return html.replace(/<[^>]*>/g, "").replace(/&[#a-z0-9]+;/gi, entity => {
    if (!ENTITIES[entity]) throw new ContentError(`${where}：不認得的 HTML 實體 ${entity}`);
    return ENTITIES[entity];
  });
}

function deriveShopItems({ weapons, armor, notes, shop }) {
  const shopItems = [];
  const shopItemKeys = new Set();
  const addShopItem = (name, amount, currency, sectionInfo, group, variant = "", bundle = 0, weight = null) => {
    if (!sectionInfo) return;
    const key = variant ? `${name}|${variant}` : name;
    if (shopItemKeys.has(key)) return;
    shopItemKeys.add(key);
    const section = name === "盾牌" ? "盾牌" : sectionInfo.section;
    let category = sectionInfo.category;
    if (category === "gear") {
      category = shop.itemCategories[name]
        || shop.groupCategories[group]
        || (name.endsWith("套組") ? "pack" : "")
        || (variant ? "scroll" : "gear");
    }
    const item = { key, name, variant, amount: Number(amount), currency, copper: Number(amount) * COPPER_RATES[currency], category, section, group };
    const spellLevel = variant === "戲法" ? 0 : Number(variant.match(/^(\d+)\s*環$/u)?.[1]);
    if (variant && Number.isInteger(spellLevel)) item.spellLevel = spellLevel;
    if (bundle > 0) item.bundle = bundle;
    if (Number.isFinite(weight)) item.weight = weight;
    shopItems.push(item);
  };

  // 表格的一列（cells 為各格文字，headers 為表頭文字）。
  const addTableRow = (cells, headers, sectionInfo, group) => {
    const priceMatch = (cells[cells.length - 1] || "").trim().match(/^(\d+)\s*(金幣|銀幣|銅幣)$/u);
    if (!cells.length || !priceMatch) return;
    const quantityColumn = headers.indexOf("數量");
    const weightColumn = headers.indexOf("重量");
    const bundle = quantityColumn > 0 ? Number.parseInt(cells[quantityColumn], 10) : 0;
    const weight = weightColumn > 0 ? parseWeight(cells[weightColumn]) : null;
    addShopItem(cells[0].trim(), priceMatch[1], priceMatch[2], sectionInfo, group, "", bundle, weight);
  };

  const text = value => String(value ?? "--");
  for (const [title, sectionInfo] of Object.entries(shop.noteSections)) {
    if (WEAPON_SECTIONS[sectionInfo.section]) {
      const headers = ["名稱", "類型", "傷害", "屬性", "精通", "重量", "價格"];
      WEAPON_SECTIONS[sectionInfo.section].flatMap(list => weapons[list])
        .forEach(weapon => addTableRow([text(weapon.名稱), "", "", "", "", text(weapon.重量), text(weapon.價格)], headers, sectionInfo, ""));
      continue;
    }
    if (sectionInfo.category === "armor") {
      const headers = ["名稱", "AC", "力量需求", "隱匿", "重量", "價格"];
      [...armor.shield, ...armor.armor.filter(entry => entry.分類 === sectionInfo.section)]
        .forEach(entry => addTableRow([text(entry.名稱), "", "", "", text(entry.重量), text(entry.價格)], headers, sectionInfo, ""));
      continue;
    }
    const body = notes.sections[title];
    if (body === undefined) throw new ContentError(`content/srd/equipment/shop.yaml：noteSections 的「${title}」不是武器、護甲區塊，也不在 notes.yaml 的 sections`);
    let currentGroup = "";
    let currentGroupWeight = null;
    const where = `content/srd/equipment/notes.yaml sections.${title}`;

    const linkText = (value) => {
      let match;
      PRICED_NAME_PATTERN.lastIndex = 0;
      while ((match = PRICED_NAME_PATTERN.exec(value))) {
        const name = match[3].trim();
        const lineStart = value.lastIndexOf("\n", match.index + match[1].length - 1) + 1;
        const isVariantLine = value.slice(lineStart).trimStart().startsWith("變體：");
        const isLineStart = match[1] === "\n" || match[1] === "";
        if (match[7] && !isLineStart) continue;
        const after = value.slice(PRICED_NAME_PATTERN.lastIndex);
        const blockWeight = parseWeight(after.split(/\n\s*\n/u)[0].match(/^重量：(.+)$/mu)?.[1]);
        if (match[7]) {
          currentGroup = name;
          currentGroupWeight = blockWeight;
        } else if (match[6]) {
          currentGroup = "";
          match[6].split("；").forEach((part) => {
            const variant = part.trim().match(/^(.+?)\s*(\d+)\s*(金幣|銀幣|銅幣)$/u);
            if (variant) addShopItem(name, variant[2], variant[3], sectionInfo, "", variant[1].trim(), 0, blockWeight);
          });
        } else {
          if (!isVariantLine) currentGroup = "";
          const weight = isVariantLine
            ? parseWeight(after.match(/^，([^，；）]+)）/u)?.[1]) ?? (currentGroup ? currentGroupWeight : null)
            : blockWeight;
          addShopItem(name, match[4], match[5], sectionInfo, isVariantLine ? currentGroup : "", "", 0, weight);
        }
      }
    };

    const linkTable = (html) => {
      const headers = [...(html.match(/<thead\b[\s\S]*?<\/thead>/i)?.[0] || "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(cell => cellText(cell[1], where).trim());
      const tbody = html.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || "";
      for (const row of tbody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        addTableRow([...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => cellText(cell[1], where)), headers, sectionInfo, currentGroup);
      }
    };

    // 內文只能有文字和 <table>（網站逐一處理 div 底下的文字節點與表格）。
    body.split(/(<table\b[\s\S]*?<\/table>)/i).forEach((part, index) => {
      if (index % 2) linkTable(part);
      else if (/[<>]/.test(part)) throw new ContentError(`${where}：表格以外不可有 HTML 標籤`);
      else if (/&[#a-z0-9]+;/i.test(part)) throw new ContentError(`${where}：文字不可有 HTML 實體`);
      else linkText(part);
    });
  }
  return shopItems;
}

module.exports = { deriveShopItems };
