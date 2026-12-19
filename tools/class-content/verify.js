// 選用的外部原文校核。建置只讀庫內 YAML，不需要 classes.md。
"use strict";
const fs = require("node:fs");
const { loadContent } = require("./load");

// 還原原書順序。網站把法術列表併入職業介紹，超魔和魔祈各自顯示在附錄頁籤。
function originalOrder(classDef) {
  const { overviewEn, features, appendix = [] } = classDef.srd;
  const [overview, spells = ""] = overviewEn.split(/\n(?=### [^\n]+ Spell List$)/m);
  const abilities = items => items.map(item => `#### Level ${item.level}: ${item.nameEn}\n${item.textEn}`);
  return [
    overview, ...abilities(features),
    ...appendix.map(item => `### ${item.nameEn}\n${item.textEn}`), spells,
    ...classDef.subclasses.filter(sub => sub.srd).flatMap(({ srd }) => [
      `### ${srd.titleEn}`, srd.introEn, ...abilities(srd.features)
    ])
  ].join("\n");
}

// 略過 HTML 表格與 Markdown 排版，保留英文、標點、等級與各格數值的順序。
function words(text) {
  return text.replace(/<[^>]+>/g, " ").replace(/^\| --- .+$/gm, "")
    .replace(/^(?:> ?|[-•] )/gm, "").replace(/[#*_]/g, "").replace(/\|/g, " ")
    .trim().replace(/\s+/g, " ");
}

function reference(id, source) {
  // 分頁時「違背誓言」側欄插入引導神力段落，且把豁免 DC 的句子也包進側欄。對齊譯文放在神聖感知後。
  const text = source.replace(/(^> ### Breaking Your Oath[\s\S]*?)\n> (If a Channel Divinity effect.+)\n\n(_Divine Sense\._.+)/m, "$2\n\n$3\n\n$1");
  // 英文 Markdown 的法術表有缺漏，依專案 SRD 法術與繁中列表校正。
  let value = words(text).replace("True Strike Divination —", "True Strike Divination M");
  if (id === "sorcerer") value = value.replace("Magic Weapon Transmutation — Mirror Image", "Magic Weapon Transmutation — Mind Spike Divination C Mirror Image");
  const next = { bard: "See Invisibility", sorcerer: "Scorching Ray", wizard: "Ray of Enfeeblement" }[id];
  if (next && !value.includes("Phantasmal Force Illusion C")) value = value.replace(next, `Phantasmal Force Illusion C ${next}`);
  return value;
}

function main() {
  const [flag, path] = process.argv.slice(2);
  if (flag !== "--srd" || !path) throw new Error("用法：node tools/class-content/verify.js --srd <SRD 5.2.1 英文 classes.md>");
  const source = fs.readFileSync(path, "utf8").replace(/\r/g, "");
  const { classes } = loadContent({ packs: ["srd"] });
  const remaining = new Set([...classes.values()].filter(item => item.srd).map(item => item.id));
  for (const block of source.split(/^## /m).slice(1)) {
    const id = block.split("\n")[0].trim().toLowerCase();
    if (!remaining.delete(id)) throw new Error(`classes.md：未對應或重複的職業 ${id}`);
    const expected = reference(id, block.slice(block.indexOf("\n")));
    const actual = words(originalOrder(classes.get(id)));
    if (actual === expected) continue;
    let index = 0;
    while (actual[index] === expected[index]) index++;
    const start = Math.max(0, index - 35);
    throw new Error(`${id} 原文不符\nclasses.md：${expected.slice(start, start + 100)}\nYAML：${actual.slice(start, start + 100)}`);
  }
  if (remaining.size) throw new Error(`classes.md 缺少職業：${[...remaining].join("、")}`);
  console.log("職業、子職、法術列表與附錄的英文原文校核通過。");
}

main();
