"use strict";

// 查閱書獨立延遲載入，只有文字與明確關聯，不進角色的規則計算。
const path = require("node:path");
const { ROOT } = require("./content/site-sources");
const { CONTENT_DIR, readYamlFile, listYaml, createSchemaValidators, schemaErrors } = require("./content/yaml");
const { writeIfChanged, contentVersion } = require("./content/output");
const { ContentError } = require("./content/errors");
const { escapeHtml } = require("./spell-content/srd-text");
const { loadCoreRules } = require("./core-rules");

function inline(text) {
  return escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/_([^_]+)_/g, "<em>$1</em>").replace(/\\\*/g, "*");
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

function loadReferenceBook() {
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
        summary: clean(paragraphs[0] || zh.map(([, title]) => title).join("、")),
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

module.exports = { loadReferenceBook, writeReferenceBook };
