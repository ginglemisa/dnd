"use strict";

const fs = require("node:fs");
const { contentVersion, writeIfChanged } = require("./content/output");

// 只供比對，不改顯示文字。保留行序、清單、表格、數字、運算符號與詞間分隔。
function comparisonText(text, site = false) {
  return text.split("\n").map(line => {
    line = line.trim();
    if (site) {
      // 段首、條列、編號和引文的粗體標籤可用句號、冒號或全形空格分隔。
      line = line.replace(/^((?:> *)*(?:[-•] |\d+\. )?)\*\*([^*]+)\*\*(\s*)(?=\S)/, (all, prefix, label, gap) => {
        if (/[。：]_?$/.test(label)) return prefix + label.replace(/。(_?)$/, "：$1");
        return gap.startsWith("　") ? prefix + label + "：" : all;
      }).replace(/：\*\*\s+/g, "：**");
    }
    return line.replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/(\]\(#[^)]+\))|_([^_]+)_/g, (_, link, em) => link || em)
      .replace(/[ \t　]+/g, " ");
  }).filter(Boolean).join("\n");
}

// raw 沿用舊基準的算法。各欄另外記錄指紋，才能分辨排版與需要核對的版本。
function readerFingerprint({ name, nameEn, site, srd, en }) {
  return {
    raw: contentVersion(JSON.stringify([name, nameEn, site, srd, en])),
    names: contentVersion(JSON.stringify([name, nameEn])),
    site: contentVersion(comparisonText(site, true)),
    srd: contentVersion(comparisonText(srd)),
    en: contentVersion(comparisonText(en))
  };
}

const labels = { names: "名稱", site: "網站版", srd: "SRD", en: "原文" };
const fields = Object.keys(labels);

// 私人條目整條取代公開內容，只有明確要求更新時才寫入已核對的基準。
function checkReplacedSources(replaced, fingerprints, { file, update = false, warn = () => {}, info = () => {} }) {
  const keys = [...replaced.keys()].sort();
  if (update) {
    const current = Object.fromEntries(keys.map(key => [key, fingerprints.get(key)]));
    return writeIfChanged(file, JSON.stringify(current, null, 2) + "\n", []);
  }
  let known = null;
  try { known = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* 缺檔或讀不懂時，全部視為尚未記錄。 */ }
  const added = [], layout = [], changed = [], important = [];
  for (const key of keys) {
    const { name, file: source } = replaced.get(key);
    const item = `\n- ${name}（${key}）　${source}`;
    const previous = known?.[key];
    const current = fingerprints.get(key);
    if (!previous) {
      added.push(item);
      continue;
    }
    if ((previous.raw ?? previous) === current.raw) continue;
    // 舊版只有整條指紋，發生變動時無法證明只是排版。
    if (!previous.raw || fields.some(field => !previous[field])) {
      changed.push(item + "（舊版或不完整的指紋，請核對全文）");
      continue;
    }
    const diff = fields.filter(field => previous[field] !== current[field]);
    if (!diff.length) layout.push(key);
    else {
      const group = diff.includes("srd") || diff.includes("en") ? important : changed;
      group.push(`${item}（${diff.map(field => labels[field]).join("、")}）`);
    }
  }
  if (important.length) warn(`重要提醒：${important.length} 條公開查閱的 SRD 或原文有變動，請優先核對私人條目：${important.join("")}`);
  if (changed.length) warn(`提醒：${changed.length} 條公開查閱內容有變動，請核對取代它們的私人條目：${changed.join("")}`);
  if (added.length) warn(`提醒：${added.length} 條私人替換尚未記錄公開版指紋：${added.join("")}`);
  if (layout.length) info(`資訊：${layout.length} 條公開查閱僅排版變動（${layout.join("、")}）。`);
  if (important.length || changed.length || added.length) warn("核對後執行 npm run build -- --update-reader-baseline，更新全部指紋。");
}

module.exports = { readerFingerprint, checkReplacedSources };
