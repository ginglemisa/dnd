"use strict";

// 查閱書獨立延遲載入，只有文字與明確關聯，不進角色的規則計算。
const fs = require("node:fs");
const path = require("node:path");
const { ROOT } = require("./content/site-sources");
const { CONTENT_DIR, readYamlFile, listYaml, createSchemaValidators, schemaErrors } = require("./content/yaml");
const { writeIfChanged, contentVersion } = require("./content/output");
const { ContentError } = require("./content/errors");
const { escapeHtml } = require("./spell-content/srd-text");
const { loadCoreRules } = require("./core-rules");

function inline(text) {
  return escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(\]\(#[^)]+\))|_([^_]+)_/g, (_, link, em) => link || "<em>" + em + "</em>").replace(/\\\*/g, "*");
}

// 書中的表格包含無欄名、跨欄小標與空格。每一格先跳脫，標題不產生連結。
function render(text, where) {
  const html = [];
  const lines = text.trim().split("\n");
  const cell = line => line.slice(1, -1).split("|").map(s => s.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("|")) {
      const table = [];
      while (lines[i]?.trim().startsWith("|")) {
        const row = lines[i++].trim();
        if (!row.endsWith("|")) throw new ContentError(`${where}：表格缺尾端 |（${row}）`);
        table.push(cell(row));
      }
      i--;
      const [header, divider, ...rows] = table;
      if (!divider?.every(s => /^:?-{3,}:?$/.test(s)) || !rows.length || table.some(row => row.length !== header.length)) {
        throw new ContentError(`${where}：表格格式或欄數不符（${line}）`);
      }
      const head = header.some(Boolean) ? `<thead><tr>${header.map(s => `<th scope="col">${inline(s)}</th>`).join("")}</tr></thead>` : "";
      const body = rows.map(row => `<tr>${row.map(s => `<td>${inline(s)}</td>`).join("")}</tr>`).join("");
      html.push(`<div class="class-feature-table-wrap"><table class="class-feature-table">${head}<tbody>${body}</tbody></table></div>`);
    } else if (/^#{2,6} /.test(line)) {
      const tag = line.startsWith("####") ? "h4" : "h3";
      html.push(`<${tag}>${inline(line.replace(/^#+ /, ""))}</${tag}>`);
    } else if (/^[-•] /.test(line)) {
      const items = [];
      while (/^[-•] /.test(lines[i]?.trim())) items.push(`<li>${inline(lines[i++].trim().slice(2))}</li>`);
      i--;
      html.push(`<ul>${items.join("")}</ul>`);
    } else if (line.startsWith(">")) {
      const note = [];
      while (lines[i]?.trim().startsWith(">")) note.push(lines[i++].trim().replace(/^> ?/, ""));
      i--;
      html.push(`<aside>${render(note.join("\n"), where)}</aside>`);
    } else {
      html.push(`<p>${inline(line)}</p>`);
    }
  }
  return html.join("");
}

// 技能捷徑和「熟練」章的技能表使用同一份例子，網站版仍用角色表的提示文字。
function skillExamples(srd, en) {
  const { skills, abilities } = loadCoreRules();
  function rows(text, first) {
    const lines = text.split("\n");
    const start = lines.findIndex(line => line.startsWith(`| ${first} |`));
    if (start < 0) throw new ContentError(`熟練：找不到 ${first} 表格`);
    const list = [];
    for (const line of lines.slice(start + 2)) {
      if (!line.startsWith("|")) break;
      list.push(line.slice(1, -1).split("|").map(cell => cell.trim()));
    }
    if (list.length !== Object.keys(skills).length) throw new ContentError("熟練：技能表筆數與核心規則不符");
    return list;
  }
  const source = rows(en, "Skill");
  const result = {};
  for (const [i, [name, ability, example]] of rows(srd, "技能").entries()) {
    const [nameEn, , original] = source[i];
    if (result[name] || abilities[skills[name]] !== ability || !example || !original) {
      throw new ContentError(`熟練：${name} 的屬性或例子與技能表不符`);
    }
    result[name] = { nameEn, srd: inline(example), en: inline(original) };
  }
  return result;
}

// fingerprints 記錄各條目的原始文字，不受排版程式影響。「另見」會併入私人版，不必列入。
function loadReferenceBook({ fingerprints } = {}) {
  const validate = createSchemaValidators(["reference-book"])["reference-book"];
  const ids = new Set();
  const missing = new Set(validate.schema.properties.id.enum);
  const entries = [];
  for (const file of listYaml(path.join(CONTENT_DIR, "srd", "reader"))) {
    const chapter = readYamlFile(file);
    if (!validate(chapter)) throw new ContentError(schemaErrors(validate, file).join("\n"));
    if (!missing.delete(chapter.id)) throw new ContentError(`${file}：查閱章節 ${chapter.id} 重複`);
    for (const { id, name, nameEn, site, srd, en, related, tag } of chapter.entries) {
      const key = `${chapter.id}:${id}`;
      if (ids.has(key)) throw new ContentError(`${file}：查閱條目 ${key} 重複`);
      ids.add(key);
      fingerprints?.set(key, contentVersion(JSON.stringify([name, nameEn, site, srd, en])));
      const clean = value => value.replace(/[\s|#_*>]+/g, " ").trim();
      const headings = text => Array.from(text.matchAll(/^(#{3,6}) (.+)$/gm), match => [match[1], clean(match[2])]);
      const zh = headings(site);
      const full = headings(srd);
      const source = headings(en);
      if (zh.length !== full.length || zh.length !== source.length ||
          zh.some(([level, title], i) => level !== full[i][0] || level !== source[i][0] || title !== full[i][1])) {
        throw new ContentError(`${key}：三版小節數量、層級或譯名不符`);
      }
      const sections = zh.map(([, title], index) => [title, source[index][1]]);
      const paragraphs = site.split(/\n\n+/).filter(p => !p.startsWith("|") && !p.startsWith("#"));
      entries.push({
        key, chapter: chapter.id, name, nameEn, related, tag,
        summary: clean(paragraphs[0] || zh.map(([, title]) => title).join("、")).replace(/： /g, "："),
        sections: sections.length ? sections : undefined,
        skills: key === "play:proficiency" ? skillExamples(srd, en) : undefined,
        site: render(site, key), srd: render(srd, key), en: render(en, key)
      });
    }
  }
  if (missing.size) throw new ContentError(`缺少查閱章節：${[...missing].join("、")}`);
  for (const entry of entries) {
    for (const target of entry.related || []) {
      if (!ids.has(target)) throw new ContentError(`${entry.key}：查閱連結不存在 ${target}`);
    }
  }
  return entries;
}

function writeReferenceBook() {
  const changed = [];
  const name = "reference-book.generated.js";
  const source = `// 由 content/srd/reader/ 產生，請勿手動修改。\nglobalThis.ReferenceBook = ${JSON.stringify(loadReferenceBook())};\n`;
  writeIfChanged(path.join(ROOT, name), source, changed);
  return { changed, file: `${name}?v=${contentVersion(source)}` };
}

// 私人條目整條取代公開內容，公開版之後的修正不會帶過去。建置只提醒核對，不中止。
function checkReplacedSources(replaced, fingerprints, { file, update = false, warn = () => {} }) {
  const current = Object.fromEntries([...replaced.keys()].sort().map(key => [key, fingerprints.get(key)]));
  if (update) return writeIfChanged(file, JSON.stringify(current, null, 2) + "\n", []);
  let known = null;
  try { known = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* 缺檔或讀不懂時，全部視為尚未記錄。 */ }
  const list = keys => keys.map(key => `\n- ${replaced.get(key).name}（${key}）　${replaced.get(key).file}`).join("");
  const keys = Object.keys(current);
  const added = keys.filter(key => !known?.[key]);
  const changed = keys.filter(key => known?.[key] && known[key] !== current[key]);
  if (changed.length) warn(`提醒：${changed.length} 條公開查閱內容有變動，請核對取代它們的私人條目：${list(changed)}`);
  if (added.length) warn(`提醒：${added.length} 條私人替換尚未記錄公開版指紋：${list(added)}`);
  if (changed.length || added.length) warn("核對後執行 npm run build -- --update-reader-baseline，更新全部指紋。");
}

// 私人章節只能進私人產物。保留被替換項目的鍵，讓書籤和跨章連結沿用原本的目的地。
function renderPrivateReferenceBook(dir = path.join(CONTENT_DIR, "private", "reader"), baseline) {
  const files = listYaml(dir);
  if (!files.length) return "";
  const validate = createSchemaValidators(["private-reader"])["private-reader"];
  const fingerprints = new Map();
  const originals = new Map(loadReferenceBook({ fingerprints }).map(row => [row.key, row]));
  const replaced = new Map();
  const groups = new Set();
  const keys = new Set();
  const targets = new Set();
  const entries = [];
  for (const file of files) {
    const chapter = readYamlFile(file);
    if (!validate(chapter)) throw new ContentError(schemaErrors(validate, file).join("\n"));
    // 查閱資料僅接受文字、表格及站內條目連結，避免把外部資源帶進離線包。
    if (/!\[|<(?:img|picture|figure|iframe|video|svg|a)\b|https?:\/\/|data:image\/|\]\((?!#)|dndbeyond\.com/i.test(JSON.stringify(chapter))) {
      throw new ContentError(file + "：私人查閱不可包含圖片或外部連結");
    }
    const directory = chapter.directory || "dm";
    if (chapter.chapter && directory !== "player") throw new ContentError(file + "：章節和目錄不符");
    const group = chapter.chapter || "private-" + chapter.id;
    if (groups.has(group)) throw new ContentError(file + "：私人章節重複");
    groups.add(group);
    for (const { id, replaces, before, related, aliases, name, nameEn, site, en } of chapter.entries) {
      if (directory === "bookmarks" && replaces) throw new ContentError(file + "：舊書籤不能取代現有條目");
      const key = replaces || group + ":" + id;
      const original = originals.get(key);
      if (replaces && !original) throw new ContentError(file + "：無法替換不存在的條目 " + key);
      if (original && (!replaces || (directory === "player" ? original.chapter !== group
        : !["magic", "toolbox"].includes(original.chapter)))) throw new ContentError(file + "：替換章節不符 " + key);
      if (before && (replaces || originals.get(before)?.chapter !== group)) {
        throw new ContentError(file + "：插入位置無效 " + before);
      }
      for (const target of related || []) if (!target.startsWith("spell:")) targets.add(target);
      if (keys.has(key)) throw new ContentError(file + "：私人查閱條目重複 " + key);
      keys.add(key);
      if (replaces) replaced.set(key, { name, file: path.relative(ROOT, file).replace(/\\/g, "/") });
      const toHtml = text => render(text, key).replace(
        /\[([^\]<>\n]+)\]\(#([a-z0-9-]+:[a-z0-9_\u3400-\u9fff-]+)\)/g, (_, label, target) => {
          // 選配的圖鑑與角色資料可能不在同一個私人包，查閱時再依實際目錄啟用。
          if (!/^(feat|monster|spell):/.test(target)) targets.add(target);
          return '<a href="#' + target + '">' + label + '</a>';
        }
      );
      const headings = text => Array.from(text.matchAll(/^[ \t]*(?:>[ \t]*)*(#{2,6}) (.+)$/gm));
      const zh = headings(site);
      const english = headings(en);
      if (zh.length !== english.length || zh.some((m, i) => m[1] !== english[i][1])) {
        throw new ContentError(key + "：中英文小節數量或層級不符");
      }
      const tableShape = text => text.split("\n").filter(line => /^\s*(?:>\s*)*\|/.test(line))
        .map(line => line.split("|").length).join(",");
      if (tableShape(site) !== tableShape(en)) throw new ContentError(key + "：中英文表格結構不符");
      const summary = site.split("\n").find(line => !/^(?:[#!|>\[\s]|$)/.test(line)) || name;
      entries.push({
        key, group, directory, chapter: chapter.chapter, before, title: chapter.title, source: chapter.source, name, nameEn, aliases,
        related: related ? [...new Set([...(original?.related || []), ...related])] : original?.related,
        sections: zh.map((m, i) => [m[2], english[i][2]]),
        summary: summary.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").slice(0, 181),
        site: toHtml(site), en: toHtml(en)
      });
    }
  }
  for (const target of targets) {
    if (!keys.has(target) && !originals.has(target)) throw new ContentError("私人查閱連結不存在 " + target);
  }
  if (baseline) checkReplacedSources(replaced, fingerprints, baseline);
  return "\nglobalThis.privateReferenceBook = " + JSON.stringify(entries) + ";\n";
}

module.exports = { loadReferenceBook, writeReferenceBook, renderPrivateReferenceBook };
