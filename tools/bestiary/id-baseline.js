// 怪物資料庫的持久化 ID 基準檔（根目錄 bestiary-id-baseline.json）：
// - creatures：生物 id（SRD slug，和現有 91 隻同一套），之後的異獸夥伴（5b）、書籤、{生物名稱} 與跑團會寫進存檔或裝置。
// - entries：「id:條目 id」，之後跑團按鈕的 key 會用到。
// 不見或改名就讓建置失敗；確實要新增（M3 每批翻譯）、移除或改名時（移除／改名須先處理舊資料相容），執行 npm run build -- --update-id-baseline。
"use strict";
const path = require("path");
const { ROOT } = require("../content/site-sources");
const { compareBaseline } = require("../content/baseline");
const { creatureEntries } = require("./load");

const BASELINE_FILE = path.join(ROOT, "bestiary-id-baseline.json");
const CATEGORIES = Object.freeze({ creatures: "怪物資料庫的生物 id", entries: "怪物資料庫的條目 ID（id:條目 id）" });

function checkBestiaryIdBaseline(bestiary, { update = false } = {}) {
  const creatures = [...bestiary.creatures.values()];
  const current = {
    creatures: creatures.map(creature => creature.id).sort(),
    entries: creatures.flatMap(creature => creatureEntries(creature).map(({ entry }) => `${creature.id}:${entry.id}`)).sort()
  };
  return compareBaseline(BASELINE_FILE, current, CATEGORIES, { update });
}

module.exports = { checkBestiaryIdBaseline };
