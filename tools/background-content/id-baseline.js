// 背景的持久化 ID 基準檔（根目錄 background-id-baseline.json）：背景 ID 會寫進存檔、JSON、分享網址與購點紀錄，不見或改名就讓建置失敗。
"use strict";
const path = require("path");
const fs = require("fs");
const { ROOT } = require("../content/site-sources");
const { compareBaseline } = require("../content/baseline");

const BASELINE_FILE = path.join(ROOT, "background-id-baseline.json");
const CATEGORIES = Object.freeze({ backgrounds: "背景 ID" });

function checkBackgroundIdBaseline(backgrounds, { update = false, privatePack = false } = {}) {
  const file = privatePack ? path.join(ROOT, "content", "private", "background-id-baseline.json") : BASELINE_FILE;
  const ids = [...backgrounds.values()].filter(bg => (bg.source === "private") === privatePack).map(bg => bg.id).sort();
  if (privatePack && !ids.length && !fs.existsSync(file)) return [];
  return compareBaseline(file, { backgrounds: ids }, CATEGORIES, { update });
}

module.exports = { checkBackgroundIdBaseline };
