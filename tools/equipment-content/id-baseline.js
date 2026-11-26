// 裝備的持久化 ID 基準檔（equipment-id-baseline.json）：物品欄品項的 ID 是裝備說明的中文品名，寫進物品欄存檔（itemId），
// 也是攜帶物品文字整理成標籤時對照的品名；不見或改名就讓建置失敗。目錄 ID 由網站的 inventory.js 從商店品項算出（loadEquipment 的 catalogIds）。
"use strict";
const path = require("path");
const { ROOT } = require("../content/site-sources");
const { compareBaseline } = require("../content/baseline");

const BASELINE_FILE = path.join(ROOT, "equipment-id-baseline.json");

function checkEquipmentIdBaseline({ catalogIds }, options) {
  return compareBaseline(BASELINE_FILE, { items: catalogIds }, { items: "物品欄品項（裝備品名）" }, options);
}

module.exports = { checkEquipmentIdBaseline };
