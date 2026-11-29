// M3 第 0～1 步：把 SRD 英文怪物資料塊轉成新格式的結構（drafts），並挑出要翻譯的部分（glossary.json 與每批的 todo/<批次>.json）。
// 用法：node tools/bestiary/todo.js --srd <SRD 5.2.1 英文 Markdown 的資料夾> --work <repo 外的工作資料夾>
// 重跑時保留已填的譯文（key 相同就沿用；英文變了的標 stale）。已寫進 content/srd/bestiary 的生物不再列入批次。
// 英文與 TODO 只寫進工作資料夾，不進 repo、不進建置。說明見 tools/bestiary/README.md。
"use strict";
const fs = require("fs");
const path = require("path");
const { readYamlFile, listYaml } = require("../content/yaml");
const { parseSrd, createContext, convertAll } = require("./srd-convert");
const { siteLabels, loadBestiaryCatalog } = require("./catalog");
const { initSiteSources, readJson, writeJson, parseArgs, planBatches, bestiaryDir } = require("./work");

const NAME_KINDS = new Set(["name", "entryName", "form"]);
const plain = html => String(html || "").replace(/<br>/g, "\n").replace(/<[^>]*>/g, "").replace(/&emsp;/g, "　").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
const stripSuffix = name => String(name).replace(/\s*[（(][^（）()]*[）)]$/, "");

function readRepo() {
  const shared = readYamlFile(path.join(bestiaryDir(), "_shared.yaml"));
  const creatures = listYaml(bestiaryDir()).filter(file => path.basename(file) !== "_shared.yaml").map(file => readYamlFile(file));
  return { shared, creatures: new Map(creatures.map(creature => [creature.id, creature])) };
}

// 譯名表的預填來源：repo 裡已寫好的生物、_shared.yaml、現有 91 隻（中文名照 id；條目名由舊檔的 srd／en 區塊逐項配對）。
function prefillSources(repo, oldMonsters) {
  const names = new Map(), entryNames = new Map(), forms = new Map();
  const put = (map, en, zh, basis) => { if (en && zh && !map.has(en)) map.set(en, { zh, basis }); };
  for (const old of oldMonsters.values()) {
    put(names, old.nameEn, old.name, "現有 91 隻");
    if (!old.srd || !old.en) continue;
    for (const section of ["traits", "actions", "bonusActions", "reactions"]) {
      (old.en[section] || []).forEach((entry, index) => put(entryNames, stripSuffix(entry.name), stripSuffix(old.srd[section]?.[index]?.name || ""), "現有 91 隻"));
    }
  }
  return { names, entryNames, forms, put };
}

function main() {
  const args = parseArgs(process.argv.slice(2), []);
  if (!args.srd || !args.work) {
    console.error("用法：node tools/bestiary/todo.js --srd <SRD 英文 Markdown 資料夾> --work <repo 外的工作資料夾>");
    process.exitCode = 1;
    return;
  }
  const work = path.resolve(args.work);
  if (work.startsWith(path.resolve(__dirname, "..", ".."))) throw new Error("工作資料夾不可以在 repo 裡（含英文與 TODO 的檔案不進 repo）");
  const { spells, oldMonsters } = initSiteSources();
  const repo = readRepo();
  const blocks = parseSrd(path.resolve(args.srd));
  const ctx = createContext({ spells, oldMonsters, blocks });
  const { results, shared, labels } = convertAll(blocks, ctx, repo.shared);
  const ok = results.filter(result => !result.error);
  const problems = results.filter(result => result.problems.length).map(result => ({ id: result.id, problems: result.problems }));

  // drafts
  for (const result of ok) writeJson(path.join(work, "drafts", `${result.id}.json`), result.draft);

  // 譯名表
  const prefill = prefillSources(repo, oldMonsters);
  for (const creature of repo.creatures.values()) {
    const result = ok.find(item => item.id === creature.id);
    if (!result) continue;
    prefill.put(prefill.names, creature.nameEn, creature.name, "repo");
    const items = new Map(result.items.map(item => [item.key, item]));
    const walk = (draft, content) => {
      if (typeof draft === "string" && draft.startsWith("TODO:")) {
        const item = items.get(draft.slice(5));
        if (item?.kind === "entryName") prefill.put(prefill.entryNames, item.en, content, "repo");
        if (item?.kind === "form") prefill.put(prefill.forms, item.en, content, "repo");
        return;
      }
      if (draft && typeof draft === "object" && content && typeof content === "object") Object.keys(draft).forEach(key => walk(draft[key], content[key]));
    };
    walk(result.draft, creature);
  }
  const glossaryFile = path.join(work, "glossary.json");
  const previousGlossary = fs.existsSync(glossaryFile) ? new Map(readJson(glossaryFile).items.map(item => [item.key, item])) : new Map();
  const glossaryItems = new Map();
  const addTerm = (key, kind, en, extra = {}) => {
    if (!glossaryItems.has(key)) glossaryItems.set(key, { key, kind, en, zh: "", basis: "", needsReview: false, count: 0, ids: [], ...extra });
    return glossaryItems.get(key);
  };
  for (const result of ok) {
    for (const item of result.items.filter(entry => NAME_KINDS.has(entry.kind))) {
      const term = addTerm(`glossary:${item.kind}:${item.en}`, item.kind, item.en);
      term.count += 1;
      if (!term.ids.includes(result.id)) term.ids.push(result.id);
      const source = item.kind === "name" ? prefill.names : item.kind === "entryName" ? prefill.entryNames : prefill.forms;
      if (!term.zh && source.has(item.en)) Object.assign(term, source.get(item.en));
    }
  }
  for (const [key, en] of labels.tags) {
    const term = addTerm(`_labels:tag:${key}`, "tag", en);
    if (repo.shared.labels.tags[key]) Object.assign(term, { zh: repo.shared.labels.tags[key], basis: "repo" });
  }
  for (const [key, en] of labels.languages) {
    const term = addTerm(`_labels:language:${key}`, "language", en);
    if (repo.shared.labels.languages[key]) Object.assign(term, { zh: repo.shared.labels.languages[key], basis: "repo" });
  }
  for (const sentence of shared.values()) {
    const term = addTerm(`_shared:${sentence.id}#text`, "shared", sentence.en, { tokens: sentence.en.match(/\{[^{}]*\}/g) || [], params: sentence.params, count: sentence.count });
    if (repo.shared.sentences[sentence.id]) Object.assign(term, { zh: repo.shared.sentences[sentence.id].text, basis: "repo" });
  }
  // 保留已填的譯文（翻譯 session 的成果優先於預填）。
  for (const term of glossaryItems.values()) {
    const before = previousGlossary.get(term.key);
    if (!before) continue;
    for (const field of ["zh", "basis", "needsReview", "note"]) if (before[field] !== undefined && before[field] !== "") term[field] = before[field];
    if (before.en !== term.en) term.stale = true;
  }
  const glossary = [...glossaryItems.values()];
  writeJson(glossaryFile, {
    batch: "00-glossary",
    note: "第 0 批：譯名表。先定再翻；zh 填台灣習慣譯名，basis 寫依據，needsReview 標要再確認的。name／entryName／form 會預填到各批；_shared 是共用句（記號原樣保留）、_labels 是類型標籤與網站沒有的語言。",
    items: glossary
  });
  const glossaryZh = new Map(glossary.filter(term => term.zh).map(term => [`${term.kind}:${term.en}`, term.zh]));

  // 待翻清單的前半句：用網站的產生器畫出這條（其他沒翻的部分顯示〈英文〉，這一格顯示【待翻】）。
  const rows = ok.map(result => ({ id: result.id, name: glossaryZh.get(`name:${result.draft.nameEn}`) || `〈${result.draft.nameEn}〉`, cr: result.draft.cr }));
  const fallbackLabels = siteLabels(repo.shared);
  for (const [key, en] of labels.tags) fallbackLabels.tag[key] ||= `〈${en}〉`;
  for (const [key, en] of labels.languages) fallbackLabels.language[key] ||= `〈${en}〉`;
  const sharedData = { sentences: Object.fromEntries([...shared.values()].map(sentence => [sentence.id, { text: glossaryZh.get(`shared:${sentence.en}`) || repo.shared.sentences[sentence.id]?.text || `〈${sentence.en}〉`, params: sentence.params }])) };
  const catalog = loadBestiaryCatalog({ rows, labels: fallbackLabels, data: { creatures: {}, shared: sharedData } });
  const fillDraft = (value, items, target) => {
    if (typeof value === "string" && value.startsWith("TODO:")) {
      const key = value.slice(5);
      if (key === target) return "【待翻】";
      const item = items.get(key);
      return (item && NAME_KINDS.has(item.kind) && glossaryZh.get(`${item.kind}:${item.en}`)) || `〈${item ? item.en : key}〉`;
    }
    if (Array.isArray(value)) return value.map(child => fillDraft(child, items, target));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, fillDraft(child, items, target)]));
    return value;
  };

  // 每批的待翻清單
  const batches = planBatches(ok.map(result => result.draft), new Set(repo.creatures.keys()));
  const byId = new Map(ok.map(result => [result.id, result]));
  for (const batch of batches) {
    const file = path.join(work, "todo", `${batch.batch}.json`);
    const previous = fs.existsSync(file) ? new Map(readJson(file).items.map(item => [item.key, item])) : new Map();
    const items = [];
    for (const id of batch.ids) {
      const result = byId.get(id);
      const itemMap = new Map(result.items.map(item => [item.key, item]));
      for (const item of result.items) {
        const out = { key: item.key, kind: item.kind, en: item.en, ...(item.tokens.length ? { tokens: item.tokens } : {}), zh: "" };
        const entryId = item.key.match(/^[^:#]+:([^#]+)#/)?.[1];
        if (entryId && !NAME_KINDS.has(item.kind)) {
          const html = catalog.renderEntry(fillDraft(result.draft, itemMap, item.key), entryId);
          if (html) out.context = plain(html);
        }
        if (NAME_KINDS.has(item.kind) && glossaryZh.has(`${item.kind}:${item.en}`)) Object.assign(out, { zh: glossaryZh.get(`${item.kind}:${item.en}`), fromGlossary: true });
        const before = previous.get(item.key);
        if (before) {
          for (const field of ["zh", "glossaryException", "note"]) if (before[field] !== undefined && before[field] !== "") out[field] = before[field];
          if (before.en !== item.en) out.stale = true;
        }
        items.push(out);
      }
    }
    writeJson(file, { batch: batch.batch, title: batch.title, glossary: "../glossary.json", count: batch.count, items });
  }
  writeJson(path.join(work, "batches.json"), {
    note: "分批清單：依序翻譯、寫回（node tools/bestiary/writeback.js --work <此資料夾> --batch <批次>）。done 是已寫進 content/srd/bestiary 的生物。",
    done: [...repo.creatures.keys()],
    batches: batches.map(({ batch, title, count, ids }) => ({ batch, title, count, ids })),
    problems
  });

  const textChars = ok.flatMap(result => result.items).filter(item => !NAME_KINDS.has(item.kind) && item.kind !== "self").reduce((sum, item) => sum + item.en.length, 0);
  console.log(`已轉換 ${ok.length} 隻（解析問題 ${problems.length} 隻${problems.length ? "，見 batches.json 的 problems" : ""}）；工作資料夾：${work}`);
  console.log(`譯名表 ${glossary.length} 項（已預填 ${glossary.filter(term => term.zh).length}）；共用句 ${shared.size} 句；待翻英文約 ${textChars.toLocaleString("en-US")} 字元。`);
  console.log("批次：");
  for (const batch of batches) console.log(`  ${batch.batch}　${batch.count} 隻　${batch.title}`);
  if (problems.length) process.exitCode = 1;
}

if (require.main === module) main();
