// 怪物資料庫的 M3 翻譯工具（工作資料夾）：todo.js、writeback.js、verify.js 共用。
// 工作資料夾在 repo 外（例如共用筆記資料夾），裡面的檔案含英文與 TODO，不提交、不進建置：
//   drafts/<id>.json      英文轉出的結構，中文欄位是「TODO:<key>」（不含英文句子）
//   glossary.json         第 0 批：譯名表（怪物名、條目名、形態、類型標籤、語言、共用句）
//   todo/<批次>.json       每批的待翻清單（{ batch, title, glossary, items: [{ key, kind, en, tokens, context?, zh }] }）
//   batches.json          分批清單與已寫進 repo 的生物
//   rejected/<批次>.json   寫回時沒通過的條目（key 與原因），退回翻譯
"use strict";
const fs = require("fs");
const path = require("path");
const YAML = require("yaml");
const { ROOT, useSpellContent, useEquipmentContent, loadBeastCompanionCriteria, crValue: crNumber } = require("../content/site-sources");

let siteReady = null;
// 建置以外執行時，先載入法術與裝備內容（法術目錄、裝備品名）。
function initSiteSources() {
  if (siteReady) return siteReady;
  const { loadEquipment } = require("../equipment-content/load");
  const { loadSpells } = require("../spell-content/load");
  const { renderSpellSources } = require("../spell-content/site-data");
  useEquipmentContent(loadEquipment().sources);
  const spells = loadSpells();
  useSpellContent(renderSpellSources(spells).source);
  // 舊的 91 隻（content/srd/monsters，5d 退役）的名稱與條目 ID 對照：legacy-monsters.json 是退役前凍結的快照，
  // 轉換時沿用舊條目 ID（ink、dash 這類不是英文名 kebab 的）、譯名表預填用。
  const legacy = JSON.parse(fs.readFileSync(path.join(__dirname, "legacy-monsters.json"), "utf8"));
  siteReady = { spells, oldMonsters: new Map(legacy.map(monster => [monster.id, monster])) };
  return siteReady;
}

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

function parseArgs(argv, flags) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) { args._.push(arg); continue; }
    const name = arg.slice(2);
    if (flags.includes(name)) args[name] = true;
    else args[name] = argv[++i];
  }
  return args;
}

// 整批翻譯共用同一份資格條件；草稿的智力欄位結構和網站索引列不同。
let beastFriendCriteria;
function isBeastFriendCandidate(creature) {
  beastFriendCriteria ||= loadBeastCompanionCriteria();
  return beastFriendCriteria.assess({ ...creature, int: creature.abilities.int }).eligible;
}

// 分批：第 1 批是異獸之友的候選；其他依類型分組，每批 35 隻以內（同一組太多就照 CR 切開）。
const GROUPS = [
  ["beasts", "野獸", creature => creature.type === "beast"],
  ["dragons", "龍類", creature => creature.type === "dragon"],
  ["humanoids", "人型生物", creature => creature.type === "humanoid"],
  ["fiends", "邪魔", creature => creature.type === "fiend"],
  ["giants-elementals", "巨人與元素生物", creature => ["giant", "elemental"].includes(creature.type)],
  ["undead-constructs", "不死生物與構裝生物", creature => ["undead", "construct"].includes(creature.type)],
  ["monstrosities", "怪獸", creature => creature.type === "monstrosity"],
  ["others", "異怪、天界生物、精類、軟泥怪、植物", () => true]
];
const MAX_BATCH = 35;

function planBatches(drafts, doneIds) {
  const pending = drafts.filter(draft => !doneIds.has(draft.id)).sort((a, b) => crNumber(a.cr) - crNumber(b.cr) || (a.id < b.id ? -1 : 1));
  const batches = [];
  const first = pending.filter(isBeastFriendCandidate);
  beastFriendCriteria ||= loadBeastCompanionCriteria();
  const { maxIntelligence, excludeEvil, excludeSwarms, cap } = beastFriendCriteria;
  const criteria = [`智力 ≤${maxIntelligence}`, excludeEvil && "不是邪惡", excludeSwarms && "不是集群", `CR ≤${cap}`].filter(Boolean);
  batches.push({ title: `異獸之友候選（${criteria.join("、")}）`, key: "beast-friend", ids: first.map(draft => draft.id) });
  let rest = pending.filter(draft => !isBeastFriendCandidate(draft));
  for (const [key, title, test] of GROUPS) {
    const members = rest.filter(test);
    rest = rest.filter(draft => !test(draft));
    if (!members.length) continue;
    const parts = Math.ceil(members.length / MAX_BATCH);
    const size = Math.ceil(members.length / parts);
    for (let i = 0; i < parts; i += 1) {
      const slice = members.slice(i * size, (i + 1) * size);
      batches.push({ title: parts > 1 ? `${title}（${i + 1}／${parts}，CR ${slice[0].cr}～${slice[slice.length - 1].cr}）` : title, key: parts > 1 ? `${key}-${i + 1}` : key, ids: slice.map(draft => draft.id) });
    }
  }
  return batches.map((batch, index) => ({ batch: `${String(index + 1).padStart(2, "0")}-${batch.key}`, title: batch.title, count: batch.ids.length, ids: batch.ids }));
}

// ── 內容檔的 YAML：照 content/srd/bestiary 現有的寫法（短的物件與清單寫成一行）──
const SCHEMA_LINE = "# yaml-language-server: $schema=../../schema/bestiary.schema.json\n";
function creatureYaml(creature) {
  const doc = new YAML.Document(creature);
  const isEntry = value => value && typeof value === "object" && !Array.isArray(value) && "id" in value && "name" in value;
  YAML.visit(doc, {
    Map(key, node, ancestors) {
      if (ancestors.length <= 1) return;
      const json = node.toJSON();
      if (!isEntry(json) && JSON.stringify(json).length <= 110 && !Object.values(json).some(value => typeof value === "string" && value.length > 40)) node.flow = true;
    },
    Seq(key, node, ancestors) {
      if (ancestors.length <= 1) return;
      const json = node.toJSON();
      if (!json.some(isEntry) && JSON.stringify(json).length <= 110) node.flow = true;
    }
  });
  let text = doc.toString({ lineWidth: 0, flowCollectionPadding: true });
  // 區塊之間空一行（特性、動作、附贈、反應、傳奇動作）。
  text = text.replace(/\n(traits|actions|bonusActions|reactions|legendary):/g, "\n\n$1:");
  return SCHEMA_LINE + text;
}

const bestiaryDir = () => path.join(ROOT, "content", "srd", "bestiary");

module.exports = { initSiteSources, readJson, writeJson, parseArgs, planBatches, isBeastFriendCandidate, creatureYaml, crNumber, bestiaryDir };
