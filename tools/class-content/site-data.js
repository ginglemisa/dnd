// 網站讀取的職業資料：npm run build 由公開內容包產生根目錄的 class-content.generated.js，
// 並另產生 class-content.private.generated.js（本機有私人內容包時為含私人內容的職業資料，否則為空檔）。
// 兩者都是衍生產物，不提交進 repo（.gitignore）：本機預覽、回歸腳本與離線建置前先 npm run build；上線時由 GitHub Actions 產生。
// 職業頁「SRD 版」的 HTML 另寫進 class-srd.generated.js（只含公開內容包，網頁版在第一次切到 SRD 版時才載入；離線版內嵌）。
// 私人內容包不寫進 class-content.generated.js 與 class-srd.generated.js。index.html 載入此檔的快取版本（?v=）是檔案內容的雜湊，
// 只在上線建置（npm run build -- --stamp-version）時改寫，本機建置不動 index.html。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT } = require("../content/site-sources");
const { ContentError } = require("../content/errors");
const { template, writeIfChanged, contentVersion, stampScriptVersion } = require("../content/output");
const { findAppendixPart } = require("./load");
const { renderClass, orderedSubclasses } = require("./render");
const { renderClassSrd, renderSubclassIntro } = require("./srd-text");
const { classRules } = require("./rules-data");
const { SCHOOL_LABELS } = require("../spell-content/site-data");
const { escapeHtml, renderMarkdown } = require("../content/markdown");

const OUTPUT_NAME = "class-content.generated.js";
const OUTPUT_FILE = path.join(ROOT, OUTPUT_NAME);
const PRIVATE_OUTPUT_NAME = "class-content.private.generated.js";
const PRIVATE_OUTPUT_FILE = path.join(ROOT, PRIVATE_OUTPUT_NAME);
const SRD_OUTPUT_NAME = "class-srd.generated.js";
const SRD_OUTPUT_FILE = path.join(ROOT, SRD_OUTPUT_NAME);
const INDEX_FILE = path.join(ROOT, "index.html");

const textMap = (map, indent) => {
  const entries = Object.keys(map).sort().map(id => `${indent}  ${JSON.stringify(id)}: ${template(map[id])}`);
  return entries.length ? `{\n${entries.join(",\n")}\n${indent}}` : "{}";
};

// textMap 依 ID 排序輸出，比對時同樣排序。
const sortKeys = map => Object.fromEntries(Object.keys(map).sort().map(key => [key, map[key]]));

function renderEntries(classes, ids) {
  const rendered = ids.map(id => [id, renderClass(classes.get(id))]);
  const rules = ids.map((id, index) => [id, classRules(classes.get(id), rendered[index][1].appendix)]);
  const features = rendered.map(([id, output]) => `  ${JSON.stringify(id)}: ${template(output.html)}`).join(",\n");
  const text = rendered.map(([id, output]) => `  ${JSON.stringify(id)}: {\n    tabletop: ${textMap(output.tabletop, "    ")},\n    summaries: ${textMap(output.summaries, "    ")}\n  }`).join(",\n");
  const rulesSource = rules.map(([id, data]) => `  ${JSON.stringify(id)}: ${JSON.stringify(data)}`).join(",\n");
  return { rendered, rules, features, text, rulesSource };
}

// 確認樣板字串的跳脫正確：執行產生的程式，結果須與渲染結果完全相同。
function verifySource(name, source, { rendered, rules }, prelude = "") {
  const context = {};
  vm.runInNewContext(`${prelude}${source}\nthis.result = { classFeatures, classTabletopText, classRules };`, context);
  for (const [id, data] of rules) {
    if (JSON.stringify(context.result.classRules[id]) !== JSON.stringify(data)) throw new ContentError(`${name}：${id} 的機制資料輸出有誤`);
  }
  for (const [id, output] of rendered) {
    const same = context.result.classFeatures[id] === output.html
      && JSON.stringify(context.result.classTabletopText[id]) === JSON.stringify({ tabletop: sortKeys(output.tabletop), summaries: sortKeys(output.summaries) });
    if (!same) throw new ContentError(`${name}：${id} 的產生結果與渲染結果不同（樣板字串跳脫有誤）`);
  }
}

// 職業頁 SRD 版：職業 ID → HTML（與 classFeatures 相同的頁籤標記；子職段落帶 data-subclass）。只有寫了 srd 區塊的職業。
function renderSrdData(classes) {
  const ids = [...classes.keys()].sort().filter(id => classes.get(id).srd);
  const render = english => Object.fromEntries(ids.map(id => [id, renderClassSrd(classes.get(id), orderedSubclasses(classes.get(id)), english)]));
  const html = render(false);
  const htmlEn = render(true);
  const source = `// ${SRD_OUTPUT_NAME}：由 npm run build 從 content/srd 職業與子職內容檔的 srd 區塊產生，請勿手動修改。
// 職業頁的 SRD 5.2.1 繁中直譯與英文原文（CC BY 4.0）：職業 ID → HTML，只供顯示。網頁版在第一次切到任一種時才載入。
globalThis.classSrdText = ${textMap(html, "")};
globalThis.classSrdTextEn = ${textMap(htmlEn, "")};
`;
  const context = {};
  vm.runInNewContext(source, context);
  for (const [key, expected] of Object.entries({ classSrdText: html, classSrdTextEn: htmlEn })) {
    if (JSON.stringify(context[key]) !== JSON.stringify(sortKeys(expected))) throw new ContentError(`${SRD_OUTPUT_NAME}：${key} 產生結果與資料不同（樣板字串跳脫有誤）`);
  }
  return { source, ids };
}

// 兼職規則（content/srd/rules/multiclass.yaml）：關鍵屬性最低值、說明 HTML 與兼職施法者表（施法等級 → 1～9 環法術位，固定 9 格）。
function multiclassRulesData(rules) {
  if (!rules) return null;
  const resolveValue = name => { throw new ContentError(`${rules.file}：兼職規則說明不能寫數值 {${name}|…}`); };
  return {
    minimumScore: rules.minimumScore,
    html: renderMarkdown(rules.text, { resolveValue }, rules.file),
    spellSlots: Object.fromEntries(Object.entries(rules.spellSlots).map(([level, slots]) => [level, Array.from({ length: 9 }, (_, index) => slots[index] || 0)]))
  };
}

// 回傳 class-content.generated.js 與 class-srd.generated.js 的原始碼。
function renderSiteData(classes, multiclassRules = null) {
  const multiclass = multiclassRulesData(multiclassRules);
  const entries = renderEntries(classes, [...classes.keys()].sort());
  const srd = renderSrdData(classes);
  const srdFile = `${SRD_OUTPUT_NAME}?v=${contentVersion(srd.source)}`;
  const source = `// ${OUTPUT_NAME}：由 npm run build 從 content/srd 的職業內容檔產生，請勿手動修改。
// classFeatures：各職業的職業頁 HTML（data-class-feature-panel="creation" 為創角頁籤，"class" 為各等級能力；
// 子職能力帶 data-subclass，網站只顯示目前選擇的子職）。
// classTabletopText：段落 ID → 跑團版 HTML（action-panel.js 讀取，data-tabletop-value 由網站換成目前數值）。
// tabletop 是每個段落的跑團動作說明，summaries 是跑團總覽與 tabletop 不同時的版本。
// classRules：各職業的機制資料（內容檔去掉說明文字），character-rules.js 等以此計算資源、法術位、數值、選項與動作。
// classMulticlassRules：兼職規則（關鍵屬性最低值 minimumScore、說明 html、兼職施法者表 spellSlots：施法等級 → 1～9 環法術位），經 character-rules.js 讀取。
// classSrdFile：職業頁 SRD 版產物（${SRD_OUTPUT_NAME}）的網址與快取版本；classSrdClasses：有 SRD 版的職業（職業頁才顯示切換）。
const classFeatures = {
${entries.features}
};

const classTabletopText = {
${entries.text}
};

const classRules = {
${entries.rulesSource}
};

const classMulticlassRules = ${JSON.stringify(multiclass)};

const classSrdFile = ${JSON.stringify(srdFile)};
const classSrdClasses = ${JSON.stringify(srd.ids)};
`;
  verifySource(OUTPUT_NAME, source, entries);
  const context = {};
  vm.runInNewContext(`${source}
this.result = { classSrdFile, classSrdClasses, classMulticlassRules };`, context);
  if (JSON.stringify(context.result) !== JSON.stringify({ classSrdFile: srdFile, classSrdClasses: srd.ids, classMulticlassRules: multiclass })) throw new ContentError(`${OUTPUT_NAME}：SRD 版資訊或兼職規則輸出有誤`);
  return { source, srdSource: srd.source };
}

// 私人資料檔：網站在公開資料之後載入，以含私人內容的完整資料取代用到私人內容包的職業（例如加上私人子職）。
// 沒有私人內容（或上線建置）時是空檔，網站照常只用公開資料。
const PRIVATE_STUB = `// ${PRIVATE_OUTPUT_NAME}：沒有私人內容包（或為上線建置），網站只使用公開職業資料。由 npm run build 產生，請勿手動修改。
`;

// 只補查閱法表的差異。M 指特定材料，不能由法術有沒有材料成分推斷。
function renderSpellListAdditions(classId, additions, spells) {
  const seen = new Set();
  const rows = additions.map(({ id, specificMaterial }) => {
    const spell = spells?.get(id);
    const where = `職業「${classId}」spellListAdditions（${id}）`;
    if (spell?.source !== "private" || !spell.classes.includes(classId)) throw new ContentError(`${where}：須為該職業的私人法術`);
    if (seen.has(id)) throw new ContentError(`${where}：重複法術`);
    if (specificMaterial && !spell.components.includes("M")) throw new ContentError(`${where}：法術沒有材料成分`);
    seen.add(id);
    const special = [spell.concentration && "C", spell.ritual && "R", specificMaterial && "M"].filter(Boolean).join(", ") || "—";
    return { spell, special };
  });
  const render = english => {
    const headers = english ? ["Level", "Spell", "School", "Special"] : ["環階", "法術", "學派", "特殊"];
    const body = rows.map(({ spell, special }) => {
      const name = english ? spell.nameEn : spell.name;
      const school = english ? spell.school[0].toUpperCase() + spell.school.slice(1) : SCHOOL_LABELS[spell.school];
      return `<tr><td>${spell.level}</td><td>${escapeHtml(name)}</td><td>${escapeHtml(school)}</td><td>${special}</td></tr>`;
    }).join("");
    return `<h3 class="class-srd-heading class-phb-spells">PHB 2024 · ${english ? "Additional Spells" : "法術表補充"}</h3>`
      + `<div class="class-feature-table-wrap"><table class="class-feature-table class-srd-table"><thead><tr>${headers.map(label => `<th>${label}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  };
  return { reference: render(false), referenceEn: render(true) };
}

// 只輸出私人查閱片段，不必重建一份職業或預載整本 SRD。
function renderPrivateClassDescriptions(classes, entries, spells) {
  if (!Object.keys(entries).length) return "";
  const body = ref => ref.body.trim().split(/\n{2,}/).map(text => `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`).join("");
  const intro = ref => ref && `<div class="class-feature-tagline">${escapeHtml(ref.header)}</div>${body(ref)}`;
  const sidebar = ref => ref && `<aside class="class-srd-sidebar class-phb-sidebar"><h4 class="class-srd-sidebar__title">${escapeHtml(ref.header)}</h4>${body(ref)}</aside>`;
  const descriptions = {};
  for (const [id, entry] of Object.entries(entries)) {
    const subclasses = {};
    for (const [key, sub] of Object.entries(entry.subclasses || {})) {
      const source = classes.get(id).subclasses.find(item => item.id === key);
      subclasses[key] = {
        // 網站版才需要補上原本只在查閱版提供的 SRD 介紹。
        site: sub.reference ? undefined : renderSubclassIntro(source),
        reference: intro(sub.reference), referenceEn: intro(sub.referenceEn)
      };
    }
    descriptions[id] = { reference: intro(entry.reference), referenceEn: intro(entry.referenceEn), subclasses };
    if (entry.spellListAdditions) descriptions[id].spellListAdditions = renderSpellListAdditions(id, entry.spellListAdditions, spells);
    if (entry.appendixNotes) descriptions[id].appendixNotes = Object.entries(entry.appendixNotes).map(([partId, note]) => {
      const { name } = findAppendixPart(classes.get(id), partId);
      const heading = classes.get(id).srd.appendix.flatMap(item => item.text.match(/^#### .+$/gmu) || [])
        .map(line => line.slice(5).trim()).find(line => line.startsWith(name + " "));
      if (!heading) throw new ContentError(`職業「${id}」appendixNotes 的「${name}」在 SRD 附錄找不到對應標題`);
      const aside = ref => ref && `<aside class="class-srd-sidebar class-phb-note"><h4 class="class-srd-sidebar__title">${escapeHtml(ref.header)}</h4>${body(ref)}</aside>`;
      return { heading: { reference: heading, referenceEn: heading.slice(name.length + 1) }, reference: aside(note.reference), referenceEn: aside(note.referenceEn) };
    });
    if (entry.sidebar) {
      const { afterLevel, reference, referenceEn } = entry.sidebar;
      if (!classes.get(id).srd.features.some(feature => feature.level === afterLevel)) {
        throw new ContentError(`職業「${id}」的 sidebar.afterLevel 找不到 ${afterLevel} 級 SRD 主職特性`);
      }
      descriptions[id].sidebar = { afterLevel, reference: sidebar(reference), referenceEn: sidebar(referenceEn) };
    }
  }
  // 私人包還沒寫到的 SRD 子職也補上介紹，標明出自 SRD。職業介紹沒有 PHB 文字可換，沿用網站版。
  for (const [id, { subclasses }] of classes) {
    const entry = descriptions[id] ||= { subclasses: {} };
    for (const subclass of subclasses) {
      if (subclass.srd?.intro) entry.subclasses[subclass.id] ||= { site: renderSubclassIntro(subclass), label: "SRD" };
    }
  }
  return "const privateClassDescriptions = " + JSON.stringify(descriptions) + ";\n";
}

function renderPrivateData(classes) {
  const ids = [...classes.keys()].sort().filter(id => {
    const classDef = classes.get(id);
    return classDef.pack !== "srd" || classDef.extendedBy || classDef.subclasses.some(subclass => subclass.pack !== "srd");
  });
  if (!ids.length) return PRIVATE_STUB;
  // 查閱文字依職業與能力 ID 索引，不混入機制、跑團說明或公開 SRD。
  const references = {};
  for (const id of ids) {
    const def = classes.get(id);
    for (const owner of [def, ...def.subclasses]) {
      if (owner.pack !== "private") continue;
      for (const feature of owner.features) {
        const { reference, referenceEn, optionTab } = feature;
        // 選項清單的對照文字另放，跟著清單顯示在自己的頁籤或能力段落。
        const options = optionTab?.reference || optionTab?.referenceEn
          ? { reference: optionTab.reference, referenceEn: optionTab.referenceEn } : undefined;
        const intro = feature === owner.features[0] && (owner.reference || owner.referenceEn)
          ? { reference: owner.reference, referenceEn: owner.referenceEn } : undefined;
        if (!reference && !referenceEn && !intro && !options) continue;
        references[id] ??= {};
        references[id][feature.id] = { level: feature.level, subclassId: owner === def ? "" : owner.id, reference, referenceEn, intro, options };
      }
    }
  }
  const entries = renderEntries(classes, ids);
  const source = `// ${PRIVATE_OUTPUT_NAME}：由 npm run build 從私人內容包（content/private）產生，只在本機使用：
// 不提交、不分享，上線建置與離線角色卡都不含這些內容。請勿手動修改。
// 網站載入公開職業資料（${OUTPUT_NAME}）後，以下列職業的完整資料（含私人子職等）取代。
(function applyPrivateClassContent() {
  Object.assign(classFeatures, {
${entries.features}
  });
  Object.assign(classTabletopText, {
${entries.text}
  });
  Object.assign(classRules, {
${entries.rulesSource}
  });
})();
`;
  verifySource(PRIVATE_OUTPUT_NAME, source, entries, "const classFeatures = {}, classTabletopText = {}, classRules = {};\n");
  return Object.keys(references).length
    ? source + "const privateFeatureReferences = " + JSON.stringify(references) + ";\n"
    : source;
}

// 寫入產生檔：publicClasses 為公開內容包（職業資料與 SRD 版），multiclassRules 為公開內容包的兼職規則，privateClasses 為含私人內容包的全部內容（null 時私人資料檔為空檔）；
// stampIndex 為 true 時一併更新 index.html 的快取版本。內容沒變時不改檔案。回傳有變更的檔名。
function writeSiteData(publicClasses, { privateClasses = null, privateSource = "", multiclassRules = null, stampIndex = false } = {}) {
  const { source, srdSource } = renderSiteData(publicClasses, multiclassRules);
  const changed = [];
  const html = fs.readFileSync(INDEX_FILE, "utf8");
  const updated = stampScriptVersion(html, OUTPUT_NAME, contentVersion(source));
  if (!html.includes(`<script src="${PRIVATE_OUTPUT_NAME}" defer></script>`)) throw new ContentError(`index.html 應有 <script src="${PRIVATE_OUTPUT_NAME}" defer></script> 標籤`);
  writeIfChanged(OUTPUT_FILE, source, changed);
  writeIfChanged(SRD_OUTPUT_FILE, srdSource, changed);
  writeIfChanged(PRIVATE_OUTPUT_FILE, privateClasses ? renderPrivateData(privateClasses) + privateSource : PRIVATE_STUB, changed);
  if (stampIndex && updated !== html) {
    fs.writeFileSync(INDEX_FILE, updated);
    changed.push("index.html");
  }
  return changed;
}

module.exports = { renderSiteData, renderPrivateData, renderPrivateClassDescriptions, writeSiteData, PRIVATE_STUB, PRIVATE_OUTPUT_NAME };
