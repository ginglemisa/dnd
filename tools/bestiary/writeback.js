// M3 第 4 步：把翻好的譯文（glossary.json 與 todo/<批次>.json 的 zh）寫回 content/srd/bestiary 的內容檔，並核對：
// ① 每條譯文的代入記號和英文相同（不多不少），數字相同；② 譯名表的詞照用（怪物名、條目名、形態）；
// ③ 結構欄位來自英文轉出的 drafts（數字、骰式、攻擊、豁免、次數、法術都不經手翻譯）；④ 沒有殘留 TODO、沒有沒翻的英文；
// ⑤ 寫進去後用建置的檢查（schema、名稱、資料卡產生器）整批再驗一次，不過就全部還原。
// 用法：node tools/bestiary/writeback.js --work <工作資料夾> --batch <批次，例如 01-beast-friend> [--dry-run]
// 沒通過的條目寫進 <工作資料夾>/rejected/<批次>.json（key 與原因），退回翻譯 session 重翻；通過的生物才寫檔。
// 寫回後執行 npm run build -- --update-id-baseline（新的生物 id 與條目 ID 是刻意新增）。
"use strict";
const fs = require("fs");
const path = require("path");
const { readYamlFile } = require("../content/yaml");
const { ContentError } = require("../content/errors");
const { checkTranslation, isTodo } = require("./compare");
const { initSiteSources, readJson, writeJson, parseArgs, creatureYaml, bestiaryDir } = require("./work");
const { loadLanguageOptions } = require("../content/site-sources");

const NAME_KINDS = new Set(["name", "entryName", "form"]);

function sharedYaml(shared) {
  const YAML = require("yaml");
  const header = [
    "# yaml-language-server: $schema=../../schema/bestiary.schema.json#/definitions/shared",
    "# 怪物資料庫的共用句與會翻譯的名稱（寫法見 content/README.md「怪物資料庫」）。",
    "# sentences：寫法完全一樣、只換主詞的句子，條目寫 std: <ID>（參數寫 params）；翻一次、全部一致。和共用句寫法不同的照樣寫 text。",
    "# labels.tags：類型標籤（含職業標籤）；labels.languages：網站語言清單（sheet-utils.js）沒有的語言代號。",
    ""
  ].join("\n");
  const doc = new YAML.Document(shared);
  YAML.visit(doc, { Map(key, node, ancestors) { if (ancestors.length > 3) node.flow = true; } });
  return `${header}\n${doc.toString({ lineWidth: 0, flowCollectionPadding: true }).replace(/\nlabels:/, "\n\nlabels:")}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2), ["dry-run"]);
  if (!args.work || !args.batch) {
    console.error("用法：node tools/bestiary/writeback.js --work <工作資料夾> --batch <批次> [--dry-run]");
    process.exitCode = 1;
    return;
  }
  const work = path.resolve(args.work);
  const batchFile = path.join(work, "todo", `${args.batch}.json`);
  if (!fs.existsSync(batchFile)) throw new Error(`找不到 ${batchFile}`);
  initSiteSources();
  const batch = readJson(batchFile);
  const glossary = readJson(path.join(work, "glossary.json")).items;
  const glossaryZh = new Map(glossary.filter(term => term.zh).map(term => [`${term.kind}:${term.en}`, term.zh]));
  const items = new Map(batch.items.map(item => [item.key, item]));
  const ids = [...new Set(batch.items.map(item => item.key.split(/[:#]/)[0]))];

  const sharedFile = path.join(bestiaryDir(), "_shared.yaml");
  const shared = readYamlFile(sharedFile);
  const { base, rare } = loadLanguageOptions();
  const siteLanguages = new Set([...base, ...rare].map(option => option.value));
  const rejected = [];
  const written = new Map();
  const sharedAdded = [];

  for (const id of ids) {
    const draft = readJson(path.join(work, "drafts", `${id}.json`));
    const problems = [];
    const fill = value => {
      if (isTodo(value)) {
        const key = value.slice(5);
        const item = items.get(key);
        if (!item) { problems.push({ key, reason: "待翻清單沒有這一項（先重跑 todo.js）" }); return value; }
        const zh = String(item.zh || (NAME_KINDS.has(item.kind) ? glossaryZh.get(`${item.kind}:${item.en}`) : "") || "").trim();
        checkTranslation({ ...item, zh }).forEach(reason => problems.push({ key, reason, en: item.en, zh }));
        const term = NAME_KINDS.has(item.kind) ? glossaryZh.get(`${item.kind}:${item.en}`) : null;
        if (term && zh && zh !== term && !item.glossaryException) problems.push({ key, reason: `和譯名表不同（譯名表：${term}；要例外時在這一項寫 glossaryException 說明理由）`, en: item.en, zh });
        if (item.stale) problems.push({ key, reason: "英文變了（stale），請確認譯文後刪掉 stale", en: item.en, zh });
        return zh;
      }
      if (Array.isArray(value)) return value.map(fill);
      if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, fill(child)]));
      return value;
    };
    const creature = fill(draft);
    // 共用句、類型標籤、網站沒有的語言：用到的要在 _shared.yaml 或譯名表有譯文。
    const entries = [...["traits", "actions", "bonusActions", "reactions"].flatMap(key => creature[key] || []), ...(creature.legendary?.actions || [])];
    for (const entry of entries.filter(item => item.std && !shared.sentences[item.std])) {
      const term = glossary.find(item => item.key === `_shared:${entry.std}#text`);
      const reasons = term ? checkTranslation(term) : ["譯名表沒有這個共用句（先重跑 todo.js）"];
      if (reasons.length) reasons.forEach(reason => problems.push({ key: `_shared:${entry.std}#text`, reason, en: term?.en, zh: term?.zh }));
      else sharedAdded.push(["sentences", entry.std, { text: term.zh, ...(Object.keys(term.params || {}).length ? { params: term.params } : {}) }]);
    }
    for (const tag of (creature.tags || []).filter(key => !shared.labels.tags[key])) {
      const term = glossary.find(item => item.key === `_labels:tag:${tag}`);
      if (!term?.zh) problems.push({ key: `_labels:tag:${tag}`, reason: "類型標籤還沒翻（glossary.json）", en: term?.en });
      else sharedAdded.push(["tags", tag, term.zh]);
    }
    const languages = [...(creature.languages.speaks || []), ...(creature.languages.understands || [])];
    for (const code of languages.filter(key => !siteLanguages.has(key) && !shared.labels.languages[key])) {
      const term = glossary.find(item => item.key === `_labels:language:${code}`);
      if (!term?.zh) problems.push({ key: `_labels:language:${code}`, reason: "語言名稱還沒翻（glossary.json）", en: term?.en });
      else sharedAdded.push(["languages", code, term.zh]);
    }
    if (problems.length) rejected.push(...problems.map(problem => ({ id, ...problem })));
    else written.set(id, creature);
  }

  // {creature:id} 參照的生物要已在 repo 或這次一起寫進去；不然這一隻先退回（批次是照參照分好的，通常不會發生）。
  const repoIds = new Set(fs.readdirSync(bestiaryDir()).filter(name => name.endsWith(".yaml") && name !== "_shared.yaml").map(name => name.replace(/\.yaml$/, "")));
  for (let changed = true; changed;) {
    changed = false;
    for (const [id, creature] of written) {
      const missing = [...new Set((JSON.stringify(creature).match(/\{creature:([a-z0-9_]+)\}/g) || []).map(token => token.slice(10, -1)))].filter(ref => !repoIds.has(ref) && !written.has(ref));
      if (!missing.length) continue;
      written.delete(id);
      rejected.push({ id, key: `${id}#name`, reason: `參照的生物 ${missing.join("、")} 還沒寫進 repo（和它同一批寫，或先寫那一隻）` });
      changed = true;
    }
  }
  const rejectedIds = new Set(rejected.map(item => item.id));
  const rejectedFile = path.join(work, "rejected", `${args.batch}.json`);
  if (rejected.length) writeJson(rejectedFile, { batch: args.batch, note: "沒通過的條目：照 reason 修 todo 或 glossary 的 zh 後重跑 writeback.js。", items: rejected });
  else if (fs.existsSync(rejectedFile)) fs.unlinkSync(rejectedFile);
  console.log(`${args.batch}：${ids.length} 隻，可寫回 ${written.size} 隻，沒通過 ${rejectedIds.size} 隻（${rejected.length} 項${rejected.length ? `，見 ${rejectedFile}` : ""}）。`);
  if (!written.size || args["dry-run"]) {
    if (args["dry-run"]) console.log("（--dry-run：沒有寫檔）");
    if (rejected.length) process.exitCode = 1;
    return;
  }

  // 寫檔：先備份，整批用建置的檢查再驗一次，不過就全部還原。
  const backups = new Map();
  const backup = file => { if (!backups.has(file)) backups.set(file, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null); };
  const nextShared = JSON.parse(JSON.stringify(shared));
  for (const [kind, key, value] of sharedAdded) {
    if (kind === "sentences") nextShared.sentences[key] = value;
    else nextShared.labels[kind][key] = value;
  }
  nextShared.sentences = Object.fromEntries(Object.entries(nextShared.sentences).sort(([a], [b]) => (a < b ? -1 : 1)));
  for (const kind of ["tags", "languages"]) nextShared.labels[kind] = Object.fromEntries(Object.entries(nextShared.labels[kind]).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (sharedAdded.length) { backup(sharedFile); fs.writeFileSync(sharedFile, sharedYaml(nextShared)); }
  for (const [id, creature] of written) {
    const file = path.join(bestiaryDir(), `${id}.yaml`);
    backup(file);
    fs.writeFileSync(file, creatureYaml(creature));
  }
  try {
    const { loadBestiary } = require("./load");
    loadBestiary();
  } catch (error) {
    for (const [file, content] of backups) {
      if (content === null) fs.unlinkSync(file);
      else fs.writeFileSync(file, content);
    }
    if (!(error instanceof ContentError)) throw error;
    console.error(`建置檢查沒通過，已還原（沒有寫入任何檔案）：\n${error.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`已寫入 ${written.size} 隻${sharedAdded.length ? "，並更新 _shared.yaml" : ""}。下一步：npm run build -- --update-id-baseline（新的 id 是刻意新增），再用 node tools/bestiary/verify.js --srd <SRD 資料夾> 對英文核對。`);
  if (rejected.length) process.exitCode = 1;
}

if (require.main === module) main();
