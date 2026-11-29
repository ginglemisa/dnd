// 怪物資料庫的核對（M3 的寫回與 verify.js 共用）：
// - compareStructure：英文轉出的結構（中文欄位是「TODO:<key>」）和內容檔逐欄比對；TODO 的位置只要求內容檔是中文字串，其他欄位必須完全相同。
// - checkTranslation：一條譯文的代入記號和英文相同（不多不少；{self} 只看有沒有）、數字相同、沒有 TODO、沒有沒翻的英文。
"use strict";

const isTodo = value => typeof value === "string" && value.startsWith("TODO:");

function compareStructure(draft, content, path = "", problems = []) {
  if (isTodo(draft)) {
    if (typeof content !== "string" || !content.trim()) problems.push(`${path || "(根)"}：應為中文字串（${draft.slice(5)}）`);
    return problems;
  }
  if (Array.isArray(draft)) {
    if (!Array.isArray(content)) { problems.push(`${path}：英文是清單，內容檔是 ${JSON.stringify(content)}`); return problems; }
    if (draft.length !== content.length) problems.push(`${path}：英文有 ${draft.length} 項，內容檔有 ${content.length} 項`);
    draft.forEach((item, index) => index < content.length && compareStructure(item, content[index], `${path}[${index}]`, problems));
    return problems;
  }
  if (draft && typeof draft === "object") {
    if (!content || typeof content !== "object" || Array.isArray(content)) { problems.push(`${path}：英文是物件，內容檔是 ${JSON.stringify(content)}`); return problems; }
    for (const key of new Set([...Object.keys(draft), ...Object.keys(content)])) {
      const at = path ? `${path}.${key}` : key;
      if (!(key in content)) problems.push(`${at}：內容檔少了這個欄位（英文：${JSON.stringify(draft[key])}）`);
      else if (!(key in draft)) problems.push(`${at}：英文沒有這個欄位（內容檔：${JSON.stringify(content[key])}）`);
      else compareStructure(draft[key], content[key], at, problems);
    }
    return problems;
  }
  if (draft !== content) problems.push(`${path}：英文是 ${JSON.stringify(draft)}，內容檔是 ${JSON.stringify(content)}`);
  return problems;
}

const sortedTokens = text => (String(text).match(/\{[^{}]*\}/g) || []).sort();
const numbersOf = text => (String(text).replace(/\{[^{}]*\}/g, " ").match(/\d+/g) || []).sort();

// item：{ key, kind, en, zh }。回傳問題清單（空的表示通過）。
function checkTranslation(item) {
  const problems = [];
  const zh = String(item.zh ?? "").trim();
  if (!zh) return ["還沒翻"];
  if (/TODO/.test(zh)) problems.push("留有 TODO");
  if (/[a-z]{3,}/.test(zh.replace(/\{[^{}]*\}/g, ""))) problems.push("有沒翻的英文");
  if (/[\r\n]/.test(zh) && ["name", "self", "entryName", "form", "tag", "language", "gear", "param"].includes(item.kind)) problems.push("名稱不能換行");
  // {self} 只核對有沒有出現（中文常省略重複的主詞）；其他記號不多不少。
  const en = sortedTokens(item.en).filter(token => token !== "{self}"), mine = sortedTokens(zh).filter(token => token !== "{self}");
  if (/\{self\}/.test(item.en) !== /\{self\}/.test(zh)) problems.push(/\{self\}/.test(item.en) ? "英文有主詞 {self}，譯文沒有" : "譯文多了 {self}");
  if (en.join("\u0000") !== mine.join("\u0000")) {
    const missing = en.filter(token => !mine.includes(token)), extra = mine.filter(token => !en.includes(token));
    problems.push(`代入記號和英文不同（英文：${en.join("、") || "無"}；譯文：${mine.join("、") || "無"}${missing.length ? `；少了 ${missing.join("、")}` : ""}${extra.length ? `；多了 ${extra.join("、")}` : ""}）`);
  }
  const enNumbers = numbersOf(item.en), zhNumbers = numbersOf(zh);
  if (enNumbers.join(",") !== zhNumbers.join(",")) problems.push(`數字和英文不同（英文：${enNumbers.join("、") || "無"}；譯文：${zhNumbers.join("、") || "無"}）`);
  return problems;
}

module.exports = { compareStructure, checkTranslation, isTodo };
