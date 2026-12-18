// 怪物資料庫對 SRD 英文的核對（比照 tools/spell-reference/validate.js --srd；不在 npm test、不進產物）：
// 把英文資料塊再轉一次，和 content/srd/bestiary 的內容檔逐欄比對（AC、HP、速度、屬性、豁免、技能、攻擊加值、觸及射程、傷害骰、DC、範圍、次數、法術…），
// 中文欄位比對代入記號與數字（和英文不多不少）；共用句也比對。
// 用法：node tools/bestiary/verify.js --srd <SRD 5.2.1 英文 Markdown 的資料夾> [生物 id …]
"use strict";
const path = require("path");
const { readYamlFile, listYaml } = require("../content/yaml");
const { parseSrd, createContext, convertAll } = require("./srd-convert");
const { compareStructure, checkTranslation, isTodo } = require("./compare");
const { initSiteSources, parseArgs, bestiaryDir } = require("./work");

function main() {
  const args = parseArgs(process.argv.slice(2), []);
  if (!args.srd) {
    console.error("用法：node tools/bestiary/verify.js --srd <SRD 英文 Markdown 資料夾> [生物 id …]");
    process.exitCode = 1;
    return;
  }
  const { spells, oldMonsters } = initSiteSources();
  const shared = readYamlFile(path.join(bestiaryDir(), "_shared.yaml"));
  const blocks = parseSrd(path.resolve(args.srd));
  const { results, shared: sharedEn } = convertAll(blocks, createContext({ spells, oldMonsters, blocks }), shared);
  const byEn = new Map(results.filter(result => !result.error).map(result => [result.draft.nameEn, result]));
  const files = listYaml(bestiaryDir()).filter(file => path.basename(file) !== "_shared.yaml");
  const only = new Set(args._);
  const report = [];
  for (const file of files) {
    const creature = readYamlFile(file);
    if (only.size && !only.has(creature.id)) continue;
    // 法術召喚物（summon，例如「召來坐騎」的異界坐騎）不在 SRD 的怪物章，譯文照該法術的 SRD 譯文，這裡不核對。
    if (creature.summon) continue;
    const result = byEn.get(creature.nameEn);
    if (!result) { report.push([creature.id, [`nameEn「${creature.nameEn}」在 SRD 英文裡找不到`]]); continue; }
    const problems = compareStructure(result.draft, creature);
    const items = new Map(result.items.map(item => [item.key, item]));
    const walk = (draft, content) => {
      if (isTodo(draft)) {
        const item = items.get(draft.slice(5));
        if (item && typeof content === "string") checkTranslation({ ...item, zh: content }).forEach(reason => problems.push(`${item.key}：${reason}`));
        return;
      }
      if (draft && typeof draft === "object" && content && typeof content === "object") Object.keys(draft).forEach(key => walk(draft[key], content[key]));
    };
    walk(result.draft, creature);
    report.push([creature.id, problems]);
  }
  const sharedProblems = [];
  for (const sentence of sharedEn.values()) {
    const zh = shared.sentences[sentence.id]?.text;
    if (zh) checkTranslation({ kind: "shared", en: sentence.en, zh }).forEach(reason => sharedProblems.push(`_shared:${sentence.id}：${reason}`));
  }
  let failed = 0;
  for (const [id, problems] of report) {
    if (!problems.length) continue;
    failed += 1;
    console.log(`✗ ${id}\n  - ${problems.join("\n  - ")}`);
  }
  if (sharedProblems.length) console.log(`✗ _shared.yaml\n  - ${sharedProblems.join("\n  - ")}`);
  console.log(`核對 ${report.length} 隻：${report.length - failed} 隻和英文一致${failed ? `，${failed} 隻有差異` : ""}${sharedProblems.length ? `；共用句 ${sharedProblems.length} 項有差異` : ""}。`);
  if (failed || sharedProblems.length) process.exitCode = 1;
}

if (require.main === module) main();
