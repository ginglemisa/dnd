"use strict";

// Uses an already available Playwright runtime; no project package/build setup.
// NODE_PATH may point at the host's bundled node_modules. DND_BROWSER_CHANNEL
// optionally selects an installed browser (e.g. msedge on Windows).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadUserContent } = require("./tools/user-content-scripts");
const http = require("node:http");
const { chromium, webkit } = require("playwright");
require("./tools/regression-legal-notice");
const { keepD20Prompt } = require("./tools/regression-d20-prompt");
const { parseCheckArgs, selectChecks, runChecks } = require("./tools/regression-checks");
const { importQuickBuild, seedQuickBuild } = require("./tools/regression-quick-build");
const { expandAction, reloadAsOwner, gotoWorkspaceSheet, disableClassPrompts, targetPicker, clickTabletopUndo, closeDiceRoller, missedNotice, removeUsedWork, clickMenuEntry } = require("./tools/regression-workspace");

// Captured from parser-assisted output at 76a4172, before disconnecting it.
// Each class row is [mode, minimum level, label, persisted option key].
const baseline = {
  classes: {
    "barbarian": [
      ["bonus",1,"等級 1：狂暴","dynamic-bonus-barbarian-3te1cj"],
      ["action",2,"等級 2：魯莽攻擊","dynamic-action-class-8jjnkp"],
      ["action",3,"等級 3：狂怒（狂戰子職）","dynamic-action-barbarian-ekb4kt"],
      ["action",5,"等級 5：額外攻擊","dynamic-action-barbarian-113ebtz"],
      ["movement",5,"等級 5：快速移動","dynamic-movement-barbarian-18h2p2v"],
      ["bonus",7,"等級 7：本能飛撲","dynamic-bonus-barbarian-1iw4zkg"],
      ["movement",7,"等級 7：本能飛撲","dynamic-movement-barbarian-1iw4zkg"],
      ["reaction",10,"等級 10：報復（狂戰子職）","dynamic-reaction-barbarian-curated-retaliation"],
      ["bonus",14,"等級 14：懾人氣勢（狂戰子職）","dynamic-bonus-barbarian-curated-intimidating-presence"],
      ["action",15,"等級 15：持久狂暴","dynamic-action-barbarian-curated-persistent-rage"],
    ],
    "bard": [
      ["bonus",1,"等級 1：吟遊詩人激勵","dynamic-bonus-class-r7asqs"],
      ["reaction",3,"等級 3：唇槍舌劍（逸聞子職）","dynamic-reaction-class-1y0uv3b"],
      ["reaction",7,"等級 7：反迷惑","dynamic-reaction-class-ul9dq"],
    ],
    "cleric": [
    ],
    "druid": [
      ["bonus",2,"等級 2：荒野形態","dynamic-bonus-class-3u4zp1"],
      ["action",14,"等級 14：自然聖域（大地子職）","dynamic-action-druid-curated-natures-sanctuary"],
    ],
    "fighter": [
      ["bonus",1,"等級 1：回氣","dynamic-bonus-class-fj2om2"],
      ["bonus",5,"等級 5：戰術轉移","dynamic-bonus-class-1endlro"],
    ],
    "monk": [
      ["bonus",1,"等級 1：武藝","dynamic-bonus-class-muonvc"],
      ["bonus",2,"等級 2：聚氣凝神","dynamic-bonus-class-ricpmu"],
      ["bonus",3,"等級 3：散打技巧","dynamic-bonus-class-1kcppo0"],
      ["reaction",3,"等級 3：卸力化勁","dynamic-reaction-class-5l2yua"],
      ["reaction",4,"等級 4：輕身緩落","dynamic-reaction-class-1l1lc9s"],
      ["action",5,"等級 5：震懾打擊","dynamic-action-class-1g9j8ui"],
      ["bonus",6,"等級 6：運功療傷","dynamic-bonus-class-3mzm48"],
    ],
    "paladin": [
      ["bonus",1,"等級 1：聖療","dynamic-bonus-class-1ol2xxh"],
      ["bonus",3,"神聖感知","dynamic-bonus-class-1axs7np"],
    ],
    "ranger": [
    ],
    "rogue": [
      ["bonus",2,"等級 2：靈巧動作","dynamic-bonus-class-1vms7ce"],
      ["bonus",3,"等級 3：快手","dynamic-bonus-class-84ttm1"],
      ["bonus",3,"等級 3：穩定瞄準","dynamic-bonus-class-kwgie8"],
      ["reaction",5,"等級 5：直覺閃避","dynamic-reaction-class-5f9k5x"],
    ],
    "sorcerer": [
      ["bonus",1,"等級 1：天生術法","dynamic-bonus-class-1lqwnvp"],
      ["bonus",2,"魔力泉源","dynamic-bonus-class-i5lemn"],
      ["bonus",14,"等級 14：龍族之翼（龍族子職）","dynamic-bonus-sorcerer-curated-dragon-wings"],
    ],
    "warlock": [
    ],
    "wizard": [
    ],
  },
  races: {
    "dragonborn": {
      "1": {"action":[["吐息元素","dynamic-action-race-1loctyz"]],"bonus":[],"reaction":[],"movement":[]},
      "5": {"action":[["吐息元素","dynamic-action-race-1loctyz"]],"bonus":[["等級 5：龍翔天際","dynamic-bonus-race-1h4jffx"]],"reaction":[],"movement":[]},
      "8": {"action":[["吐息元素","dynamic-action-race-1loctyz"]],"bonus":[["等級 5：龍翔天際","dynamic-bonus-race-1h4jffx"]],"reaction":[],"movement":[]},
    },
    "dwarf": {
      "1": {"action":[],"bonus":[["石中精妙","dynamic-bonus-race-m9n3bt"]],"reaction":[],"movement":[]},
      "5": {"action":[],"bonus":[["石中精妙","dynamic-bonus-race-m9n3bt"]],"reaction":[],"movement":[]},
      "8": {"action":[],"bonus":[["石中精妙","dynamic-bonus-race-m9n3bt"]],"reaction":[],"movement":[]},
    },
    "elf": {
      "1": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "5": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "8": {"action":[],"bonus":[],"reaction":[],"movement":[]},
    },
    "gnome": {
      "forest_gnome1": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "forest_gnome5": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "forest_gnome8": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "rock_gnome1": {"action":[],"bonus":[["岩石侏儒","dynamic-bonus-race-1ljlrzt"]],"reaction":[],"movement":[]},
      "rock_gnome5": {"action":[],"bonus":[["岩石侏儒","dynamic-bonus-race-1ljlrzt"]],"reaction":[],"movement":[]},
      "rock_gnome8": {"action":[],"bonus":[["岩石侏儒","dynamic-bonus-race-1ljlrzt"]],"reaction":[],"movement":[]},
    },
    "goliath": {
      "cloud1": {"action":[],"bonus":[["雲遊四方","dynamic-bonus-race-r7ggqg"]],"reaction":[],"movement":[]},
      "cloud5": {"action":[],"bonus":[["雲遊四方","dynamic-bonus-race-r7ggqg"],["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "cloud8": {"action":[],"bonus":[["雲遊四方","dynamic-bonus-race-r7ggqg"],["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "fire1": {"action":[["星火燎原","dynamic-action-race-1vjg9hw"]],"bonus":[],"reaction":[],"movement":[]},
      "fire5": {"action":[["星火燎原","dynamic-action-race-1vjg9hw"]],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "fire8": {"action":[["星火燎原","dynamic-action-race-1vjg9hw"]],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "frost1": {"action":[["凜若冰霜","dynamic-action-race-cc167a"]],"bonus":[],"reaction":[],"movement":[]},
      "frost5": {"action":[["凜若冰霜","dynamic-action-race-cc167a"]],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "frost8": {"action":[["凜若冰霜","dynamic-action-race-cc167a"]],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "hill1": {"action":[["地動山搖","dynamic-action-race-11249i9"]],"bonus":[],"reaction":[],"movement":[]},
      "hill5": {"action":[["地動山搖","dynamic-action-race-11249i9"]],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "hill8": {"action":[["地動山搖","dynamic-action-race-11249i9"]],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[],"movement":[]},
      "stone1": {"action":[],"bonus":[],"reaction":[["堅若磐石","dynamic-reaction-race-16nfphm"]],"movement":[]},
      "stone5": {"action":[],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[["堅若磐石","dynamic-reaction-race-16nfphm"]],"movement":[]},
      "stone8": {"action":[],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[["堅若磐石","dynamic-reaction-race-16nfphm"]],"movement":[]},
      "storm1": {"action":[],"bonus":[],"reaction":[["轟雷掣電","dynamic-reaction-race-4cc8u8"]],"movement":[]},
      "storm5": {"action":[],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[["轟雷掣電","dynamic-reaction-race-4cc8u8"]],"movement":[]},
      "storm8": {"action":[],"bonus":[["等級 5：巨化形體","dynamic-bonus-race-1svsj4g"]],"reaction":[["轟雷掣電","dynamic-reaction-race-4cc8u8"]],"movement":[]},
    },
    "halfling": {
      "1": {"action":[["吉運","dynamic-action-race-1migdkt"],["天生善匿","dynamic-action-race-150qsdc"]],"bonus":[],"reaction":[],"movement":[["半身人靈巧","dynamic-movement-race-hkw7d1"]]},
      "5": {"action":[["吉運","dynamic-action-race-1migdkt"],["天生善匿","dynamic-action-race-150qsdc"]],"bonus":[],"reaction":[],"movement":[["半身人靈巧","dynamic-movement-race-hkw7d1"]]},
      "8": {"action":[["吉運","dynamic-action-race-1migdkt"],["天生善匿","dynamic-action-race-150qsdc"]],"bonus":[],"reaction":[],"movement":[["半身人靈巧","dynamic-movement-race-hkw7d1"]]},
    },
    "human": {
      "1": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "5": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "8": {"action":[],"bonus":[],"reaction":[],"movement":[]},
    },
    "orc": {
      "1": {"action":[],"bonus":[["熱血湧動","dynamic-bonus-race-ydqmx5"]],"reaction":[],"movement":[]},
      "5": {"action":[],"bonus":[["熱血湧動","dynamic-bonus-race-ydqmx5"]],"reaction":[],"movement":[]},
      "8": {"action":[],"bonus":[["熱血湧動","dynamic-bonus-race-ydqmx5"]],"reaction":[],"movement":[]},
    },
    "tiefling": {
      "1": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "5": {"action":[],"bonus":[],"reaction":[],"movement":[]},
      "8": {"action":[],"bonus":[],"reaction":[],"movement":[]},
    },
  },
  feats: {
    "警覺": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "魔法學徒": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "兇蠻打手": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "熟習": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "醫療兵": {
      "action": [["急救處置","dynamic-action-feat-curated-wg0piw"],["穩定療效","dynamic-action-feat-curated-1g8q2rg"]],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "強韌體魄": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "屬性值提升": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "擒抱者": {
      "action": [["重拳擒抱","dynamic-action-feat-curated-1cls37s"]],
      "bonus": [],
      "reaction": [],
      "movement": [["迅捷摔技","dynamic-movement-feat-curated-1sgt8ux"]],
    },
    "衝鋒猛擊": {
      "action": [["直線衝擊","dynamic-action-feat-curated-1wgp658"]],
      "bonus": [],
      "reaction": [],
      "movement": [["加速疾走","dynamic-movement-feat-curated-eyil2q"],["直線衝擊","dynamic-movement-feat-curated-1wgp658"]],
    },
    "雙持追擊": {
      "action": [["雙持追擊","dynamic-action-feat-curated-1s2ain5"],["快速換手","dynamic-action-feat-curated-1y6ydu8"]],
      "bonus": [["雙持追擊","dynamic-bonus-feat-rklusa"]],
      "reaction": [],
      "movement": [],
    },
    "尋物好手": {
      "action": [],
      "bonus": [["信手拈來","dynamic-bonus-feat-a4ncv1"]],
      "reaction": [],
      "movement": [],
    },
    "最佳旅伴": {
      "action": [["妙語如珠","dynamic-action-feat-curated-6sujmi"]],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "重甲減傷": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "封鎖者": {
      "action": [],
      "bonus": [],
      "reaction": [["封鎖者","dynamic-reaction-feat-curated-2630aj"]],
      "movement": [],
    },
    "迅捷步法": {
      "action": [["跨越險地","dynamic-action-feat-curated-mvkxkp"]],
      "bonus": [],
      "reaction": [],
      "movement": [["跨越險地","dynamic-movement-feat-curated-mvkxkp"]],
    },
    "臨陣施法": {
      "action": [],
      "bonus": [],
      "reaction": [["迎擊法術","dynamic-reaction-feat-dkui7n"]],
      "movement": [],
    },
    "箭術": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "防禦": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "巨武器戰鬥": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
    "雙武器戰鬥": {
      "action": [],
      "bonus": [],
      "reaction": [],
      "movement": [],
    },
  },
};

// Personalized option identities captured from main 424680f; cleric upgrade is intentional.
const personalizedClasses = {
  monk: [
    ["action",1,"等級 1：武藝","dynamic-action-monk-curated-martial-arts-action"],
    ["bonus",1,"等級 1：武藝","dynamic-bonus-monk-curated-martial-arts-bonus"],
    ["bonus",2,"等級 2：聚氣凝神","dynamic-bonus-monk-curated-focused-aim"],
    ["action",2,"等級 2：調息歸元","dynamic-action-monk-curated-uncanny-metabolism"],
    ["reaction",3,"等級 3：卸力化勁","dynamic-reaction-monk-curated-deflect-attacks"],
    ["reaction",4,"等級 4：輕身緩落","dynamic-reaction-monk-curated-slow-fall"],
    ["action",5,"等級 5：震懾打擊","dynamic-action-monk-curated-stunning-strike"],
    ["action",5,"等級 5：額外攻擊","dynamic-action-monk-curated-extra-attack"],
    ["bonus",6,"等級 6：運功療傷（散手子職）","dynamic-bonus-monk-curated-wholeness-of-body"],
    ["movement",9,"等級 9：飛簷走壁","dynamic-movement-monk-curated-acrobatic-movement"],
    ["action",17,"等級 17：震顫掌（散手子職）","dynamic-action-monk-curated-quivering-palm"],
    ["action",18,"等級 18：卓越護體","dynamic-action-monk-curated-superior-defense"]
  ],
  paladin: [
    ["bonus",1,"等級 1：聖療","dynamic-bonus-paladin-curated-lay-on-hands"],
    ["bonus",3,"等級 3：神聖感知","dynamic-bonus-paladin-curated-divine-sense"],
    ["action",3,"等級 3：祝聖武器（奉獻子職）","dynamic-action-paladin-curated-sacred-weapon"],
    ["action",5,"等級 5：額外攻擊","dynamic-action-paladin-curated-extra-attack"],
    ["action",6,"等級 6：守護靈氣","dynamic-action-paladin-curated-aura-of-protection"],
    ["action",9,"等級 9：聖威懾敵","dynamic-action-paladin-curated-abjure-foes"],
    ["bonus",20,"等級 20：聖潔光輪（奉獻子職）","dynamic-bonus-paladin-curated-holy-nimbus"]
  ],
  rogue: [
    ["action",1,"等級 1：偷襲","dynamic-action-rogue-curated-sneak-attack"],
    ["bonus",3,"等級 3：快手（妙手子職）","dynamic-bonus-rogue-curated-fast-hands"],
    ["movement",3,"等級 3：高來高去（妙手子職）","dynamic-movement-rogue-curated-second-story-work"],
    ["bonus",3,"等級 3：穩定瞄準","dynamic-bonus-rogue-curated-steady-aim"],
    ["bonus",2,"等級 2：靈巧動作","dynamic-bonus-class-1vms7ce"],
    ["reaction",5,"等級 5：直覺閃避","dynamic-reaction-class-5f9k5x"]
  ],
  fighter: [
    ["bonus",1,"等級 1：回氣","dynamic-bonus-fighter-qmmfue"],
    ["action",2,"等級 2：動作如潮","dynamic-action-fighter-1870147"],
    ["action",2,"等級 2：戰術思維","dynamic-action-fighter-tactical-mind"],
    ["movement",3,"等級 3：運動健將（勇士子職）","dynamic-movement-fighter-1s26hvz"],
    ["action",5,"等級 5：額外攻擊","dynamic-action-fighter-113ebtz"],
    ["movement",5,"等級 5：戰術轉移","dynamic-movement-fighter-1liysqo"]
  ],
  ranger: [
    ["action",3,"等級 3：狩獵目標（獵人子職）","dynamic-action-ranger-vdr4tc"],
    ["action",5,"等級 5：額外攻擊","dynamic-action-ranger-113ebtz"],
    ["movement",6,"等級 6：越野","dynamic-movement-ranger-bulhou"],
    ["action",7,"等級 7：防守戰術（獵人子職）","dynamic-action-ranger-p55ifk"],
    ["action",10,"等級 10：不知疲倦","dynamic-action-ranger-curated-tireless"],
    ["bonus",1,"等級 1：獵人印記","dynamic-bonus-ranger-curated-hunters-mark"],
    ["bonus",14,"等級 14：自然帷幕","dynamic-bonus-ranger-curated-natures-veil"],
    ["reaction",15,"等級 15：卓越狩獵防禦（獵人子職）","dynamic-reaction-ranger-curated-superior-hunters-defense"]
  ],
  warlock: [
    ["action",2,"等級 2：巧取魔源","dynamic-action-warlock-curated-arcane-recovery"],
    ["action",6,"等級 6：黑暗強運（邪魔子職）","dynamic-action-warlock-curated-dark-ones-own-luck"],
    ["action",14,"等級 14：打入地獄（邪魔子職）","dynamic-action-warlock-curated-hurl-through-hell"]
  ],
  wizard: [
    ["action",3,"等級 3：強力戲法（塑能子職）","dynamic-action-wizard-curated-potent-cantrip"],
    ["action",5,"等級 5：記憶法術","dynamic-action-wizard-curated-memorize-spell"],
    ["action",6,"等級 6：法術塑形（塑能子職）","dynamic-action-wizard-curated-sculpt-spells"]
  ],
  cleric: [
    ["action",2,"等級 2：神聖火花","dynamic-action-cleric-1c18bru"],
    ["action",2,"等級 2：驅散不死生物","dynamic-action-cleric-xonbxu"],
    ["action",3,"等級 3：生命門徒（生命子職）","dynamic-action-cleric-1ocjvx6"],
    ["action",3,"等級 3：維持生命（生命子職）","dynamic-action-cleric-aoatsu"],
    ["action",10,"等級 10：神聖干預","dynamic-action-cleric-curated-divine-intervention"]
  ]
};

const additions = {
  bard: [["action", 14, "等級 14：無雙絕技（逸聞子職）", "dynamic-action-bard-peerless-skill"]],
  cleric: [["action", 2, "等級 2：神聖火花", "dynamic-action-cleric-1c18bru"], ["action", 2, "等級 2：驅散不死生物", "dynamic-action-cleric-xonbxu"], ["action", 3, "等級 3：維持生命（生命子職）"]],
  druid: [["action", 2, "等級 2：荒野夥伴"], ["action", 3, "等級 3：大地之援（大地子職）"],
    ["bonus", 14, "移動自然聖域", "dynamic-bonus-druid-move-natures-sanctuary"]],
  fighter: [["action", 2, "等級 2：動作如潮"]],
  paladin: [["action", 3, "等級 3：祝聖武器（奉獻子職）"]]
};

// 依等級換名稱的按鈕（內容檔 actions[].label.byLevel）：從該等級起的按鈕文字。
const levelLabels = {
  "dynamic-action-fighter-113ebtz": { 11: "等級 11：兩次額外攻擊", 20: "等級 20：三次額外攻擊" }
};

async function verifyCoverage(page) {
  return page.evaluate(({ baseline, additions, personalizedClasses, levelLabels }) => {
    let assertions = 0;
    function check(condition, message) { assertions++; if (!condition) throw new Error(message); }
    const modes = ["basic", "action", "bonus", "reaction", "movement"];
    const el = id => document.getElementById(id);
    const options = (mode, source) => ActionPanel.getTabletopOptions(mode).filter(o => !source || o.source === source);
    function unique(mode) {
      const entries = options(mode);
      check(new Set(entries.map(e => e.key)).size === entries.length, `${mode}: duplicate keys`);
      check(new Set(entries.map(e => `${e.source}|${e.label}`)).size === entries.length, `${mode}: duplicate abilities`);
      check(entries.every(e => e.description.trim()), `${mode}: missing description`);
    }
    function setClass(name, level) {
      el("class").value = name; el("level").value = String(level); updateClassFeature();
    }
    for (const name of Object.keys(classFeatures)) {
      check(Object.hasOwn(baseline.classes, name), `${name}: class missing from audit`);
      for (let level = 1; level <= (classRules[name]?.maxLevel || 10); level++) {
        setClass(name, level);
        const expected = (personalizedClasses[name] || [...baseline.classes[name], ...(additions[name] || [])])
          .filter(r => r[1] <= level && !/1iw4zkg|ekb4kt|1ocjvx6/u.test(r[3] || ""));
        for (const mode of modes) {
          const actual = options(mode, "職業");
          const wanted = expected.filter(r => r[0] === mode);
          check(actual.length === wanted.length, `${name} ${level} ${mode}: unexpected class/subclass actions`);
          for (const [, , label, key] of wanted) {
            const renamed = Object.entries(levelLabels[key] || {}).filter(([from]) => level >= Number(from)).pop()?.[1];
            const expectedLabel = name === "cleric" && label === "等級 2：驅散不死生物" && level >= 5 ? "等級 5：焚燒不死生物" : renamed || label;
            check(actual.some(e => e.label === expectedLabel && (!key || e.key === key)), `${name} ${level}: missing ${expectedLabel} / legacy key`);
          }
          unique(mode);
        }
      }
      // Removing or changing rendered headings/prose must not change action rules.
      const snapshot = JSON.stringify(modes.map(m => options(m, "職業")));
      el("classFeatures").innerHTML = "<h3>等級 1：虛構特性</h3><p>你可使用附贈動作或反應攻擊。</p>";
      check(snapshot === JSON.stringify(modes.map(m => options(m, "職業"))), `${name}: still depends on rendered feature prose`);
    }
    // class-content.generated.js (built from content/) is the single prose source: every referenced block and value slot must resolve.
    const descriptionIssues = ActionPanel.getClassDescriptionIssues();
    check(descriptionIssues.length === 0, `class description source issues:\n${descriptionIssues.join("\n")}`);
    // Tabletop copy is built per block (tools/class-content): headings and class-page-only copy are dropped, tabletop-only copy is plain text.
    const tabletopSource = Object.values(classTabletopText).flatMap(entry => [...Object.values(entry.tabletop), ...Object.values(entry.summaries)]).join("");
    check(!/<h3|data-tabletop-(?:only|hide)|data-overview-hide|\shidden/.test(tabletopSource), "Built tabletop copy has no class headings or hide/only markers");
    check(!/data-tabletop-|data-overview-hide/.test(Object.values(classFeatures).join("")), "Class details carry no tabletop-only copy or markers");
    const rogueText = classTabletopText.rogue;
    try {
      classTabletopText.rogue = {
        tabletop: {
          "rogue-cunning-action": '<p>加值 <span data-tabletop-value="proficiencyBonus">熟練加值</span>；未知 <span data-tabletop-value="unknown-test-value">保留通用文字</span>。</p><p>跑團補充</p>',
          "rogue-test-upgrade": "<p>五級補充</p>"
        },
        summaries: {}
      };
      const upgraded = ["rogue-cunning-action", { id: "rogue-test-upgrade", level: 5 }];
      setClass("rogue", 2);
      const marked = ActionPanel.getClassDescription("rogue", "rogue-cunning-action");
      check(marked.includes("加值 2；") && marked.includes("保留通用文字"), "Description value slots resolve or keep fallback copy");
      check(!ActionPanel.getClassDescription("rogue", upgraded).includes("五級補充"), "Level-gated description block waits for its level");
      check(ActionPanel.getClassDescription("rogue", ["rogue-cunning-action", "rogue-missing"]) === "", "Missing description block yields no partial description");
      setClass("rogue", 5);
      const joined = ActionPanel.getClassDescription("rogue", upgraded);
      check(joined.includes("加值 3；") && joined.endsWith("跑團補充\n\n五級補充"), "Level-gated description blocks join in order with current values");
      const fixtureIssues = ActionPanel.getClassDescriptionIssues();
      check(fixtureIssues.some(issue => issue.includes('"rogue-uncanny-dodge"')) && fixtureIssues.some(issue => issue.includes('"unknown-test-value"')), "Description issues report missing blocks and unknown value slots");
    } finally {
      classTabletopText.rogue = rogueText;
    }
    check(ActionPanel.getClassDescriptionIssues().length === 0, "Restored class descriptions resolve");
    const classOption = (mode, label) => options(mode, "職業").find(o => o.label.includes(label));
    for (const [level, die] of [[3, 6], [5, 8], [10, 10], [15, 12], [4, 6]]) {
      setClass("bard", level);
      const words = classOption("reaction", "唇槍舌劍");
      check(words.resourceKey === "bard-inspiration" && words.description.includes(`激勵骰（1d${die}）`), "Cutting Words uses the current Inspiration die");
      check(words.resolution[0].effect.kind === "penalty" && words.resolution[0].effect.formula === `1d${die}`, "Cutting Words rolls the displayed die");
    }
    for (const [level, dice] of [[3, "2d6"], [10, "3d6"], [14, "4d6"], [13, "3d6"], [9, "2d6"]]) {
      setClass("druid", level);
      const aid = classOption("action", "大地之援").description;
      check(aid.includes(`受到 ${dice} 黯蝕傷害`) && aid.includes(`恢復 ${dice} 生命值`) && !aid.includes("等級提升")
        && getDruidWildShapeRules(level).aidDice === dice, "Land's Aid matches both rolls at the current druid level");
    }
    for (const [level, cha, hp] of [[3, "3", 1], [8, "18", 12], [5, "16", 8]]) {
      setClass("warlock", level);
      el("cha").value = cha;
      const blessing = TabletopMode.getClassHintEntries("overview").filter(entry => entry.label === "黑暗之賜");
      for (const panel of ["weapons", "spells"]) check(TabletopMode.getClassHintEntries(panel).some(entry =>
        entry.label === "黑暗之賜" && entry.detail === `你將敵人 HP 降至 0 時，獲得 ${hp} 點臨時 HP。`), "Dark One's Blessing uses the short attack reminder");
      check(blessing.length === 1 && blessing[0].detail.includes(`你將敵人的生命值降至 0 時，獲得 ${hp} 點臨時生命值`)
        && blessing[0].detail.includes("其他人將距你 10 呎內的敵人生命值降至 0"), "Dark One's Blessing: distance applies only to other people's kills");
    }
    for (const level of [1, 4, 5, 8]) {
      setClass("bard", level);
      const inspiration = classOption("bonus", "吟遊詩人激勵").description;
      check(inspiration.includes("短休或長休後全部恢復") === (level >= 5), "Inspiration recovery upgrades at level 5");
      check((inspiration.includes("消耗 1 個法術位恢復 1 次激勵使用次數") && inspiration.includes("不需動作")) === (level >= 5), "Font of Inspiration conversion has a level gate");
      check(inspiration.includes(`激勵骰：目前為 d${level >= 5 ? 8 : 6}`), "Inspiration shows the current die");
    }
    for (const [level, uses] of [[1, 2], [3, 3], [6, 4]]) {
      setClass("barbarian", level);
      const rage = classOption("bonus", "狂暴").description;
      check(rage.includes(`使用次數：${uses} 次`) && rage.includes("短休後恢復 1 次") && rage.includes("長休後全部恢復"), "Rage shows current uses and recovery");
      check(rage.includes("穿上重甲") && rage.includes("陷入失能") && rage.includes("超過 10 分鐘"), "Rage retains termination conditions");
      check(rage.includes("目前 +2") && !rage.includes("本能飛撲"), "Rage shows current damage bonus; Instinctive Pounce waits for level 7");
      check(rage.includes("原初學識") === (level >= 3), "Rage adds skill uses at 3");
      check(rage.includes("無我狂暴") === (level >= 6) && rage.includes("解除身上的魅惑與恐慌") === (level >= 6),
        "Mindless Rage explains both immediate removal and immunity at 6");
    }
    for (const [level, uses, hours] of [[2, 2, 1], [6, 3, 3], [8, 3, 4]]) {
      setClass("druid", level);
      const wildShape = classOption("bonus", "荒野形態").description;
      check(wildShape.includes(`使用次數：${uses} 次`) && wildShape.includes(`（目前 ${hours} 小時）`) && wildShape.includes(`（目前 ${level} 點）`), "Wild Shape shows current uses, duration and temporary HP");
      check(["提前結束", "短休後恢復 1 次", "變形規則", "遊戲數據", "熟練項", "施法限制", "裝備互動"].every(text => wildShape.includes(text)), "Wild Shape retains ending, recovery and transformation rules");
      check(!/最大挑戰等級|建議選擇：|查看其他動物|見下方/.test(wildShape), "Wild Shape hides form tables and known-form lists");
      check(wildShape.includes("上限 " + (level >= 8 ? "1" : level >= 4 ? "1/2" : "1/4"))
        && wildShape.includes("可選會飛") === (level >= 8), "Wild Shape shows current CR and flight restrictions");
    }
    setClass("monk", 6);
    for (const score of ["16", "8", ""]) {
      el("wis").value = score;
      const wholeness = classOption("bonus", "運功療傷").description;
      check(wholeness.includes("使用次數：等同感知調整值（至少 1 次），長休後全部恢復"), "Wholeness retains its use limit even with low/unset Wisdom");
    }
    check(/^在(?:自己的|自身)回合以「?輕型」?武器執行攻擊動作後/.test(options("bonus").find(o => o.key === "offhand-attack").description), "Offhand attack requires the Attack action with a Light weapon on your turn");
    for (const level of [2, 3, 5, 8]) {
      setClass("monk", level); el("wis").value = "16"; el("dex").value = "18";
      check(classOption("bonus", "聚氣凝神").description.includes("散打技巧") === (level >= 3), "Open Hand is folded into Focus at level 3");
      check(classOption("bonus", "聚氣凝神").description.includes(`DC = ${level >= 5 ? 14 : 13}`), "Focus shows the current save DC");
      check(classOption("action", "武藝").description.includes(`目前為 1d${level >= 5 ? 8 : 6}`), "Martial Arts shows the current die");
      if (level >= 3) check(classOption("reaction", "卸力化勁").description.includes(`1d10 + ${4 + level}`), "Deflect Attacks shows current reduction");
      check(!classOption("bonus", "散打技巧"), "no standalone Open Hand duplicate");
      check(classOption("action", "武藝").description === classOption("bonus", "武藝").description, "Martial Arts shares its Action/Bonus summary");
      if (level >= 4) check(classOption("reaction", "輕身緩落").description.includes(`${level * 5}`), "Slow Fall uses current level");
      if (level >= 4) check(ActionPanel.getClassOverviewDescription("monk", "monk-slow-fall").includes(` ${level * 5} 點傷害`), "Slow Fall overview reads the same scaled source");
      if (level >= 6) check(ActionPanel.getClassOverviewDescription("monk", "monk-empowered-strikes").includes("力場傷害"), "Empowered Strikes reminder reads the class source");
      setClass("rogue", level);
      const sneak = classOption("action", "偷襲").description;
      check(sneak.includes(`${Math.ceil(level / 2)}d6`), "Sneak Attack scales with level");
      check(sneak.includes("命中時") && sneak.includes("與武器傷害類型相同"), "Sneak Attack retains hit requirement and damage type");
      check(sneak.includes("靈巧打擊") === (level >= 5), "Cunning Strike is folded into Sneak Attack at level 5");
      if (level === 5) {
        check(sneak.includes("擲傷害骰前扣除每個效果所需的偷襲傷害骰，效果在這次攻擊造成傷害後立即發生"), "Cunning Strike timing is clear at level 5");
        check(sneak.includes("目標在自己的每個回合結束時重做豁免"), "Poison saves repeat on the target's turns");
      }
      check(sneak.includes(`DC＝${level >= 5 ? 15 : 14}`) === (level >= 5), "Cunning Strike shows the current save DC");
      check(!classOption("action", "靈巧打擊"), "no standalone Cunning Strike duplicate");
      setClass("fighter", level);
      const wind = classOption("bonus", "回氣").description;
      check(wind.includes(`1d10 + ${level}`) && wind.includes("戰術轉移") === (level >= 5), "Second Wind scales and includes Tactical Shift at level 5");
      check(wind.includes(`使用次數：${level >= 4 ? 3 : 2} 次`), "Second Wind shows current uses");
      check(!TabletopMode.getClassHintEntries("overview").some(item => item.label === "戰術轉移"), "Tactical Shift stays with Second Wind and movement");
      check(!classOption("bonus", "戰術轉移") && !!classOption("movement", "戰術轉移") === (level >= 5), "Tactical Shift uses Movement shortcut");
    }
    // 戰士 11–20 級：額外攻擊的按鈕名稱與次數、動作如潮與不屈的次數（按鈕說明與跑團資源）。
    for (const [level, attacks, label, surge, indomitable] of [
      [10, 2, "等級 5：額外攻擊", 1, 1], [11, 3, "等級 11：兩次額外攻擊", 1, 1], [13, 3, "等級 11：兩次額外攻擊", 1, 2],
      [17, 3, "等級 11：兩次額外攻擊", 2, 3], [20, 4, "等級 20：三次額外攻擊", 2, 3]
    ]) {
      setClass("fighter", level);
      const attack = options("action", "職業").find(o => o.key === "dynamic-action-fighter-113ebtz");
      check(attack?.label === label && attack.description.includes(`可以攻擊 ${attacks} 次`), `Fighter ${level}: Extra Attack button shows ${attacks} attacks`);
      check(classOption("action", "動作如潮").description.includes(`使用次數：${surge} 次`)
        && classOption("action", "動作如潮").description.includes("每回合最多 1 次") === (level >= 17), `Fighter ${level}: Action Surge shows ${surge} uses`);
      check(classOption("bonus", "回氣").description.includes("使用次數：4 次"), `Fighter ${level}: Second Wind stays at 4 uses`);
      const specs = TabletopMode.getRestContext().specs;
      check(specs.find(spec => spec.key === "fighter-action-surge")?.maximum === surge
        && specs.find(spec => spec.key === "fighter-indomitable")?.maximum === indomitable, `Fighter ${level}: Action Surge ${surge} and Indomitable ${indomitable} resources`);
    }
    // 野蠻人 11–20 級：狂暴次數與傷害、狂怒骰、頑強狂暴與持久狂暴（接在狂暴說明）、殘暴打擊 13／17 級、懾人氣勢 DC。
    el("str").value = "18"; el("con").value = "14";
    for (const [level, uses, damage] of [[10, 4, 3], [11, 4, 3], [12, 5, 3], [13, 5, 3], [14, 5, 3], [15, 5, 3], [16, 5, 4], [17, 6, 4], [20, 6, 4]]) {
      setClass("barbarian", level);
      const rage = classOption("bonus", "狂暴").description;
      check(rage.includes(`使用次數：${uses} 次`) && rage.includes(`目前 +${damage}`), `Barbarian ${level}: Rage shows ${uses} uses and +${damage}`);
      check(rage.includes("頑強狂暴") === (level >= 11) && rage.includes(`（目前 ${level * 2} 點）`) === (level >= 11), `Barbarian ${level}: Relentless Rage folded into Rage with current HP`);
      check(rage.includes("持久狂暴") === (level >= 15), `Barbarian ${level}: Persistent Rage folded into Rage at 15`);
      check(rage.includes("陷入昏迷") === (level >= 15) && rage.includes("下個回合結束") === (level < 15),
        "Rage replaces its duration and ending conditions");
      const strikeHint = TabletopMode.getClassHintEntries("weapons").find(item => item.label === "殘暴打擊");
      check(strikeHint?.detail.includes(level >= 17 ? "2d10" : "1d10") && strikeHint.detail.includes(level >= 17 ? "2 種" : "1 種"), "Brutal Strike hint scales once");
      const reckless = classOption("action", "魯莽").description;
      check(reckless.includes(`額外受到 ${level >= 17 ? "2d10" : "1d10"} 傷害`) && reckless.includes(level >= 17 ? "選 2 種不同效果" : "選 1 種效果"), `Barbarian ${level}: Brutal Strike dice and effect count`);
      check(reckless.includes("踉蹌一擊") === (level >= 13) && reckless.includes("破甲一擊") === (level >= 13), `Barbarian ${level}: Improved Brutal Strike effects at 13`);
      check(reckless.includes(`額外傷害：${damage}d6`), `Barbarian ${level}: Frenzy dice follow Rage Damage`);
      check(!!classOption("bonus", "懾人氣勢") === (level >= 14), `Barbarian ${level}: Intimidating Presence at 14`);
      if (level >= 14) check(classOption("bonus", "懾人氣勢").description.includes(`DC ${8 + 4 + (level >= 17 ? 6 : 5)}`), `Barbarian ${level}: Intimidating Presence DC`);
      const specs = TabletopMode.getRestContext().specs;
      check(specs.find(spec => spec.key === "barbarian-rage")?.maximum === uses, `Barbarian ${level}: Rage resource`);
      check(!!specs.find(spec => spec.key === "barbarian-relentless-rage") === (level >= 11) && !!specs.find(spec => spec.key === "barbarian-persistent-rage") === (level >= 15), `Barbarian ${level}: Relentless / Persistent Rage resources`);
    }
    el("str").value = "";
    check(ActionPanel.getClassDescription("barbarian", "barbarian-intimidating-presence").includes("DC 8 + 力量調整值 + 熟練加值"),
      "Intimidating Presence keeps the formula when Strength is blank");
    el("str").value = "18";
    // 武僧 11–20 級：武藝骰、專注點、無甲移動、流雲步與卸化萬象接在既有按鈕、震顫掌 DC。
    el("wis").value = "16"; el("dex").value = "18";
    for (const [level, die, bonus] of [[9, 8, 15], [10, 8, 20], [11, 10, 20], [13, 10, 20], [14, 10, 25], [17, 12, 25], [18, 12, 30], [20, 12, 30]]) {
      setClass("monk", level);
      check(classOption("action", "武藝").description.includes(`目前為 1d${die}`), `Monk ${level}: Martial Arts die 1d${die}`);
      check(TabletopMode.getRestContext().specs.find(spec => spec.key === "monk-focus-points")?.maximum === level, `Monk ${level}: Focus Points`);
      check(getCharacterSpeedBreakdown({ baseSpeed: 30, race: "human", className: "monk", level }).total === 30 + bonus, `Monk ${level}: Unarmored Movement +${bonus}`);
      check(classOption("bonus", "聚氣凝神").description.includes("流雲步") === (level >= 11), `Monk ${level}: Fleet Step folded into Focus`);
      check(classOption("reaction", "卸力化勁").description.includes("卸化萬象") === (level >= 13), `Monk ${level}: Deflect Energy folded into Deflect Attacks`);
      const reminders = TabletopMode.getClassHintEntries("overview");
      const deflection = reminders.find(item => item.label === "卸力化勁");
      check(deflection?.detail.startsWith(level >= 13 ? "攻擊命中你時，無論傷害類型" : "攻擊命中你且傷害包含鈍擊、穿刺或揮砍時"), "Deflection hint tracks the level 13 upgrade");
      check(reminders.some(item => item.label === "調息歸元") && !reminders.some(item => item.label === "凝神入化"),
        "專注點滿時仍可用調息歸元治療，不必提醒恢復至 4 點");
      const focus = classOption("bonus", "聚氣凝神").description;
      check(focus.includes(`進行 ${level >= 10 ? 3 : 2} 次徒手打擊`) && focus.includes("自願生物") === (level >= 10)
        && focus.includes(`獲得 2d${die} 點臨時生命值`) === (level >= 10), "Focus upgrades all three techniques in place");
      check(classOption("reaction", "卸力化勁").description.includes("包含鈍擊") === (level < 13), "Deflect Energy replaces damage restriction");
      check(!!classOption("action", "震顫掌") === (level >= 17) && !!classOption("action", "卓越護體") === (level >= 18), `Monk ${level}: Quivering Palm / Superior Defense buttons`);
      if (level >= 17) {
        const palm = classOption("action", "震顫掌").description;
        check(palm.includes("（DC 17）") && palm.includes(`持續 ${level} 天`), `Monk ${level}: Quivering Palm DC and duration`);
      }
    }
    // 盜賊 11–20 級：偷襲骰、強化靈巧打擊（最多 2 種）、詭詐打擊接在偷襲說明、逢凶化吉資源。
    for (const [level, dice] of [[10, 5], [11, 6], [13, 7], [14, 7], [15, 8], [17, 9], [19, 10], [20, 10]]) {
      setClass("rogue", level);
      const hints = TabletopMode.getClassHintEntries("weapons");
      const cunning = hints.find(item => item.label === "靈巧打擊")?.detail;
      check(hints.find(item => item.label === "偷襲")?.detail.includes(`${dice}d6`) && cunning.includes(level >= 11 ? "2 種" : "1 種")
        && cunning.includes("悶棍") === (level >= 14), "Rogue hints include only unlocked dice and effects");
      const sneak = classOption("action", "偷襲").description;
      check(sneak.includes(`${dice}d6`), `Rogue ${level}: Sneak Attack ${dice}d6`);
      check(sneak.includes(level >= 11 ? "可放棄偷襲傷害骰，最多套用 2 種靈巧打擊效果" : "可放棄偷襲傷害骰，套用 1 種靈巧打擊效果"), `Rogue ${level}: Cunning Strike effect count`);
      check(sneak.includes("悶棍") === (level >= 14) && (level < 14 || sneak.includes(`豁免 DC 為 ${8 + 4 + (level >= 17 ? 6 : 5)}`)), `Rogue ${level}: Devious Strikes with current DC`);
      const luck = TabletopMode.getRestContext().specs.find(spec => spec.key === "rogue-stroke-of-luck");
      check(level >= 20 ? luck?.maximum === 1 && luck.recovery.shortRest === "all" : !luck, `Rogue ${level}: Stroke of Luck resource`);
    }
    // 聖騎士 11–20 級：聖療池、復原聖療接在聖療說明、引導神力 11 級 3 次、聖潔光輪（20 級，魅力調整值＋熟練加值）。
    el("cha").value = "18";
    for (const level of [10, 11, 13, 14, 17, 18, 19, 20]) {
      setClass("paladin", level);
      const lay = classOption("bonus", "聖療").description;
      check(lay.includes(`總量為 ${level * 5} 點`), `Paladin ${level}: Lay On Hands pool`);
      check(lay.includes("移除一種或多種下列狀態") === (level >= 14), `Paladin ${level}: Restoring Touch folded into Lay On Hands at 14`);
      const specs = TabletopMode.getRestContext().specs;
      check(specs.find(spec => spec.key === "paladin-channel-divinity")?.maximum === (level >= 11 ? 3 : 2), `Paladin ${level}: Channel Divinity uses`);
      check(specs.find(spec => spec.key === "paladin-lay-on-hands")?.maximum === level * 5, `Paladin ${level}: Lay On Hands resource`);
      const nimbus = classOption("bonus", "聖潔光輪");
      check(!!nimbus === (level >= 20) && !!specs.find(spec => spec.key === "paladin-holy-nimbus") === (level >= 20), `Paladin ${level}: Holy Nimbus button and resource at 20`);
      if (nimbus) check(nimbus.description.includes("等同 10 點的光耀傷害"), `Paladin ${level}: Holy Nimbus damage uses CHA + proficiency`);
    }
    // 遊俠 11–20 級：宿敵次數 13／17 級、自然帷幕（14 級，感知調整值次數）、卓越狩獵防禦（15 級反應）。
    el("wis").value = "16";
    for (const level of [10, 11, 13, 14, 15, 17, 20]) {
      setClass("ranger", level);
      check(getClassProgressionValue("ranger", "favoredEnemy", level) === (level >= 17 ? 6 : level >= 13 ? 5 : 4), `Ranger ${level}: Favored Enemy free casts`);
      const veil = classOption("bonus", "自然帷幕");
      check(!!veil === (level >= 14) && (!veil || veil.description.includes("使用次數：3 次")), `Ranger ${level}: Nature's Veil at 14 with WIS uses`);
      check(TabletopMode.getRestContext().specs.find(spec => spec.key === "ranger-natures-veil")?.maximum === (level >= 14 ? 3 : undefined), `Ranger ${level}: Nature's Veil resource`);
      check(!!classOption("reaction", "卓越狩獵防禦") === (level >= 15), `Ranger ${level}: Superior Hunter's Defense reaction at 15`);
    }
    setClass("paladin", 5);
    for (const score of ["18", "10", "8", ""]) {
      el("cha").value = score;
      const sacred = classOption("action", "祝聖武器");
      check(sacred.description.includes("該武器攻擊檢定加上你的魅力調整值（至少 +1）。"), "Sacred Weapon retains the Charisma formula at every score");
      check(sacred.legacyKeys.includes("dynamic-action-class-sacred-weapon"), "Sacred Weapon preserves hidden preferences");
    }
    setClass("barbarian", 3);
    check(!classOption("action", "狂怒"), "Frenzy is folded into Reckless Attack");
    const frenzy = classOption("action", "魯莽").description;
    check(frenzy.includes("以力量攻擊命中的第一個目標會受到額外傷害"), "Frenzy applies on the first qualifying hit");
    check(frenzy.includes("2d6") && frenzy.includes("骰數等於狂暴傷害加值") && frenzy.includes("與該次攻擊相同"), "Frenzy retains dice source and damage type");
    for (const name of ["barbarian", "fighter", "monk", "paladin", "ranger"]) {
      setClass(name, 5);
      check(/自己的?回合/u.test(classOption("action", "額外攻擊").description), `${name}: Extra Attack retains own-turn restriction`);
    }
    setClass("ranger", 7);
    const rovingLines = classOption("movement", "越野").description.split("\n");
    check(rovingLines.some(line => line.includes("攀爬速度與游泳速度") && line.includes("等於你的速度") && !line.includes("重甲"))
      && rovingLines.some(line => line.includes("未穿重甲") && line.includes("速度增加 10 呎")), "Roving restricts only the +10 speed bonus by armor");
    check(classOption("action", "狩獵目標").description.includes("請在職業能力"), "Hunter's Prey asks for a choice");
    el("ranger-hunters-prey-colossus-slayer").checked = true;
    check(classOption("action", "狩獵目標").description.startsWith("斬殺者：") && !classOption("action", "狩獵目標").description.includes("破陣者"), "Hunter's Prey shows selected choice only");
    el("ranger-hunters-prey-colossus-slayer").checked = false;
    el("ranger-hunters-prey-horde-breaker").checked = true;
    check(classOption("action", "狩獵目標").description.startsWith("破陣者：") && !classOption("action", "狩獵目標").description.includes("斬殺者"), "Hunter's Prey shows the other selected choice only");
    el("ranger-hunters-prey-horde-breaker").checked = false;
    const tactics = () => classOption("action", "防守戰術").description;
    check(tactics().includes("請在職業能力") && /^衝出重圍：/mu.test(tactics()) && /^多重防禦：/mu.test(tactics()), "未選防守戰術時列出兩項供比較並提醒選擇");
    for (const [id, current, other] of [["escape-the-horde", "衝出重圍", "多重防禦"], ["multiattack-defense", "多重防禦", "衝出重圍"]]) {
      const input = el("ranger-defensive-tactics-" + id);
      input.checked = true;
      check(tactics().startsWith(current + "：") && !tactics().includes(other), "防守戰術只顯示目前生效的 " + current);
      input.checked = false;
    }
    // 總覽一句話提醒與按鈕讀同一段落：只在總覽移除 data-overview-hide，清單併為一行。
    const roving = ActionPanel.getClassOverviewDescription("ranger", "ranger-roving");
    check(!/\n|^- /u.test(roving) && roving.includes("攀爬和游泳跟走路一樣快") && roving.includes("速度增加 10 呎")
      && !roving.includes("新的移動方式") && classOption("movement", "越野").description.includes("新的移動方式"), "Roving overview is one line without the button lead-in");
    const escape = ActionPanel.getClassOverviewDescription("ranger", "ranger-escape-the-horde");
    const multiattack = ActionPanel.getClassOverviewDescription("ranger", "ranger-multiattack-defense");
    check(escape.startsWith("別人對你藉機攻擊時") && multiattack.startsWith("有生物打中你後") && !multiattack.includes("衝出重圍"), "Defensive Tactics overview shows one choice without its name");
    setClass("fighter", 3);
    for (const panel of ["overview", "skills", "weapons", "spells"]) {
      check(TabletopMode.getClassHintEntries(panel).some(entry => entry.label === "戰術思維") === (panel === "skills"), "Tactical Mind only appears with checks");
    }
    for (const panel of ["overview", "skills", "weapons", "spells"]) {
      const athlete = TabletopMode.getClassHintEntries(panel).filter(item => item.label === "運動健將");
      check(["weapons", "spells"].includes(panel)
        ? athlete.length === 1 && athlete[0].detail === "造成重擊後，可立即移動最多一半速度，不引發藉機攻擊。"
        : !athlete.length, "運動健將只在攻擊頁提醒重擊後移動，不重複先攻與運動的優勢標籤");
    }
    const rings = ["1 環：2 點（2 級起）", "2 環：3 點（3 級起）", "3 環：5 點（5 級起）", "4 環：6 點（7 級起）", "5 環：7 點（9 級起）"];
    for (const [level, count] of [[2, 1], [3, 2], [5, 3], [7, 4], [9, 5], [20, 5], [6, 3]]) {
      setClass("sorcerer", level);
      const fontOfMagic = classOption("bonus", "魔力泉源").description;
      check(fontOfMagic.includes(`術法點：目前上限 ${level} 點`), "Font of Magic shows current sorcery point maximum");
      check(fontOfMagic.includes("生成法術位\n\n" + rings.slice(0, count).join("\n")) && !rings.slice(count).some(row => fontOfMagic.includes(row)),
        "Font of Magic only lists unlocked slot creation costs");
      const innate = classOption("bonus", "天生術法").description;
      check(innate.includes("術法化身") === (level >= 7) && innate.includes("奧術昇華") === (level >= 20), "Innate Sorcery includes its upgrades");
    }
    for (const [level, slots] of [[2, 1], [11, 2], [20, 4]]) {
      setClass("warlock", level);
      check(classOption("action", "巧取魔源").description.includes(`恢復數量：最多 ${slots} 個`), "Magical Cunning shows available recovery");
    }
    for (const level of [6, 7, 10, 18, 9, 6]) {
      setClass("paladin", level);
      el("cha").value = "16";
      const aura = classOption("action", "守護靈氣").description;
      check(aura.includes("免疫魅惑") === (level >= 7) && !aura.includes("半掩蔽"), "Devotion aura is passive, Smite of Protection is not");
      check(aura.includes(`${level >= 18 ? 30 : 10} 呎內盟友的豁免 +3`) && aura.includes("免疫恐慌") === (level >= 10)
        && aura.includes("失能"), `Aura of Protection at ${level} shows the current range, bonus and immunity: ${aura}`);
    }
    for (const [name, id, upgrade, detail] of [["cleric", "cleric-blessed-strikes", 14, "臨時生命值"], ["druid", "druid-elemental-fury", 15, "300 呎"]]) {
      for (const level of [upgrade - 1, upgrade]) {
        setClass(name, level);
        const potent = el(id + "-potent-spellcasting");
        const strike = el(id + (name === "cleric" ? "-divine-strike" : "-primal-strike"));
        potent.checked = true;
        const potentHints = () => TabletopMode.getClassHintEntries("spells").filter(item =>
          ["強力施法", "強化神佑打擊", "強化元素狂怒"].includes(item.label));
        const hints = potentHints();
        check(hints.length === 1 && hints[0].label === "強力施法" && hints[0].detail.includes("自動擲骰已計入"),
          name + ": one reminder for the selected branch");
        check(hints[0].detail.includes(name === "cleric" ? "臨時 HP" : "300 呎") === (level >= upgrade),
          name + ": upgraded effect joins the base reminder at the correct level");
        check(classOption("action", "強力施法").description.includes(detail) === (level >= upgrade), name + ": Potent Spellcasting");
        potent.checked = false;
        strike.checked = true;
        check(!potentHints().length, name + ": strike branch hides both spell effects");
        if (name === "cleric") check(TabletopMode.getClassHintEntries("weapons").some(item => item.label === "神聖打擊"
          && item.detail.includes(level >= upgrade ? "2d8" : "1d8")), "Divine Strike hint uses the selected die");
        check(!classOption("action", "強力施法") && classOption("action", name === "cleric" ? "神聖打擊" : "原初打擊")
          .description.includes(level >= upgrade ? "2d8" : "1d8"), name + ": only selected strike appears with correct die");
        strike.checked = false;
      }
    }
    setClass("cleric", 7);
    check(!classOption("action", "神聖打擊"), "Divine Strike requires a selection");
    el("cleric-blessed-strikes-divine-strike").checked = true;
    check(!!classOption("action", "神聖打擊"), "selected Divine Strike appears");
    el("level").value = "6";
    check(!classOption("action", "神聖打擊"), "stale Divine Strike selection cannot bypass level gate");
    for (const [score, expectedDice] of [["18", "4d8"], ["8", "1d8"], ["", "Xd8"]]) {
      setClass("cleric", 5); el("wis").value = score;
      const turn = options("action", "職業").find(e => e.key === "dynamic-action-cleric-xonbxu");
      check(turn.description.includes(expectedDice) && turn.description.includes("不會中止驅散效果"), "Sear Undead adds damage without losing Turn Undead");
      check(turn.description.includes("感知豁免") && turn.description.includes("恐慌與失能"), "Sear Undead retains base conditions");
    }
    for (const level of [2, 5]) {
      setClass("cleric", level); el("wis").value = "18";
      const dc = level >= 5 ? 15 : 14;
      const spark = classOption("action", "神聖火花").description;
      const turn = options("action", "職業").find(e => e.key === "dynamic-action-cleric-xonbxu").description;
      check(spark.includes("1d8 + 4") && spark.includes(`體質豁免（DC ${dc}）`) && turn.includes(`感知豁免（DC ${dc}）`), "Channel Divinity shows the current roll and save DC");
      check([spark, turn].every(text => text.includes("魔法動作") && text.includes("消耗 1 次引導神力")), "Channel Divinity retains action type and cost");
      check(turn.includes("焚燒不死生物：") === (level >= 5), "Sear Undead joins Turn Undead at level 5");
    }
    setClass("cleric", 7);
    check(classOption("action", "維持生命").description.includes("共「35」點") && classOption("action", "維持生命").description.includes("消耗 1 次引導神力"), "Preserve Life shows the current healing total");
    el("level").value = "";
    check(ActionPanel.getClassDescription("cleric", "cleric-preserve-life").includes("共「牧師等級 × 5」點"), "Preserve Life keeps the formula without a level");
    for (const [level, pool] of [[1, 5], [5, 25]]) {
      setClass("paladin", level);
      const lay = classOption("bonus", "聖療").description;
      check(lay.includes(`總量為 ${pool} 點`) && lay.includes("附贈") && lay.includes("消耗 5 點") && lay.includes("中毒"), "Lay on Hands shows the current pool and poison cure");
    }
    setClass("paladin", 3);
    const sense = classOption("bonus", "神聖感知").description;
    check(sense.includes("附贈") && sense.includes("消耗 1 次引導神力") && sense.includes("10 分鐘") && sense.includes("60 呎") && sense.includes("聖化術"), "Divine Sense retains activation, cost, duration and range");
    // 使用次數由引導神力資源顯示，神聖感知說明不重複（使用者核准的內容檔差異）。
    check(!sense.includes("引導神力使用次數") && !sense.includes("豁免 DC") && !sense.includes("選擇 1 個發動"), "Divine Sense hides the general Channel Divinity rules");
    setClass("", 8);
    for (const [race, scenarios] of Object.entries(baseline.races)) {
      el("race").value = race; updateRaceFeature();
      for (const [scenario, expectedModes] of Object.entries(scenarios)) {
        const level = Number(scenario.slice(-1)); el("level").value = String(level);
        const choice = scenario.slice(0, -1);
        if (race === "goliath") el("goliath-ancestry").value = choice;
        if (race === "gnome") el("gnome-lineage").value = choice;
        for (const mode of modes) {
          const wanted = expectedModes[mode] || [];
          const actual = options(mode, "種族");
          const extra = race === "gnome" && choice === "rock_gnome" && mode === "action" ? 1 : 0;
          check(actual.length === wanted.length + extra, `${race} ${scenario} ${mode}: leaked/missing species action`);
          wanted.forEach(([label, key]) => check(actual.some(e => e.key === key && e.label === label), `${race}: missing ${label} / legacy key`));
          unique(mode);
        }
      }
      const snapshot = JSON.stringify(modes.map(m => options(m, "種族")));
      el("raceFeatures").innerHTML = "<p>虛構特性：你可使用反應。</p>";
      check(snapshot === JSON.stringify(modes.map(m => options(m, "種族"))), `${race}: still depends on rendered race prose`);
    }
    el("race").value = "halfling"; updateRaceFeature();
    for (const [name, level, count] of [["rogue", 1, 0], ["rogue", 2, 1], ["fighter", 8, 0]]) {
      setClass(name, level);
      check(options("bonus", "種族").length === count, "halfling Cunning Action gate");
    }
    for (const [level, count] of [[1, 0], [2, 1]]) {
      check(setCharacterMulticlassState({ enabled: true, classes: [{ classId: "rogue", level }] }), "add rogue levels");
      check(options("bonus", "種族").length === count, "halfling bonus Hide requires two rogue levels even when multiclassing");
      check(options("action", "種族").some(entry => entry.label === "天生善匿"), "ordinary Hide is always available");
    }
    setCharacterMulticlassState({ enabled: true, classes: [] });
    setCharacterMulticlassState(null);
    el("race").value = "goliath"; updateRaceFeature(); el("goliath-ancestry").value = "";
    check(options("action", "種族").length === 0 && options("reaction", "種族").length === 0, "unselected Goliath ancestry");
    el("goliath-ancestry").value = "frost";
    check(options("action", "種族")[0].description.includes("目標速度降低"), "Frost ancestry slows the target");
    for (const [choice, mode] of [["cloud", "bonus"], ["stone", "reaction"], ["storm", "reaction"]]) {
      el("goliath-ancestry").value = choice;
      check(options(mode, "種族").find(o => !o.label.includes("巨化形體")).description.includes("使用次數＝熟練加值，長休後恢復"), `${choice}: ancestry retains its shared use limit`);
    }
    el("goliath-ancestry").value = "stone";
    for (const [score, expected] of [["8", "1d12 - 1"], ["10", "1d12 + 0"], ["16", "1d12 + 3"], ["", "1d12 + 體質調整值"]]) {
      el("con").value = score;
      check(options("reaction", "種族")[0].description.includes(expected), "Stone's Endurance formats signed and unset Constitution");
    }
    el("race").value = "orc"; updateRaceFeature();
    check(options("bonus", "種族")[0].description.includes("數值＝3"), "Orc proficiency value remains numeric");
    el("race").value = "dragonborn"; updateRaceFeature(); el("con").value = "16"; el("dragonborn-ancestry").value = "red_fire";
    for (const [level, dice, dc] of [[1, "1d10", "13"], [5, "2d10", "14"], [11, "3d10", "15"], [17, "4d10", "17"]]) {
      el("level").value = String(level);
      const breath = options("action", "種族")[0].description;
      check(breath.includes(dice) && breath.includes(`DC ${dc}`) && breath.includes("火傷害"), "Dragonborn breath scaling/type/DC");
      check(breath.includes("5 呎寬、30 呎長") && breath.includes("成功則減半"), "Dragonborn breath retains area and successful-save damage");
      check(breath.includes("使用次數＝熟練加值，長休後恢復"), "Dragonborn breath retains usage limit and recovery");
    }
    el("race").value = ""; updateRaceFeature(); setClass("", 8);
    for (const [feat, expected] of Object.entries(baseline.feats)) {
      el("feats-area").replaceChildren();
      // Deliberate duplicate selections must still yield one ability per mode.
      for (let i = 0; i < 2; i++) { const select = document.createElement("select"); select.add(new Option(feat, feat)); el("feats-area").append(select); }
      for (const level of [1, 3, 4, 8]) {
        el("level").value = String(level);
        for (const mode of modes) {
          const wanted = level < 4 && feat !== "醫療兵" ? [] : expected[mode] || [];
          const actual = options(mode, "專長");
          check(actual.length === wanted.length, `${feat} ${level} ${mode}: feat gate/count`);
          wanted.forEach(([label, key]) => check(actual.some(e => e.label === label && e.key === key), `${feat}: missing ${label} / legacy key`));
          unique(mode);
        }
      }
      if (feat === "封鎖者") {
        const desc = options("reaction", "專長")[0].description;
        check(desc.includes("撤離") && desc.includes("攻擊命中他人") && desc.includes("速度為 0"), "Sentinel continuation text was truncated");
      }
    }
    el("feats-area").replaceChildren();
    setClass("warlock", 8);
    const inputs = Array.from(document.querySelectorAll("#eldritch-invocations-output input[data-invocation-name]"));
    inputs.forEach(input => { input.checked = true; });
    const expectedInvocations = { action: ["鏈之魔契"], bonus: ["刃之魔契", "雙心共感", "鏈主賦能"], reaction: ["鏈主賦能"] };
    const chainHints = panel => TabletopMode.getClassHintEntries(panel).filter(item => item.label === "鏈主賦能");
    for (const level of [1, 4, 5, 8]) {
      el("level").value = String(level);
      for (const mode of modes) {
        const wanted = (expectedInvocations[mode] || []).filter(n => level >= 5 || ["刃之魔契", "鏈之魔契"].includes(n));
        check(JSON.stringify(options(mode, "魔能祈喚").map(e => e.label).sort()) === JSON.stringify(wanted.sort()), `invocation gate ${level} ${mode}`);
      }
      check(options("action", "職業").filter(o => ["饑渴魔刃", "魔能斬擊"].includes(o.label)).length === (level >= 5 ? 2 : 0), "selected blade invocations respect level 5");
      const defense = chainHints("overview"), attack = chainHints("weapons");
      check(level < 5 ? !defense.length && !attack.length
        : defense.length === 1 && defense[0].group === "defense" && /反應.*抗性/u.test(defense[0].detail)
          && attack.length === 1 && /附贈.*攻擊.*黯蝕.*光耀/u.test(attack[0].detail) && !attack[0].detail.includes("抗性"),
      "鏈主賦能從 5 級起分頁提示魔寵防禦和攻擊");
    }
    // 饕餮魔刃（12 級以上，先決「饑渴魔刃」）：比照饑渴魔刃的按鈕；洞幽燭微（15 級以上）沒有按鈕。
    for (const level of [11, 12, 15, 20]) {
      el("level").value = String(level);
      syncWarlockInvocationAvailability();
      inputs.forEach(input => { input.checked = true; });
      const { regular, pact } = TabletopMode.getAttackCounts();
      check(regular === 1 && pact === (level >= 12 ? 3 : 2), "Pact weapon attack counts do not stack");
      const devouring = options("action", "職業").find(o => o.label === "饕餮魔刃");
      check(Boolean(devouring) === (level >= 12), `Devouring Blade appears from level 12 (${level})`);
      if (devouring) check(devouring.key === "dynamic-action-warlock-curated-devouring-blade" && devouring.description.includes("從 1 次增為 2 次"), "Devouring Blade button keeps its key and text");
      check(modes.every(mode => !options(mode).some(o => o.label === "洞幽燭微")), "Witch Sight has no button");
    }
    inputs.filter(i => i.dataset.invocationName === "饑渴魔刃").forEach(i => { i.checked = false; });
    check(!options("action", "職業").some(o => o.label === "饕餮魔刃"), "Devouring Blade requires Thirsting Blade");
    el("level").value = "8";
    syncWarlockInvocationAvailability();
    inputs.forEach(input => { input.checked = input.disabled ? false : true; });
    inputs.filter(i => i.dataset.invocationName === "刃之魔契").forEach(i => { i.checked = false; });
    check(!options("action", "職業").some(o => ["饑渴魔刃", "魔能斬擊"].includes(o.label)), "blade action shortcuts require Blade Pact");
    inputs.filter(i => i.dataset.invocationName === "鏈之魔契").forEach(i => { i.checked = false; });
    check(!options("bonus", "魔能祈喚").some(e => e.label === "鏈主賦能") && !options("reaction", "魔能祈喚").length, "chain master requires selected chain pact");
    check(!chainHints("overview").length && !chainHints("weapons").length, "取消先決祈喚後，鏈主賦能兩頁提示都消失");
    el("class").value = "fighter";
    check(modes.every(m => !options(m, "魔能祈喚").length), "stale invocation selections leaked to other class");
    setClass("sorcerer", 8);
    document.querySelectorAll("#metamagicOptions input[data-metamagic-name]").forEach(input => { input.checked = true; });
    check(options("bonus", "超魔法").map(e => e.label).join() === "瞬發法術", "only selected Quickened Spell grants bonus action");
    el("level").value = "1"; check(options("bonus", "超魔法").length === 0, "metamagic minimum level");
    el("level").value = "2"; el("class").value = "bard";
    check(options("bonus", "超魔法").length === 0, "stale metamagic selections leaked to other class");
    setClass("", 8);
    // 法術不放進任何動作按鈕（只在跑團法術頁施放）：已選法術不論施法時間都不會變成動作選項。
    const spellCases = [["fire-bolt", "action"], ["produce-flame", "bonus"], ["healing-word", "bonus"], ["shield", "reaction"]];
    const spellEntries = spellCases.flatMap(([spellId]) => ["class", "feat"].map(source => ({
      spellId, spellClass: SpellCatalog.getClassIds(spellId)[0], level: SpellCatalog.getSpell(spellId).level,
      sourceKey: `${source}-${spellId}`, sourceLabel: `來源：${source}`
    })));
    const spellNames = new Set(spellCases.map(([spellId]) => SpellCatalog.getSpell(spellId).nameZh));
    const originalSpellManagement = window.SpellManagement;
    window.SpellManagement = { ...originalSpellManagement, getEntries: () => spellEntries, getLegacyEntries: () => spellEntries };
    for (const mode of modes) {
      const actual = options(mode);
      check(!actual.some(e => e.spellId || e.source === "法術" || spellNames.has(e.label) || /-spell-/.test(e.key)), `no spell options in ${mode}`);
      unique(mode);
    }
    window.SpellManagement = originalSpellManagement;
    return assertions;
  }, { baseline, additions, personalizedClasses, levelLabels });
}

async function importCharacterJson(page, name, data) {
  const previous = await page.evaluate(() => WorkspaceCharacters.getActive()?.id);
  await page.setInputFiles("#import-json-file", { name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
  await page.waitForFunction(id => window.WorkspaceCharacters?.getActive()?.id &&
    WorkspaceCharacters.getActive().id !== id && document.getElementById("alignment")?.dataset.autosaveBound === "true", previous);
  await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); window.onboardingTour?.finish?.(); });
}

async function downloadCharacterJson(page) {
  const download = page.waitForEvent("download");
  await page.evaluate(() => WorkspaceBackup.download("character"));
  return JSON.parse(fs.readFileSync(await (await download).path(), "utf8"));
}

async function deleteWorkspaceCharacter(page, url) {
  const deleted = await page.evaluate(() => WorkspaceCharacters.getActive().id);
  await clickMenuEntry(page, "#clear-storage-btn");
  await page.getByRole("button", { name: "刪除角色", exact: true }).click();
  await page.locator("#workspace-home").getByRole("button", { name: "新增角色", exact: true }).waitFor();
  assert.equal(await page.evaluate(id => WorkspaceCharacters.get(id), deleted), undefined, "the chosen card was deleted");
  await gotoWorkspaceSheet(page, url);
}

async function openMigratedCharacter(page, url, data) {
  await disableClassPrompts(page);
  await page.addInitScript(state => {
    if (!sessionStorage.getItem("action-regression-legacy-seeded")) {
      localStorage.setItem("dndchar_autosave_v1", JSON.stringify(state));
      sessionStorage.setItem("action-regression-legacy-seeded", "yes");
    }
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  }, data);
  await gotoWorkspaceSheet(page, url);
  assert.equal(await page.evaluate(() => WorkspaceCharacters.getActive().state.__saveVersion),
    await page.evaluate(() => CHARACTER_STATE_VERSION), "legacy autosave was migrated into the workspace");
}

// 自行管理的「專長N」先選分類（專長本身的類別），再選專長。
async function selectManualFeat(page, id, value) {
  await page.selectOption(`#${id}-category`, await page.evaluate(value => getFeatRules(value).type, value));
  await page.selectOption(`#${id}`, value);
}

async function verifyUiAndPersistence(page, url) {
  await gotoWorkspaceSheet(page, url);
  await page.waitForFunction(() => !!window.TabletopMode);
  if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
  if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
  await page.selectOption("#class", "bard");
  await page.selectOption("#level", "5");
  await page.selectOption("#race", "goliath");
  await page.selectOption("#goliath-ancestry", "cloud");
  await page.selectOption("#background", "seeker");
  assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("action").some(e => e.label === "急救處置")), true, "background-derived feat action");
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
  await page.click("#tabletop-action-tab-bonus");
  const bardKey = "dynamic-bonus-class-r7asqs";
  const bardButton = page.locator(`#tabletop-action-panel-bonus [data-action-option-key="${bardKey}"]`);
  // Compact button labels differ from canonical metadata and detail headings.
  assert.equal(await bardButton.locator("span").first().textContent(), "詩人激勵");
  await bardButton.click();
  assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /d8/);
  assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /短休或長休後全部恢復/);
  const created = await page.evaluate(() => TabletopMode.addCustomTabletopAction({mode:"bonus",label:"測試自訂動作",description:"自訂說明"}));
  assert.equal(created.ok, true);
  const customId = created.action.id;
  const customButton = page.locator(`[data-action-option-key="custom:${customId}"]`);
  await customButton.click();
  assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /自訂說明/);
  await page.evaluate(({bardKey,customId}) => {
    TabletopMode.setTabletopActionOrder({ bonus: [`custom:${customId}`, `official:bonus:${bardKey}`] });
    TabletopMode.setTabletopActionHidden(`official:bonus:${bardKey}`, true);
    TabletopMode.setTabletopActionHidden(`custom:${customId}`, true);
    TabletopMode.setTabletopActionNotes("保留動作筆記");
  }, {bardKey,customId});
  await bardButton.waitFor({state:"detached"}); await customButton.waitFor({state:"detached"});
  const preferences = await page.evaluate(() => TabletopMode.getTabletopActionPreferences());
  // Exported JSON carries the browser-local action preferences in one namespaced
  // field; share data and the flat character schema stay free of them.
  const backup = await downloadCharacterJson(page);
  const exported = backup.character.state;
  assert.equal(exported.class, "bard"); assert.equal(exported["goliath-ancestry"], "cloud");
  assert.equal(Object.hasOwn(exported,"hiddenKeys"), false);
  assert.equal(Object.hasOwn(exported,"customActions"), false);
  assert.deepEqual(JSON.parse(backup.character.settings["dnd.tabletopActionPreferences.v1"]), preferences);
  const shareState = await page.evaluate(async () => {
    const originalUrl = location.href;
    history.replaceState(null, "", await encodeStateToHash(collectShareState()));
    const decoded = await decodeStateFromHash();
    history.replaceState(null, "", originalUrl);
    return decoded.data;
  });
  assert.equal(shareState.class, "bard"); assert.equal(shareState["goliath-ancestry"], "cloud");
  assert.deepEqual(shareState.__tabletopActionPreferences, preferences, "tabletop preferences travel with the share link");
  await page.evaluate(() => saveAllFields());
  await gotoWorkspaceSheet(page, url);
  await page.waitForFunction(() => document.getElementById("class").value === "bard");
  assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences()), preferences);
  await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
  await page.click("#tabletop-action-tab-bonus");
  assert.equal(await bardButton.count(), 0); assert.equal(await customButton.count(), 0);
  await page.evaluate(() => TabletopMode.restoreTabletopActionCategory("bonus"));
  await bardButton.waitFor({state:"visible"}); await customButton.waitFor({state:"visible"});
  await page.evaluate(id => TabletopMode.updateCustomTabletopAction(id,{mode:"bonus",label:"更新自訂動作",description:"更新說明"}), customId);
  await customButton.click(); assert.match(await page.locator("#tabletop-action-panel-bonus").innerText(), /更新說明/);
  await page.evaluate(() => {
    const control = document.getElementById("class");
    control.value = "cleric"; control.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await page.click("#tabletop-action-tab-action");
  const sparkButton = page.locator('[data-action-option-key="dynamic-action-cleric-1c18bru"]');
  const undeadButton = page.locator('[data-action-option-key="dynamic-action-cleric-xonbxu"]');
  await sparkButton.click();
  const sparkCopy = await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText();
  assert.match(sparkCopy, /神聖火花/); assert.doesNotMatch(sparkCopy, /不死生物/);
  assert.equal(await undeadButton.locator("span").first().textContent(), "焚燒不死");
  await expandAction(undeadButton);
  assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /不會中止驅散效果/);
  await page.evaluate(() => {
    const level = document.getElementById("level"); level.value = "4"; level.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await page.waitForFunction(() => document.querySelector('[data-action-option-key="dynamic-action-cleric-xonbxu"] > span')?.textContent === "驅散不死");
  await expandAction(undeadButton);
  assert.doesNotMatch(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /光耀傷害|焚燒/);
  await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:action:dynamic-action-cleric-xonbxu", true));
  await undeadButton.waitFor({state:"detached"});
  assert.equal(await sparkButton.count(), 1, "the two Channel Divinity buttons have independent visibility");
  await page.evaluate(() => {
    const level = document.getElementById("level"); level.value = "5"; level.dispatchEvent(new Event("change", {bubbles:true}));
  });
  assert.equal(await undeadButton.count(), 0, "upgrade keeps the hidden preference key");
  await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:action:dynamic-action-cleric-xonbxu", false));
  await undeadButton.waitFor({state:"visible"});
  await page.evaluate(() => SpellManagement.withRestoreBatch(() => {
    document.getElementById("class").value = "monk";
    document.getElementById("level").value = "3";
    document.getElementById("class").dispatchEvent(new Event("change", {bubbles:true}));
  }));
  await page.click("#tabletop-action-tab-bonus");
  const focusButton = page.locator('[data-action-option-key="dynamic-bonus-monk-curated-focused-aim"]');
  await focusButton.click();
  const focusLabel = await page.evaluate(() => ActionPanel.getTabletopOptions("bonus").find(option => option.key === "dynamic-bonus-monk-curated-focused-aim").label);
  assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /散打技巧/);
  await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:dynamic-bonus-class-ricpmu", true));
  await focusButton.waitFor({state:"detached"});
  await page.locator("#tabletop-action-manage").click();
  const showFocus = page.getByRole("checkbox", { name: `顯示${focusLabel}`, exact: true });
  assert.equal(await showFocus.isChecked(), false, "the manager recognizes the legacy hidden key");
  await showFocus.check();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await focusButton.waitFor({state:"visible"});
  await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:dynamic-bonus-class-ricpmu", true));
  await page.evaluate(() => TabletopMode.restoreTabletopActionCategory("bonus"));
  await focusButton.waitFor({state:"visible"});
  await page.evaluate(() => SpellManagement.withRestoreBatch(() => {
    document.getElementById("class").value = "cleric";
    document.getElementById("level").value = "7";
    document.getElementById("class").dispatchEvent(new Event("change", {bubbles:true}));
  }));
  await page.click("#tabletop-action-tab-action");
  const strikeButton = page.locator('[data-action-option-key="dynamic-action-cleric-sxx32"]');
  assert.equal(await strikeButton.count(), 0);
  await page.evaluate(() => {
    const checkbox = document.getElementById("cleric-blessed-strikes-divine-strike");
    checkbox.checked = true; checkbox.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await strikeButton.click();
  assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /1d8/);
  await page.evaluate(() => {
    const checkbox = document.getElementById("cleric-blessed-strikes-divine-strike");
    checkbox.checked = false; checkbox.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await strikeButton.waitFor({state:"detached"});
  await page.evaluate(() => {
    document.getElementById("class").value = "paladin";
    document.getElementById("class").dispatchEvent(new Event("change", {bubbles:true}));
  });
  await page.locator('[data-action-option-key="dynamic-action-paladin-curated-sacred-weapon"]').click();
  for (const score of ["18", "8"]) {
    await page.evaluate(value => {
      const charisma = document.getElementById("cha");
      charisma.value = value; charisma.dispatchEvent(new Event("input", {bubbles:true}));
    }, score);
    assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /該武器攻擊檢定加上你的魅力調整值（至少 \+1）。/);
  }
  await page.evaluate(() => SpellManagement.withRestoreBatch(() => {
    document.getElementById("class").value = "ranger";
    document.getElementById("level").value = "6";
    document.getElementById("class").dispatchEvent(new Event("change", {bubbles:true}));
    document.getElementById("race").value = "goliath";
    document.getElementById("race").dispatchEvent(new Event("change", {bubbles:true}));
    document.getElementById("goliath-ancestry").value = "stone";
    document.getElementById("con").value = "8";
    document.getElementById("goliath-ancestry").dispatchEvent(new Event("change", {bubbles:true}));
  }));
  await page.click("#tabletop-action-tab-reaction");
  await page.locator('[data-action-option-key="dynamic-reaction-race-16nfphm"]').click();
  const stoneCopy = await page.locator("#tabletop-action-panel-reaction .tabletop-action-description").innerText();
  assert.match(stoneCopy, /1d12 - 1/);
  assert.match(stoneCopy, /使用次數＝熟練加值，長休後恢復/);
  await page.click("#tabletop-action-tab-movement");
  await page.locator('[data-action-option-key="dynamic-movement-ranger-bulhou"]').click();
  assert.match(await page.locator("#tabletop-action-panel-movement .tabletop-action-description").innerText(), /獲得攀爬速度與游泳速度，數值等於你的速度，攀爬和游泳不用多花移動力。\s+• 速度加值：未穿重甲時，你的速度增加 10 呎。/);
  if (process.env.DND_SCREENSHOT_DIR) {
    await page.screenshot({path:path.join(process.env.DND_SCREENSHOT_DIR,"actions-desktop.png")});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:path.join(process.env.DND_SCREENSHOT_DIR,"actions-mobile.png")});
    await page.setViewportSize({width:1280,height:720});
  }
  for (const mode of ["action","bonus","movement","reaction"]) {
    await page.click(`#tabletop-action-tab-${mode}`);
    assert.equal(await page.locator(`#tabletop-action-panel-${mode}`).isVisible(), true);
  }
  // The sheet keeps its rules reference independent from tabletop abilities.
  await page.evaluate(() => TabletopMode.setMode("sheet"));
  await page.locator('.tab-button[aria-controls="tab-actions"]').click();
  const guide = page.locator(".combat-guide");
  const guideTabs = guide.getByRole("tab");
  const disclosures = page.locator("#tab-actions > details.action-rules-disclosure");
  assert.deepEqual(await disclosures.evaluateAll(items => items.map(item => item.open)), [true, true]);
  await guide.locator("summary").press("Space");
  assert.equal(await guideTabs.first().isVisible(), false);
  assert.equal(await page.locator("#action-option-grid").isVisible(), true);
  await guide.locator("summary").press("Enter");
  assert.equal(await guideTabs.count(), 6);
  assert.equal(await guide.getByRole("tabpanel").getAttribute("id"), "combat-turn");
  await guideTabs.first().press("ArrowRight");
  assert.equal(await guide.getByRole("tabpanel").getAttribute("id"), "combat-damage");
  assert.equal(await guideTabs.nth(1).evaluate(tab => tab === document.activeElement), true);
  await guideTabs.nth(1).press("End");
  assert.equal(await guide.getByRole("tabpanel").getAttribute("id"), "combat-special");
  await guideTabs.last().press("Home");
  assert.equal(await guide.getByRole("tabpanel").getAttribute("id"), "combat-turn");
  assert.deepEqual(await page.evaluate(() => {
    const excluded = new Set(["offhand-attack", "opportunity-attack", "unarmed", "grapple", "shove",
      "climbing", "crawling", "long-jump", "high-jump", "swimming", "flying",
      "execute-ready", "drink-potion", "special-speeds", "speed-changes"]);
    const matches = (gridId, entries) => {
      const keys = [...document.getElementById(gridId).querySelectorAll("button")].map(button => button.dataset.actionOptionKey);
      return keys.join() === entries.map(entry => entry.key).join();
    };
    return [
      matches("action-option-grid", ActionPanel.getModes().flatMap(mode => ActionPanel.getOptions(mode))
        .filter(option => !excluded.has(option.key)).map(option => option.key === "dash" ? { key: "movement" } : option)),
      matches("condition-button-grid", DND_CONDITIONS),
      matches("hazard-button-grid", DND_HAZARDS)
    ];
  }), [true, true, true], "remaining action buttons and all conditions and hazards stay in their categories");
  await page.locator('.action-mode-tab[data-action-mode="basic"]').click();
  await page.locator('#action-option-grid [data-action-option-key="attack"]').click();
  assert.match(await page.locator("#action-description").innerText(), /武器/);
  const headings = page.locator("#action-description .action-description-heading");
  const readHeadings = () => headings.evaluateAll(rows => rows.map(row => {
    const english = row.querySelector(".action-description-english");
    return [row.querySelector("strong").textContent, english.textContent, english.lang,
      row.querySelector(".action-description-timing")?.textContent ?? ""];
  }));
  assert.deepEqual(await readHeadings(), [
    ["攻擊", "Attack", "en", "動作"],
    ["二次攻擊", "Light Extra Attack", "en", "附贈"],
    ["藉機攻擊", "Opportunity Attack", "en", "反應"],
    ["徒手", "Unarmed Strike", "en", ""],
    ["擒抱", "Grapple", "en", ""],
    ["推撞", "Shove", "en", ""]
  ]);
  assert.match(await page.locator('#action-description [data-action-detail="opportunity-attack"]').innerText(), /離開前/);
  await page.locator("#action-option-grid").getByRole("button", { name: "移動", exact: true }).click();
  assert.deepEqual(await readHeadings(), [
    ["移動", "Movement", "en", "移動"],
    ["疾走", "Dash", "en", "動作"],
    ["攀爬", "Climbing", "en", "移動"],
    ["匍匐", "Crawling", "en", "移動"],
    ["跳遠", "Long Jump", "en", "移動"],
    ["跳高", "High Jump", "en", "移動"],
    ["游泳", "Swimming", "en", "移動"],
    ["飛行", "Flying", "en", "移動"]
  ]);
  for (const name of ["撤離", "閃避", "協助", "躲藏", "影響", "魔法", "搜索", "研究", "使用"]) {
    await page.locator("#action-option-grid").getByRole("button", { name, exact: true }).click();
    assert.equal(await page.locator("#action-description .action-description-timing").innerText(), "動作", name);
  }
  await page.locator('#action-option-grid [data-action-option-key="hide"]').click();
  const hideCopy = await page.locator("#action-description .action-description-copy").innerText();
  assert.match(hideCopy, /DC 15 敏捷（隱匿）檢定/);
  assert.match(hideCopy, /重度遮蔽、四分之三掩蔽或全掩蔽/);
  const [basicHide, tabletopHide] = await page.evaluate(() => [
    ActionPanel.getOptions("basic").find(option => option.key === "hide"),
    ActionPanel.getTabletopOptions("basic").find(option => option.key === "hide")
  ]);
  assert.deepEqual(tabletopHide, basicHide, "tabletop retains the shared summary after viewing sheet details");
  assert.equal(tabletopHide.description, "進行一次敏捷（隱匿）檢定，難度 15，嘗試避開其他生物的注意。");
  const ready = page.locator('#action-option-grid [data-action-option-key="ready"]');
  await ready.click();
  assert.deepEqual(await readHeadings(), [
    ["準備", "Ready", "en", "動作"], ["執行準備", "Use Readied Action", "en", "反應"]
  ]);
  assert.match(await page.locator("#action-description").innerText(), /用反應執行準備好的動作或移動/);
  await page.getByRole("tab", { name: "狀態", exact: true }).click();
  assert.equal(await page.locator("#action-option-grid").isVisible(), false);
  await page.getByRole("tab", { name: "其他規則", exact: true }).click();
  const otherRules = await page.locator("#action-reference-other-grid button").allTextContents();
  assert.deepEqual(otherRules.slice(-2), ["特殊速度", "速度變化"]);
  for (const label of ["臨時生命", "抗性免疫", "光與視覺", "生物體型"]) assert(otherRules.includes(label));
  await page.getByRole("button", { name: "穩定傷勢", exact: true }).click();
  assert.equal(await page.locator("#action-reference-other-description .action-description-timing").innerText(), "動作");
  await page.getByRole("button", { name: "抗性免疫", exact: true }).click();
  assert.equal(await page.locator("#action-reference-other-description .action-description-timing").count(), 0);
  assert.match(await page.locator("#action-reference-other-description").innerText(), /無條件捨去.*易傷/);
  await page.locator('#action-reference-other-grid [data-action-option-key="heroic-inspiration"]').click();
  const inspiration = await page.locator("#action-reference-other-description .action-description-copy").innerText();
  assert.match(inspiration, /^消耗英雄激勵[\s\S]+已有英雄激勵時再次獲得/);
  await page.locator('#action-reference-other-grid [data-action-option-key="cover"]').click();
  assert.match(await page.locator("#action-reference-other-description").innerText(), /多個來源只取掩蔽程度最高/);
  assert.match(await page.evaluate(() => ActionPanel.getTabletopOptions("movement").find(option => option.key === "cover").description),
    /躲在齊腰高的矮牆後/);
  await page.getByRole("tab", { name: "通用動作", exact: true }).click();
  assert.equal(await ready.getAttribute("aria-pressed"), "true");
  const referenceSummary = disclosures.nth(1).locator("summary");
  await referenceSummary.click();
  assert.equal(await ready.isVisible(), false);
  await referenceSummary.click();
  assert.equal(await ready.isVisible(), true);
  assert.equal(await ready.getAttribute("aria-pressed"), "true");
  const unrelatedInput = await page.evaluate(async () => {
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await settle();
    const button = document.querySelector('#action-option-grid [data-action-option-key="ready"]');
    button.focus();
    const description = document.getElementById("action-description").textContent;
    let updates = 0;
    const countUpdate = () => { updates += 1; };
    window.addEventListener("actionpanelchange", countUpdate);
    try {
      document.getElementById("spell-search").dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      return {
        sameButton: button === document.querySelector('#action-option-grid [data-action-option-key="ready"]'),
        focused: document.activeElement === button,
        sameDescription: document.getElementById("action-description").textContent === description,
        updates
      };
    } finally {
      window.removeEventListener("actionpanelchange", countUpdate);
    }
  });
  assert.deepEqual(unrelatedInput, { sameButton: true, focused: true, sameDescription: true, updates: 0 }, "spell search preserves the static action panel without invalidating dynamic actions");
  await page.evaluate(id => TabletopMode.removeCustomTabletopAction(id), customId);
  assert.equal((await page.evaluate(() => TabletopMode.getTabletopActionPreferences())).customActions.length, 0);
  await page.evaluate(() => TabletopMode.setTabletopActionNotes("LOCAL ONLY"));
  const oldRole = await page.evaluate(() => WorkspaceCharacters.getActive().id);
  await importCharacterJson(page, "action-regression-legacy.json", exported);
  assert.equal(await page.inputValue("#class"), "bard");
  assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences()),
    { version: 1, customActions: [], hiddenKeys: [], notes: "" }, "JSON without action preferences starts the new role with no action preferences");
  assert.equal(await page.evaluate(async id => JSON.parse((await WorkspaceCharacters.get(id)).settings["dnd.tabletopActionPreferences.v1"]).notes, oldRole), "LOCAL ONLY", "import leaves the original role settings intact");
  await importCharacterJson(page, "action-regression.json", backup);
  assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences()), preferences,
    "JSON with action preferences restores the exported buttons and hidden keys");
}

async function verifyBardTabletop(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const choose = async (mode, key) => {
    await page.click("#tabletop-action-tab-" + mode);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="${key}"]`));
  };
  const description = page.locator("#tabletop-panel-actions .tabletop-action-description:visible");
  const use = description.locator(".tabletop-action-resource-use");
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const state = () => page.evaluate(() => [TabletopMode.getBuiltInResourceSpent("bard-inspiration"), ...window.bardRolls]);
  const prepare = extra => page.evaluate(extra => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "bard", subclass: "lore", level: "14", cha: "16", race: "human", background: "soldier", ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    DiceRoller.setEnabled(true);
    window.bardRolls = [];
  }, extra);
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => addEventListener("diceroll", e => window.bardRolls.push(e.detail.expression)));
    await prepare({});
    await choose("bonus", "dynamic-bonus-class-r7asqs");
    assert.match(await description.innerText(), /附贈動作.*60 呎.*另一個生物/u);
    await use.click();
    await decide("給予激勵");
    assert.deepEqual(await state(), [1], "給予時不替對方擲骰");
    await choose("reaction", "dynamic-reaction-class-1y0uv3b");
    await use.click();
    await decide("取消");
    assert.deepEqual(await state(), [1]);
    await use.click();
    await decide("使用能力");
    await page.locator("#dice-roller-close").click();
    assert.deepEqual(await state(), [2, "1d10"]);
    await choose("action", "dynamic-action-bard-peerless-skill");
    assert.match(await description.innerText(), /成功才消耗 1 次激勵 · 剩 1／3 次/u);
    await use.click();
    await decide("擲 1d10");
    await decide("仍失敗，不消耗");
    assert.deepEqual(await state(), [2, "1d10", "1d10"]);
    await use.click();
    await decide("擲 1d10");
    await decide("成功，消耗 1 次激勵");
    assert.deepEqual(await state(), [3, "1d10", "1d10", "1d10"]);
    // 資源先更新，動作區在下一個動畫影格重繪。
    await use.and(page.locator(":disabled")).waitFor();
    assert.ok(await use.isDisabled());
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["incapacitated"] }));
    await use.and(page.locator(":enabled")).waitFor();
    assert.ok(await use.isEnabled(), "無雙絕技無須動作");
    await choose("bonus", "dynamic-bonus-class-r7asqs");
    assert.ok(await use.isDisabled());
    await choose("reaction", "dynamic-reaction-class-1y0uv3b");
    assert.ok(await use.isDisabled());

    await page.setViewportSize({ width: 1280, height: 900 });
    await prepare({ level: "15" });
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await choose("action", "dynamic-action-bard-peerless-skill");
    await use.click();
    await decide("擲 1d12");
    await decide("取消");
    assert.deepEqual(await state(), [0]);
    const manual = async () => {
      await use.click();
      await decide("擲 1d12");
      await dialog.getByLabel("手動擲骰總值").fill("12");
      await decide("確定");
      await dialog.getByText(/把剛才的總值加 12/u).waitFor();
    };
    await manual();
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("bard-inspiration", 1, 3));
    await decide("成功，消耗 1 次激勵");
    assert.deepEqual(await state(), [1], "等待判定時資源已變更，不再扣用");
    await manual();
    await decide("成功，消耗 1 次激勵");
    assert.deepEqual(await state(), [2]);

    await prepare({ level: "6", __multiclass: { enabled: true, classes: [{ classId: "warlock", level: 5, subclassId: "fiend" }] },
      createdSpellSlots: { 3: { count: 1, used: 0 } }, builtInResourceUsage: { "bard-inspiration": 2 } });
    await choose("bonus", "dynamic-bonus-class-r7asqs");
    const recover = description.getByRole("button", { name: /法術位換激勵/u });
    const select = dialog.getByLabel("使用環位");
    await recover.click();
    await select.selectOption({ label: "3 環法術位（剩餘 4）" });
    await decide("換 1 次激勵");
    assert.deepEqual(await state(), [1]);
    assert.equal(await page.evaluate(() => collectStateObject().createdSpellSlots[3].used), 1);
    await recover.click();
    await select.selectOption({ label: "3 環契約法術位（剩餘 2）" });
    await page.evaluate(() => TabletopMode.spendActionSpellSlot(3, TabletopMode.getActionSpellSlotChoices(3).find(s => s.bank === "pact")));
    await decide("換 1 次激勵");
    assert.deepEqual(await state(), [1], "選定的法術位已用掉，不改扣另一格或恢復次數");
    await recover.click();
    await select.selectOption({ label: "3 環契約法術位（剩餘 1）" });
    await decide("換 1 次激勵");
    assert.deepEqual(await state(), [0]);
    await recover.and(page.locator(":disabled")).waitFor();
    assert.ok(await recover.isDisabled());
    assert.deepEqual(errors, []);
    console.log("吟遊詩人激勵、激勵之源、唇槍舌劍與無雙絕技的跑團結算通過。");
  } finally { await page.close(); }
}

async function verifyFighterResources(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const prepare = extra => page.evaluate(extra => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "fighter", level: "9", subclass: "champion", race: "human", background: "soldier",
      __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 2 }] },
      "auto-calculate-key-stats-toggle": false, "save-con": "+5", "hp-display": "80", hp: "10", ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("skills");
    DiceRoller.setEnabled(true);
    window.fighterRolls = [];
  }, extra);
  const state = () => page.evaluate(() => ({
    wind: TabletopMode.getBuiltInResourceSpent("fighter-second-wind"),
    surge: TabletopMode.getBuiltInResourceSpent("fighter-action-surge"),
    reroll: TabletopMode.getBuiltInResourceSpent("fighter-indomitable"),
    hp: TabletopMode.getLifeStatus().currentHp,
    rolls: window.fighterRolls
  }));
  const choose = async (mode, key) => {
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await page.click("#tabletop-action-tab-" + mode);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="dynamic-${mode}-fighter-${key}"]`));
  };
  const use = page.locator("#tabletop-panel-actions .tabletop-action-description:visible .tabletop-action-resource-use");
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const manualTotal = dialog.getByLabel("手動擲骰總值");
  const mind = page.getByRole("button", { name: "使用戰術思維", exact: true });
  const reroll = page.getByRole("button", { name: "使用不屈", exact: true });
  const empty = { wind: 0, surge: 0, reroll: 0, hp: 10, rolls: [] };
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => addEventListener("diceroll", e => window.fighterRolls.push(e.detail.expression.replace(/\s/gu, ""))));
    await prepare({ level: "1" });
    assert.equal(await mind.count(), 0, "戰術思維看戰士等級");
    await prepare({ level: "8" });
    await mind.waitFor();
    assert.equal(await reroll.count(), 0, "總等級達 9 級不會提前取得不屈");
    await prepare({});
    await mind.click();
    assert.match(await dialog.innerText(), /1d10.*成功才消耗 1 次回氣/u);
    await decide("取消");
    assert.deepEqual(await state(), empty);
    await mind.click();
    await decide("擲 1d10");
    await decide("仍失敗，不消耗");
    assert.deepEqual(await state(), { ...empty, rolls: ["1d10"] });
    await choose("action", "tactical-mind");
    await use.click();
    await decide("擲 1d10");
    await decide("成功，消耗 1 次回氣");
    const afterMind = { ...empty, wind: 1, rolls: ["1d10", "1d10"] };
    assert.deepEqual(await state(), afterMind, "成功只扣回氣，沒有治療");

    await page.evaluate(() => DiceRoller.setEnabled(false));
    await choose("bonus", "qmmfue");
    await use.click();
    await decide("使用能力");
    assert.match(await dialog.innerText(), /擲 1d10，加 9，輸入總值。/u);
    assert.deepEqual(await manualTotal.evaluate(input => [input.min, input.max]), ["10", "19"]);
    await decide("取消");
    assert.deepEqual(await state(), afterMind, "手擲回氣取消不扣次數");
    await use.click();
    await decide("使用能力");
    await manualTotal.fill("15");
    await decide("確定");
    await dialog.getByText("你的 HP：10 → 25（已更新）", { exact: true }).waitFor();
    assert.match(await dialog.innerText(), /戰術轉移：現在可移動最多 15 呎，不引發藉機攻擊。/u, "用附贈動作回氣後提醒移動距離");
    await decide("完成");
    const afterWind = { ...afterMind, wind: 2, hp: 25 };
    assert.deepEqual(await state(), afterWind, "手擲總值已含戰士等級，不重複加值");
    await page.evaluate(() => { document.getElementById("hp").value = "80"; document.getElementById("hp").dispatchEvent(new Event("input", { bubbles: true })); });
    await use.click();
    assert.match(await dialog.innerText(), /HP 已滿（80\/80），這次不會恢復生命值。/u);
    await decide("取消");
    await page.evaluate(() => { document.getElementById("hp").value = "25"; document.getElementById("hp").dispatchEvent(new Event("input", { bubbles: true })); });
    assert.deepEqual(await state(), afterWind);
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    await mind.click();
    await decide("擲 1d10");
    await manualTotal.fill("6");
    await decide("確定");
    await dialog.getByText(/把剛才的總值加 6/u).waitFor();
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("fighter-second-wind", 1, 3));
    await decide("成功，消耗 1 次回氣");
    assert.equal((await state()).wind, 1, "等待判定時次數有所變動，原先的操作不再扣用");
    await page.evaluate(() => { TabletopMode.setBuiltInResourceSpent("fighter-second-wind", 2, 3); DiceRoller.setEnabled(true); });
    await choose("bonus", "qmmfue");
    await use.click();
    await decide("使用能力");
    const healed = Number(await page.locator("#dice-roller-total-value").innerText());
    assert.ok(healed >= 10 && healed <= 19);
    await page.locator("#dice-roller-stage").getByText(`你的 HP：25 → ${25 + healed}（已更新）`, { exact: true }).waitFor();
    await page.locator("#dice-roller-close").click();
    const afterRoll = await state();
    assert.equal(afterRoll.rolls.at(-1), "1d10+9");
    assert.equal(afterRoll.hp, 25 + healed);
    assert.equal(afterRoll.wind, 3);
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    await reroll.waitFor();
    await mind.waitFor({ state: "hidden" });

    await page.setViewportSize({ width: 1280, height: 900 });
    await prepare({ exhaustionLevel: 1 });
    const failedSave = dialog.getByLabel("失敗的豁免", { exact: true });
    const rerollCard = page.locator("#tabletop-panel-skills .tabletop-defense-summary__item").filter({ has: reroll });
    assert.equal((await rerollCard.innerText()).match(/必須採用新結果/gu).length, 1, "不屈的提示只說明一次");
    await reroll.click();
    assert.match(await dialog.innerText(), /消耗 1 次不屈（1 → 0）。必須採用新結果。本次額外 \+9。/u);
    assert.ok(await dialog.getByRole("button", { name: "確認失敗，重擲" }).isDisabled());
    await failedSave.selectOption("con");
    assert.match(await failedSave.locator("option:checked").innerText(), /1d20\+5-2\+9/u);
    await decide("取消");
    assert.deepEqual(await state(), empty);
    await reroll.click();
    await failedSave.selectOption("con");
    await decide("確認失敗，重擲");
    await reroll.waitFor({ state: "hidden" });
    assert.deepEqual(await state(), { ...empty, reroll: 1, rolls: ["1d20+5-2+9"] });
    await choose("action", "1870147");
    await use.click();
    assert.match(await dialog.innerText(), /在你的回合多執行 1 個動作，不能是魔法動作。$/mu);
    await decide("取消");
    assert.equal((await state()).surge, 0);
    await use.click();
    await decide("使用能力");
    await use.and(page.locator(":disabled")).waitFor();
    assert.equal((await state()).surge, 1);
    await page.getByText("動作如潮剩餘 0/1。現在可多執行 1 個動作，例如攻擊動作（可攻擊 2 次），但不能是魔法動作。", { exact: true }).waitFor();

    // 原骰已達 DC 時，保留的劣勢骰仍可能使豁免失敗。最後一次重擲也須防止傷害寫到別人身上。
    const save = dc => page.evaluate(dc => TabletopResolution.run([{
      check: { kind: "self-save", ability: "con", dc },
      effect: { kind: "damage", fixed: 5, target: "self" }
    }]), dc);
    await save(99);
    assert.equal((await state()).rolls.at(-1), "1d20+5-2", "不屈用完仍須扣力竭減值");
    assert.equal((await state()).hp, 5);
    await decide("完成");
    await prepare({ exhaustionLevel: 1 });
    const pending = save(2);
    await decide("確認失敗，重擲");
    await dialog.getByRole("button", { name: "失敗", exact: true }).waitFor();
    assert.equal((await state()).reroll, 1);
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "6", hp: "30", con: "14" }));
    await decide("失敗");
    assert.equal((await pending).ok, false);
    assert.equal((await state()).hp, 30, "最後一次不屈重擲後換角，不套用原角色的傷害");
    await prepare({ level: "17", activeConditions: ["incapacitated"] });
    await choose("action", "1870147");
    assert.ok(await use.isDisabled(), "失能時不能執行額外動作");
    await choose("bonus", "qmmfue");
    assert.ok(await use.isDisabled(), "失能時不能用附贈動作回氣");
    await choose("action", "tactical-mind");
    assert.ok(await use.isEnabled(), "戰術思維不需動作");
    assert.deepEqual(errors, []);
    console.log("戰士回氣、戰術思維、不屈與動作如潮的跑團結算通過。");
  } finally { await page.close(); }
}

async function verifyPaladinAuras(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    const alt = "user-sc-auraalt1";
    await page.evaluate(async id => {
      const library = await UserContent.replaceLibrary({ version: 1, feats: [], subclasses: [
        { id, class: "paladin", name: "觀星", shortName: "觀星", featureSeq: 1, features: [
          { n: 1, name: "星圖", level: 3, text: "辨識星座。" }
        ] }
      ] });
      if (!library.ok) throw new Error(JSON.stringify(library));
    }, alt);
    const both = ["charmed", "frightened"];
    const check = async ({ level, subclassId = "devotion", cha = "16", stunned }, immune, bonus) => {
      const row = await page.evaluate(({ level, subclassId, cha, stunned, both }) => {
        if (level) {
          applyStateObject({ class: "fighter", level: "2", race: "human", background: "soldier", hp: "12", cha, dex: "10",
            "auto-calculate-key-stats-toggle": true, __multiclass: { enabled: true, classes: [{ classId: "paladin", level, subclassId }] },
            __inventory: { version: 1, items: [{ uid: "stone", quantity: 1, attuned: true, worn: true,
              magic: { id: "ioun-stone", kind: "leadership" } }] } });
          TabletopMode.setMode("tabletop");
          TabletopMode.setPanel("overview");
        }
        const mode = TabletopMode;
        mode.applyState({ activeConditions: [...both, "poisoned", ...(stunned ? ["stunned"] : [])] });
        const immunity = getActiveEffectValues("conditionImmunities", mode.getEffectSources()).map(item => item.value).sort();
        const reminders = ["overview", "actions", "spells", "skills"].map(panel =>
          [...new Set(mode.getConditionRuleEntries(panel).map(item => item.conditionKey).filter(key => both.includes(key)))].sort());
        const labels = Array.from(document.querySelectorAll("#tabletop-overview-rule-summary .tabletop-defense-summary__item"),
          row => (row.querySelector("button") || row).textContent).filter(text => /^(守護靈氣|無畏靈氣|奉獻靈氣|狀態免疫)/u.test(text));
        return { immunity, reminders, labels, saved: mode.collectState().activeConditions,
          bonus: Number(mode.getTabletopSaveValue("dex")) - Number(document.getElementById("save-dex").value) };
      }, { level, subclassId, cha, stunned, both });
      assert.deepEqual(row.immunity, immune);
      const active = both.filter(key => !immune.includes(key));
      for (const panel of row.reminders) assert.deepEqual(panel, active, "只在靈氣生效期間暫停對應的負面提示");
      assert.ok([...both, "poisoned"].every(key => row.saved.includes(key)), "免疫保留已勾選狀態");
      assert.equal(row.bonus, bonus, "兼職依聖騎士等級與有效魅力計算，失能時暫停");
      assert.equal(row.labels.length, bonus ? 1 : 0, "總覽只列一筆靈氣，無重複的狀態免疫摘要");
      return row.labels[0];
    };
    await check({ level: 5 }, [], 0);
    await check({ level: 6 }, [], 4);
    for (const level of [7, 9]) await check({ level }, ["charmed"], 4);
    assert.match(await check({ level: 10 }, both, 4), /你與 10 呎內盟友的豁免 \+4.*免疫魅惑、恐慌/u);
    assert.match(await check({ level: 18 }, both, 4), /你與 30 呎內盟友的豁免 \+4/u);
    await check({ stunned: true }, [], 0);
    await check({}, both, 4);
    assert.doesNotMatch(await check({ level: 18, subclassId: alt }, ["frightened"], 4), /魅惑/u,
      "兼職更換子職時保留無畏靈氣，移除奉獻靈氣");
    await check({ level: 10, cha: "6" }, both, 1);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifyLayOnHands(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const panel = page.locator("#tabletop-action-panel-bonus");
  const feature = panel.locator('[data-action-option-key="dynamic-bonus-paladin-curated-lay-on-hands"]');
  const use = panel.locator(".tabletop-action-resource-use");
  const dialog = page.locator(".app-dialog__surface:visible");
  const amount = dialog.getByLabel("治療點數");
  const target = targetPicker(dialog, "這次治療誰？");
  const decide = (name = "使用聖療") => dialog.getByRole("button", { name, exact: true }).click();
  const open = async choice => {
    await use.click();
    await target.choose(choice);
  };
  const prepare = async (extra, activeConditions) => {
    await page.evaluate(({ extra, activeConditions }) => {
      TabletopMode.setMode("sheet");
      applyStateObject({ class: "paladin", level: "14", subclass: "devotion", hp: "5", "hp-display": "31",
        "auto-calculate-key-stats-toggle": false, race: "human", background: "soldier", ...extra });
      TabletopMode.applyState({ activeConditions });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("bonus");
    }, { extra, activeConditions });
    await expandAction(feature);
  };
  const state = () => page.evaluate(() => [TabletopMode.getBuiltInResourceSpent("paladin-lay-on-hands"),
    TabletopMode.getLifeStatus().currentHp, TabletopMode.collectState().activeConditions.sort()]);
  const undo = async () => {
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await clickTabletopUndo(page);
    await page.evaluate(() => TabletopMode.setPanel("actions"));
  };
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await prepare({ level: "1" }, ["poisoned", "blinded"]);
    await open("self");
    assert.equal(await dialog.getByRole("checkbox").count(), 1, "1 級只能移除中毒");
    await dialog.getByLabel("中毒").check();
    await amount.fill("1");
    await decide();
    assert.match(await dialog.innerText(), /不足以消耗 6 點/u);
    await decide("取消");
    assert.deepEqual(await state(), [0, 5, ["blinded", "poisoned"]]);
    await open("self");
    await dialog.getByLabel("中毒").check();
    await decide();
    assert.deepEqual(await state(), [5, 5, ["blinded"]], "只移除中毒，不回復 HP");
    await panel.locator(".tabletop-action-resource-use:disabled").waitFor({ state: "visible" });
    assert.ok(await use.isDisabled());
    await undo();
    assert.deepEqual(await state(), [0, 5, ["blinded", "poisoned"]]);

    await prepare({ class: "fighter", level: "2", subclass: "", __multiclass: {
      enabled: true, classes: [{ classId: "paladin", level: 13, subclassId: "devotion" }] } }, []);
    await open("display");
    assert.equal(await dialog.getByRole("checkbox").count(), 1, "復原聖療依聖騎士等級取得");
    assert.equal(await amount.getAttribute("max"), "65");
    await decide("取消");
    const active = ["blinded", "deafened", "poisoned", "prone"];
    await prepare({}, active);
    await open("display");
    assert.deepEqual(await dialog.getByRole("checkbox").evaluateAll(rows => rows.map(row => row.value).sort()),
      ["blinded", "charmed", "deafened", "frightened", "paralyzed", "poisoned", "stunned"]);
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "320px 對話框無橫向溢出");
    await amount.fill("12");
    await dialog.getByLabel("麻痺").check();
    await dialog.getByLabel("震懾").check();
    await decide();
    assert.deepEqual(await state(), [22, 5, active], "其他生物的治療與移除狀態只扣池");

    await page.setViewportSize({ width: 1280, height: 900 });
    await open("display");
    await dialog.getByLabel("麻痺").check();
    await target.choose("self");
    assert.equal(await dialog.getByRole("checkbox").count(), 3, "自己只能移除已勾選的適用狀態");
    await decide();
    assert.match(await dialog.innerText(), /請填入治療點數/u);
    await amount.fill("27");
    await decide();
    assert.match(await dialog.innerText(), /最多可為自己恢復 26 點/u);
    await amount.fill("8");
    await dialog.getByLabel("中毒").check();
    await dialog.getByLabel("失明").check();
    await decide();
    assert.deepEqual(await state(), [40, 13, ["deafened", "prone"]], "治療與移除狀態合併扣費");
    await page.locator(".app-toast").getByText(/^你的 HP：5 → 13（已更新）。已移除(?:失明、中毒|中毒、失明)。聖療剩餘 30 點。$/u).waitFor();
    await undo();
    assert.deepEqual(await state(), [22, 5, active], "復原同時還原 HP、狀態和本次扣費");
    await open("self");
    await amount.fill("10");
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("paladin-lay-on-hands", 29, 70));
    await decide();
    assert.deepEqual(await state(), [29, 5, active], "確認前資源已變更就不治療");
    for (const [rest, spent] of [["shortRest", 29], ["longRest", 0]]) {
      assert.ok(await page.evaluate(kind => TabletopMode.commitRest(kind, {}, TabletopMode.getRestContext().token).ok, rest));
      assert.equal((await state())[0], spent);
    }
    await prepare({ hp: "", "hp-display": "" }, ["deafened", "poisoned"]);
    await open("self");
    await dialog.getByLabel("耳聾").check();
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["poisoned"] }));
    await decide();
    assert.deepEqual(await state(), [0, null, ["poisoned"]], "確認前目標狀態已變更就不扣費");
    await open("self");
    await dialog.getByLabel("中毒").check();
    await decide();
    assert.deepEqual(await state(), [5, null, []], "未填 HP 仍可只解除狀態，不填入預設 HP");
    await undo();
    assert.deepEqual(await state(), [0, null, ["poisoned"]]);
    await prepare({}, ["stunned"]);
    await panel.locator(".tabletop-action-resource-use:disabled").waitFor({ state: "visible" });
    assert.ok(await use.isDisabled(), "失能時無法用附贈動作聖療");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifyClericChannelDivinity(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const prepare = extra => page.evaluate(extra => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "cleric", subclass: "life", level: "17", wis: "18", hp: "5", race: "human", background: "soldier",
      "auto-calculate-key-stats-toggle": false, "spellcasting-ability": "wis", "spell-save-dc": "19", "hp-display": "31", ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
    DiceRoller.setEnabled(true);
    window.channelRolls = [];
  }, extra);
  const state = () => page.evaluate(() => [TabletopMode.getBuiltInResourceSpent("cleric-channel-divinity"),
    TabletopMode.getLifeStatus().currentHp, ...window.channelRolls]);
  const panel = page.locator("#tabletop-action-panel-action");
  const choose = key => expandAction(panel.locator(`[data-action-option-key="dynamic-action-cleric-${key}"]`));
  const use = panel.locator(".tabletop-action-resource-use");
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => addEventListener("diceroll", e => window.channelRolls.push(e.detail.expression.replace(/\s/gu, ""))));
    await prepare({});
    await choose("1c18bru");
    assert.match(await panel.locator(".tabletop-action-description").innerText(), /另一個生物/u);
    await use.click();
    await decide("取消");
    assert.deepEqual(await state(), [0, 5]);
    await use.click();
    await decide("至高治療 28 點（免擲）");
    assert.deepEqual(await state(), [1, 5], "至高治療不擲骰，神聖火花不能治療自己");
    await use.click();
    await decide("擲骰後選擇");
    assert.match(await dialog.innerText(), /體質豁免 DC 19.*至高治療 28 點/su);
    await decide("黯蝕傷害");
    assert.deepEqual(await state(), [2, 5, "3d8+4"]);
    await choose("xonbxu");
    await use.click();
    await dialog.locator("select").selectOption("damage");
    await decide("使用能力");
    await page.locator("#dice-roller-close").click();
    assert.deepEqual(await state(), [3, 5, "3d8+4", "4d8"], "所有豁免失敗的不死生物共用一筆傷害");
    await choose("aoatsu");
    assert.ok(await use.isDisabled(), "三種效果共用次數");

    await page.setViewportSize({ width: 1280, height: 900 });
    await prepare({ level: "5", wis: "8" });
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await choose("xonbxu");
    await use.click();
    await dialog.locator("select").selectOption("skip");
    await decide("使用能力");
    await decide("完成");
    assert.deepEqual(await state(), [1, 5], "只驅散仍消耗 1 次引導神力");
    await use.click();
    await dialog.locator("select").selectOption("damage");
    await decide("使用能力");
    assert.equal(await dialog.getByLabel("手動擲骰總值").getAttribute("max"), "8");
    await decide("取消");
    assert.deepEqual(await state(), [1, 5]);
    await choose("1c18bru");
    await use.click();
    await decide("輸入骰值");
    await dialog.getByLabel("手動擲骰總值").fill("7");
    await decide("使用神聖火花");
    assert.match(await dialog.innerText(), /失敗 7 點，成功 3 點/u);
    await decide("治療 7 點");
    assert.deepEqual(await state(), [2, 5]);

    await prepare({ class: "paladin", subclass: "devotion", level: "4", __multiclass: {
      enabled: true, classes: [{ classId: "cleric", level: 3, subclassId: "life" }] } });
    await choose("aoatsu");
    await use.click();
    assert.match(await dialog.innerText(), /分配 15 點治療.*最多可為自己恢復 10 點/su);
    const self = dialog.getByLabel("分配給自己");
    assert.equal(await self.locator("option").count(), 11);
    await self.selectOption("10");
    assert.match(await dialog.innerText(), /其他受創生物 5 點/u);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("cleric-channel-divinity", 1, 2));
    await decide("確認分配");
    assert.deepEqual(await state(), [1, 5], "資源變更，沒有治療或多扣次數");
    await use.click();
    await self.selectOption("10");
    await decide("確認分配");
    assert.deepEqual(await state(), [2, 15], "兼職只看牧師等級，最大 HP 的一半無條件捨去");
    await dialog.getByText("你的 HP：5 → 15（已更新）。", { exact: true }).waitFor();
    await dialog.getByText("其他受創生物共可分配 5 點，每人最多恢復到最大 HP 的一半。", { exact: true }).waitFor();
    await decide("完成");
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("paladin-channel-divinity")), 0);
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await clickTabletopUndo(page);
    assert.deepEqual(await state(), [1, 5], "復原時 HP 與使用次數一起回復");
    await prepare({ level: "3", hp: "16" });
    await choose("aoatsu");
    await use.click();
    assert.equal(await self.count(), 0, "非受創時只能治療他人");
    await decide("確認分配");
    await dialog.getByText("其他受創生物共可分配 15 點，每人最多恢復到最大 HP 的一半。", { exact: true }).waitFor();
    await decide("完成");
    assert.deepEqual(await state(), [1, 16]);
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["incapacitated"] }));
    for (const key of ["1c18bru", "xonbxu", "aoatsu"]) {
      await choose(key);
      assert.ok(await use.isDisabled(), "失能時無法使用引導神力");
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifyClericStrikesAndIntervention(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const panel = page.locator("#tabletop-action-panel-action");
  const choose = key => expandAction(panel.locator(`[data-action-option-key="dynamic-action-cleric-${key}"]`));
  const use = panel.locator(".tabletop-action-resource-use");
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const setup = (level, extra = {}) => page.evaluate(([level, extra]) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "cleric", subclass: "life", level: String(level), race: "human", background: "soldier",
      wis: "18", hp: "5", "spellcasting-ability": "wis", "auto-calculate-key-stats-toggle": true,
      __spellManagement: { version: 2, manual: false, entries: [] }, ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
    DiceRoller.setEnabled(true);
  }, [level, extra]);
  const pool = () => page.evaluate(() => [TabletopMode.getBuiltInResourceSpent("cleric-divine-intervention"),
    TabletopMode.getDivineInterventionLockout(), TabletopMode.getConcentrationSpellId(), collectStateObject().__spellSlotsUsed || {}]);
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    for (const [level, formula, type] of [[7, "1d8", "necrotic"], [14, "2d8", "radiant"]]) {
      await setup(level, { "cleric-blessed-strikes-divine-strike": true });
      await choose("sxx32");
      await use.click();
      await dialog.getByLabel("傷害類型").selectOption(type);
      await decide("結算");
      await page.locator("#dice-roller-close").click();
      const row = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0]);
      assert.equal(row.expression, formula);
      assert.match(row.label, type === "radiant" ? /光耀/ : /黯蝕/);
    }
    await setup(14, { "cleric-blessed-strikes-divine-strike": true, str: "16", "weapon-attack-automation": true,
      mainHand: "匕首", __inventory: { version: 1, items: [{ uid: "dagger", itemId: "匕首", quantity: 1 }] } });
    const attack = page.locator('[data-weapon-resolution="main"]');
    await attack.click();
    await dialog.getByLabel("重擊（傷害骰加倍）").check();
    await decide("命中＋光耀");
    await dialog.getByText(/神聖打擊｜光耀/u).waitFor();
    await decide("完成");
    const recent = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")).slice(0, 3).map(row => row.expression));
    const critical = await recent();
    assert.equal(critical[0], "4d8");
    assert.match(critical[1], /^2d4/u);
    await attack.click();
    await decide("未命中");
    await missedNotice(page);
    assert.deepEqual((await recent()).slice(1), critical.slice(0, 2), "未命中只擲攻擊檢定");
    const potent = { "cleric-blessed-strikes-divine-strike": false, "cleric-blessed-strikes-potent-spellcasting": true, temporaryHp: 12 };
    await setup(13, potent);
    await choose("potent-spellcasting");
    assert.equal(await use.count(), 0);
    await setup(14, potent);
    await choose("potent-spellcasting");
    await use.click();
    await decide("自己");
    await decide("保留原有 12 點");
    assert.equal(await page.evaluate(() => TabletopMode.getLifeStatus().temporaryHp), 12);
    await use.click();
    await decide("自己");
    await decide("改用新得 8 點");
    assert.equal(await page.evaluate(() => TabletopMode.getLifeStatus().temporaryHp), 8);

    await setup(10);
    await choose("curated-divine-intervention");
    const spells = () => page.evaluate(() => collectStateObject().__spellManagement);
    const before = await spells();
    const select = dialog.getByLabel("牧師法術（含未準備的法術）");
    await use.click();
    const choices = await select.evaluate(el => [...el.options].map(o => o.value));
    assert.ok(choices.includes("guidance") && choices.includes("raise-dead") && !choices.includes("heal") && !choices.includes("fireball"));
    await select.selectOption("raise-dead");
    await decide("下一步");
    assert.match(await dialog.innerText(), /魔法動作.*免材料/u);
    await decide("取消");
    assert.deepEqual(await pool(), [0, 0, "", {}]);
    await use.click();
    await select.selectOption("guidance");
    await decide("下一步");
    assert.equal(await dialog.locator("select, input[name=tabletop-cast-method]").count(), 0);
    await decide("施法");
    assert.deepEqual(await pool(), [1, 0, "guidance", {}], "未準備的戲法也消耗一次神聖干預並開始專注");
    assert.deepEqual(await spells(), before);
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationCast()?.sourceKey), "builtin:cleric-divine-intervention");
    assert.equal(await page.getByText(/來源法術已移除/u).count(), 0);
    assert.ok(await use.isDisabled());

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(async () => {
      const custom = { school: "塑能", castingTime: "action", ritual: false, rangeType: "touch", rangeFeet: 10,
        verbal: true, somatic: true, material: false, duration: "minute", concentration: true,
        description: "本次豁免 {法術DC}。", level: 0, classes: ["cleric", "wizard"] };
      const result = await UserContent.replaceLibrary({ version: 3, spells: [
        { ...custom, spellId: "custom-spell-priest-test", nameZh: "驗證神力" },
        { ...custom, spellId: "custom-spell-reaction-test", nameZh: "驗證神力反應", castingTime: "reaction" }
      ] });
      if (!result.ok) throw new Error(JSON.stringify(result));
    });
    await setup(2, { class: "wizard", subclass: "", int: "12", "spellcasting-ability": "int",
      __spellManagement: { version: 2, manual: true, entries: [] },
      __multiclass: { enabled: true, classes: [{ classId: "cleric", level: 10, subclassId: "life",
        options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }] } });
    assert.equal(await page.evaluate(() => ActionPanel.getClassValueContext("cleric").getSpellSaveDc()), 16,
      "手動清單的引導神力豁免 DC 仍取牧師的感知");
    await choose("curated-divine-intervention");
    await use.click();
    assert.equal(await select.locator('option[value="custom-spell-reaction-test"]').count(), 0);
    await select.selectOption("custom-spell-priest-test");
    assert.match(await dialog.innerText(), /本次豁免 16/u);
    await decide("下一步");
    assert.match(await dialog.innerText(), /本次豁免 16/u);
    await decide("施法");
    await dialog.getByText(/本次豁免 16/u).waitFor();
    await decide("關閉");
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationCast()?.numbers.saveDc), 16);
    assert.deepEqual(await pool(), [1, 0, "custom-spell-priest-test", {}]);
    await setup(20, { __spellManagement: { version: 2, manual: true, entries: [] } });
    await choose("curated-divine-intervention");
    await use.click();
    await select.selectOption("raise-dead");
    await decide("下一步");
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("cleric-divine-intervention", 1, 1));
    await decide("施法");
    assert.match(await dialog.innerText(), /資源已變更/u);
    await decide("取消");
    assert.deepEqual(await pool(), [1, 0, "", {}], "失效時不能改扣法術位");
    await page.evaluate(() => {
      TabletopMode.setBuiltInResourceSpent("cleric-divine-intervention", 0, 1);
      DiceRoller.setEnabled(false);
    });
    await panel.getByText("施放祈願術", { exact: true }).click();
    assert.match(await dialog.innerText(), /消耗 1 次神聖干預[\s\S]*施法時間/u);
    await decide("施放祈願術");
    await dialog.getByLabel("2d4 總值").fill("5");
    await decide("確定施放");
    assert.deepEqual(await pool(), [1, 5, "", {}]);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("cleric-divine-intervention", 0, 1));
    assert.ok(await use.isDisabled());
    assert.equal(await page.evaluate(() => TabletopMode.getFreeCastSpellEntries("cleric-divine-intervention").length), 0);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifySrdSubclassTabletop(browser, url) {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    const oldKey = "official:bonus:dynamic-bonus-ranger-we5ttw";
    await page.evaluate(async key => {
      const subclasses = ["ranger", "barbarian", "paladin", "warlock"].map((classId, i) => ({
        id: "user-sc-alttest" + i, class: classId, name: "夜星" + i, shortName: "夜星", featureSeq: 1,
        features: [{ n: 1, name: "望星", level: 3, text: "夜晚觀星。" }]
      }));
      const saved = await UserContent.replaceLibrary({ version: 1, feats: [], subclasses });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      applyStateObject({ class: "ranger", level: "11", subclass: "hunter", race: "human", background: "soldier" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopMode.setTabletopFavorites([key]);
    }, oldKey);
    const favorite = page.locator(`#tabletop-action-panel-favorites [data-action-option-key="${oldKey}"]`);
    await page.click("#tabletop-action-tab-favorites");
    await favorite.click();
    const dialog = page.getByRole("dialog", { name: "獵人印記" });
    assert.match(await dialog.innerText(), /獵人學識[\s\S]*卓越狩獵目標/u);
    assert.equal(await dialog.getByRole("button", { name: "施法", exact: true }).count(), 0);
    await dialog.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await page.evaluate(key => TabletopMode.setTabletopActionHidden(key, true).ok, oldKey), true);
    await favorite.waitFor({ state: "hidden" });
    await page.click("#tabletop-action-manage");
    await page.getByRole("checkbox", { name: /顯示.*獵人學識/u }).check();
    await page.getByRole("button", { name: "完成", exact: true }).click();
    await favorite.waitFor();
    const switchTo = id => page.evaluate(id => {
      const select = document.getElementById("subclass");
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      if (getSelectedSubclassId("ranger") !== id) throw new Error("未切換子職：" + id);
      return TabletopSpells.createSpellDescriptionView(SpellCatalog.getSpell("hunters-mark")).textContent;
    }, id);
    assert.doesNotMatch(await switchTo("user-sc-alttest0"), /獵人學識|卓越狩獵目標/u);
    await favorite.waitFor({ state: "hidden" });
    assert.match(await switchTo("hunter"), /獵人學識[\s\S]*卓越狩獵目標/u);
    await favorite.waitFor();
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().favorites), [oldKey]);
    const checks = await page.evaluate(() => {
      const rows = [];
      for (const [classId, subclassId] of [["barbarian", "berserker"], ["paladin", "devotion"], ["warlock", "fiend"]]) {
        const alt = "user-sc-alttest" + (rows.length + 1);
        rows.push([subclassId, alt, subclassId].map(id => {
          applyStateObject({ class: "fighter", level: "5", cha: "16",
            __multiclass: { enabled: true, classes: [{ classId, level: 15, subclassId: id }] } });
          const description = (mode, feature) => ActionPanel.getTabletopOptions(mode).find(o => o.featureId === feature).description;
          if (classId === "barbarian") return description("bonus", "barbarian-rage").includes("無我狂暴");
          if (classId === "warlock") return TabletopMode.getClassHintEntries("overview").some(o => o.label === "黑暗之賜" && o.detail.includes("18 點"));
          const aura = description("action", "paladin-aura-of-protection");
          const smite = TabletopSpells.createSpellDescriptionView(SpellCatalog.getSpell("divine-smite")).textContent;
          return [aura.includes("免疫恐慌"), aura.includes("免疫魅惑"), smite.includes("護佑斬技")];
        }));
      }
      return rows;
    });
    assert.deepEqual(checks, [[true, false, true], [[true, true, true], [true, false, false], [true, true, true]], [true, false, true]],
      "兼職切換子職只移除子職效果，保留主職的無畏靈氣");
    // 固定給予的法術也依來源鍵顯示提示，不將關聯法術的說明放回整頁。
    for (const [classId, level, spells, label, detail] of [
      ["bard", "20", ["power-word-heal", "power-word-kill"], "創世之言", /10 呎/u],
      ["warlock", "9", ["contact-other-plane"], "直謁宗主", /宗主.*豁免.*成功/u],
      ["paladin", "5", ["find-steed"], "忠誠坐騎", /4 環.*飛行/u],
      ["druid", "2", ["find-familiar"], "荒野夥伴", /荒野形態.*材料/u],
      ["sorcerer", "17", ["summon-dragon"], "與龍同行", null],
      ["sorcerer", "18", ["summon-dragon"], "與龍同行", /免材料.*免專注.*1 分鐘/u]
    ]) {
      await page.evaluate(([classId, level]) => {
        applyStateObject({ class: classId, level, cha: "18", __spellManagement: { version: 2, manual: false, entries: [] } });
        TabletopMode.setMode("tabletop");
        TabletopMode.setPanel("spells");
      }, [classId, level]);
      const cards = page.locator("#tabletop-selected-spells .tabletop-spell-card");
      if (classId === "paladin") {
        const smite = cards.filter({ has: page.locator('button[data-spell-id="divine-smite"]') });
        assert.match(await smite.locator(".tabletop-spell-card__hint").innerText(), /邪魔或不死生物.*額外計入 1d8/u);
      }
      assert.equal(await cards.locator(".tabletop-spell-card__hint").count(), (detail ? spells.length : 0) + (classId === "paladin" ? 1 : 0), label);
      for (const spell of spells) {
        const card = cards.filter({ has: page.locator('button[data-spell-id="' + spell + '"]') });
        assert.equal(await card.count(), 1);
        if (spell === "summon-dragon") {
          assert.equal(await card.locator("button").getAttribute("data-spell-source-key"), "subclass-sorcerer-龍族術法-5-summon-dragon-9");
          assert.equal(await card.locator("input[data-spell-use-id]").count(), level === "18" ? 1 : 0);
        }
        if (!detail) continue;
        assert.equal(await card.locator(".tabletop-spell-card__source-label").innerText(), label);
        assert.match(await card.locator(".tabletop-spell-card__hint").innerText(), detail);
        assert.ok(await card.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth), label + "窄螢幕法術卡");
        if (spell === "contact-other-plane") {
          const use = card.locator("input[data-spell-use-id]");
          await use.check();
          await card.locator(".tabletop-spell-card__hint").waitFor({ state: "detached", timeout: 5000 });
          await use.uncheck();
          await card.locator(".tabletop-spell-card__hint").waitFor({ timeout: 5000 });
        }
      }
      assert.ok(!(await page.locator("#tabletop-spell-rule-summary").textContent()).includes(label));
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyContextualHints(page) {
  const checks = await page.evaluate(async () => {
    const results = {};
    const setup = (classId, extra = {}) => {
      // 兼職的獨立契約法術位卡要在種族、背景與主職都選好後才會出現。
      applyStateObject({ class: classId, level: "20", race: "human", background: "sage", cha: "18", wis: "16",
        __spellManagement: { version: 2, manual: false, entries: [] }, ...extra });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    };
    const show = (label, panel = "overview") => TabletopMode.getClassHintEntries(panel).some(item => item.label === label);
    // 各頁比對同一能力，不應同時看到兩種時機的提醒。未指定的頁面必須沒有這筆。
    const expectHints = (label, expected = {}) => {
      for (const panel of ["overview", "skills", "weapons", "spells"]) {
        const details = TabletopMode.getClassHintEntries(panel).filter(item => item.label === label).map(item => item.detail);
        const pattern = expected[panel];
        if (pattern ? details.length !== 1 || !pattern.test(details[0]) : details.length) {
          throw new Error([label, panel, pattern || "應隱藏", JSON.stringify(details)].join(" "));
        }
      }
    };
    const spend = (resourceKey, amount) => {
      const { maximum } = TabletopActions.getActionResourceState({ resourceKey });
      TabletopMode.setBuiltInResourceSpent(resourceKey, amount, maximum);
    };
    setup("barbarian");
    results.retaliation = show("報復");
    results.rage = [show("持久狂暴")];
    spend("barbarian-rage", 1);
    results.rage.push(show("持久狂暴"));
    spend("barbarian-persistent-rage", 1);
    results.rage.push(show("持久狂暴"));
    expectHints("本能飛撲", { overview: /^(?!.*本能飛撲).*狂暴.*移動.*一半/u });
    expectHints("魯莽攻擊", { weapons: /第一次攻擊檢定.*下回合開始前.*力量.*優勢/u });
    expectHints("原初學識");
    expectHints("狂怒");
    expectHints("懾人氣勢");
    spend("barbarian-intimidating-presence", 1);
    expectHints("懾人氣勢", { weapons: /狂暴.*恢復/u });
    TabletopMode.startState("barbarian-rage");
    expectHints("本能飛撲");
    expectHints("原初學識", { skills: /求生.*力量/u });
    expectHints("狂怒", { weapons: /魯莽攻擊.*4d6/u });
    expectHints("無我狂暴");
    TabletopMode.endState("barbarian-rage");
    spend("barbarian-rage", 99);
    expectHints("本能飛撲");
    expectHints("懾人氣勢");
    setup("barbarian", { armor: "鎖子甲" });
    expectHints("本能飛撲");
    setup("barbarian", { level: "6" });
    expectHints("本能飛撲");
    for (const [classId, key, label, panel, remaining] of [
      ["bard", "bard-inspiration", "卓越激勵", "overview", [2, 1, 2]],
      ["druid", "druid-wild-shape", "大德魯伊", "overview", [1, 0, 1]],
      ["monk", "monk-focus-points", "震顫掌", "weapons", [3, 4, 0]]
    ]) {
      setup(classId);
      const { maximum } = TabletopActions.getActionResourceState({ resourceKey: key });
      results[classId] = remaining.map(value => {
        spend(key, maximum - value);
        return show(label, panel);
      });
    }
    setup("bard", { cha: "10" });
    results.lowInspirationCap = show("卓越激勵");
    expectHints("激勵之源");
    expectHints("無雙絕技", { skills: /^屬性檢定.*1d12/u, weapons: /^攻擊檢定.*1d12/u, spells: /法術攻擊.*1d12/u });
    expectHints("唇槍舌劍", { overview: /1d12/u });
    spend("bard-inspiration", 1);
    expectHints("無雙絕技");
    expectHints("唇槍舌劍");
    expectHints("激勵之源", { spells: /法術位.*恢復/u });
    // 同一角色的兩組法術位。激勵之源可用任一組，魔能斬擊與恢復打入地獄限契約法術位。
    const parts = getClassRules("warlock").appendix.find(item => item.kind === "invocations").parts;
    const invocation = id => "eldritch-invocation-" + parts.findIndex(part => part.id === id) + "-1";
    setup("warlock", { level: "5", [invocation("warlock-pact-of-the-chain")]: true, [invocation("warlock-one-with-shadows")]: true,
      [invocation("warlock-investment-of-the-chain-master")]: true });
    TabletopMode.setPanel("spells");
    await new Promise(resolve => requestAnimationFrame(resolve));
    const invocationCard = id => document.querySelector('#tabletop-selected-spells button[data-spell-id="' + id + '"]')?.closest(".tabletop-spell-card");
    const chain = invocationCard("find-familiar");
    if (chain?.querySelector(".tabletop-spell-button__timing")?.textContent !== "動作" || !chain.textContent.includes("特殊形態")) {
      throw new Error("鏈之魔契應顯示魔法動作與特殊形態 " + chain?.textContent);
    }
    if (!invocationCard("invisibility")?.textContent.includes("微光或黑暗")) throw new Error("與影合一應提醒施法條件");
    TabletopMode.applyState({ activeConditions: ["stunned"] });
    expectHints("鏈之魔契");
    expectHints("鏈主賦能", { weapons: /^魔寵造成.*光耀.*豁免 DC/u });
    setup("warlock", { level: "14", [invocation("warlock-pact-of-the-blade")]: true, [invocation("warlock-eldritch-smite")]: true,
      [invocation("warlock-eldritch-spear")]: true, __multiclass: { enabled: true, classes: [{ classId: "bard", level: 6 }] } });
    spend("bard-inspiration", 1);
    spend("warlock-hurl-through-hell", 1);
    expectHints("魔能長槍", { spells: /420 呎/u });
    expectHints("魔能斬擊", { weapons: /6d8/u });
    expectHints("打入地獄", { overview: /契約魔法法術位.*恢復/u });
    const spendSlots = groups => groups.forEach(group => group.controls.forEach(control => { document.getElementById(control.id).checked = true; }));
    const pact = TabletopMode.getCanonicalPactSlotGroup();
    spendSlots([pact]);
    expectHints("魔能斬擊");
    expectHints("打入地獄");
    expectHints("激勵之源", { spells: /法術位.*恢復/u });
    spendSlots(TabletopMode.getCanonicalSpellSlotGroups());
    expectHints("激勵之源");
    document.getElementById(pact.controls[0].id).checked = false;
    expectHints("激勵之源", { spells: /法術位.*恢復/u });
    expectHints("魔能斬擊", { weapons: /6d8/u });
    setup("cleric");
    expectHints("至高治療", { overview: /神聖火花.*35 點/u, spells: /法術.*治療骰.*最大/u });
    spend("cleric-channel-divinity", 99);
    expectHints("至高治療", { spells: /法術.*治療骰.*最大/u });
    spendSlots(TabletopMode.getCanonicalSpellSlotGroups());
    expectHints("神佑醫者");
    expectHints("生命門徒");
    expectHints("神聖干預", { spells: /5 環.*祈願術.*2d4/u });
    spend("cleric-divine-intervention", 1);
    expectHints("神聖干預");
    for (const [classId, resource, label, panels] of [
      ["fighter", "fighter-second-wind", "戰術思維", ["skills"]],
      ["fighter", "fighter-indomitable", "不屈", ["skills"]],
      ["rogue", "rogue-stroke-of-luck", "逢凶化吉", ["skills", "weapons", "spells"]],
      ["warlock", "warlock-dark-ones-own-luck", "黑暗強運", ["skills"]]
    ]) {
      setup(classId);
      const available = Object.fromEntries(panels.map(panel => [panel, /./u]));
      expectHints(label, available);
      spend(resource, 99);
      expectHints(label);
      spend(resource, 0);
      expectHints(label, available);
    }
    setup("fighter");
    for (const checked of [false, true, false]) {
      TabletopResources.setCanonicalCheckbox(document.getElementById("heroic-inspiration"), checked);
      expectHints("戰場英雄", checked ? {} : { overview: /回合開始.*英雄激勵/u });
    }
    setup("rogue");
    expectHints("靈巧打擊", { weapons: /淬毒.*體質豁免.*摔絆.*大型或更小.*敏捷豁免.*撤步（無豁免）/u });
    expectHints("快手", { skills: /巧手.*扒竊/u, weapons: /魔法物品/u });
    expectHints("神出鬼沒");
    TabletopMode.applyState({ activeConditions: ["invisible"] });
    expectHints("神出鬼沒");
    TabletopMode.startState("rogue-cunning-action", { silent: true });
    expectHints("神出鬼沒", { weapons: /躲藏.*伏擊/u });
    if (TabletopMode.getClassHintEntries("weapons").filter(item => item.detail.includes("伏擊")).length !== 1) {
      throw new Error("伏擊不應同時重複列在靈巧打擊");
    }
    for (const activeConditions of [[], ["stunned"], []]) {
      TabletopMode.applyState({ activeConditions });
      for (const panel of ["actions", "spells"]) {
        TabletopMode.setPanel(panel);
        // 行動頁在 tabletop-panelchange 後的下一個動畫影格才會重繪。
        await new Promise(resolve => requestAnimationFrame(resolve));
        const summary = document.getElementById(panel === "actions" ? "tabletop-weapon-rule-summary" : "tabletop-spell-rule-summary");
        if (summary.textContent.includes("穩定瞄準") !== !activeConditions.length) throw new Error(panel + " 未同步失能狀態");
        if (panel === "actions" && !activeConditions.length) {
          const toggle = summary.querySelector("[data-hint-group-toggle]");
          const list = document.getElementById(toggle?.getAttribute("aria-controls"));
          if (!list?.hidden || toggle.getAttribute("aria-expanded") !== "false") throw new Error("多筆攻擊提示應先顯示摘要");
          toggle.click();
          if (list.hidden || !list.innerText.includes("摔絆") || !list.innerText.includes("撤步")) throw new Error("展開後應保留靈巧打擊完整說明");
          toggle.click();
        }
        if (panel === "actions" && activeConditions.length && !summary.querySelector('[data-condition-hint="stunned"]')?.getClientRects().length) {
          throw new Error("收合攻擊提示時仍應看見震懾警告");
        }
      }
    }
    setup("monk");
    spend("monk-focus-points", 16);
    expectHints("凝神入化");
    spend("monk-focus-points", 17);
    const initiative = TabletopMode.getClassHintEntries("overview").map(item => item.label);
    if (initiative.indexOf("調息歸元") < 0 || initiative.indexOf("凝神入化") !== initiative.indexOf("調息歸元") + 1) {
      throw new Error("剩 3 點時，兩筆先攻提醒須相鄰");
    }
    expectHints("卸力化勁", { overview: /減少.*反擊/u });
    expectHints("千錘百鍊", { skills: /熟練.*重擲/u });
    expectHints("震懾打擊", { weapons: /體質豁免/u });
    spend("monk-focus-points", 20);
    spend("monk-uncanny-metabolism", 1);
    expectHints("調息歸元");
    expectHints("凝神入化", { overview: /4 點/u });
    expectHints("卸力化勁", { overview: /減少.*點傷害。$/u });
    expectHints("千錘百鍊", { skills: /熟練。$/u });
    expectHints("震懾打擊");
    for (const activeConditions of [["poisoned"], ["charmed", "frightened"], ["blinded"], []]) {
      TabletopMode.applyState({ activeConditions });
      expectHints("清心靜體", activeConditions.length && !activeConditions.includes("blinded") ? { overview: /移除/u } : {});
    }
    setup("paladin", { level: "14" });
    expectHints("聖騎士斬技", { weapons: /至聖斬/u });
    const smite = SpellManagement.getEntries({ availableOnly: true }).find(entry => entry.sourceKey === "class-paladin-divine-smite");
    const smiteUse = getSpellFreeUseControls(smite)[0].canonical;
    spendSlots(TabletopMode.getCanonicalSpellSlotGroups());
    expectHints("聖騎士斬技", { weapons: /至聖斬/u });
    TabletopResources.setCanonicalCheckbox(smiteUse, true);
    expectHints("聖騎士斬技");
    TabletopResources.setCanonicalCheckbox(smiteUse, false);
    expectHints("聖騎士斬技", { weapons: /至聖斬/u });
    if (TabletopMode.getClassHintEntries("weapons").some(item => item.detail.includes("半掩蔽"))) throw new Error("護佑斬技提前出現");
    setup("paladin", { mainHand: "長劍", offHand: "" });
    expectHints("聖騎士斬技", { weapons: /至聖斬.*半掩蔽/u });
    expectHints("護佑斬技");
    const activate = { weapons: /攻擊動作.*引導神力/u };
    expectHints("祝聖武器", activate);
    TabletopMode.startState("paladin-sacred-weapon");
    expectHints("祝聖武器", { weapons: /命中.*光耀傷害/u });
    const stateCards = () => document.getElementById("tabletop-state-overview").textContent;
    if (!/該武器攻擊檢定 \+4/u.test(stateCards())) throw new Error("祝聖武器狀態卡未套用魅力調整值 " + stateCards());
    TabletopMode.endState("paladin-sacred-weapon");
    expectHints("祝聖武器", activate);
    TabletopMode.startState("paladin-sacred-weapon");
    spend("paladin-channel-divinity", 99);
    expectHints("祝聖武器", { weapons: /命中.*光耀傷害/u });
    TabletopMode.endState("paladin-sacred-weapon");
    expectHints("祝聖武器");
    expectHints("聖潔光輪");
    TabletopMode.startState("paladin-holy-nimbus");
    expectHints("聖潔光輪", { skills: /邪魔.*不死生物.*豁免.*優勢/u, spells: /5 環.*恢復/u });
    const nimbus = stateCards();
    if (!/守護靈氣內開始回合.*10.*光耀傷害.*陽光/u.test(nimbus)) throw new Error("聖潔光輪應在狀態卡顯示 " + nimbus);
    TabletopMode.endState("paladin-holy-nimbus");
    expectHints("聖潔光輪", { spells: /5 環.*恢復/u });
    spendSlots(TabletopMode.getCanonicalSpellSlotGroups().filter(group => group.level === 5));
    expectHints("聖潔光輪");
    setup("wizard");
    expectHints("雷霆萬鈞", { spells: /1–5 環/u });
    spendSlots(TabletopMode.getCanonicalSpellSlotGroups().filter(group => group.level <= 5));
    expectHints("雷霆萬鈞");
    for (const level of [2, 3, 10, 11, 16, 17, 20]) {
      setup("ranger", { level: String(level), subclass: "hunter", concentrationSpellId: "hunters-mark" });
      const damage = level === 20 ? /1d10.*力場/u : /1d6.*力場/u;
      expectHints("宿敵", { overview: /降至 0.*轉移/u, weapons: damage, spells: damage, skills: /察覺.*求生/u });
      expectHints("獵人學識", level >= 3 ? { overview: /免疫.*抗性.*易傷/u } : {});
      expectHints("卓越狩獵目標", level >= 11 ? { weapons: /30 呎/u, spells: /30 呎/u } : {});
      expectHints("精準追獵", level >= 17 ? { weapons: /優勢/u, spells: /優勢/u } : {});
    }
    for (const spellId of ["bless", ""]) {
      TabletopMode.setConcentrationSpellId("hunters-mark");
      TabletopMode.setConcentrationSpellId(spellId);
      for (const label of ["宿敵", "獵人學識", "卓越狩獵目標", "精準追獵"]) expectHints(label);
    }
    for (const level of ["17", "18"]) {
      setup("druid", { level, "druid-elemental-fury-potent-spellcasting": true });
      const shape = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token).ok;
      expectHints("強力施法", { spells: /300 呎/u });
      if (!shape("known", { keys: ["wolf"] }) || !shape("shape", { key: "wolf" })) throw new Error("無法進入荒野形態");
      expectHints("強力施法", level === "18" ? { spells: /300 呎/u } : {});
      if (!shape("end")) throw new Error("無法結束荒野形態");
      expectHints("強力施法", { spells: /300 呎/u });
    }
    setup("sorcerer", { level: "7" });
    expectHints("術法化身");
    spend("sorcerer-innate-sorcery", 2);
    const alternate = { spells: /2 點術法點/u };
    expectHints("術法化身", alternate);
    TabletopMode.startState("sorcerer-innate-sorcery");
    expectHints("術法化身");
    TabletopMode.endState("sorcerer-innate-sorcery");
    spend("sorcerer-sorcery-points", 5);
    expectHints("術法化身", alternate);
    spend("sorcerer-sorcery-points", 6);
    expectHints("術法化身");
    // 兼職的地貌與元素親和來自各自的職業選項。切換狀態只隱藏施法提醒，不移除抗性。
    setup("fighter", { level: "4", __multiclass: { enabled: true, classes: [
      { classId: "druid", level: 10, subclassId: "land", options: { values: { "druid-land": "polar" } } },
      { classId: "sorcerer", level: 6, subclassId: "draconic", options: { values: { "sorcerer-elemental-affinity-damage-type": "fire" } } }
    ] } });
    for (const activeConditions of [[], ["stunned"], []]) {
      TabletopMode.applyState({ activeConditions });
      TabletopMode.setPanel("overview");
      const overview = document.getElementById("tabletop-overview-rule-summary").textContent;
      if (!overview.includes("冷凍") || !overview.includes("火焰")) throw new Error("兼職的抗性提示未依選項顯示 " + overview);
      TabletopMode.setPanel("spells");
      const hints = document.getElementById("tabletop-spell-rule-summary").textContent;
      if (/元素親和：施放造成火焰傷害.*\+4/u.test(hints) !== !activeConditions.length) throw new Error("兼職的元素親和提示 " + hints);
    }
    const typeId = "sorcerer-elemental-affinity-damage-type";
    setup("fighter", { level: "4", __multiclass: { enabled: true, classes: [
      { classId: "sorcerer", level: 6, subclassId: "draconic", options: { values: { [typeId]: "force" } } }
    ] } });
    if (getCharacterClassControlValue("sorcerer", typeId) !== "force") throw new Error("暫缺的元素親和選項不可遺失");
    if (document.getElementById("tabletop-overview-rule-summary").textContent.includes("力場")) throw new Error("無效選項不應提供抗性");
    TabletopMode.setPanel("spells");
    if (document.getElementById("tabletop-spell-rule-summary").textContent.includes("元素親和")) throw new Error("無效選項不應提供傷害加值");
    setup("fighter", { race: "goliath", "goliath-ancestry": "storm" });
    const storm = () => document.getElementById("tabletop-overview-rule-summary").textContent.includes("轟雷掣電");
    const boxes = document.querySelectorAll('#goliath-giant-ancestry-uses input[type="checkbox"]');
    results.storm = [storm()];
    for (const box of boxes) TabletopResources.setCanonicalCheckbox(box, true);
    // 表單變更透過 scheduleRender 在下一幀更新總覽。
    await new Promise(resolve => requestAnimationFrame(resolve));
    results.storm.push(storm());
    TabletopResources.setCanonicalCheckbox(boxes[0], false);
    await new Promise(resolve => requestAnimationFrame(resolve));
    results.storm.push(storm());
    setup("wizard", { mainHand: "萬法帽", __inventory: { version: 1,
      items: [{ uid: "hat", quantity: 1, attuned: true, magic: { id: "hat-of-many-spells" } }] } });
    TabletopMode.setPanel("spells");
    results.hat = [1, 0, 1].map(left => {
      Inventory.setCharges("hat", "unknown-spell", left);
      TabletopMode.refresh();
      const text = document.getElementById("tabletop-spell-rule-summary").textContent;
      return [text.includes("伸手入帽"), text.includes("未知的法師法術")];
    });
    return results;
  });
  assert.deepEqual(checks, {
    retaliation: true, rage: [false, true, false], bard: [false, true, false], druid: [false, true, false],
    monk: [false, true, false], lowInspirationCap: false,
    storm: [true, false, true], hat: [[true, true], [true, false], [true, true]]
  }, JSON.stringify(checks));

  await page.evaluate(() => {
    applyStateObject({ class: "warlock", level: "3", cha: "16", "eldritch-invocation-0-1": true,
      mainHand: "長劍", __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1 }] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
  });
  assert.doesNotMatch(await page.locator("#tabletop-weapon-rule-summary").textContent(), /刃之魔契/u);
  await page.locator("#tabletop-weapon-summary [data-weapon-switch]").first().click();
  const dialog = page.getByRole("dialog", { name: "更換武器" });
  assert.match(await dialog.innerText(), /刃之魔契：聯結武器可用魅力/u);
  assert.equal(await dialog.locator(".tabletop-weapon-switch__pact input").first().getAttribute("aria-describedby"), "tabletop-weapon-switch-pact-note");
  await dialog.getByRole("button", { name: "完成" }).click();
}

async function verifyClassTabletopUpdates(page) {
  await verifyContextualHints(page);
  const setCharacter = async (name, level) => {
    await page.evaluate(({name, level}) => {
      SpellManagement.withRestoreBatch(() => {
        document.getElementById("class").value = name;
        document.getElementById("level").value = String(level);
        document.getElementById("wis").value = "18";
        document.getElementById("class").dispatchEvent(new Event("change", {bubbles:true}));
      });
      TabletopMode.applyState({});
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, {name, level});
  };
  const choose = async (mode, key) => {
    await page.click(`#tabletop-action-tab-${mode}`);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="${key}"]`));
  };
  await page.evaluate(() => applyStateObject({ class: "wizard", level: "5", race: "human", background: "sage",
    "spellcasting-ability": "int", int: "16", __spellManagement: { version: 2, manual: false, entries: [] } }));
  await setCharacter("wizard", 5);
  assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("movement").some(option => option.key === "flying")), false);
  assert.equal(await page.evaluate(() => SpellManagement.addPlayerSpell("fly", { spellClass: "wizard" })), true, "movement fixture prepares through the shared API");
  assert.equal(await page.evaluate(() => TabletopSpells.isSpellCurrentlySelected("fly")), true);
  assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("movement").some(option => option.key === "flying")), true);
  await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("basic"); });
  await page.selectOption("#class", "fighter");
  assert.equal(await page.evaluate(() => TabletopSpells.isSpellCurrentlySelected("fly")), false, "running spells ignore another class's remembered preparation");
  assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("movement").some(option => option.key === "flying")), false, "movement only reads the active preparation");
  await page.selectOption("#class", "wizard");
  assert.equal(await page.evaluate(() => TabletopSpells.isSpellCurrentlySelected("fly")), true, "returning to the class restores its prepared spell");
  assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("movement").some(option => option.key === "flying")), true, "restored preparation updates movement actions");
  assert.equal(await page.evaluate(() => SpellManagement.removePlayerSpell("fly")), true);
  assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("movement").some(option => option.key === "flying")), false, "removing through the shared API invalidates movement actions");
  await setCharacter("druid", 8);
  await page.evaluate(() => {
    const run = (op, data) => TabletopMode.commitDruidOperation(op, data, TabletopMode.getDruidContext().token);
    if (!run("known", {keys:["owl", "giant_octopus"]}).ok) throw new Error("known forms");
    for (const key of ["owl", "giant_octopus"]) {
      if (!run("shape", {key}).ok) throw new Error(`shape ${key}`);
      if (!ActionPanel.getTabletopOptions("movement").some(option => option.key === "flying")) throw new Error(`movement ${key}`);
      run("end");
    }
  });
  await setCharacter("barbarian", 7);
  await choose("bonus", "dynamic-bonus-barbarian-3te1cj");
  const rageText = await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText();
  assert.equal(rageText.match(/本能飛撲/g)?.length, 1);
  assert.match(rageText, /本能飛撲：.*移動.*一半/u);
  assert.equal(await page.locator('[data-action-option-key*="1iw4zkg"]').count(), 0);
  await setCharacter("cleric", 6);
  await choose("action", "dynamic-action-cleric-1c18bru");
  assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /1d8 \+ 4/);
  assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /體質豁免（DC 15）/);
  assert.doesNotMatch(await page.locator("#tabletop-weapon-rule-summary").textContent(), /神佑醫者/u);
  await page.evaluate(() => TabletopMode.setPanel("overview"));
  assert.doesNotMatch(await page.locator("#tabletop-overview-rule-summary").textContent(), /神佑醫者/u);
  await page.evaluate(() => TabletopMode.setPanel("spells"));
  assert.match(await page.locator("#tabletop-spell-rule-summary").textContent(), /神佑醫者：消耗法術位/u);
  await setCharacter("ranger", 7);
  await page.evaluate(() => {
    for (const id of ["ranger-hunters-prey-colossus-slayer", "ranger-hunters-prey-horde-breaker", "ranger-defensive-tactics-multiattack-defense"]) {
      const input = document.getElementById(id); input.checked = true; input.dispatchEvent(new Event("change", {bubbles:true}));
    }
  });
  assert.equal(await page.locator("#ranger-hunters-prey-colossus-slayer").isChecked(), false);
  assert.equal(await page.evaluate(() => collectStateObject()["ranger-hunters-prey-horde-breaker"]), true);
  await choose("action", "dynamic-action-ranger-vdr4tc");
  const prey = await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText();
  assert.match(prey, /破陣者：/); assert.doesNotMatch(prey, /斬殺者：/);
  const preyHint = await page.locator("#tabletop-weapon-rule-summary").textContent();
  assert.match(preyHint, /破陣者：自己的回合限 1 次/u);
  assert.doesNotMatch(preyHint, /斬殺者/u);
  await choose("action", "dynamic-action-ranger-p55ifk");
  const tactics = await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText();
  assert.match(tactics, /多重防禦：.*命中你時.*本回合.*劣勢/u);
  assert.doesNotMatch(tactics, /衝出重圍/u);
  await page.evaluate(() => TabletopMode.setPanel("overview"));
  await page.waitForFunction(() => document.getElementById("tabletop-overview-rule-summary").textContent.includes("多重防禦"));
  assert.match(await page.locator("#tabletop-overview-rule-summary").innerText(), /越野：攀爬和游泳跟走路一樣快/);
  assert.match(await page.locator("#tabletop-overview-rule-summary").innerText(), /多重防禦：有生物打中你後/);
  assert.doesNotMatch(await page.locator("#tabletop-overview-rule-summary").innerText(), /新的移動方式|衝出重圍/);
  for (const name of ["cleric", "druid", "paladin", "ranger", "warlock", "sorcerer"]) {
    await setCharacter(name, 7);
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.locator(".tabletop-class-choice-alert").first().waitFor({state:"visible"});
  }
  await setCharacter("sorcerer", 5);
  await page.waitForFunction(() => document.getElementById("tabletop-metamagic-section").parentElement.id === "tabletop-actions-metamagic-mount");
  await page.evaluate(() => TabletopMode.setPanel("spells"));
  assert.equal(await page.locator("#tabletop-spells-metamagic-mount #tabletop-metamagic-section").count(), 1);
  await setCharacter("bard", 5);
  await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("bard-inspiration", 1, 4));
  await choose("bonus", "dynamic-bonus-class-r7asqs");
  const restoreInspiration = page.getByRole("button", { name: "用法術位換激勵（激勵之源）", exact: true });
  await restoreInspiration.click();
  await page.getByRole("button", {name:"取消", exact:true}).click();
  assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("bard-inspiration")), 1);
  await restoreInspiration.click();
  const dialogSelect = page.locator(".app-dialog select");
  await dialogSelect.selectOption({index:1});
  const slotId = await dialogSelect.evaluate(select => TabletopMode.getActionSpellSlotChoices(1)[select.selectedIndex].id);
  await page.getByRole("button", {name:"換 1 次激勵", exact:true}).click();
  await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("bard-inspiration") === 0);
  assert.equal(await page.locator(`#${slotId}`).isChecked(), true);
  const superiorInspiration = page.getByRole("button", { name: "補至 2 次（卓越激勵）", exact: true });
  assert.equal(await superiorInspiration.count(), 0, "卓越激勵 18 級才有");
  // 11–20 級：激勵骰 15 級 d12；18 級卓越激勵恢復到 2 次（已有 2 次以上時不能按）。
  await setCharacter("bard", 15);
  await choose("bonus", "dynamic-bonus-class-r7asqs");
  assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /目前為 d12/);
  await setCharacter("bard", 18);
  await page.evaluate(() => {
    const cha = document.getElementById("cha"); cha.value = "18"; cha.dispatchEvent(new Event("input", {bubbles:true}));
    TabletopMode.setBuiltInResourceSpent("bard-inspiration", 4, 4);
  });
  await choose("bonus", "dynamic-bonus-class-r7asqs");
  assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /卓越激勵[\s\S]*擲先攻時/u, "卓越激勵接在吟遊詩人激勵說明");
  await superiorInspiration.click();
  await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("bard-inspiration") === 2);
  assert.equal(await superiorInspiration.isDisabled(), true, "剩 2 次時不能再按");
  // 神聖火花：7 級 2d8、13 級 3d8、18 級 4d8。
  for (const [level, dice] of [[7, "2d8"], [12, "2d8"], [13, "3d8"], [18, "4d8"]]) {
    await setCharacter("cleric", level);
    await choose("action", "dynamic-action-cleric-1c18bru");
    assert.ok((await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText()).includes(`${dice} + 4`), `神聖火花 ${level} 級 ${dice}`);
  }
  await setCharacter("monk", 6);
  const monkBonus = page.locator("#tabletop-action-panel-bonus .tabletop-action-resource-use");
  await choose("bonus", "dynamic-bonus-monk-curated-wholeness-of-body");
  await monkBonus.click();
  await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["incapacitated"] }));
  await page.getByRole("button", {name:"使用能力", exact:true}).last().click();
  assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("monk-wholeness")), 0);
  assert.ok(await monkBonus.isDisabled(), "失能時不能使用運功療傷");
  await choose("bonus", "dynamic-bonus-monk-curated-focused-aim");
  assert.ok(await monkBonus.isDisabled(), "失能時不能使用聚氣凝神");
  await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("monk-focus-points", 4, 6));
  await choose("action", "dynamic-action-monk-curated-uncanny-metabolism");
  assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /1d8 \+ 6/);
  const metabolism = page.locator("#tabletop-action-panel-action .tabletop-action-resource-use");
  assert.ok(await metabolism.isEnabled(), "調息歸元不需要附贈動作");
  const confirmMetabolism = page.getByRole("button", {name:"使用能力", exact:true}).last();
  const monkSpent = () => page.evaluate(() => ["monk-focus-points", "monk-uncanny-metabolism"]
    .map(key => TabletopMode.getBuiltInResourceSpent(key)));
  await metabolism.click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert.deepEqual(await monkSpent(), [4, 0]);
  await metabolism.click();
  await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("monk-focus-points", 5, 6));
  await confirmMetabolism.click();
  assert.deepEqual(await monkSpent(), [5, 0], "專注點在確認期間改變，不能扣用舊動作");
  await metabolism.click();
  await page.evaluate(() => {
    window.monkEvents = [];
    window.recordMonk = () => window.monkEvents.push(["monk-focus-points", "monk-uncanny-metabolism"]
      .map(key => TabletopMode.getBuiltInResourceSpent(key)));
    window.addEventListener("tabletopstatechange", window.recordMonk);
  });
  await confirmMetabolism.click();
  assert.deepEqual(await page.evaluate(() => {
    window.removeEventListener("tabletopstatechange", window.recordMonk);
    return window.monkEvents;
  }), [[0, 1]], "調息歸元只發布一次完整的扣用與回補");
  // 資源事件先送出，行動面板在下一幀重繪。
  await metabolism.and(page.locator(":disabled")).waitFor();
  await page.evaluate(() => TabletopMode.applyState({}));
  await choose("action", "dynamic-action-monk-curated-stunning-strike");
  assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /體質豁免（DC 15）/);
  await page.evaluate(() => {
    DiceRoller.setEnabled(true);
  });
  await page.evaluate(() => {
    const wis = document.getElementById("wis"); wis.value = "1"; wis.dispatchEvent(new Event("input", {bubbles:true})); wis.dispatchEvent(new Event("change", {bubbles:true}));
  });
  await page.evaluate(() => { document.getElementById("hp-display").value = "80"; document.getElementById("hp").value = "1"; });
  await choose("bonus", "dynamic-bonus-monk-curated-wholeness-of-body");
  await page.locator("#tabletop-action-panel-bonus .tabletop-action-resource-use").click();
  await page.getByRole("button", {name:"使用能力", exact:true}).last().click();
  await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("monk-wholeness") === 1);
  await page.waitForFunction(() => document.querySelector("#dice-roller-stage")?.textContent.includes("運功療傷"));
  // 感知調整值 −5 時 1d8−5 可能 ≤ 0，運功療傷的恢復量仍至少為 1。
  const wholenessTotal = Number(await page.locator("#dice-roller-total-value").innerText());
  assert.ok(wholenessTotal >= 1, "運功療傷恢復量最少為 1");
  assert.equal(Number(await page.inputValue("#hp")), 1 + wholenessTotal, "運功療傷直接恢復到目前生命值");
  await page.keyboard.press("Escape");

  // 回氣（戰士）：使用後擲 1d10 + 戰士等級，結果直接恢復生命值。
  await setCharacter("fighter", 5);
  await page.evaluate(() => { document.getElementById("hp-display").value = "80"; document.getElementById("hp").value = "1"; });
  await choose("bonus", "dynamic-bonus-fighter-qmmfue");
  await page.locator("#tabletop-action-panel-bonus .tabletop-action-resource-use").click();
  await page.getByRole("button", {name:"使用能力", exact:true}).last().click();
  await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("fighter-second-wind") === 1);
  await page.waitForFunction(() => document.querySelector("#dice-roller-stage")?.textContent.includes("回氣"));
  const secondWindTotal = Number(await page.locator("#dice-roller-total-value").innerText());
  assert.ok(secondWindTotal >= 6 && secondWindTotal <= 15, `回氣擲 1d10+5（${secondWindTotal}）`);
  assert.equal(Number(await page.inputValue("#hp")), 1 + secondWindTotal, "回氣的擲骰結果恢復到目前生命值");
  await page.keyboard.press("Escape");

  // 高等神聖干預（牧師 20 級）：消耗神聖干預，擲 2d4 記成要等待的長休次數。
  await setCharacter("cleric", 19);
  await choose("action", "dynamic-action-cleric-curated-divine-intervention");
  assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-resource-use").innerText(), "選擇牧師法術");
  assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-secondary-use").count(), 0);
  await setCharacter("cleric", 20);
  const oldFavorite = "official:action:dynamic-action-cleric-curated-greater-divine-intervention";
  const intervention = "official:action:dynamic-action-cleric-curated-divine-intervention";
  for (const keys of [[oldFavorite], [oldFavorite, intervention]]) {
    await page.evaluate(keys => TabletopMode.setTabletopFavorites(keys), keys);
    await page.click("#tabletop-action-tab-favorites");
    const buttons = page.locator("#tabletop-action-panel-favorites [data-action-option-key]");
    await buttons.first().waitFor();
    assert.equal(await buttons.count(), 1);
    assert.equal(await buttons.first().getAttribute("data-action-option-key"), intervention);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().favorites), keys);
  }
  await page.evaluate(() => TabletopMode.setTabletopFavorites([]));
  await choose("action", "dynamic-action-cleric-curated-divine-intervention");
  assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-resource-use").innerText(), "選擇牧師法術");
  await page.locator("#tabletop-action-panel-action .tabletop-action-secondary-use", { hasText: "施放祈願術" }).click();
  await page.locator(".app-dialog__surface:visible").getByRole("button", { name: "施放祈願術", exact: true }).click();
  await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("cleric-divine-intervention") === 1);
  const lockout = await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("cleric-greater-divine-intervention"));
  assert.ok(lockout >= 2 && lockout <= 8, `高等神聖干預的等待次數為 2d4（${lockout}）`);
  await page.keyboard.press("Escape");

  for (const level of [6, 7, 20]) {
    await setCharacter("sorcerer", level);
    const [before, active, after] = await page.evaluate(() => {
      const hints = () => TabletopMode.getClassHintEntries("spells").filter(item => item.label === "天生術法").map(item => item.detail);
      const before = hints();
      TabletopMode.startState("sorcerer-innate-sorcery");
      const active = hints();
      TabletopMode.endState("sorcerer-innate-sorcery");
      return [before, active, hints()];
    });
    assert.deepEqual([before, active.length, after], [[], 1, []]);
    assert.match(active[0], /DC \+1（已計算）/u);
    assert.equal(active[0].includes("2 個超魔法"), level >= 7);
    assert.equal(active[0].includes("免除"), level >= 20);
  }
  await setCharacter("warlock", 14);
  assert.deepEqual(await page.evaluate(() => {
    const available = () => ["weapons", "spells"].map(panel => TabletopMode.getClassHintEntries(panel).some(item => item.label === "打入地獄"));
    const before = available();
    TabletopMode.setBuiltInResourceSpent("warlock-hurl-through-hell", 1, 1);
    return [before, available()];
  }), [[true, true], [false, false]], "Hurl Through Hell requires an available use");

  // 天生術法用完後才可改扣術法點，若確認期間恢復次數，舊確認不得改扣另一種資源。
  for (const level of [6, 7]) {
    await setCharacter("sorcerer", level);
    const result = await page.evaluate(() => {
      const id = "sorcerer-innate-sorcery";
      const points = "sorcerer-sorcery-points";
      const start = () => TabletopMode.getStateStartDetails(id);
      const original = start().resource.key;
      TabletopMode.setBuiltInResourceSpent(id, 2, 2);
      const alternate = start();
      if (!alternate.ok) return [original, false];
      TabletopMode.setBuiltInResourceSpent(id, 1, 2);
      const stale = TabletopMode.startState(id, { token: alternate.token });
      const unchanged = TabletopMode.getBuiltInResourceSpent(id);
      TabletopMode.setBuiltInResourceSpent(id, 2, 2);
      const used = TabletopMode.startState(id, { token: start().token });
      const spent = TabletopMode.getBuiltInResourceSpent(points);
      TabletopMode.endState(id);
      return [original, alternate.resource.key, alternate.resource.cost, stale.ok, unchanged, used.ok, spent];
    });
    assert.deepEqual(result, level === 6 ? ["sorcerer-innate-sorcery", false]
      : ["sorcerer-innate-sorcery", "sorcerer-sorcery-points", 2, false, 1, true, 2]);
  }

}

async function verifyRogueActions(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(String(error)));
  const setup = (level, extra = {}) => page.evaluate(({ level, extra }) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "rogue", level: String(level), subclass: "thief", race: "human", background: "soldier",
      str: "11", dex: "17", hp: "24", con: "14", mainHand: "匕首", "weapon-attack-automation": true,
      "prof-巧手": true, "prof-隱匿": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
      __multiclass: { enabled: false, classes: [] }, ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    DiceRoller.setEnabled(true);
  }, { level, extra });
  const choose = async (mode, key) => {
    await page.locator("#tabletop-action-tab-" + mode).click();
    const panel = page.locator("#tabletop-action-panel-" + mode);
    const option = panel.locator('[data-action-option-key="dynamic-' + mode + '-' + key + '"]');
    await expandAction(option);
    return panel.locator(".tabletop-action-description:visible");
  };
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const speed = page.locator("#tabletop-speed");
  const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
  const ready = () => page.evaluate(() => TabletopMode.getSteadyAim()?.ready ?? null);
  const hp = () => page.evaluate(() => TabletopMode.getLifeStatus().currentHp);
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await setup(2);
    assert.doesNotMatch(await speed.textContent(), /攀爬/u);
    const hide = await choose("bonus", "class-1vms7ce");
    await hide.getByRole("button", { name: "躲藏" }).click();
    assert.match(await dialog.innerText(), /達到 15/u);
    await page.evaluate(() => { window.realRandom = crypto.getRandomValues; crypto.getRandomValues = values => values.fill(14); });
    await decide("D20檢定");
    await page.evaluate(() => { crypto.getRandomValues = window.realRandom; });
    assert.equal((await history())[0].expression, "1d20+5");
    await decide("不躲了");
    await setup(7);
    assert.match(await speed.textContent(), /攀爬 30/u);
    const jump = await choose("movement", "rogue-curated-second-story-work");
    assert.match(await jump.innerText(), /力量跳遠 11／5 呎，跳高 3／1 呎.*敏捷跳遠 17／8 呎，跳高 6／3 呎/su);
    const fast = await choose("bonus", "rogue-curated-fast-hands");
    await fast.getByRole("button", { name: "開鎖或解除陷阱" }).click();
    await decide("優勢");
    assert.equal((await history())[0].expression, "2d20 取高+6");
    await fast.getByRole("button", { name: "扒竊" }).click();
    await decide("D20檢定");
    assert.equal((await history())[0].expression, "1d20+6");
    const aim = await choose("bonus", "rogue-curated-steady-aim");
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("hunters-mark"));
    await aim.locator(".tabletop-action-resource-use").click();
    await decide("取消");
    assert.equal(await ready(), null);
    await aim.locator(".tabletop-action-resource-use").click();
    await decide("啟動穩定瞄準");
    assert.equal(await ready(), true);
    assert.match(await speed.textContent(), /^0 呎$/u);
    await page.locator("#tabletop-action-tab-action").click();
    const attack = page.locator('#tabletop-weapon-summary [data-weapon-resolution="main"]').first();
    await attack.click();
    await decide("關閉訊息");
    assert.equal(await ready(), true);
    await attack.click();
    await decide("優勢");
    assert.equal(await dialog.getByRole("checkbox", { name: /^獵人印記/u }).isChecked(), false, "穩定瞄準不代表攻擊標記目標");
    await decide("未命中");
    await missedNotice(page);
    assert.equal((await history())[0].expression, "2d20 取高+6");
    assert.equal(await ready(), false);
    assert.equal(await speed.textContent(), "0 呎");
    await attack.click();
    await decide("未命中");
    await missedNotice(page);
    assert.equal((await history())[0].expression, "1d20+6");
    await page.evaluate(() => TabletopMode.endState("rogue-steady-aim"));
    assert.match(await speed.textContent(), /攀爬 30/u);
    const dodge = await choose("reaction", "class-5f9k5x");
    const useDodge = dodge.getByRole("button", { name: "使用直覺閃避" });
    await useDodge.click();
    await dialog.getByLabel("減半前的傷害").fill("9");
    await decide("計算傷害");
    assert.equal(await dialog.getByLabel("實際承受的傷害").inputValue(), "4");
    await decide("取消");
    assert.equal(await hp(), 24);
    await useDodge.click();
    await dialog.getByLabel("減半前的傷害").fill("9");
    await decide("計算傷害");
    await decide("套用傷害");
    assert.equal(await hp(), 20);
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["stunned"] }));
    await dodge.locator(".tabletop-action-resource-use:disabled").waitFor();
    assert.equal(await useDodge.isDisabled(), true);
    assert.equal(await page.evaluate(() => TabletopMode.getClassHintEntries("skills").some(entry => entry.label === "反射閃避")), false);
    await setup(7, { "prof-巧手": false });
    assert.deepEqual(await page.evaluate(() => TabletopMode.getRogueSkillCheck("巧手", true)), {
      bonus: 6, penalty: 0, advantages: [], disadvantages: [], notes: [], optionalMinimum: { label: "可靠才能", minimum: 10 }
    });
    assert.equal(await page.evaluate(() => TabletopMode.getRogueSkillCheck("巧手", false).bonus), 3);
    await page.evaluate(() => TabletopMode.applyState({ exhaustionLevel: 1 }));
    assert.equal(await page.evaluate(() => TabletopMode.getRogueSkillCheck("巧手", true).bonus), 4);
    const initiative = page.locator("#tabletop-initiative button");
    await setup(16);
    await page.locator("#tabletop-tab-overview").click();
    await initiative.click();
    await page.locator("#app-toast").getByText(/先攻：/u).waitFor();
    assert.doesNotMatch(await page.locator("#app-toast").innerText(), /眼明手快/u);
    await setup(17);
    await page.locator("#tabletop-tab-overview").click();
    await initiative.click();
    const first = (await history())[0].total;
    const reminder = page.locator("#app-toast").getByText(/眼明手快/u);
    await reminder.waitFor();
    assert.ok((await reminder.innerText()).includes("眼明手快・第一輪可行動兩回合，先攻 " + first + " 與 " + (first - 10) + "。"));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyRangerActions(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const veil = "ranger-natures-veil";
  const defense = "ranger-superior-hunters-defense";
  const setup = (level, extra = {}) => page.evaluate(({ level, extra }) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "ranger", subclass: "hunter", level: String(level), wis: "18", dex: "16",
      hp: "24", "hp-display": "24", "auto-calculate-key-stats-toggle": false,
      race: "human", background: "soldier", ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
  }, { level, extra });
  const choose = async (mode, id) => {
    await page.locator("#tabletop-action-tab-" + mode).click();
    const panel = page.locator("#tabletop-action-panel-" + mode);
    await expandAction(panel.locator(`[data-action-option-key="dynamic-${mode}-ranger-curated-${id}"]`));
    return panel.locator(".tabletop-action-resource-use");
  };
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const hp = () => page.evaluate(() => [TabletopMode.getBuiltInResourceSpent("ranger-tireless"), TabletopMode.getLifeStatus().temporaryHp]);
  const states = () => page.evaluate(([veil, defense]) => [TabletopMode.getBuiltInResourceSpent(veil),
    TabletopMode.isStateActive(veil), TabletopMode.isStateActive(defense)], [veil, defense]);
  const rest = kind => page.evaluate(async kind => {
    const { token } = TabletopMode.getRestContext({ kind, includeCraftedExpiration: true });
    const result = await TabletopMode.commitRest(kind, {}, token);
    if (!result.ok) throw Error(result.message || result.reason);
  }, kind);
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await setup(10);
    const tireless = await choose("action", "tireless");
    const begin = async () => { await tireless.click(); await decide("使用能力"); };
    await page.evaluate(() => DiceRoller.setEnabled(true));
    await begin();
    await page.waitForFunction(() => document.querySelector("#dice-roller-stage")?.textContent.includes("不知疲倦"));
    const total = Number(await page.locator("#dice-roller-total-value").innerText());
    assert.ok(total >= 5 && total <= 12, `不知疲倦擲 1d8+4（${total}）`);
    assert.deepEqual(await hp(), [1, total]);
    await page.locator("#dice-roller-close").click();
    await begin();
    await decide(`保留原有 ${total} 點`);
    assert.deepEqual(await hp(), [2, total], "自動擲骰後保留原有臨時 HP，仍已使用能力");

    await page.evaluate(() => { DiceRoller.setEnabled(false); TabletopMode.applyState({ temporaryHp: 8 }); });
    const input = dialog.getByLabel("手動擲骰總值");
    const manual = async amount => {
      await begin();
      await input.fill(String(amount));
      await decide("確定");
    };
    await begin();
    await input.waitFor();
    await decide("取消");
    assert.deepEqual(await hp(), [0, 8], "取消手擲不扣次數");
    const emphasized = async () => {
      await dialog.getByRole("button", { name: /^改用新得/u }).waitFor();
      return dialog.locator(".app-dialog__button--primary").allInnerTexts();
    };
    await manual(12);
    assert.deepEqual(await emphasized(), ["改用新得 12 點"]);
    await decide("保留原有 8 點");
    assert.deepEqual(await hp(), [1, 8], "可保留較少的原有臨時 HP");
    await manual(5);
    assert.deepEqual(await emphasized(), ["保留原有 8 點"], "強調點數較高的一邊");
    await decide("改用新得 5 點");
    assert.deepEqual(await hp(), [2, 5], "可改用較少的新臨時 HP");
    await manual(5);
    assert.deepEqual(await emphasized(), [], "一樣多時兩邊都不強調");
    await decide("改用新得 5 點");
    assert.deepEqual(await hp(), [3, 5], "等值也能選擇來源，點數不疊加");
    await begin();
    await input.fill("7");
    await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["stunned"] }));
    await decide("確定");
    assert.deepEqual(await hp(), [3, 5], "在手擲期間失能，無法使用魔法動作");
    assert.ok(await tireless.isDisabled());

    await setup(15, { wis: "8", exhaustionLevel: 2, concentrationSpellId: "hunters-mark" });
    await choose("action", "tireless");
    await begin();
    assert.deepEqual(await input.evaluate(el => [el.min, el.max]), ["1", "7"], "1d8−1 至少 1 點");
    await input.fill("1");
    await decide("確定");
    await decide("完成");
    assert.deepEqual(await hp(), [1, 1]);
    assert.ok(await tireless.isDisabled(), "負感知調整值仍有 1 次");
    const hide = await choose("bonus", "natures-veil");
    await hide.click();
    await decide("取消");
    assert.deepEqual(await states(), [0, false, false]);
    await hide.click();
    await decide("啟動自然帷幕");
    assert.deepEqual(await states(), [1, true, false]);
    assert.equal(await page.evaluate(id => TabletopMode.startState(id).ok, veil), false, "自然帷幕用完不得重新啟動");
    assert.match(await page.locator("#tabletop-weapon-rule-summary").textContent(), /自然帷幕.*看不見你/u);
    const react = await choose("reaction", "superior-hunters-defense");
    await react.click();
    assert.match(await dialog.innerText(), /用反應讓這次傷害減半/u);
    await dialog.getByLabel("傷害類型").selectOption("fire");
    await dialog.getByLabel("減半前的傷害").fill("1");
    await decide("計算傷害");
    await decide("套用傷害");
    assert.deepEqual(await states(), [1, true, true]);
    await page.evaluate(() => {
      TabletopMode.applyState(TabletopMode.collectState());
      TabletopMode.setPanel("overview");
    });
    const tag = page.locator('#tabletop-active-conditions [data-condition-key="invisible"]');
    await tag.waitFor();
    const overview = page.locator("#tabletop-state-overview");
    assert.match(await overview.locator(`[data-tabletop-state="${veil}"]`).innerText(), /下個回合結束/u);
    assert.match(await overview.locator(`[data-tabletop-state="${defense}"]`).innerText(), /同類型[\s\S]*目前行動的生物回合結束時[\s\S]*火焰：傷害減半/u);
    assert.match(await page.locator("#tabletop-initiative").innerText(), /優勢/);
    assert.deepEqual(await page.evaluate(() => [TabletopMode.getConcentrationSpellId(), TabletopMode.collectState().activeConditions,
      TabletopMode.getLifeStatus().currentHp]), ["hunters-mark", [], 24], "兩能力均不打斷印記、不覆寫手動隱形，1 點傷害減半後不扣 HP");
    await rest("shortRest");
    assert.deepEqual(await states(), [1, false, false]);
    await tag.waitFor({ state: "detached" });
    assert.deepEqual(await hp(), [1, 1]);
    assert.equal(await page.evaluate(() => TabletopMode.collectState().exhaustionLevel), 1);
    await rest("longRest");
    assert.deepEqual(await hp(), [0, 0]);
    assert.deepEqual(await states(), [0, false, false]);
    assert.deepEqual(await page.evaluate(([veil, defense]) => {
      TabletopMode.applyState({ activeConditions: ["invisible"] });
      TabletopMode.startState(veil);
      TabletopMode.endState(veil);
      const manual = TabletopMode.collectState().activeConditions;
      TabletopMode.applyState({ activeConditions: ["stunned"] });
      return [manual, TabletopMode.startState(veil).ok, TabletopMode.startState(defense, { choices: { [defense]: "fire" } }).ok];
    }, [veil, defense]), [["invisible"], false, false], "手動隱形獨立保留，失能時不能用附贈動作或反應");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyManualWeaponVisibility(page, url) {
  await gotoWorkspaceSheet(page, url);
  await page.waitForFunction(() => !!window.TabletopMode);
  const secondary = page.locator('#tabletop-weapon-summary section[aria-label="副手武器攻擊"], #tabletop-weapon-summary section[aria-label="主手2武器攻擊"]');
  for (const equipment of [
    { mainHand: "", offHand: "", offHandAsMain: false },
    { mainHand: "長劍", offHand: "盾牌", offHandAsMain: false },
    { mainHand: "巨劍", offHand: "", offHandAsMain: false },
    { mainHand: "", offHand: "", offHandAsMain: true },
    { mainHand: "長劍", offHand: "標槍", offHandAsMain: true, main2Shield: true }
  ]) {
    await page.evaluate(equipment => {
      for (const hand of ["main", "off"]) {
        for (const suffix of ["name", "hit", "dmg", "note"]) {
          document.getElementById(`atk-${hand}-${suffix}`).value = "";
        }
      }
      document.getElementById("weapon-attack-automation").checked = true;
      applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "1", main2Shield: false, ...equipment, "weapon-attack-automation": true });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, equipment);
    await page.click("#tabletop-action-tab-action");
    await page.waitForFunction(expected => document.querySelectorAll('#tabletop-weapon-summary .tabletop-weapon-attack-card').length === expected,
      equipment.offHandAsMain && equipment.offHand ? 2 : equipment.mainHand ? 1 : 0, { timeout: 5000 });
    assert.equal(await page.textContent("#atk-off-title-text"), equipment.offHandAsMain ? "主手攻擊2" : "副手攻擊");
    await page.evaluate(() => {
      const toggle = document.getElementById("weapon-attack-automation");
      toggle.checked = false;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (const suffix of ["name", "hit", "dmg", "note"]) {
      await page.evaluate(suffix => {
        for (const field of ["name", "hit", "dmg", "note"]) {
          const input = document.getElementById(`atk-off-${field}`);
          input.value = field === suffix ? "手填測試" : "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }, suffix);
      await secondary.getByText("手填測試", { exact: true }).waitFor({ state: "visible" });
      assert.match(await secondary.innerText(), /手填測試/);
    }
    await page.evaluate(() => {
      const note = document.getElementById("atk-off-note");
      note.value = "   ";
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await secondary.waitFor({ state: "detached" });
  }
  // 武器名稱開啟更換武器視窗（複製裝備頁的下拉，選擇後寫回 #mainHand），不再擲骰。
  await page.evaluate(() => {
    document.getElementById("weapon-attack-automation").checked = true;
    applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "1", str: "16", mainHand: "長劍", offHand: "", offHandAsMain: false, main2Shield: false, "weapon-attack-automation": true });
    Inventory.add([{ itemId: "巨劍" }]);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
  });
  const mainName = page.locator('#tabletop-weapon-summary section[aria-label="主手武器攻擊"] [data-weapon-switch]');
  await page.waitForFunction(() => document.querySelector('#tabletop-weapon-summary section[aria-label="主手武器攻擊"] [data-weapon-switch]')?.textContent === "長劍", null, { timeout: 5000 });
  await mainName.click();
  const switchDialog = page.getByRole("dialog", { name: "更換武器", exact: true });
  const [mainSelect, offSelect] = [switchDialog.locator(".tabletop-weapon-switch__select").nth(0), switchDialog.locator(".tabletop-weapon-switch__select").nth(1)];
  assert.deepEqual([await mainSelect.inputValue(), await offSelect.isDisabled()], ["長劍", false]);
  assert.equal(await page.evaluate(() => document.querySelectorAll(".app-dialog").length), 1, "the weapon name no longer rolls; it opens one dialog");
  await mainSelect.selectOption("巨劍");
  assert.deepEqual([await page.inputValue("#mainHand"), await offSelect.isDisabled()], ["巨劍", true], "the dialog writes back to the equipment select; two-handed weapons occupy the off hand");
  await switchDialog.getByRole("button", { name: "完成", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#tabletop-weapon-summary section[aria-label="主手武器攻擊"] [data-weapon-switch]')?.textContent === "巨劍", null, { timeout: 3000 });
  await page.waitForFunction(() => document.activeElement?.matches?.("#tabletop-weapon-summary [data-weapon-switch]"), null, { timeout: 2000 });
  // 卸下主手後沒有武器卡，改由「選擇武器」開啟同一個視窗。
  await mainName.click();
  await mainSelect.selectOption("");
  await switchDialog.getByRole("button", { name: "完成", exact: true }).click();
  const chooseWeapon = page.locator("#tabletop-weapon-summary").getByRole("button", { name: "選擇武器", exact: true });
  await chooseWeapon.waitFor({ timeout: 3000 });
  assert.equal(await page.inputValue("#mainHand"), "");
  await chooseWeapon.click();
  await switchDialog.waitFor();
  await page.keyboard.press("Escape");
  await switchDialog.waitFor({ state: "detached" });
  console.log("Manual secondary weapons: empty equipment, shield, two-handed, main2, partial fields and clearing passed.");
}

// 一般結算與有精通的單一武器結算在寬畫面靠右，手機上每個結算操作各占滿一列。
async function checkResolutionButton(button) {
  const { box, row, width, rem, usesStyle, fits } = await button.evaluate(element => {
    const container = element.closest(".tabletop-action-resource-control, .tabletop-weapon-footer");
    return {
      box: element.getBoundingClientRect().toJSON(), row: container.getBoundingClientRect().toJSON(),
      width: innerWidth, rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      usesStyle: element.classList.contains("tabletop-action-resource-use"),
      fits: element.scrollWidth <= element.clientWidth + 1 && container.scrollWidth <= container.clientWidth + 1
    };
  });
  assert.ok(usesStyle && fits && box.height >= 46, `resolution uses the ability button style and fits at ${width}px`);
  assert.ok(Math.abs(box.width - (width <= 520 ? row.width : 8.25 * rem)) < 1, `resolution width at ${width}px`);
  assert.ok(Math.abs(box.right - row.right) < 1, `resolution aligns right at ${width}px`);
  return box;
}

// 操作列的 DOM 和畫面都照「說明、次要操作、主鍵」排列，包括耗盡與啟動後。
async function checkOperationArea(card, secondaryCount) {
  const area = card.locator(".tabletop-action-resource-control");
  const primary = area.locator(".tabletop-action-main > button.tabletop-action-resource-use");
  await checkResolutionButton(primary);
  const layout = await area.evaluate(node => {
    const main = node.querySelector(".tabletop-action-main");
    const secondary = [...node.querySelectorAll(".tabletop-action-secondary button")];
    const copy = node.parentElement.querySelector(".tabletop-action-description__copy, .feature-choice-card__body");
    const rect = node.getBoundingClientRect();
    return {
      afterCopy: !!copy && rect.top >= copy.getBoundingClientRect().bottom - 1,
      mainLast: node.lastElementChild === main && main.lastElementChild.matches("button.tabletop-action-resource-use")
        && Math.abs(rect.bottom - main.lastElementChild.getBoundingClientRect().bottom) <= 1,
      linked: [...node.querySelectorAll(".tabletop-action-resource-status, .tabletop-action-secondary-status")]
        .every(info => info.parentElement.querySelector("button").getAttribute("aria-describedby")?.split(" ").includes(info.id)),
      secondary: secondary.map(button => button.getBoundingClientRect().toJSON()),
      mainTop: main.getBoundingClientRect().top
    };
  });
  assert.ok(layout.afterCopy && layout.mainLast, "主鍵固定在說明後的操作區右下角");
  assert.ok(layout.linked, "費用與限制關聯到同一個操作");
  assert.equal(layout.secondary.length, secondaryCount);
  for (const rect of layout.secondary) {
    assert.ok(rect.height >= 44 && rect.bottom <= layout.mainTop, "次鍵保留觸控高度且在主操作列上方");
  }
}

// 從每張說明找按鈕，才能抓出完全沒用到共用元件的舊式入口。子職由目前的內容包提供。
async function verifyActionCardLayout(page) {
  await page.setViewportSize({ width: 320, height: 896 });
  const summary = await page.evaluate(() => {
    const modes = ["action", "bonus", "movement", "reaction"];
    const failures = [];
    let cards = 0, areas = 0, characters = 0;
    for (const id of Object.keys(classRules)) {
      const role = { class: id, level: "20", race: "goliath", background: "seeker", hp: "20",
        str: "18", dex: "16", con: "16", int: "16", wis: "16", cha: "18" };
      TabletopMode.setMode("sheet");
      applyStateObject(role);
      const subclasses = Array.from(document.getElementById("subclass").options, item => item.value).filter(Boolean);
      for (const subclass of subclasses.length ? subclasses : [""]) {
        TabletopMode.setMode("sheet");
        applyStateObject({ ...role, subclass });
        TabletopMode.setMode("tabletop");
        TabletopMode.setPanel("actions");
        characters++;
        for (const mode of modes) {
          TabletopActions.setMode(mode, { persist: false });
          const panel = document.getElementById("tabletop-action-panel-" + mode);
          if (panel.hidden) continue;
          panel.querySelector('.tabletop-basic-toggle[aria-expanded="false"]')?.click();
          // 點開卡片會重繪整個面板，逐次重取。只檢查會展開說明的選項。
          const options = () => Array.from(panel.querySelectorAll("[data-action-option-key][aria-expanded]"));
          for (const { dataset } of options()) {
            const key = dataset.actionOptionKey;
            const button = options().find(node => node.dataset.actionOptionKey === key);
            if (!button?.getClientRects().length) continue;
            const fail = reason => failures.push({ id, subclass, mode, key, reason });
            button.click();
            const card = panel.querySelector(".tabletop-action-description");
            if (!card) { fail("沒有說明"); continue; }
            cards++;
            const star = card.querySelector(".tabletop-action-favorite")?.getBoundingClientRect();
            const heading = card.querySelector(".tabletop-action-description__heading").getBoundingClientRect();
            if (!star || star.width < 44 || star.height < 44 || Math.abs(star.right - heading.right) > 1) fail("常用星形位置或尺寸");
            const copy = card.querySelector(".tabletop-action-description__copy").getBoundingClientRect();
            for (const control of card.querySelectorAll("button")) {
              if (control.closest(".tabletop-action-resource-control")) continue;
              if (!control.matches(".tabletop-action-favorite, .tabletop-dice-expression, .spell-version__tab, .spell-readonly-reference")) {
                fail("操作未分類 " + control.className);
              }
            }
            for (const area of card.querySelectorAll(".tabletop-action-resource-control")) {
              areas++;
              const rect = area.getBoundingClientRect();
              const primary = area.querySelector(".tabletop-action-main > .tabletop-action-resource-use");
              const box = primary?.getBoundingClientRect();
              if (!box || rect.top < copy.bottom - 1 || Math.abs(box.bottom - rect.bottom) > 1 || box.height < 46
                || Math.abs(rect.width - box.width) > 1 || area.scrollWidth > area.clientWidth + 1
                || primary.scrollWidth > primary.clientWidth + 1) fail("主鍵未在文末滿寬或內容溢出");
            }
          }
        }
      }
    }
    return { cards, areas, characters, failures };
  });
  assert.deepEqual(summary.failures, []);
  assert.ok(summary.characters && summary.cards && summary.areas, "說明卡檢查不可為空");
  console.log(`320px：${summary.characters} 組角色，${summary.cards} 張說明，${summary.areas} 個操作區。`);
}

// 行動按鈕再按一次收回說明，五個分頁與自訂按鈕一致。執行能力後說明保持展開。
async function verifyActionCardToggle(browser, url) {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    const custom = await page.evaluate(async () => {
      await applyStateObject({ class: "bard", level: "5", cha: "18", race: "human", background: "entertainer" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopMode.setTabletopFavorites(["official:bonus:dynamic-bonus-class-r7asqs", "official:basic:attack"]);
      return "custom:" + TabletopMode.addCustomTabletopAction({ mode: "bonus", label: "測試自訂動作", description: "自訂說明" }).action.id;
    });
    const inspiration = "dynamic-bonus-class-r7asqs";
    for (const [mode, first, second] of [
      ["action", "natural-20", null], ["bonus", inspiration, custom], ["movement", "cover", "climbing"],
      ["reaction", "opportunity-attack", null], ["favorites", "official:bonus:" + inspiration, "official:basic:attack"]
    ]) {
      await page.locator("#tabletop-action-tab-" + mode).click();
      const panel = page.locator("#tabletop-action-panel-" + mode);
      const option = key => panel.locator(`[data-action-option-key="${key}"]`);
      const card = panel.locator(".tabletop-action-description");
      const check = async (key, open) => {
        assert.equal(await option(key).getAttribute("aria-expanded"), String(open), mode + " " + key);
        assert.equal(await option(key).evaluate(node => node.classList.contains("is-selected")), open);
      };
      await check(first, false);
      await option(first).click();
      await check(first, true);
      assert.equal(await card.count(), 1);
      await option(first).click();
      await check(first, false);
      assert.equal(await card.count(), 0, mode + "：再按同一顆收回說明");
      // 鍵盤同樣能展開與收回，焦點留在按鈕上。
      await option(first).focus();
      for (const open of [true, false]) {
        await page.keyboard.press("Enter");
        await check(first, open);
        assert.equal(await option(first).evaluate(node => node === document.activeElement), true, mode + "：焦點留在原按鈕");
      }
      if (second) {
        await option(first).click();
        await option(second).click();
        await check(first, false);
        await check(second, true);
        assert.equal(await card.count(), 1, "點另一顆改看另一份說明");
        await option(second).click();
        assert.equal(await card.count(), 0);
      }
    }
    // 收回後切換分頁不會自己打開。
    await page.locator("#tabletop-action-tab-action").click();
    await page.locator("#tabletop-action-tab-bonus").click();
    const bonus = page.locator("#tabletop-action-panel-bonus");
    assert.equal(await bonus.locator(".tabletop-action-description").count(), 0);
    await bonus.locator(`[data-action-option-key="${inspiration}"]`).click();
    await bonus.locator(".tabletop-action-resource-use").click();
    await page.locator(".app-dialog__surface:visible").getByRole("button", { name: "給予激勵", exact: true }).click();
    await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("bard-inspiration") === 1);
    assert.match(await bonus.locator(".tabletop-action-resource-status").innerText(), /剩 3／4 次/u, "執行後說明保持展開");
    assert.equal(await page.locator(`#tabletop-action-panel-action [data-action-option-key="${inspiration}"]`).count(), 0, "激勵只列在附贈頁");
    assert.deepEqual(errors, []);
    console.log("行動按鈕再按一次收回說明的回歸通過。");
  } finally {
    await page.close();
  }
}

async function verifyOperationArea(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const panel = page.locator("#tabletop-action-panel-bonus");
  const card = panel.locator(".tabletop-action-description");
  const open = async (id, level, key) => {
    await page.evaluate(({ id, level }) => {
      applyStateObject({ class: id, level: String(level), cha: "18", hp: "12", race: "human", background: "soldier" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("bonus");
    }, { id, level });
    await expandAction(panel.locator(`[data-action-option-key="${key}"]`));
  };
  const checkWidths = async count => {
    for (const width of [320, 520, 521, 720]) {
      await page.setViewportSize({ width, height: 844 });
      await checkOperationArea(card, count);
    }
  };
  try {
    await gotoWorkspaceSheet(page, url);
    const secondary = card.locator(".tabletop-action-secondary button");
    for (const [level, count] of [[1, 0], [5, 1], [18, 2]]) {
      await open("bard", level, "dynamic-bonus-class-r7asqs");
      assert.deepEqual(await secondary.allInnerTexts(), ["用法術位換激勵", "補至 2 次"].slice(0, count));
      await checkWidths(count);
    }
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("bard-inspiration", 4, 4));
    await card.locator(".tabletop-action-resource-use:disabled").waitFor();
    assert.equal(await secondary.last().isEnabled(), true, "耗盡仍可恢復，主鍵不由恢復鍵取代");
    assert.equal(await card.locator(".tabletop-action-resource-status").innerText(), "激勵已用完 · 可先用法術位換");
    assert.equal(await card.locator(".tabletop-action-secondary-status").last().innerText(), "擲先攻時使用");
    await checkWidths(2);
    await open("barbarian", 5, "dynamic-bonus-barbarian-3te1cj");
    await checkWidths(0);
    await card.getByRole("button", { name: "進入狂暴", exact: true }).click();
    await page.getByRole("alertdialog", { name: "進入狂暴？" }).getByRole("button", { name: "進入狂暴", exact: true }).click();
    await card.getByRole("button", { name: "結束狂暴", exact: true }).waitFor();
    await checkWidths(0);
    await verifyActionCardLayout(page);
    assert.deepEqual(errors, [], "操作區瀏覽器錯誤");
  } finally {
    await page.close();
  }
}

async function verifyPaladinStates(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const channel = "paladin-channel-divinity";
  const sense = "paladin-divine-sense";
  const nimbus = "paladin-holy-nimbus";
  const setup = (level, extra = {}) => page.evaluate(({ level, extra }) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "paladin", subclass: "devotion", level: String(level), str: "16", cha: "18",
      hp: "20", "hp-display": "20", "auto-calculate-key-stats-toggle": false,
      race: "human", background: "soldier", ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("bonus");
  }, { level, extra });
  const panel = page.locator("#tabletop-action-panel-bonus");
  const choose = key => expandAction(panel.locator('[data-action-option-key="dynamic-bonus-paladin-curated-' + key + '"]'));
  const use = panel.locator(".tabletop-action-resource-use");
  const recover = panel.getByRole("button", { name: "恢復 1 次", exact: true });
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const state = () => page.evaluate(([channel, sense, nimbus]) => [
    TabletopMode.getBuiltInResourceSpent(channel), TabletopMode.isStateActive(sense),
    TabletopMode.getBuiltInResourceSpent(nimbus), TabletopMode.isStateActive(nimbus),
    document.getElementById("spellslot5-1").checked
  ], [channel, sense, nimbus]);
  const conditions = (...activeConditions) => page.evaluate(activeConditions =>
    TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions }), activeConditions);
  const rest = kind => page.evaluate(async kind => {
    const { token } = TabletopMode.getRestContext({ kind, includeCraftedExpiration: true });
    const result = await TabletopMode.commitRest(kind, {}, token);
    if (!result.ok) throw Error(result.message || result.reason);
  }, kind);
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await setup(2);
    assert.equal(await page.evaluate(id => TabletopMode.getStateStartDetails(id).ok, sense), false);
    await setup(3);
    await choose("divine-sense");
    await use.click();
    await decide("取消");
    assert.deepEqual(await state(), [0, false, 0, false, false]);
    await use.click();
    await decide("啟動神聖感知");
    assert.deepEqual(await state(), [1, true, 0, false, false]);
    await conditions("poisoned");
    assert.deepEqual(await state(), [1, true, 0, false, false], "中毒與狀態還原不會再扣次數");
    await conditions("paralyzed");
    assert.deepEqual(await state(), [1, false, 0, false, false], "失能提前結束，不退次數");
    assert.equal(await page.evaluate(id => TabletopMode.startState(id).ok, sense), false);
    await conditions();
    assert.equal(await page.evaluate(id => TabletopMode.startState(id).ok, sense), true);
    await rest("shortRest");
    assert.deepEqual(await state(), [1, false, 0, false, false]);
    await setup(9, { cha: "8" });
    const abjure = page.locator("#tabletop-action-panel-action");
    await page.locator("#tabletop-action-tab-action").click();
    await abjure.locator('[data-action-option-key="dynamic-action-paladin-curated-abjure-foes"]').click();
    assert.match(await abjure.locator(".tabletop-action-description").innerText(), /60 呎.*數量為 1 個[\s\S]*感知豁免[\s\S]*傷害[\s\S]*三選一/u);
    await conditions("stunned");
    await abjure.locator(".tabletop-action-resource-use:disabled").waitFor({ state: "visible" });
    assert.equal(await abjure.locator(".tabletop-action-resource-use").isDisabled(), true);
    await conditions();
    await abjure.locator(".tabletop-action-resource-use").click();
    await decide("使用能力");
    await decide("完成");
    assert.deepEqual(await state(), [1, false, 0, false, false]);
    await setup(19);
    assert.equal(await page.evaluate(id => TabletopMode.getStateStartDetails(id).ok, nimbus), false);
    await setup(20);
    await choose("holy-nimbus");
    await use.click();
    await decide("啟動聖潔光輪");
    assert.deepEqual(await state(), [0, false, 1, true, false]);
    await recover.click();
    assert.match(await dialog.innerText(), /消耗 1 個 5 環法術位/u);
    assert.deepEqual(await dialog.getByLabel("使用環位").locator("option").allTextContents(), ["5 環法術位（剩餘 2）"]);
    await decide("取消");
    assert.deepEqual(await state(), [0, false, 1, true, false]);
    await recover.click();
    await page.evaluate(() => { document.getElementById("spellslot5-1").checked = true; });
    await decide("恢復 1 次");
    assert.deepEqual(await state(), [0, false, 1, true, true], "法術位已變動，不改扣另一格也不回補次數");
    assert.equal(await page.isChecked("#spellslot5-2"), false);
    await page.evaluate(() => { document.getElementById("spellslot5-1").checked = false; });
    await recover.click();
    await decide("恢復 1 次");
    assert.deepEqual(await state(), [0, false, 0, true, true], "回補不會結束或重啟光輪");
    await recover.waitFor({ state: "detached", timeout: 4000 });
    await rest("shortRest");
    assert.deepEqual(await state(), [0, false, 0, false, true]);
    assert.equal(await page.evaluate(id => TabletopMode.startState(id).ok, nimbus), true);
    await rest("longRest");
    assert.deepEqual(await state(), [0, false, 0, false, false]);
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    await seedQuickBuild(page, { class: "paladin", background: "soldier", race: "dwarf" }, "level-one");
    await page.evaluate(() => quickBuild.open());
    const intro = page.locator('#quick-build-wizard [data-flow-section="level-one-features"]');
    assert.match(await intro.innerText(), /聖療[\s\S]*擁有 5 點治療能量.*附贈動作.*花 5 點移除中毒[\s\S]*長休後全部恢復/u,
      "快速創角顯示 1 級聖療，不能套用正在編輯的 20 級角色數值");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifySacredWeapon(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const setup = extra => page.evaluate(extra => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "paladin", subclass: "devotion", level: "11", race: "human", background: "soldier",
      str: "16", dex: "12", cha: "18", hp: "20", "hp-display": "55", "auto-calculate-key-stats-toggle": false, "weapon-attack-automation": true,
      mainHand: "匕首", offHand: "匕首", offHandAsMain: false, ...extra });
    DiceRoller.setEnabled(true);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
  }, extra);
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const start = page.locator('#tabletop-state-overview [data-state-control="paladin-sacred-weapon"]');
  const restart = page.locator('#tabletop-state-overview [data-state-control="restart:paladin-sacred-weapon"]');
  const stats = () => page.evaluate(() => {
    const bonus = hand => TabletopActions.getResolutionAttack({ hand }).attackBonus - Number(document.getElementById("atk-" + hand + "-hit").value);
    return [TabletopMode.getBuiltInResourceSpent("paladin-channel-divinity"), bonus("main"), bonus("off")];
  });
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    await setup({ mainHand: "長弓", offHand: "" });
    assert.equal(await start.isDisabled(), true, "遠程武器無法祝聖");
    assert.deepEqual(await page.evaluate(() => [TabletopMode.startState("paladin-sacred-weapon").ok,
      TabletopMode.getBuiltInResourceSpent("paladin-channel-divinity"), TabletopActions.getResolutionAttack().damage.length]), [false, 0, 1]);
    await setup({});
    assert.equal(await page.evaluate(() => TabletopMode.startState("paladin-sacred-weapon").ok), false, "雙持必須指定一把武器");
    await start.click();
    await dialog.getByRole("radio", { name: /副手.*匕首/u }).check();
    await decide("取消");
    assert.deepEqual(await stats(), [0, 0, 0]);
    await start.click();
    await dialog.getByRole("radio", { name: /副手.*匕首/u }).check();
    await decide("啟動祝聖武器");
    assert.deepEqual(await stats(), [1, 0, 4], "同名雙持只加所選一把的命中，角色卡數字不變");
    assert.equal(await page.evaluate(() => {
      const saved = collectStateObject();
      validateCharacterState(saved);
      const weapon = saved.activeStates.find(item => item.id === "paladin-sacred-weapon").weapon;
      const bound = weapon.weaponUid && weapon.weaponUid === saved.__inventory.equipped.offHand && !collectShareState().activeStates;
      applyStateObject(JSON.parse(JSON.stringify(saved)));
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      return bound;
    }), true, "存讀保留物品 UID，分享排除跑團狀態");
    assert.deepEqual(await stats(), [1, 0, 4]);
    const avatar = await page.evaluate(async () => {
      const url = document.createElement("canvas").toDataURL();
      dndStorage.setItem("dnd.tabletopAvatar.v1", url);
      return await saveAllFields() && url;
    });
    assert.ok(avatar);
    await reloadAsOwner(page);
    await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("alignment")?.dataset.autosaveBound === "true");
    await page.evaluate(() => {
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    });
    assert.equal(await page.locator("#tabletop-avatar-image").getAttribute("src"), avatar);
    assert.deepEqual(await stats(), [1, 0, 4], "工作區重新載入保留頭像與指定武器");
    assert.deepEqual(await page.evaluate(() => {
      const original = TabletopMode.getActiveStateRecord("paladin-sacred-weapon").weapon;
      const { token } = TabletopMode.getStateStartDetails("paladin-sacred-weapon");
      const select = document.getElementById("offHand");
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const stale = TabletopMode.startState("paladin-sacred-weapon", { token, choices: { weapon: "main" } });
      const active = TabletopMode.isStateActive("paladin-sacred-weapon");
      const protectedItem = Inventory.hasUniqueItemIdentity(Inventory.getEntry(original.weaponUid));
      select.value = original.weaponName;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return [stale.ok, active, protectedItem];
    }), [false, true, true], "臨時收起仍攜帶的武器，不得堆疊或用舊選項重啟");
    assert.deepEqual(await stats(), [1, 0, 4]);
    await restart.click();
    await dialog.getByRole("radio", { name: /主手.*匕首/u }).check();
    await decide("取消");
    assert.deepEqual(await stats(), [1, 0, 4], "取消重新啟動仍維持原來的武器");
    await restart.click();
    await dialog.getByRole("radio", { name: /主手.*匕首/u }).check();
    await decide("啟動祝聖武器");
    assert.deepEqual(await stats(), [2, 4, 0]);
    assert.deepEqual(await page.evaluate(() => {
      const thrown = TabletopActions.getResolutionAttack({ hand: "main", mode: "ranged" });
      const free = TabletopActions.getResolutionAttack({ kind: "unarmed" });
      TabletopMode.setPanel("actions");
      return [thrown.attackBonus, thrown.damage.map(row => row.damageType), free.damage.map(row => row.damageType), free.attackBonus];
    }), [11, ["piercing", "radiant"], ["bludgeoning", "radiant"], 7], "投擲近戰武器與徒手都套用聖光打擊，徒手沒有祝聖加值");
    const attack = page.locator('#tabletop-weapon-summary [data-weapon-resolution="main"]').first();
    await attack.click();
    await dialog.getByLabel("這一擊的傷害類型").selectOption("radiant");
    await dialog.getByLabel("重擊（傷害骰加倍）").check();
    await decide("命中");
    assert.match(await dialog.innerText(), /光耀.*聖光打擊.*光耀/su);
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")).slice(0, 2)
      .map(row => row.expression)), ["2d8", "2d4+3"], "重擊各加倍一次，沒有從備註重複加骰");
    await decide("完成");
    await attack.click();
    assert.equal(await dialog.getByLabel("這一擊的傷害類型").inputValue(), "piercing", "下一擊重新選擇");
    await decide("未命中");
    assert.doesNotMatch(await missedNotice(page), /聖光打擊/u);
    await page.evaluate(() => {
      const spellId = "true-strike";
      const entry = { spellId, spell: SpellCatalog.getSpell(spellId), spellClass: "bard" };
      const numbers = { ability: "cha", modifier: 4 };
      const spellWeapon = TabletopActions.getResolutionAttack({ hand: "main", ability: "spellcasting" },
        { trueStrike: true, spellcastingAbility: numbers.ability, spellcastingModifier: numbers.modifier });
      const steps = TabletopSpells.logic.buildResolutionSteps(entry, { effectiveLevel: 0, weaponHand: "main", weapon: spellWeapon }, numbers);
      void TabletopResolution.run(steps, { title: "真擊術", numbers, spellWeapon, builtInSpell: true });
    });
    await dialog.getByLabel("重擊（傷害骰加倍）").check();
    assert.equal(await dialog.getByLabel("這一擊的傷害類型").count(), 0, "真擊術施法時已決定類型");
    await decide("命中");
    await dialog.getByRole("button", { name: "完成", exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")).slice(0, 4)
      .map(row => row.expression)), ["4d6", "2d8", "2d4+4", "1d20+12"], "真擊術的武器、聖光打擊及戲法傷害各自加倍");
    await decide("完成");
    const drop = () => page.evaluate(async () => {
      TabletopMode.setPanel("overview");
      const hit = await TabletopMode.applyLifeOperation("damage", TabletopMode.getLifeStatus().currentHp);
      return [hit.ok, TabletopMode.isStateActive("paladin-sacred-weapon")];
    });
    assert.deepEqual(await drop(), [true, false], "昏迷時掉落受祝聖的武器，效果結束");
    await clickTabletopUndo(page);
    await page.evaluate(() => TabletopMode.pickUpDroppedHands());
    assert.deepEqual(await stats(), [2, 4, 0], "撤銷傷害後撿回正確武器，無須再花次數");
    assert.deepEqual(await drop(), [true, false]);
    await page.evaluate(async () => {
      await TabletopMode.applyLifeOperation("heal", 5);
      TabletopMode.pickUpDroppedHands();
    });
    assert.deepEqual(await stats(), [2, 0, 0], "正常治療並撿回不會恢復已結束的祝聖");
    await setup({ level: "10", cha: "8", activeStates: [{ id: "paladin-sacred-weapon" }], builtInResourceUsage: { "paladin-channel-divinity": 2 } });
    assert.deepEqual(await stats(), [2, 0, 0]);
    await restart.click();
    await dialog.getByRole("radio", { name: /主手.*匕首/u }).check();
    await decide("指定武器");
    assert.deepEqual(await stats(), [2, 1, 0], "舊檔補選不重扣，魅力負值仍有 +1");
    assert.equal(await page.evaluate(() => TabletopActions.getResolutionAttack().damage.length), 1, "10 級尚無聖光打擊");
    assert.equal(await restart.isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log("Sacred Weapon and Radiant Strikes checks passed.");
  } finally {
    await page.close();
  }
}

async function verifySharedActionResolution(browser, url) {
  await verifySacredWeapon(browser, url);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await addUserLibraryHelper(page);
  const rolls = page.locator("#dice-roller-stage");
  const closeRoll = () => page.locator("#dice-roller-close").click();
  const panel = page.locator("#tabletop-action-panel-action");
  const choose = key => expandAction(panel.locator(`[data-action-option-key="${key}"]`));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(async () => {
      await applyCharacterWithLibrary({
        // 自創子職沒有命中加成，預設勇士的重擊範圍另測。
        class: "fighter", subclass: "user-sc-resolve1", level: "5", race: "dragonborn", background: "soldier",
        str: "16", dex: "14", con: "16", "dragonborn-ancestry": "red_fire",
        "feat-choice-fighting-style-fighter": "箭術",
        "feat-choice-fighter-level-4": "user-feat-resolve1",
        "weapon-attack-automation": true, mainHand: "標槍", offHand: "",
        __inventory: { version: 1, items: [
          { uid: "javelin", itemId: "標槍", quantity: 1 }, { uid: "bow", itemId: "長弓", quantity: 1 },
          { uid: "dagger", itemId: "匕首", quantity: 1 }, { uid: "spear", itemId: "短矛", quantity: 1 },
          { uid: "dart", itemId: "飛鏢", quantity: 1 }
        ] },
        __userContent: { version: 1, subclasses: [{ id: "user-sc-resolve1", class: "fighter",
          name: "護衛", shortName: "護衛", featureSeq: 1, features: [{ n: 1, level: 3, name: "警戒", text: "保持警戒。" }] }],
          feats: [{ id: "user-feat-resolve1", name: "救護", type: "general",
          effects: [{ name: "急救", text: "恢復生命值。" }], resource: { uses: { kind: "fixed", count: 3 }, recover: { short: 0 } },
          actionSeq: 2, actions: [{ n: 1, mode: "action", level: 1, label: "急救", useResource: true,
            resolution: [{ effect: { kind: "healing", fixed: 4, target: "choice" } }] },
          { n: 2, mode: "action", level: 1, label: "連續射擊", useResource: true,
            resolution: [{ effect: { kind: "healing", fixed: 2, target: "self" } },
              { check: { kind: "attack", attack: "weapon", mode: "ranged", hand: "main" } },
              { check: { kind: "attack", attack: "weapon", mode: "ranged", hand: "main" } }] }] }] }
      });
      document.getElementById("hp-display").value = "40";
      document.getElementById("hp").value = "10";
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("action");
    });

    const attack = () => page.evaluate(() => {
      const { attackBonus, mode, weaponKind } = TabletopActions.getResolutionAttack({ mode: "ranged", hand: "main" });
      return [attackBonus, mode, weaponKind];
    });
    assert.deepEqual(await attack(), [6, "ranged", "melee"], "throwing a melee weapon does not receive Archery");
    const weaponButtons = page.locator('[data-weapon-resolution="main"]');
    const equip = async name => {
      await page.evaluate(name => {
        const hand = document.getElementById("mainHand");
        hand.value = name;
        hand.dispatchEvent(new Event("change", { bubbles: true }));
      }, name);
      await page.locator('[data-weapon-switch="main"]').filter({ hasText: name }).waitFor();
    };
    await equip("匕首");
    assert.deepEqual(await weaponButtons.allTextContents(), ["攻擊結算"]);
    await checkResolutionButton(weaponButtons);
    const attackDialog = page.locator(".app-dialog__surface:visible");
    const hit = async () => {
      await attackDialog.getByRole("button", { name: "命中", exact: true }).click();
      await attackDialog.getByRole("button", { name: "完成", exact: true }).click();
    };
    await weaponButtons.click();
    await attackDialog.getByText(/^武器命中檢定 /u).first().waitFor();
    await hit();
    await equip("短矛");
    assert.deepEqual(await weaponButtons.allTextContents(), ["近戰結算", "投擲結算"]);
    const melee = await checkResolutionButton(weaponButtons.first());
    const thrown = await checkResolutionButton(weaponButtons.last());
    assert.ok(thrown.top >= melee.bottom, "melee and thrown each have a full row on a phone");
    for (const [text, mode, die] of [["近戰", "近戰", "1d8"], ["投擲", "遠程", "1d6"]]) {
      await weaponButtons.filter({ hasText: text }).click();
      await attackDialog.getByText(new RegExp("^" + mode + "武器命中檢定 ", "u")).first().waitFor();
      await attackDialog.getByLabel("重擊（傷害骰加倍）").uncheck();
      await hit();
      const damageRoll = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0]);
      assert.equal(damageRoll.expression, die + "+3", `${text} uses ${die}`);
    }
    await equip("飛鏢");
    await weaponButtons.click();
    await hit();
    assert.deepEqual(await page.evaluate(() => {
      const dart = Inventory.getEntry("dart");
      return [dart?.quantity, dart?.slot];
    }), [1, "mainHand"], "throwing a dart keeps it equipped and does not consume it");
    await equip("長弓");
    assert.deepEqual(await attack(), [7, "ranged", "ranged"], "Archery applies once to the selected ranged weapon");
    // 完全沒有箭矢時，長弓仍能完成攻擊結算。
    await weaponButtons.click();
    await hit();

    const basics = page.locator("#tabletop-basic-toggle");
    if (await basics.getAttribute("aria-expanded") !== "true") await basics.click();
    await choose("grapple");
    const resolve = panel.locator('[data-action-resolution="grapple"]');
    assert.equal(await resolve.innerText(), "結算");
    assert.equal(await panel.locator(".tabletop-action-resource-status").count(), 0, "no empty cost label");
    const viewport = page.viewportSize();
    for (const width of [320, 520, 521, 720, 1280]) {
      await page.setViewportSize({ width, height: viewport.height });
      await checkResolutionButton(resolve);
    }
    await page.setViewportSize(viewport);
    await resolve.click();
    const grapple = page.getByRole("dialog", { name: "擒抱" });
    assert.match(await grapple.innerText(), /請目標做力量或敏捷豁免（目標自選），DC 14。失敗就陷入擒抱。/u);
    await grapple.getByRole("button", { name: "完成" }).click();
    await choose("shove");
    const shove = panel.locator('[data-action-resolution="shove"]');
    await checkResolutionButton(shove);
    await shove.click();
    const push = page.getByRole("dialog", { name: "推撞" });
    assert.match(await push.innerText(), /DC \d+。失敗時，你選擇推開 5 呎或使其倒地。/u);
    await push.getByRole("button", { name: "完成" }).click();
    await choose("unarmed");
    const unarmed = panel.locator('[data-action-resolution="unarmed"]');
    await checkResolutionButton(unarmed);
    await unarmed.click();
    await attackDialog.getByText(/^徒手命中檢定 /u).first().waitFor();
    await attackDialog.getByRole("button", { name: "命中", exact: true }).click();
    assert.match(await attackDialog.innerText(), /鈍擊/u);
    await attackDialog.getByRole("button", { name: "完成", exact: true }).click();

    await choose("dynamic-action-race-1loctyz");
    const use = () => panel.locator(".tabletop-action-resource-use").click();
    const spentBreath = () => page.locator("#dragonborn-breath-uses input:checked").count();
    await use();
    await page.getByRole("alertdialog").getByRole("button", { name: "取消" }).click();
    assert.equal(await spentBreath(), 0, "canceling breath preserves the use");
    await use();
    await page.getByRole("alertdialog").getByRole("button", { name: "使用能力" }).click();
    await rolls.getByText(/火焰/u).first().waitFor();
    const breathDamage = Number(await page.locator("#dice-roller-total-value").innerText());
    assert.match(await rolls.innerText(), new RegExp(`成功減半 ${Math.floor(breathDamage / 2)}`, "u"));
    assert.equal(await spentBreath(), 1, "the area damage roll consumes one breath use");
    await closeRoll();

    await choose("user-feat-resolve1-a1");
    const spentHealing = () => page.evaluate(() => TabletopMode.getBuiltInResourceSpent("user-feat-resolve1-r"));
    await use();
    const healing = page.getByRole("dialog", { name: "使用急救" });
    await targetPicker(healing, "這次治療誰？").choose("display");
    await healing.getByRole("button", { name: "使用能力" }).click();
    await rolls.getByText(/治療量/u).first().waitFor();
    assert.equal(await page.inputValue("#hp"), "10", "the other target displays healing without changing the player HP");
    assert.equal(await spentHealing(), 1);
    await closeRoll();
    await use();
    await targetPicker(healing, "這次治療誰？").choose("self");
    await healing.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => document.getElementById("hp").value === "14");
    assert.equal(await spentHealing(), 2, "self healing applies and spends once");
    await closeRoll();
    await page.evaluate(() => {
      Inventory.add([{ itemId: "箭矢", quantity: 1 }]);
      Inventory.setAmmo(Inventory.entries().find(item => item.itemId === "箭矢").uid, true);
    });
    const actionOutcome = () => page.evaluate(() => ({
      ammo: Inventory.getEquippedAmmo().quantity, hp: document.getElementById("hp").value,
      spent: TabletopMode.getBuiltInResourceSpent("user-feat-resolve1-r"), history: dndStorage.getItem("dnd.diceRollHistory.v1")
    }));
    const beforeVolley = await actionOutcome();
    await choose("user-feat-resolve1-a2");
    await use();
    await page.getByRole("alertdialog", { name: "使用連續射擊", exact: true }).getByRole("button", { name: "使用能力", exact: true }).click();
    await page.locator("#app-toast .app-toast__message").filter({ hasText: /需要箭矢 2 枚/u }).waitFor();
    assert.deepEqual(await actionOutcome(), beforeVolley, "a two-shot action with one arrow leaves its resource, HP, ammo and dice history intact");

    for (const { outcome, quantity, expected } of [
      { outcome: "未命中", quantity: 2, expected: { ok: true, reason: "", rolls: 1, remaining: 1 } },
      { outcome: "命中", quantity: 1, expected: { ok: false, reason: "ammunition", rolls: 1, remaining: 0 } }
    ]) {
      await page.evaluate(quantity => {
        Inventory.update(Inventory.getEquippedAmmo().uid, { quantity });
        AppDialog.dismissToasts();
        const rolls = () => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length;
        const priorRolls = rolls();
        const check = { kind: "attack", attack: "weapon", mode: "ranged", hand: "main" };
        window.conditionalAttack = TabletopResolution.run([{ label: "首次射擊", check },
          { label: "後續射擊", check, when: { step: 0, result: "hit" } }], { title: "條件射擊結果" })
          .then(result => ({ ok: result.ok, reason: result.reason || "", rolls: rolls() - priorRolls, remaining: Inventory.getEquippedAmmo().quantity }));
      }, quantity);
      await page.getByRole("dialog", { name: "首次射擊", exact: true }).getByRole("button", { name: outcome, exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.conditionalAttack), expected, `conditional shot after ${outcome}`);
      if (outcome === "未命中") {
        assert.equal(await missedNotice(page), "條件射擊結果：未命中。", "後續射擊沒有發生，不必再開視窗");
        continue;
      }
      const summary = page.getByRole("dialog", { name: "條件射擊結果", exact: true });
      assert.match(await summary.innerText(), /首次射擊/u);
      await summary.getByRole("button", { name: "完成", exact: true }).click();
    }
    await verifyFighterAttackResolution(page);
    await verifyHomebrewAmmunition(page);
    console.log("Shared action resolution: weapon sources, grapple, breath, authored healing targets, multi-step ammunition, Fighter attacks and homebrew crossbow passed.");
  } finally {
    await page.close();
  }
}

const homebrewCrossbow = { id: "user-item-xbow0001", kind: "weapon", name: "連弩", rarity: "rare",
  weapon: { category: "simple", kind: "ranged", damage: { dice: "1d6", type: "piercing" },
    properties: [{ ammunition: { range: [80, 320], ammo: "弩矢" } }, "loading"] } };

async function verifyHomebrewAmmunition(page) {
  // 從房規庫載入全新武器，確認主手實際拿著它，避免空手未檢查彈藥也通過。
  assert.deepEqual(await page.evaluate(async item => {
    TabletopMode.setMode("sheet");
    await applyCharacterWithLibrary({ class: "fighter", level: "4", str: "12", dex: "16", race: "human", background: "soldier",
      "weapon-attack-automation": true, mainHand: "連弩(自訂)", offHand: "", __userContent: { version: 1, items: [item] },
      __inventory: { version: 1, items: [
        { uid: "xbow", itemId: "連弩(自訂)", quantity: 1, magic: { id: item.id } },
        { uid: "arrows", itemId: "箭矢", quantity: 3, magic: { id: "ammunition-plus", bonus: 3 } },
        { uid: "bolts", itemId: "弩矢", quantity: 1, magic: { id: "ammunition-plus", bonus: 1 } }
      ] } });
    DiceRoller.setEnabled(true);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
    const hand = document.getElementById("mainHand").value;
    return [hand, Inventory.getEntry("xbow")?.slot, getWeaponDefinition(hand)?.ammunition?.ammo];
  }, homebrewCrossbow), ["連弩(自訂)", "mainHand", "弩矢"]);
  assert.deepEqual(await page.evaluate(() => ["弩矢", "箭矢"].map(id => Inventory.getAmmunitionWeapons(id).includes("連弩"))),
    [true, false], "只有相符的彈藥說明會列出自創連弩的顯示名稱");

  const card = page.locator('#tabletop-weapon-summary section[aria-label="主手武器攻擊"]');
  const ammo = card.locator(".tabletop-weapon-ammo");
  const hit = card.getByRole("button", { name: "擲主手 連弩命中", exact: true });
  const history = () => page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
  const shoot = async (expected, allowed = true) => {
    assert.deepEqual([await hit.innerText(), await page.inputValue("#atk-main-dmg")], expected);
    const before = await history();
    await hit.click();
    if (!allowed) await page.locator("#app-toast .app-toast__message").filter({ hasText: /需要弩矢.*卸下/u }).waitFor();
    assert.equal((await history()) !== before, allowed);
  };
  const stock = () => page.evaluate(() => [Inventory.getEquippedAmmo()?.uid || "", Inventory.getEntry("arrows").quantity, Inventory.getEntry("bolts").quantity]);
  const plain = ["+5", "1d6+3穿刺"];
  await shoot(plain);
  assert.deepEqual(await stock(), ["", 3, 1], "未裝備時連弩可射擊，不動用背包內的弩矢");
  await page.evaluate(() => Inventory.setAmmo("arrows", true));
  await shoot(plain);
  assert.deepEqual(await stock(), ["arrows", 3, 1], "魔法箭矢不阻擋連弩，也不消耗或加值");
  await page.evaluate(() => Inventory.setAmmo("bolts", true));
  await ammo.filter({ hasText: "弩矢+1 剩 1" }).waitFor();
  await shoot(["+6", "1d6+4穿刺"]);
  await ammo.filter({ hasText: "弩矢+1 剩 0" }).waitFor();
  await shoot(plain, false);
  assert.deepEqual(await stock(), ["bolts", 3, 0], "相符彈藥用完後仍裝備，停止加值並阻止下一擊");
  await page.evaluate(() => Inventory.setAmmo("bolts", false));
  await ammo.waitFor({ state: "detached" });
  await shoot(plain);
  assert.deepEqual(await stock(), ["", 3, 0], "卸下空的弩矢後連弩恢復射擊");
}

async function verifyFighterAttackResolution(page) {
  const dialog = page.locator(".app-dialog__surface:visible");
  const decide = name => dialog.getByRole("button", { name, exact: true }).click();
  const critical = dialog.getByLabel("重擊（傷害骰加倍）");
  const card = page.locator('#tabletop-weapon-summary section[aria-label="主手武器攻擊"]');
  const attack = card.locator("[data-weapon-resolution]");
  const mastery = card.getByLabel("這次攻擊的武器精通");
  const hitTitle = () => page.evaluate(() => getCalculationTip(document.getElementById("atk-main-hit"))?.title);
  const summary = page.locator('#equipment-loadout-summary-content [data-mastery-hand="main"]');
  const recent = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")).slice(0, 3).map(row => row.expression));
  const setup = (level, extra = {}) => page.evaluate(([level, extra]) => {
    TabletopMode.setMode("sheet");
    applyStateObject({ class: "fighter", subclass: "champion", level: String(level), race: "human", background: "soldier",
      str: "16", dex: "14", con: "14", "weapon-attack-automation": true, mainHand: "巨劍", offHand: "",
      "fighter-weapon-mastery-pick-1": "巨劍", __inventory: { version: 1, items: [{ uid: "greatsword", itemId: "巨劍", quantity: 1 }] },
      __multiclass: { enabled: false, classes: [] }, ...extra });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
  }, [level, extra]);
  const die = value => page.evaluate(value => {
    const random = crypto.getRandomValues;
    crypto.getRandomValues = values => {
      crypto.getRandomValues = random;
      values[0] = value - 1;
      return values;
    };
  }, value);
  await setup(3);
  assert.match(await hitTitle(), /強化重擊.*19–20/u);
  assert.equal(await mastery.count(), 0);
  await die(19);
  await attack.click();
  assert.ok(await critical.isChecked());
  assert.match(await dialog.innerText(), /強化重擊：d20 擲出 19 或 20，命中就是重擊。/u);
  await decide("命中");
  assert.match(await dialog.innerText(), /重擊\n+運動健將：現在可移動最多 15 呎，不引發藉機攻擊。/u);
  assert.equal((await recent())[0], "4d6+3", "重擊只加倍骰數");
  await decide("完成");

  await setup(14, { __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 1 }] } });
  await die(18);
  await attack.click();
  assert.equal(await critical.isChecked(), false, "總等級 15 不提前擴大武器重擊範圍");
  await decide("未命中");
  assert.match(await dialog.innerText(), /鑽研攻擊：下次攻擊時會提醒你。/u);
  const missed = await recent();
  assert.equal(missed[0], "3", "劃傷未命中仍有固定傷害");
  assert.match(missed[1], /^1d20/u, "未命中不擲傷害骰");
  await decide("完成");

  await page.setViewportSize({ width: 320, height: 740 });
  const tag = card.locator(".tabletop-weapon-mastery");
  const hints = () => page.locator("#tabletop-weapon-rule-summary").textContent();
  await setup(15, { "fighter-weapon-mastery-pick-1": "" });
  await tag.filter({ hasText: "未選精通：劃傷" }).waitFor();
  assert.equal(await tag.count(), 1, "還沒選精通時不列可換成的精通");
  assert.equal(await mastery.count(), 0);
  assert.equal(await summary.textContent(), "未選精通：劃傷");
  assert.match(await hints(), /卓越重擊/u);
  assert.doesNotMatch(await hints(), /強化重擊/u, "15 級只列新的重擊範圍");
  const greatWeapon = async (mainHand, offHand = "") => {
    await setup(3, { mainHand, offHand, "feat-choice-fighting-style-fighter": "巨武器戰鬥",
      __inventory: { version: 1, items: [mainHand, offHand].filter(Boolean).map(name => ({ uid: name, itemId: name, quantity: 1 })) } });
    return /雙手持用具有「雙手」或「兩用」屬性的近戰武器/u.test(await hints());
  };
  assert.deepEqual([await greatWeapon("巨劍"), await greatWeapon("長劍"), await greatWeapon("長劍", "盾牌"), await greatWeapon("長弓")],
    [true, true, false, false], "巨武器戰鬥只提醒雙手持用的近戰武器");
  await setup(15, { "fighter-weapon-mastery-pick-1": "長劍" });
  await mastery.waitFor({ state: "detached" });
  assert.equal(await mastery.count(), 0, "未精通這把武器不提供戰術大師");
  assert.equal(await summary.textContent(), "未選精通：劃傷");
  await setup(15);
  assert.match(await hitTitle(), /卓越重擊.*18–20/u);
  assert.equal(await summary.textContent(), "精通：劃傷");
  await mastery.selectOption("推離");
  assert.ok(await card.evaluate(element => element.scrollWidth <= element.clientWidth), "320px 替換精通不超出武器卡");
  await die(18);
  await attack.click();
  assert.ok(await critical.isChecked());
  assert.match(await dialog.innerText(), /卓越重擊：d20 擲出 18 至 20，命中就是重擊。/u);
  await critical.uncheck();
  await decide("命中");
  assert.match(await dialog.innerText(), /戰術大師改用推離.*10 呎/u);
  assert.doesNotMatch(await dialog.innerText(), /運動健將/u);
  assert.equal((await recent())[0], "2d6+3", "允許玩家修改預勾的重擊");
  await decide("完成");
  assert.equal(await mastery.inputValue(), "");
  assert.equal(await page.inputValue("#fighter-weapon-mastery-pick-1"), "巨劍", "只有這一擊替換精通");

  await setup(15, { mainHand: "徒手" });
  await card.locator('[data-weapon-switch="main"]').filter({ hasText: "徒手" }).waitFor();
  await die(18);
  await attack.click();
  assert.ok(await critical.isChecked(), "徒手重擊也看戰士的職業等級");
  await decide("命中");
  assert.equal((await recent())[0], "4", "徒手固定傷害維持原值");
  await decide("完成");

  for (const [kind, natural, doubled] of [["weapon", 18, true], ["spell", 19, false], ["spell", 20, true]]) {
    await die(natural);
    await page.evaluate(kind => {
      void TabletopResolution.run([
        { check: { kind: "attack", attack: kind, bonus: 5 } },
        { when: { step: 0, result: "hit" }, effect: { kind: "damage", formula: "1d6+2" } },
        { when: { step: 0, result: "hit" }, effect: { kind: "damage", formula: "1d4" } }
      ], { builtInSpell: true });
    }, kind);
    assert.equal(await critical.isChecked(), doubled, "法術造成的武器攻擊和法術攻擊適用不同重擊範圍");
    await decide("命中");
    assert.equal((await dialog.innerText()).includes("運動健將"), doubled, "法術重擊也能移動");
    assert.deepEqual((await recent()).slice(0, 2), doubled ? ["2d4", "2d6+2"] : ["1d4", "1d6+2"]);
    await decide("完成");
  }
  const prior = await recent();
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await attack.click();
  assert.equal(await critical.isChecked(), false, "手擲由玩家勾重擊");
  await decide("未命中");
  assert.equal(await missedNotice(page), "主手徒手・攻擊：未命中。鑽研攻擊：下次攻擊時會提醒你。");
  assert.deepEqual(await recent(), prior, "手擲不寫入自動骰歷史");
}

async function verifyEquipmentLoadout(browser, url) {
  // Fresh storage and default scores keep the AC and restore fixtures independent.
  const page = await browser.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    await page.selectOption("#class", "fighter");
    // 敏捷空白時自動計算的 AC 留空；這裡測盾牌與裝備，填 10（調整值 0）讓 AC 照常計算。
    await page.fill("#dex", "10");
    // 裝備下拉只列物品欄有的物品。
    await page.evaluate(() => Inventory.add(["長劍", "標槍", "巨劍", "盾牌"].map(itemId => ({ itemId }))));
    await page.getByRole("tab", { name: "裝備", exact: true }).click();
    await page.selectOption("#mainHand", "長劍");
    // Only an interactive opt-in asks to replace manual attacks; state restoration
    // already specifies the desired mode and must not leave a pending dialog.
    await page.getByRole("tab", { name: "動作", exact: true }).click();
    await page.uncheck("#weapon-attack-automation");
    await page.fill("#atk-main-name", "自訂長劍攻擊");
    await page.check("#weapon-attack-automation");
    const automationDialog = page.getByRole("alertdialog", { name: "重新產生武器攻擊", exact: true });
    await automationDialog.getByRole("button", { name: "保留手動內容", exact: true }).click();
    assert.equal(await page.isChecked("#weapon-attack-automation"), false);
    assert.equal(await page.inputValue("#atk-main-name"), "自訂長劍攻擊");
    await page.check("#weapon-attack-automation");
    await automationDialog.getByRole("button", { name: "開啟自動化", exact: true }).click();
    assert.equal(await page.isChecked("#weapon-attack-automation"), true);
    assert.equal(await page.inputValue("#atk-main-name"), "長劍");
    await page.getByRole("tab", { name: "裝備", exact: true }).click();
    await page.check("#offHandAsMain");
    await page.selectOption("#offHand", "標槍");

    assert.equal(await page.textContent("#offHandLabel"), "主手2");
    assert.equal(await page.locator("#offHand option[value='盾牌']").count(), 0);
    assert.equal(await page.locator("#main2ShieldOption").isVisible(), true);
    await page.check("#main2Shield");
    assert.equal(await page.inputValue("#ac-display"), "12");
    assert.deepEqual(
      await page.locator("#equipment-loadout-summary-content .equipment-summary-row strong").allTextContents(),
      ["長劍：", "標槍：", "盾牌："]
    );

    await page.selectOption("#offHand", "巨劍");
    await page.getByRole("button", { name: "取消" }).click();
    assert.equal(await page.inputValue("#offHand"), "標槍");
    assert.equal(await page.isChecked("#main2Shield"), true);
    await page.selectOption("#offHand", "巨劍");
    await page.getByRole("button", { name: "繼續" }).click();
    assert.equal(await page.inputValue("#offHand"), "巨劍");
    assert.equal(await page.isChecked("#main2Shield"), false);
    assert.equal(await page.locator("#main2ShieldOption").isVisible(), false);

    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", mainHand: "長劍", offHand: "標槍", offHandAsMain: true, main2Shield: true }));
    assert.equal(await page.isChecked("#main2Shield"), true);
    await page.addScriptTag({ path: path.join(__dirname, "pdf-field-map.js") });
    assert.equal(await page.evaluate(() => buildPdfFieldPayload(collectStateObject()).AC1), "12");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", mainHand: "巨劍", offHand: "標槍", offHandAsMain: true, main2Shield: true }));
    assert.equal(await page.isChecked("#main2Shield"), false);

    // The legacy restore above seeded only its equipped items.
    await page.evaluate(() => Inventory.add([{ itemId: "長劍" }]));
    await page.uncheck("#offHandAsMain");
    await page.selectOption("#mainHand", "長劍");
    await page.selectOption("#offHand", "盾牌");
    assert.equal(await page.inputValue("#ac-display"), "12");

    // 雙手武器佔用副手時，副手列不是武器：選項的攻擊備註只加主手，舊存檔多寫的備註載入後清掉，戲法可用第 2 列。
    for (const [className, optionId, attackNote] of [
      ["cleric", "cleric-blessed-strikes-divine-strike", "+1d8光/黯傷害"],
      ["druid", "druid-elemental-fury-primal-strike", "+1d8冷凍/火焰/閃電/雷鳴傷害"]
    ]) {
      const base = { __spellManagement: { version: 2, manual: true, entries: [{ spellId: "sacred-flame", spellClass: className }] }, class: className, level: "7", offHandAsMain: false, main2Shield: false, [optionId]: true };
      const load = state => page.evaluate(state => {
        applyStateObject(state);
        const payload = buildPdfFieldPayload(collectStateObject());
        return { mainNote: document.getElementById("atk-main-note").value, offNote: document.getElementById("atk-off-note").value, offName: document.getElementById("atk-off-name").value, pdfRow2: payload["attack-weap-name-2"], pdfNote2: payload["wp-note-2"] };
      }, state);
      const automated = await load({ ...base, "weapon-attack-automation": true, mainHand: "巨劍", offHand: "", "atk-off-note": attackNote });
      assert.deepEqual(automated, { mainNote: attackNote, offNote: "", offName: "(雙手佔用)", pdfRow2: "聖火術", pdfNote2: "60呎/敏捷豁免" }, `${className}: two-handed off-hand placeholder is not a weapon`);
      const manual = await load({ ...base, "weapon-attack-automation": false, mainHand: "巨劍", offHand: "", "atk-main-name": "巨劍", "atk-off-name": "(雙手佔用)", "atk-off-note": attackNote });
      assert.equal(manual.offNote, "", `${className}: the placeholder kept in a manual attack row gets no note`);
      const emptyHand = await load({ ...base, "weapon-attack-automation": true, mainHand: "徒手", offHand: "臨時武器", "atk-main-note": attackNote });
      assert.deepEqual([emptyHand.mainNote, emptyHand.offNote], ["", attackNote], `${className}: only the improvised weapon gets extra damage`);
      const martialArts = await load({ ...base, "weapon-attack-automation": false, "atk-main-name": "武藝", "atk-main-note": `保留；${attackNote}`,
        "atk-off-name": "盾牌", "atk-off-note": attackNote });
      assert.deepEqual([martialArts.mainNote, martialArts.offNote], ["保留", ""], `${className}: clean only the managed fragment on nonweapon rows`);
      const twoWeapons = await load({ ...base, "weapon-attack-automation": true, mainHand: "短劍", offHand: "匕首", "atk-main-note": "", "atk-off-note": "" });
      assert.deepEqual([twoWeapons.mainNote, twoWeapons.offNote], [attackNote, attackNote], `${className}: a real off-hand weapon keeps the note`);
    }
    // 強化神佑打擊（14 級）：神聖打擊的攻擊備註換成 2d8，不留舊的 1d8；降回 13 級換回來。
    const divineNotes = await page.evaluate(() => {
      const base = { __spellManagement: { version: 2, manual: true, entries: [] }, class: "cleric", offHandAsMain: false, main2Shield: false,
        "cleric-blessed-strikes-divine-strike": true, "weapon-attack-automation": true, mainHand: "短劍", offHand: "匕首" };
      applyStateObject({ ...base, level: "14", "atk-main-note": "+1d8光/黯傷害" });
      const at14 = [document.getElementById("atk-main-note").value, document.getElementById("atk-off-note").value];
      applyStateObject({ ...base, level: "13", "atk-main-note": "+2d8光/黯傷害" });
      return [...at14, document.getElementById("atk-main-note").value];
    });
    assert.deepEqual(divineNotes, ["+2d8光/黯傷害", "+2d8光/黯傷害", "+1d8光/黯傷害"], "Improved Blessed Strikes swaps the managed attack note");
    // 聖光打擊（聖騎士 11 級）：不用勾選，近戰武器的攻擊備註自動加「+1d8光耀傷害」；遠程武器、10 級以下不加，舊字串清掉。
    const radiantNotes = await page.evaluate(() => {
      const base = { __spellManagement: { version: 2, manual: true, entries: [] }, class: "paladin", offHandAsMain: false, main2Shield: false, "weapon-attack-automation": true };
      const notes = () => [document.getElementById("atk-main-note").value, document.getElementById("atk-off-note").value];
      applyStateObject({ ...base, level: "11", mainHand: "長劍", offHand: "" });
      const melee = notes();
      applyStateObject({ ...base, level: "11", mainHand: "徒手", offHand: "" });
      const unarmed = notes();
      applyStateObject({ ...base, level: "11", mainHand: "短劍", offHand: "匕首" });
      const twoWeapons = notes();
      applyStateObject({ ...base, level: "11", mainHand: "長弓", offHand: "", "atk-main-note": "+1d8光耀傷害" });
      const ranged = notes();
      applyStateObject({ ...base, level: "10", mainHand: "長劍", offHand: "", "atk-main-note": "+1d8光耀傷害" });
      const tooLow = notes();
      applyStateObject({ ...base, level: "11", "weapon-attack-automation": false, mainHand: "", offHand: "", "atk-main-name": "輕弩", "atk-off-name": "自訂戰錘", "atk-main-note": "", "atk-off-note": "" });
      const manual = notes();
      // 後面的案例沿用武器攻擊自動化，先改回來。
      applyStateObject({ ...base, level: "11", mainHand: "", offHand: "", "atk-main-note": "", "atk-off-note": "" });
      return { melee, unarmed, twoWeapons, ranged, tooLow, manual };
    });
    assert.deepEqual(radiantNotes, {
      melee: ["+1d8光耀傷害", ""], unarmed: ["+1d8光耀傷害", ""], twoWeapons: ["+1d8光耀傷害", "+1d8光耀傷害"], ranged: ["", ""], tooLow: ["", ""], manual: ["", "+1d8光耀傷害"]
    }, "Radiant Strikes adds its note to melee weapon attacks from level 11");

    // 未熟練盾牌不加 AC；警告依武器／盾牌／護甲開啟不同說明，隱匿與劣勢沿用技能說明。
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "wizard", mainHand: "長劍", offHand: "盾牌", offHandAsMain: false, armor: "環甲" }));
    assert.equal(await page.inputValue("#ac-display"), "14", "untrained shield adds no AC");
    const summary = page.locator("#equipment-loadout-summary-content");
    assert.deepEqual(
      await summary.locator(".equipment-proficiency-warning").evaluateAll(tips => tips.map(tip => [tip.dataset.skill, tip.textContent])),
      [["武器未熟練", "警告：未熟練"], ["盾牌未熟練", "警告：未熟練"], ["護甲未熟練", "警告：未熟練"]]
    );
    assert.equal(await summary.locator("[data-weapon-rule-kind='mastery']").count(), 0, "a class without weapon mastery lists no mastery");
    const equipmentDetails = page.locator("#equipment-loadout-details");
    const equipmentDetailsToggle = equipmentDetails.locator(":scope > summary");
    assert.equal(await equipmentDetails.evaluate(node => node.open), false, "equipment details start collapsed");
    assert.equal(await page.locator("#equipment-current-ac-value").isVisible(), true, "AC stays visible while details are collapsed");
    assert.equal(await page.locator("#equipment-proficiency-indicator").isVisible(), true, "the proficiency warning stays visible while details are collapsed");
    await equipmentDetailsToggle.click();
    await summary.locator(".equipment-proficiency-warning[data-skill='盾牌未熟練']").click();
    assert.match(await page.locator("#skillPopup").innerText(), /盾牌未熟練[\s\S]*無法獲得盾牌提供的 AC 加值/);
    await summary.locator(".feature-rule-tip[data-skill='隱匿']").click();
    assert.match(await page.locator("#skillPopup").innerText(), /隱匿[\s\S]*安靜移動/);
    assert.equal(await summary.locator(".feature-rule-tip[data-skill='劣勢']").count(), 1);
    await page.keyboard.press("Escape");

    // 精通與武器屬性一致，只在點擊時開啟說明。
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", mainHand: "長劍", offHand: "盾牌", offHandAsMain: false, armor: "環甲" }));
    const mastery = summary.locator("[data-weapon-rule-kind='mastery']").first();
    await mastery.hover();
    assert.equal(await page.locator("#weaponRulePopup").isVisible(), false, "mastery hover does not open popup");
    await mastery.click();
    assert.equal(await page.locator("#weaponRulePopup").isVisible(), true);
    await page.mouse.move(0, 0);
    assert.equal(await page.locator("#weaponRulePopup").isVisible(), true, "mastery popup stays after pointer leaves");
    await page.keyboard.press("Escape");

    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "wizard", mainHand: "長劍", offHand: "盾牌", offHandAsMain: false, armor: "" }));
    assert.equal(await page.inputValue("#ac-display"), "10");

    // 魔法物品的固定加值：只影響裝備的那一手，需同調的物品同調後才算；副手不加屬性調整值時魔法傷害加值仍要加。
    const magicBase = { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, class: "fighter", level: "5", str: "16", dex: "14", con: "12", int: "10", wis: "10", cha: "10",
      mainHand: "", offHand: "", offHandAsMain: false, main2Shield: false, armor: "", shillelaghWeaponHand: "none", "prof-dex": false };
    const magicNumbers = extra => page.evaluate(([base, extra]) => {
      applyStateObject({ ...base, ...extra });
      const value = id => document.getElementById(id).value;
      return { main: [value("atk-main-hit"), value("atk-main-dmg")], off: [value("atk-off-hit"), value("atk-off-dmg")], ac: value("ac-display"), dexSave: value("save-dex") };
    }, [magicBase, extra]);
    const plus = (uid, itemId, bonus, extra = {}) => ({ uid, itemId, quantity: 1, magic: { id: "weapon-plus", bonus }, ...extra });
    const inventoryOf = (...items) => ({ __inventory: { version: 1, items } });
    assert.deepEqual(await magicNumbers({ mainHand: "長劍+2", offHand: "短劍", ...inventoryOf(plus("sword", "長劍", 2), { uid: "plain", itemId: "短劍", quantity: 1 }) }),
      { main: ["+8", "1d8+5揮砍"], off: ["+6", "1d6穿刺"], ac: "12", dexSave: "+2" }, "weapon +N only changes its own hand");
    assert.deepEqual((await magicNumbers({ mainHand: "長劍", offHand: "短劍+1", ...inventoryOf({ uid: "plain", itemId: "長劍", quantity: 1 }, plus("sword", "短劍", 1)) })).off,
      ["+7", "1d6+1穿刺"], "the off hand keeps the magic damage bonus without the ability modifier");
    assert.deepEqual((await magicNumbers({ class: "monk", dex: "16", str: "10", wis: "14", mainHand: "短棒+1", ...inventoryOf(plus("club", "短棒", 1)) })).main,
      ["+7", "1d8+4鈍擊"], "Martial Arts adds the magic bonus");
    assert.deepEqual((await magicNumbers({ mainHand: "陽炎劍", ...inventoryOf({ uid: "sun", itemId: "長劍", quantity: 1, magic: { id: "sun-blade" } }) })).main,
      ["+6", "1d10+3揮砍"], "an item that needs attunement does nothing until attuned");
    // 陽炎劍同調後還改成光耀傷害（第 2 步的詞彙：damageType）。
    assert.deepEqual((await magicNumbers({ mainHand: "陽炎劍", ...inventoryOf({ uid: "sun", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "sun-blade" } }) })).main,
      ["+8", "1d10+5光耀"], "attuned items apply");
    const details = await page.evaluate(() => { const result = calculateHandAttacks()[0].details; return [result.magicLabel, result.magicAttackBonus, result.magicDamageBonus, renderCalculationPopupHtml(buildAttackCalculationTip(result, "hit")).includes("陽炎劍")]; });
    assert.deepEqual(details, ["陽炎劍", 2, 2, true], "attack details list the magic bonus");
    assert.match(await page.locator("#equipment-loadout-summary-content").textContent(), /陽炎劍：.*魔法 \+2/u, "the loadout summary names the magic weapon and its bonus");
    const armored = { armor: "鎖子甲+1", offHand: "盾牌+2" };
    assert.equal((await magicNumbers({ ...armored, ...inventoryOf({ uid: "mail", itemId: "鎖子甲", quantity: 1, magic: { id: "armor-plus", bonus: 1 } }, { uid: "shield", itemId: "盾牌", quantity: 1, magic: { id: "shield-plus", bonus: 2 } }) })).ac,
      "21", "magic armor and shield add while worn (16+1+2+2)");
    // 防禦者：裝備中且已同調才能把加值轉到 AC，攻擊與傷害減少、AC 增加相同數值；分配不存檔。
    assert.deepEqual(await page.evaluate(([base]) => {
      const defender = { uid: "def", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "defender" } };
      const load = (extra, entry) => applyStateObject({ ...base, mainHand: "", ...extra, __inventory: { version: 1, items: [entry] } });
      const numbers = () => [document.getElementById("atk-main-hit").value, document.getElementById("atk-main-dmg").value, document.getElementById("ac-display").value];
      load({}, defender);
      const inPack = [Inventory.getBonusTransfer("def"), Inventory.setBonusTransfer("def", 2)];
      load({ mainHand: "防禦者（長劍）" }, { ...defender, attuned: false });
      const unattuned = Inventory.getBonusTransfer("def");
      load({ mainHand: "防禦者（長劍）" }, defender);
      const start = [Inventory.getBonusTransfer("def"), numbers()];
      Inventory.setBonusTransfer("def", 2);
      const two = [Inventory.getBonusTransfer("def"), numbers()];
      Inventory.setBonusTransfer("def", 9);
      const clamped = [Inventory.getBonusTransfer("def").value, numbers()];
      const saved = JSON.stringify(collectStateObject()).includes("bonusTransfer") || Object.keys(Inventory.getState().items[0]).sort().join();
      applyStateObject(collectStateObject());
      const reloaded = [Inventory.getBonusTransfer("def").value, numbers()];
      return { inPack, unattuned, start, two, clamped, saved, reloaded };
    }, [magicBase]), {
      inPack: [null, false],
      unattuned: null,
      start: [{ value: 0, max: 3 }, ["+9", "1d10+6揮砍", "12"]],
      two: [{ value: 2, max: 3 }, ["+7", "1d10+4揮砍", "14"]],
      clamped: [3, ["+6", "1d10+3揮砍", "15"]],
      saved: "attuned,itemId,magic,quantity,uid",
      reloaded: [0, ["+9", "1d10+6揮砍", "12"]]
    }, "the Defender moves its bonus to AC only while attuned and held, and the split is not saved");
    // 王者權杖：形態存在這一筆的 magic.form，裝備欄位不變；傷害、屬性跟著新形態，火焰之刃沒有 +3。
    assert.deepEqual(await page.evaluate(([base]) => {
      const rod = { uid: "rod", itemId: "硬頭錘", quantity: 1, attuned: true, magic: { id: "rod-of-lordly-might" } };
      applyStateObject({ ...base, mainHand: "王者權杖", __inventory: { version: 1, items: [rod] } });
      const numbers = () => [document.getElementById("mainHand").value, document.getElementById("atk-main-name").value, document.getElementById("atk-main-hit").value, document.getElementById("atk-main-dmg").value];
      const steps = { mace: numbers() };
      for (const form of ["battleaxe", "spear", "flame-longsword", "flame-shortsword", "other"]) {
        Inventory.setMagicForm("rod", form);
        steps[form] = numbers();
      }
      Inventory.setMagicForm("rod", "flame-longsword");
      const saved = Inventory.getState().items[0].magic;
      const data = collectStateObject();
      applyStateObject(data);
      const reloaded = numbers();
      Inventory.setMagicForm("rod", "mace");
      return { steps, saved, field: data.mainHand, reloaded, back: Inventory.getState().items[0].magic, bad: Inventory.setMagicForm("rod", "nope") };
    }, [magicBase]), {
      steps: {
        mace: ["王者權杖", "王者權杖", "+9", "1d6+6鈍擊"],
        battleaxe: ["王者權杖", "王者權杖", "+9", "1d10+6揮砍"],
        spear: ["王者權杖", "王者權杖", "+9", "1d8+6穿刺"],
        "flame-longsword": ["王者權杖", "王者權杖", "+6", "1d10+3揮砍+2d6火焰"],
        "flame-shortsword": ["王者權杖", "王者權杖", "+6", "1d6+3穿刺+2d6火焰"],
        other: ["王者權杖", "王者權杖", "+9", "1d6+6鈍擊"]
      },
      saved: { id: "rod-of-lordly-might", form: "flame-longsword" },
      field: "王者權杖",
      reloaded: ["王者權杖", "王者權杖", "+6", "1d10+3揮砍+2d6火焰"],
      back: { id: "rod-of-lordly-might" },
      bad: false
    }, "the Rod of Lordly Might changes weapon data with its form while the equipment field keeps its name");
    // 第 2 步的詞彙：額外傷害骰（固定類型接在後面、同武器類型併進骰子）、傷害類型、靈巧、投擲、熟練、指定武器加值、徒手打擊；
    // 都跟著那一手與同調，攻擊列、計算浮層、裝備摘要與跑團武器卡一致。
    const frost = { uid: "frost", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "frost-brand" } };
    assert.deepEqual(await magicNumbers({ mainHand: "霜銘（長劍）", ...inventoryOf(frost) }).then(result => result.main), ["+6", "1d10+3揮砍+1d6冷凍"], "Frost Brand adds cold damage after the weapon damage");
    assert.deepEqual(await page.evaluate(() => {
      const details = calculateHandAttacks()[0].details;
      const summary = document.getElementById("equipment-loadout-summary-content").textContent;
      return { popup: renderCalculationPopupHtml(buildAttackCalculationTip(details, "damage")).includes("霜銘（長劍）額外傷害</span><strong>1d6 冷凍"), summary: [summary.includes("1d10 揮砍＋1d6 冷凍"), summary.includes("冰點以下的溫度中發光")] };
    }), { popup: true, summary: [true, true] }, "the damage popup and the loadout summary list the extra die and the weapon note");
    assert.deepEqual(await magicNumbers({ mainHand: "霜銘（長劍）", ...inventoryOf({ ...frost, attuned: false }) }).then(result => result.main), ["+6", "1d10+3揮砍"], "Frost Brand needs attunement");
    assert.deepEqual(await magicNumbers({ mainHand: "長劍", offHand: "惡毒武器（短劍）", ...inventoryOf({ uid: "plain", itemId: "長劍", quantity: 1 }, { uid: "vicious", itemId: "短劍", quantity: 1, magic: { id: "vicious-weapon" } }) }),
      { main: ["+6", "1d8+3揮砍"], off: ["+6", "1d6+2d6穿刺"], ac: "12", dexSave: "+2" }, "same-type extra dice join the weapon die, even in the off hand without the ability modifier");
    // 陽炎劍：靈巧（敏捷較高時用敏捷）、熟練短劍也算熟練；武僧熟練短劍（輕型軍用）但不熟練長劍。
    const sun = { uid: "sun", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "sun-blade" } };
    assert.deepEqual(await magicNumbers({ class: "monk", str: "10", dex: "16", wis: "14", mainHand: "陽炎劍", ...inventoryOf(sun) }).then(result => result.main), ["+8", "1d10+5光耀"], "the Sun Blade is finesse and proficient through the shortsword");
    assert.deepEqual(await page.evaluate(() => [calculateHandAttacks()[0].details.proficient, document.getElementById("equipment-loadout-summary-content").querySelectorAll(".equipment-proficiency-warning").length]), [true, 0], "no proficiency warning for the Sun Blade");
    assert.deepEqual(await magicNumbers({ class: "monk", str: "10", dex: "16", wis: "14", mainHand: "陽炎劍", ...inventoryOf({ ...sun, attuned: false }) }).then(result => result.main), ["+0", "1d10揮砍"], "an unattuned Sun Blade is a plain longsword the monk is not trained with");
    // 矮人飛錘、特技師長棍：投擲射程加進武器屬性；兩用武器雙手時列出投擲時的傷害骰。
    await magicNumbers({ mainHand: "矮人飛錘", ...inventoryOf({ uid: "thrower", itemId: "戰錘", quantity: 1, attuned: true, magic: { id: "dwarven-thrower" } }) });
    assert.deepEqual(await page.evaluate(() => {
      const details = calculateHandAttacks()[0].details;
      return [document.getElementById("equipment-loadout-summary-content").textContent.includes("投擲 (射程 20/60)"), details.thrownDie, document.getElementById("atk-main-dmg").value];
    }), [true, "1d8", "1d10+6鈍擊"], "the Dwarven Thrower gains the thrown property");
    // 活俠忘形（內容檔戰鬥風格專長，grants.meleeThrown）：持用的近戰武器沒有投擲時屬性多「投擲 (射程 20/60)」，命中與傷害不變；
    // 本來有投擲的手斧不重複；沒有專長時沒有；徒手不套用。
    const formless = { "feat-choice-fighting-style-fighter": "活俠忘形" };
    const formlessNumbers = await magicNumbers({ ...formless, mainHand: "長劍", offHand: "手斧", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }, { uid: "axe", itemId: "手斧", quantity: 1 }) });
    assert.deepEqual([formlessNumbers.main, await page.evaluate(() => [getActiveEffectSources().some(entry => entry.source.label === "活俠忘形"),
      calculateHandAttacks().map(attack => [attack.details.weapon?.名稱, [attack.details.weapon?.屬性1, attack.details.weapon?.屬性2, attack.details.weapon?.屬性3, attack.details.weapon?.屬性4].filter(Boolean).filter(text => text.startsWith("投擲")).length])])],
    [["+6", "1d8+3揮砍"], [true, [["長劍", 1], ["手斧", 1]]]], "the fighting style gives a melee weapon without thrown one thrown property and leaves weapons that already have it alone");
    assert.match(await page.evaluate(() => document.getElementById("equipment-loadout-summary-content").textContent), /長劍[\s\S]*投擲 \(射程 20\/60\)/u, "the loadout summary lists the thrown range for the longsword");
    await magicNumbers({ "feat-choice-fighting-style-fighter": "", mainHand: "長劍", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }) });
    assert.equal(await page.evaluate(() => [calculateHandAttacks()[0].details.weapon?.屬性1, calculateHandAttacks()[0].details.weapon?.屬性2, calculateHandAttacks()[0].details.weapon?.屬性3].some(text => String(text || "").startsWith("投擲"))), false,
      "without the feat the longsword has no thrown property");
    await magicNumbers({ ...formless, mainHand: "徒手" });
    assert.equal(await page.evaluate(() => JSON.stringify(calculateHandAttacks()[0]?.details.weapon || {}).includes("投擲")), false, "unarmed strikes do not gain thrown");
    // 射手護腕：穿著時長弓、短弓傷害 +2，其他武器不變。
    const bracersOn = { uid: "archery", quantity: 1, attuned: true, worn: true, magic: { id: "bracers-of-archery" } };
    assert.deepEqual(await magicNumbers({ mainHand: "長弓", ...inventoryOf({ uid: "bow", itemId: "長弓", quantity: 1 }, bracersOn) }).then(result => result.main), ["+5", "1d8+4穿刺"], "Bracers of Archery add damage to longbows");
    assert.deepEqual(await page.evaluate(() => renderCalculationPopupHtml(buildAttackCalculationTip(calculateHandAttacks()[0].details, "damage")).includes("射手護腕")), true, "the damage popup names the bracers");
    assert.deepEqual(await magicNumbers({ mainHand: "長弓", ...inventoryOf({ uid: "bow", itemId: "長弓", quantity: 1 }, { ...bracersOn, worn: false }) }).then(result => result.main), ["+5", "1d8+2穿刺"], "bracers in the pack add nothing");
    assert.deepEqual(await magicNumbers({ mainHand: "長劍", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }, bracersOn) }).then(result => result.main), ["+6", "1d10+3揮砍"], "bracers leave other weapons alone");
    // 第 8 步：裝備中的魔法彈藥加在拿著對應武器的那一手（長弓配箭矢）；沒裝備、種類不同或只是普通彈藥都不加。
    const bow = { uid: "bow", itemId: "長弓", quantity: 1 };
    const arrows = (extra = {}) => ({ uid: "arrows", itemId: "箭矢", quantity: 20, magic: { id: "ammunition-plus", bonus: 1 }, ...extra });
    assert.deepEqual(await magicNumbers({ mainHand: "長弓", ...inventoryOf(bow, arrows({ ammo: true })) }).then(result => result.main), ["+6", "1d8+3穿刺"], "equipped +1 arrows add to the longbow");
    assert.deepEqual(await page.evaluate(() => [renderCalculationPopupHtml(buildAttackCalculationTip(calculateHandAttacks()[0].details, "hit")).includes("箭矢+1"), document.getElementById("equipment-loadout-summary-content").textContent.includes("魔法 +1")]), [true, true], "the hit popup and the loadout summary name the ammunition");
    assert.deepEqual(await magicNumbers({ mainHand: "長弓", ...inventoryOf(bow, arrows()) }).then(result => result.main), ["+5", "1d8+2穿刺"], "arrows that are not equipped add nothing");
    assert.deepEqual(await magicNumbers({ mainHand: "輕弩", ...inventoryOf({ uid: "xbow", itemId: "輕弩", quantity: 1 }, arrows({ ammo: true })) }).then(result => result.main), ["+5", "1d8+2穿刺"], "arrows do not fit a crossbow");
    assert.deepEqual(await magicNumbers({ mainHand: "長劍", offHand: "手弩", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }, { uid: "hxbow", itemId: "手弩", quantity: 1 }, { uid: "bolts", itemId: "弩矢", quantity: 10, magic: { id: "ammunition-plus", bonus: 3 }, ammo: true }) }),
      { main: ["+6", "1d8+3揮砍"], off: ["+8", "1d6+3穿刺"], ac: "12", dexSave: "+2" }, "+3 bolts only boost the hand crossbow in the off hand");
    // 惡魔護甲：武藝改為 1d8 揮砍（武藝骰較大時用武藝骰），命中與傷害 +1；沒穿就不算。
    const demon = { uid: "demon", itemId: "皮甲", quantity: 1, attuned: true, magic: { id: "demon-armor" } };
    const monk = { class: "monk", str: "10", dex: "16", wis: "14", mainHand: "武藝" };
    assert.deepEqual(await magicNumbers({ ...monk, level: "1", armor: "惡魔護甲（皮甲）", ...inventoryOf(demon) }).then(result => result.main), ["+3", "1d8+1揮砍"], "Demon Armor turns unarmed strikes into 1d8 slashing with +1");
    assert.deepEqual(await magicNumbers({ ...monk, level: "5", armor: "惡魔護甲（皮甲）", ...inventoryOf(demon) }).then(result => result.main), ["+4", "1d8+1揮砍"], "Demon Armor and a 1d8 Martial Arts die give 1d8");
    // 骰子與類型由 getUnarmedStrikeChoice() 選（規劃 20.6；withMagicWeaponEffects 不再改武藝）。網站等級上限 8，武藝骰最大 1d8，
    // 直接以較大的骰子確認：武藝骰較大時預設武藝（鈍擊），一樣大時預設魔法物品。
    assert.deepEqual(await page.evaluate(() => {
      const field = document.getElementById("unarmedStrikeSource");
      const saved = field.value;
      field.value = "";
      const demonUnarmed = { dice: "1d8", type: "slashing", label: "惡魔護甲（皮甲）", itemId: "demon-armor" };
      try {
        return [getUnarmedStrikeChoice({ martialArtsDie: "1d10", magicUnarmed: demonUnarmed }).selected.key,
          getUnarmedStrikeChoice({ martialArtsDie: "1d8", magicUnarmed: demonUnarmed }).selected.key,
          withMagicWeaponEffects({ 名稱: "武藝", 傷害: "1d6 鈍擊" }, { unarmed: demonUnarmed }).傷害];
      } finally { field.value = saved; }
    }), ["martial-arts", "item:demon-armor", "1d6 鈍擊"], "a larger Martial Arts die wins; on a tie the magic item is the default");
    assert.deepEqual(await magicNumbers({ ...monk, level: "1", ...inventoryOf(demon) }).then(result => result.main), ["+5", "1d6+3鈍擊"], "Demon Armor in the pack changes nothing");
    // 跑團武器卡：額外傷害可以擲（略過類型文字），魔法武器說明獨立放在攻擊操作下方。
    await magicNumbers({ mainHand: "霜銘（長劍）", ...inventoryOf(frost) });
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.waitForFunction(() => document.querySelector("#tabletop-panel-actions .tabletop-weapon-magic-note")?.textContent.includes("冰點以下"));
    assert.equal(await page.evaluate(() => document.querySelector('#tabletop-panel-actions .tabletop-weapon-fields .tabletop-inline-roll[aria-label*="傷害"]')?.disabled === false || !DiceRoller.isEnabled()), true, "the damage with an extra die stays rollable");
    const mainCard = page.locator('#tabletop-weapon-summary section[aria-label="主手武器攻擊"]');
    const magicNote = await mainCard.locator(".tabletop-weapon-magic-note").boundingBox();
    const frostAttack = await mainCard.locator("[data-weapon-resolution]").boundingBox();
    assert.ok(magicNote.y >= frostAttack.y + frostAttack.height, "magic weapon text follows the attack row");
    await magicNumbers({ mainHand: "臨時武器", "atk-main-note": "   ", ...inventoryOf() });
    await mainCard.getByText("臨時武器", { exact: true }).waitFor();
    assert.equal(await mainCard.locator(".tabletop-weapon-details").count(), 0, "no details for an improvised weapon with a blank note");
    const loneAttack = await mainCard.locator("[data-weapon-resolution]").boundingBox();
    const emptyFooter = await mainCard.locator(".tabletop-weapon-footer").boundingBox();
    assert.ok(Math.abs(loneAttack.width - emptyFooter.width) < 1, "attack fills the row without notes or mastery");
    await magicNumbers({ mainHand: "騎槍", "fighter-weapon-mastery-pick-1": "騎槍", "atk-main-note": "   ",
      ...inventoryOf({ uid: "lance", itemId: "騎槍", quantity: 1 }) });
    await mainCard.getByText("精通：失衡", { exact: true }).waitFor();
    assert.equal(await mainCard.getByText("—", { exact: true }).count(), 0, "an empty note has no placeholder");
    const viewport = page.viewportSize();
    for (const width of [320, 360, 414, 520, 521, 720, 1280]) {
      await page.setViewportSize({ width, height: viewport.height });
      const mastery = await mainCard.locator(".tabletop-weapon-mastery").boundingBox();
      const resolve = await checkResolutionButton(mainCard.locator("[data-weapon-resolution]"));
      if (width <= 520) {
        assert.ok(resolve.top >= mastery.y + mastery.height, `attack follows mastery at ${width}px`);
      } else {
        assert.ok(mastery.y < resolve.bottom && resolve.top < mastery.y + mastery.height, `mastery and attack share a row at ${width}px`);
      }
    }
    await page.setViewportSize(viewport);
    const longNote = "較長的武器備註".repeat(30);
    await magicNumbers({ mainHand: "短矛", "atk-main-note": longNote,
      ...inventoryOf({ uid: "spear", itemId: "短矛", quantity: 1 }) });
    const noteBox = await mainCard.getByText(longNote, { exact: true }).boundingBox();
    const footerBox = await mainCard.locator(".tabletop-weapon-footer").boundingBox();
    const buttons = await mainCard.locator("[data-weapon-resolution]").all();
    const [melee, thrown] = await Promise.all(buttons.map(button => button.boundingBox()));
    assert.ok(melee.y >= noteBox.y + noteBox.height && melee.y === thrown.y, "both controls wrap together below the note");
    assert.ok(Math.abs(melee.width - thrown.width) < 1 && Math.abs(melee.x - footerBox.x) < 1
      && Math.abs(thrown.x + thrown.width - footerBox.x - footerBox.width) < 1, "wrapped controls share the full row");
    await magicNumbers({ mainHand: "短矛", offHand: "盾牌", "atk-main-note": longNote,
      ...inventoryOf({ uid: "spear", itemId: "短矛", quantity: 1 }, { uid: "shield", itemId: "盾牌", quantity: 1 }) });
    const singleAttack = mainCard.getByText("攻擊結算", { exact: true });
    const singleBox = await singleAttack.boundingBox();
    assert.ok(singleBox.y >= noteBox.y + noteBox.height && Math.abs(singleBox.width - footerBox.width) < 1,
      "one-handed spear uses one full-width attack below a long note");
    for (const [weapon, ammo, expected] of [["火繩槍", "子彈，火器", "子彈"], ["投石索", "彈丸，投石索", "彈丸"]]) {
      await magicNumbers({ mainHand: weapon, ...inventoryOf({ uid: "weapon", itemId: weapon, quantity: 1 },
        { uid: "ammo", itemId: ammo, quantity: 20, ammo: true }) });
      await mainCard.getByText(`${expected} 剩 20`, { exact: true }).waitFor();
    }
    // 只追蹤已裝備且符合武器的彈藥。用完仍會擋下攻擊，玩家可補充或卸下。
    // 同品名、同魔法選項可自動換堆，普通與魔法及不同加值各自計算。
    const diceWasOn = await page.evaluate(() => DiceRoller.isEnabled());
    await page.evaluate(([base, extra]) => { applyStateObject({ ...base, ...extra }); DiceRoller.setEnabled(true); }, [magicBase, { mainHand: "長弓", ...inventoryOf(
      { uid: "bow", itemId: "長弓", quantity: 1 },
      { uid: "quiver", itemId: "箭袋", quantity: 1 },
      { uid: "arrows", itemId: "箭矢", quantity: 2, in: "quiver", magic: { id: "ammunition-plus", bonus: 1 }, ammo: true },
      { uid: "plain", itemId: "箭矢", quantity: 20 },
      { uid: "plus2", itemId: "箭矢", quantity: 4, magic: { id: "ammunition-plus", bonus: 2 } },
      { uid: "spare", itemId: "箭矢", quantity: 3, in: "quiver", magic: { id: "ammunition-plus", bonus: 1 } },
      { uid: "bolts", itemId: "弩矢", quantity: 5, magic: { id: "ammunition-plus", bonus: 3 } }) }]);
    const ammoLine = page.locator("#tabletop-panel-actions .tabletop-weapon-ammo");
    await mainCard.getByText("單擲命中或攻擊結算扣 1 枚", { exact: true }).waitFor();
    assert.deepEqual(await mainCard.locator("dt:visible").allInnerTexts(), ["換武器", "單擲命中", "單擲傷害"]);
    assert.deepEqual(await mainCard.locator("button[aria-describedby^=tabletop-weapon-cost-]").evaluateAll(buttons =>
      buttons.map(button => button.getAttribute("aria-label"))), ["擲主手 長弓命中", "主手長弓攻擊結算"]);
    const bowHit = () => page.evaluate(() => document.querySelector('#tabletop-panel-actions [aria-label="擲主手 長弓命中"]').textContent);
    const fireBow = () => page.evaluate(() => document.querySelector('#tabletop-panel-actions [aria-label="擲主手 長弓命中"]').click());
    const waitForToast = pattern => page.locator("#app-toast .app-toast__message").filter({ hasText: pattern }).last().waitFor();
    const history = () => page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
    const expectBlockedBow = async () => {
      const before = await history();
      await page.evaluate(() => AppDialog.dismissToasts());
      await fireBow();
      await waitForToast(/需要箭矢.*補充.*卸下/u);
      assert.equal(await history(), before, "a blocked shot adds no dice roll");
    };
    const stacks = () => page.evaluate(() => Inventory.entries().map(entry => [entry.uid, entry.quantity, entry.in || "", Boolean(entry.ammo)]));
    const expectUntrackedBow = async context => {
      await ammoLine.waitFor({ state: "detached" });
      assert.equal(await mainCard.locator('.tabletop-weapon-cost, [aria-describedby^="tabletop-weapon-cost-"]').count(), 0, context);
      assert.equal(await bowHit(), "+5", context);
      const before = await history();
      const inventory = await stacks();
      await fireBow();
      assert.notEqual(await history(), before, context);
      assert.deepEqual(await stacks(), inventory, context);
    };
    await page.waitForFunction(() => document.querySelector("#tabletop-panel-actions .tabletop-weapon-ammo")?.textContent === "箭矢+1 剩 2");
    assert.equal(await bowHit(), "+6", "the tabletop hit includes the arrow bonus");
    await fireBow();
    await page.waitForFunction(() => document.querySelector("#tabletop-panel-actions .tabletop-weapon-ammo")?.textContent === "箭矢+1 剩 1");
    assert.equal(await page.evaluate(() => Inventory.getEntry("arrows").quantity), 1, "a hit roll uses one arrow");
    await fireBow();
    await page.waitForFunction(() => Inventory.getEquippedAmmo()?.uid === "spare");
    await waitForToast(/箭矢\+1用完了，空的那堆放到身上；改用另一筆箭矢\+1（剩 3）。/u);
    await page.waitForFunction(() => document.querySelector("#tabletop-panel-actions .tabletop-weapon-ammo")?.textContent === "箭矢+1 剩 3");
    assert.deepEqual((await stacks()).filter(([uid]) => ["arrows", "spare"].includes(uid)), [["arrows", 0, "", false], ["spare", 3, "quiver", true]],
      "the empty stack stays as ×0 on the body, the identical stack in the quiver is equipped where it is");
    await page.evaluate(() => Inventory.update("spare", { quantity: 1 }));
    await fireBow();
    await page.waitForFunction(() => Inventory.getEntry("spare")?.quantity === 0);
    await waitForToast(/箭矢\+1用完了.*補充/u);
    await page.waitForFunction(() => document.querySelector("#tabletop-panel-actions .tabletop-weapon-ammo")?.textContent === "箭矢+1 剩 0");
    assert.deepEqual([await page.evaluate(() => Inventory.getEquippedAmmo()?.uid), await bowHit()], ["spare", "+5"], "plain and +2 arrows do not replace +1 arrows, and an empty stack gives no bonus");
    await expectBlockedBow();
    assert.deepEqual(await stacks(), [["bow", 1, "", false], ["quiver", 1, "", false], ["arrows", 0, "", false], ["plain", 20, "", false], ["plus2", 4, "", false], ["spare", 0, "quiver", true], ["bolts", 5, "", false]],
      "nothing is used once the equipped ammunition is empty, and empty stacks are kept");
    await page.evaluate(() => Inventory.setAmmo("spare", false));
    await expectUntrackedBow("unequipping the empty stack permits shots without using arrows in the pack");
    assert.equal(await page.evaluate(() => Inventory.getEntry("spare")?.quantity), 0, "taking off empty ammunition keeps it");
    await page.evaluate(() => Inventory.setAmmo("bolts", true));
    assert.equal(await page.evaluate(() => Inventory.getEquippedAmmo()?.uid), "bolts");
    await expectUntrackedBow("equipped +3 bolts neither block, boost nor supply a longbow shot");
    // 普通箭矢用完時同樣只換普通箭矢，不會換上魔法箭矢。
    await page.evaluate(() => { Inventory.setAmmo("plain", true); Inventory.update("plain", { quantity: 1 }); });
    await page.waitForFunction(() => document.querySelector("#tabletop-panel-actions .tabletop-weapon-ammo")?.textContent === "箭矢 剩 1");
    await fireBow();
    await page.waitForFunction(() => Inventory.getEntry("plain")?.quantity === 0);
    assert.deepEqual(await page.evaluate(() => [Inventory.getEquippedAmmo()?.uid, Inventory.getEntry("plus2").quantity]), ["plain", 4], "plain arrows are not replaced by magic arrows");
    const crafted = { classId: "user-cl-ammo0001", featureId: "user-cl-ammo0001-f1", optionId: "user-cl-ammo0001-f1-o1", expiry: "keep" };
    await magicNumbers({ mainHand: "長弓", ...inventoryOf(bow, arrows({ uid: "crafted-arrow", crafted, quantity: 1, ammo: true }), arrows({ uid: "replacement-arrows", quantity: 4 })) });
    await ammoLine.filter({ hasText: /^箭矢\+1 剩 1$/u }).waitFor();
    await fireBow();
    await page.waitForFunction(() => Inventory.getEquippedAmmo()?.uid === "replacement-arrows");
    assert.deepEqual(await page.evaluate(() => {
      validateCharacterState(collectStateObject());
      return [Boolean(Inventory.getEntry("crafted-arrow")), Inventory.getEquippedAmmo().quantity];
    }), [false, 4], "an expended crafted arrow vanishes and equips the matching stack without consuming it");

    await magicNumbers({ mainHand: "長弓", ...inventoryOf(bow, arrows({ uid: "last-crafted", crafted, quantity: 1, ammo: true })) });
    await ammoLine.filter({ hasText: /^箭矢\+1 剩 1$/u }).waitFor();
    await fireBow();
    await waitForToast(/箭矢\+1用完了.*停止追蹤/u);
    assert.equal(await page.evaluate(() => Inventory.getEquippedAmmo()), null);
    await expectUntrackedBow("the last crafted arrow disappears and the next shot is untracked");

    await magicNumbers({ mainHand: "長弓", ...inventoryOf(bow) });
    await expectUntrackedBow("a longbow can fire with no ammunition in the inventory");
    await magicNumbers({ mainHand: "長弓", __inventory: { version: 1, textOnly: true, items: [] } });
    await expectUntrackedBow("text-only inventory permits the weapon roll");
    assert.deepEqual(await stacks(), [], "text-only inventory does not track ammunition");
    await page.evaluate(on => DiceRoller.setEnabled(on), diceWasOn);
    const hints = extra => page.evaluate(([base, extra]) => {
      applyStateObject({ ...base, ...extra });
      return getActiveMagicEffects().hints.map(hint => `${hint.panel}|${hint.label}|${hint.detail}`);
    }, [magicBase, extra]);
    assert.deepEqual(await hints({ mainHand: "霜銘（長劍）", ...inventoryOf(frost) }), ["overview|霜銘（長劍）|火焰傷害抗性。"], "Frost Brand resists fire while held");
    assert.deepEqual(await hints(inventoryOf(frost)), [], "Frost Brand in the pack gives no resistance");
    const avenger = { ...frost, magic: { id: "holy-avenger" } };
    for (const level of ["16", "17"]) {
      const rows = await hints({ class: "paladin", level, mainHand: "神聖復仇者（長劍）", ...inventoryOf(avenger) });
      assert.deepEqual(rows.map(row => row.split("|")[0]), ["overview", "skills"]);
      assert.ok(rows[0].includes(level === "17" ? "30 呎內" : "10 呎內"));
    }
    const blade = { ...frost, magic: { id: "luck-blade" } };
    assert.deepEqual(await hints(inventoryOf({ ...blade, attuned: false })), []);
    assert.deepEqual((await hints(inventoryOf(blade))).map(row => row.split("|")[0]), ["skills", "weapons", "spells"]);
    assert.deepEqual(await hints(inventoryOf({ uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-dwarvenkind" } })), [
      "overview|矮人腰帶|毒素傷害抗性；黑暗視覺 60 呎；懂矮人語。",
      "skills|矮人腰帶|與矮人、灰矮人互動的魅力（遊說）檢定有優勢；避免或結束中毒狀態的豁免有優勢。"
    ], "structured words make fixed sentences, skill hints go to the skills panel");
    assert.deepEqual(await hints(inventoryOf({ uid: "ring", quantity: 1, worn: true, magic: { id: "ring-of-resistance", damageType: "thunder" } })), ["overview|抗性戒指（雷鳴）|雷鳴傷害抗性。"], "hints can come from the chosen option");
    assert.deepEqual(await hints(inventoryOf({ uid: "axe", itemId: "戰斧", quantity: 1, attuned: true, magic: { id: "berserker-axe" } })).then(list => list.map(item => item.split("|")[0])), ["overview", "skills", "weapons"], "the owned axe warns about saves and attacks on the relevant panels");
    // 情境由玩家確認。只有生效的物品才會詢問，依這次使用的手區分武器，且不把情境當成固定的優劣勢。
    const magicRolls = () => page.evaluate(() => {
      const magic = getActiveMagicEffects();
      const options = (d20Kind, d20Target, attack) => getMagicItemRollOptions(magic, { d20Kind, d20Target, attack, ranged: true }).map(item => item.mode);
      return [options("attack", "attack:main", "weapon"), options("attack", "attack:off", "weapon"),
        options("attack", "", "spell"), options("self-save", "save:con"), options("self-save", "concentration"), options("check", "遊說")];
    });
    const vow = { uid: "vow", itemId: "長弓", quantity: 1, attuned: true, magic: { id: "oathbow" } };
    await hints({ mainHand: "誓仇弓（長弓）", ...inventoryOf(vow) });
    assert.deepEqual(await magicRolls(), [["advantage"], ["disadvantage"], [], [], [], []]);
    await hints({ mainHand: "誓仇弓（長弓）", ...inventoryOf({ ...vow, attuned: false }) });
    assert.deepEqual(await magicRolls(), [[], [], [], [], [], []]);
    await hints({ armor: "惡魔護甲（皮甲）", ...inventoryOf(demon,
      { uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-dwarvenkind" } }) });
    assert.deepEqual(await magicRolls(), [["disadvantage"], ["disadvantage"], ["disadvantage"], ["disadvantage", "advantage"], [], ["advantage"]]);
    assert.deepEqual(await page.evaluate(() => {
      const { advantages, disadvantages, notes } = getTabletopRollSources({ d20Kind: "self-save", d20Target: "save:con" });
      return [advantages, disadvantages, notes.some(note => note.includes("對抗惡魔")), notes.some(note => note.includes("中毒狀態"))];
    }), [[], [], true, true]);
    assert.deepEqual(await hints(inventoryOf({ uid: "boots", quantity: 1, magic: { id: "boots-of-elvenkind" } })), [], "boots in the pack give no advantage");
    assert.deepEqual(await hints(inventoryOf({ uid: "boots", quantity: 1, worn: true, magic: { id: "boots-of-elvenkind" } })), ["overview|精靈之靴|隱匿檢定有優勢。腳步不會發出聲音。"], "worn boots give stealth advantage");
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.waitForFunction(() => document.getElementById("tabletop-overview-rule-summary").textContent.includes("精靈之靴：隱匿檢定有優勢"));
    // 無條件優勢：跑團技能按鈕加「優勢」標籤（先攻格放在數值旁），報讀與滑鼠提示寫出來源；
    // 角色卡不放標籤，改在技能名稱旁放圓框 A（✦ 只留數值類效果），aria-label 與浮層寫「優勢：精靈之靴」。
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    // 基準角色是 5 級戰士（勇士）：跑團的運動另有「運動健將」的優勢標籤（和角色卡同一份來源），這裡等隱匿的標籤出現。
    await page.waitForFunction(() => Array.from(document.querySelectorAll("#tabletop-skill-values .tabletop-skill-value"))
      .some(item => item.querySelector(".tabletop-skill-value__label")?.textContent === "隱匿" && item.querySelector(".magic-advantage-tag")));
    assert.deepEqual(await page.evaluate(() => {
      const tagged = selector => [...document.querySelectorAll(selector)].filter(item => item.querySelector(".magic-advantage-tag"));
      const tabletop = tagged("#tabletop-skill-values .tabletop-skill-value");
      return {
        tabletop: tabletop.map(item => [item.querySelector(".tabletop-skill-value__label").textContent, item.querySelector("button").getAttribute("aria-label").endsWith("；優勢（精靈之靴）")]),
        sheetTags: document.querySelectorAll("#tab-skills .magic-advantage-tag").length,
        sheetEffectTips: document.querySelectorAll("#tab-skills .skill-effect-tip").length,
        // 基準角色是 5 級戰士（勇士），運動另有「運動健將」的 A，這裡只看隱匿。
        sheet: [...document.querySelectorAll("#tab-skills .skill-cell:has(#prof-隱匿) .roll-mode-badge")].map(badge => [badge.closest(".skill-cell")?.querySelector(".skill-tip").textContent, badge.getAttribute("aria-label"), badge.textContent])
      };
    }), { tabletop: [["運動", false], ["隱匿", true]], sheetTags: 0, sheetEffectTips: 0, sheet: [["隱匿", "隱匿，優勢：精靈之靴", "A"]] }, "worn boots tag stealth in tabletop mode and mark it with A on the sheet");
    await hints(inventoryOf({ uid: "boots", quantity: 1, magic: { id: "boots-of-elvenkind" } }));
    await page.waitForFunction(() => document.querySelectorAll("#tab-skills .skill-effect-tip, #tab-skills .skill-cell:has(#prof-隱匿) .roll-mode-badge").length === 0
      && Array.from(document.querySelectorAll("#tabletop-skill-values .magic-advantage-tag"), tag => tag.title).join("|") === "優勢：運動健將（勇士 3 級）");
    await hints({ offHand: "警戒之盾", ...inventoryOf({ uid: "sentinel", itemId: "盾牌", quantity: 1, magic: { id: "sentinel-shield" } }) });
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.waitForFunction(() => document.querySelector("#tabletop-initiative .magic-advantage-tag")?.title.includes("警戒之盾"));
    assert.deepEqual(await page.evaluate(() => [document.querySelector("#tabletop-initiative .magic-advantage-tag").title, document.querySelector("#tabletop-initiative button").getAttribute("aria-label").endsWith("；優勢（運動健將（勇士 3 級）、警戒之盾）"), document.querySelector('#tab-skills .skill-cell:has(#prof-察覺) .roll-mode-badge')?.dataset.tipText,
      document.querySelector('#tab-basic .basic-combat-field .roll-mode-badge[data-skill="先攻"]')?.dataset.tipText]),
      ["優勢：運動健將（勇士 3 級）、警戒之盾", true, "優勢：警戒之盾", "優勢：運動健將（勇士 3 級）、警戒之盾"], "the Sentinel Shield tags initiative and perception, and joins the champion's advantage on initiative in both modes");
    await hints(inventoryOf({ uid: "boots", quantity: 1, worn: true, magic: { id: "boots-of-elvenkind" } }));
    await hints(inventoryOf({ uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-dwarvenkind" } }));
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    await page.waitForFunction(() => document.getElementById("tabletop-defense-summary")?.textContent.includes("矮人腰帶：與矮人、灰矮人互動"));
    await page.evaluate(() => { TabletopMode.setPanel("overview"); TabletopMode.setMode("sheet"); });
    // 屬性有效值的算法：原值 → 加值（各自夾上限、不會降低）→ 與設定值比（setBonus 加在 from 物品的設定值上）→ 取最高。
    assert.deepEqual(await page.evaluate(() => {
      const belt = { label: "腰帶", itemId: "belt-of-giant-strength", set: 21 };
      const hammer = { label: "錘", itemId: "hammer-of-thunderbolts", setBonus: 4, max: 30, from: ["belt-of-giant-strength", "gauntlets-of-ogre-power"] };
      const stone = label => ({ label, itemId: "ioun-stone", bonus: 2, max: 20 });
      const pick = ({ value, sources, changed }) => [value, sources.join("、"), changed];
      return [
        pick(calculateEffectiveAbilityScore("15", [belt])),
        pick(calculateEffectiveAbilityScore("20", [{ ...belt, set: 19 }])),
        pick(calculateEffectiveAbilityScore("19", [stone("石")])),
        pick(calculateEffectiveAbilityScore("20", [stone("石")])),
        pick(calculateEffectiveAbilityScore("15", [stone("石一"), stone("石二")])),
        pick(calculateEffectiveAbilityScore("18", [stone("石"), { ...belt, set: 19 }])),
        pick(calculateEffectiveAbilityScore("15", [belt, hammer])),
        pick(calculateEffectiveAbilityScore("15", [{ ...belt, set: 29 }, hammer])),
        pick(calculateEffectiveAbilityScore("15", [hammer])),
        pick(calculateEffectiveAbilityScore("", [belt]))
      ];
    }), [
      ["21", "腰帶", true], ["20", "", false], ["20", "石", true], ["20", "", false], ["19", "石一、石二", true],
      ["20", "石", true], ["25", "腰帶、錘", true], ["30", "腰帶、錘", true], ["15", "", false], ["", "", false]
    ], "effective ability scores: set, capped bonuses that stack, set bonuses on another item, blank scores");
    // 生效中的物品（已同調且穿戴／手持）改變調整值、技能、豁免、生命值、攻擊與負重；屬性欄與存檔仍是原值。
    // 調整值旁的 ✦ 標記：aria-label 寫出有效值與物品，沒有物品影響時不出現。
    const abilityNumbers = extra => page.evaluate(([base, extra]) => {
      applyStateObject({ ...base, "prof-str": true, "prof-con": true, ...extra });
      const value = id => document.getElementById(id).value;
      return {
        str: [value("str"), document.querySelector("#str-mod .modifier-main").textContent, document.querySelector('.ability-effect-tip[data-ability="str"]')?.getAttribute("aria-label") || ""],
        con: [document.querySelector("#con-mod .modifier-main").textContent, value("hp-display"), value("save-con")],
        checks: [value("skill-運動"), value("save-str"), value("atk-main-hit"), getCarryCapacityPounds()],
        saved: collectStateObject().str
      };
    }, [magicBase, extra]);
    const giantBelt = { uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-giant-strength", giant: "hill" } };
    assert.deepEqual(await abilityNumbers({ mainHand: "長劍", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }) }), {
      str: ["16", "+3", ""], con: ["+1", "39", "+4"], checks: ["+3", "+6", "+6", 240], saved: "16"
    }, "without magic items the sheet uses the raw scores");
    assert.deepEqual(await abilityNumbers({ mainHand: "長劍", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }, giantBelt, { uid: "amulet", quantity: 1, attuned: true, worn: true, magic: { id: "amulet-of-health" } }) }), {
      str: ["16", "+5", "力量有效 21・巨人之力腰帶（山丘）"], con: ["+4", "54", "+7"], checks: ["+5", "+8", "+8", 315], saved: "16"
    }, "the Belt of Giant Strength and Amulet of Health set the effective scores while the fields keep the raw values");
    const strengthOf = async extra => (await abilityNumbers(extra)).str.slice(1);
    assert.deepEqual(await strengthOf(inventoryOf({ ...giantBelt, worn: false })), ["+3", ""], "a belt in the pack does nothing");
    assert.deepEqual(await strengthOf(inventoryOf({ ...giantBelt, attuned: false })), ["+3", ""], "an unattuned belt does nothing");
    const hammerOf = (extra = {}) => ({ uid: "hammer", itemId: "戰錘", quantity: 1, attuned: true, magic: { id: "hammer-of-thunderbolts" }, ...extra });
    assert.deepEqual(await strengthOf({ mainHand: "雷神之錘（戰錘）", ...inventoryOf(hammerOf(), giantBelt) }), ["+7", "力量有效 25・巨人之力腰帶（山丘）、雷神之錘（戰錘）"], "the Hammer of Thunderbolts adds 4 to the belt");
    // 雷神之錘與雷鳴巨棒的屬性效果寫 when: owned：同調就算，不用拿在手上。
    assert.deepEqual(await strengthOf(inventoryOf(hammerOf(), giantBelt)), ["+7", "力量有效 25・巨人之力腰帶（山丘）、雷神之錘（戰錘）"], "the attuned hammer adds without being held");
    assert.deepEqual(await strengthOf(inventoryOf(hammerOf({ attuned: false }), giantBelt)), ["+5", "力量有效 21・巨人之力腰帶（山丘）"], "an unattuned hammer adds nothing");
    assert.deepEqual(await strengthOf(inventoryOf(hammerOf(), { ...giantBelt, worn: false })), ["+3", ""], "the belt still has to be worn for the hammer to add");
    assert.deepEqual(await strengthOf({ mainHand: "雷神之錘（戰錘）", ...inventoryOf(hammerOf()) }), ["+3", ""], "the hammer alone sets nothing");
    assert.deepEqual(await strengthOf({ mainHand: "雷鳴巨棒", ...inventoryOf({ uid: "club", itemId: "巨棒", quantity: 1, attuned: true, magic: { id: "thunderous-greatclub" } }) }), ["+5", "力量有效 20・雷鳴巨棒"], "the Thunderous Greatclub sets Strength 20 while held");
    assert.deepEqual(await strengthOf(inventoryOf({ uid: "club", itemId: "巨棒", quantity: 1, attuned: true, magic: { id: "thunderous-greatclub" } })), ["+5", "力量有效 20・雷鳴巨棒"], "an attuned Thunderous Greatclub in the pack still sets Strength 20");
    assert.deepEqual(await strengthOf(inventoryOf({ uid: "stone", quantity: 1, attuned: true, worn: true, magic: { id: "ioun-stone", kind: "strength" } }, { uid: "gauntlets", quantity: 1, attuned: true, worn: true, magic: { id: "gauntlets-of-ogre-power" } })),
      ["+4", "力量有效 19・食人魔力量護手"], "the higher of a capped bonus (18) and a set value (19) wins");
    assert.deepEqual((await abilityNumbers(inventoryOf({ uid: "dwarf", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-dwarvenkind" } }))).con.slice(0, 2), ["+2", "44"], "the Belt of Dwarvenkind adds 2 Constitution");
    // 力量需求用有效力量：食人魔力量護手讓穿鎖子甲（力量 13）的角色不降速。
    const speedWith = extra => page.evaluate(([base, extra]) => { applyStateObject({ ...base, race: "human", str: "10", armor: "鎖子甲", ...extra }); return document.getElementById("speed-display").value; }, [magicBase, extra]);
    const mail = { uid: "mail", itemId: "鎖子甲", quantity: 1 };
    assert.deepEqual([await speedWith(inventoryOf(mail)), await speedWith(inventoryOf(mail, { uid: "gauntlets", quantity: 1, attuned: true, worn: true, magic: { id: "gauntlets-of-ogre-power" } }))], ["20", "30"], "the armor Strength requirement reads the effective Strength");
    // 第 4 步：技能、檢定、熟練加值、生命值、AC、護甲與武器熟練、速度（內容檔 effects；不改玩家的欄位原值）。
    const worn = (uid, id, extra = {}) => ({ uid, quantity: 1, worn: true, attuned: true, magic: { id, ...extra } });
    const sheetNumbers = extra => page.evaluate(([base, extra]) => {
      applyStateObject({ ...base, race: "human", "speed-input": "30", ...extra });
      const value = id => document.getElementById(id).value;
      const summary = document.getElementById("equipment-loadout-summary-content").textContent;
      return {
        checks: [value("skill-巧手"), value("skill-運動"), value("save-dex"), value("save-str"), value("passive-perception"), value("initiative-input")],
        attack: value("atk-main-hit"), hp: value("hp-display"), ac: value("ac-display"), speed: value("speed-display"),
        warnings: ["未熟練", "力量需求", "懲罰"].filter(text => summary.includes(text))
      };
    }, [magicBase, extra]);
    const plain = await sheetNumbers({ mainHand: "長劍", "prof-str": true, ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }) });
    assert.deepEqual(plain.checks, ["+2", "+3", "+2", "+6", "10", "+2"], "baseline checks without magic items");
    assert.deepEqual((await sheetNumbers({ ...inventoryOf(worn("gloves", "gloves-of-thievery")) })).checks[0], "+7", "Gloves of Thievery add 5 to Sleight of Hand while worn");
    assert.deepEqual((await sheetNumbers({ ...inventoryOf({ ...worn("gloves", "gloves-of-thievery"), worn: false }) })).checks[0], "+2", "Gloves of Thievery in the pack add nothing");
    // 幸運石：技能（含被動察覺）、豁免與先攻 +1（先攻是使用者決定），PDF 先攻欄同一個數字。
    const luckstone = { uid: "luck", quantity: 1, attuned: true, magic: { id: "stone-of-good-luck" } };
    assert.deepEqual((await sheetNumbers({ "prof-str": true, ...inventoryOf(luckstone) })).checks,
      ["+3", "+4", "+3", "+7", "11", "+3"], "the Stone of Good Luck adds 1 to skills, passive Perception, saves and initiative");
    assert.equal(await page.evaluate(() => buildPdfFieldPayload(collectStateObject()).initiative1), "+3", "the PDF initiative box includes the Stone of Good Luck");
    assert.deepEqual((await sheetNumbers(inventoryOf({ ...luckstone, attuned: false }))).checks[5], "+2", "an unattuned Stone of Good Luck adds nothing to initiative");
    // 艾恩石（精進）：熟練加值 +1，熟練的豁免與武器攻擊跟著變。
    const masteryNumbers = await sheetNumbers({ mainHand: "長劍", "prof-str": true, ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }, worn("stone", "ioun-stone", { kind: "mastery" })) });
    assert.deepEqual([masteryNumbers.checks[3], masteryNumbers.attack, plain.attack, await page.evaluate(() => getProficiencyBonus())], ["+7", "+7", "+6", 4], "the Ioun Stone of Mastery raises the proficiency bonus by 1");
    for (const [race, choice] of [["dragonborn", "red_fire"], ["goliath", "stone"]]) {
      const uses = await page.evaluate(({ race, choice }) => {
        const rules = getRaceRules(race);
        const resource = rules.traits.find(trait => trait.resource?.kind === "checkboxes").resource;
        const state = { ...collectStateObject(), race, level: "17", [rules.choice.id]: choice,
          __raceResourcesUsed: { [resource.key]: 6 } };
        applyStateObject(state);
        const action = { resourceKey: resource.container };
        const { maximum, remaining } = TabletopActions.getActionResourceState(action);
        document.getElementById(resource.checkbox + "7")?.click();
        const saved = collectStateObject();
        applyStateObject(saved);
        const loaded = TabletopActions.getActionResourceState(action).remaining;
        const rest = TabletopMode.commitRest("longRest", {}, TabletopMode.getRestContext().token);
        return [getProficiencyBonus(), maximum, remaining, saved.__raceResourcesUsed[resource.key],
          loaded, rest.ok, TabletopActions.getActionResourceState(action).remaining];
      }, { race, choice });
      assert.deepEqual(uses, [7, 7, 1, 7, 0, true, 7], `${race} can spend, reload and recover all seven uses with the Ioun Stone of Mastery`);
    }
    const freeCasts = await page.evaluate(state => {
      applyStateObject(state);
      const controls = () => getSpellFreeUseControls(SpellManagement.getSheetEntries({ availableOnly: true })
        .find(entry => entry.spellId === "speak-with-animals"));
      controls()[0].canonical.click();
      const usage = () => [controls().length, controls().filter(item => item.canonical.checked).length];
      const before = usage();
      Inventory.setAttuned("stone", true);
      const attuned = usage();
      Inventory.setWorn("stone", false);
      return [before, attuned, usage()];
    }, { ...magicBase, race: "gnome", "gnome-lineage": "forest_gnome",
      ...inventoryOf({ uid: "stone", quantity: 1, magic: { id: "ioun-stone", kind: "mastery" } }) });
    assert.deepEqual(freeCasts, [[3, 1], [4, 1], [3, 1]], "forest gnome free casts track proficiency changes without losing spent uses");
    // 狂戰斧：同調就每級 +1 生命值上限（不用拿在手上）。
    const axe = { uid: "axe", itemId: "戰斧", quantity: 1, attuned: true, magic: { id: "berserker-axe" } };
    assert.deepEqual([(await sheetNumbers(inventoryOf(axe))).hp, (await sheetNumbers(inventoryOf({ ...axe, attuned: false }))).hp, plain.hp], ["44", "39", "39"], "the attuned Berserker Axe adds 1 hit point per level");
    // 射手護腕：長弓、短弓熟練（法師）；精靈鏈甲：視為受過訓練；祕銀護甲：沒有力量需求與隱匿劣勢。
    const bowWizard = extra => sheetNumbers({ class: "wizard", mainHand: "長弓", ...inventoryOf({ uid: "bow", itemId: "長弓", quantity: 1 }, ...extra) });
    assert.deepEqual([(await bowWizard([])).attack, (await bowWizard([])).warnings, (await bowWizard([worn("bracers", "bracers-of-archery")])).attack, (await bowWizard([worn("bracers", "bracers-of-archery")])).warnings],
      ["+2", ["未熟練"], "+5", []], "Bracers of Archery grant longbow proficiency");
    const armorNamed = (id, base) => page.evaluate(([id, base]) => MagicItemCatalog.getDisplayName(id, { base }), [id, base]);
    const elvenChain = await armorNamed("elven-chain", "鎖子甲");
    const mithral = await armorNamed("mithral-armor", "鎖子甲");
    assert.deepEqual((await sheetNumbers({ class: "wizard", armor: elvenChain, ...inventoryOf({ uid: "mail", itemId: "鎖子甲", quantity: 1, magic: { id: "elven-chain" } }) })).warnings, ["力量需求", "懲罰"], "Elven Chain counts as trained armor");
    assert.deepEqual((await sheetNumbers({ class: "wizard", armor: "鎖子甲", ...inventoryOf({ uid: "mail", itemId: "鎖子甲", quantity: 1 }) })).warnings, ["未熟練", "力量需求", "懲罰"], "plain chain mail still warns a wizard");
    const mithralSheet = await sheetNumbers({ str: "10", armor: mithral, ...inventoryOf({ uid: "mail", itemId: "鎖子甲", quantity: 1, magic: { id: "mithral-armor" } }) });
    assert.deepEqual([mithralSheet.speed, mithralSheet.warnings], ["30", []], "Mithral Armor has no Strength requirement or stealth disadvantage");
    // 圓框 A／D（getRollModeMarks）：永久、無條件的優勢與劣勢標在角色卡文字右側，依畫面順序列出；同時有優勢與劣勢時抵銷。
    const rollMarks = extra => page.evaluate(([base, extra]) => {
      applyStateObject({ ...base, race: "", subclass: "", "weapon-attack-automation": true, ...extra });
      return new Promise(resolve => setTimeout(resolve)).then(() => [...document.querySelectorAll(".roll-mode-badge")].map((badge) => {
        const hand = badge.closest(".weapon-attack-card")?.getAttribute("aria-labelledby").replace(/^atk-|-title$/gu, "");
        return `${hand ? `${hand}:` : ""}${badge.dataset.skill}|${badge.textContent}|${badge.dataset.tipText}`;
      }));
    }, [magicBase, extra]);
    const mailItem = { uid: "mail", itemId: "鎖子甲", quantity: 1 };
    const untrained = "劣勢：未受訓的護甲（鎖子甲）";
    assert.deepEqual(await rollMarks({ class: "wizard", armor: "鎖子甲", mainHand: "長劍", ...inventoryOf(mailItem, { uid: "sword", itemId: "長劍", quantity: 1 }) }), [
      `先攻|D|${untrained}`, `力量檢定|D|${untrained}`, `敏捷檢定|D|${untrained}`, `力量豁免|D|${untrained}`, `敏捷豁免|D|${untrained}`,
      `運動|D|${untrained}`, `體操|D|${untrained}`, `巧手|D|${untrained}`, "隱匿|D|劣勢：隱匿劣勢（鎖子甲）、未受訓的護甲（鎖子甲）", `main:命中|D|${untrained}`
    ], "untrained armor gives disadvantage to Strength and Dexterity checks, saves, initiative and attacks");
    assert.deepEqual(await rollMarks({ class: "wizard", armor: elvenChain, ...inventoryOf({ ...mailItem, magic: { id: "elven-chain" } }) }), [`隱匿|D|劣勢：隱匿劣勢（${elvenChain}）`], "Elven Chain counts as trained but keeps the stealth disadvantage");
    assert.deepEqual(await rollMarks({ level: "2", armor: mithral, ...inventoryOf({ ...mailItem, magic: { id: "mithral-armor" } }) }), [], "Mithral Armor has no stealth disadvantage");
    assert.deepEqual(await rollMarks({ level: "2", armor: "鎖子甲", ...inventoryOf(mailItem, worn("boots", "boots-of-elvenkind")) }), [], "boots of elvenkind cancel the chain mail's stealth disadvantage");
    // 7 級野蠻人（侏儒）穿環甲：野性直覺的先攻 A 與未受訓護甲的 D 抵銷；侏儒狡黠給智力、感知、魅力豁免 A；巨劍力量未達 13。
    const ringUntrained = "劣勢：未受訓的護甲（環甲）";
    assert.deepEqual(await rollMarks({ class: "barbarian", level: "7", race: "gnome", str: "12", armor: "環甲", mainHand: "巨劍", ...inventoryOf({ uid: "ring", itemId: "環甲", quantity: 1 }, { uid: "sword", itemId: "巨劍", quantity: 1 }) }), [
      `力量檢定|D|${ringUntrained}`, `敏捷檢定|D|${ringUntrained}`, `力量豁免|D|${ringUntrained}`, `敏捷豁免|D|${ringUntrained}`,
      "智力豁免|A|優勢：侏儒狡黠（侏儒）", "感知豁免|A|優勢：侏儒狡黠（侏儒）", "魅力豁免|A|優勢：侏儒狡黠（侏儒）",
      `運動|D|${ringUntrained}`, `體操|D|${ringUntrained}`, `巧手|D|${ringUntrained}`, "隱匿|D|劣勢：隱匿劣勢（環甲）、未受訓的護甲（環甲）",
      "main:命中|D|劣勢：未受訓的護甲（環甲）、重型武器（巨劍），力量未達 13"
    ], "barbarian, gnome and untrained heavy armor marks");
    // 點豁免的圓框只開說明，不切換熟練。
    const tabBeforeSaveBadge = await page.evaluate(() => document.querySelector(".tab-content:not([hidden])")?.id.replace(/^tab-/u, "") || "");
    await page.evaluate(() => showTab("skills"));
    const intSave = await page.isChecked("#prof-int");
    await page.locator('.save-name .roll-mode-badge[data-skill="智力豁免"]').click();
    assert.deepEqual([await page.isChecked("#prof-int"), await page.locator("#skillPopup .title").textContent(), (await page.locator("#skillPopup .monster-detail-line").textContent()).trim()],
      [intSave, "智力豁免", "優勢：侏儒狡黠（侏儒）"], "the save badge opens the popup without toggling proficiency");
    await page.keyboard.press("Escape");
    if (tabBeforeSaveBadge) await page.evaluate(tab => showTab(tab), tabBeforeSaveBadge);
    assert.deepEqual(await rollMarks({ class: "barbarian", level: "6", race: "", armor: "" }), [], "Feral Instinct starts at level 7");
    // 勇士 3 級：運動與先攻 A；長弓是重型遠程武器，敏捷未達 13 時命中 D；力量或敏捷空白、武器攻擊自動化關閉時不判斷重型武器。
    const champion = { class: "fighter", subclass: "champion", level: "3", dex: "12", armor: "鎖子甲", mainHand: "長弓", ...inventoryOf(mailItem, { uid: "bow", itemId: "長弓", quantity: 1 }) };
    const championMarks = ["先攻|A|優勢：運動健將（勇士 3 級）", "運動|A|優勢：運動健將（勇士 3 級）", "隱匿|D|劣勢：隱匿劣勢（鎖子甲）"];
    assert.deepEqual(await rollMarks(champion), [...championMarks, "main:命中|D|劣勢：重型武器（長弓），敏捷未達 13"], "champion marks and a heavy ranged weapon below Dexterity 13");
    assert.deepEqual(await rollMarks({ ...champion, str: "" }), championMarks, "no heavy weapon mark until both Strength and Dexterity have numbers");
    assert.deepEqual(await rollMarks({ ...champion, "weapon-attack-automation": false }), championMarks, "no heavy weapon mark while weapon automation is off");
    assert.deepEqual(await rollMarks({ ...champion, level: "2" }), ["隱匿|D|劣勢：隱匿劣勢（鎖子甲）", "main:命中|D|劣勢：重型武器（長弓），敏捷未達 13"], "Remarkable Athlete starts at level 3");
    // 用感知或魅力攻擊的那一手（橡棍術、契約武器）不受未受訓護甲影響。
    assert.deepEqual(await page.evaluate(() => Object.keys(getRollModeMarks({ armor: { name: "環甲", trained: false }, hands: [{ key: "main", attackAbility: "wis" }, { key: "off", attackAbility: "dex" }] })).filter(key => key.startsWith("attack:"))),
      ["attack:off"], "only Strength and Dexterity attacks get the untrained armor disadvantage");
    await page.evaluate(() => { document.getElementById("weapon-attack-automation").checked = true; });
    // 大法師法袍：沒穿護甲時基礎 AC 15＋敏捷（可以用盾牌）；穿護甲時不算。
    const archmagiRobe = worn("robe", "robe-of-the-archmagi");
    assert.deepEqual([
      (await sheetNumbers({ class: "wizard", ...inventoryOf(archmagiRobe) })).ac,
      (await sheetNumbers({ class: "wizard", ...inventoryOf({ ...archmagiRobe, worn: false }) })).ac,
      (await sheetNumbers({ class: "fighter", offHand: "盾牌", ...inventoryOf(archmagiRobe, { uid: "shield", itemId: "盾牌", quantity: 1 }) })).ac,
      (await sheetNumbers({ class: "fighter", armor: "皮甲", ...inventoryOf(archmagiRobe, { uid: "leather", itemId: "皮甲", quantity: 1 }) })).ac
    ], ["17", "12", "19", "13"], "the Robe of the Archmagi sets an unarmored base AC of 15 plus Dexterity");
    // 跑跳之靴：速度至少 30，不因護甲力量需求降速。
    const boots = worn("boots", "boots-of-striding-and-springing");
    assert.deepEqual([
      (await sheetNumbers({ "speed-input": "25", ...inventoryOf(boots) })).speed,
      (await sheetNumbers({ "speed-input": "25", ...inventoryOf({ ...boots, worn: false }) })).speed,
      (await sheetNumbers({ str: "10", armor: "鎖子甲", ...inventoryOf(boots, mail) })).speed,
      (await sheetNumbers({ "speed-input": "35", ...inventoryOf(boots) })).speed
    ], ["30", "25", "30", "35"], "Boots of Striding and Springing keep the speed at least 30 and ignore the armor Strength requirement");
    // 裝備摘要的「魔法物品」列寫出加值來源。
    await sheetNumbers(inventoryOf(worn("gloves", "gloves-of-thievery"), worn("stone", "ioun-stone", { kind: "mastery" }), axe));
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("#equipment-loadout-summary-content .equipment-summary-row"), row => row.textContent).filter(text => text.includes("巧手+5") || text.includes("熟練加值+1") || text.includes("生命值上限每級+1")).length > 0), true, "the summary lists the new magic bonuses");
    // 技能頁的 ✦：技能專屬的效果（技能加值；優勢改用圓框 A）在技能名稱旁，同一技能多個來源寫在同一個浮層；
    // 所有檢定與熟練加值只在「技能」標題旁放一個；點了開規則說明浮層。沒有物品時都不出現。
    const skillTips = extra => page.evaluate(([base, extra]) => {
      applyStateObject({ ...base, ...extra });
      return {
        cells: [...document.querySelectorAll("#tab-skills .skill-cell .skill-effect-tip")].map(tip => [tip.dataset.skill, tip.dataset.tipText]),
        heading: document.querySelector("#skill-bonus-section h3 .skill-effect-tip")?.dataset.tipText || ""
      };
    }, [magicBase, extra]);
    assert.deepEqual(await skillTips(inventoryOf()), { cells: [], heading: "" }, "no ✦ on the skills page without magic items");
    assert.deepEqual(await skillTips(inventoryOf({ ...worn("gloves", "gloves-of-thievery"), attuned: false }, worn("elven", "cloak-of-elvenkind"), { ...worn("boots", "boots-of-elvenkind"), attuned: false }, luckstone, worn("stone", "ioun-stone", { kind: "mastery" }))), {
      cells: [["巧手", "+5・竊賊手套"]],
      heading: "所有屬性檢定 +1・幸運石；熟練加值 +1・艾恩石（精進）"
    }, "skill-specific effects mark that skill, effects on every skill mark the heading");
    const tabBeforeSkills = await page.evaluate(() => document.querySelector(".tab-content:not([hidden])")?.id.replace(/^tab-/u, "") || "");
    await page.evaluate(() => showTab("skills"));
    await page.locator("#skill-bonus-section h3 .skill-effect-tip").click();
    assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.getElementById("skillPopup")).display, document.querySelector("#skillPopup .title").textContent, document.querySelector("#skillPopup .monster-detail-line").textContent.trim()]),
      ["block", "技能", "所有屬性檢定 +1・幸運石；熟練加值 +1・艾恩石（精進）"], "the heading ✦ opens the rule popup");
    await page.keyboard.press("Escape");
    if (tabBeforeSkills) await page.evaluate(tab => showTab(tab), tabBeforeSkills);
    // 自動計算關閉時，技能欄是玩家手填的數字，加上竊賊手套也不變。
    assert.deepEqual(await page.evaluate(([base, inventory]) => {
      applyStateObject({ ...base, "auto-calculate-key-stats-toggle": false, "skill-巧手": "+1" });
      applyStateObject({ ...base, "auto-calculate-key-stats-toggle": false, "skill-巧手": "+1", ...inventory });
      const manual = document.getElementById("skill-巧手").value;
      // 還原成自動計算（不經開關的確認視窗）。
      document.getElementById("auto-calculate-key-stats-toggle").checked = true;
      writeDerivedChecks();
      syncAutomaticKeyStatsMode();
      return manual;
    }, [magicBase, inventoryOf(worn("gloves", "gloves-of-thievery"))]), "+1", "manual skill values stay when automatic calculation is off");
    // 自動計算關閉時，先攻欄是玩家手填的數字，加上幸運石也不變。
    assert.deepEqual(await page.evaluate(([base, inventory]) => {
      applyStateObject({ ...base, "auto-calculate-key-stats-toggle": false, "initiative-input": "+0" });
      applyStateObject({ ...base, "auto-calculate-key-stats-toggle": false, "initiative-input": "+0", ...inventory });
      const manual = document.getElementById("initiative-input").value;
      document.getElementById("auto-calculate-key-stats-toggle").checked = true;
      writeDerivedChecks();
      syncAutomaticKeyStatsMode();
      return manual;
    }, [magicBase, inventoryOf(luckstone)]), "+0", "a manual initiative stays when automatic calculation is off");
    // 跑團：速度格第二行小字寫出游泳、攀爬、飛行（多來源取最大，等於速度的跟著目前速度；第一行是步行），屬性檢定按鈕加上幸運石。
    // 回傳「第一行｜第二行」（沒有第二行時只有第一行）。
    const tabletopSpeed = async extra => {
      await page.evaluate(([base, extra]) => { applyStateObject({ ...base, "speed-input": "30", ...extra }); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); }, [magicBase, extra]);
      return page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(() => {
        const speed = document.getElementById("tabletop-speed");
        const extraLine = speed.querySelector(".tabletop-speed-extra")?.textContent || "";
        resolve([speed.textContent.replace(extraLine, "").trim(), extraLine].filter(Boolean).join("｜"));
      }, 50))));
    };
    assert.equal(await tabletopSpeed(inventoryOf(worn("gloves", "gloves-of-swimming-and-climbing"), worn("manta", "cloak-of-the-manta-ray"), { uid: "ring", quantity: 1, worn: true, magic: { id: "ring-of-swimming" } })),
      "30 呎｜游泳 60・攀爬 30", "tabletop speed lists swim and climb speeds on a second line, the largest source wins");
    assert.equal(await tabletopSpeed(inventoryOf(worn("ring", "ring-of-elemental-command", { element: "air" }))), "30 呎｜飛行 30（懸停）", "the Ring of Air Elemental Command flies at the walking speed and hovers");
    assert.equal(await tabletopSpeed(inventoryOf({ ...worn("gloves", "gloves-of-swimming-and-climbing"), worn: false })), "30 呎", "unworn items add no movement");
    await tabletopSpeed(inventoryOf({ uid: "luck", quantity: 1, attuned: true, magic: { id: "stone-of-good-luck" } }));
    await page.waitForFunction(() => document.querySelector("#tabletop-ability-modifiers .tabletop-ability-modifier__source")?.textContent === "(幸運石)");
    assert.deepEqual(await page.evaluate(() => {
      const strength = document.querySelector("#tabletop-ability-modifiers .tabletop-ability-modifier");
      return [strength.querySelector(".tabletop-ability-modifier__value").textContent, document.querySelector("#str-mod .modifier-main").textContent];
    }), ["+4", "+3"], "the tabletop ability check adds the Stone of Good Luck while the sheet modifier stays");
    assert.deepEqual(await page.evaluate(() => {
      const button = document.querySelector("#tabletop-initiative button");
      return [button.textContent.trim(), document.getElementById("initiative-input").value];
    }), ["+3", "+3"], "tabletop initiative uses the same number with the Stone of Good Luck");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    // 第 5 步：魔法物品的能力依動作類型放在跑團的動作、附贈、反應頁；扣次數的按鈕在物品名稱後寫剩餘次數，不夠時變灰；
    // 使用時扣那件物品的池（固定花費先確認，可變花費選次數）；沒拿在手上的魔杖沒有按鈕；可以在「管理」隱藏。
    await page.evaluate(([base]) => {
      // 同調最多 3 件（盾牌、靴子、排笛）；魔術袋不用同調，能力寫 when: owned，帶著就能用。
      applyStateObject({ ...base, mainHand: "", offHand: "騎士之盾", __inventory: { version: 1, items: [
        { uid: "bag", quantity: 1, magic: { id: "bag-of-tricks" }, charges: { tricks: 1 } },
        { uid: "shield", itemId: "盾牌", quantity: 1, attuned: true, magic: { id: "shield-of-the-cavalier" }, charges: { "protective-field": 0 } },
        { uid: "boots", quantity: 1, attuned: true, worn: true, magic: { id: "boots-of-speed" } },
        { uid: "pipes", quantity: 1, attuned: true, magic: { id: "pipes-of-the-sewers" } },
        { uid: "wand", quantity: 1, magic: { id: "wand-of-paralysis" } }
      ] } });
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions");
    }, [magicBase]);
    const itemButtons = mode => page.evaluate(async (mode) => {
      document.getElementById(`tabletop-action-tab-${mode}`).click();
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 30)));
      return [...document.querySelectorAll(`#tabletop-action-panel-${mode} [data-action-option-key^="magic-item-"]`)]
        .map(button => [button.dataset.actionOptionKey, button.textContent, button.classList.contains("is-depleted")]);
    }, mode);
    assert.deepEqual(await itemButtons("action"), [
      ["magic-item-bag-of-tricks-pull", "拉出生物魔術袋1/3", false],
      ["magic-item-shield-of-the-cavalier-bash", "強力盾擊騎士之盾", false]
    ], "action page lists magic and attack actions of active items; the wand not in hand has no button");
    assert.deepEqual(await itemButtons("bonus"), [
      ["magic-item-boots-of-speed-click-heels", "敲擊靴跟速度之靴10/10", false],
      ["magic-item-pipes-of-the-sewers-call-rats", "召來鼠群喚鼠排笛3/3", false]
    ], "bonus page lists bonus actions with their remaining uses");
    assert.deepEqual(await itemButtons("reaction"), [["magic-item-shield-of-the-cavalier-protective-field", "防護力場騎士之盾0/1", true]],
      "a pool at 0 greys the button but keeps it");
    await page.locator('[data-action-option-key="magic-item-shield-of-the-cavalier-protective-field"]').click();
    assert.equal(await page.locator("#tabletop-action-panel-reaction .tabletop-action-resource-use").isDisabled(), true, "an empty pool cannot be used");
    await page.locator("#tabletop-action-tab-action").click();
    await page.locator('[data-action-option-key="magic-item-bag-of-tricks-pull"]').click();
    assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /魔法動作：從袋中拉出[\s\S]*消耗 1 次毛茸茸的東西 · 剩餘 1\/3/u);
    await page.locator("#tabletop-action-panel-action .tabletop-action-resource-use").click();
    await page.getByRole("button", { name: "使用能力", exact: true }).last().click();
    await page.waitForFunction(() => Inventory.getEntry("bag").charges?.tricks === 0);
    await page.waitForFunction(() => document.querySelector('[data-action-option-key="magic-item-bag-of-tricks-pull"]')?.classList.contains("is-depleted"));
    await page.locator("#tabletop-action-tab-bonus").click();
    await page.locator('[data-action-option-key="magic-item-pipes-of-the-sewers-call-rats"]').click();
    await page.locator("#tabletop-action-panel-bonus .tabletop-action-resource-use").click();
    const costSelect = page.locator(".app-dialog select");
    assert.deepEqual(await costSelect.locator("option").allTextContents(), ["1 次", "2 次", "3 次"], "variable costs offer every amount the pool can pay");
    await costSelect.selectOption("2");
    await page.getByRole("button", { name: "使用能力", exact: true }).last().click();
    await page.waitForFunction(() => Inventory.getEntry("pipes").charges?.charges === 1);
    await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:magic-item-boots-of-speed-click-heels", true));
    assert.deepEqual((await itemButtons("bonus")).map(([key]) => key), ["magic-item-pipes-of-the-sewers-call-rats"], "item buttons can be hidden with the usual preference key");
    await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:magic-item-boots-of-speed-click-heels", false));
    // 第 5b 步：沒有次數池的物品也有按鈕（只有說明）；穿戴類要穿上，沒有 use 的寫 when: owned（帶著就算），手持類要拿在手上。
    await page.evaluate(([base]) => {
      applyStateObject({ ...base, mainHand: "", offHand: "", __inventory: { version: 1, items: [
        { uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-invisibility" } },
        { uid: "rod", quantity: 1, magic: { id: "immovable-rod" } },
        { uid: "rope", quantity: 1, magic: { id: "rope-of-entanglement" } },
        { uid: "spell-ring", quantity: 1, attuned: true, magic: { id: "ring-of-spell-turning" } }
      ] } });
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions");
    }, [magicBase]);
    assert.deepEqual([(await itemButtons("action")).map(([key, text]) => [key, text]), (await itemButtons("bonus")).map(([key, text]) => [key, text]), (await itemButtons("reaction")).map(([key]) => key)], [
      [["magic-item-ring-of-invisibility-vanish", "隱形隱形戒指"], ["magic-item-immovable-rod-button", "按下按鈕不動權杖"]],
      [["magic-item-ring-of-invisibility-appear", "重新現身隱形戒指"]],
      []
    ], "step 5b: description-only item buttons follow use (worn ring, carried rod); a rope not in hand and an unworn ring have none");
    await page.locator("#tabletop-action-tab-action").click();
    await page.locator('[data-action-option-key="magic-item-immovable-rod-button"]').click();
    assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-resource-use").count(), 0, "buttons without a pool only show their description");
    // 第 6 步：從物品施放的法術（含念珠項鍊的附贈動作法術）不在動作／附贈／反應頁，而在法術頁的「物品」分組。
    await page.evaluate(([base]) => {
      applyStateObject({ ...base, mainHand: "威力法杖", offHand: "", __inventory: { version: 1, items: [
        { uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id: "staff-of-power" } },
        { uid: "beads", quantity: 1, attuned: true, worn: true, magic: { id: "necklace-of-prayer-beads" } }
      ] } });
      TabletopMode.setPanel("actions");
    }, [magicBase]);
    assert.deepEqual((await itemButtons("action")).map(([key]) => key), ["magic-item-staff-of-power-retributive-strike"], "item spells are not action buttons");
    assert.deepEqual(await itemButtons("bonus"), [], "bonus-action item spells stay on the spell page");
    assert.equal(await page.evaluate(() => TabletopSpells.getItemSpellEntries().length), 15, "the staff's 9 spells and the beads' 6 spells are item spells");
    // 第 6c 步：自訂物品的「其他用法」照內建能力：依類型放在附贈頁，key 是 magic-item-<作品 ID>-u<n>，物品名稱只寫作品名稱（不帶「(自訂)」）；
    // 名稱與說明是純文字；可以多花時選這次花幾次，扣作品的次數池；隱藏偏好照常。
    await page.evaluate(async ([base]) => {
      await UserContent.replaceLibrary({ version: 1, feats: [], items: [{ id: "user-item-use6c001", kind: "wondrous", name: "星塵魔杖", rarity: "rare", use: "held",
        pool: { label: "充能", max: 4, recover: "dawn" },
        uses: [{ n: 2, name: "閃<b>爍", type: "bonus", cost: 1, maxCost: 3, text: "杖尖亮起<img src=x onerror=\"window.__useXss=1\">星光。" }], actionSeq: 2 }] });
      applyStateObject({ ...base, mainHand: "星塵魔杖(自訂)", offHand: "", __inventory: { version: 1, items: [{ uid: "star", quantity: 1, magic: { id: "user-item-use6c001" } }] } });
      TabletopMode.setPanel("actions");
    }, [magicBase]);
    assert.deepEqual(await itemButtons("bonus"), [["magic-item-user-item-use6c001-u2", "閃<b>爍星塵魔杖4/4", false]], "a custom item's use is a bonus-page button named after the work");
    await page.locator('[data-action-option-key="magic-item-user-item-use6c001-u2"]').click();
    assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText(), /附贈動作：杖尖亮起<img src=x onerror="window\.__useXss=1">星光。[\s\S]*消耗 1～3 次充能 · 剩餘 4\/4/u);
    await page.locator("#tabletop-action-panel-bonus .tabletop-action-resource-use").click();
    await page.locator(".app-dialog select").selectOption("2");
    await page.getByRole("button", { name: "使用能力", exact: true }).last().click();
    await page.waitForFunction(() => Inventory.getEntry("star").charges?.charges === 2);
    assert.deepEqual(await page.evaluate(() => [window.__useXss, document.querySelectorAll("#tabletop-action-panel-bonus img, #tabletop-action-panel-bonus b").length]), [undefined, 0],
      "the custom use's name and text stay plain text");
    await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:magic-item-user-item-use6c001-u2", true));
    assert.deepEqual(await itemButtons("bonus"), [], "a custom item's use can be hidden with the usual preference key");
    await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:magic-item-user-item-use6c001-u2", false));
    await removeUsedWork(page, () => UserContent.replaceLibrary({ version: 1, feats: [] }));
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    // 點 ✦ 在規則說明浮層顯示有效值與物品。
    await abilityNumbers(inventoryOf(giantBelt));
    const previousTab = await page.evaluate(() => document.querySelector(".tab-content:not([hidden])")?.id.replace(/^tab-/u, "") || "");
    await page.evaluate(() => showTab("basic"));
    await page.locator('.ability-effect-tip[data-ability="str"]').click();
    assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.getElementById("skillPopup")).display, document.querySelector("#skillPopup .title").textContent, document.querySelector("#skillPopup .content").textContent.replace(/\s+/gu, "")]),
      ["block", "力量", "力量有效21・巨人之力腰帶（山丘）"], "the marker opens the rule popup with the effective score and its source");
    await page.keyboard.press("Escape");
    if (previousTab) await page.evaluate(tab => showTab(tab), previousTab);
    // 屬性欄可以輸入到 30；購點與擲屬性的規則不變。
    assert.deepEqual(await page.evaluate(() => {
      const field = document.getElementById("str");
      const type = value => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); return field.value; };
      const result = [type("25"), document.querySelector("#str-mod .modifier-main").textContent, type("35")];
      type("16");
      return result;
    }), ["25", "+7", "30"], "ability fields accept up to 30");
    // 跑團模式的屬性調整值比照形態標記寫出物品名稱（在擲骰按鈕之外），數值不帶角色卡的 ✦。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
    await page.waitForFunction(() => document.querySelector("#tabletop-ability-modifiers .tabletop-ability-modifier__source")?.textContent === "(巨人之力腰帶（山丘）)");
    assert.deepEqual(await page.evaluate(() => {
      const marked = document.querySelector("#tabletop-ability-modifiers .tabletop-ability-modifier__source").closest(".tabletop-ability-modifier");
      return [marked.querySelector(".tabletop-ability-modifier__value").textContent, document.querySelectorAll("#tabletop-ability-modifiers .tabletop-ability-modifier__source").length];
    }), ["+5", 1], "tabletop shows the effective Strength modifier followed by the item name");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    // 魔法款沿用基本款的規則：熟練、護甲訓練、力量需求、重甲、雙手與攻擊列名稱。
    assert.deepEqual(await page.evaluate(([base]) => {
      const held = (extra, ...items) => applyStateObject({ ...base, ...extra, __inventory: { version: 1, items } });
      const sword = { uid: "sword", itemId: "長劍", quantity: 1, magic: { id: "weapon-plus", bonus: 2 } };
      const greatsword = { uid: "great", itemId: "巨劍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } };
      const mail = { uid: "mail", itemId: "鎖子甲", quantity: 1, magic: { id: "armor-plus", bonus: 1 } };
      held({ class: "wizard", mainHand: "長劍+2" }, sword);
      const wizard = [document.getElementById("atk-main-hit").value, document.getElementById("atk-main-name").value, document.getElementById("equipment-loadout-summary-content").textContent.includes("警告：未熟練")];
      held({ class: "fighter", mainHand: "巨劍+1" }, greatsword);
      const twoHanded = [document.getElementById("offHand").disabled, hasTwoHandedProperty(getWeaponByName("巨劍+1"))];
      held({ class: "wizard", armor: "鎖子甲+1" }, mail);
      const armor = [document.getElementById("equipment-loadout-summary-content").textContent.includes("警告：未熟練"), isArmorProficient(getArmorByName("鎖子甲+1"))];
      held({ class: "fighter", armor: "鎖子甲+1" }, mail);
      const armorSummary = document.getElementById("equipment-loadout-summary-content").textContent;
      return { wizard, twoHanded, armor, heavy: armorSummary.includes("力量需求"), stealth: armorSummary.includes("懲罰") };
    }, [magicBase]), {
      wizard: ["+5", "長劍+2", true],
      twoHanded: [true, true],
      armor: [true, false],
      heavy: true,
      stealth: true
    }, "magic equipment follows its base item for proficiency, armor training, armor details and two-handed rules, and the attack row shows its own name");
    assert.equal((await magicNumbers(inventoryOf({ uid: "mail", itemId: "鎖子甲", quantity: 1, magic: { id: "armor-plus", bonus: 1 } }, { uid: "shield", itemId: "盾牌", quantity: 1, magic: { id: "shield-plus", bonus: 2 } }))).ac,
      "12", "carried armor and shields add nothing");
    assert.equal((await magicNumbers({ class: "wizard", offHand: "盾牌+2", ...inventoryOf({ uid: "shield", itemId: "盾牌", quantity: 1, magic: { id: "shield-plus", bonus: 2 } }) })).ac,
      "12", "an untrained shield gives no magic bonus either");
    // 穿戴類物品要穿上（worn）才算，需要同調的還要同調；帶在身上的（幸運石）持有就算。
    const ringOn = { uid: "ring", quantity: 1, attuned: true, worn: true, magic: { id: "ring-of-protection" } };
    assert.deepEqual(await magicNumbers(inventoryOf(ringOn, { uid: "cloak", quantity: 1, worn: true, magic: { id: "cloak-of-protection" } })).then(result => [result.ac, result.dexSave]), ["13", "+3"], "a worn attuned ring adds AC and saves; the worn unattuned cloak does not");
    assert.deepEqual(await magicNumbers(inventoryOf({ ...ringOn, worn: false }, { uid: "cloak", quantity: 1, attuned: true, magic: { id: "cloak-of-protection" } })).then(result => [result.ac, result.dexSave]), ["12", "+2"], "attuned rings and cloaks in the pack add nothing");
    assert.deepEqual(await magicNumbers(inventoryOf({ uid: "ring", quantity: 2, magic: { id: "ring-of-protection" } })).then(result => [result.ac, result.dexSave]), ["12", "+2"], "spare rings add nothing");
    assert.deepEqual(await page.evaluate(() => {
      const read = () => [document.getElementById("ac-display").value, document.getElementById("save-dex").value];
      const refused = Inventory.setAttuned("ring", true);
      const stack = read();
      Inventory.setWorn("ring", true);
      const split = Inventory.entries().map(entry => [entry.quantity, Boolean(entry.worn), Boolean(entry.attuned)]);
      const wornUid = Inventory.entries().find(entry => entry.worn).uid;
      const wornUnattuned = read();
      Inventory.setAttuned(wornUid, true);
      const both = read();
      Inventory.setWorn(wornUid, false);
      const removed = [read(), Boolean(Inventory.getEntry(wornUid).attuned)];
      Inventory.setAttuned(wornUid, false);
      Inventory.setAttuned(wornUid, true);
      return { refused, stack, split, wornUnattuned, both, removed, autoWorn: Inventory.getEntry(wornUid).worn === true, again: read() };
    }), {
      refused: "stack",
      stack: ["12", "+2"],
      split: [[1, false, false], [1, true, false]],
      wornUnattuned: ["12", "+2"],
      both: ["13", "+3"],
      removed: [["12", "+2"], true],
      autoWorn: true,
      again: ["13", "+3"]
    }, "wearing splits one ring off a stack, attunement needs the ring worn, taking it off keeps attunement, and attuning puts it back on");
    assert.equal((await magicNumbers(inventoryOf({ uid: "stone", quantity: 1, attuned: true, magic: { id: "stone-of-good-luck" } }))).dexSave, "+3", "a carried luckstone counts in the pack");
    assert.deepEqual(await magicNumbers(inventoryOf({ uid: "blade", itemId: "長劍", quantity: 1, attuned: true, magic: { id: "luck-blade" } })).then(result => [result.main[0], result.dexSave]), ["", "+3"], "luck blade saves do not need the blade in hand");
    const bracers = { uid: "bracers", quantity: 1, attuned: true, worn: true, magic: { id: "bracers-of-defense" } };
    assert.equal((await magicNumbers(inventoryOf(bracers))).ac, "14", "bracers apply unarmored");
    assert.equal((await magicNumbers({ armor: "皮甲", ...inventoryOf(bracers, { uid: "leather", itemId: "皮甲", quantity: 1 }) })).ac, "13", "bracers stop with armor");
    assert.equal((await magicNumbers({ offHand: "盾牌", ...inventoryOf(bracers, { uid: "plainshield", itemId: "盾牌", quantity: 1 }) })).ac, "14", "bracers stop with a shield");
    const staff = { uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id: "staff-of-power" } };
    assert.deepEqual(await magicNumbers({ class: "wizard", ...inventoryOf(staff) }).then(result => [result.ac, result.dexSave]), ["12", "+2"], "a held-only staff does nothing in the pack");
    assert.deepEqual(await magicNumbers({ class: "wizard", mainHand: "威力法杖", ...inventoryOf(staff) }).then(result => [result.ac, result.dexSave]), ["14", "+4"], "held staff adds AC and saves");
    await page.evaluate(() => Inventory.setAttuned("staff", false));
    await page.waitForFunction(() => document.getElementById("ac-display").value === "12");
    assert.equal(await page.inputValue("#save-dex"), "+2", "ending attunement recalculates");
    await page.evaluate(() => {
      document.getElementById("auto-calculate-key-stats-toggle").checked = false;
      document.getElementById("ac-display").value = "30";
      Inventory.setAttuned("staff", true);
    });
    assert.equal(await page.inputValue("#ac-display"), "30", "manual AC stays manual");
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = true; });

    // 施法數字（法師 5 級，智力 16：DC 14、命中 +6）：法杖與魔杖要拿在手上、法袍要穿上，需要同調的都要同調；跟著所選的施法屬性重算。
    const caster = { ...magicBase, class: "wizard", level: "5", int: "16", cha: "12", "spellcasting-ability": "int", mainHand: "", offHand: "", armor: "", "spell-save-dc": "14", "spell-attack-bonus": "+6" };
    const spellNumbers = extra => page.evaluate(([caster, extra]) => {
      applyStateObject({ ...caster, ...extra });
      return [document.getElementById("spell-save-dc").value, document.getElementById("spell-attack-bonus").value];
    }, [caster, extra]);
    const spellFields = () => page.evaluate(() => [document.getElementById("spell-save-dc").value, document.getElementById("spell-attack-bonus").value]);
    const wand = { uid: "wand", quantity: 1, magic: { id: "wand-of-the-war-mage-plus", bonus: 2 } };
    const robe = { uid: "robe", quantity: 1, attuned: true, worn: true, magic: { id: "robe-of-the-archmagi" } };
    const heldWand = { mainHand: "戰法魔杖+2" };
    const heldStaff = id => ({ uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id } });
    assert.deepEqual(await spellNumbers({ ...heldWand, ...inventoryOf(wand) }), ["14", "+6"], "an unattuned wand adds nothing");
    assert.deepEqual(await spellNumbers(inventoryOf({ ...wand, attuned: true })), ["14", "+6"], "an attuned wand in the pack adds nothing");
    assert.deepEqual(await spellNumbers({ ...heldWand, ...inventoryOf({ ...wand, attuned: true }) }), ["14", "+8"], "an attuned wand in hand only raises spell attacks");
    // 魔杖不是武器：沒有攻擊列、熟練警告或精通，裝備摘要寫類別；副手的魔杖佔用那隻手，兩用武器不用雙手骰。
    assert.deepEqual(await page.evaluate(() => {
      const value = id => document.getElementById(id).value;
      const summary = document.getElementById("equipment-loadout-summary-content");
      return { attack: [value("atk-main-name"), value("atk-main-hit"), value("atk-main-dmg")], warnings: summary.querySelectorAll(".equipment-proficiency-warning").length, row: summary.querySelector(".equipment-summary-row").textContent };
    }), { attack: ["", "", ""], warnings: 0, row: "戰法魔杖+2：魔杖" }, "a wand in hand has no attack row and is not a weapon");
    await spellNumbers({ class: "fighter", mainHand: "長劍", offHand: "戰法魔杖+2", ...inventoryOf({ uid: "sword", itemId: "長劍", quantity: 1 }, { ...wand, attuned: true }) });
    assert.deepEqual(await page.evaluate(() => ["atk-main-dmg", "atk-off-name", "atk-off-hit"].map(id => document.getElementById(id).value)),
      ["1d8+3揮砍", "", ""], "a wand in the off hand occupies it without an attack row");
    assert.deepEqual(await page.evaluate(() => {
      applyStateObject({ class: "wizard", mainHand: "巨劍", offHand: "", __inventory: { version: 1, items: [{ uid: "great", itemId: "巨劍", quantity: 1 }, { uid: "wand", quantity: 1, attuned: true, magic: { id: "wand-of-the-war-mage-plus", bonus: 2 } }] } });
      const offHand = document.getElementById("offHand");
      return [offHand.disabled, [...offHand.options].some(option => option.value === "戰法魔杖+2"), [...document.getElementById("mainHand").options].some(option => option.value === "戰法魔杖+2")];
    }), [true, false, true], "a two-handed weapon leaves no off hand for a wand");
    await spellNumbers({ ...heldWand, ...inventoryOf({ ...wand, attuned: true }) });
    await page.evaluate(value => { const select = document.getElementById("spellcasting-ability"); select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }, "cha");
    assert.deepEqual(await spellFields(), ["12", "+6"], "the bonus follows the selected spellcasting ability");
    await page.evaluate(value => { const select = document.getElementById("spellcasting-ability"); select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }, "int");
    await spellNumbers({ ...heldWand, ...inventoryOf({ ...wand, attuned: true }) });
    await page.evaluate(() => Inventory.setAttuned("wand", false));
    await page.waitForFunction(() => document.getElementById("spell-attack-bonus").value === "+6");
    await page.evaluate(() => Inventory.setAttuned("wand", true));
    await page.waitForFunction(() => document.getElementById("spell-attack-bonus").value === "+8");
    assert.deepEqual(await spellNumbers(inventoryOf(robe)), ["16", "+8"], "the worn robe raises both the save DC and spell attacks");
    assert.deepEqual(await spellNumbers(inventoryOf({ ...robe, worn: false })), ["14", "+6"], "the robe does nothing until worn");
    assert.deepEqual(await spellNumbers({ ...heldWand, ...inventoryOf({ ...wand, attuned: true }, robe) }), ["16", "+10"], "different items stack");
    // 純善符具：穿戴或手持任一即可，兩者都沒有時不算。
    const talisman = { uid: "talisman", quantity: 1, attuned: true, magic: { id: "talisman-of-pure-good" } };
    assert.deepEqual([
      (await spellNumbers(inventoryOf(talisman)))[1],
      (await spellNumbers(inventoryOf({ ...talisman, worn: true })))[1],
      (await spellNumbers({ offHand: "純善符具", ...inventoryOf(talisman) }))[1]
    ], ["+6", "+8", "+8"], "a talisman counts worn or held");
    for (const [name, id] of [["威力法杖", "staff-of-power"], ["叢林法杖", "staff-of-the-woodlands"], ["賢者法杖", "staff-of-the-magi"]]) {
      assert.deepEqual(await spellNumbers(inventoryOf(heldStaff(id))), ["14", "+6"], `${name} does nothing in the pack`);
      assert.deepEqual(await spellNumbers({ mainHand: name, ...inventoryOf(heldStaff(id)) }), ["14", "+8"], `${name} counts once held`);
    }
    assert.match(await page.locator("#equipment-loadout-summary-content").evaluate(element => element.textContent), /賢者法杖\s*法術命中\+2/u, "the loadout summary explains the bonus");
    assert.deepEqual(await spellNumbers({ "spell-save-dc": "19", "spell-attack-bonus": "+9", ...inventoryOf({ uid: "plain", itemId: "長棍", quantity: 1 }) }), ["14", "+6"], "automatic loads replace saved spell numbers with the calculation, even without magic bonuses");
    await spellNumbers({ ...heldWand, ...inventoryOf({ ...wand, attuned: true }) });
    await page.evaluate(() => {
      document.getElementById("auto-calculate-key-stats-toggle").checked = false;
      document.getElementById("spell-attack-bonus").value = "+30";
      Inventory.setAttuned("wand", false);
    });
    assert.deepEqual(await spellFields(), ["14", "+30"], "manual spell numbers stay manual");
    await page.evaluate(() => {
      const select = document.getElementById("spellcasting-ability");
      select.value = "cha";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const level = document.getElementById("level");
      level.value = String(Number(level.value) + 1);
      level.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(await spellFields(), ["14", "+30"], "changing the spellcasting ability or level leaves manual numbers alone");
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = true; });

    // 兩用武器：一般模式主手的另一手空著或武藝才算雙手；主手2模式只看有沒有持盾；一般副手欄不適用。
    const versatileBase = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "1", str: "16", dex: "10", armor: "",
      mainHand: "長劍", offHand: "", offHandAsMain: false, main2Shield: false, "weapon-attack-automation": true,
      __inventory: { version: 1, items: ["長劍", "短劍", "長棍", "短矛", "匕首", "盾牌"].map((itemId, index) => ({ uid: `versatile-${index}`, itemId, quantity: 1 })) } };
    const versatile = async (overrides = {}) => {
      await page.evaluate(state => applyStateObject(state), { ...versatileBase, ...overrides });
      return page.evaluate(() => [document.getElementById("atk-main-dmg").value, document.getElementById("atk-off-dmg").value]);
    };
    assert.deepEqual(await versatile(), ["1d10+3揮砍", ""], "an empty off hand makes the main hand two-handed");
    assert.match(await page.locator("#equipment-loadout-summary-content").innerText(), /1d10 揮砍/u, "the summary shows the die in use");
    await page.selectOption("#offHand", "盾牌");
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d8+3揮砍", "equipping a shield returns to the one-handed die");
    assert.match(await page.locator("#equipment-loadout-summary-content").innerText(), /1d8 揮砍/u);
    await page.selectOption("#offHand", "");
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d10+3揮砍", "emptying the off hand restores the two-handed die");
    assert.deepEqual(await versatile({ offHand: "短劍" }), ["1d8+3揮砍", "1d6穿刺"], "an off-hand weapon keeps the one-handed die");
    assert.deepEqual(await versatile({ mainHand: "", offHand: "長劍" }), ["", "1d8揮砍"], "the ordinary off hand never uses the two-handed die");
    assert.deepEqual(await versatile({ offHandAsMain: true, offHand: "長棍" }), ["1d10+3揮砍", "1d8+3鈍擊"], "main 2 mode treats both weapons as two-handed without a shield");
    assert.deepEqual(await versatile({ offHandAsMain: true, offHand: "長棍", main2Shield: true }), ["1d8+3揮砍", "1d6+3鈍擊"], "main 2 mode with a shield is one-handed");
    assert.deepEqual(await versatile({ offHandAsMain: true, mainHand: "", offHand: "長劍" }), ["", "1d10+3揮砍"], "main hand 2 alone is two-handed");
    assert.deepEqual(await versatile({ mainHand: "短矛" }), ["1d8+3穿刺", ""], "throwing weapons show the melee two-handed die");
    assert.match(await page.evaluate(() => renderCalculationPopupHtml(buildAttackCalculationTip(attackCalculationDetails.main, "damage"))), /武器傷害（兩用，雙手）.*1d8.*投擲時武器傷害.*1d6/su, "the popup explains the two-handed and thrown dice");
    const versatileMonk = { class: "monk", str: "10", dex: "16", mainHand: "長棍" };
    assert.deepEqual(await versatile(versatileMonk), ["1d8+3鈍擊", ""], "a monk with a free hand uses the versatile die");
    assert.deepEqual(await versatile({ ...versatileMonk, offHand: "武藝" }), ["1d8+3鈍擊", "1d6+3鈍擊"], "martial arts counts as an empty hand");
    assert.deepEqual(await versatile({ ...versatileMonk, offHand: "匕首" }), ["1d6+3鈍擊", "1d6+3穿刺"], "a monk holding another weapon keeps the one-handed die");
    const twoLight = { ...versatileMonk, level: "5", mainHand: "短劍", offHand: "匕首" };
    assert.deepEqual(await versatile(twoLight), ["1d8+3穿刺", "1d8穿刺"], "武藝可換骰，輕型額外攻擊不加正調整值");
    assert.match(await page.locator("#equipment-loadout-summary-content").textContent(), /匕首：\s*近戰、1d8 穿刺/u, "裝備摘要也顯示武藝骰");
    assert.equal(await page.evaluate(() => attackCalculationDetails.off.omittedOffHandModifier), true);
    assert.deepEqual(await versatile({ ...twoLight, str: "8", dex: "8" }), ["1d8-1穿刺", "1d8-1穿刺"]);
    assert.deepEqual(await versatile({ ...twoLight, offHandAsMain: true }), ["1d8+3穿刺", "1d8+3穿刺"]);
    assert.deepEqual(await versatile({ ...twoLight, class: "fighter", "derived-feat-fighting-style-fighter": "雙武器戰鬥",
      level: "1", __multiclass: { enabled: true, classes: [{ classId: "monk", level: 5 }] } }),
      ["1d8+3穿刺", "1d8+3穿刺"], "雙武器戰鬥仍可加一次調整值");
    assert.deepEqual(await versatile({ ...twoLight, class: "wizard", level: "1", offHand: "", wis: "14", int: "14",
      __multiclass: { enabled: true, classes: [{ classId: "monk", level: 5 }] } }), ["1d8+3穿刺", ""]);
    assert.equal(await page.inputValue("#atk-main-hit"), "+3", "兼職武僧未熟練短劍仍能用武藝骰，命中不加熟練");
    await versatile({ ...versatileMonk, level: "5" });
    assert.equal(await page.evaluate(() => attackCalculationDetails.main.usesVersatileDie), false, "a martial arts die at least as large is not labelled two-handed");

    // 計算說明：自動算出的數字點了開浮層或視窗，明細的總和就是格子裡的數字；不符合條件的加值不列。
    // 前面的兩用武器存檔沒有自動計算標記，載入時已把開關關掉；先打開再載入。
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = true; });
    await page.evaluate(state => applyStateObject(state), { ...versatileBase, __autoCalculatedChecks: true, race: "dwarf", level: "5", str: "16", dex: "14", con: "14", wis: "12",
      offHand: "盾牌", "prof-str": true, "prof-con": true, "prof-運動": true, "prof-察覺": true });
    const calculationTips = () => page.evaluate(() => {
      const tip = id => {
        const field = document.getElementById(id);
        const result = getCalculationTip(field);
        return result && { kind: result.kind, field: field.value, total: result.total.value, labels: result.rows.map(row => row.label), notes: result.notes || [] };
      };
      return { hp: tip("hp-display"), ac: tip("ac-display"), speed: tip("speed-display"), initiative: tip("initiative-input"),
        passive: tip("passive-perception"), save: tip("save-str"), skill: tip("skill-運動"), spell: tip("spell-save-dc"), attack: tip("atk-main-hit") };
    });
    let tips = await calculationTips();
    assert.deepEqual([tips.hp.kind, tips.hp.field, tips.hp.total, tips.hp.labels],
      ["dialog", "49", "49", ["1 級：生命骰最大值", "2 級起每級固定值", "體質調整值 × 等級", "矮人剛毅"]], "the HP dialog lists only the sources that apply");
    assert.match(tips.hp.notes[0], /^升級時也可以改用擲骰（d10 \+ 體質調整值）。\n若採用此規則，請到選單的「設定」關閉「自動計算」。$/u);
    assert.deepEqual([tips.ac.kind, tips.ac.field, tips.ac.total, tips.ac.labels], ["dialog", "14", "14", ["基礎", "敏捷調整值", "盾牌"]], "the AC dialog explains the unarmored formula and the shield");
    assert.deepEqual([tips.speed.kind, tips.speed.field, tips.speed.total, tips.speed.labels], ["dialog", "30", "30 呎", ["基礎速度"]]);
    // 種族速度 30、基礎速度欄也是 30：照樣寫出種族；玩家改過基礎速度欄才寫欄位。
    const speedDetail = speed => page.evaluate(speed => {
      document.getElementById("speed-input").value = speed;
      return getCalculationTip(document.getElementById("speed-display")).rows[0].detail;
    }, speed);
    assert.equal(await speedDetail("30"), "種族：矮人", "a 30-foot race speed names the race");
    assert.equal(await speedDetail("25"), "基礎速度欄", "an edited base speed names the field");
    await speedDetail("30");
    for (const key of ["initiative", "passive", "save", "skill", "spell", "attack"]) {
      assert.deepEqual([tips[key].kind, tips[key].total], ["popup", tips[key].field], `the ${key} popup total matches the field`);
    }
    assert.deepEqual([tips.save.labels, tips.skill.labels], [["力量調整值", "熟練加值（5 級）"], ["力量調整值", "熟練加值（5 級）"]]);
    const tabBeforeCalculation = await page.evaluate(() => document.querySelector(".tab-content.active")?.id.replace(/^tab-/, ""));
    await page.evaluate(() => showTab("basic", document.querySelector('[aria-controls="tab-basic"]')));
    await page.locator("#initiative-input").click();
    assert.match(await page.locator("#calculation-popup").innerText(), /先攻計算[\s\S]*敏捷調整值[\s\S]*結果/u, "clicking the initiative opens the popup");
    await page.locator("#hp-display").click();
    const calculationDialog = page.locator('.app-dialog[data-variant="calculation"]');
    await calculationDialog.waitFor();
    assert.equal(await page.locator("#calculation-popup").isVisible(), false, "opening a dialog closes the popup");
    assert.match(await calculationDialog.innerText(), /最大 HP[\s\S]*矮人剛毅[\s\S]*49/u);
    await page.keyboard.press("Escape");
    await calculationDialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "hp-display", "closing the dialog returns focus to the number");
    await page.keyboard.press("Enter");
    await calculationDialog.waitFor();
    await page.keyboard.press("Escape");
    await calculationDialog.waitFor({ state: "detached" });
    // 裝備頁「目前 AC」也開同一個 AC 視窗；可以看說明時是按鈕，鍵盤 Enter 也能開，關閉後焦點回到它。
    await page.evaluate(() => showTab("equipment", document.querySelector('[aria-controls="tab-equipment"]')));
    const equipmentAc = page.locator("#equipment-current-ac-value");
    assert.deepEqual(await equipmentAc.evaluate(el => [el.textContent, el.getAttribute("role"), el.tabIndex, el.getAttribute("aria-label")]),
      ["14", "button", 0, "目前 AC 14，查看計算"], "the equipment AC is a button while its calculation is available");
    await equipmentAc.click();
    await calculationDialog.waitFor();
    assert.match(await calculationDialog.innerText(), /AC[\s\S]*盾牌[\s\S]*14/u, "the equipment AC opens the AC dialog");
    await page.keyboard.press("Escape");
    await calculationDialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "equipment-current-ac-value");
    await page.keyboard.press("Enter");
    await calculationDialog.waitFor();
    await page.keyboard.press("Escape");
    await calculationDialog.waitFor({ state: "detached" });
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = false; syncEquipmentAcCalculationTrigger(); });
    assert.deepEqual(await equipmentAc.evaluate(el => [el.getAttribute("role"), el.hasAttribute("tabindex")]), [null, false], "manual AC is plain text");
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = true; syncEquipmentAcCalculationTrigger(); });
    await page.evaluate(tab => showTab(tab, document.querySelector(`[aria-controls="tab-${tab}"]`)), tabBeforeCalculation);
    // 自動計算關閉：數字是玩家填的，不提供說明；武器命中看自己的 AUTO 開關，照常可以看。
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = false; });
    tips = await calculationTips();
    assert.deepEqual([tips.hp, tips.initiative, tips.skill, tips.attack?.kind], [null, null, null, "popup"], "manual numbers have no calculation");
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = true; });
    // 施法數值：法術豁免難度＝8＋熟練加值＋施法屬性調整值。
    await page.evaluate(state => applyStateObject(state), { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, class: "wizard", level: "1", int: "16", "spellcasting-ability": "int" });
    tips = await calculationTips();
    assert.deepEqual([tips.spell?.kind, tips.spell?.field, tips.spell?.total, tips.spell?.labels],
      ["popup", "13", "13", ["基礎", "熟練加值（1 級）", "智力調整值（施法屬性）"]], "the spell save DC popup lists 8, proficiency and the ability");

    // 刃之魔契：不再熟練全部軍用武器，只有標記為契約武器的那一把熟練、可用魅力；同時只有一把。
    // 傷害類型（預設黯蝕）存在 pactWeaponDamageType，裝備摘要視窗、刃之魔契卡片與跑團動作的下拉都是它的鏡像。
    const pactState = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "warlock", level: "3", str: "10", dex: "12", cha: "16", mainHand: "長劍", offHand: "", offHandAsMain: false, armor: "", pactWeaponDamageType: "",
      __inventory: { version: 1, items: [{ uid: "longsword", itemId: "長劍", quantity: 1 }, { uid: "dagger", itemId: "匕首", quantity: 1 }] } };
    await page.evaluate(state => applyStateObject(state), pactState);
    const pact = () => page.evaluate(() => ({
      controls: ["main", "off"].map(hand => !document.querySelector(`[data-pact-weapon-hand="${hand}"]`).hidden),
      hit: document.getElementById("atk-main-hit").value,
      damage: document.getElementById("atk-main-dmg").value,
      warnings: Array.from(document.querySelectorAll("#equipment-loadout-summary-content .equipment-proficiency-warning"), tip => tip.dataset.skill)
    }));
    const pickChoice = (selector, value) => page.evaluate(([selector, value]) => {
      const select = document.querySelector(selector);
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }, [selector, value]);
    const bladeCardSelect = '#eldritch-invocations-output select[data-weapon-damage-type-choice="pact"]';
    assert.deepEqual(await pact(), { controls: [false, false], hit: "+0", damage: "1d10揮砍", warnings: ["武器未熟練"] }, "warlock without Pact of the Blade");
    await page.evaluate(() => {
      const blade = document.querySelector('#eldritch-invocations-output input[data-invocation-name="刃之魔契"]');
      blade.checked = true;
      blade.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(await pact(), { controls: [true, true], hit: "+0", damage: "1d10揮砍", warnings: ["武器未熟練"] }, "Pact of the Blade alone grants no martial proficiency; both pact toggles show even with an empty hand");
    assert.equal(await page.locator('label[data-pact-weapon-hand="main"]').textContent(), "契約");
    assert.deepEqual(await page.evaluate(selector => {
      const select = document.querySelector(selector);
      return [!select.closest("[data-weapon-damage-type-picker]").hidden, select.value, Array.from(select.options, option => option.textContent)];
    }, bladeCardSelect), [true, "necrotic", ["原類型", "黯蝕", "心靈", "光耀"]], "the Pact of the Blade card offers the damage types, defaulting to necrotic");
    const handOptions = hand => page.locator(`#${hand}Hand option:not([disabled])`).allTextContents();
    assert.deepEqual(await handOptions("main"), ["-- 請選擇 --", "徒手", "臨時武器", "匕首", "長劍"], "without the pact the main hand lists the fixed choices and the inventory");
    await page.check("#mainHandPactWeapon");
    assert.deepEqual(await pact(), { controls: [true, true], hit: "+5", damage: "1d10+3黯蝕", warnings: [] }, "pact weapon is proficient, uses charisma and defaults to necrotic");
    // 勾選「契約」的那一手列全部近戰武器、不看物品欄；遠程武器不列。
    const pactMainOptions = await handOptions("main");
    assert.deepEqual([["巨劍", "刺劍", "短棒", "長劍"].every(name => pactMainOptions.includes(name)), ["長弓", "輕弩", "手弩", "武藝", "徒手", "臨時武器"].some(name => pactMainOptions.includes(name)),
      pactMainOptions.some(text => text.includes("物品欄"))], [true, false, false], "the pact hand lists every melee weapon regardless of the inventory");
    await page.selectOption("#mainHand", "巨劍");
    assert.deepEqual([(await pact()).damage, await page.isDisabled("#offHand"), await page.isDisabled("#offHandPactWeapon"), await page.evaluate(() => Inventory.entries().map(entry => entry.itemId))],
      ["2d6+3黯蝕", true, true, ["長劍", "匕首"]], "a two-handed pact weapon occupies the off hand and is not taken from the inventory");
    await page.selectOption("#mainHand", "長劍");
    const damageLink = page.locator("#equipment-loadout-summary-content .weapon-damage-type-link");
    assert.equal(await damageLink.textContent(), "1d10 黯蝕", "the summary damage of the pact weapon is a link");
    await damageLink.click();
    const dialogSelect = page.locator('.app-dialog select[data-weapon-damage-type-choice="pact"]');
    assert.equal(await dialogSelect.locator("option[value='normal']").textContent(), "原類型（揮砍）", "the original type names the pact weapon's own type");
    await dialogSelect.selectOption("radiant");
    assert.equal((await pact()).damage, "1d10+3光耀", "the dialog changes the pact damage type");
    assert.equal(await page.inputValue(bladeCardSelect), "radiant", "the Pact of the Blade card follows the dialog");
    await page.locator(".app-dialog").getByRole("button", { name: "完成" }).click();
    await pickChoice(bladeCardSelect, "normal");
    assert.deepEqual([(await pact()).damage, await damageLink.textContent()], ["1d10+3揮砍", "1d10 揮砍"], "the card picks the original type");
    await pickChoice(bladeCardSelect, "psychic");
    const saved = await page.evaluate(() => collectStateObject());
    assert.deepEqual([saved.mainHandPactWeapon, saved.pactWeaponDamageType, Object.hasOwn(saved, "mainHandPactDamage")], [true, "psychic", false]);
    assert.deepEqual(await page.evaluate(() => { const shared = collectShareState(); return [shared.mainHandPactWeapon, shared.pactWeaponDamageType]; }), [true, "psychic"], "share keeps the pact weapon");
    assert.equal(await page.evaluate(() => buildPdfFieldPayload({ ...collectStateObject(), "atk-main-note": "魔法武器" }, { weaponDamageTypeNotes: getWeaponDamageTypePdfNotes() })["wp-note-1"]),
      "可選砍/黯/心/光；魔法武器", "PDF lists the pact damage types first in the weapon note");
    await page.check("#offHandAsMain");
    await page.selectOption("#offHand", "匕首");
    await page.check("#offHandPactWeapon");
    assert.equal(await page.isChecked("#mainHandPactWeapon"), false, "only one pact weapon at a time");
    assert.deepEqual(await pact(), { controls: [true, true], hit: "+0", damage: "1d10揮砍", warnings: ["武器未熟練"] }, "the main hand loses the pact once it moves");
    assert.equal(await page.inputValue("#atk-off-dmg"), "1d4+3心靈", "the chosen damage type moves with the pact weapon");
    await page.evaluate(state => applyStateObject(state), { ...pactState, ...saved });
    assert.deepEqual([await page.isChecked("#mainHandPactWeapon"), (await pact()).damage], [true, "1d10+3心靈"], "JSON restores the pact weapon and damage type");
    // 舊版每手各存一個中文傷害類型：取勾選的那一手；舊值「原類型」維持原類型，不改成預設的黯蝕。
    const legacyPact = { ...pactState, "eldritch-invocation-0-1": true, mainHandPactWeapon: true, mainHandPactDamage: "心靈", offHandPactDamage: "光耀" };
    delete legacyPact.pactWeaponDamageType;
    await page.evaluate(state => applyStateObject(state), legacyPact);
    assert.equal((await pact()).damage, "1d10+3心靈", "legacy pact damage of the checked hand is migrated");
    await page.evaluate(state => applyStateObject(state), { ...legacyPact, mainHandPactDamage: "" });
    assert.equal((await pact()).damage, "1d10+3揮砍", "legacy original damage type stays original");
    await page.evaluate(state => applyStateObject(state), { ...legacyPact, mainHand: "匕首", dex: "16", cha: "18", wis: "14",
      __multiclass: { enabled: true, classes: [{ classId: "monk", level: 5 }] } });
    assert.deepEqual([(await pact()).hit, (await pact()).damage], ["+7", "1d8+4心靈"], "契約武器可同時用魅力和武藝骰");
    assert.equal(await damageLink.textContent(), "1d8 心靈");
    // 存檔的契約武器不在物品欄：還原時不補進物品欄、下拉照常可選；取消契約後回到物品欄清單並標示。
    await page.evaluate(state => applyStateObject(state), { ...pactState, "eldritch-invocation-0-1": true, mainHandPactWeapon: true, mainHand: "巨劍", pactWeaponDamageType: "radiant" });
    assert.deepEqual([await page.inputValue("#mainHand"), (await pact()).damage, await page.evaluate(() => Inventory.entries().map(entry => entry.itemId)), (await handOptions("main")).includes("巨劍")],
      ["巨劍", "2d6+3光耀", ["長劍", "匕首"], true], "a saved pact weapon outside the inventory is restored without adding it to the inventory");
    await page.uncheck("#mainHandPactWeapon");
    assert.deepEqual([await page.inputValue("#mainHand"), (await handOptions("main")).includes("巨劍（不在物品欄）"), (await handOptions("main")).includes("刺劍")],
      ["巨劍", true, false], "unchecking the pact keeps the weapon, marked as not in the inventory");
    await page.evaluate(state => applyStateObject(state), { ...pactState, __inventory: { version: 1, items: [{ uid: "longbow", itemId: "長弓", quantity: 1 }] }, "eldritch-invocation-0-1": true, mainHand: "長弓" });
    await page.check("#mainHandPactWeapon");
    assert.deepEqual([await page.inputValue("#mainHand"), (await handOptions("main")).includes("長弓（不是近戰武器）")], ["長弓", true], "a ranged weapon already held stays selected and is marked");
    assert.deepEqual(await page.evaluate(() => {
      document.getElementById("class").value = "fighter";
      const shared = collectShareState();
      return [shared.mainHandPactWeapon, shared.pactWeaponDamageType];
    }), [undefined, undefined], "pact weapon fields are shared only for warlocks");

    // 武僧 6 級氣貫拳腳：武藝的傷害類型預設力場，職業頁「氣貫拳腳」段落的下拉可改回鈍擊。
    const monkState = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "monk", level: "6", str: "10", dex: "16", wis: "14", mainHand: "武藝", offHand: "", offHandAsMain: false, armor: "", monkUnarmedDamageType: "" };
    const monkCardSelect = '#classFeatures [data-feature-id="monk-empowered-strikes"] select[data-weapon-damage-type-choice="monk"]';
    await page.evaluate(state => applyStateObject(state), monkState);
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d8+3力場", "Empowered Strikes defaults the unarmed damage to force");
    assert.equal(await damageLink.textContent(), "1d8 力場");
    assert.equal(await page.evaluate(selector => document.querySelector(selector)?.closest("[data-weapon-damage-type-picker]").hidden === false, monkCardSelect), true, "Empowered Strikes shows its picker");
    await pickChoice(monkCardSelect, "normal");
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d8+3鈍擊", "the monk picks bludgeoning");
    assert.equal(await page.evaluate(() => getWeaponDamageTypePdfNotes().main), "可選鈍/力");
    await page.evaluate(state => applyStateObject(state), { ...monkState, level: "5" });
    assert.deepEqual([await page.inputValue("#atk-main-dmg"), await damageLink.count()], ["1d8+3鈍擊", 0], "before level 6 the unarmed strike stays bludgeoning");

    // 橡棍術：角色卡由「☐橡棍術」決定是否以橡棍術計算（預設力場）；舊資料沒有開關時維持自動套用。
    const shillelaghState = { __spellManagement: { version: 2, manual: false, entries: [{ spellId: "shillelagh", spellClass: "druid", level: 0 }] },
      class: "druid", level: "3", str: "10", dex: "10", wis: "16", "spellcasting-ability": "wis", mainHand: "長棍", offHand: "", offHandAsMain: false, armor: "",
      shillelaghWeaponHand: "none", shillelaghDamageType: "",
      __inventory: { version: 1, items: [{ uid: "quarterstaff", itemId: "長棍", quantity: 1 }, { uid: "longsword", itemId: "長劍", quantity: 1 }] } };
    await page.evaluate(state => applyStateObject(state), { ...shillelaghState, mainHand: "長棍+1", shillelaghWeaponHand: "main", __inventory: { version: 1, items: [{ uid: "quarterstaff", itemId: "長棍", quantity: 1, magic: { id: "weapon-plus", bonus: 1 } }] } });
    assert.deepEqual([await page.inputValue("#atk-main-hit"), await page.inputValue("#atk-main-dmg")], ["+6", "1d8+4力場"], "Shillelagh keeps the magic bonus");
    await page.evaluate(state => applyStateObject(state), { ...shillelaghState, dex: "18", shillelaghWeaponHand: "main",
      __multiclass: { enabled: true, classes: [{ classId: "monk", level: 1 }] } });
    assert.deepEqual([await page.inputValue("#atk-main-hit"), await page.inputValue("#atk-main-dmg"),
      await page.evaluate(() => attackCalculationDetails.main.abilityLabel)], ["+6", "1d8+4力場", "敏捷"], "橡棍術仍可使用武藝的敏捷");
    await page.evaluate(state => applyStateObject(state), shillelaghState);
    const shillelaghControls = () => page.evaluate(() => ["main", "off"].map(hand => !document.querySelector(`[data-shillelagh-hand="${hand}"]`).hidden));
    assert.deepEqual(await shillelaghControls(), [true, false], "only the hand holding a club or quarterstaff offers Shillelagh");
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d8鈍擊", "Shillelagh is not applied until checked");
    await page.check("#mainHandShillelagh");
    assert.deepEqual([await page.inputValue("#atk-main-hit"), await page.inputValue("#atk-main-dmg"), await damageLink.textContent()], ["+5", "1d8+3力場", "1d8 力場"], "checked Shillelagh uses wisdom, d8 and force");
    await damageLink.click();
    await page.locator('.app-dialog select[data-weapon-damage-type-choice="shillelagh"]').selectOption("normal");
    await page.locator(".app-dialog").getByRole("button", { name: "完成" }).click();
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d8+3鈍擊");
    const shillelaghSaved = await page.evaluate(() => collectStateObject());
    assert.deepEqual([shillelaghSaved.shillelaghWeaponHand, shillelaghSaved.shillelaghDamageType, Object.hasOwn(shillelaghSaved, "mainHandShillelagh")], ["main", "normal", false]);
    assert.equal(await page.evaluate(() => collectShareState().shillelaghWeaponHand), "main", "share keeps the Shillelagh toggle");
    await page.uncheck("#mainHandShillelagh");
    assert.deepEqual([await page.inputValue("#shillelaghWeaponHand"), await page.inputValue("#atk-main-dmg")], ["none", "1d8鈍擊"]);
    await page.evaluate(state => applyStateObject(state), shillelaghSaved);
    assert.deepEqual([await page.isChecked("#mainHandShillelagh"), await page.inputValue("#atk-main-dmg")], [true, "1d8+3鈍擊"], "JSON restores the Shillelagh toggle and damage type");
    const legacyShillelagh = { ...shillelaghState, shillelaghDamageType: "" };
    delete legacyShillelagh.shillelaghWeaponHand;
    await page.evaluate(state => applyStateObject(state), legacyShillelagh);
    assert.deepEqual([await page.isChecked("#mainHandShillelagh"), await page.inputValue("#atk-main-dmg")], [true, "1d8+3力場"], "legacy characters keep Shillelagh applied automatically");
    assert.equal(await page.evaluate(() => getWeaponDamageTypePdfNotes().main), "可選鈍/力");
    // 跑團模式看持續效果，不看角色卡的開關；放開短棒或長棍時效果結束。
    await page.evaluate(state => applyStateObject(state), shillelaghState);
    assert.deepEqual(await page.evaluate(() => [
      calculateHandAttacks({ shillelaghHand: TabletopMode.getActiveShillelaghHand() })[0].damage,
      TabletopMode.setPersistentSpellEffect("shillelagh", true),
      calculateHandAttacks({ shillelaghHand: TabletopMode.getActiveShillelaghHand() })[0].damage,
      document.getElementById("atk-main-dmg").value
    ]), ["1d8鈍擊", true, "1d8+3力場", "1d8鈍擊"], "the tabletop Shillelagh effect applies without changing the sheet");
    await page.selectOption("#mainHand", "長劍");
    assert.equal(await page.evaluate(() => TabletopMode.getPersistentSpellEffects().find(effect => effect.spellId === "shillelagh").active), false, "letting go of the quarterstaff ends Shillelagh");
    // 跑團：橡棍術持續效果卡片的下拉與武器卡；刃之魔契附贈動作說明的下拉（選完焦點留在下拉）。
    const tabletopDamageIs = text => page.waitForFunction(expected => (
      document.querySelectorAll("#tabletop-weapon-summary .tabletop-weapon-attack-card dd")[2]?.textContent === expected
    ), text, { timeout: 3000 });
    // 從法術卡施放：沒有其他結果的戲法也要能施法，手上沒有短棒或長棍時留在視窗並提示。
    const castShillelagh = async () => {
      await page.locator('#tabletop-panel-spells .tabletop-spell-button[data-spell-id="shillelagh"]').click();
      await page.locator(".app-dialog").last().getByRole("button", { name: "施法", exact: true }).click();
      await page.locator(".app-dialog").last().getByRole("button", { name: "施法", exact: true }).click();
    };
    await page.evaluate(state => applyStateObject(state), { ...shillelaghState, mainHand: "長劍" });
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    await castShillelagh();
    assert.match(await page.locator(".app-dialog .tabletop-cast-form__error").innerText(), /手上沒有短棒或長棍/u, "casting Shillelagh without a club or quarterstaff is refused");
    await page.locator(".app-dialog").last().getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(await page.evaluate(() => TabletopMode.getPersistentSpellEffects().find(effect => effect.spellId === "shillelagh").active), false);
    await page.evaluate(state => applyStateObject(state), shillelaghState);
    await castShillelagh();
    assert.equal(await page.evaluate(() => TabletopMode.getPersistentSpellEffects().find(effect => effect.spellId === "shillelagh").active), true, "casting Shillelagh starts its effect");
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await tabletopDamageIs("1d8+3力場");
    await page.evaluate(() => TabletopMode.setPanel("spells"));
    await page.locator('#tabletop-concentration-spells details[aria-label="橡棍術持續效果"] > summary').click();
    const effectSelect = page.locator('[aria-label="橡棍術持續效果"] select[data-weapon-damage-type-choice="shillelagh"]:visible').first();
    await effectSelect.selectOption("normal");
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await tabletopDamageIs("1d8+3鈍擊");
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d8鈍擊", "the sheet keeps its own Shillelagh toggle");
    // 更換武器視窗：「橡棍」是裝備頁勾選的鏡像（使用者決定照裝備頁）；生效中的橡棍術那一手有傷害小下拉，和持續效果寫同一個欄位。
    await page.click("#tabletop-action-tab-action");
    await page.locator("#tabletop-weapon-summary [data-weapon-switch]").first().click();
    const shillelaghSwitch = page.locator(".app-dialog", { hasText: "更換武器" });
    await shillelaghSwitch.waitFor();
    const switchToggles = (dialog, key) => dialog.locator(`.tabletop-weapon-switch__${key}`).evaluateAll(rows => rows.map(row => [row.hidden, row.querySelector("input").checked]));
    const switchDamage = dialog => dialog.locator(".tabletop-weapon-switch__damage").evaluateAll(slots => slots.map(slot => slot.hidden ? null : slot.querySelector("select").value));
    assert.deepEqual(await switchToggles(shillelaghSwitch, "shillelagh"), [[false, false], [true, false]], "the dialog shows the Shillelagh toggle like the equipment page");
    // 前面案例留下的契約勾選：裝備頁隱藏但保留原值，視窗照抄。
    assert.deepEqual(await switchToggles(shillelaghSwitch, "pact").then(rows => rows.map(([hidden]) => hidden)), [true, true], "no pact toggle without Pact of the Blade");
    assert.deepEqual(await switchDamage(shillelaghSwitch), ["normal", null], "the active Shillelagh hand offers its damage type");
    await shillelaghSwitch.locator(".tabletop-weapon-switch__damage select").first().selectOption("force");
    await tabletopDamageIs("1d8+3力場");
    assert.equal(await page.inputValue("#shillelaghDamageType"), "force", "the dialog writes the Shillelagh damage type field");
    await shillelaghSwitch.locator(".tabletop-weapon-switch__shillelagh input").first().check();
    assert.deepEqual([await page.isChecked("#mainHandShillelagh"), await page.inputValue("#shillelaghWeaponHand"), await page.inputValue("#atk-main-dmg")], [true, "main", "1d8+3力場"],
      "the dialog toggle writes the equipment-page Shillelagh tick");
    await shillelaghSwitch.locator(".tabletop-weapon-switch__shillelagh input").first().uncheck();
    assert.deepEqual([await page.inputValue("#shillelaghWeaponHand"), await page.inputValue("#atk-main-dmg")], ["none", "1d8鈍擊"]);
    await shillelaghSwitch.getByRole("button", { name: "完成" }).click();
    await shillelaghSwitch.waitFor({ state: "detached" });
    // 昏迷時手上的東西掉落：橡棍術結束，昏迷期間也不能施放。
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.click("#tabletop-condition-manage");
    await page.locator('input[data-condition-option="unconscious"]').check();
    await page.locator("#tabletop-condition-form").getByRole("button", { name: "套用", exact: true }).click();
    await page.locator(".app-toast__message").filter({ hasText: /^你手上的東西因昏迷掉落：長棍，橡棍術結束。$/u }).first().waitFor();
    assert.equal(await page.evaluate(() => TabletopMode.getPersistentSpellEffects().find(effect => effect.spellId === "shillelagh").active), false, "falling unconscious ends Shillelagh");
    // 昏迷時長棍掉落：主手清空、回到物品欄，記下原本的選擇讓醒來後撿回。
    assert.equal(await page.inputValue("#mainHand"), "", "falling unconscious drops the quarterstaff");
    assert.deepEqual(await page.evaluate(() => TabletopMode.collectState().droppedHands), { mainHand: "長棍", offHand: "", main2Shield: false, main2ShieldItem: "" });
    await page.evaluate(() => TabletopMode.setPanel("spells"));
    await castShillelagh();
    assert.match(await page.locator(".app-dialog .tabletop-cast-form__error").innerText(), /昏迷/u, "an unconscious character cannot cast Shillelagh");
    await page.locator(".app-dialog").last().getByRole("button", { name: "取消", exact: true }).click();
    await page.evaluate(() => { TabletopMode.applyState({ activeConditions: [] }); TabletopMode.setPanel("actions"); });
    await page.evaluate(state => applyStateObject(state), { ...pactState, "eldritch-invocation-0-1": true, mainHandPactWeapon: true });
    await page.click("#tabletop-action-tab-bonus");
    await page.locator('#tabletop-action-panel-bonus [data-action-option-key="dynamic-bonus-invocation-olkvgk"]').click();
    const actionSelect = page.locator('#tabletop-action-panel-bonus .tabletop-action-description select[data-weapon-damage-type-choice="pact"]');
    assert.equal(await actionSelect.inputValue(), "necrotic", "the Pact of the Blade action offers the damage types");
    await actionSelect.focus();
    await actionSelect.selectOption("psychic");
    await tabletopDamageIs("1d10+3心靈");
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.weaponDamageTypeChoice), "pact", "the redrawn action keeps focus on the picker");
    assert.equal(await page.inputValue("#atk-main-dmg"), "1d10+3心靈", "the tabletop picker changes the sheet choice");
    // 更換武器視窗：「契約」勾選照裝備頁顯示與互斥，契約武器那一手有傷害小下拉。
    await page.click("#tabletop-action-tab-action");
    await page.locator("#tabletop-weapon-summary [data-weapon-switch]").first().click();
    const pactSwitch = page.locator(".app-dialog", { hasText: "更換武器" });
    await pactSwitch.waitFor();
    assert.deepEqual(await switchToggles(pactSwitch, "pact"), [[false, true], [false, false]], "both hands offer the pact toggle");
    assert.deepEqual(await switchDamage(pactSwitch), ["psychic", null], "the pact weapon hand offers its damage type");
    await pactSwitch.locator(".tabletop-weapon-switch__damage select").first().selectOption("radiant");
    await tabletopDamageIs("1d10+3光耀");
    assert.deepEqual([await page.inputValue("#pactWeaponDamageType"), await page.inputValue("#atk-main-dmg")], ["radiant", "1d10+3光耀"], "the dialog writes the pact damage type field");
    assert.match(await page.locator("#equipment-loadout-summary-content").innerText(), /1d10 光耀/u, "the equipment summary follows the dialog");
    await pactSwitch.locator(".tabletop-weapon-switch__pact input").nth(1).check();
    assert.deepEqual([await page.isChecked("#mainHandPactWeapon"), await page.isChecked("#offHandPactWeapon")], [false, true], "ticking the off hand clears the main-hand pact tick");
    assert.deepEqual(await switchToggles(pactSwitch, "pact"), [[false, false], [false, true]], "the dialog follows the exclusive pact ticks");
    assert.deepEqual(await switchDamage(pactSwitch), [null, null], "an empty pact hand has no damage type to pick");
    await pactSwitch.locator(".tabletop-weapon-switch__pact input").first().check();
    assert.deepEqual(await switchDamage(pactSwitch), ["radiant", null]);
    await pactSwitch.getByRole("button", { name: "完成" }).click();
    await pactSwitch.waitFor({ state: "detached" });
    assert.deepEqual(errors, [], "equipment browser errors");
    console.log("Equipment loadout: main2/shield, two-handed cancel/confirm, AC, untrained shield/tooltips, click-only mastery, summary, restore, PDF mapping, pact weapon, Empowered Strikes and Shillelagh damage types passed.");
  } finally { await page.close(); }
}

function featRowFor(page, selector) {
  return page.locator("#feats-area > .form-row").filter({ has: page.locator(selector) });
}

async function verifyFeatDisclosureMemory(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await disableClassPrompts(context);
  await context.addInitScript(() => {
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const toggleFor = id => featRowFor(page, `#${id}`).locator(".feat-disclosure-toggle");
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    await page.evaluate(() => applyStateObject({
      __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "8", race: "human", background: "soldier",
      "manual-feat-management": false, "feat-choice-human-origin": "警覺",
      "feat-choice-fighter-level-4": "強韌體魄"
    }));
    assert.equal(await page.evaluate(() => dndStorage.getItem(FEAT_DISCLOSURE_STATE_KEY)), null, "first load has no stored feat disclosure");
    assert.equal(await page.locator("#feats-area > .form-row .feat-disclosure-toggle[aria-expanded='false']").count(), 0,
      "all feats start expanded, whether selected or not");
    const original = await page.evaluate(() => JSON.stringify(collectStateObject()));
    await toggleFor("derived-feat-human-origin").click();
    await toggleFor("derived-feat-fighter-level-4").click();
    assert.equal(await featRowFor(page, "#derived-feat-human-origin").locator(".feat-selected-name").textContent(), "警覺");
    assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), original, "disclosure does not alter character JSON");
    assert.equal(await page.evaluate(() => {
      const state = collectStateObject(), share = collectShareState(), saved = JSON.parse(dndStorage.getItem(FEAT_DISCLOSURE_STATE_KEY));
      return APP_STORAGE_KEYS.includes(FEAT_DISCLOSURE_STATE_KEY)
        && !Object.hasOwn(state, FEAT_DISCLOSURE_STATE_KEY)
        && !Object.hasOwn(share, FEAT_DISCLOSURE_STATE_KEY)
        && saved.derived["human-origin"] === false && saved.derived["fighter-level-4"] === false;
    }), true, "separate local key stores stable source identities but not JSON or shares");
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    assert.equal(await toggleFor("derived-feat-human-origin").getAttribute("aria-expanded"), "false",
      "human source collapse survives reload");
    assert.equal(await toggleFor("derived-feat-fighter-level-4").getAttribute("aria-expanded"), "false",
      "class level source collapse survives reload");
    await page.evaluate(() => {
      document.getElementById("level").value = "1";
      syncDerivedFeatRows();
      document.getElementById("level").value = "8";
      syncDerivedFeatRows();
    });
    assert.equal(await toggleFor("derived-feat-fighter-level-4").getAttribute("aria-expanded"), "false",
      "source collapse survives removal and recreation");
    await page.check("#manual-feat-management");
    assert.equal(await page.locator("#feats-area > .form-row").count(), 0, "first manual set starts empty instead of copying automation");
    await page.locator("#feat-add-empty").click();
    assert.equal(await toggleFor("feat-0").getAttribute("aria-expanded"), "true", "new manual feat starts expanded");
    await selectManualFeat(page, "feat-0", "醫療兵");
    await featRowFor(page, "#feat-0").locator('[data-feat-action="add"]').click();
    assert.equal(await toggleFor("feat-1").getAttribute("aria-expanded"), "true", "newly inserted feat does not inherit another row's state");
    await selectManualFeat(page, "feat-1", "警覺");
    await toggleFor("feat-1").click();
    await featRowFor(page, "#feat-0").locator('[data-feat-action="delete"]').click();
    assert.equal(await page.inputValue("#feat-0"), "警覺", "manual rows reindex when deleted");
    assert.equal(await toggleFor("feat-0").getAttribute("aria-expanded"), "false", "collapse follows shifted manual row");
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.getItem(FEAT_DISCLOSURE_STATE_KEY)).manual), [false],
      "local manual preferences are realigned after deletion");
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    assert.equal(await page.inputValue("#feat-0"), "警覺");
    assert.equal(await toggleFor("feat-0").getAttribute("aria-expanded"), "false", "manual collapse survives autosave restore");
    const deviceDisclosure = await page.evaluate(() => dndStorage.getItem(FEAT_DISCLOSURE_STATE_KEY));
    await deleteWorkspaceCharacter(page, url);
    assert.equal(await page.evaluate(() => dndStorage.getItem(FEAT_DISCLOSURE_STATE_KEY)), deviceDisclosure,
      "deleting one role preserves device disclosure preferences");
    if (await page.locator("#legal-close-btn").isVisible()) await page.locator("#legal-close-btn").click();
    await page.evaluate(() => applyStateObject({ background: "soldier", class: "fighter", level: "1" }));
    assert.equal(await toggleFor("derived-feat-background").getAttribute("aria-expanded"), "true",
      "a source with no device disclosure preference starts expanded");
    assert.deepEqual(errors, []);
    console.log("Feat disclosure: default open, per-source and manual persistence, removal/reindex, JSON/share isolation and retention after deleting a role passed.");
  } finally { await context.close(); }
}

// 數值頁標題列的熟練加值：各種改動後立即正確、只供顯示不進存檔，窄螢幕三塊都留在同一列內。
async function verifyProficiencyBonusDisplay(browser, url) {
  const page = await browser.newPage();
  try {
    await disableClassPrompts(page);
    await gotoWorkspaceSheet(page, url);
    const shown = () => page.locator("#proficiency-bonus-value").textContent();
    const load = state => page.evaluate(data => applyStateObject(data), state);
    await load({ class: "fighter", level: "4" });
    assert.equal(await shown(), "+2", "loading a character shows its bonus");
    await page.selectOption("#level", "5");
    assert.equal(await shown(), "+3", "changing level updates the bonus");
    await page.selectOption("#level", "4");
    await page.evaluate(() => {
      const toggle = document.getElementById("multiclass-toggle");
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.locator("#multiclass-add-btn").click();
    await page.locator("#multiclass-class-0").selectOption("wizard");
    assert.equal(await shown(), "+3", "adding a second class counts the total level");
    await load({ class: "user-cl-abcdefgh", level: "9", __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 3 }] } });
    assert.equal(await shown(), "+2", "a missing starting class does not count");
    await page.selectOption("#class", "fighter");
    assert.equal(await shown(), "+4", "replacing the missing class counts its level again");
    await load({ class: "fighter", level: "4", __inventory: { version: 1, items: [
      { uid: "stone", quantity: 1, worn: true, attuned: true, magic: { id: "ioun-stone", kind: "mastery" } }] } });
    assert.equal(await shown(), "+3", "loading includes the Ioun Stone of Mastery");
    await page.evaluate(() => Inventory.setWorn("stone", false));
    assert.equal(await shown(), "+2", "removing the stone updates the bonus");
    await page.evaluate(() => Inventory.setWorn("stone", true));
    assert.equal(await shown(), "+3", "wearing the stone updates the bonus");
    assert.equal(await page.evaluate(() => {
      const collect = () => JSON.stringify([collectStateObject(), collectJsonExportText().text, collectShareState()]);
      const before = collect();
      document.getElementById("proficiency-bonus-value").textContent = "+9";
      return collect() === before;
    }), true, "the displayed bonus stays out of saves, JSON and shares");
    await page.evaluate(() => syncProficiencyUseChecks());
    for (const width of [320, 340, 360, 375, 390, 414, 720]) {
      await page.setViewportSize({ width, height: 844 });
      assert.deepEqual(await page.evaluate(() => {
        const row = document.querySelector("#tab-basic .ability-heading");
        const box = row.getBoundingClientRect();
        const items = [...row.children].map(item => item.getBoundingClientRect());
        return { height: box.height, inside: items.every(item => item.left >= box.left - 0.5 && item.right <= box.right + 0.5),
          apart: items.slice(1).every((item, index) => item.left >= items[index].right) };
      }), { height: 44, inside: true, apart: true }, `${width}px: the ability heading stays on one row`);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    const trigger = page.locator("#proficiency-bonus");
    assert.equal(await page.getByRole("button", { name: "熟練加值 +3，查看等級對照", exact: true }).innerText().then(text => text.replace(/\s/gu, "")), "熟練+3",
      "the short label keeps its full accessible name");
    // 點擊開等級對照；手動數值時也能看，鍵盤可操作，等級空白時顯示「--」。
    const popup = page.locator("#calculation-popup");
    const popupText = () => popup.innerText().then(text => text.replace(/\s/gu, ""));
    const table = "熟練加值計算做你熟練的事情時，可以加上的數值，隨總等級提升。角色總等級熟練加值Level1~4+2Level5~8+3Level9~12+4Level13~16+5Level17~20+6";
    await trigger.click();
    assert.match(await popupText(), new RegExp(`^${table.replaceAll("+", "\\+")}.*艾恩石.*\\+1結果（4級）\\+3$`, "u"), "the popup lists every tier, the stone and the result");
    assert.equal(await popup.evaluate(element => { const box = element.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight; }), true,
      "the popup stays inside a 320px screen");
    await page.keyboard.press("Escape");
    assert.equal(await popup.isVisible(), false, "Escape closes the popup");
    await load({ class: "fighter", level: "20" });
    await page.evaluate(() => { document.getElementById("auto-calculate-key-stats-toggle").checked = false; syncAutomaticKeyStatsMode(); });
    await trigger.focus();
    await page.keyboard.press("Enter");
    assert.equal(await popupText(), `${table}結果（20級）+6`, "Enter opens the popup with automatic calculation off");
    await page.keyboard.press("Escape");
    for (const className of ["fighter", ""]) {
      await load({ class: className, level: "1" });
      assert.equal(await shown(), "+2", "level 1 shows +2");
      await page.selectOption("#level", "");
      assert.equal(await shown(), "--", "a blank level shows --");
      await trigger.click();
      assert.equal(await popupText(), `${table}結果--`, "a blank level has no result");
      await page.keyboard.press("Escape");
    }
  } finally { await page.close(); }
}

async function verifyAutomaticFeatRows(browser, url) {
  const page = await browser.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const chooseFeat = async (selector, value) => {
    const toggle = featRowFor(page, selector).locator(".feat-disclosure-toggle");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    // 自行管理列先選分類。
    const category = page.locator(`${selector}-category`);
    if (await category.count()) await category.selectOption(await page.evaluate(value => getFeatRules(value).type, value));
    await page.selectOption(selector, value);
  };
  const selectFeatWithoutScrolling = async (id, value) => {
    const toggle = featRowFor(page, `#${id}`).locator(".feat-disclosure-toggle");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    const before = await page.locator(`#${id}`).evaluate(async select => {
      select.focus({ preventScroll: true });
      window.scrollTo({ top: window.scrollY + select.getBoundingClientRect().top - 150, behavior: "instant" });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.scrollY;
    });
    await page.selectOption(`#${id}`, value);
    const after = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { scrollY: window.scrollY, focusedId: document.activeElement.id };
    });
    assert.ok(Math.abs(after.scrollY - before) <= 1, `${id}: selection preserves page position (${before} -> ${after.scrollY})`);
    assert.equal(after.focusedId, id, `${id}: selection retains control focus`);
  };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode);
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    const rows = page.locator("#feats-area .form-row:not([data-feat-source])");
    assert.equal(await page.isChecked("#manual-feat-management"), false, "fresh character uses automation");
    // 專長標題列：標題與「專長自行管理」開關同一列，開關靠右。數值頁三個標題同技能頁的區塊標題，開關字級同角色名稱等欄位標籤。
    assert.deepEqual(await page.evaluate(() => {
      const look = el => { const style = getComputedStyle(el); return [style.fontSize, style.fontWeight, style.color, style.letterSpacing]; };
      const heading = document.querySelector("#feat-management-section .feat-section-heading");
      const title = heading.querySelector("h3"), toggle = heading.querySelector(".feat-management-toggle"), input = document.getElementById("manual-feat-management");
      const titleBox = title.getBoundingClientRect(), inputBox = input.getBoundingClientRect(), headingBox = heading.getBoundingClientRect();
      const fieldLabel = look(document.getElementById("character-name-label"));
      const sectionTitle = look(document.querySelector("#save-section .skill-section-heading h3"));
      return {
        titles: ["屬性與調整值", "專長", "職業筆記區"].map(text => {
          const el = [...document.querySelectorAll("#tab-basic h3.basic-section-title")].find(item => item.textContent === text);
          return Boolean(el) && look(el).join() === sectionTitle.join();
        }),
        toggleText: toggle.textContent.trim(),
        toggleFont: look(toggle).slice(0, 2).join() === fieldLabel.slice(0, 2).join(),
        role: input.getAttribute("role"),
        sameRow: inputBox.top + inputBox.height / 2 > titleBox.top && inputBox.top + inputBox.height / 2 < titleBox.bottom,
        atRight: Math.abs(inputBox.right - headingBox.right) <= 1
      };
    }), { titles: [true, true, true], toggleText: "專長自行管理", toggleFont: true, role: "switch", sameRow: true, atRight: true }, "feat heading row");
    assert.equal(await rows.count(), 0, "automatic mode has no custom feat rows");
    assert.equal(await page.locator("#feat-add-empty").isVisible(), false, "automatic mode has no add entry");
    for (const classValue of Object.keys(baseline.classes)) {
      await page.selectOption("#class", classValue);
      for (const level of ["1", "4", "6", "7", "8"]) {
        await page.selectOption("#level", level);
        const expected = (classValue === "fighter" ? [4, 6, 8] : [4, 8]).filter(n => n <= Number(level)).length;
        assert.equal(await page.locator('#classFeatures [data-feat-choice] select[id*="-level-"]').count(), expected, `${classValue} ${level}: granted slots`);
        assert.equal(await page.locator('#feats-area [data-source-key*="-level-"] > .feat-row-head select:enabled').count(), expected, `${classValue} ${level}: main card grants selectable`);
        assert.equal(await rows.count(), 0, "no custom rows in automation");
      }
    }
    assert.equal(await page.locator("#feats-area [data-feat-action]:visible").count(), 0, "automatic rows show no add/delete");
    await page.evaluate(() => document.querySelectorAll("#feats-area [data-feat-action]").forEach(button => button.click()));
    assert.equal(await rows.count(), 0, "disabled controls cannot add custom rows");
    for (const [background, value, tool] of [["acolyte", "魔法學徒", "書法工具"], ["sage", "魔法學徒", "書法工具"], ["criminal", "警覺", "盜賊工具"], ["seeker", "醫療兵", "草藥工具"], ["fieldhand", "強韌體魄", "木匠工具"], ["soldier", "兇蠻打手", null]]) {
      await page.selectOption("#background", background);
      assert.equal(await page.inputValue("#derived-feat-background"), value);
      assert.equal(await page.locator("#derived-feat-background").isDisabled(), true);
      // Background tool row: a fixed tool is locked; the soldier chooses one gaming set.
      const toolOptions = await page.locator("#tool-proficiency-0 option").evaluateAll(options => options.map(option => option.value));
      if (tool) assert.deepEqual([toolOptions, await page.inputValue("#tool-proficiency-0"), await page.locator("#tool-proficiency-0").isDisabled()], [[tool], tool, true], `${background}: fixed background tool`);
      else assert.deepEqual([toolOptions.filter(Boolean), await page.locator("#tool-proficiency-0").isDisabled()], [["骰子", "龍棋", "紙牌", "三龍牌"], false], `${background}: gaming set choice`);
    }
    await page.selectOption("#class", "fighter");
    for (const race of ["human", "tiefling"]) {
      await page.selectOption("#race", race);
      assert.equal(await page.locator("#race-options-control #character-size-select").isVisible(), true, `${race} size is beside race options`);
      await page.selectOption("#character-size-select", "小型");
      assert.equal(await page.evaluate(() => collectStateObject()["character-size"]), "小型", `${race} size still uses the existing saved field`);
    }
    await page.selectOption("#race", "dragonborn");
    assert.equal(await page.locator("#character-size-select").isVisible(), false, "fixed-size races hide the size choice");
    await page.selectOption("#race", "human");
    await page.fill("#dex", "10");
    assert.equal(await page.locator('#feats-area label[for="derived-feat-human-origin"]').textContent(), "靈活人才", "only the main-card human source label is shortened");
    assert.equal(await page.locator("#race-options-control #feat-choice-human-origin").isVisible(), true, "human origin choice is on the main card with other race options");
    assert.equal(await page.locator('label[for="feat-choice-human-origin"]').count(), 0, "human origin choice omits the repeated visible label");
    assert.equal(await page.locator("#feat-choice-human-origin").getAttribute("aria-label"), "靈活人才：起源專長", "human origin choice retains its accessible name");
    await page.evaluate(() => openCharacterFeatures("race"));
    assert.equal(await page.locator("#raceFeatures [data-feat-choice]").count(), 0, "human details contain rules without duplicating the external choice");
    await page.click("#character-features-modal .app-dialog__close");
    await page.selectOption("#feat-choice-human-origin", "警覺");
    assert.equal(await page.inputValue("#derived-feat-human-origin"), "警覺");
    assert.equal(await page.locator("#derived-feat-human-origin").isDisabled(), false);
    await page.evaluate(() => openCharacterFeatures("class"));
    await page.selectOption("#feat-choice-fighting-style-fighter", "防禦");
    assert.equal(await page.locator('label[for="feat-choice-fighting-style-fighter-2"]').textContent(), "戰鬥風格2", "shortened style label keeps its selector under the original class heading");
    await page.selectOption("#feat-choice-fighting-style-fighter-2", "箭術");
    assert.equal(await page.locator('#feat-choice-fighting-style-fighter-2 option[value="防禦"]').isDisabled(), false, "duplicate style remains selectable");
    assert.equal(await page.locator("#derived-feat-fighting-style-fighter").isDisabled(), false);
    await page.selectOption("#feat-choice-fighter-level-4", "屬性值提升");
    await page.selectOption("#feat-choice-fighter-level-6", "屬性值提升");
    await page.click("#character-features-modal .app-dialog__close");
    await chooseFeat("#derived-feat-human-origin", "醫療兵");
    assert.equal(await page.inputValue("#feat-choice-human-origin"), "醫療兵", "main human choice updates race source");
    assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("action").some(option => option.label === "急救處置")), true, "main feat choice refreshes actions");
    await chooseFeat("#derived-feat-human-origin", "警覺");
    const alertInitiative = await page.inputValue("#initiative-input");
    await chooseFeat("#derived-feat-human-origin", "熟習");
    assert.equal(Number(alertInitiative) - Number(await page.inputValue("#initiative-input")), 3, "main choice removes alert initiative bonus");
    const humanFeatRow = featRowFor(page, "#derived-feat-human-origin");
    await humanFeatRow.locator(".feat-disclosure-toggle").click();
    assert.equal(await humanFeatRow.locator(".feat-selected-name").textContent(), "熟習", "collapsed automatic feat retains its name");
    const collapsedState = await page.evaluate(() => JSON.stringify(collectStateObject()));
    await humanFeatRow.locator(".feat-disclosure-toggle").click();
    assert.equal(await page.evaluate(() => JSON.stringify(collectStateObject())), collapsedState, "disclosure never changes character JSON");
    // 具施法能力（規劃稿決定 23）：戰士、士兵背景（兇蠻打手）、人類本身都不會施法；種族給的專長選擇格選魔法學徒就算。
    const spellcastingCapability = () => page.evaluate(() => [meetsSpellcastingPrerequisite(), hasSpellcastingCapability()]);
    assert.deepEqual(await spellcastingCapability(), [false, false], "fighter / soldier / human without Magic Initiate has no spellcasting");
    await chooseFeat("#derived-feat-human-origin", "魔法學徒");
    assert.deepEqual(await spellcastingCapability(), [true, true], "Magic Initiate in a race feat choice counts as spellcasting");
    await humanFeatRow.locator(".feat-disclosure-toggle").click();
    const magicReminder = page.locator("#class-feature-choice-reminder").getByRole("button", { name: "魔法學徒法術尚未選完前往補填" });
    assert.equal(await magicReminder.isVisible(), true, "Magic Initiate warning appears below race/background");
    await magicReminder.click();
    await page.waitForFunction(() => document.getElementById("derived-feat-human-origin")?.closest(".form-row")?.dataset.featExpanded === "true"
      && document.activeElement?.id === "derived-feat-human-origin-magic-initiate-class");
    await chooseFeat("#derived-feat-human-origin", "熟習");
    await page.evaluate(() => openCharacterFeatures("race"));
    assert.equal(await page.inputValue("#feat-choice-human-origin"), "熟習", "reopening race shows main choice");
    await page.click("#character-features-modal .app-dialog__close");
    await page.selectOption("#feat-choice-human-origin", "警覺");
    assert.equal(await page.inputValue("#initiative-input"), alertInitiative, "source choice restores alert initiative bonus");
    await selectFeatWithoutScrolling("derived-feat-fighter-level-8", "強韌體魄");
    assert.equal(await page.inputValue("#feat-choice-fighter-level-8"), "強韌體魄", "main level feat updates class source");
    assert.equal(await page.locator('#derived-feat-fighter-level-8 option[value="警覺"]').isDisabled(), false, "duplicate feats remain selectable");
    assert.equal(await page.locator('#derived-feat-fighting-style-fighter option[value="熟習"]').count(), 0, "main style choices limited to styles");
    assert.equal(await page.locator('#derived-feat-human-origin option[value="屬性值提升"]').count(), 0, "main human choices limited to origin feats");
    await chooseFeat("#derived-feat-fighting-style-fighter", "巨武器戰鬥");
    assert.equal(await page.inputValue("#feat-choice-fighting-style-fighter"), "巨武器戰鬥", "main fighting style updates source");
    assert.equal(await page.locator('#derived-feat-fighting-style-fighter-2 option[value="巨武器戰鬥"]').isDisabled(), false, "main extra style permits duplicate");
    assert.equal(await page.locator('#feat-choice-fighting-style-fighter-2 option[value="巨武器戰鬥"]').isDisabled(), false, "source extra style permits duplicate");
    await page.evaluate(() => {
      const select = document.getElementById("derived-feat-fighting-style-fighter-2");
      select.value = "巨武器戰鬥";
      select.dispatchEvent(new Event("change"));
    });
    assert.equal(await page.inputValue("#derived-feat-fighting-style-fighter-2"), "巨武器戰鬥", "invalid selection is retained");
    assert.equal(await page.locator("#derived-feat-fighting-style-fighter-2-desc .feat-eligibility-warning").textContent(), "專長不可重複選擇", "duplicate selection warns");
    await chooseFeat("#derived-feat-fighting-style-fighter", "防禦");
    assert.equal(await page.locator("#derived-feat-fighting-style-fighter-2-desc .feat-eligibility-warning").count(), 0, "released duplicate becomes usable");
    assert.equal(await page.locator('#derived-feat-fighting-style-fighter-2 option[value="巨武器戰鬥"]').isDisabled(), false, "changing main style releases previous choice");
    assert.equal(await page.locator('#derived-feat-fighter-level-8 option[value="擒抱者"]').isDisabled(), false, "unmet prerequisites remain selectable");
    await page.fill("#dex", "13");
    await page.press("#dex", "Tab");
    assert.equal(await page.locator('#derived-feat-fighter-level-8 option[value="擒抱者"]').isDisabled(), false, "main prerequisites refresh after ability change");
    await page.fill("#dex", "10");
    await page.press("#dex", "Tab");
    assert.equal(await page.locator('#feat-choice-fighter-level-8 option[value="警覺"]').isDisabled(), false);
    const saved = await page.evaluate(() => collectStateObject());
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, hp: "10" }));
    assert.equal(await page.inputValue("#derived-feat-fighter-level-8"), "強韌體魄", "partial state keeps feat choices");
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => document.getElementById("level").value === "8");
    assert.equal(await page.inputValue("#derived-feat-human-origin"), "警覺", "autosave human feat");
    assert.equal(await page.inputValue("#derived-feat-fighter-level-8"), "強韌體魄", "autosave level feat");
    await page.selectOption("#level", "6");
    assert.equal(await page.locator("#derived-feat-fighter-level-8").count(), 0, "lower level removes grant");
    await importCharacterJson(page, "feat-regression.json", saved);
    await page.waitForFunction(() => document.getElementById("derived-feat-fighter-level-8")?.value === "強韌體魄");
    assert.equal(await page.isChecked("#manual-feat-management"), false, "new JSON keeps explicit automation");
    const automaticValues = await page.evaluate(() => getFeatSelects().map(select => select.value));
    await page.check("#manual-feat-management");
    assert.equal(await page.locator("#feats-area > .form-row").count(), 0, "first manual set starts empty instead of copying automation");
    assert.equal(await page.locator("#feat-add-empty").isVisible(), true, "empty manual set offers an add entry");
    assert.deepEqual(await page.evaluate(() => [document.getElementById("feat-choice-human-origin").value, document.getElementById("feat-choice-human-origin").disabled]),
      ["警覺", true], "race source keeps its automatic value, disabled");
    assert.equal(await page.locator("#human-origin-row .manual-feat-guidance").isVisible(), true, "race source shows manual guidance instead of hiding");
    await page.locator("#feat-add-empty").click();
    await chooseFeat("#feat-0", "魔法學徒");
    assert.equal(await page.evaluate(() => getClassFeatureChoiceIssues().some(issue => issue.message === "魔法學徒法術尚未選完")), true,
      "manual Magic Initiate participates in the shared missing-choice warning");
    assert.deepEqual(await spellcastingCapability(), [true, true], "Magic Initiate in a manual feat row counts as spellcasting");
    await chooseFeat("#feat-0", "醫療兵");
    assert.deepEqual(await spellcastingCapability(), [false, false], "replacing the manual Magic Initiate removes spellcasting");
    // 子職會施法（三分之一施法，A2）也算：假的子職掛進 classRules、選在 #subclass；子職取得的 3 級以前不算。
    assert.deepEqual(await page.evaluate(() => {
      const rules = classRules.fighter;
      const original = rules.subclasses;
      const select = document.getElementById("subclass");
      const previous = select.value;
      rules.subclasses = [...original, { id: "test-third", name: "測試", shortName: "測試", spellcasting: "third", features: [] }];
      select.add(new Option("測試", "test-third"));
      select.value = "test-third";
      try {
        return [meetsSpellcastingPrerequisite(), hasSpellcastingCapability(),
          hasSpellcastingCapabilityForSelections({ classEntries: [{ classId: "fighter", level: 2, subclassId: "test-third" }], background: "soldier", race: "human" }),
          hasSpellcastingCapabilityForSelections({ classEntries: [{ classId: "fighter", level: 3, subclassId: "champion" }], background: "soldier", race: "human" })];
      } finally {
        select.querySelector('option[value="test-third"]').remove();
        select.value = previous;
        rules.subclasses = original;
      }
    }), [true, true, false, false], "a spellcasting subclass counts from the subclass level");
    assert.deepEqual(await spellcastingCapability(), [false, false], "the test subclass is removed");
    await rows.last().locator('[data-feat-action="add"]').click();
    await chooseFeat("#feat-1", "防禦");
    assert.equal(await page.inputValue("#feat-1"), "防禦", "self-management removes automatic option restrictions");
    await rows.last().locator('[data-feat-action="add"]').click();
    await chooseFeat("#feat-2", "強韌體魄");
    await featRowFor(page, "#feat-1").locator('[data-feat-action="delete"]').click();
    assert.equal(await page.inputValue("#feat-1"), "強韌體魄", "manual rows reindex after deletion");
    await rows.last().locator('[data-feat-action="add"]').click();
    await chooseFeat("#feat-2", "箭術");
    const manualFeatRow = featRowFor(page, "#feat-2");
    await manualFeatRow.locator(".feat-disclosure-toggle").click();
    assert.equal(await manualFeatRow.locator(".feat-selected-name").textContent(), "箭術", "manual feat collapses with its name");
    assert.equal(await page.locator("#feats-area [data-feat-source]").count(), 0, "manual set has no source rows");
    await page.selectOption("#class", "bard");
    await page.selectOption("#background", "criminal");
    assert.deepEqual(await page.evaluate(() => getFeatSelects().map(select => select.value)), ["醫療兵", "強韌體魄", "箭術"], "class and background changes leave the manual set alone");
    const manualSaved = await page.evaluate(() => collectStateObject());
    const managedValues = manualSaved.__managedFeatRows.map(row => row.value);
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, hp: "10" }));
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), managedValues, "partial updates preserve manual rows");
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => document.getElementById("manual-feat-management").checked);
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), managedValues, "manual edits/deletions survive autosave");
    assert.equal(await featRowFor(page, "#feat-2").locator(".feat-selected-name").textContent(), "箭術",
      "autosaved manual feat remembers collapse and retains its name");
    await chooseFeat("#feat-1", "防禦");
    await importCharacterJson(page, "manual-feats.json", manualSaved);
    await page.waitForFunction(() => document.getElementById("feat-1")?.value === "強韌體魄");
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), managedValues, "manual JSON round trip");
    const importedRoleUrl = page.url();
    const manualHash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await gotoWorkspaceSheet(page, new URL(manualHash, url).href);
    await gotoWorkspaceSheet(page, new URL(manualHash, url).href);
    await page.waitForFunction(() => window.SHARE_MODE && document.getElementById("manual-feat-management").checked);
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), managedValues, "manual share round trip");
    await gotoWorkspaceSheet(page, importedRoleUrl);
    await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("manual-feat-management").checked);
    await page.uncheck("#manual-feat-management");
    assert.equal(await page.locator("#derived-feat-background").isDisabled(), true, "toggle off restores locks");
    assert.equal(await page.inputValue("#derived-feat-background"), "警覺", "toggle off restores background source");
    assert.equal(await rows.count(), 0, "manual rows do not carry into automation");
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)), managedValues, "manual set kept while automatic");
    await page.check("#manual-feat-management");
    assert.deepEqual(await page.evaluate(() => getFeatSelects().map(select => select.value)), managedValues, "switching back restores the manual set unchanged");
    await page.uncheck("#manual-feat-management");
    await page.evaluate(saved => applyStateObject(saved), saved);
    assert.deepEqual(await page.evaluate(() => getFeatSelects().map(select => select.value)), automaticValues, "automatic set restores its own selections");
    const legacy = { class: "fighter", level: "1", race: "elf", "feats-area-count": 2, "feat-0": "熟習", "feat-1": "警覺", "derived-feat-fighting-style-fighter": "箭術" };
    await importCharacterJson(page, "legacy-feats.json", legacy);
    await page.waitForFunction(() => document.getElementById("manual-feat-management").checked && collectManagedFeatRows().at(-1)?.value === "警覺");
    assert.equal(await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).count(), 0, "safe automatic JSON migration stays quiet");
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), false, "legacy feats without foreign player spells remain in automatic spell management");
    assert.equal(await page.inputValue("#feat-choice-fighting-style-fighter"), "箭術", "legacy style migrates to source");
    assert.deepEqual(await page.evaluate(() => getFeatSelects().map(select => select.value).slice(-3)), ["箭術", "熟習", "警覺"],
      "legacy source rows become numbered feats before the old custom rows");
    assert.equal(await page.locator("#feats-area [data-feat-source]").count(), 0, "legacy migration leaves no source rows");
    assert.equal(await page.locator("#feat-1").isDisabled(), false, "legacy feat editable");
    const legacyLastToggle = rows.last().locator(".feat-disclosure-toggle");
    if (await legacyLastToggle.getAttribute("aria-expanded") === "false") await legacyLastToggle.click();
    assert.equal(await rows.last().locator('[data-feat-action="delete"]').isVisible(), true);
    assert.equal(await rows.last().locator('[data-feat-action="add"]').isVisible(), true);
    const migrated = await browser.newPage();
    try {
      await openMigratedCharacter(migrated, url, legacy);
      await migrated.waitForFunction(() => document.getElementById("manual-feat-management").checked);
      assert.equal(await migrated.evaluate(() => SpellManagement.isManual()), false, "legacy autosave keeps automatic spell management");
      assert.equal(await migrated.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).count(), 0, "safe automatic autosave migration stays quiet");
      assert.deepEqual(await migrated.evaluate(() => getFeatSelects().map(select => select.value).slice(-3)), ["箭術", "熟習", "警覺"], "legacy local save retains feats");
    } finally { await migrated.close(); }
    await page.evaluate(saved => applyStateObject(saved), saved);
    await page.selectOption("#class", "warlock");
    await page.evaluate(() => openCharacterFeatures("invocations"));
    const lessons = page.locator('#eldritch-invocations-output input[data-invocation-name="遠古者的教誨"]');
    await lessons.first().check();
    assert.equal(await page.locator('#feats-area label[for="derived-feat-lessons-1"]').textContent(), "原初教習", "one lesson hides the number");
    assert.equal(await page.locator('label[for="feat-choice-lessons-1"]').textContent(), "遠古者的教誨 1：起源專長", "invocation source keeps its full label");
    await page.selectOption("#feat-choice-lessons-1", "熟習");
    await lessons.nth(1).check();
    assert.equal(await page.locator('#feats-area label[for="derived-feat-lessons-1"]').textContent(), "原初教習1");
    assert.equal(await page.locator('#feats-area label[for="derived-feat-lessons-2"]').textContent(), "原初教習2");
    await lessons.nth(2).check();
    assert.equal(await page.locator('#feats-area label[for="derived-feat-lessons-3"]').textContent(), "原初教習3", "additional lessons are numbered");
    await lessons.nth(2).uncheck();
    assert.deepEqual(await page.evaluate(() => collectStateObject().__managedFeatRows), [], "automatic source rows never enter the manual set");
    assert.equal(await page.locator('#feat-choice-lessons-2 option[value="熟習"]').isDisabled(), false, "lessons duplicates remain selectable");
    await page.selectOption("#feat-choice-lessons-2", "醫療兵");
    await page.click("#character-features-modal .app-dialog__close");
    await chooseFeat("#derived-feat-lessons-2", "強韌體魄");
    assert.equal(await page.inputValue("#feat-choice-lessons-2"), "強韌體魄", "main invocation choice updates source");
    assert.equal(await page.locator('#derived-feat-lessons-2 option[value="熟習"]').isDisabled(), false, "main invocation permits repeat lessons choice");
    await chooseFeat("#derived-feat-lessons-2", "醫療兵");
    const invocationState = await page.evaluate(() => collectStateObject());
    await page.evaluate(state => applyStateObject(state), invocationState);
    assert.equal(await page.inputValue("#derived-feat-lessons-2"), "醫療兵", "repeat invocation restore");
    await page.evaluate(() => openCharacterFeatures("invocations"));
    await lessons.first().uncheck();
    assert.equal(await page.locator("#derived-feat-lessons-1").count(), 0, "uncheck removes invocation feat");
    assert.equal(await page.locator('#feats-area label[for="derived-feat-lessons-2"]').textContent(), "原初教習", "remaining lesson hides its number without changing its key");
    await page.selectOption("#level", "1");
    assert.equal(await page.locator('#eldritch-invocations-output [data-feat-choice]').count(), 0, "lower level removes unavailable invocation choices");
    await page.selectOption("#level", "8");
    await page.selectOption("#class", "ranger");
    await page.evaluate(() => selectCharacterFeatureTab("class"));
    await page.check("#ranger-fighting-style");
    await page.click("#character-features-modal .app-dialog__close");
    await chooseFeat("#derived-feat-fighting-style-ranger", "防禦");
    assert.equal(await page.inputValue("#feat-choice-fighting-style-ranger"), "防禦", "main ranger style updates source");
    await page.evaluate(() => openCharacterFeatures("class"));
    await page.selectOption("#feat-choice-fighting-style-ranger", "箭術");
    assert.equal(await page.inputValue("#derived-feat-fighting-style-ranger"), "箭術", "ranger source updates main style");
    await page.check("#ranger-druidic-warrior");
    assert.equal(await page.locator("#derived-feat-fighting-style-ranger").count(), 0, "ranger caster alternative removes style");
    await page.selectOption("#class", "paladin");
    await page.evaluate(() => selectCharacterFeatureTab("class"));
    await page.check("#paladin-fighting-style");
    await page.click("#character-features-modal .app-dialog__close");
    await chooseFeat("#derived-feat-fighting-style-paladin", "防禦");
    assert.equal(await page.inputValue("#feat-choice-fighting-style-paladin"), "防禦", "main paladin style updates source");
    await page.evaluate(() => openCharacterFeatures("class"));
    await page.check("#paladin-blessed-warrior");
    assert.equal(await page.locator("#derived-feat-fighting-style-paladin").count(), 0, "caster alternative removes style");
    await importQuickBuild(page, {
      class: "fighter", background: "soldier", race: "human",
      raceOptions: { feat: "魔法學徒", featOptions: { spellClass: "wizard", cantrips: ["light", "mage-hand"], levelOneSpells: ["shield"] } },
      levelOne: { fightingStyle: "防禦" }
    });
    assert.equal(await page.inputValue("#derived-feat-human-origin"), "魔法學徒", "quick-build uses human source");
    assert.equal(await page.inputValue("#derived-feat-fighting-style-fighter"), "防禦", "quick-build uses style source");
    assert.equal(await page.inputValue("#derived-feat-human-origin-magic-initiate-level-1"), "shield");
    const magicSaved = await page.evaluate(() => collectStateObject());
    const manualMagic = await page.evaluate(() => {
      const toggle = document.getElementById("manual-feat-management");
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change"));
      return collectStateObject();
    });
    assert.equal(manualMagic["derived-feat-human-origin-magic-initiate-cantrip-2"], "mage-hand", "manual save keeps automatic magic spell selections");
    await page.evaluate(state => applyStateObject(Object.fromEntries(Object.entries(state).reverse())), manualMagic);
    assert.equal(await page.locator("#derived-feat-human-origin").count(), 0, "manual restore shows only the manual set");
    await page.evaluate(() => {
      const toggle = document.getElementById("manual-feat-management");
      toggle.checked = false;
      toggle.dispatchEvent(new Event("change"));
    });
    assert.equal(await page.inputValue("#derived-feat-human-origin-magic-initiate-cantrip-2"), "mage-hand", "automatic magic spell selections survive manual save, restore and switch back");
    await page.evaluate(saved => applyStateObject(saved), magicSaved);
    await page.selectOption("#level", "8");
    await page.click("#character-features-modal .app-dialog__close");
    await chooseFeat("#derived-feat-fighter-level-4", "魔法學徒");
    await chooseFeat("#derived-feat-fighter-level-6", "魔法學徒");
    assert.equal(await page.locator('#feat-choice-fighter-level-8 option[value="魔法學徒"]').isDisabled(), false, "extra magic initiate remains selectable");
    assert.equal(await page.locator('#derived-feat-fighter-level-8 option[value="魔法學徒"]').isDisabled(), false, "main extra magic initiate remains selectable");
    await chooseFeat("#derived-feat-fighter-level-8", "魔法學徒");
    assert.equal(await page.locator("#derived-feat-fighter-level-8-desc .feat-eligibility-warning").count(), 1, "fourth magic initiate warns");
    assert.equal(await page.evaluate(() => getMagicInitiateConfigs().length), 3, "invalid extra magic initiate grants no spell rows");
    await page.evaluate(saved => applyStateObject(Object.fromEntries(Object.entries(saved).reverse())), magicSaved);
    assert.equal(await page.inputValue("#derived-feat-human-origin-magic-initiate-cantrip-2"), "mage-hand", "magic initiate restores spells");
    await page.selectOption("#background", "sage");
    assert.equal(await page.inputValue("#derived-feat-human-origin-magic-initiate-class"), "", "background takes priority over duplicate magic list");
    assert.equal(await page.locator('#derived-feat-human-origin-magic-initiate-class option[value="wizard"]').isDisabled(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    await chooseFeat("#derived-feat-human-origin", "熟習");
    await selectFeatWithoutScrolling("derived-feat-fighting-style-fighter", "巨武器戰鬥");
    assert.equal(await page.inputValue("#feat-choice-human-origin"), "熟習", "narrow viewport main choice works without modal");
    assert.equal(await page.locator("#character-features-modal").isVisible(), false, "main choice does not open modal");
    const fits = await page.locator("#derived-feat-human-origin").evaluate(select => {
      const control = select.getBoundingClientRect();
      const card = select.closest(".section").getBoundingClientRect();
      return control.left >= card.left && control.right <= card.right;
    });
    assert.equal(fits, true, "narrow main control fits card");
    await page.evaluate(saved => applyStateObject(saved), saved);
    const shareUrl = await page.evaluate(async () => encodeStateToHash(collectShareState()));
    await gotoWorkspaceSheet(page, new URL(shareUrl, url).href);
    await gotoWorkspaceSheet(page, new URL(shareUrl, url).href);
    await page.waitForFunction(() => window.SHARE_MODE === true && document.getElementById("level").value === "8");
    assert.equal(await page.isChecked("#manual-feat-management"), false, "new share keeps explicit automation");
    assert.equal(await page.inputValue("#derived-feat-human-origin"), "警覺", "share human feat");
    assert.equal(await page.inputValue("#derived-feat-fighter-level-8"), "強韌體魄", "share level feat");
    console.log("Feat management: bidirectional choices, option restrictions, automation, manual edits/add/delete, repeat invocations, legacy migration and new JSON/share/autosave passed.");
  } finally { await page.close(); }
}

async function verifyFeatEligibilityWarnings(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode);
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "8", background: "soldier", race: "human",
      str: "10", dex: "10", con: "10", int: "10", wis: "10", cha: "10",
      "speed-input": "30", "manual-feat-management": false,
      "feat-choice-fighter-level-4": "迅捷步法", "feat-choice-fighter-level-8": "臨陣施法"
    }));
    const caster = page.locator("#derived-feat-fighter-level-8");
    assert.equal(await caster.evaluate(select => select.selectedOptions[0].label), "臨陣施法(通用・擴充)");
    assert.equal(await page.locator("#derived-feat-fighter-level-8 + span:visible").textContent(), "臨陣施法(通用)");
    const collapsedWarningRow = featRowFor(page, "#derived-feat-fighter-level-4");
    assert.equal(await collapsedWarningRow.locator(".feat-disclosure-toggle").getAttribute("aria-expanded"), "true", "ineligible feat starts expanded");
    await collapsedWarningRow.locator(".feat-disclosure-toggle").click();
    assert.equal(await collapsedWarningRow.locator(".feat-disclosure-warning").isVisible(), true, "collapsed ineligible feat still displays warning");
    await collapsedWarningRow.locator(".feat-disclosure-toggle").click();
    const warning = page.locator("#derived-feat-fighter-level-4-desc .feat-eligibility-warning");
    assert.equal(await warning.textContent(), "角色未達專長使用條件");
    await page.selectOption("#derived-feat-fighter-level-4", "兇蠻打手");
    assert.equal(await warning.textContent(), "專長不可重複選擇", "background duplicate names duplicate cause");
    assert.equal(await page.locator("#derived-feat-background-desc .feat-eligibility-warning").count(), 0, "background keeps duplicate priority");
    assert.equal(await page.evaluate(() => buildPdfPrecheckMessages().some(entry => entry.message === "兇蠻打手：專長不可重複選擇（不套用自動計算加值）。")), true, "PDF precheck names duplicate cause");
    await collapsedWarningRow.locator(".feat-disclosure-toggle").click();
    assert.equal(await collapsedWarningRow.locator(".feat-disclosure-warning").textContent(), "專長不可重複選擇", "collapsed duplicate shows duplicate cause");
    await collapsedWarningRow.locator(".feat-disclosure-toggle").click();
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.equal(await page.locator("#feat-choice-fighter-level-4-warning").textContent(), "專長不可重複選擇", "class detail choice names duplicate cause");
    await page.click("#character-features-modal .app-dialog__close");
    assert.equal(await page.evaluate(() => getFeatUnusableMessage({ unusableReasons: { ineligible: true, duplicate: true } })), "角色未達專長使用條件；專長不可重複選擇", "combined causes show both messages");
    await page.selectOption("#derived-feat-fighter-level-4", "迅捷步法");
    assert.equal(await warning.textContent(), "角色未達專長使用條件", "prerequisite cause restores original message");
    assert.equal(await page.inputValue("#speed-display"), "30", "ineligible speedy feat adds no speed");
    assert.equal(await page.evaluate(() => hasSelectedFeat("臨陣施法")), false, "ineligible caster feat is inactive");
    assert.equal(await page.evaluate(() => getActiveEffectAdvantages().專注), undefined, "an inactive feat grants no concentration advantage");
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    assert.match(await page.locator("#tabletop-speed").textContent(), /30/u, "tabletop speed also excludes ineligible feat");
    assert.equal(await page.locator("#tabletop-overview-rule-summary").textContent().then(text => text.includes("閃避反擊")), false, "tabletop effect excludes ineligible feat");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.equal(await warning.evaluate(el => el.nextElementSibling.classList.contains("feat-desc-title")), true, "warning precedes feat title");
    for (const family of ["classic", "warm"]) {
      for (const theme of ["light", "dark"]) {
        assert.equal(await warning.evaluate((el, { family, theme }) => {
          document.documentElement.dataset.uiTheme = family;
          document.documentElement.dataset.theme = theme;
          const probe = document.createElement("span");
          probe.style.color = "var(--warning)";
          document.body.append(probe);
          const matches = getComputedStyle(el).color === getComputedStyle(probe).color;
          probe.remove();
          const rect = el.getBoundingClientRect();
          const parent = el.parentElement.getBoundingClientRect();
          return matches && rect.width > 0 && rect.right <= parent.right && el.scrollWidth <= el.clientWidth;
        }, { family, theme }), true, `${family}/${theme}: themed warning fits narrow card`);
      }
    }
    const invalid = await page.evaluate(() => collectStateObject());
    await page.fill("#dex", "13");
    await page.press("#dex", "Tab");
    assert.equal(await warning.count(), 0, "meeting prerequisites clears warning");
    assert.equal(await page.inputValue("#speed-display"), "40", "qualified speedy feat adds speed");
    await page.fill("#dex", "10");
    await page.press("#dex", "Tab");
    assert.equal(await page.inputValue("#derived-feat-fighter-level-4"), "迅捷步法", "losing prerequisites preserves choice");
    assert.equal(await page.inputValue("#speed-display"), "30", "losing prerequisites removes speed");
    await page.check("#manual-feat-management");
    await page.locator("#feat-add-empty").click();
    await selectManualFeat(page, "feat-0", "迅捷步法");
    await featRowFor(page, "#feat-0").locator('[data-feat-action="add"]').click();
    await selectManualFeat(page, "feat-1", "臨陣施法");
    assert.equal(await page.locator(".feat-eligibility-warning").count(), 0, "manual mode has no eligibility warning");
    assert.equal(await page.inputValue("#speed-display"), "40", "manual mode applies ineligible feat bonus");
    assert.equal(await page.evaluate(() => hasSelectedFeat("臨陣施法")), true, "manual mode enables caster feat");
    assert.equal(await page.evaluate(() => getTabletopRollModes().concentration?.mode), "advantage", "concentration uses the active feat");
    assert.equal(await page.evaluate(() => getTabletopRollModes()["save:con"]), undefined, "other Constitution saves do not use the feat");
    await page.evaluate(() => TabletopMode.setMode("tabletop"));
    assert.match(await page.locator("#tabletop-speed").textContent(), /40/u, "manual mode enables tabletop speed bonus");
    assert.equal(await page.locator("#tabletop-overview-rule-summary").textContent().then(text => text.includes("閃避反擊")), true, "manual mode enables tabletop effect");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.equal(await page.evaluate(() => buildPdfPrecheckMessages().some(entry => entry.message.includes("角色未達專長使用條件"))), false, "manual mode has no PDF eligibility reminder");
    await page.uncheck("#manual-feat-management");
    assert.equal(await page.inputValue("#speed-display"), "30", "automatic mode restores numeric gating");
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => document.getElementById("derived-feat-fighter-level-4")?.value === "迅捷步法");
    assert.equal(await warning.count(), 1, "autosave retains invalid choice and warning");
    await page.evaluate(state => applyStateObject(Object.fromEntries(Object.entries(state).reverse())), invalid);
    assert.equal(await warning.count(), 1, "JSON state restores invalid choice independent of field order");
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await gotoWorkspaceSheet(page, new URL(hash, url).href);
    await gotoWorkspaceSheet(page, new URL(hash, url).href);
    await page.waitForFunction(() => window.SHARE_MODE && document.getElementById("derived-feat-fighter-level-4")?.value === "迅捷步法");
    assert.equal(await warning.count(), 1, "share restores invalid choice and warning");
    assert.equal(await page.inputValue("#speed-display"), "30", "share restores inactive numeric effect");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    await page.evaluate(() => {
      window.validatePdfCharacterName = async () => ({ fits: true });
      window.validatePdfEnglishName = async () => ({ fits: true });
      window.exportCharacterPdfFromState = async (state, options) => { window.__featWarningPdfExport = state; window.__featWarningPdfOptions = options; };
    });
    await clickMenuEntry(page, "#export-pdf-btn");
    const dialog = page.locator(".pdf-export-flow-modal");
    assert.equal(await dialog.getByText("迅捷步法：角色未達專長使用條件（不套用自動計算加值）。", { exact: true }).count(), 1, "PDF precheck shows same warning");
    await page.press("body", "Escape");
    assert.equal(await dialog.count(), 0, "PDF warning can be cancelled");
    assert.equal(await warning.count(), 1, "cancelling PDF preserves selected feat warning");
    assert.equal(await page.evaluate(() => document.activeElement.id), "utility-menu-toggle", "closing PDF returns focus to the menu button");
    await clickMenuEntry(page, "#export-pdf-btn");
    await dialog.getByRole("button", { name: "繼續", exact: true }).click();
    await dialog.locator(".pdf-export-choice-option").filter({ hasText: "赤赤AkaA 橫式角色卡" }).click();
    await page.fill("#pdf-export-character-name", "專長警示驗證");
    await dialog.getByRole("button", { name: "下一步", exact: true }).click();
    await dialog.getByRole("button", { name: "可編輯表單版", exact: false }).click();
    await page.waitForFunction(() => !!window.__featWarningPdfExport);
    assert.equal(await page.evaluate(() => window.__featWarningPdfExport["speed-display"]), "30", "forced PDF uses gated numeric values");
    assert.equal(await page.evaluate(() => window.__featWarningPdfExport["derived-feat-fighter-level-4"]), "迅捷步法", "forced PDF preserves selected feat");
    // 迅捷步法改走內容檔的給予（第 7 步）：沒達到使用條件時，匯出流程帶的效果來源速度加值是空的。
    assert.deepEqual(await page.evaluate(() => window.__featWarningPdfOptions.effectSpeedBonuses), [], "export flow passes the gated Speedy result");
    await page.addScriptTag({ path: path.join(__dirname, "pdf-field-map.js") });
    assert.equal(await page.evaluate(() => buildPdfFieldPayload(window.__featWarningPdfExport, window.__featWarningPdfOptions).speed1), "30", "PDF speed field excludes the ineligible feat");
    console.log("Feat eligibility: selection retention, theme warnings, numeric gating, manual override, JSON/share/autosave and advisory PDF export passed.");
  } finally { await context.close(); }
}

async function verifyLegacyShareFeatCompatibility(browser, url) {
  const legacy = {
    class: "fighter", level: "7", background: "sage", race: "human",
    "feats-area-count": 2,
    "feat-0": "魔法學徒", "feat-0-magic-initiate-class": "cleric",
    "feat-0-magic-initiate-cantrip-1": "light", "feat-0-magic-initiate-cantrip-2": "guidance",
    "feat-0-magic-initiate-level-1": "bless", "feat-1": "醫療兵",
    "derived-feat-background": "魔法學徒",
    "derived-feat-background-magic-initiate-class": "wizard",
    "derived-feat-background-magic-initiate-cantrip-1": "mage-hand",
    "derived-feat-background-magic-initiate-cantrip-2": "light",
    "derived-feat-background-magic-initiate-level-1": "shield",
    "derived-feat-fighting-style-fighter": "箭術",
    "derived-feat-fighting-style-fighter-2": "防禦"
  };
  const localSave = JSON.stringify({ class: "rogue", level: "1", race: "orc", background: "soldier",
    "feats-area-count": 1, "feat-0": "強韌體魄", "manual-feat-management": false });
  const encoder = await browser.newPage();
  await encoder.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  try {
    await gotoWorkspaceSheet(encoder, url);
    await encoder.waitForFunction(() => !!window.TabletopMode);
    for (const versioned of [false, true]) {
      const data = versioned ? { ...legacy, __shareStateVersion: 1 } : legacy;
      const compressed = await encoder.evaluate(async data => {
        const bytes = await compressJson(JSON.stringify(data));
        if (!bytes) throw new Error("Compressed share test requires CompressionStream");
        return `#s2=${bytesToBase64Url(bytes)}`;
      }, data);
      const hashes = [`#s=${Buffer.from(JSON.stringify(data), "utf8").toString("base64")}`, compressed];
      for (const hash of hashes) {
        const context = await browser.newContext();
        const errors = [];
        await context.addInitScript(localSave => {
          if (localStorage.getItem("dndchar_autosave_v1") === null) localStorage.setItem("dndchar_autosave_v1", localSave);
        }, localSave);
        const page = await context.newPage();
        await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
        page.on("pageerror", error => errors.push(String(error)));
        const label = `${hash.startsWith("#s2=") ? "#s2" : "#s"} ${versioned ? "versioned" : "unversioned"}`;
        try {
          await gotoWorkspaceSheet(page, new URL(hash, url).href);
          await page.waitForFunction(() => window.SHARE_MODE && document.getElementById("manual-feat-management").checked);
          assert.equal(await page.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true }).count(), 0, `${label}: shared migration stays quiet`);
          assert.equal(await page.inputValue("#class"), "fighter", `${label}: share overrides local character`);
          // 原本畫面上的來源列（背景、人類起源、兩個戰鬥風格、4／6 級）加上舊的自訂列，依序成為專長1…N。
          assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => row.value)),
            ["魔法學徒", "", "箭術", "防禦", "", "", "魔法學徒", "醫療兵"], `${label}: source and custom rows become numbered feats in order`);
          assert.deepEqual(await page.evaluate(() => [0, 6].map(index => collectManagedFeatRows()[index].magic)), [
            { class: "wizard", cantrip1: "mage-hand", cantrip2: "light", level1: "shield" },
            { class: "cleric", cantrip1: "light", cantrip2: "guidance", level1: "bless" }
          ], `${label}: preserves Magic Initiate choices`);
          assert.deepEqual(await page.evaluate(() => ["fighting-style-fighter", "fighting-style-fighter-2"].map(key => {
            const select = document.getElementById(getFeatChoiceId(key));
            return [select.value, select.disabled];
          })), [["箭術", true], ["防禦", true]], `${label}: automatic set keeps legacy source choices, disabled`);
          assert.equal(await page.locator("#feat-0").isDisabled(), false, `${label}: legacy feats editable`);
          assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("action").some(option => option.label === "急救處置")), true, `${label}: feat actions work`);
          const values = await page.evaluate(() => collectManagedFeatRows().map(row => ({ key: row.key, value: row.value, magic: row.magic })));
          const upgraded = await page.evaluate(() => collectShareState());
          assert.equal(upgraded["manual-feat-management"], true, `${label}: new share records migrated mode`);
          const upgradedHash = await page.evaluate(data => encodeStateToHash(data), upgraded);
          await gotoWorkspaceSheet(page, new URL(upgradedHash, url).href);
          await gotoWorkspaceSheet(page, new URL(upgradedHash, url).href);
          await page.waitForFunction(() => window.SHARE_MODE && document.getElementById("manual-feat-management").checked);
          assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => ({ key: row.key, value: row.value, magic: row.magic }))), values, `${label}: re-share preserves all feats and spell choices`);
          if (!versioned && hash.startsWith("#s=")) {
            if (await page.locator("#legal-close-btn").isVisible()) {
              if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
            }
            // 分享模式鎖定這個開關，看的人點不到；資料相容仍要驗，所以直接改欄位並觸發 change。
            assert.equal(await page.evaluate(() => document.getElementById("manual-feat-management").inert), true, "share mode locks the manual feat switch");
            await page.evaluate(() => { const toggle = document.getElementById("manual-feat-management"); toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true })); });
            const automatic = await page.evaluate(() => collectShareState());
            assert.equal(automatic["manual-feat-management"], false, "migrated share can explicitly return to automation");
            const automaticHash = await page.evaluate(data => encodeStateToHash(data), automatic);
            await gotoWorkspaceSheet(page, new URL(automaticHash, url).href);
            await gotoWorkspaceSheet(page, new URL(automaticHash, url).href);
            await page.waitForFunction(() => window.SHARE_MODE && document.getElementById("level").value === "7");
            assert.equal(await page.isChecked("#manual-feat-management"), false, "re-shared automation does not trigger legacy migration again");
            assert.equal(await page.locator("#feats-area .form-row:not([data-feat-source])").count(), 0, "automation shows no custom feat rows");
            assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => ({ key: row.key, value: row.value, magic: row.magic }))), values,
              "re-shared automation keeps the manual set");
            assert.equal(await page.inputValue("#derived-feat-fighting-style-fighter"), "箭術");
            assert.equal(await page.locator("#derived-feat-fighting-style-fighter").isDisabled(), false, "migrated automatic source supports bidirectional selection");
            assert.equal(await page.inputValue("#derived-feat-background-magic-initiate-cantrip-1"), "mage-hand", "automatic background magic choices survive");
            if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
            const restoredStyleToggle = featRowFor(page, "#derived-feat-fighting-style-fighter").locator(".feat-disclosure-toggle");
            if (await restoredStyleToggle.getAttribute("aria-expanded") === "false") await restoredStyleToggle.click();
            assert.equal(await page.evaluate(() => document.getElementById("derived-feat-fighting-style-fighter").inert), true, "share mode locks feat rows");
            await page.evaluate(() => { const select = document.getElementById("derived-feat-fighting-style-fighter"); select.value = "巨武器戰鬥"; select.dispatchEvent(new Event("change", { bubbles: true })); });
            assert.equal(await page.inputValue("#feat-choice-fighting-style-fighter"), "巨武器戰鬥", "migrated share main style updates source");
          }
          await page.evaluate(async () => { await saveAllFields(); flushPendingAutosave(); });
          assert.equal(await page.evaluate(() => localStorage.getItem("dndchar_autosave_v1")), localSave, `${label}: share leaves device autosave intact`);
          assert.deepEqual(errors, [], `${label}: browser runtime errors`);
        } finally { await context.close(); }
      }
    }
    console.log("Legacy share feats: #s/#s2, unversioned/versioned payloads, migration, spell choices, actions, new re-share, automation switch and local-save isolation passed.");
  } finally { await encoder.close(); }
}

async function verifyLegacyEmptyFeatRows(browser, url) {
  const context = await browser.newContext();
  await disableClassPrompts(context);
  await context.addInitScript(() => {
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const emptyMagic = { class: "", cantrip1: "", cantrip2: "", level1: "" };
  const blank = { source: "", key: "", label: "專長：", value: "", magic: emptyMagic };
  const legacy = { class: "fighter", level: "1", background: "", race: "elf", "manual-feat-management": true,
    "feats-area-count": 4, "feat-0": "", "feat-1": "legacy-unknown-feat", "feat-2": "", "feat-3": "",
    "feat-2-magic-initiate-class": "wizard", "feat-2-magic-initiate-cantrip-1": "light", "feat-2-magic-initiate-level-1": "shield",
    "feat-3-legacy-note": "keep this row",
    __managedFeatRows: [blank,
      { source: "class", key: "fighter-level-4", label: "第4級專長：", value: "", magic: emptyMagic },
      { ...blank, value: "legacy-unknown-feat" },
      { ...blank, magic: { class: "wizard", cantrip1: "light", cantrip2: "", level1: "shield" } },
      { ...blank, legacyNote: "keep this row" }] };
  const closeNotice = async (target = page) => {
    const dialog = target.getByRole("dialog", { name: "舊版法術資料已轉為手動管理", exact: true });
    if (await dialog.isVisible()) await dialog.getByRole("button", { name: "知道了", exact: true }).click();
  };
  const read = (target = page) => target.evaluate(() => collectManagedFeatRows().map(row => ({ source: row.source, key: row.key, value: row.value, magic: row.magic })));
  const checkManaged = async (label, target = page) => {
    const rows = await read(target);
    assert.equal(rows.length, 4, `${label}: only the truly empty player placeholder is removed`);
    assert.deepEqual(rows.map(row => [row.source, row.key]), Array(4).fill(["", ""]), `${label}: old source rows become numbered feats`);
    assert.equal(rows[0].value, "", `${label}: source still awaiting a feat choice keeps its place`);
    assert.equal(rows[1].value, "legacy-unknown-feat", `${label}: stale flat indices do not overwrite structured unknown selections`);
    assert.deepEqual(rows[2].magic, { class: "wizard", cantrip1: "light", cantrip2: "", level1: "shield" }, `${label}: partial magic choices survive empty feat value`);
    assert.equal(rows[3].value, "", `${label}: unknown content is not mistaken for an empty placeholder`);
    assert.equal(await target.locator("#feats-area [data-feat-source]").count(), 0, `${label}: no source rows in the manual set`);
    assert.equal(await target.locator('#feat-1 option[value="legacy-unknown-feat"]').count(), 1);
    assert.equal(await featRowFor(target, "#feat-1").locator(".feat-selected-name").textContent(), "legacy-unknown-feat", `${label}: unknown old name remains visible`);
  };
  try {
    await gotoWorkspaceSheet(page, url); await page.waitForFunction(() => window.SpellManagement && window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); window.onboardingTour?.finish?.(); });
    const normalized = await page.evaluate(data => normalizeLegacyFeatState(data), legacy);
    assert.equal(normalized.__managedFeatRows.length, 4);
    assert.equal(normalized.__managedFeatRows.at(-1).legacyNote, "keep this row", "unknown raw properties keep their row eligible for restoration");
    await importCharacterJson(page, "legacy-empty-feats.json", legacy);
    await page.waitForFunction(() => window.SpellManagement?.getEntries); await closeNotice();
    await checkManaged("JSON");
    const migrated = await browser.newPage();
    try {
      await openMigratedCharacter(migrated, url, legacy);
      await closeNotice(migrated);
      await checkManaged("autosave startup", migrated);
    } finally { await migrated.close(); }
    const flat = { class: "fighter", level: "1", background: "", race: "elf", "manual-feat-management": true,
      "feat-2-magic-initiate-level-1": "shield", "feat-2-magic-initiate-cantrip-1": "light", "feat-2-magic-initiate-class": "wizard",
      "feats-area-count": 5, "feat-0": "", "feat-1": "醫療兵", "feat-2": "", "feat-3": "", "feat-4": "legacy-flat-feat" };
    await page.evaluate(data => applyStateObject(data), flat); await closeNotice();
    const flatRows = await read();
    // 第一列是原本畫面上仍待選擇的戰鬥風格來源列，其後是舊的自訂列。
    assert.deepEqual(flatRows.map(row => row.value), ["", "醫療兵", "", "legacy-flat-feat"], "flat legacy rows remove only raw empty player placeholders and reindex all meaningful records");
    assert.deepEqual(flatRows[2].magic, { class: "wizard", cantrip1: "light", cantrip2: "", level1: "shield" });
    assert.equal(flatRows.some(row => row.source), false, "the fighter's source still awaiting a fighting style is retained as a numbered feat");
    const emptyLegacy = { class: "", level: "", background: "", race: "", "manual-feat-management": true,
      "feats-area-count": 2, "feat-0": "", "feat-1": "" };
    await page.evaluate(data => { applyStateObject(data); TabletopMode.setMode("sheet"); showTab("basic"); }, emptyLegacy); await closeNotice();
    assert.equal(await page.locator("#feats-area > .form-row").count(), 0, "empty legacy data restores no player placeholder rows");
    assert.equal(await page.locator("#feat-add-empty").isVisible(), true, "zero rows retain an explicit add entry");
    await page.locator("#feat-add-empty").click();
    assert.equal(await page.locator("#feats-area > .form-row").count(), 1);
    assert.equal(await page.locator("#feat-add-empty").isVisible(), false);
    assert.equal(await page.locator("#feat-0-category").evaluate(el => document.activeElement === el), true, "new row focuses its category first");
    assert.equal(await page.locator("#feat-0").isDisabled(), true, "feat waits for a category");
    await selectManualFeat(page, "feat-0", "醫療兵"); assert.equal(await page.inputValue("#feat-0"), "醫療兵");
    const version2 = { ...emptyLegacy, "feats-area-count": 1, "feat-0": "", __managedFeatRows: [blank],
      __spellManagement: { version: 2, manual: true, entries: [] } };
    await page.evaluate(data => applyStateObject(data), version2);
    assert.equal(await page.locator("#feats-area > .form-row").count(), 1, "version 2 deliberate empty rows are preserved");
    const saved = await page.evaluate(() => collectStateObject());
    await page.evaluate(data => applyStateObject(data), JSON.parse(JSON.stringify(saved)));
    assert.equal(await page.locator("#feats-area > .form-row").count(), 1, "new JSON does not repeat legacy placeholder cleanup");
    assert.deepEqual(errors, []);
    console.log("Legacy empty feats: raw-only cleanup, JSON/autosave, source placeholders, unknown selections/properties, magic choices, reindexing and zero-row add entry passed.");
  } finally { await context.close(); }
}

function verifyFeatContent() {
  const { sortByMenuOrder } = require("./tools/content/menu-order");
  const { createSchemaValidators } = require("./tools/content/yaml");
  const validate = createSchemaValidators(["feature", "feat"]).feat;
  const base = { id: "新專長", source: "extended", effects: [{ name: "效果", text: "說明。" }] };
  const testRoll = roll => validate({ ...base, type: "general", hints: [{ label: "效果", text: "情境", panels: ["skills"], roll }] });
  assert.equal(testRoll({ kind: "check", skills: ["隱匿"], ability: "dex" }), true);
  assert.equal(testRoll({ kind: "attack", attack: "spell", ignore: "nearby" }), true);
  assert.equal(testRoll({ kind: "check", ignore: "nearby" }), false);
  assert.equal(testRoll({ kind: "attack", skills: ["隱匿"] }), false);
  for (const type of ["origin", "style", "general", "epic"]) {
    const needsIntro = type === "origin" || type === "style";
    assert.equal(validate({ ...base, type }), !needsIntro);
    assert.equal(validate({ ...base, type, quickBuildIntro: "簡介。" }), needsIntro);
    assert.equal(validate({ ...base, type, quickBuildIntro: " " }), false);
  }
  const feats = new Map([
    ["乙", { file: "b.yaml" }], ["甲", { file: "a.yaml" }],
    ["先", { file: "c.yaml", menuOrder: 10 }], ["後", { file: "d.yaml", menuOrder: 20 }]
  ]);
  feats.set("新增", { file: "e.yaml", menuOrder: 15 });
  assert.deepEqual([...sortByMenuOrder(feats).keys()], ["先", "新增", "後", "甲", "乙"]);
  feats.set("重複", { file: "f.yaml", menuOrder: 15 });
  assert.throws(() => sortByMenuOrder(feats), /f\.yaml.*menuOrder 15.*e\.yaml/u);
}

async function verifyManualFeatCategories(browser, url) {
  const context = await browser.newContext();
  await disableClassPrompts(context);
  await context.addInitScript(() => {
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const magicFields = ["class", "cantrip-1", "cantrip-2", "level-1"];
  const readMagic = () => page.evaluate(fields => fields.map(field => document.getElementById(`feat-0-magic-initiate-${field}`).value), magicFields);
  const options = id => page.locator(`#${id} option`).evaluateAll(options => options.map(option => [option.value, option.textContent]));
  const toggleManagement = checked => page.evaluate(checked => {
    const toggle = document.getElementById("manual-feat-management");
    toggle.checked = checked;
    toggle.dispatchEvent(new Event("change"));
  }, checked);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode && !!window.SpellManagement?.getEntries);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); window.onboardingTour?.finish?.(); showTab("basic"); });
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": true, __managedFeatRows: [] }));
    await page.locator("#feat-add-empty").click();
    assert.deepEqual(await options("feat-0-category"), [["", "-- 請選擇分類 --"], ["origin", "起源"], ["general", "通用"], ["style", "戰鬥風格"], ["epic", "傳奇恩惠"]],
      "manual mode offers every feat category at level 4; 其他 is reserved for legacy rows");
    assert.deepEqual([await page.locator("#feat-0").isDisabled(), await options("feat-0")], [true, [["", "請先選擇分類"]]], "feat waits for a category");
    await page.selectOption("#feat-0-category", "origin");
    const originOptions = await options("feat-0");
    assert.deepEqual(originOptions.map(([value]) => value).slice(1), await page.evaluate(() =>
      Object.entries(getAllFeatRules()).filter(([, rule]) => rule.type === "origin").map(([id]) => id)), "only the category's feats are listed in menu order");
    assert.deepEqual([originOptions.find(([value]) => value === "熟習")[1], originOptions.find(([value]) => value === "醫療兵")[1]], ["熟習", "醫療兵(擴充)"],
      "manual options drop the category tag but keep the source tag");
    assert.equal(await page.evaluate(() => getFeatText("警覺").label), "警覺(起源)", "automatic menus keep the category tag");

    // 換專長或換分類前的選擇只記在頁面上：換回來時專長與魔法學徒子選項一併帶回。
    await page.selectOption("#feat-0", "魔法學徒");
    const magic = await page.evaluate(fields => {
      const pick = (field, skip = []) => {
        const select = document.getElementById(`feat-0-magic-initiate-${field}`);
        const option = Array.from(select.options).find(option => option.value && !option.disabled && !skip.includes(option.value));
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return option.value;
      };
      const values = [pick("class")];
      values.push(pick("cantrip-1"));
      values.push(pick("cantrip-2", [values[1]]));
      values.push(pick("level-1"));
      return values;
    }, magicFields);
    await page.selectOption("#feat-0", "熟習");
    assert.deepEqual(await readMagic(), ["", "", "", ""], "another feat clears the visible Magic Initiate choices");
    await page.selectOption("#feat-0", "魔法學徒");
    assert.deepEqual(await readMagic(), magic, "returning to the feat restores its Magic Initiate choices");
    await page.selectOption("#feat-0-category", "general");
    assert.deepEqual([await page.inputValue("#feat-0"), await page.locator("#feat-0-magic-initiate-class").isVisible()], ["", false], "new category starts without a feat");
    await page.selectOption("#feat-0", "屬性值提升");
    await page.selectOption("#feat-0-category", "origin");
    assert.deepEqual([await page.inputValue("#feat-0"), await readMagic()], ["魔法學徒", magic], "returning to the category restores the feat and its choices");
    assert.equal(await page.evaluate(() => getMagicInitiateConfigs().length), 1, "restored Magic Initiate grants its spells again");
    const saved = await page.evaluate(() => collectStateObject());
    assert.deepEqual(saved.__managedFeatRows.map(row => [row.type, row.value]), [["origin", "魔法學徒"]], "saves keep only the current choice");
    assert.equal(JSON.stringify(saved).includes("屬性值提升") || JSON.stringify(await page.evaluate(() => collectShareState())).includes("屬性值提升"), false,
      "remembered choices stay out of JSON and shares");
    assert.equal(Object.hasOwn(saved, "feat-0-category"), false, "the category is stored only with the row");
    await toggleManagement(false);
    await toggleManagement(true);
    await page.selectOption("#feat-0-category", "general");
    assert.equal(await page.inputValue("#feat-0"), "屬性值提升", "row memory survives switching modes");
    await page.selectOption("#feat-0-category", "origin");
    await page.evaluate(state => applyStateObject(state), saved);
    await page.selectOption("#feat-0-category", "general");
    assert.equal(await page.inputValue("#feat-0"), "", "loading a character clears row memory");

    // 未選專長的分類也存；不認得的舊專長名稱放在「其他」，換掉後在記憶期間仍可換回。
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", "manual-feat-management": true,
      __managedFeatRows: [{ value: "legacy-feat" }, { type: "style", value: "" }, { type: "bogus", value: "" }] }));
    assert.deepEqual(await page.evaluate(() => collectManagedFeatRows().map(row => [row.type, row.value])),
      [["other", "legacy-feat"], ["style", ""], ["", ""]], "saved categories and legacy names restore");
    assert.deepEqual([await page.inputValue("#feat-0-category"), (await options("feat-0-category")).at(-1), await page.inputValue("#feat-0")],
      ["other", ["other", "其他"], "legacy-feat"], "unknown legacy names sit under 其他");
    assert.equal(await page.locator('#feat-1-category option[value="other"]').count(), 0, "其他 appears only on legacy rows");
    assert.deepEqual([await page.locator("#feat-1").isDisabled(), await page.locator("#feat-2").isDisabled()], [false, true]);
    await page.selectOption("#feat-0-category", "general");
    await page.selectOption("#feat-0", "屬性值提升");
    assert.equal(await page.locator('#feat-0-category option[value="other"]').count(), 1, "其他 stays available while remembered");
    await page.selectOption("#feat-0-category", "other");
    assert.equal(await page.inputValue("#feat-0"), "legacy-feat", "the legacy name can be restored");
    await page.selectOption("#feat-0-category", "general");
    await page.evaluate(state => applyStateObject(state), await page.evaluate(() => collectStateObject()));
    assert.equal(await page.locator('#feat-0-category option[value="other"]').count(), 0, "after saving a replacement the legacy name is gone");
    assert.equal(await page.inputValue("#feat-0"), "屬性值提升");

    // 傳奇恩惠：自行管理不看等級。自動管理未滿 19 級時只保留已選的恩惠，並顯示資格警示。
    const epicBoons = ["戰鬥造詣恩惠", "次元旅行恩惠", "命運恩惠", "勢不可擋恩惠", "法術回憶恩惠", "暗夜精魂恩惠", "真實視覺恩惠"];
    const optionStates = id => page.locator(`#${id} option`).evaluateAll(options => options.slice(1).map(option => [option.value, option.disabled]));
    const listedEpicBoons = async id => (await optionStates(id)).filter(([value]) => epicBoons.includes(value));
    const setTestLevel = level => page.evaluate(level => {
      const select = document.getElementById("level");
      if (!Array.from(select.options).some(option => option.value === level)) select.add(new Option(level, level));
      select.value = level;
      syncDerivedFeatRows();
    }, level);
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", "manual-feat-management": true, __managedFeatRows: [{ type: "epic", value: "" }] }));
    assert.equal(await page.inputValue("#feat-0-category"), "epic", "a saved epic category is restored below level 19");
    assert.deepEqual(await optionStates("feat-0"), epicBoons.map(id => [id, false]), "manual mode lists every epic boon below level 19");
    await page.selectOption("#feat-0", "命運恩惠");
    assert.equal(await page.evaluate(() => getFeatUsageEntries().some(entry => entry.value === "命運恩惠" && entry.usable)), true);
    await page.selectOption("#feat-0-category", "general");
    await page.selectOption("#feat-0-category", "epic");
    assert.equal(await page.inputValue("#feat-0"), "命運恩惠", "switching back to the epic category restores the selection");
    assert.equal(await page.evaluate(() => getFeatText("法術回憶恩惠").plain.split(/\r?\n/u)[1]), "傳奇恩惠專長（19 級以上；具施法或契約魔法能力）");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": false, "feat-choice-fighter-level-4": "真實視覺恩惠" }));
    const levelOptions = await optionStates("feat-choice-fighter-level-4");
    assert.deepEqual(levelOptions.filter(([id]) => epicBoons.includes(id)), [["真實視覺恩惠", false]], "level feat menus list only the selected epic boon below level 19");
    assert.equal(levelOptions.find(([id]) => id === "屬性值提升")[1], false, "other feats stay open");
    assert.deepEqual(await listedEpicBoons("derived-feat-fighter-level-4"), [["真實視覺恩惠", false]], "the feat list row copies the same options");
    assert.deepEqual([await page.inputValue("#feat-choice-fighter-level-4"), await page.inputValue("#derived-feat-fighter-level-4")], ["真實視覺恩惠", "真實視覺恩惠"],
      "a saved epic boon below level 19 is kept");
    assert.match(await page.locator("#derived-feat-fighter-level-4-desc").innerText(), /角色未達專長使用條件/, "a kept epic boon below level 19 shows the eligibility warning");
    await setTestLevel("19");
    assert.deepEqual(await listedEpicBoons("feat-choice-fighter-level-4"), epicBoons.map(id => [id, false]), "level 19 lists all epic boons");
    assert.deepEqual(await listedEpicBoons("derived-feat-fighter-level-4"), epicBoons.map(id => [id, false]), "level 19 lists all epic boons in the feat list row");
    assert.doesNotMatch(await page.locator("#derived-feat-fighter-level-4-desc").innerText(), /角色未達專長使用條件/, "level 19 clears the warning");
    await setTestLevel("4");
    assert.deepEqual(await listedEpicBoons("feat-choice-fighter-level-4"), [["真實視覺恩惠", false]], "lowering the level hides the unselected epic boons again");
    await page.selectOption("#derived-feat-fighter-level-4", "屬性值提升");
    assert.deepEqual(await listedEpicBoons("feat-choice-fighter-level-4"), [], "an epic boon chosen away from below level 19 is no longer listed");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", "manual-feat-management": true, __managedFeatRows: [{ type: "epic", value: "命運恩惠" }] }));
    assert.equal(await page.inputValue("#feat-0"), "命運恩惠", "a manual epic boon below level 19 is kept");
    assert.deepEqual(await optionStates("feat-0"), epicBoons.map(id => [id, false]), "restoring a selected boon leaves the full category available");
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "4", "manual-feat-management": true,
      __managedFeatRows: [{ type: "general", value: "屬性值提升" }] }));

    await page.setViewportSize({ width: 390, height: 844 });
    const narrow = await page.evaluate(() => {
      const [category, feat] = ["feat-0-category", "feat-0"].map(id => document.getElementById(id).getBoundingClientRect());
      return { stacked: feat.top >= category.bottom, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    const wide = await page.evaluate(() => {
      const [category, feat] = ["feat-0-category", "feat-0"].map(id => document.getElementById(id).getBoundingClientRect());
      return { sideBySide: Math.abs(feat.top - category.top) < 1 && feat.left > category.right, wider: feat.width > category.width };
    });
    assert.deepEqual([narrow, wide], [{ stacked: true, overflow: false }, { sideBySide: true, wider: true }], "category and feat stack on narrow rows and sit side by side when wide");
    assert.deepEqual(errors, []);
    console.log("Manual feat categories: type-based menus, legacy 其他, page-only memory of feats and Magic Initiate choices, saved categories and responsive layout passed.");
  } finally { await context.close(); }
}

async function verifyFeatSetSeparation(browser, url) {
  const context = await browser.newContext();
  await disableClassPrompts(context);
  await context.addInitScript(() => {
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const emptyMagic = { class: "", cantrip1: "", cantrip2: "", level1: "" };
  const magicIds = ["class", "cantrip-1", "cantrip-2", "level-1"].map(field => `derived-feat-fighter-level-4-magic-initiate-${field}`);
  const values = (target = page) => target.evaluate(() => getFeatSelects().map(select => select.value));
  const readMagic = () => page.evaluate(ids => ids.map(id => document.getElementById(id)?.value ?? null), magicIds);
  const toggleManagement = (checked, target = page) => target.evaluate(checked => {
    const toggle = document.getElementById("manual-feat-management");
    toggle.checked = checked;
    toggle.dispatchEvent(new Event("change"));
  }, checked);
  const open = async target => {
    await gotoWorkspaceSheet(page, target);
    await page.waitForFunction(() => !!window.TabletopMode && !!window.SpellManagement?.getEntries);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); window.onboardingTour?.finish?.(); showTab("basic"); });
  };
  const share = async () => {
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await open(new URL(hash, url).href);
    await open(new URL(hash, url).href);
    await page.waitForFunction(() => window.SHARE_MODE === true);
  };
  try {
    await open(url);
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": false,
      "feat-choice-human-origin": "警覺", "feat-choice-fighting-style-fighter": "防禦", "feat-choice-fighter-level-4": "魔法學徒",
      "derived-feat-fighter-level-4-magic-initiate-class": "wizard", "derived-feat-fighter-level-4-magic-initiate-cantrip-1": "light",
      "derived-feat-fighter-level-4-magic-initiate-cantrip-2": "mage-hand", "derived-feat-fighter-level-4-magic-initiate-level-1": "shield" }));
    const automatic = ["兇蠻打手", "警覺", "防禦", "魔法學徒"];
    const automaticMagic = ["wizard", "light", "mage-hand", "shield"];
    assert.deepEqual([await values(), await readMagic()], [automatic, automaticMagic]);

    await toggleManagement(true);
    assert.deepEqual(await values(), [], "first manual set starts empty instead of copying automation");
    assert.deepEqual(await page.evaluate(() => ["human-origin", "fighting-style-fighter", "fighter-level-4"].map(key => {
      const select = document.getElementById(getFeatChoiceId(key));
      const wrap = select.closest("[data-feat-choice]");
      return [select.value, select.disabled, !wrap.hidden && !select.closest(".feat-choice-control").hidden, wrap.querySelector(":scope > .manual-feat-guidance")?.hidden === false];
    })), [["警覺", true, true, true], ["防禦", true, true, true], ["魔法學徒", true, true, true]],
    "source menus stay visible and disabled with their automatic values beside manual guidance");
    await page.locator("#feat-add-empty").click();
    await selectManualFeat(page, "feat-0", "醫療兵");
    await featRowFor(page, "#feat-0").locator('[data-feat-action="add"]').click();
    await selectManualFeat(page, "feat-1", "熟習");
    assert.deepEqual(await page.evaluate(() => [hasSelectedFeat("醫療兵"), hasSelectedFeat("警覺")]), [true, false], "only the manual set applies");
    const firstManualState = await page.evaluate(() => collectStateObject());
    assert.deepEqual(magicIds.map(id => firstManualState[id]), automaticMagic, "manual saves keep the automatic Magic Initiate choices");
    await toggleManagement(false);
    assert.deepEqual([await values(), await readMagic()], [automatic, automaticMagic], "automatic set and its Magic Initiate choices return unchanged");
    assert.equal(await page.locator("#feats-area .form-row:not([data-feat-source])").count(), 0, "automatic mode has no custom rows");
    assert.equal(await page.locator("#feats-area [data-feat-action]:visible").count(), 0, "automatic mode shows no add/delete");
    assert.deepEqual(await page.evaluate(() => [hasSelectedFeat("醫療兵"), hasSelectedFeat("警覺")]), [false, true], "only the automatic set applies");
    const automaticState = await page.evaluate(() => collectStateObject());
    assert.deepEqual([automaticState["manual-feat-management"], automaticState["feats-area-count"], automaticState.__managedFeatRows.map(row => row.value),
      Object.keys(automaticState).some(id => /^feat-\d+/u.test(id))], [false, 2, ["醫療兵", "熟習"], false], "automatic saves still carry the manual set");
    await toggleManagement(true);
    assert.deepEqual(await values(), ["醫療兵", "熟習"], "manual set returns unchanged");
    await selectManualFeat(page, "feat-1", "強韌體魄");
    await toggleManagement(false);
    assert.deepEqual(await values(), automatic, "manual edits never reach the automatic set");

    // 兩套都隨 JSON、autosave 與分享還原，不論存檔時是哪個模式。
    const manualValues = ["醫療兵", "強韌體魄"];
    const expectSets = async (label, manual) => {
      assert.equal(await page.isChecked("#manual-feat-management"), manual, `${label}: mode`);
      const reads = {};
      for (const mode of manual ? [true, false, true] : [false, true, false]) {
        if (await page.isChecked("#manual-feat-management") !== mode) await toggleManagement(mode);
        reads[mode] = { values: await values(), magic: mode ? null : await readMagic() };
      }
      assert.deepEqual(reads, { true: { values: manualValues, magic: null }, false: { values: automatic, magic: automaticMagic } }, `${label}: both sets`);
    };
    const automaticSaved = await page.evaluate(() => collectStateObject());
    await toggleManagement(true);
    const manualSaved = await page.evaluate(() => collectStateObject());
    for (const [label, state, manual] of [["automatic", automaticSaved, false], ["manual", manualSaved, true]]) {
      await page.evaluate(state => applyStateObject(Object.fromEntries(Object.entries(state).reverse())), state);
      await expectSets(`${label} JSON`, manual);
      await page.evaluate(() => saveAllFields());
      await open(url);
      await expectSets(`${label} autosave`, manual);
      await share();
      await expectSets(`${label} share`, manual);
      await open(url);
    }
    await importCharacterJson(page, "feat-sets.json", automaticSaved);
    await expectSets("automatic import", false);

    // 舊自動存檔殘留選了值的「專長N」列：切成自行管理，內容為原本畫面上的來源列加上殘留列，數值不變。
    const legacyAutomatic = { __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": false,
      "feats-area-count": 2, "feat-0": "", "feat-1": "醫療兵",
      "feat-choice-human-origin": "警覺", "feat-choice-fighting-style-fighter": "防禦", "feat-choice-fighter-level-4": "強韌體魄" };
    const expectLegacyAutomatic = async (label, target = page) => {
      assert.equal(await target.isChecked("#manual-feat-management"), true, `${label}: residual rows switch to self-management`);
      assert.deepEqual(await values(target), ["兇蠻打手", "警覺", "防禦", "強韌體魄", "醫療兵"], `${label}: shown sources plus residual rows, in order`);
      assert.deepEqual(await target.evaluate(() => ["兇蠻打手", "警覺", "強韌體魄", "醫療兵"].map(hasSelectedFeat)), [true, true, true, true], `${label}: values stay the same`);
      await toggleManagement(false, target);
      assert.deepEqual(await values(target), ["兇蠻打手", "警覺", "防禦", "強韌體魄"], `${label}: automatic set reads feat-choice`);
      assert.equal(await target.locator("#feats-area .form-row:not([data-feat-source])").count(), 0, `${label}: residual rows stay out of automation`);
      await toggleManagement(true, target);
    };
    await page.evaluate(data => applyStateObject(data), legacyAutomatic);
    await expectLegacyAutomatic("legacy automatic JSON");
    const migratedAutomatic = await browser.newPage();
    try {
      await openMigratedCharacter(migratedAutomatic, url, legacyAutomatic);
      await expectLegacyAutomatic("legacy automatic autosave", migratedAutomatic);
    } finally { await migratedAutomatic.close(); }
    const legacyHash = await page.evaluate(data => encodeStateToHash(data), legacyAutomatic);
    await open(new URL(legacyHash, url).href);
    await open(new URL(legacyHash, url).href);
    await page.waitForFunction(() => window.SHARE_MODE === true);
    await expectLegacyAutomatic("legacy automatic share");
    await open(url);

    // 舊手動存檔的來源列依原本順序成為專長1…N；自動那套從 feat-choice-*／derived-feat-* 讀回。
    const legacyManual = { __spellManagement: { version: 2, manual: false, entries: [] },
      class: "fighter", level: "4", race: "human", background: "soldier", "manual-feat-management": true,
      "feats-area-count": 1, "feat-choice-human-origin": "警覺", "feat-choice-fighter-level-4": "強韌體魄",
      "derived-feat-background": "醫療兵", "derived-feat-fighter-level-4": "魔法學徒",
      __managedFeatRows: [
        { source: "background", key: "background", label: "背景專長", value: "醫療兵", magic: emptyMagic },
        { source: "class", key: "fighter-level-4", label: "等級 4 專長：", value: "魔法學徒", magic: { class: "wizard", cantrip1: "light", cantrip2: "mage-hand", level1: "shield" } },
        { source: "", key: "", label: "專長1", value: "熟習", magic: emptyMagic }] };
    const expectLegacyManual = async (label, target = page) => {
      assert.equal(await target.isChecked("#manual-feat-management"), true, `${label}: mode`);
      assert.deepEqual(await values(target), ["醫療兵", "魔法學徒", "熟習"], `${label}: source rows become numbered feats in order`);
      assert.equal(await target.locator("#feats-area [data-feat-source]").count(), 0, `${label}: no source rows`);
      assert.deepEqual(await target.evaluate(() => ["class", "cantrip-1", "cantrip-2", "level-1"].map(field => document.getElementById(`feat-1-magic-initiate-${field}`).value)),
        ["wizard", "light", "mage-hand", "shield"], `${label}: Magic Initiate choices move with their row`);
      await toggleManagement(false, target);
      assert.deepEqual(await values(target), ["兇蠻打手", "警覺", "", "強韌體魄"], `${label}: automatic set reads feat-choice`);
      await toggleManagement(true, target);
    };
    await page.evaluate(data => applyStateObject(data), legacyManual);
    await expectLegacyManual("legacy manual JSON");
    const migratedManual = await browser.newPage();
    try {
      await openMigratedCharacter(migratedManual, url, legacyManual);
      await expectLegacyManual("legacy manual autosave", migratedManual);
    } finally { await migratedManual.close(); }
    const legacyManualHash = await page.evaluate(data => encodeStateToHash(data), legacyManual);
    await open(new URL(legacyManualHash, url).href);
    await open(new URL(legacyManualHash, url).href);
    await page.waitForFunction(() => window.SHARE_MODE === true);
    await expectLegacyManual("legacy manual share");
    await open(url);

    // 聖騎士的戰鬥風格勾選框在自行管理時仍可使用；勾選後專長選單停用並顯示提示。
    await page.evaluate(() => applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] },
      class: "paladin", level: "2", "manual-feat-management": true, __managedFeatRows: [] }));
    await page.evaluate(() => openCharacterFeatures("class"));
    assert.equal(await page.locator("#paladin-fighting-style").isEnabled(), true, "fighting style checkbox stays usable");
    await page.check("#paladin-fighting-style");
    const paladinStyle = page.locator('[data-feat-choice="fighting-style-paladin"]');
    assert.deepEqual([await paladinStyle.locator("select").isVisible(), await paladinStyle.locator("select").isDisabled(), await paladinStyle.locator(".manual-feat-guidance").isVisible()],
      [true, true, true], "checked fighting style shows its disabled menu and guidance");
    await page.click("#character-features-modal .app-dialog__close");
    assert.deepEqual(errors, []);
    console.log("Feat sets: separate automatic/manual sets, empty first manual set, disabled source menus, JSON/autosave/share/import, legacy automatic residue and legacy manual sources passed.");
  } finally { await context.close(); }
}

async function verifyConditionEffects(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode && !!window.DiceRoller);
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    await page.selectOption("#class", "wizard");
    await page.selectOption("#level", "5");
    for (const [id, value] of [["str", "12"], ["dex", "18"], ["con", "14"], ["int", "10"], ["wis", "10"], ["hp", "20"]]) {
      await page.fill(`#${id}`, value);
    }
    await page.evaluate(() => {
      fillSaves();
      fillSkills();
      TabletopMode.applyState({});
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    });
    const state = () => page.evaluate(() => TabletopMode.collectState());
    const option = key => page.locator(`input[data-condition-option="${key}"]`);
    const detail = () => page.getByRole("dialog");
    const expectToast = pattern => page.locator(".app-toast__message").filter({ hasText: pattern }).first().waitFor();
    const openDetail = async key => {
      await page.evaluate(() => TabletopMode.setPanel("overview"));
      await page.locator(`.tabletop-condition-tag[data-condition-key="${key}"]`).click();
    };
    const closeDetail = async () => {
      await detail().getByRole("button", { name: "關閉", exact: true }).click();
      await detail().waitFor({ state: "detached" });
    };

    // Draft changes must not break concentration or apply linked conditions.
    await page.evaluate(() => TabletopMode.setConcentrationSpellId("fly"));
    await page.click("#tabletop-condition-manage");
    await option("unconscious").check();
    assert.equal((await state()).concentrationSpellId, "fly");
    assert.deepEqual((await state()).activeConditions, []);
    // 按下說明時捲到視窗底部的「狀態／危害說明」。
    await page.evaluate(() => { document.querySelector(".tabletop-condition-modal__body").scrollTop = 0; });
    await page.locator('#tabletop-condition-options button[data-condition-info="stunned"]').click();
    const stunned = await page.locator("#tabletop-condition-description").innerText();
    assert.doesNotMatch(stunned, /速度|無法移動/);
    assert.match(stunned, /失能.*力量與敏捷豁免會自動失敗.*他人攻擊你具有優勢/s);
    await page.waitForFunction(() => {
      const body = document.querySelector(".tabletop-condition-modal__body");
      return body.scrollHeight > body.clientHeight && body.scrollTop + body.clientHeight >= body.scrollHeight - 2;
    }, null, { timeout: 3000 });
    await page.click("#tabletop-condition-cancel");
    assert.equal((await state()).concentrationSpellId, "fly");
    assert.deepEqual((await state()).activeConditions, []);

    for (const key of ["paralyzed", "petrified", "stunned", "unconscious", "incapacitated"]) {
      await page.evaluate(() => {
        TabletopMode.applyState({ activeConditions: ["poisoned"], concentrationSpellId: "fly" });
      });
      await page.click("#tabletop-condition-manage");
      await option(key).check();
      await page.locator("#tabletop-condition-form").getByRole("button", { name: "套用", exact: true }).click();
      const applied = await state();
      assert.ok(applied.activeConditions.includes("incapacitated"), `${key} links incapacitated`);
      assert.equal(applied.concentrationSpellId, "", `${key} ends concentration`);
      await expectToast(/失能失去專注/);
      assert.equal(applied.activeConditions.includes("poisoned"), key !== "petrified");
      if (key === "unconscious") {
        assert.ok(applied.activeConditions.includes("prone"));
        await expectToast(/^你手上的東西因昏迷掉落。$/);
      }
      await page.click("#tabletop-condition-manage");
      assert.equal(await option("incapacitated").isChecked(), true);
      if (key === "unconscious") assert.equal(await option("prone").isChecked(), true);
      if (key === "petrified") assert.equal(await option("poisoned").isChecked(), false);
      await page.click("#tabletop-condition-cancel");
    }
    // Ending a parent leaves its added conditions in the ordinary flat list.
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["paralyzed"] }));
    await openDetail("paralyzed");
    await detail().getByRole("button", { name: "狀態結束", exact: true }).click();
    await page.waitForFunction(() => !TabletopMode.collectState().activeConditions.includes("paralyzed"));
    assert.deepEqual((await state()).activeConditions, ["incapacitated"]);
    await openDetail("incapacitated");
    await detail().getByRole("button", { name: "狀態結束", exact: true }).click();
    await page.waitForFunction(() => TabletopMode.collectState().activeConditions.length === 0);

    for (const [key, button] of [["burning", "倒地翻滾滅火"], ["falling", "危害結束並倒地"]]) {
      await page.evaluate(key => TabletopMode.applyState({ activeConditions: [key] }), key);
      await openDetail(key);
      assert.equal(await detail().getByRole("button", { name: "危害結束", exact: true }).count(), 1);
      await detail().getByRole("button", { name: button, exact: true }).click();
      await page.waitForFunction(key => !TabletopMode.collectState().activeConditions.includes(key), key);
      assert.deepEqual((await state()).activeConditions, ["prone"]);
    }

    // Exercise the real RNG, shared roll event and persisted history with fixed dice.
    await page.evaluate(() => {
      window.__conditionRolls = [];
      window.addEventListener("diceroll", event => __conditionRolls.push(event.detail));
      window.__conditionDie = 19;
      window.crypto.getRandomValues = values => { values.fill(__conditionDie); return values; };
      DiceRoller.setEnabled(false);
      TabletopMode.applyState({ activeConditions: ["falling"], exhaustionLevel: 1 });
    });
    const rollResult = () => page.evaluate(() => __conditionRolls.at(-1));
    await openDetail("falling");
    await detail().getByRole("button", { name: "落水減傷豁免", exact: true }).click();
    assert.match((await rollResult()).label, /體操檢定（DC 15）/);
    assert.equal((await rollResult()).expression, "1d20+4-2");
    assert.equal((await rollResult()).total, 22);
    await expectToast(/成功，此次墜落傷害減半/);
    assert.equal(await detail().isVisible(), true, "roll keeps description open");
    await page.evaluate(() => { __conditionDie = 0; });
    await detail().getByRole("button", { name: "落水減傷豁免", exact: true }).click();
    assert.equal((await rollResult()).total, 3);
    await expectToast(/失敗，此次墜落傷害不減半/);
    await closeDetail();
    await page.evaluate(() => {
      document.getElementById("str").value = "20";
      document.getElementById("str").dispatchEvent(new Event("input", { bubbles: true }));
      fillSkills();
    });
    await openDetail("falling");
    await detail().getByRole("button", { name: "落水減傷豁免", exact: true }).click();
    assert.match((await rollResult()).label, /運動檢定（DC 15）/);
    assert.equal((await rollResult()).expression, "1d20+5-2");
    await closeDetail();
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["malnutrition"], exhaustionLevel: 2 }));
    await openDetail("malnutrition");
    await detail().getByRole("button", { name: "進食不足豁免", exact: true }).click();
    assert.match((await rollResult()).label, /體質豁免（DC 10）/);
    assert.equal((await rollResult()).expression, "1d20+2-4");
    await expectToast(/失敗.*請手動調整/);
    assert.equal((await state()).exhaustionLevel, 2, "failed save does not add exhaustion");
    await page.evaluate(() => { __conditionDie = 19; });
    await detail().getByRole("button", { name: "進食不足豁免", exact: true }).click();
    assert.equal((await rollResult()).total, 18);
    assert.equal((await state()).exhaustionLevel, 2);
    assert.equal(await page.evaluate(() => DiceRoller.isEnabled()), false);
    const history = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")));
    assert.match(history[0].label, /進食不足/);
    assert.equal(history[0].total, 18);
    assert.equal(history.filter(entry => /落水減傷|進食不足/.test(entry.label)).length, 5);
    await closeDetail();

    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["suffocation"] }));
    for (const [score, duration] of [[18, "5 分鐘"], [8, "30 秒"]]) {
      await page.evaluate(score => { document.getElementById("con").value = String(score); }, score);
      await openDetail("suffocation");
      assert.ok((await detail().innerText()).includes(`你可以憋氣 ${duration}。`));
      await closeDetail();
    }

    await page.evaluate(() => TabletopMode.applyState({
      activeConditions: [...DND_CONDITIONS, ...DND_HAZARDS].map(item => item.key).filter(key => key !== "petrified" && key !== "exhaustion"),
      exhaustionLevel: 2
    }));
    const panels = {
      overview: ["blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled", "incapacitated", "paralyzed", "poisoned", "prone", "restrained", "stunned", "unconscious", "burning", "dehydration", "falling", "malnutrition"],
      skills: ["blinded", "charmed", "deafened", "exhaustion", "frightened", "paralyzed", "poisoned", "restrained", "stunned", "unconscious", "falling", "malnutrition"],
      actions: ["blinded", "charmed", "exhaustion", "frightened", "grappled", "incapacitated", "paralyzed", "poisoned", "prone", "restrained", "stunned", "unconscious", "burning", "falling"],
      spells: ["blinded", "charmed", "exhaustion", "frightened", "incapacitated", "poisoned", "restrained"],
      resources: ["exhaustion", "malnutrition"]
    };
    for (const [panel, keys] of Object.entries(panels)) {
      await page.evaluate(panel => TabletopMode.setPanel(panel), panel);
      const hints = page.locator(`#tabletop-panel-${panel} [data-condition-hint]`);
      await page.waitForFunction(({ panel, key }) => !!document.querySelector(`#tabletop-panel-${panel} [data-condition-hint="${key}"]`), { panel, key: keys[0] });
      assert.deepEqual([...new Set(await hints.evaluateAll(items => items.map(item => item.dataset.conditionHint)))].sort(), keys.slice().sort());
      assert.equal(await hints.locator(".tabletop-condition-warning").count(), await hints.count());
      if (panel === "overview") {
        const text = await page.locator('#tabletop-panel-overview [data-condition-hint="stunned"]').innerText();
        assert.match(text, /失能/);
        assert.doesNotMatch(text, /速度/);
        assert.match(await page.locator('#tabletop-panel-overview [data-condition-hint="grappled"]').innerText(), /速度為 0/);
      } else if (panel === "skills" || panel === "actions") {
        const hint = await page.locator(`#tabletop-panel-${panel} [data-condition-hint="stunned"]`).innerText();
        assert.match(hint, panel === "skills" ? /力量與敏捷豁免會自動失敗/ : /他人攻擊你具有優勢/);
      }
    }
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    const blindedSkill = await page.locator('#tabletop-panel-skills [data-condition-hint="blinded"]').innerText();
    assert.match(blindedSkill, /需要視覺.*自動失敗/);
    assert.doesNotMatch(blindedSkill, /他人攻擊你/);
    assert.doesNotMatch(blindedSkill, /無法視物/);
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    const blindedAction = await page.locator('#tabletop-panel-actions [data-condition-hint="blinded"]').innerText();
    assert.match(blindedAction, /^失明：他人攻擊你具有優勢/);
    assert.doesNotMatch(blindedAction, /攻擊受影響/);
    assert.match(await page.locator('#tabletop-panel-actions [data-condition-hint="exhaustion"]').innerText(), /減去 4/);
    for (const ui of ["classic", "warm"]) for (const theme of ["light", "dark"]) {
      await page.evaluate(({ ui, theme }) => { document.documentElement.dataset.uiTheme = ui; document.documentElement.dataset.theme = theme; }, { ui, theme });
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        const style = await page.locator("#tabletop-panel-actions .tabletop-condition-warning").first().evaluate(element => {
          const probe = document.createElement("span");
          probe.style.background = "var(--warning-soft)";
          element.parentElement.appendChild(probe);
          const expected = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return { background: getComputedStyle(element).backgroundColor, expected, overflow: document.documentElement.scrollWidth > innerWidth };
        });
        assert.equal(style.background, style.expected, `${ui}/${theme} warning background`);
        assert.equal(style.overflow, false, `${ui}/${theme}/${width} condition hints fit`);
      }
    }
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["petrified", "poisoned"] }));
    assert.equal((await state()).activeConditions.includes("poisoned"), false);
    for (const panel of ["overview", "skills", "actions"]) {
      await page.evaluate(panel => TabletopMode.setPanel(panel), panel);
      await page.locator(`#tabletop-panel-${panel} [data-condition-hint="petrified"]`).first().waitFor();
    }

    // Aura of Protection adds its save bonus in tabletop only; incapacitation removes it and hides its reminders.
    const setFields = values => page.evaluate(values => {
      for (const [id, value] of Object.entries(values)) {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }, values);
    const originalCha = await page.inputValue("#cha");
    await setFields({ class: "paladin", level: "6", cha: "16" });
    const tabletopSaves = () => page.evaluate(() => Array.from(
      document.querySelectorAll("#tabletop-panel-skills .tabletop-saving-throw__value"), item => item.textContent));
    const sheetSaves = () => page.evaluate(() => ["str", "dex", "con", "int", "wis", "cha"].map(key => document.getElementById(`save-${key}`).value));
    const auraHints = () => page.evaluate(() => Array.from(
      document.querySelectorAll("#tabletop-overview-rule-summary, #tabletop-defense-summary"),
      list => list.textContent.includes("守護靈氣")));
    await page.evaluate(() => { fillSaves(); TabletopMode.applyState({ activeConditions: [] }); TabletopMode.setPanel("skills"); });
    const sheetBase = await sheetSaves();
    assert.deepEqual(sheetBase, await page.evaluate(() => {
      const profSaves = new Set(getClassSaveProficiencies("paladin"));
      return ["str", "dex", "con", "int", "wis", "cha"].map(key =>
        formatSignedValue(getModifier(key) + (profSaves.has(key) ? getProficiencyBonus() : 0)));
    }), "sheet saves exclude the aura bonus");
    const withAura = await page.evaluate(values => values.map(value => formatSignedValue(Number(value) + 3)), sheetBase);
    assert.deepEqual(await tabletopSaves(), withAura, "tabletop saves include aura while active");
    assert.deepEqual(await auraHints(), [true, true], "aura reminders show while active");
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: ["stunned"] }));
    assert.deepEqual(await tabletopSaves(), sheetBase, "incapacitated tabletop saves drop the aura bonus");
    assert.deepEqual(await auraHints(), [false, false], "aura reminders hide while incapacitated");
    await page.evaluate(() => TabletopMode.applyState({ activeConditions: [] }));
    assert.deepEqual(await tabletopSaves(), withAura, "aura bonus returns after incapacitation ends");
    assert.deepEqual(await sheetSaves(), sheetBase, "tabletop aura never changes sheet saves");
    // 18 級靈氣擴張：總覽的守護靈氣改為 30 呎，豁免加值照舊。
    const auraText = () => page.evaluate(() => document.getElementById("tabletop-overview-rule-summary")?.textContent || "");
    await setFields({ level: "17" });
    await page.evaluate(() => { fillSaves(); TabletopMode.applyState({ activeConditions: [] }); TabletopMode.setPanel("overview"); });
    assert.match(await auraText(), /你與 10 呎內盟友的豁免 \+3/u, "level 17 aura stays 10 feet");
    await setFields({ level: "18" });
    await page.evaluate(() => { fillSaves(); TabletopMode.applyState({ activeConditions: [] }); TabletopMode.setPanel("overview"); });
    assert.match(await auraText(), /你與 30 呎內盟友的豁免 \+3/u, "Aura Expansion widens the aura to 30 feet at 18");
    // 遊俠 13 級頑強追獵：專注於獵人印記時受傷不提醒專注豁免；其他法術照常提醒。
    const reminders = await page.evaluate(() => {
      const remind = TabletopMode.logic.appendConcentrationSaveReminder;
      const result = [];
      for (const level of ["12", "13"]) {
        document.getElementById("class").value = "ranger";
        document.getElementById("level").value = level;
        document.getElementById("level").dispatchEvent(new Event("change", { bubbles: true }));
        TabletopMode.applyState({ concentrationSpellId: "hunters-mark" });
        result.push(remind("受到 30 點傷害。", 30));
        TabletopMode.applyState({ concentrationSpellId: "bless" });
        result.push(remind("受到 30 點傷害。", 30));
      }
      TabletopMode.applyState({ concentrationSpellId: "" });
      return result;
    });
    assert.deepEqual(reminders, [
      "受到 30 點傷害。專注中受傷，請擲體質豁免：15 以上可繼續專注，低於 15 請按「停止專注」。",
      "受到 30 點傷害。專注中受傷，請擲體質豁免：15 以上可繼續專注，低於 15 請按「停止專注」。",
      "受到 30 點傷害。頑強追獵：獵人印記的專注不會因受傷中斷。",
      "受到 30 點傷害。專注中受傷，請擲體質豁免：15 以上可繼續專注，低於 15 請按「停止專注」。"
    ], "Relentless Hunter skips the concentration reminder for Hunter's Mark only");
    await setFields({ class: "wizard", level: "5", cha: originalCha });
    await page.evaluate(() => { fillSaves(); TabletopMode.applyState({ activeConditions: [] }); });

    // HP-driven unconsciousness uses the same concentration and linked-state path.
    await page.evaluate(() => {
      TabletopMode.applyState({ concentrationSpellId: "fly" });
      document.getElementById("hp").value = "0";
      document.getElementById("hp").dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(new Set((await state()).activeConditions), new Set(["unconscious", "incapacitated", "prone"]));
    assert.equal((await state()).concentrationSpellId, "");
    await page.evaluate(() => {
      document.getElementById("hp").value = "20";
      document.getElementById("hp").dispatchEvent(new Event("change", { bubbles: true }));
      TabletopMode.applyState({ activeConditions: ["unconscious", "burning", "falling", "malnutrition"], exhaustionLevel: 2, concentrationSpellId: "fly" });
    });
    const persisted = await state();
    const backup = await downloadCharacterJson(page);
    const exported = backup.character.state;
    assert.deepEqual(exported.activeConditions, persisted.activeConditions);
    await page.evaluate(() => TabletopMode.applyState({}));
    await importCharacterJson(page, "condition-regression.json", backup);
    await page.waitForFunction(() => TabletopMode.collectState().activeConditions.includes("unconscious"));
    assert.deepEqual((await state()).activeConditions, persisted.activeConditions);
    assert.equal((await state()).exhaustionLevel, 2);
    const share = await page.evaluate(async () => {
      const data = collectShareState();
      return { hash: await encodeStateToHash(data), keys: Object.keys(data) };
    });
    for (const key of ["activeConditions", "exhaustionLevel", "concentrationSpellId"]) {
      assert.equal(share.keys.includes(key), false, `normal sharing omits live ${key}`);
    }
    await page.evaluate(async () => { await saveAllFields(); flushPendingAutosave(); });
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => TabletopMode?.collectState().activeConditions.includes("unconscious"));
    assert.deepEqual((await state()).activeConditions, persisted.activeConditions);
    assert.equal((await state()).concentrationSpellId, "");
    await gotoWorkspaceSheet(page, "about:blank");
    await gotoWorkspaceSheet(page, url.split("#")[0] + share.hash);
    await page.waitForFunction(() => window.SHARE_MODE);
    assert.deepEqual((await state()).activeConditions, [], "normal sharing keeps the existing live-state exclusion");
    assert.equal((await state()).exhaustionLevel, 0);
    const legacy = { ...exported, activeConditions: ["unconscious", "petrified", "poisoned", "exhaustion"], exhaustionLevel: 0, concentrationSpellId: "fly" };
    await gotoWorkspaceSheet(page, "about:blank");
    await gotoWorkspaceSheet(page, url.split("#")[0] + "#s=" + Buffer.from(JSON.stringify(legacy)).toString("base64"));
    await page.waitForFunction(() => window.SHARE_MODE && TabletopMode.collectState().activeConditions.includes("unconscious"));
    assert.deepEqual(new Set((await state()).activeConditions), new Set(["unconscious", "petrified", "incapacitated", "prone"]));
    assert.equal((await state()).exhaustionLevel, 1, "legacy exhaustion tag is restored");
    assert.equal((await state()).concentrationSpellId, "");
    assert.deepEqual(errors, [], "condition browser runtime errors");
    console.log("Condition links, concentration, hazard rolls, themed hints and JSON/share/autosave passed.");
  } finally {
    await context.close();
  }
}

// 死亡豁免：加上目前生效的魔法物品豁免加值（總值 10 以上成功，1、20 看原骰），癒合護墜把原骰 9 以下改成 10。
async function verifyDeathSaveMagicItems(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode && !!window.DiceRoller && !!window.MagicItemCatalog);
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    const evaluate = (roll, options) => page.evaluate(([roll, options]) => {
      const { outcome, successes, failures, restoredHp, die, total } = TabletopMode.logic.evaluateDeathSaveRoll(roll, options);
      return { outcome, successes, failures, restoredHp, die, total };
    }, [roll, options]);
    // 不傳加值時與只看原骰相同。
    assert.deepEqual(await page.evaluate(() => [9, 10, 1, 20].map(roll => TabletopMode.logic.evaluateDeathSaveRoll(roll).outcome)), ["failure", "success", "failure", "revive"]);
    assert.equal((await evaluate(1)).failures, 2);
    assert.deepEqual(await evaluate(8, { bonus: 2 }), { outcome: "success", successes: 1, failures: 0, restoredHp: 0, die: 8, total: 10 }, "a save bonus counts toward 10");
    assert.deepEqual(await evaluate(7, { bonus: 2 }), { outcome: "failure", successes: 0, failures: 1, restoredHp: 0, die: 7, total: 9 });
    assert.deepEqual(await evaluate(1, { bonus: 9 }), { outcome: "failure", successes: 0, failures: 2, restoredHp: 0, die: 1, total: 10 }, "a natural 1 stays two failures whatever the bonus");
    assert.equal((await evaluate(20, { bonus: -3 })).outcome, "revive", "a natural 20 revives whatever the bonus");
    assert.deepEqual(await evaluate(3, { minimum: 10 }), { outcome: "success", successes: 1, failures: 0, restoredHp: 0, die: 10, total: 10 }, "the periapt raises 9 or lower to 10");
    assert.deepEqual(await evaluate(1, { minimum: 10, bonus: 2 }), { outcome: "success", successes: 1, failures: 0, restoredHp: 0, die: 10, total: 12 }, "the periapt also raises a natural 1");
    assert.equal((await evaluate(15, { minimum: 10 })).die, 15);

    const staff = { uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id: "staff-of-power" } };
    const periapt = { uid: "periapt", itemId: "癒合護墜", quantity: 1, attuned: true, worn: true, magic: { id: "periapt-of-wound-closure" } };
    const setup = (items, extra = {}) => page.evaluate(([items, extra]) => {
      applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "wizard", level: "5", str: "10", dex: "10", con: "10", int: "16", wis: "10", cha: "10",
        hp: "0", mainHand: "", offHand: "", offHandAsMain: false, main2Shield: false, armor: "", __inventory: { version: 1, items }, ...extra });
      TabletopMode.applyState({ activeConditions: ["unconscious", "prone", "incapacitated"] });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      DiceRoller.setEnabled(true);
    }, [items, extra]);
    const roll = page.locator("#tabletop-death-saves .tabletop-death-roll");
    const help = () => page.locator("#tabletop-death-saves .tabletop-field-help").first().innerText();
    await setup([]);
    assert.equal(await roll.innerText(), "死亡豁免", "no bonus keeps the plain button");
    assert.match(await help(), /^目前為昏迷；死亡豁免 10\+ 成功，1＝2 次失敗，20＝恢復 1 HP。$/u);
    await setup([], { class: "monk", level: "13" });
    assert.equal(await roll.innerText(), "死亡豁免");
    await setup([], { class: "monk", level: "14" });
    assert.equal(await roll.innerText(), "死亡豁免 +5");
    assert.match(await help(), /豁免加值 \+5（千錘百鍊）/u);
    await setup([staff], { level: "3", mainHand: "威力法杖", __multiclass: { enabled: true, classes: [{ classId: "monk", level: 14 }] } });
    assert.equal(await roll.innerText(), "死亡豁免 +8", "武僧等級決定熟練，角色總等級決定加值，另加裝備");
    assert.match(await help(), /千錘百鍊、威力法杖/u);
    await setup([staff], { mainHand: "威力法杖" });
    assert.equal(await roll.innerText(), "死亡豁免 +2", "the held staff adds its save bonus");
    assert.match(await help(), /豁免加值 \+2（威力法杖）。$/u);
    // 擲骰帶加值：原骰 8 +2 = 10 成功。
    await page.evaluate(() => { window.__realRandom = crypto.getRandomValues; crypto.getRandomValues = values => { values[0] = 7; return values; }; });
    await roll.click();
    await page.evaluate(() => { crypto.getRandomValues = window.__realRandom; });
    assert.equal((await page.evaluate(() => TabletopMode.collectState())).deathSaveSuccesses, 1, "8 +2 is a success");
    await page.waitForFunction(() => document.getElementById("tabletop-live-status").textContent === "死亡豁免擲出 8 +2 = 10：成功，目前成功 1/3。");
    // 癒合護墜沒穿上不算；穿上後原骰 3 改為 10。
    await setup([staff, { ...periapt, worn: false }], { mainHand: "威力法杖" });
    assert.doesNotMatch(await help(), /癒合護墜/u, "an unworn periapt does nothing");
    await setup([staff, periapt], { mainHand: "威力法杖" });
    assert.match(await help(), /豁免加值 \+2（威力法杖）；癒合護墜：原骰 9 以下改為 10。$/u);
    await page.evaluate(() => TabletopMode.applyState({ deathSaveSuccesses: 0, deathSaveFailures: 0 }));
    await page.evaluate(() => { window.__realRandom = crypto.getRandomValues; crypto.getRandomValues = values => { values[0] = 2; return values; }; });
    await roll.click();
    await page.evaluate(() => { crypto.getRandomValues = window.__realRandom; });
    await page.waitForFunction(() => document.getElementById("tabletop-live-status").textContent === "死亡豁免擲出 3（癒合護墜改為 10）+2 = 12：成功，目前成功 1/3。");
    assert.deepEqual(errors, [], "browser runtime errors");
  } finally {
    await context.close();
  }
}

// 昏迷時手上的東西掉落：主手、副手（主手 2）與主手 2 的盾牌清空、回到物品欄；醒來後可撿回。
async function verifyUnconsciousDropsHands(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.TabletopMode && !!window.DiceRoller && !!window.MagicItemCatalog);
    if (await page.locator("#legal-dismiss").isVisible()) await page.check("#legal-dismiss");
    if (await page.locator("#legal-close-btn").isVisible()) await page.click("#legal-close-btn");
    const staff = { uid: "staff", itemId: "長棍", quantity: 1, attuned: true, magic: { id: "staff-of-power" } };
    const shield = { uid: "shield", itemId: "盾牌", quantity: 1 };
    const base = { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, class: "wizard", level: "5", str: "10", dex: "10", con: "10", int: "16", wis: "10", cha: "10",
      hp: "20", mainHand: "威力法杖", offHand: "盾牌", offHandAsMain: false, main2Shield: false, armor: "", __inventory: { version: 1, items: [staff, shield, { uid: "plain", itemId: "長棍", quantity: 1 }] } };
    const load = state => page.evaluate((state) => {
      applyStateObject(state);
      TabletopMode.applyState({});
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
      DiceRoller.setEnabled(true);
    }, state);
    await load(base);
    const hands = () => page.evaluate(() => ({
      mainHand: document.getElementById("mainHand").value, offHand: document.getElementById("offHand").value,
      main2Shield: document.getElementById("main2Shield").checked,
      slots: Inventory.entries().filter(entry => entry.slot).map(entry => entry.slot).sort()
    }));
    const state = () => page.evaluate(() => TabletopMode.collectState());
    const row = page.locator("#tabletop-dropped-hands");
    const toast = pattern => page.locator(".app-toast__message").filter({ hasText: pattern }).first().waitFor();
    const life = async (operation, amount) => {
      await page.fill("#tabletop-life-amount", String(amount));
      await page.locator(`#tabletop-life-form button[value="${operation}"]`).click();
    };
    assert.deepEqual(await hands(), { mainHand: "威力法杖", offHand: "盾牌", main2Shield: false, slots: ["mainHand", "offHand"] });
    assert.equal(await row.isHidden(), true, "nothing dropped yet");
    assert.equal(Object.hasOwn(await state(), "droppedHands"), false, "the saved state has no droppedHands until something drops");

    // 受傷降到 0：昏迷、手上的東西掉落；手持才算的 +2 不再算進死亡豁免。
    await life("damage", 30);
    await toast(/^你手上的東西因昏迷掉落：威力法杖、盾牌。$/u);
    assert.deepEqual(await hands(), { mainHand: "", offHand: "", main2Shield: false, slots: [] }, "the held items go back to the inventory");
    assert.deepEqual((await state()).droppedHands, { mainHand: "威力法杖", offHand: "盾牌", main2Shield: false, main2ShieldItem: "" });
    assert.equal(await page.locator("#tabletop-death-saves .tabletop-death-roll").innerText(), "死亡豁免", "the dropped staff no longer adds to death saves");
    assert.equal(await row.innerText(), "昏迷時掉落：威力法杖、盾牌（醒來後可撿回）");
    assert.equal(await row.locator("button").count(), 0, "no pick-up while unconscious");

    // JSON、autosave 與分享帶著掉落紀錄（分享另在 validate-ui.js --data-only），載入時不再卸下、不改裝備欄。
    // 自動計算開關不帶：applyStateObject 會派送 change，跳出「開啟自動計算」確認（與本測試無關）。
    const saved = await page.evaluate(() => { const { "auto-calculate-key-stats-toggle": toggle, ...data } = collectStateObject(); return data; });
    assert.deepEqual(saved.droppedHands, { mainHand: "威力法杖", offHand: "盾牌", main2Shield: false, main2ShieldItem: "" });
    assert.deepEqual((await page.evaluate(() => collectShareState())).droppedHands, saved.droppedHands, "share links carry the drop record");
    await page.evaluate(state => applyStateObject(state), { ...saved, mainHand: "威力法杖", offHand: "" });
    assert.equal((await hands()).mainHand, "威力法杖", "loading an unconscious character keeps its saved equipment");
    assert.deepEqual((await state()).droppedHands, saved.droppedHands, "loading keeps the drop record");
    await page.evaluate(state => applyStateObject(state), saved);
    assert.deepEqual(await hands(), { mainHand: "", offHand: "", main2Shield: false, slots: [] });

    // 醒來後撿回。
    await load(base);
    await life("damage", 30);
    await life("heal", 5);
    assert.equal(await row.locator(".tabletop-dropped-hands__text").innerText(), "昏迷時掉落：威力法杖、盾牌");
    await row.getByRole("button", { name: "撿回威力法杖、盾牌" }).click();
    assert.deepEqual(await hands(), { mainHand: "威力法杖", offHand: "盾牌", main2Shield: false, slots: ["mainHand", "offHand"] }, "picking up re-equips both hands");
    await page.waitForFunction(() => document.getElementById("tabletop-live-status").textContent === "已撿回威力法杖、盾牌。");
    assert.equal(await row.isHidden(), true);
    assert.equal(Object.hasOwn(await state(), "droppedHands"), false);

    // 手動勾昏迷也會掉落；醒來後自己拿了別的東西，那隻手不覆蓋，只撿回空著的手；「不用了」清掉紀錄。
    await page.click("#tabletop-condition-manage");
    await page.locator('input[data-condition-option="unconscious"]').check();
    await page.locator("#tabletop-condition-form").getByRole("button", { name: "套用", exact: true }).click();
    assert.equal((await hands()).mainHand, "", "a manually added unconscious condition drops the items too");
    await page.evaluate(() => TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: [] }));
    await page.evaluate(() => { const select = document.getElementById("mainHand"); select.value = "長棍"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await row.getByRole("button", { name: "撿回威力法杖、盾牌" }).click();
    await toast(/^已撿回盾牌；威力法杖不在物品欄或那隻手已有東西，未裝備。$/u);
    assert.deepEqual(await hands(), { mainHand: "長棍", offHand: "盾牌", main2Shield: false, slots: ["mainHand", "offHand"] });
    await page.evaluate(() => TabletopMode.applyState({ droppedHands: { mainHand: "長棍", offHand: "", main2Shield: false, main2ShieldItem: "" } }));
    await row.getByRole("button", { name: "不撿回昏迷時掉落的物品" }).click();
    assert.equal(await row.isHidden(), true);
    assert.equal(Object.hasOwn(await state(), "droppedHands"), false);

    // 主手 2 與盾牌：三個都卸下，撿回時盾牌重新勾選。
    const fighter = { ...base, class: "fighter", mainHand: "長劍", offHand: "短劍", offHandAsMain: true, main2Shield: true,
      __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1 }, { uid: "short", itemId: "短劍", quantity: 1 }, shield] } };
    await load(fighter);
    assert.deepEqual(await hands(), { mainHand: "長劍", offHand: "短劍", main2Shield: true, slots: ["mainHand", "offHand", "shield"] });
    await life("damage", 99);
    await toast(/^你手上的東西因昏迷掉落：長劍、短劍、盾牌。$/u);
    assert.deepEqual(await hands(), { mainHand: "", offHand: "", main2Shield: false, slots: [] });
    await life("heal", 5);
    await row.getByRole("button", { name: "撿回長劍、短劍、盾牌" }).click();
    assert.deepEqual(await hands(), { mainHand: "長劍", offHand: "短劍", main2Shield: true, slots: ["mainHand", "offHand", "shield"] });

    // 手上沒東西時維持原本的提示。
    await load({ ...base, mainHand: "", offHand: "" });
    await life("damage", 30);
    await toast(/^你手上的東西因昏迷掉落。$/u);
    assert.equal(await row.isHidden(), true);
    assert.deepEqual(errors, [], "browser runtime errors");
  } finally {
    await context.close();
  }
}

async function verifyFavoriteActions(browser, url) {
  const context = await browser.newContext({ viewport: { width: 320, height: 844 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  context.on("page", tab => tab.on("pageerror", error => errors.push(String(error))));
  page.on("pageerror", error => errors.push(String(error)));
  const attack = "official:basic:attack";
  const wind = "official:bonus:dynamic-bonus-fighter-qmmfue";
  const tab = (p, mode) => p.locator(`#tabletop-action-tab-${mode}`);
  const panel = p => p.locator("#tabletop-action-panel-favorites");
  const button = (p, name) => p.getByRole("button", { name, exact: true });
  const manage = p => p.locator("#tabletop-action-manage").click();
  const finish = p => button(p, "完成").click();
  const useActions = p => p.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(async () => {
      await applyStateObject({ class: "fighter", level: "5", hp: "1", con: "14", race: "human", background: "soldier",
        "auto-calculate-key-stats-toggle": false, "hp-display": "40" });
      DiceRoller.setEnabled(true);
    });
    await useActions(page);
    assert.equal(await tab(page, "favorites").isVisible(), false);
    const basicToggle = page.locator("#tabletop-basic-toggle");
    await basicToggle.click();
    const attackOption = page.locator('#tabletop-basic-options [data-action-option-key="attack"]');
    assert.deepEqual(await attackOption.locator("span").allInnerTexts(), ["攻擊", "規則"]);
    await attackOption.focus();
    await page.keyboard.press("Enter");
    const quickFavorite = page.locator("#tabletop-action-panel-action .tabletop-action-favorite");
    await page.keyboard.press("Tab");
    assert.equal(await quickFavorite.evaluate(item => item === document.activeElement), true);
    const checkStar = async pressed => {
      await quickFavorite.and(page.locator(`[aria-pressed="${pressed}"]`)).waitFor();
      assert.equal(await quickFavorite.getAttribute("aria-label"), pressed ? "從常用移除「攻擊」" : "加入常用「攻擊」");
      const rect = await quickFavorite.boundingBox();
      assert.ok(rect.width >= 44 && rect.height >= 44, "常用星號保留完整觸控區");
      assert.equal(await quickFavorite.locator("svg path").evaluate(path => getComputedStyle(path).fill !== "none"), pressed);
    };
    await checkStar(false);
    await page.keyboard.press("Enter");
    await checkStar(true);
    assert.equal(await quickFavorite.evaluate(item => item === document.activeElement), true);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().favorites), [attack]);
    await tab(page, "favorites").click();
    await panel(page).locator(`[data-action-option-key="${attack}"]`).click();
    await panel(page).locator(".tabletop-action-favorite").click();
    assert.equal(await tab(page, "favorites").isVisible(), false);
    assert.equal(await tab(page, "action").evaluate(item => item === document.activeElement), true);
    assert.equal(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().favorites), undefined);
    await basicToggle.click();
    await manage(page);
    await button(page, "攻擊：加入常用").click();
    await finish(page);
    assert.equal(await page.locator("#tabletop-basic-toggle").getAttribute("aria-expanded"), "false");
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await context.newPage();
    await viewer.goto(url + hash);
    await viewer.waitForFunction(() => window.SHARE_MODE && TabletopMode.getTabletopActionPreferences().favorites);
    await viewer.addStyleTag({ content: ".tabletop-action-tabs { max-width: 9rem }" });
    await useActions(viewer);
    assert.equal(await tab(viewer, "favorites").getAttribute("aria-selected"), "true");
    await viewer.waitForFunction(() => {
      const tab = document.getElementById("tabletop-action-tab-favorites");
      const bar = tab.parentElement;
      return bar.scrollLeft > 0 && tab.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 1;
    });
    await panel(viewer).locator(`[data-action-option-key="${attack}"]`).click();
    assert.match(await panel(viewer).locator(".tabletop-action-description").innerText(), /攻擊/u);
    await tab(viewer, "bonus").click();
    await viewer.evaluate(() => { TabletopMode.setPanel("skills"); TabletopMode.setPanel("actions"); });
    assert.equal(await tab(viewer, "bonus").getAttribute("aria-selected"), "true");
    await tab(viewer, "favorites").click();
    await manage(viewer);
    await button(viewer, "攻擊：從常用移除").click();
    await finish(viewer);
    assert.equal(await tab(viewer, "favorites").isVisible(), false);
    assert.equal(await tab(viewer, "action").getAttribute("aria-selected"), "true");
    await reloadAsOwner(viewer);
    await viewer.waitForFunction(() => window.SHARE_MODE && TabletopActions.getMode() === "favorites");
    await viewer.close();

    const custom = await page.evaluate(() => TabletopMode.addCustomTabletopAction({
      label: "開場提醒", mode: "bonus", description: "擲 1d8"
    }).action.id);
    await tab(page, "bonus").click();
    await manage(page);
    await page.getByRole("button", { name: /回氣：加入常用$/u }).click();
    await button(page, "開場提醒：加入常用").click();
    await finish(page);
    await tab(page, "favorites").click();
    const visibleKeys = () => panel(page).locator(".tabletop-action-option").evaluateAll(rows => rows.map(row => row.dataset.actionOptionKey));
    assert.deepEqual(await visibleKeys(), [attack, wind, "custom:" + custom]);
    assert.equal(await panel(page).locator(`[data-action-option-key="${attack}"] .tabletop-source-tag`).innerText(), "動作");
    const windButton = panel(page).locator(`[data-action-option-key="${wind}"]`);
    assert.equal(await windButton.locator(".tabletop-source-tag").innerText(), "附贈");
    // A source can disappear between opening the confirmation and spending its resource.
    await windButton.click();
    await panel(page).locator(".tabletop-action-resource-use").click();
    await page.evaluate(key => TabletopMode.setTabletopActionHidden(key, true), wind);
    await button(page, "使用能力").click();
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("fighter-second-wind")), 0);
    await page.evaluate(key => TabletopMode.setTabletopActionHidden(key, false), wind);
    await windButton.click();
    await panel(page).locator(".tabletop-action-resource-use").click();
    await button(page, "使用能力").click();
    await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("fighter-second-wind") === 1);
    const restoredHp = Number(await page.inputValue("#hp"));
    assert.ok(restoredHp >= 7 && restoredHp <= 16, "常用回氣同時恢復 1d10 + 5 點 HP");
    await page.keyboard.press("Escape");
    await tab(page, "bonus").click();
    await page.locator('#tabletop-action-panel-bonus [data-action-option-key="dynamic-bonus-fighter-qmmfue"]').click();
    assert.match(await page.locator("#tabletop-action-panel-bonus .tabletop-action-resource-status").innerText(), /剩餘 2\/3/u);
    await tab(page, "favorites").click();
    await manage(page);
    await button(page, "調整順序").click();
    await button(page, "開場提醒：往前").click();
    await finish(page);
    const expected = [attack, "custom:" + custom, wind];
    assert.deepEqual(await visibleKeys(), expected);
    await panel(page).locator(`[data-action-option-key="custom:${custom}"]`).click();
    assert.equal(await panel(page).locator(".tabletop-dice-expression").innerText(), "1d8");
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await tab(page, "favorites").evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && el === el.parentElement.lastElementChild;
      }), true);
    }
    await page.evaluate(key => TabletopMode.setTabletopActionHidden(key, true), attack);
    await panel(page).locator(`[data-action-option-key="${attack}"]`).waitFor({ state: "detached" });
    await page.evaluate(key => TabletopMode.setTabletopActionHidden(key, false), attack);
    await panel(page).locator(`[data-action-option-key="${attack}"]`).waitFor();
    assert.deepEqual(await visibleKeys(), expected);
    const backup = await downloadCharacterJson(page);
    assert.deepEqual(JSON.parse(backup.character.settings["dnd.tabletopActionPreferences.v1"]).favorites, expected);
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    assert.equal(await tab(page, "favorites").getAttribute("aria-selected"), "true");
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().favorites), expected);
    assert.equal(await page.evaluate(() => TabletopMode.setTabletopFavorites(["official:basic:attack", "official:basic:attack"])), false);
    await page.evaluate(id => TabletopMode.removeCustomTabletopAction(id), custom);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().favorites), [attack, wind]);
    await page.evaluate(() => applyStateObject({ class: "bard", level: "5", cha: "18" }));
    await useActions(page);
    await tab(page, "favorites").click();
    assert.deepEqual(await visibleKeys(), [attack]);
    await manage(page);
    const inactiveWind = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /回氣：從常用移除$/u }) });
    assert.match(await inactiveWind.innerText(), /目前無法使用/u);
    await button(page, "調整順序").click();
    assert.equal(await button(page, "回氣：往前").isEnabled(), true);
    await finish(page);
    await tab(page, "bonus").click();
    await manage(page);
    await page.getByRole("button", { name: /吟遊詩人激勵：加入常用$/u }).click();
    await finish(page);
    await manage(page);
    assert.equal(await page.getByRole("button", { name: /吟遊詩人激勵：加入常用$/u }).getAttribute("aria-pressed"), "true");
    await finish(page);
    await tab(page, "favorites").click();
    assert.equal(await panel(page).locator('[data-action-option-key="official:bonus:dynamic-bonus-class-r7asqs"] .tabletop-source-tag').innerText(), "附贈");
    await page.evaluate(() => applyStateObject({ class: "fighter", level: "5" }));
    await windButton.waitFor();
    assert.deepEqual(await visibleKeys(), [attack, wind]);
    assert.deepEqual(errors, []);
    console.log("Favorites: shared first tab, source actions and resources, independent order, visibility, removal, backup and reload passed.");
  } finally {
    await context.close();
  }
}

async function verifyMergedActionUi(browser, url) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const expandKey = "dnd.tabletopBasicExpanded.v1";
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-dismiss").isVisible()) await page.locator("#legal-dismiss").check();
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    await page.evaluate(() => {
      applyStateObject({ __spellManagement: { version: 2, manual: false, entries: [] }, class: "wizard", level: "5", race: "orc", background: "soldier" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    });
    assert.equal(await page.locator("#tabletop-tab-actions").textContent(), "行動");
    assert.deepEqual(await page.locator("[data-tabletop-action-tab]:visible").allTextContents(), ["動作", "附贈", "移動", "反應"]);
    for (const mode of ["action", "bonus", "movement", "reaction"]) {
      await page.locator(`#tabletop-action-tab-${mode}`).click();
      assert.equal(await page.locator(`#tabletop-action-panel-${mode} .tabletop-action-context strong`).count(), 0, `${mode} omits the timing heading`);
    }
    await page.locator("#tabletop-action-tab-action").click();
    assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-context").innerText(), "展開基本動作，點選能力查看使用時機與次數。");
    const coverCopy = "半掩蔽：AC 與敏捷豁免獲得 +2，例如躲在齊腰高的矮牆後，或有其他生物擋在前方。\n\n四分之三掩蔽：AC 與敏捷豁免獲得 +5，例如躲在城牆射箭孔或粗大樹幹後方。\n\n全掩蔽：視線完全看不到，通常無法被指定為目標。";
    const natural20Copy = "攻擊骰子出 20 必中，造成重擊。\n傷害骰擲兩次，固定加值只加一次。\n\n例如長劍一般傷害為 1d8＋3\n重擊傷害則是 2d8＋3\n額外傷害骰（如至聖斬）也會加倍";
    const hideCopy = "進行一次敏捷（隱匿）檢定，難度 15，嘗試避開其他生物的注意。";
    const assertRuleTag = async button => {
      assert.equal(await button.locator(".tabletop-source-tag").innerText(), "規則");
      assert.equal(await button.evaluate(el => {
        const label = el.firstElementChild.getBoundingClientRect();
        const tag = el.querySelector(".tabletop-source-tag").getBoundingClientRect();
        return tag.top >= label.bottom && tag.left >= el.getBoundingClientRect().left && tag.right <= el.getBoundingClientRect().right;
      }), true, "rule tag appears below the label within the button");
    };
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const natural20 = page.locator('#tabletop-action-panel-action [data-action-option-key="natural-20"]');
      assert.equal(await page.locator("#tabletop-basic-toggle").getAttribute("aria-expanded"), "false");
      assert.equal(await natural20.locator("span").first().innerText(), "擲出２０", "natural 20 is available while basic actions are collapsed");
      await assertRuleTag(natural20);
      const actionOrder = () => page.locator("#tabletop-action-panel-action .tabletop-action-options .tabletop-action-option:not(.tabletop-action-ghost)")
        .evaluateAll(buttons => buttons.map(button => button.dataset.actionOptionKey || button.id));
      assert.deepEqual((await actionOrder()).slice(0, 2), ["tabletop-basic-toggle", "natural-20"], "collapsed natural 20 follows basic actions");
      assert.equal(await natural20.evaluate(el => {
        const basic = document.getElementById("tabletop-basic-toggle").getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return rect.left > basic.left && Math.abs(rect.top - basic.top) <= 1;
      }), true, "collapsed natural 20 appears to the right of basic actions");
      await page.locator("#tabletop-basic-toggle").click();
      const expandedOrder = await actionOrder();
      assert.equal(expandedOrder.indexOf("natural-20"), expandedOrder.indexOf("utilize") + 1, "expanded natural 20 follows Utilize");
      const hide = page.locator('#tabletop-basic-options [data-action-option-key="hide"]');
      await hide.click();
      assert.equal(await hide.getAttribute("aria-expanded"), "true");
      assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-description__copy").innerText(), hideCopy);
      await page.locator("#tabletop-basic-toggle").click();
      await page.waitForFunction(() => !document.querySelector(".tabletop-action-ghost"));
      assert.deepEqual((await actionOrder()).slice(0, 2), ["tabletop-basic-toggle", "natural-20"], "collapsing restores the normal button order");
      await natural20.focus();
      await page.keyboard.press("Enter");
      assert.equal(await natural20.getAttribute("aria-expanded"), "true");
      assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-description__copy").innerText(), natural20Copy);
      assert.equal(await natural20.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.width >= 44 && rect.height >= 44;
      }), true, "natural 20 remains within the viewport with a usable target");
      await page.locator("#tabletop-action-tab-movement").click();
      const cover = page.locator('#tabletop-action-panel-movement [data-action-option-key="cover"]');
      assert.equal(await cover.locator("span").first().innerText(), "掩蔽");
      await assertRuleTag(cover);
      assert.deepEqual(await page.locator("#tabletop-action-panel-movement .tabletop-action-options .tabletop-action-option")
        .evaluateAll(buttons => buttons.slice(0, 2).map(button => button.dataset.actionOptionKey)), ["cover", "climbing"], "cover immediately precedes climbing");
      // 前一個寬度展開的說明還在，先收回再用鍵盤展開。
      if (await cover.getAttribute("aria-expanded") === "true") await cover.click();
      await cover.focus();
      await page.keyboard.press("Enter");
      assert.equal(await cover.getAttribute("aria-expanded"), "true");
      assert.equal(await page.locator("#tabletop-action-panel-movement .tabletop-action-description__copy").innerText(), coverCopy);
      assert.equal(await cover.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.width >= 44 && rect.height >= 44;
      }), true, "cover remains within the viewport with a usable target");
      await page.locator("#tabletop-action-tab-reaction").click();
      await page.locator("#tabletop-action-tab-movement").click();
      assert.equal(await cover.getAttribute("aria-expanded"), "true", "switching tabs preserves cover selection");
      await page.locator("#tabletop-action-tab-action").click();
      assert.equal(await natural20.getAttribute("aria-expanded"), "true", "switching tabs preserves natural 20 selection");
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const toggle = page.locator("#tabletop-basic-toggle");
    const basics = page.locator("#tabletop-basic-options [data-basic-action]");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await basics.count(), 0);
    await toggle.click();
    assert.equal(await basics.count(), 15);
    assert.equal(await toggle.locator("span").first().textContent(), "收合");
    const attackRule = page.locator('#tabletop-basic-options [data-action-option-key="attack"]');
    await attackRule.click();
    const detail = page.locator("#tabletop-action-panel-action .tabletop-action-description");
    assert.deepEqual(await detail.locator(".tabletop-action-heading-text > :is(strong, .tabletop-source-tag)").allInnerTexts(), ["攻擊", "規則"]);
    const attackCopy = detail.locator(".tabletop-action-description__copy");
    assert.ok((await attackCopy.innerText()).startsWith("使用一個「動作」，對範圍內的目標發動攻擊。"));
    assert.deepEqual(await attackCopy.locator("dl > :is(dt, dd)").allInnerTexts(), [
      "命中", "D20＋屬性調整值＋熟練加值", "傷害", "武器傷害骰＋屬性調整值"
    ]);
    assert.deepEqual(await attackCopy.locator("ul > li").allInnerTexts(), [
      "攻擊結果 ≥ 目標 AC 即命中。", "僅熟練該武器時加入熟練加值。",
      "近戰通常用力量，遠程通常用敏捷。", "每次攻擊前後可擇一時機裝備或卸下一把武器。"
    ]);
    await page.waitForFunction(() => !document.querySelector(".tabletop-action-options").getAnimations({ subtree: true }).length);
    for (const [width, columns] of [[320, 2], [390, 3], [1280, 4]]) {
      await page.setViewportSize({ width, height: 800 });
      await assertRuleTag(attackRule);
      assert.ok(await attackCopy.locator("dl").evaluate(list => {
        const [hit, hitFormula, damage, damageFormula] = [...list.children].map(el => el.getBoundingClientRect());
        return hit.top === hitFormula.top && damage.top === damageFormula.top
          && hitFormula.left === damageFormula.left && hitFormula.bottom <= damage.top
          && list.scrollWidth <= list.clientWidth + 1;
      }), `命中和傷害公式在 ${width}px 各佔一列且對齊`);
      assert.equal(await page.locator("#tabletop-action-panel-action .tabletop-action-options").evaluate((list, columns) => {
        const buttons = Array.from(list.querySelectorAll(".tabletop-action-option"));
        const active = list.querySelector(".is-selected").getBoundingClientRect();
        const row = buttons.filter(button => Math.abs(button.getBoundingClientRect().top - active.top) < 1);
        const detail = list.querySelector(".tabletop-action-description").getBoundingClientRect();
        const next = buttons[buttons.indexOf(row[row.length - 1]) + 1].getBoundingClientRect();
        return row.length === columns && detail.top >= active.bottom && detail.top - active.bottom <= 12
          && detail.bottom <= next.top && Math.abs(detail.width - list.clientWidth) < 1;
      }, columns), true, `action details follow a complete row at ${width}px`);
    }
    await page.locator("#tabletop-action-tab-bonus").click();
    await page.locator("#tabletop-action-tab-action").click();
    assert.equal(await basics.count(), 15);
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    assert.equal(await toggle.getAttribute("aria-expanded"), "true", "disclosure persists across page loads");
    await toggle.focus();
    await page.keyboard.press("Enter");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await toggle.evaluate(el => document.activeElement === el), true, "keyboard focus stays on disclosure");
    await page.waitForFunction(() => !document.querySelector(".tabletop-action-ghost"));

    // A share with only a layout keeps the sender's design, including a basic button outside the disclosure.
    const orderOnlyHash = await page.evaluate(async () => {
      TabletopMode.setTabletopActionOrder({ action: ["official:basic:attack"] });
      const hash = await encodeStateToHash(collectShareState());
      TabletopMode.setTabletopActionOrder({});
      return hash;
    });
    const viewer = await context.newPage();
    await viewer.goto(url + orderOnlyHash);
    await viewer.waitForFunction(() => window.SHARE_MODE && TabletopMode.getTabletopActionPreferences().order);
    await viewer.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    const sharedAttack = viewer.locator('#tabletop-action-panel-action .tabletop-action-options > [data-action-option-key="attack"]');
    await sharedAttack.click();
    await viewer.locator("#tabletop-action-manage").click();
    await viewer.getByRole("button", { name: "調整順序" }).click();
    await viewer.getByRole("button", { name: "攻擊：放回基本動作", exact: true }).click();
    await viewer.getByRole("button", { name: "完成", exact: true }).click();
    assert.equal(await sharedAttack.count(), 0);
    assert.ok((await viewer.evaluate(() => JSON.parse(collectJsonExportText().text).__tabletopActionPreferences.order.basic)).includes("official:basic:attack"));
    await reloadAsOwner(viewer);
    await viewer.waitForFunction(() => window.SHARE_MODE && TabletopMode.getTabletopActionPreferences().order);
    assert.deepEqual(await viewer.evaluate(() => TabletopMode.getTabletopActionPreferences().order), { action: ["official:basic:attack"] });
    await viewer.close();
    assert.equal(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().order), undefined);

    await page.locator("#tabletop-action-tab-movement").click();
    await page.locator("#tabletop-action-manage").click();
    const button = name => page.getByRole("button", { name, exact: true });
    await button("調整順序").click();
    await button("攀爬：往前").click();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("role")), "listitem",
      "at the first position another Enter cannot undo the move");
    await button("完成").click();
    const movementOrder = await page.evaluate(() => TabletopMode.getTabletopActionPreferences().order.movement);
    assert.deepEqual(movementOrder.slice(0, 2), ["official:movement:climbing", "official:movement:cover"]);
    await page.locator("#tabletop-action-tab-action").click();

    // Old basic/action preference keys survive the merged presentation.
    const legacy = await page.evaluate(() => {
      const custom = TabletopMode.addCustomTabletopAction({ mode: "basic", label: "舊版自訂", description: "舊版說明" });
      TabletopMode.setTabletopActionHidden("official:basic:attack", true);
      const ability = ActionPanel.getTabletopOptions("action").find(option => option.source !== "法術");
      if (ability) TabletopMode.setTabletopActionHidden(`official:action:${ability.key}`, true);
      return { customId: custom.action.id, abilityKey: ability?.key };
    });
    await page.locator(`[data-action-option-key="custom:${legacy.customId}"]`).click();
    assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /舊版說明/);
    await toggle.click();
    assert.equal(await basics.count(), 14);
    await page.locator("#tabletop-action-manage").click();
    await page.getByRole("button", { name: "全部顯示", exact: true }).click();
    await page.getByRole("button", { name: "完成", exact: true }).click();
    assert.equal(await basics.count(), 15);
    if (legacy.abilityKey) assert.equal(await page.locator(`[data-action-option-key="${legacy.abilityKey}"]`).isVisible(), true);
    assert.equal(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().hiddenKeys.length), 0);

    await page.locator("#tabletop-action-manage").click();
    await button("調整順序").click();
    await button("攻擊：移到外面").click();
    await button("攻擊：往前").focus();
    await page.keyboard.press("Enter");
    const actionOrder = await page.evaluate(() => TabletopMode.getTabletopActionPreferences().order.action);
    assert.equal(actionOrder.at(-2), "official:basic:attack");
    assert.ok(actionOrder.includes(`custom:${legacy.customId}`));
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.locator(".tabletop-action-manager button").evaluateAll(buttons => buttons.every(button => {
        const rect = button.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth;
      })), true, "sort controls fit desktop and narrow screens");
    }
    await button("完成").click();
    await toggle.click();
    const outerAttack = page.locator('#tabletop-action-panel-action .tabletop-action-options > [data-action-option-key="attack"]');
    await outerAttack.click();
    assert.match(await page.locator("#tabletop-action-panel-action .tabletop-action-description").innerText(), /攻擊/);
    await page.evaluate(() => saveAllFields());
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().order.action), actionOrder);
    assert.equal(await outerAttack.isVisible(), true);
    await page.locator("#tabletop-action-manage").click();
    const showAttack = page.getByRole("checkbox", { name: "顯示攻擊", exact: true });
    await showAttack.uncheck();
    await button("全部顯示").click();
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().order.action), actionOrder);
    await showAttack.uncheck();
    await button("調整順序").click();
    await button("攻擊：放回基本動作").click();
    await button("恢復本頁預設順序").click();
    assert.deepEqual(await page.evaluate(() => TabletopMode.getTabletopActionPreferences().order), { movement: movementOrder });
    await button("結束排序").click();
    assert.equal(await showAttack.isChecked(), false, "resetting order preserves hidden buttons");
    await button("全部顯示").click();
    await button("完成").click();
    assert.equal(await outerAttack.count(), 0);
    await toggle.click();

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await toggle.click();
      await toggle.click();
      await page.waitForFunction(() => document.querySelector(".tabletop-action-options").getAnimations({ subtree: true }).length === 0);
      assert.equal(await basics.count(), 15);
      assert.equal(await page.evaluate(() => {
        const list = document.querySelector(".tabletop-action-options").getBoundingClientRect();
        return [...document.querySelectorAll(".tabletop-action-options button")].every(button => {
          const rect = button.getBoundingClientRect();
          return rect.left >= list.left - 1 && rect.right <= list.right + 1 && rect.width >= 44 && rect.height >= 44;
        });
      }), true, "all actions fit the narrow grid and retain usable targets");
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await toggle.click();
    assert.equal(await page.locator(".tabletop-action-ghost").count(), 0);
    assert.equal(await toggle.evaluate(el => el.closest(".tabletop-action-options").getAnimations({ subtree: true }).length), 0);
    await page.evaluate(key => {
      window.originalDisclosureStorage = dndStorage;
      window.dndStorage = { ...dndStorage, setItem: (name, value) => name === key ? false : originalDisclosureStorage.setItem(name, value) };
    }, expandKey);
    await toggle.click();
    assert.equal(await basics.count(), 15, "storage failure does not prevent disclosure");
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), expandKey), "false", "failed save keeps the last persisted choice");
    await page.getByText("無法儲存收合偏好，本次仍可使用。", { exact: true }).waitFor();
    await page.evaluate(() => { window.dndStorage = originalDisclosureStorage; });

    // Timing examples span several class lists, so explicitly enable manual management.
    await page.evaluate(() => { TabletopMode.setMode("sheet"); showTab("spells"); });
    // The toggle lives in the preparation dialog and applies when saved; a visible ability field must be chosen first.
    assert.equal(await page.locator("#spell-prepare").isDisabled(), true, "empty spellcasting ability blocks preparation");
    await page.locator("#spellcasting-ability").selectOption("int");
    await page.locator("#spell-prepare").click();
    const preparedDialog = page.getByRole("dialog", { name: "管理已準備法術", exact: true });
    await preparedDialog.locator("#manual-spell-management").click();
    await page.getByRole("button", { name: "啟用手動管理", exact: true }).click();
    await preparedDialog.getByRole("button", { name: "儲存", exact: true }).click();
    assert.equal(await page.evaluate(() => SpellManagement.isManual()), true);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    const spells = [
      ["color-spray", "wizard", 1, ["動作"]],
      ["healing-word", "bard", 1, ["附贈"]],
      ["shield", "wizard", 1, ["反應"]],
      ["find-familiar", "wizard", 1, ["1小時", "儀式"]],
      ["plant-growth", "druid", 3, ["動作", "8小時"]]
    ];
    await page.evaluate(spells => {
      for (const [spellId, spellClass] of spells) if (!SpellManagement.addPlayerSpell(spellId, { spellClass })) throw new Error(`Unable to prepare timing fixture: ${spellId}`);
      document.dispatchEvent(new Event("change", { bubbles: true }));
    }, spells);
    // 法術不放進任何動作按鈕：已準備的內建與自創法術（含附贈、反應施法）都不出現在跑團動作選項。
    const customTimingIds = await page.evaluate(async () => {
      const ids = [];
      for (const castingTime of ["bonus", "reaction"]) {
        const result = await UserContent.saveSpell({ nameZh: `動作測試自創${castingTime}`, level: 1, school: "塑能", castingTime, castingTimeText: "", ritual: false,
          rangeType: "60", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "", duration: "instant", durationText: "",
          concentration: false, description: "測試用", classes: ["wizard"] });
        if (!result.ok || !SpellManagement.addPlayerSpell(result.spell.spellId, { spellClass: "wizard" })) throw new Error(`Unable to prepare custom timing fixture: ${castingTime}`);
        ids.push(result.spell.spellId);
      }
      return ids;
    });
    const spellInActions = await page.evaluate(ids => {
      const prepared = SpellManagement.getEntries({ availableOnly: true });
      if (!ids.every(id => prepared.some(entry => entry.spellId === id))) return "custom spells not prepared";
      if (!["healing-word", "shield"].every(id => prepared.some(entry => entry.spellId === id))) return "built-in spells not prepared";
      const names = new Set(prepared.map(entry => SpellCatalog.getSpell(entry.spellId)?.nameZh).filter(Boolean));
      return ["action", "bonus", "reaction"].flatMap(mode => ActionPanel.getTabletopOptions(mode)
        .filter(option => option.spellId || option.source === "法術" || names.has(option.label) || /-spell-/.test(option.key))
        .map(option => `${mode}:${option.key}`)).join(", ");
    }, customTimingIds);
    assert.equal(spellInActions, "", "prepared built-in and custom spells never become action options");
    for (const mode of ["action", "bonus", "movement", "reaction"]) {
      await page.locator(`#tabletop-action-tab-${mode}`).click();
      assert.equal(await page.locator(`#tabletop-action-panel-${mode} [data-spell-id]`).count(), 0);
      assert.equal(await page.locator(`#tabletop-action-panel-${mode} .tabletop-action-spell-toggle`).count(), 0);
    }
    await page.evaluate(async ids => {
      await UserContent.useWorkspace({ onRemoval: () => true });
      for (const id of ids) {
        if (!(await UserContent.removeSpell(id)).ok) throw new Error(`Unable to remove ${id}`);
      }
    }, customTimingIds);
    await page.locator("#tabletop-tab-spells").click();
    for (const [id, , , labels] of spells) {
      const button = page.locator(`.tabletop-spell-button[data-spell-id="${id}"]`).first();
      // Switching panels schedules rendering on the next animation frame.
      await page.waitForFunction(({ id, labels }) => {
        const button = document.querySelector(`.tabletop-spell-button[data-spell-id="${id}"]`);
        const actual = Array.from(button?.querySelectorAll(".tabletop-spell-button__timing > span") || [], span => span.textContent);
        return actual.length === labels.length && actual.every((label, index) => label === labels[index]);
      }, { id, labels });
      assert.deepEqual(await button.locator(".tabletop-spell-button__timing > span").allTextContents(), labels);
      assert.equal(await button.evaluate(el => {
        const names = el.querySelector(".tabletop-spell-button__names").getBoundingClientRect();
        const timing = el.querySelector(".tabletop-spell-button__timing").getBoundingClientRect();
        return names.right <= timing.left && el.scrollWidth <= el.clientWidth + 1;
      }), true, "spell labels do not overlap names");
    }
    const shield = page.locator('.tabletop-spell-button[data-spell-id="shield"]').first();
    await shield.click();
    await page.locator(".tabletop-spell-detail").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.dataset.spellId === "shield");
    const isolated = await page.evaluate(async key => {
      const json = collectStateObject();
      const share = collectShareState();
      return !Object.hasOwn(json, key) && !Object.hasOwn(share, key)
        && !Object.hasOwn(json, "basicExpanded") && !Object.hasOwn(share, "basicExpanded");
    }, expandKey);
    assert.equal(isolated, true, "disclosure preference stays outside character/share data");
    await page.evaluate(key => dndStorage.setItem(key, "true"), expandKey);
    await deleteWorkspaceCharacter(page, url);
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), expandKey), "true");
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    await page.evaluate(() => {
      applyStateObject({ class: "wizard", level: "5", race: "orc", background: "soldier" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    });
    await page.locator("#tabletop-action-tab-action").click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true", "deleting one role preserves device action disclosure preferences");
    assert.deepEqual(errors, []);
    console.log("Merged actions: disclosure, keyboard, narrow layout, legacy preferences, role deletion, no spells in actions and sole spell entry passed.");
  } finally {
    await context.close();
  }
}

// 跑團法術頁：法術位小格的排列（1–9 環、勾選框一列、依內容分寬、最後一列撐滿、同列等高）與「已選法術」各組的收合。
async function verifyTabletopSpellPanelLayout(browser, url) {
  const context = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const KEY = "dnd.tabletopSpellGroupDisclosure.v1";
  const state = { class: "wizard", level: "7", int: "18", "spellcasting-ability": "int",
    __spellManagement: { version: 2, manual: false, entries: [["fire-bolt", 0], ["light", 0], ["magic-missile", 1], ["shield", 1], ["misty-step", 2]]
      .map(([spellId, level]) => ({ spellId, spellClass: "wizard", level })) } };
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    await page.evaluate(value => { applyStateObject(value); TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); }, state);
    const grid = page.locator("#tabletop-spell-slots");
    // 每列的格數；最後一格沒貼齊右邊、同列不等高、勾選框小於 20px、同一環的勾選框不在同一列，
    // 或環階、勾選框超出小格（被裁切）時丟錯。
    const readRows = () => grid.evaluate(node => {
      const edge = node.getBoundingClientRect().right;
      const rows = new Map();
      [...node.children].forEach(cell => {
        const box = cell.getBoundingClientRect(), top = Math.round(box.top);
        rows.set(top, [...(rows.get(top) || []), box]);
        const inputs = [...cell.querySelectorAll("input")].map(input => input.getBoundingClientRect());
        if (new Set(inputs.map(input => Math.round(input.top))).size > 1) throw new Error("checkboxes of one slot level wrap onto several lines");
        if ([...cell.children].some(child => child.getBoundingClientRect().left < box.left + 1 || child.getBoundingClientRect().right > box.right - 1)) throw new Error("slot cell content is clipped");
      });
      [...node.querySelectorAll("input")].forEach(input => {
        const box = input.getBoundingClientRect();
        if (box.width < 20 || box.height < 20) throw new Error(`slot checkbox shrank to ${box.width}x${box.height}`);
      });
      return [...rows.values()].map(row => {
        if (Math.abs(row[row.length - 1].right - edge) > 1.5) throw new Error("the last cell of a row leaves a gap");
        if (new Set(row.map(box => Math.round(box.height))).size > 1) throw new Error("cells in one row differ in height");
        return row.length;
      });
    });
    // 規則資料只到四環：暫時把角色卡法術頁五到九環的列（canonical 契約 #spellslot{環}-row／#spellslot{環}-{n}）顯示出來，
    // 只顯示前 count 環，確認跑團不用改程式就會列出來；隱藏的列自動略過。
    // 勾選框用全施法者各環的最大數量（4／3／3／3／3／2／2／1／1）；法師 7 級的四環只有 1 個，暫時開到 3 個。
    // 五環的第 4 格只給契術師 17 級的契約法術位，這裡不開。
    const showRings = async count => {
      await page.evaluate(total => {
        const fullCasterMax = [4, 3, 3, 3, 3, 2, 2, 1, 1];
        for (let ring = 1; ring <= 9; ring += 1) {
          const row = document.getElementById(`spellslot${ring}-row`);
          if (ring >= 4) row.querySelectorAll('input[type="checkbox"]').forEach((box, index) => {
            if (index >= fullCasterMax[ring - 1]) return;
            if (box.style.display !== "none" && !box.disabled) return;
            box.dataset.testShown = "true";
            box.style.display = "";
            box.disabled = false;
          });
          if (ring > 4) row.dataset.testRing = "true";
          row.style.display = ring > total ? "none" : "";
        }
      }, count);
      await page.waitForFunction(total => document.getElementById("tabletop-spell-slots").dataset.slotCount === String(total), count);
    };
    await page.waitForFunction(() => document.getElementById("tabletop-spell-slots").dataset.slotCount === "4");
    assert.deepEqual(await grid.locator(".spell-slot-label").allInnerTexts(), ["一環", "二環", "三環", "四環"]);
    const narrow = { 1: [1], 2: [2], 3: [3], 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [3, 4], 8: [3, 3, 2], 9: [3, 3, 3] };
    const narrower = { ...narrow, 7: [3, 2, 2] };
    const expected = { 320: narrower, 360: narrower, 375: narrow, 390: narrow,
      600: { 1: [1], 2: [2], 3: [3], 4: [4], 5: [3, 2], 6: [3, 3], 7: [4, 3], 8: [4, 4], 9: [4, 5] },
      1280: { 1: [1], 2: [2], 3: [3], 4: [4], 5: [5], 6: [3, 3], 7: [4, 3], 8: [4, 4], 9: [5, 4] } };
    for (const [width, byCount] of Object.entries(expected)) {
      await page.setViewportSize({ width: Number(width), height: 800 });
      for (const [count, rows] of Object.entries(byCount)) {
        await showRings(Number(count));
        assert.deepEqual(await readRows(), rows, `${count} slot levels at ${width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${count} slot levels at ${width}px do not overflow`);
      }
    }
    // 同一列依內容分寬：4 個勾選框的一環比 3 個的二環寬。
    await showRings(9);
    assert.equal(await grid.evaluate(node => node.children[0].getBoundingClientRect().width > node.children[1].getBoundingClientRect().width + 10), true, "cells are sized by their checkbox count");
    assert.deepEqual(await grid.locator(".spell-slot-label").allInnerTexts(), ["一環", "二環", "三環", "四環", "五環", "六環", "七環", "八環", "九環"]);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getCanonicalSpellSlotGroups().map(group => group.level)), [1, 2, 3, 4, 5, 6, 7, 8, 9], "cast options read slot levels one to nine");
    await grid.locator(".tabletop-spell-slot-column").nth(8).locator("input").check();
    assert.equal(await page.locator("#spellslot9-1").isChecked(), true, "a ninth-level mirror writes the canonical checkbox");
    await page.evaluate(() => {
      document.querySelectorAll("[data-test-ring]").forEach(row => { row.style.display = "none"; delete row.dataset.testRing; });
      document.querySelectorAll("[data-test-shown]").forEach(box => { box.style.display = "none"; box.disabled = true; box.checked = false; delete box.dataset.testShown; });
    });
    await page.waitForFunction(() => document.getElementById("tabletop-spell-slots").dataset.slotCount === "4"
      && document.querySelectorAll("#tabletop-spell-slots .tabletop-spell-slot-column:nth-child(4) input").length === 1);
    await page.setViewportSize({ width: 375, height: 800 });

    // 已選法術：各組可以收合，狀態記在裝置上，重新渲染後維持。
    const group = key => page.locator(`#tabletop-selected-spells .tabletop-spell-level:has([data-spell-group-toggle="${key}"])`);
    const toggle = key => group(key).locator("[data-spell-group-toggle]");
    const waitForRender = () => page.evaluate(() => new Promise(resolve => {
      TabletopSpells.refresh();
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    assert.deepEqual(await page.locator("#tabletop-selected-spells h4").allTextContents(), ["戲法", "一環", "二環"], "group titles stay plain text");
    for (const key of ["cantrips", "1", "2"]) {
      assert.equal(await toggle(key).getAttribute("aria-expanded"), "true", `${key} starts expanded`);
      assert.equal(await toggle(key).getAttribute("aria-controls"), await group(key).locator(".tabletop-spell-list").getAttribute("id"));
    }
    const dataBefore = await page.evaluate(() => JSON.stringify([collectShareState(), collectStateObject()]));
    await toggle("1").click();
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false");
    assert.equal(await toggle("1").isVisible(), true, "the group title stays visible when collapsed");
    assert.equal(await group("1").locator(".tabletop-spell-button").first().isVisible(), false, "collapsed spells are hidden");
    assert.equal(await group("cantrips").locator(".tabletop-spell-button").first().isVisible(), true, "other groups stay open");
    assert.deepEqual(await page.evaluate(key => JSON.parse(window.dndStorage.getItem(key)), KEY), { 1: false });
    assert.equal(await page.evaluate(() => JSON.stringify([collectShareState(), collectStateObject()])), dataBefore, "collapse stays outside character and share data");
    assert.equal(await page.evaluate(key => APP_STORAGE_KEYS.includes(key), KEY), true, "legacy clear retains the collapse preference key in its cleanup scope");
    // 鍵盤：收合的組跳過法術按鈕，焦點直接到下一組的標題。
    await toggle("1").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.spellGroupToggle), "2", "collapsed spells are skipped by keyboard focus");
    // 重新渲染（勾掉法術位、切換面板、短休）後仍收合，鍵盤焦點留在標題。
    await grid.locator("input").first().evaluate(input => input.click());
    await toggle("1").focus();
    await waitForRender();
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false", "collapse survives a re-render");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.spellGroupToggle), "1", "focus stays on the group title after a re-render");
    await page.evaluate(() => { TabletopMode.setPanel("overview"); TabletopMode.setPanel("spells"); });
    await waitForRender();
    assert.equal(await page.evaluate(async () => (await TabletopMode.commitRest("shortRest", {}, TabletopMode.getRestContext().token)).ok), true);
    await waitForRender();
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "false", "collapse survives a panel switch and a rest");
    assert.equal(await group("1").locator(".tabletop-spell-list").isHidden(), true);
    await toggle("1").press("Enter");
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "true", "Enter expands the group again");
    assert.equal(await group("1").locator(".tabletop-spell-button").first().isVisible(), true);
    assert.deepEqual(await page.evaluate(key => JSON.parse(window.dndStorage.getItem(key)), KEY), {});
    // 重新載入後沿用。
    await toggle("cantrips").click();
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    assert.equal(await page.evaluate(() => saveAllFields()), true, "the role and selected spells were saved before reloading");
    await reloadAsOwner(page);
    await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("alignment")?.dataset.autosaveBound === "true");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    await toggle("cantrips").waitFor();
    assert.equal(await toggle("cantrips").getAttribute("aria-expanded"), "false", "collapse is remembered on this device");
    assert.equal(await toggle("1").getAttribute("aria-expanded"), "true");

    // 分享模式（唯讀、dndStorage 只在頁面記憶體）：不沿用看的人本機的收合，仍可收合，不寫進本機。
    const share = await context.newPage();
    share.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(share, `${url}${hash}`);
    await share.waitForFunction(() => window.SHARE_MODE === true && Boolean(window.TabletopSpells));
    if (await share.locator("#legal-ack-btn").isVisible()) await share.locator("#legal-ack-btn").click();
    await share.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    const shareToggle = key => share.locator(`#tabletop-selected-spells [data-spell-group-toggle="${key}"]`);
    await shareToggle("cantrips").waitFor();
    assert.equal(await shareToggle("cantrips").getAttribute("aria-expanded"), "true", "share pages ignore the viewer's saved collapse");
    await shareToggle("1").click();
    assert.equal(await shareToggle("1").getAttribute("aria-expanded"), "false", "share pages can collapse a group");
    assert.equal(await share.locator('#tabletop-selected-spells button[data-spell-id="magic-missile"]').isVisible(), false);
    assert.deepEqual(await share.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY), { cantrips: false }, "share pages leave the viewer's preference alone");
    await share.close();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

// 4a-1 數值填空延伸到自創法術與跑團自訂按鈕：跑團填上目前的數字（骰式照舊可點）、角色卡與法術目錄換成文字、
// 兩個編輯視窗的 (i) 名稱提示（共用元件，Esc 只收提示）；單獨的調整值不帶正號（21.17）。
async function verifyFillValuesInSpellsAndActions(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.addInitScript(() => { try {
    localStorage.setItem("dnd.diceSystemEnabled.v1", "true");
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const cleric = { class: "cleric", level: "5", race: "human", background: "acolyte", "spellcasting-ability": "wis",
    str: "8", dex: "12", con: "14", int: "10", wis: "16", cha: "12", __spellManagement: { version: 2, manual: false, entries: [] } };
  const spellInput = { nameZh: "靜潮祝禱", level: 1, school: "塑能", castingTime: "action", castingTimeText: "", ritual: false,
    rangeType: "self", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "",
    duration: "instant", durationText: "", concentration: false, classes: ["cleric"],
    description: "最多 {感知} 名盟友恢復 {感知}d8+{熟練}。\nDC {法術DC}，命中 {法術命中}，{力量}，{未知}，2d6。\n<img src=x onerror=\"window.__xss=1\"> {法術：動物交談}" };
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    await page.evaluate(state => applyStateObject(state), cleric);
    const spellId = await page.evaluate(async input => (await UserContent.saveSpell(input)).spell.spellId, spellInput);
    const itemId = "user-item-linkitem";
    await page.evaluate(async id => {
      // 已有的房規可能與後來新增的內建物品同名。
      const result = await UserContent.replaceLibrary({ ...UserContent.getExportState(), items: [
        { id, name: "次元袋", kind: "wondrous", rarity: "rare", use: "carried", text: "袋底織有銀線，參見{自創法術：靜潮祝禱}。" },
        { id: "user-item-unlinked", name: "舊護符", kind: "wondrous", rarity: "common", use: "worn" }
      ] });
      if (!result.ok) throw new Error(result.path || result.reason);
    }, itemId);
    const dialog = page.locator(".app-dialog").last();
    const detailOf = () => dialog.locator(".tabletop-custom-spell-description li").evaluateAll(items => items.map(item => ({
      text: item.textContent, dice: Array.from(item.querySelectorAll(".tabletop-dice-expression"), button => button.textContent) })));
    // 跑團：先填數字再找骰式；{法術DC}／{法術命中} 用角色卡施法摘要的值；單獨的 {力量} 是「−1」；不認得的照原文。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    await page.evaluate(id => { TabletopCustomSpells.showDetail({ spellId: id }, null, { castable: true }); }, spellId);
    await dialog.locator(".tabletop-custom-spell-description").waitFor();
    assert.deepEqual(await detailOf(), [
      { text: "最多 3 名盟友恢復 3d8+3。", dice: ["3d8+3"] },
      { text: "DC 14，命中 +6，−1，{未知}，2d6。", dice: ["2d6"] },
      { text: "<img src=x onerror=\"window.__xss=1\"> 動物交談", dice: [] }
    ], "the tabletop detail fills in the current numbers before finding dice");
    assert.equal(await dialog.locator("img").count(), 0, "user text stays text");
    const originalSpell = page.locator(".app-dialog").filter({ has: page.locator(".tabletop-custom-spell-description") });
    const nestedReference = originalSpell.locator("button[data-rule-reference]");
    await nestedReference.click();
    await page.locator('.app-dialog[data-variant="spell-readonly"]').getByRole("button", { name: "關閉", exact: true }).last().click();
    assert.equal(await nestedReference.evaluate(link => document.activeElement === link), true, "closing a reference preserves the parent spell and returns focus");
    await dialog.locator(".tabletop-dice-expression").first().click();
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression), "3d8+3", "a filled dice expression rolls");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    // 角色卡（法術書的閱讀視窗）與法術目錄：換成文字，和自訂專長一樣；舊寫法 2d6 照舊可點。
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    await page.evaluate(id => { Spellbook.openReadOnly(id, null); }, spellId);
    await dialog.locator(".tabletop-custom-spell-description").waitFor();
    assert.deepEqual((await detailOf()).slice(0, 2), [
      { text: "最多 感知調整值 名盟友恢復 感知調整值d8+熟練加值。", dice: [] },
      { text: "DC 法術豁免難度，命中 法術命中加值，力量調整值，{未知}，2d6。", dice: ["2d6"] }
    ], "the sheet shows the names as words");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    const catalogDesc = await page.evaluate(id => SpellCatalog.getSpell(id).desc, spellId);
    assert.match(catalogDesc, /- 最多 感知調整值 名盟友恢復 感知調整值d8\+熟練加值。/u, "the catalog text uses the sheet words");
    assert.doesNotMatch(catalogDesc, /\{感知\}/u);
    // 自創法術編輯視窗：「敘述」旁的 (i)，只列說明能用的名稱；點名稱插在游標位置；Esc 只收提示。
    const tipsOf = async scope => ({
      lead: await scope.locator(".user-name-tips:not([hidden]) .user-name-tips__lead").first().textContent(),
      example: await scope.locator(".user-name-tips:not([hidden]) .user-name-tips__example").textContent(),
      groups: await scope.locator(".user-name-tips:not([hidden]) .user-name-tips__group-title").allTextContents()
    });
    const expectedTips = { lead: "點一下插入，跑團時會變成灰色的數字。", example: "例：{感知}d8 → 3d8", groups: ["屬性調整值", "屬性值", "熟練／等級／法術", "屬性 DC", "生物名稱"] };
    await page.evaluate(id => { TabletopCustomSpells.openEditor(id); }, spellId);
    const spellEditor = page.locator('.app-dialog[data-variant="action-editor"]');
    await spellEditor.waitFor();
    assert.match(await spellEditor.locator(".app-dialog__body > p").first().textContent(), /插入數值或生物名稱.*1d8\+\{法術環階\}/u);
    await spellEditor.getByRole("button", { name: "法術說明可以用的名稱" }).click();
    assert.deepEqual(await tipsOf(spellEditor), { lead: "點一下插入。施法時會填入本次環階和施法者的數值。", example: expectedTips.example,
      groups: ["生物名稱", "屬性調整值", "屬性值", "熟練／等級／法術", "屬性 DC"] }, "the spell editor (i) lists the description names");
    assert.deepEqual(await spellEditor.locator(".user-name-tips:not([hidden]) .user-name-chip").evaluateAll(chips => chips.slice(0, 6).map(chip => chip.lastChild.textContent)),
      ["−1", "1", "2", "0", "3", "1"], "the grey values match what tabletop shows (no plus sign on a lone modifier)");
    await spellEditor.locator("#tabletop-custom-spell-description").evaluate(input => input.setSelectionRange(0, 0));
    await spellEditor.getByRole("button", { name: "插入 {法術DC}（目前 14）" }).click();
    assert.match(await spellEditor.locator("#tabletop-custom-spell-description").inputValue(), /^\{法術DC\}最多/u, "a name inserts at the cursor");
    await spellEditor.getByRole("button", { name: "插入 {法術環階}", exact: true }).click();
    assert.match(await spellEditor.locator("#tabletop-custom-spell-description").inputValue(), /^\{法術DC\}\{法術環階\}最多/u);
    await page.keyboard.press("Escape");
    assert.deepEqual([await spellEditor.locator(".user-name-tips").isVisible(), await spellEditor.isVisible()], [false, true], "Esc closes the tips, not the editor");
    await spellEditor.getByRole("button", { name: "取消", exact: true }).click();
    await spellEditor.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(id => UserContent.getSpellRecord(id).description.startsWith("最多"), spellId), true, "cancel keeps the stored text");
    // 跑團自訂按鈕：說明先填數字再找骰式，可以擲。
    const actionText = "恢復 1d10+{等級}；{熟練}d10+{體質}；{感知}d8+{熟練}；最多 {感知} 名；{不認得}。參閱{法術：動物交談}、{裝備：繩索}、{魔法物品：次元袋}與{自創物品：次元袋}。";
    const created = await page.evaluate(description => TabletopMode.addCustomTabletopAction({
      mode: "bonus", label: "鏽紋回息", description
    }), actionText);
    assert.equal(created.ok, true);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.click("#tabletop-action-tab-bonus");
    await expandAction(page.locator(`#tabletop-action-panel-bonus [data-action-option-key="custom:${created.action.id}"]`));
    const copy = page.locator("#tabletop-action-panel-bonus .tabletop-action-description");
    assert.match(await copy.innerText(), /恢復 1d10\+5；3d10\+2；3d8\+3；最多 3 名；\{不認得\}。/u, "custom button text fills in the current numbers");
    assert.deepEqual(await copy.locator(".tabletop-dice-expression").allTextContents(), ["1d10+5", "3d10+2", "3d8+3"]);
    const historyBeforeReading = await page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
    for (const [kind, name] of [["法術", "動物交談"], ["裝備", "繩索"], ["魔法物品", "次元袋"], ["自創物品", "次元袋"]]) {
      const link = copy.getByRole("button", { name: `查看${name}的${kind}詳情`, exact: true });
      await link.click();
      await dialog.getByText(name, { exact: false }).first().waitFor();
      assert.deepEqual(await dialog.locator(".app-dialog__actions button").allTextContents(), ["關閉"], name + " opens for reading only");
      if (kind === "自創物品") {
        assert.equal(await dialog.getByRole("button", { name: /編輯/u }).count(), 0);
        assert.match(await dialog.locator(".magic-item-detail").innerText(), /袋底織有銀線/u);
        const spellLink = dialog.getByRole("button", { name: "查看靜潮祝禱的自創法術詳情" });
        await spellLink.click();
        await dialog.locator(".tabletop-custom-spell-description").waitFor();
        assert.deepEqual(await dialog.locator(".app-dialog__actions button").allTextContents(), ["關閉"]);
        await dialog.getByRole("button", { name: "關閉", exact: true }).last().click();
        assert.equal(await spellLink.evaluate(button => document.activeElement === button), true, "returns to the spell reference inside the item");
      }
      await dialog.getByRole("button", { name: "關閉", exact: true }).last().click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(await link.evaluate(button => document.activeElement === button), true, "returns to the reference in the expanded action");
    }
    assert.equal(await page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1")), historyBeforeReading, "reading leaves dice history alone");
    await copy.locator(".tabletop-dice-expression").nth(1).click();
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression), "3d10+2");
    assert.equal(await page.evaluate(id => TabletopMode.getTabletopActionPreferences().customActions.find(action => action.id === id).description, created.action.id),
      actionText, "stored text preserves both fill values and references");
    const sharedHash = await page.evaluate(async ([expectedItem, expectedSpell]) => {
      const state = collectShareState();
      const backup = UserContent.getBackupDependencies(state);
      for (const library of [state.__userContent, backup]) {
        if (library?.items?.length !== 1 || library.items[0].id !== expectedItem
          || library?.spells?.length !== 1 || library.spells[0].spellId !== expectedSpell) {
          throw new Error("A reference-only item and its nested spell must travel with the character.");
        }
      }
      return encodeStateToHash(state);
    }, [itemId, spellId]);
    const sharePage = await browser.newPage();
    try {
      await gotoWorkspaceSheet(sharePage, new URL(sharedHash, url).href);
      await sharePage.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
      await sharePage.click("#tabletop-action-tab-bonus");
      await sharePage.locator(`#tabletop-action-panel-bonus [data-action-option-key="custom:${created.action.id}"]`).click();
      await sharePage.getByRole("button", { name: "查看次元袋的自創物品詳情" }).click();
      await sharePage.getByRole("button", { name: "查看靜潮祝禱的自創法術詳情" }).click();
      await sharePage.locator(".tabletop-custom-spell-description").waitFor();
    } finally {
      await sharePage.close();
    }
    // 自訂按鈕編輯視窗：「說明」旁的 (i)；Esc 只收提示。
    await page.click("#tabletop-action-manage");
    await dialog.getByRole("button", { name: "編輯", exact: true }).first().click();
    const actionEditor = page.locator('.app-dialog[data-variant="action-editor"]');
    await actionEditor.waitFor();
    const desktopSize = page.viewportSize();
    await page.setViewportSize({ width: 375, height: 740 });
    const descriptionBox = actionEditor.locator("textarea");
    await descriptionBox.evaluate(input => input.setSelectionRange(0, 2));
    await actionEditor.getByRole("button", { name: "說明可以用的名稱" }).click();
    assert.deepEqual(await tipsOf(actionEditor), expectedTips, "the custom button editor (i) lists the description names");
    await actionEditor.getByRole("button", { name: "插入資料連結…" }).click();
    await actionEditor.getByLabel("搜尋名稱").fill("動物交談");
    await actionEditor.getByRole("button", { name: "插入法術「動物交談」" }).click();
    assert.equal(await descriptionBox.inputValue(), "{法術：動物交談}" + actionText.slice(2), "inserts over the selected text on mobile");
    assert.equal(await descriptionBox.evaluate(input => document.activeElement === input), true);
    let inserted = await descriptionBox.inputValue();
    for (const [kind, name, query] of [["自創物品", "次元袋", "次元"], ["自創法術", "靜潮祝禱", "祝禱"]]) {
      await descriptionBox.evaluate(input => input.setSelectionRange(input.value.length, input.value.length));
      await actionEditor.getByRole("button", { name: "說明可以用的名稱" }).click();
      await actionEditor.getByRole("button", { name: "插入資料連結…" }).click();
      await actionEditor.getByLabel("資料類別").selectOption({ label: kind });
      await actionEditor.getByLabel("搜尋名稱").fill(query);
      await actionEditor.getByRole("button", { name: `插入${kind}「${name}」` }).click();
      inserted += `{${kind}：${name}}`;
      assert.equal(await descriptionBox.inputValue(), inserted, `${kind} inserts a reference on mobile`);
    }
    await page.setViewportSize(desktopSize);
    await actionEditor.getByRole("button", { name: "說明可以用的名稱" }).click();
    await page.keyboard.press("Escape");
    assert.deepEqual([await actionEditor.locator(".user-name-tips").isVisible(), await actionEditor.isVisible()], [false, true], "Esc closes the tips, not the editor");
    await actionEditor.getByRole("button", { name: "取消", exact: true }).click();
    await actionEditor.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.evaluate(() => { void UserContent.openFeatEditor(); });
    const featEditor = page.getByRole("dialog", { name: "新增自創專長", exact: true });
    await featEditor.locator("#user-feat-name").fill("查閱驗證");
    await featEditor.getByLabel("小標題（必填）", { exact: true }).fill("用法");
    await featEditor.getByRole("button", { name: "說明內容（必填）可以用的名稱" }).click();
    await featEditor.getByRole("button", { name: "插入資料連結…" }).click();
    await featEditor.getByLabel("資料類別").selectOption("userItem");
    await featEditor.getByLabel("搜尋名稱").fill("次元");
    await featEditor.getByRole("button", { name: "插入自創物品「次元袋」" }).click();
    await featEditor.locator(".app-dialog__button--primary").click();
    await featEditor.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => {
      const feat = UserContent.getFeats().find(work => work.name === "查閱驗證");
      const card = document.createElement("div");
      card.innerHTML = getFeatText(feat.id).html;
      return [feat.effects[0].text, card.querySelector("[data-rule-reference=userItem]")?.textContent];
    }), ["{自創物品：次元袋}", "次元袋"], "a feat saves and displays the inserted reference");
    // 骰數 0 以下：{感知}d8 顯示「−1d8」「0d8」，不變成可點的骰式（後面的 +3 也不會自己變成按鈕）；正數照舊可點。
    // 自創法術、自訂按鈕與自訂專長的說明（renderUserActionDescription）走同一個 substituteUserText()。
    const featDice = () => page.evaluate(() => {
      const target = document.createElement("div");
      UserContent.renderUserActionDescription(target, { userText: "{感知}d8 與 {感知}d8+{熟練}", label: "銳眼" });
      return [target.textContent.replace(/\u2060/gu, ""), Array.from(target.querySelectorAll(".tabletop-dice-expression"), button => button.textContent)];
    });
    assert.deepEqual(await featDice(), ["3d8 與 3d8+3", ["3d8", "3d8+3"]], "a positive dice count stays clickable in custom feat text");
    for (const [wis, shown] of [["8", "−1"], ["10", "0"]]) {
      await page.evaluate(([state, score]) => { TabletopMode.setMode("sheet"); applyStateObject({ ...state, wis: score }); }, [cleric, wis]);
      assert.deepEqual(await featDice(), [`${shown}d8 與 ${shown}d8+3`, []], `custom feat text: a dice count of ${shown} is plain text`);
      await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
      await page.evaluate(id => { TabletopCustomSpells.showDetail({ spellId: id }, null, { castable: true }); }, spellId);
      await dialog.locator(".tabletop-custom-spell-description").waitFor();
      const [first] = await detailOf();
      assert.deepEqual([first.text.replace(/\u2060/gu, ""), first.dice], [`最多 ${shown} 名盟友恢復 ${shown}d8+3。`, []], `custom spell: a dice count of ${shown} is plain text`);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await page.evaluate(() => TabletopMode.setPanel("actions"));
      await page.click("#tabletop-action-tab-bonus");
      await expandAction(page.locator(`#tabletop-action-panel-bonus [data-action-option-key="custom:${created.action.id}"]`));
      assert.equal((await copy.innerText()).replace(/\u2060/gu, "").includes(`；${shown}d8+3；`), true, `custom button: shows ${shown}d8+3`);
      assert.deepEqual(await copy.locator(".tabletop-dice-expression").allTextContents(), ["1d10+5", "3d10+2"], `custom button: a dice count of ${shown} is plain text`);
    }
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.deepEqual(errors, []);
    console.log("Fill values in custom spells and custom buttons: passed.");
  } finally {
    await context.close();
  }
}

async function verifyCustomSpellScaling(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => {
      applyStateObject({ class: "wizard", level: "11", race: "human", background: "sage", "spellcasting-ability": "int", int: "16",
        __spellManagement: { version: 2, manual: false, entries: [] } });
      DiceRoller.setEnabled(true);
    });
    const editor = page.getByRole("dialog", { name: "新增自創法術", exact: true });
    const addSpell = async (name, level) => {
      await page.evaluate(() => { TabletopCustomSpells.openEditor(); });
      await editor.getByLabel("法術名稱", { exact: true }).fill(name);
      await editor.locator("#tabletop-custom-spell-level").selectOption(String(level));
      await editor.locator("#tabletop-custom-spell-description").fill("向目標釋出能量。");
      await editor.getByLabel("法師", { exact: true }).check();
      await editor.getByText("擲骰與效果結算（選填）", { exact: true }).click();
      await editor.getByRole("button", { name: "＋ 新增步驟" }).click();
      await editor.getByLabel("骰式", { exact: true }).fill("1d6");
      await editor.getByText(level ? "升環加成（選填）" : "戲法成長（選填）", { exact: true }).click();
    };
    const save = async () => {
      await editor.getByRole("button", { name: "新增法術", exact: true }).click();
      await editor.waitFor({ state: "detached" });
    };

    await addSpell("驗證戲法成長", 0);
    await editor.getByLabel("判定", { exact: true }).selectOption("attack");
    await editor.getByLabel("攻擊方式", { exact: true }).selectOption("melee");
    await editor.getByLabel("傷害類型", { exact: true }).selectOption("piercing");
    await editor.getByLabel("5 級骰式", { exact: true }).fill("2d6");
    await editor.getByLabel("11 級結算次數", { exact: true }).fill("2");
    await editor.getByLabel("17 級骰式", { exact: true }).fill("4d6");
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await editor.locator(".tabletop-resolution-editor__scaling").evaluate(node =>
        node.scrollWidth <= node.clientWidth + 1), true, `cantrip scaling fits ${width}`);
    }
    await save();
    await addSpell("驗證升環結算", 1);
    await editor.getByLabel("每環額外骰數", { exact: true }).fill("1d8");
    await editor.getByLabel("每環額外固定值", { exact: true }).fill("2");
    await editor.getByLabel("每升一環增加的執行次數", { exact: true }).fill("1");
    await editor.getByRole("button", { name: "＋ 新增步驟" }).click();
    const extra = editor.getByRole("group", { name: "步驟 2", exact: true });
    await extra.getByLabel("步驟名稱（選填）", { exact: true }).fill("射程（呎）");
    await extra.getByLabel("效果", { exact: true }).selectOption("value");
    await extra.getByLabel("數值", { exact: true }).selectOption("fixed");
    await extra.getByLabel("固定值", { exact: true }).fill("20");
    await extra.getByText("升環加成（選填）", { exact: true }).click();
    await extra.getByLabel("每環額外固定值", { exact: true }).fill("10");
    await save();
    const spells = await page.evaluate(() => UserContent.getSpells());
    assert.deepEqual(spells.map(spell => spell.resolution[0].scaling), [
      { tiers: { 5: { formula: "2d6" }, 11: { repeat: 2 }, 17: { formula: "4d6" } } },
      { perSlot: { dice: "1d8", fixed: 2, repeat: 1 } }
    ]);
    assert.deepEqual(await page.evaluate(ids => ids.map(id => SpellManagement.addPlayerSpell(id)), spells.map(spell => spell.spellId)), [true, true]);
    assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
    await reloadAsOwner(page);
    await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("alignment")?.dataset.autosaveBound === "true");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    assert.deepEqual(await page.evaluate(() => UserContent.getSpells()), spells, "scaled spells reload from the library");
    const cast = async (spell, { ring, hits = 0 } = {}) => {
      const readHistory = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
      const before = (await readHistory()).length;
      const dialog = name => page.getByRole("dialog", { name, exact: true });
      await page.locator(`#tabletop-selected-spells button[data-spell-id="${spell.spellId}"]`).click();
      await dialog(spell.nameZh).getByRole("button", { name: "施法", exact: true }).click();
      if (ring) {
        const castDialog = dialog("施放" + spell.nameZh);
        await castDialog.getByLabel("使用環位").selectOption(String(ring));
        await castDialog.getByRole("button", { name: "施法", exact: true }).click();
      }
      // 法術攻擊逐次擲命中，由玩家確認命中後才擲傷害。
      for (let index = 1; index <= hits; index++) {
        const attack = page.locator(".app-dialog__surface:visible").filter({ hasText: `第 ${index}／${hits} 次` });
        await attack.getByRole("button", { name: "命中", exact: true }).click();
      }
      if (!hits) await page.locator("#dice-roller-title").filter({ hasText: spell.nameZh + "施法結果" }).waitFor();
      else await page.waitForFunction(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length === count, before + hits * 2);
      const history = await readHistory();
      await page.keyboard.press("Escape");
      return history.slice(0, history.length - before);
    };
    await page.setViewportSize({ width: 390, height: 900 });
    const cantrip = await cast(spells[0], { hits: 2 });
    assert.deepEqual(cantrip.map(row => row.expression), ["2d6", "1d20+7", "2d6", "1d20+7"]);
    const upcast = await cast(spells[1], { ring: 3 });
    assert.deepEqual(upcast.filter(row => row.expression === "1d6+2d8+4").length, 3);
    assert.equal(upcast.length, 4);
    assert.equal(upcast.find(row => row.label.startsWith("射程（呎）"))?.total, 40);
    assert.deepEqual(await page.evaluate(() => collectStateObject().__spellSlotsUsed), { 3: 1 });
    const exported = await downloadCharacterJson(page);
    const importedContext = await browser.newContext();
    try {
      const imported = await importedContext.newPage();
      await gotoWorkspaceSheet(imported, url);
      await imported.setInputFiles("#import-json-file", { name: "scaled-spells.json", mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(exported)) });
      await imported.getByRole("button", { name: "合併並匯入", exact: true }).click();
      await imported.waitForFunction(() => window.UserContent?.getSpells().length === 2);
      assert.deepEqual(await imported.evaluate(() => UserContent.getSpells()), spells, "JSON import restores scaling on a fresh device");
    } finally {
      await importedContext.close();
    }
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const shared = await context.newPage();
    await shared.goto(url + hash);
    await shared.waitForFunction(() => SHARE_MODE && window.UserContent?.getSpells().length === 2);
    assert.deepEqual(await shared.evaluate(() => UserContent.getSpells()), spells, "share restores both prepared scaling rules");
    console.log("Custom spell scaling: editor, reload, actual rolls, slot use, JSON and share passed.");
  } finally {
    await context.close();
  }
}

async function verifyCustomSpellClassFeatures(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
    window.setSpellFeatureTestClass = (id, level, fields = {}) => {
      applyStateObject({ class: id, level: String(level), race: "human", background: "sage", con: "12", wis: "16", int: "18", cha: "16",
        "spellcasting-ability": ({ cleric: "wis", druid: "wis", wizard: "int" })[id] || "cha",
        __spellManagement: { version: 2, manual: false, entries: [] }, ...fields });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
      DiceRoller.setEnabled(true);
    };
  });
  try {
    await gotoWorkspaceSheet(page, url);
    const spells = await page.evaluate(async () => {
      const common = { school: "塑能", castingTime: "action", ritual: false, rangeType: "touch", rangeFeet: 10,
        verbal: true, somatic: true, material: false, duration: "instant", concentration: false, description: "測試結算。" };
      const damage = type => ({ check: { kind: "direct" }, effect: { kind: "damage", formula: "1d8", damageType: type } });
      const fixtures = [
        { ...common, spellId: "custom-spell-class-damage", nameZh: "驗證職業火花", level: 0, classes: ["warlock", "druid", "cleric", "wizard", "sorcerer"],
          resolution: [damage("cold"), { effect: { kind: "damage", fixed: 2, damageType: "fire" } }, damage("fire"), damage("fire")] },
        { ...common, spellId: "custom-spell-class-prose", nameZh: "驗證文字法術", level: 0, classes: ["warlock"], description: "造成 1d8 傷害。" },
        { ...common, spellId: "custom-spell-class-heal", nameZh: "驗證職業治療", level: 1, classes: ["cleric"],
          resolution: [{ effect: { kind: "healing", formula: "1d8" } }, { effect: { kind: "healing", formula: "1d4", target: "choice" } }] }
      ];
      const result = await UserContent.replaceLibrary({ version: 3, spells: fixtures, subclasses: [
        { id: "user-sc-clsgrnt1", class: "druid", name: "測試子職", shortName: "測子", featureSeq: 1,
          features: [{ n: 1, level: 3, name: "給予測試戲法", text: "測試給予法術。", spellSeq: 1, spells: [{ n: 1, spell: fixtures[0].spellId, use: "prepared" }] }] }
      ], classOptions: [
        { id: "user-co-clsbase1", kind: "invocation", name: "前置驗證", text: "前置祈喚。" },
        { id: "user-co-clsdepd1", kind: "invocation", name: "後置驗證", text: "後置祈喚。", prereq: { invocation: "user-co-clsbase1" },
          spell: { id: "detect-magic", use: "at-will" } }
      ] });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return fixtures.map(({ spellId }) => spellId);
    });
    const [damage, prose, heal] = spells;
    await page.evaluate(([damage, prose]) => {
      setSpellFeatureTestClass("warlock", 2);
      SpellManagement.addPlayerSpell(damage, { spellClass: "warlock" });
      SpellManagement.addPlayerSpell(prose, { spellClass: "warlock" });
      const input = document.querySelector('input[data-invocation-id="warlock-agonizing-blast"]');
      input.checked = true;
      syncWarlockInvocationStates();
      syncInvocationCantripSelections();
    }, spells);
    const invocation = page.locator('input[data-invocation-id="warlock-agonizing-blast"]').first();
    const invocationId = await invocation.getAttribute("id");
    const target = page.locator(`select[data-checkbox-id="${invocationId}"]`);
    assert.deepEqual(await target.locator("option").evaluateAll(options => options.map(option => option.value)), ["", damage]);
    await target.selectOption(damage, { force: true });
    assert.equal(await page.evaluate(id => collectStateObject()[id], await target.getAttribute("id")), damage);
    assert.equal(await page.evaluate(id => collectShareState().__userContent.spells.some(spell => spell.spellId === id), damage), true);
    assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
    await reloadAsOwner(page);
    await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("alignment")?.dataset.autosaveBound === "true");
    assert.equal(await target.inputValue(), damage, "a custom spell ID survives reloading the character");
    const unknown = "custom-spell-missing-agonizing";
    assert.deepEqual(await target.evaluate((select, { unknown, damage }) => {
      applyInvocationCantripState({ [select.id]: unknown });
      const saved = [select.value, select.selectedOptions[0].disabled, collectStateObject()[select.id]];
      applyInvocationCantripState({ [select.id]: damage });
      return saved;
    }, { unknown, damage }), [unknown, true, unknown], "a missing work is retained as a disabled old choice");

    const castAndRead = args => page.evaluate(async ({ spellId, spellClass, cast }) => {
      const spell = UserContent.getSpellRecord(spellId);
      const historyKey = "dnd.diceRollHistory.v1";
      const readHistory = () => JSON.parse(dndStorage.getItem(historyKey) || "[]");
      const previousLength = readHistory().length;
      await TabletopSpells.resolveCustomCast(spell, { spellId, spellClass }, cast);
      const history = readHistory();
      return history.slice(0, history.length - previousLength).reverse();
    }, args);
    const cantrip = { method: "cantrip", effectiveLevel: 0 };
    const expressions = async spellClass => (await castAndRead({ spellId: damage, spellClass, cast: cantrip })).map(roll => roll.expression);
    const close = () => page.keyboard.press("Escape");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); DiceRoller.setEnabled(true); });
    assert.deepEqual(await expressions("warlock"), ["1d8+3", "2", "1d8+3", "1d8+3"]);
    await close();
    assert.deepEqual(await expressions("wizard"), ["1d8", "2", "1d8", "1d8"], "same spell from another class gets no Agonizing Blast");
    await close();
    for (const [id, option] of [["druid", "druid-elemental-fury-potent-spellcasting"], ["cleric", "cleric-blessed-strikes-potent-spellcasting"]]) {
      await page.evaluate(([id, option]) => setSpellFeatureTestClass(id, 7, { [option]: true, wis: "8" }), [id, option]);
      assert.deepEqual(await expressions(id), ["1d8-1", "1", "1d8-1", "1d8-1"]);
      await close();
    }
    await page.evaluate(() => setSpellFeatureTestClass("wizard", 10, { subclass: "evoker" }));
    assert.deepEqual(await expressions("wizard"), ["1d8+4", "2", "1d8", "1d8"]);
    await close();
    await page.evaluate(() => setSpellFeatureTestClass("sorcerer", 6, { subclass: "draconic", "sorcerer-elemental-affinity-damage-type": "fire" }));
    assert.deepEqual(await expressions("sorcerer"), ["1d8", "2", "1d8+3", "1d8"]);
    await close();
    await page.evaluate(() => setSpellFeatureTestClass("cleric", 17, { subclass: "life", hp: "1" }));
    const slot = { method: "slot", effectiveLevel: 1, healingTarget: "display" };
    const before = await page.evaluate(() => TabletopMode.getLifeStatus().currentHp);
    const healing = await castAndRead({ spellId: heal, spellClass: "cleric", cast: slot });
    assert.deepEqual(healing.map(roll => roll.total), [11, 4], "Life Disciple adds once before Supreme Healing");
    assert.equal(await page.evaluate(() => TabletopMode.getLifeStatus().currentHp), before + 3, "Blessed Healer applies once when healing others");
    await close();
    const intervention = await page.evaluate(spellId => {
      SpellManagement.addPlayerSpell(spellId, { spellClass: "cleric" });
      const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === spellId);
      const method = TabletopMode.getSpellCastOptions(entry).methods.find(item => item.id === "feature-cleric-divine-intervention");
      const slotState = JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups());
      const result = TabletopMode.commitSpellCastResource(entry, { method: method.id, resourceId: method.resourceId });
      return [result.ok, TabletopMode.getBuiltInResourceSpent("cleric-divine-intervention"), JSON.stringify(TabletopMode.getCanonicalSpellSlotGroups()) === slotState];
    }, heal);
    assert.deepEqual(intervention, [true, 1, true]);
    assert.deepEqual(await page.evaluate(spellId => {
      setSpellFeatureTestClass("wizard", 4, { __multiclass: { enabled: true, classes: [
        { classId: "druid", level: 3, subclassId: "user-sc-clsgrnt1", options: { values: { "mc-spellcasting-ability": "wis" }, lists: {} } }
      ] } });
      const entry = TabletopSpells.getSelectedSpellEntries().find(item => item.spellId === spellId && item.spellSource === "granted");
      return [entry.spellClass, TabletopSpells.getResolutionCastNumbers(entry).ability];
    }, damage), ["druid", "wis"]);
    assert.deepEqual(await page.evaluate(() => {
      setSpellFeatureTestClass("warlock", 1, { __userClassOptions: { invocations: ["user-co-clsdepd1", "user-co-clsbase1"] } });
      return [UserContent.getActiveClassOptionNames("invocations"), UserContent.getActiveClassOptionSpells().map(spell => spell.spellId),
        collectStateObject().__userClassOptions.invocations];
    }), [["前置驗證"], [], ["user-co-clsdepd1", "user-co-clsbase1"]]);
    console.log("Custom spell class features: invocation choices and save, modifiers, healing, Divine Intervention and subclass provenance passed.");
  } finally {
    await context.close();
  }
}

async function verifyCustomSpellUi(browser, url) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.addInitScript(() => { try {
    if (localStorage.getItem("dnd.diceSystemEnabled.v1") === null) localStorage.setItem("dnd.diceSystemEnabled.v1", "false");
    localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
  } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  // 自創法術（第 2 步）：作品在自訂內容庫，唯一入口是選單「房規」的總覽；和內建法術一樣準備後才出現在跑團。
  const wizard = { class: "wizard", level: "5", race: "human", background: "sage", "spellcasting-ability": "int", int: "16",
    __spellManagement: { version: 2, manual: false, entries: [] } };
  try {
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    await page.evaluate(state => applyStateObject(state), wizard);
    const editor = page.locator('.app-dialog[data-variant="action-editor"]');
    const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
    const dialog = page.locator(".app-dialog").last();
    const field = key => page.locator(`#tabletop-custom-spell-${key}`);
    const customCards = page.locator('#tabletop-selected-spells button[data-spell-id^="custom-spell-"]');
    // 跑團法術頁的齒輪（新增／管理自創法術）已經拿掉。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    assert.equal(await page.locator("#tabletop-custom-spells-tools, #tabletop-custom-spells-toggle").count(), 0, "tabletop gear removed");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    const openOverview = async () => {
      await page.evaluate(() => { UserContent.openLibraryOverview(); });
      await overview.waitFor();
    };
    await openOverview();
    const spellGroup = overview.locator('.user-library-kind[data-kind="spells"]');
    assert.match(await spellGroup.locator("summary").innerText(), /法術\s*0 個（上限 80）/);
    assert.match(await spellGroup.innerText(), /還沒有自創法術/);
    await spellGroup.getByRole("button", { name: "＋新增自創法術", exact: true }).click();
    await editor.waitFor();
    // 新增時職業清單不預先勾。
    const listed = editor.getByRole("radio", { name: "加入指定職業的法術清單", exact: true });
    const unlisted = editor.getByRole("radio", { name: "不加入任何職業的法術清單", exact: true });
    const classGrid = editor.locator(".tabletop-custom-spell-classes__grid");
    assert.equal(await listed.isChecked(), true);
    assert.equal(await classGrid.locator("input:checked").count(), 0, "classes start unchecked");
    assert.equal(await editor.locator('.tabletop-custom-spell-classes__grid input[data-state-transient="true"]').count(), 8);
    const cleric = editor.getByLabel("牧師", { exact: true });
    await cleric.check();
    await unlisted.check();
    assert.equal(await listed.isChecked(), false);
    assert.equal(await classGrid.isHidden(), true);
    assert.equal(await editor.locator(".tabletop-custom-spell-classes__tools").isHidden(), true);
    assert.equal(await editor.getByText("仍可查詢這個法術，也能透過能力或物品取得。").isVisible(), true);
    await listed.check();
    assert.equal(await cleric.isVisible() && await cleric.isChecked(), true, "draft selection survives mode changes");
    await editor.getByRole("button", { name: "新增法術", exact: true }).click();
    assert.equal(await field("nameZh").getAttribute("aria-invalid"), "true");
    assert.equal(await field("nameZh").evaluate(node => document.activeElement === node), true);
    // 和內建法術同名擋下。
    await field("nameZh").fill("魔法飛彈");
    await field("description").fill("說明");
    await editor.getByLabel("法師", { exact: true }).check();
    await editor.getByRole("button", { name: "新增法術", exact: true }).click();
    assert.match(await field("error").innerText(), /同名的內建法術/);
    await field("nameZh").fill("自創霜火 <img src=x>");
    await field("level").selectOption("2");
    await field("school").selectOption("塑能");
    await field("castingTime").selectOption("custom");
    await field("castingTimeText").fill("1 分鐘");
    await editor.getByLabel("儀式", { exact: true }).check();
    await field("rangeType").selectOption("emanation");
    await field("rangeFeet").fill("15");
    await field("duration").selectOption("custom");
    await field("durationText").fill("直到解除");
    await editor.getByLabel("需要專注", { exact: true }).check();
    await editor.getByLabel("M 材料", { exact: true }).check();
    await field("materials").fill("一塊冰晶 <script>alert(1)</script>");
    await field("description").fill("造成2D6+3火焰傷害");
    await field("description").press("Enter");
    await field("description").pressSequentially("1d2 1d200 0d6 101d6 1d7 1d6foo");
    await field("description").press("Enter");
    await field("description").pressSequentially("1d4 1d8 1d10 1d12 1d20 1d100");
    assert.equal(await editor.count(), 1, "Enter edits description without saving");
    // 沒勾職業不能存。
    await editor.getByRole("button", { name: "清除勾選", exact: true }).click();
    await editor.getByRole("button", { name: "新增法術", exact: true }).click();
    assert.equal(await editor.locator(".tabletop-custom-spell-classes").getAttribute("aria-invalid"), "true");
    assert.match(await field("error").innerText(), /至少選一個職業，或改選「不加入任何職業的法術清單」/);
    await editor.getByLabel("法師", { exact: true }).check();
    await editor.getByLabel("術士", { exact: true }).check();
    assert.equal(await editor.locator(".tabletop-custom-spell-classes").getAttribute("aria-invalid"), null);
    for (const width of [1280, 320, 360, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await editor.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, `editor fits ${width}`);
      assert.equal(await editor.locator(".tabletop-custom-spell-component-options").evaluate(node =>
        new Set([...node.children].map(child => Math.round(child.getBoundingClientRect().top))).size), 1, `V/S/M share one row at ${width}`);
      if (process.env.DND_SCREENSHOT_DIR) await editor.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, `custom-spell-editor-${width}.png`) });
    }
    await editor.getByRole("button", { name: "新增法術", exact: true }).click();
    await overview.waitFor();
    const spell = await page.evaluate(() => UserContent.getSpells()[0]);
    assert.equal(spell.rangeFeet, 15);
    assert.equal(spell.concentration, true);
    assert.deepEqual(spell.classes, ["sorcerer", "wizard"]);
    assert.equal(Object.hasOwn(spell, "showOnSheet") || Object.hasOwn(spell, "hidden") || Object.hasOwn(spell, "countsAsPrepared"), false);
    assert.match(spell.spellId, /^custom-spell-/);
    assert.match(await spellGroup.locator(".user-library-item").innerText(), /二環・術士、法師/);
    const editSpell = () => spellGroup.getByRole("button", { name: `編輯${spell.nameZh}`, exact: true }).click();
    await editSpell();
    await unlisted.check();
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(id => [
      SpellCatalog.getClassIds(id), SpellCatalog.getSpells("wizard", 2).some(entry => entry.spellId === id),
      SpellCatalog.getAllSpells().some(entry => entry.spellId === id)
    ], spell.spellId), [[], false, true]);
    await editSpell();
    assert.equal(await unlisted.isChecked(), true);
    assert.equal(await classGrid.isHidden(), true);
    await listed.check();
    assert.equal(await classGrid.locator("input:checked").count(), 0, "old selection only survives within the same edit");
    await editor.getByLabel("法師", { exact: true }).check();
    await editor.getByLabel("術士", { exact: true }).check();
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.equal(await spellGroup.locator("img, script").count(), 0, "overview shows user text as text");
    // 存好後不自動幫角色選（角色卡選擇不代填）。
    assert.equal(await page.evaluate(() => SpellManagement.getPlayerEntries().length), 0, "saving does not prepare the spell");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    // 法術目錄認得它：法師與術士二環的清單最後、只寫名稱（分享頁才加「(自創)」）；快速創角不列。
    const catalogView = await page.evaluate(id => ({
      wizard: SpellCatalog.getSpells("wizard", 2).at(-1)?.spellId, cleric: SpellCatalog.getSpells("cleric", 2).some(item => item.spellId === id),
      quick: SpellCatalog.getSpells("wizard", 2, { includeUser: false }).some(item => item.spellId === id),
      name: SpellCatalog.getDisplayName(id), times: SpellCatalog.getCastingTimes(id), ritual: SpellCatalog.isRitual(id),
      concentration: SpellCatalog.isConcentration(id), reference: SpellCatalog.getReferenceSpell(id) ?? null,
      resolve: SpellCatalog.resolveSpellId(SpellCatalog.getSpell(id).nameZh) ?? null
    }), spell.spellId);
    assert.deepEqual(catalogView, { wizard: spell.spellId, cleric: false, quick: false, name: spell.nameZh, times: [], ritual: true,
      concentration: true, reference: null, resolve: null });
    // 準備（和內建法術同一條路），跑團才出現。
    assert.equal(await page.evaluate(id => SpellManagement.addPlayerSpell(id), spell.spellId), true);
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("spells"); });
    await customCards.waitFor();
    assert.equal(await customCards.locator(".tabletop-spell-button__timing").innerText(), "1 分鐘\n儀式");
    assert.equal(await customCards.locator("xpath=ancestor::section[1]").locator("h4").innerText(), "二環");
    await page.evaluate(([id, values]) => UserContent.saveSpell({ ...values, nameZh: "LongCustomSpellName".repeat(4), castingTimeText: "CustomCastingTime".repeat(6) }, id),
      [spell.spellId, spell]);
    await page.waitForFunction(() => document.querySelector('.tabletop-spell-button--custom')?.textContent.includes("LongCustomSpellName"));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await customCards.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, `long custom text fits ${width}`);
    }
    await page.evaluate(([id, values]) => UserContent.saveSpell(values, id), [spell.spellId, spell]);
    await page.waitForFunction(name => document.querySelector('.tabletop-spell-button--custom')?.textContent.includes(name), spell.nameZh);
    await customCards.click();
    assert.equal(await dialog.locator("li").count(), 3);
    assert.equal(await dialog.locator("img, script").count(), 0, "user text is never HTML");
    assert.equal(await dialog.getByRole("button", { name: "施法", exact: true }).count(), 1);
    assert.equal(await dialog.locator(".tabletop-dice-expression").count(), 0, "dice off leaves the expressions as plain text");
    if (process.env.DND_SCREENSHOT_DIR) await dialog.screenshot({ path: path.join(process.env.DND_SCREENSHOT_DIR, "custom-spell-detail-390.png") });
    await dialog.getByRole("button", { name: "關閉", exact: true }).click();
    assert.equal(await customCards.evaluate(node => document.activeElement === node), true);
    const combatBefore = await page.evaluate(() => JSON.stringify(TabletopMode.collectState()));
    await page.evaluate(() => DiceRoller.setEnabled(true));
    await customCards.click();
    assert.equal(await dialog.locator(".tabletop-dice-expression").count(), 7);
    await dialog.locator(".tabletop-dice-expression").first().click();
    const history = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")));
    assert.equal(history[0].expression, "2d6+3");
    assert.equal(await page.evaluate(() => JSON.stringify(TabletopMode.collectState())), combatBefore, "custom rolls do not spend slots or alter combat");
    await page.keyboard.press("Escape");
    // Casting offers higher slots and ritual, then replaces concentration once.
    await page.evaluate(() => { TabletopMode.setConcentrationSpellId("detect-magic"); TabletopMode.setPanel("spells"); });
    const slotsChecked = () => page.evaluate(() => [2, 3].map(level => document.querySelectorAll(`#spellslot${level}-row input:checked`).length));
    const castDialog = page.getByRole("dialog", { name: `施放${spell.nameZh}`, exact: true });
    await customCards.click();
    await dialog.getByRole("button", { name: "施法", exact: true }).click();
    assert.match(await castDialog.innerText(), /施放後，偵測魔法會結束。/);
    assert.equal(await castDialog.getByRole("radio").count(), 2, "slot and ritual methods");
    assert.deepEqual(await castDialog.getByLabel("使用環位").locator("option").evaluateAll(nodes => nodes.map(node => node.value)), ["2", "3"]);
    await castDialog.getByLabel("使用環位").selectOption("3");
    assert.match(await castDialog.innerText(), /消耗\s*1 個 3 環法術位/);
    await castDialog.getByRole("button", { name: "施法", exact: true }).click();
    await castDialog.waitFor({ state: "detached" });
    assert.deepEqual(await slotsChecked(), [0, 1], "upcast spends the chosen higher slot");
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), spell.spellId);
    assert.deepEqual(await page.evaluate(() => TabletopMode.getEndedConcentrations().map(entry => entry.spellId)), ["detect-magic"]);
    await page.locator("#tabletop-mode .tabletop-concentration:visible", { hasText: `專注：${spell.nameZh}` }).waitFor();
    assert.equal(await page.evaluate(() => collectStateObject().concentrationSpellId), spell.spellId, "autosave keeps custom concentration");
    assert.equal(await page.evaluate(() => Object.hasOwn(collectShareState(), "concentrationSpellId")), false, "share omits concentration");
    await customCards.click();
    await dialog.getByRole("button", { name: "施法", exact: true }).click();
    assert.match(await castDialog.innerText(), /重新施放，時間重新計算/);
    await castDialog.getByRole("radio", { name: /儀式施法/ }).check();
    await castDialog.getByRole("button", { name: "施法", exact: true }).click();
    await castDialog.waitFor({ state: "detached" });
    assert.deepEqual(await slotsChecked(), [0, 1], "ritual casting spends no slot");
    await customCards.click();
    await dialog.getByRole("button", { name: "停止專注", exact: true }).click();
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "");

    const beforeAmmoSpell = await page.evaluate(() => collectStateObject());
    await page.evaluate(async spell => {
      const check = { kind: "attack", attack: "weapon", mode: "ranged", hand: "main" };
      const saved = await UserContent.saveSpell({ ...spell, resolution: [{ check }, { check }] }, spell.spellId);
      if (!saved.ok) throw new Error("Could not prepare the ammunition spell fixture");
      Inventory.add([{ itemId: "長弓" }, { itemId: "箭矢", quantity: 1 }]);
      const hand = document.getElementById("mainHand");
      hand.value = "長弓";
      hand.dispatchEvent(new Event("change", { bubbles: true }));
      Inventory.setAmmo(Inventory.entries().find(item => item.itemId === "箭矢").uid, true);
      TabletopMode.setConcentrationSpellId("detect-magic");
    }, spell);
    const ammoSpellState = async () => ({ slots: await slotsChecked(), ...await page.evaluate(() => ({
      concentration: TabletopMode.getConcentrationSpellId(), ammo: Inventory.getEquippedAmmo().quantity,
      history: dndStorage.getItem("dnd.diceRollHistory.v1")
    })) });
    const beforeBlockedCast = await ammoSpellState();
    await customCards.click();
    await dialog.getByRole("button", { name: "施法", exact: true }).click();
    await castDialog.getByRole("button", { name: "施法", exact: true }).click();
    await castDialog.getByText(/需要箭矢 2 枚/u).waitFor();
    assert.deepEqual(await ammoSpellState(), beforeBlockedCast, "a custom spell with insufficient ammo keeps the slot, concentration, ammo and dice history");
    await castDialog.getByRole("button", { name: "取消", exact: true }).click();
    await page.evaluate(async ([spell, state]) => {
      await UserContent.saveSpell(spell, spell.spellId);
      applyStateObject(state);
    }, [spell, beforeAmmoSpell]);
    await page.evaluate(() => { TabletopMode.applyState({}); TabletopMode.setMode("sheet"); });
    // 編輯：取消不改；寫不進去時視窗保持開著、打好的字還在、內容庫沒變。
    await openOverview();
    assert.match(await spellGroup.locator(".user-library-item__usage").innerText(), /這個角色：已準備/);
    await spellGroup.getByRole("button", { name: `編輯${spell.nameZh}`, exact: true }).click();
    await editor.waitFor();
    await field("nameZh").fill("取消的名稱");
    await editor.getByRole("button", { name: "取消", exact: true }).click();
    await overview.waitFor();
    await spellGroup.getByRole("button", { name: `編輯${spell.nameZh}`, exact: true }).click();
    await editor.waitFor();
    assert.equal(await field("nameZh").inputValue(), spell.nameZh);
    assert.equal(await editor.getByLabel("法師", { exact: true }).isChecked(), true);
    await field("nameZh").fill("自創霜火改名");
    await page.evaluate(() => {
      window.originalWorkPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "works") throw new DOMException("test work store full", "QuotaExceededError");
        return window.originalWorkPut.apply(this, args);
      };
    });
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    await page.getByText(/編輯內容已保留/).waitFor();
    assert.match(await field("error").innerText(), /編輯內容已保留/);
    assert.equal(await field("nameZh").inputValue(), "自創霜火改名");
    assert.equal(await page.evaluate(() => UserContent.getSpells()[0].nameZh), spell.nameZh);
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalWorkPut; delete window.originalWorkPut; });
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    await overview.waitFor();
    // 多分頁：編輯期間另一個分頁存過這一筆，儲存時先問；放棄就用另一個分頁的版本。
    await spellGroup.getByRole("button", { name: "編輯自創霜火改名", exact: true }).click();
    await editor.waitFor();
    await field("nameZh").fill("這裡的修改");
    await page.evaluate(async () => { const current = UserContent.getSpells()[0]; await UserContent.saveSpell({ ...current, description: `${current.description}
另一個分頁加的` }, current.spellId); });
    await editor.getByRole("button", { name: "儲存變更", exact: true }).click();
    const conflict = page.locator(".app-dialog", { hasText: "這個法術已在其他分頁修改過，要怎麼處理？" }).last();
    await conflict.getByRole("button", { name: "放棄這次修改", exact: true }).click();
    await overview.waitFor();
    assert.deepEqual(await page.evaluate(() => [UserContent.getSpells()[0].nameZh, UserContent.getSpells()[0].description.endsWith("另一個分頁加的")]), ["自創霜火改名", true],
      "a conflicting save can discard this tab's edits");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    // 角色存檔只記選擇，角色備份與分享帶用到的自創作品。
    const exported = await downloadCharacterJson(page);
    const saved = exported.library.spells[0];
    assert.equal(saved.spellId, spell.spellId, "editing preserves stable ID");
    assert.equal(saved.nameZh, "自創霜火改名");
    assert.equal(JSON.parse(exported.character.settings["dnd.tabletopActionPreferences.v1"] || "{}").customSpells, undefined, "custom spells no longer travel in tabletop preferences");
    assert.equal(exported.character.state.__saveVersion, await page.evaluate(() => CHARACTER_STATE_VERSION), "the export is written at the current save version");
    const autosaveView = await page.evaluate(() => { const state = collectStateObject(); return { hasLibrary: Object.hasOwn(state, "__userContent"), text: JSON.stringify(state) }; });
    assert.equal(autosaveView.hasLibrary, false);
    assert.equal(autosaveView.text.includes(spell.spellId), true, "the character keeps the selection");
    assert.equal(autosaveView.text.includes("自創霜火改名"), false, "the work stays in the library");
    assert.deepEqual(await page.evaluate(() => collectShareState().__userContent?.spells?.map(item => item.nameZh)), ["自創霜火改名"], "share carries the used spell");
    // 不合格的內容庫整份拒絕，不動原紀錄。
    await page.setInputFiles("#import-json-file", { name: "invalid-custom-spell.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...exported, library: { ...exported.library, spells: [{ ...saved, level: 99 }] } })) });
    await page.getByRole("dialog", { name: "匯入失敗", exact: true }).getByRole("button", { name: "知道了", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => UserContent.getSpells()[0]), saved);
    // 第 5 版的資料還帶跑團偏好的 customSpells：整份拒絕。
    await page.setInputFiles("#import-json-file", { name: "v5-legacy-field.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...exported.character.state, __saveVersion: 5, __tabletopActionPreferences: {
        customSpells: [{ ...saved, version: 1, hidden: false, classes: undefined }] } })) });
    await page.getByRole("dialog", { name: "匯入失敗", exact: true }).getByRole("button", { name: "知道了", exact: true }).click();
    // 刪除：確認視窗列出使用位置；準備的一起移除。
    await openOverview();
    await spellGroup.getByRole("button", { name: "編輯自創霜火改名", exact: true }).click();
    await editor.getByRole("button", { name: "刪除這個法術", exact: true }).click();
    const deleteDialog = page.getByRole("dialog", { name: "刪除自創法術「自創霜火改名」？", exact: true });
    assert.match(await deleteDialog.innerText(), /這個角色用在：[\s\S]*準備法術的清單/);
    await deleteDialog.getByRole("button", { name: "取消", exact: true }).click();
    await editor.getByRole("button", { name: "刪除這個法術", exact: true }).click();
    await deleteDialog.getByRole("button", { name: "刪除", exact: true }).click();
    const removal = page.getByRole("button", { name: "移除作品", exact: true });
    await removal.or(overview).first().waitFor();
    if (await removal.isVisible()) await removal.click();
    await overview.waitFor();
    assert.equal(await page.evaluate(() => UserContent.getSpells().length), 0);
    assert.equal(await page.evaluate(id => SpellManagement.getPlayerEntries().some(entry => entry.spellId === id), spell.spellId), false, "deleting clears the current character's selection");
    await overview.getByRole("button", { name: "關閉", exact: true }).click();
    // 合併角色備份後，作品回來、選擇照檔案。
    await importCharacterJson(page, "custom-spell.json", exported);
    assert.deepEqual(await page.evaluate(() => UserContent.getSpells()[0]), saved);
    assert.equal(await page.evaluate(id => SpellManagement.getPlayerEntries().some(entry => entry.spellId === id), spell.spellId), true);
    // Custom actions share the exact same expression reader and roll history.
    const action = await page.evaluate(() => {
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); DiceRoller.setEnabled(true);
      return TabletopMode.addCustomTabletopAction({ mode: "action", label: "自訂骰式", description: "傷害2D6+3，恢復1d4；1d2 1d200 101d6" }).action;
    });
    await page.locator(`[data-action-option-key="custom:${action.id}"]`).click();
    const dice = page.locator("#tabletop-action-panel-action .tabletop-action-description .tabletop-dice-expression");
    assert.equal(await dice.count(), 2);
    await dice.last().click();
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0].expression), "1d4");
    assert.deepEqual(errors, []);
    console.log("Custom actions/spells: library overview entry, class list, same-name guard, catalog layer, preparation, dice, slot/ritual casting and concentration, editing failures, JSON/autosave/share paths, v5 legacy rejection, deletion and responsive layout passed.");
  } finally {
    await context.close();
  }
}

// 角色卡上的自訂專長（user-content.js）：跑團按鈕出現在指定分頁、依等級出現；key 由專長 ID 推出，改名不影響隱藏偏好。
// 徒手與臨時武器：主手／副手的固定選項、攻擊列（徒手 1＋力量、副手不加調整值、最低 0）、徒手骰（自訂專長、內建專長、武藝、惡魔護甲取最大，
// 雙手都空時的骰）、臨時武器（近戰力量、投擲敏捷、熟練給予、傷害類型）、武僧穿甲時武藝照一般徒手算、換職業時徒手與武藝對換、
// 動作面板「徒手」說明的目前數值、跑團武器卡的固定傷害不是擲骰按鈕、內建專長按鈕的骰式。
// 自訂內容存在裝置上的內容庫，套用角色不會讀資料裡的 __userContent：測試準備資料時先把它寫進內容庫（像 JSON 匯入），再套用角色。
// 沒有 __userContent 時內容庫不動。
function addUserLibraryHelper(page) {
  return page.addInitScript(() => {
    let workspace;
    window.applyCharacterWithLibrary = async data => {
      if (data && Object.hasOwn(data, "__userContent")) {
        workspace ||= window.UserContent.useWorkspace({ onRemoval: () => true });
        await workspace;
        const result = await window.UserContent.replaceLibrary(data.__userContent);
        if (!result.ok) throw new Error(`Cannot prepare the test library (${result.reason})`);
      }
      return window.applyStateObject(data);
    };
  });
}

async function verifyUnarmedStrikes(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "4", race: "human", background: "soldier",
    str: "16", dex: "14", armor: "", mainHand: "徒手", offHand: "", offHandAsMain: false, main2Shield: false, "weapon-attack-automation": true,
    improvisedDamageType: "", mainHandImprovisedThrown: false, offHandImprovisedThrown: false, __inventory: { version: 1, items: [] } };
  const rows = async (state = {}) => {
    await page.evaluate(state => applyCharacterWithLibrary(state), { ...base, ...state });
    return page.evaluate(() => ["main", "off"].map(hand => ["name", "hit", "dmg"].map(key => document.getElementById(`atk-${hand}-${key}`).value)));
  };
  const tip = (hand, type) => page.evaluate(([hand, type]) => renderCalculationPopupHtml(buildAttackCalculationTip(attackCalculationDetails[hand], type)), [hand, type]);
  const brawler = (grants, extra = {}) => ({ "feat-choice-fighter-level-4": "user-feat-brawler1", __userContent: { version: 1, feats: [{ id: "user-feat-brawler1", name: "拳手",
    type: "general", grants, effects: [{ name: "拳頭", text: "徒手打擊更痛。" }] }] }, ...extra });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.TabletopMode && !!window.UserContent);
    await rows();
    const options = id => page.evaluate(id => [...document.getElementById(id).options].map(option => option.textContent), id);
    assert.deepEqual(await options("mainHand"), ["-- 請選擇 --", "徒手", "臨時武器", "（物品欄沒有武器）"],
      "the hands always offer unarmed and improvised choices, even with no weapons in the inventory");
    assert.deepEqual(await options("offHand"), ["-- 請選擇 --", "徒手", "臨時武器", "（物品欄沒有武器）"]);

    // 徒手：命中＝力量＋熟練，傷害＝1＋力量；副手照一般副手武器不加調整值；力量太低時最低 0。
    assert.deepEqual(await rows(), [["徒手", "+5", "4鈍擊"], ["", "", ""]], "an unarmed strike hits with Str + PB for 1 + Str bludgeoning");
    assert.match(await tip("main", "damage"), /徒手傷害.*1.*力量調整值.*\+3/su);
    assert.deepEqual(await rows({ offHand: "徒手" }), [["徒手", "+5", "4鈍擊"], ["徒手", "+5", "1鈍擊"]], "the off-hand unarmed strike drops the modifier like any off-hand weapon");
    assert.deepEqual(await rows({ str: "6" }), [["徒手", "+0", "0鈍擊"], ["", "", ""]], "1 + Str below zero shows 0");
    assert.match(await tip("main", "damage"), /最低傷害/u);
    assert.equal(await page.evaluate(() => Inventory.entries().length), 0, "unarmed choices take nothing from the inventory");

    // 動作面板的「徒手」說明：角色卡與跑團都接上和攻擊列同一個計算的目前數值。
    await rows({ mainHand: "長劍", __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1 }] } });
    const unarmedDescription = () => page.evaluate(() => [ActionPanel.getOptions("basic"), ActionPanel.getTabletopOptions("basic")]
      .map(list => list.find(option => option.key === "unarmed").description.split("\n").pop()));
    assert.deepEqual(await unarmedDescription(), ["目前（徒手）：命中 +5，傷害 4鈍擊。", "目前（徒手）：命中 +5，傷害 4鈍擊。"],
      "the Unarmed Strike action shows the current numbers even while a sword is held");

    // 徒手骰：自訂專長給的一般骰、雙手都空時的骰；雙手是否空著看主手、副手與主手 2 的盾牌。
    assert.deepEqual(await rows(brawler({ unarmedStrike: { dice: "1d4", freeHandsDice: "1d8" } })), [["徒手", "+5", "1d8+3鈍擊"], ["", "", ""]], "both hands empty use the larger die");
    assert.match(await tip("main", "damage"), /徒手傷害（拳手，雙手都空）.*1d8/su);
    assert.deepEqual(await rows(brawler({ unarmedStrike: { dice: "1d4", freeHandsDice: "1d8" } }, { offHand: "臨時武器" })),
      [["徒手", "+5", "1d4+3鈍擊"], ["臨時武器", "+3", "1d4鈍擊"]], "an improvised weapon in the other hand keeps the ordinary die");
    assert.deepEqual(await rows(brawler({ unarmedStrike: { freeHandsDice: "1d8" } }, { offHand: "臨時武器" }))
      .then(result => result[0]), ["徒手", "+5", "4鈍擊"], "only a both-hands die falls back to 1 + Str");
    // 內建專長（內容檔 grants）也是同一個來源。
    assert.deepEqual(await page.evaluate(async state => {
      featRules["擒抱者"].grants = { unarmedStrike: { dice: "1d6" }, improvisedWeapons: true };
      try {
        await applyCharacterWithLibrary(state);
        return [document.getElementById("atk-main-dmg").value, getActiveEffectSummary().improvisedWeapons];
      } finally { delete featRules["擒抱者"].grants; }
    }, { ...base, str: "13", "feat-choice-fighter-level-4": "擒抱者" }), ["1d6+1鈍擊", true], "a built-in feat's grants feed the same unarmed die and improvised proficiency");

    // 臨時武器：近戰用力量；旁邊的「投擲」勾選改用敏捷、名稱「臨時武器（投擲）」；1d4＋調整值；有臨時武器熟練才加熟練加值；傷害類型由玩家選。
    const thrownToggle = hand => page.evaluate(hand => [document.querySelector(`[data-improvised-thrown-hand="${hand}"]`).hidden, document.getElementById(`${hand}HandImprovisedThrown`).checked], hand);
    assert.deepEqual(await rows({ mainHand: "臨時武器" }).then(result => result[0]), ["臨時武器", "+3", "1d4+3鈍擊"], "an improvised melee weapon uses Str without proficiency");
    assert.deepEqual(await thrownToggle("main"), [false, false], "the throw toggle appears next to an improvised weapon");
    assert.match(await tip("main", "hit"), /臨時武器熟練.*沒有/su);
    assert.equal(await page.locator("#equipment-loadout-summary-content").textContent().then(text => text.includes("未熟練")), false, "no proficiency warning for improvised weapons");
    await page.evaluate(() => showTab("equipment"));
    await page.check("#mainHandImprovisedThrown");
    assert.deepEqual(await page.evaluate(() => ["name", "hit", "dmg"].map(key => document.getElementById(`atk-main-${key}`).value)), ["臨時武器（投擲）", "+2", "1d4+2鈍擊"],
      "ticking 投擲 uses Dex and renames the attack");
    assert.match(await tip("main", "damage"), /投擲射程.*20\/60/su);
    assert.match(await page.locator("#equipment-loadout-summary-content").textContent(), /臨時武器（投擲）：\s*遠程/u);
    assert.deepEqual(await rows({ mainHand: "徒手", offHand: "臨時武器", offHandImprovisedThrown: true }).then(result => result[1]), ["臨時武器（投擲）", "+2", "1d4鈍擊"],
      "a thrown improvised weapon in the off hand drops the modifier");
    assert.deepEqual(await rows({ mainHand: "徒手", offHand: "臨時武器", offHandAsMain: true, offHandImprovisedThrown: true }).then(result => result[1]), ["臨時武器（投擲）", "+2", "1d4+2鈍擊"],
      "main hand 2 throws with the modifier");
    // 換成別的武器：勾選隱藏，保留但不影響計算（比照契約勾選）；換回臨時武器時又生效。
    assert.deepEqual(await rows({ mainHand: "長劍", mainHandImprovisedThrown: true, __inventory: { version: 1, items: [{ uid: "sword", itemId: "長劍", quantity: 1 }] } }).then(result => result[0]),
      ["長劍", "+5", "1d10+3揮砍"], "a leftover throw tick does nothing for another weapon");
    assert.deepEqual(await thrownToggle("main"), [true, true], "the toggle hides but keeps its value");
    await page.selectOption("#mainHand", "臨時武器");
    assert.equal(await page.inputValue("#atk-main-name"), "臨時武器（投擲）");
    await page.evaluate(() => showTab("basic"));
    assert.deepEqual(await rows(brawler({ improvisedWeapons: true }, { mainHand: "臨時武器" })).then(result => result[0]), ["臨時武器", "+5", "1d4+3鈍擊"],
      "improvised weapon proficiency adds the proficiency bonus");
    assert.deepEqual(await rows({ mainHand: "臨時武器", improvisedDamageType: "slashing" }).then(result => result[0][2]), "1d4+3揮砍", "the player picks the improvised damage type");
    assert.equal(await page.evaluate(() => getWeaponDamageTypePdfNotes().main), "可選鈍/刺/砍");

    // 武僧：「武藝」取代「徒手」；穿了護甲時武藝不生效，照一般徒手算；惡魔護甲加在徒手上。換職業時徒手與武藝對換。
    assert.deepEqual(await rows({ class: "monk", mainHand: "武藝" }).then(result => result[0]), ["武藝", "+5", "1d6+3鈍擊"]);
    assert.deepEqual(await options("mainHand").then(list => list.slice(1, 3)), ["武藝", "臨時武器"], "a monk sees 武藝 instead of 徒手");
    assert.deepEqual(await rows({ class: "monk", mainHand: "武藝", armor: "皮甲", __inventory: { version: 1, items: [{ uid: "leather", itemId: "皮甲", quantity: 1 }] } })
      .then(result => result[0]), ["武藝", "+5", "4鈍擊"], "an armored monk punches like anyone else");
    await page.selectOption("#class", "fighter");
    assert.equal(await page.inputValue("#mainHand"), "徒手", "leaving the monk class turns 武藝 into 徒手");
    await page.selectOption("#class", "monk");
    assert.equal(await page.inputValue("#mainHand"), "武藝", "becoming a monk turns 徒手 into 武藝");
    const demon = { uid: "demon", itemId: "皮甲", quantity: 1, attuned: true, magic: { id: "demon-armor" } };
    assert.deepEqual(await rows({ armor: "惡魔護甲（皮甲）", __inventory: { version: 1, items: [demon] } }).then(result => result[0]), ["徒手", "+6", "1d8+4揮砍"],
      "Demon Armor also applies to a non-monk's unarmed strike");

    // 徒手打擊選來源（規劃 20.6）：每個帶徒手效果的來源是一種徒手攻擊，骰子、類型、屬性一起換；兩種以上才出選單（兩手共用），預設骰子最大的；
    // 魔法物品的徒手加值選了別的來源照算（21.1）；存的來源不在時值保留、改用預設，選單標「（來源已不在）」；氣貫拳腳的力場照舊蓋過；跑團武器卡備註寫來源。
    const clawLibrary = { version: 1, feats: [{ id: "user-feat-clawsaa1", name: "天生利爪", type: "general",
      grants: { unarmedStrike: { dice: "1d6", type: "slashing", ability: "dex" } }, effects: [{ name: "利爪", text: "爪子。" }] }] };
    const claws = extra => ({ "feat-choice-fighter-level-4": "user-feat-clawsaa1", __userContent: clawLibrary, unarmedStrikeSource: "", ...extra });
    const sourcePicker = () => page.evaluate(() => [document.getElementById("unarmed-source-row").hidden,
      [...document.getElementById("unarmed-source-select").options].map(option => option.textContent), document.getElementById("unarmed-source-select").value,
      document.getElementById("unarmed-source-missing").hidden ? "" : document.getElementById("unarmed-source-missing").textContent]);
    const pickSource = value => page.evaluate(value => {
      const select = document.getElementById("unarmed-source-select");
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return [document.getElementById("unarmedStrikeSource").value, ...["name", "hit", "dmg"].map(key => document.getElementById(`atk-main-${key}`).value)];
    }, value);
    assert.deepEqual(await rows(claws()).then(result => result[0]), ["徒手", "+4", "1d6+2揮砍"], "a single source applies its die, type and ability (Dex) without a menu");
    assert.equal((await sourcePicker())[0], true, "one source shows no menu");
    const withDemon = claws({ armor: "惡魔護甲（皮甲）", __inventory: { version: 1, items: [demon] } });
    assert.deepEqual(await rows(withDemon).then(result => result[0]), ["徒手", "+6", "1d8+4揮砍"], "the larger die is the default");
    assert.deepEqual(await sourcePicker(), [false, ["天生利爪（1d6 揮砍，敏捷）", "惡魔護甲（1d8 揮砍）"], "item:demon-armor", ""],
      "two sources show the menu under the hands, named by source");
    assert.deepEqual(await pickSource("feat:user-feat-clawsaa1"), ["feat:user-feat-clawsaa1", "徒手", "+5", "1d6+3揮砍"],
      "picking the claws swaps the die, type and ability; the armor's +1 still counts");
    assert.match(await page.locator("#equipment-loadout-summary-content").textContent(), /1d6 揮砍（天生利爪）/u, "the summary names the chosen source");
    assert.match(await tip("main", "damage"), /徒手傷害（天生利爪）/u, "the damage tip names the chosen source");
    assert.deepEqual(await rows({ ...withDemon, mainHand: "徒手", offHand: "徒手", unarmedStrikeSource: "feat:user-feat-clawsaa1" }).then(result => result.map(row => row[2])),
      ["1d6+3揮砍", "1d6+1揮砍"], "both unarmed hands share the one choice");
    // 跑團武器卡：名稱照舊「徒手」，備註寫用的是哪一種。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.waitForFunction(() => document.querySelector("#tabletop-weapon-summary .tabletop-weapon-unarmed-source")?.textContent === "徒手攻擊：天生利爪", null, { timeout: 5000 });
    assert.equal(await page.locator("#tabletop-weapon-summary [data-weapon-switch]").first().textContent(), "徒手", "the tabletop card keeps the name");
    await page.locator("#tabletop-weapon-summary [data-weapon-switch]").first().click();
    const sourceDialog = page.locator(".app-dialog", { hasText: "更換武器" });
    await sourceDialog.waitFor();
    assert.deepEqual(await sourceDialog.locator(".tabletop-weapon-switch__unarmed").evaluateAll(rows => rows.map(row => row.hidden)), [false, true],
      "the switch dialog mirrors the source menu under the first unarmed hand");
    await sourceDialog.locator(".tabletop-weapon-switch__unarmed select").first().selectOption("item:demon-armor");
    assert.equal(await page.inputValue("#unarmedStrikeSource"), "item:demon-armor", "the dialog menu writes the same field");
    await sourceDialog.getByRole("button", { name: "完成" }).click();
    await sourceDialog.waitFor({ state: "detached" });
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    // 來源不在（脫下惡魔護甲）：值保留、改用預設，選單標示；穿回來自動恢復。
    assert.deepEqual(await rows(claws({ unarmedStrikeSource: "item:demon-armor" })).then(result => result[0]), ["徒手", "+4", "1d6+2揮砍"], "a missing source falls back to the default");
    assert.deepEqual(await sourcePicker(), [false, ["惡魔護甲（來源已不在）", "天生利爪（1d6 揮砍，敏捷）"], "item:demon-armor", "目前改用：天生利爪（1d6 揮砍，敏捷）"],
      "the kept value is marked as gone");
    assert.equal(await page.inputValue("#unarmedStrikeSource"), "item:demon-armor", "the saved source is not cleared");
    assert.deepEqual(await rows({ ...withDemon, unarmedStrikeSource: "item:demon-armor" }).then(result => result[0][2]), "1d8+4揮砍", "the source comes back by itself");
    // 武僧：武藝與利爪兩種；氣貫拳腳選力場時蓋過所選來源的類型。
    const monkClaws = { class: "monk", level: "6", mainHand: "武藝", "feat-choice-monk-level-4": "user-feat-clawsaa1", __userContent: clawLibrary, monkUnarmedDamageType: "force" };
    assert.deepEqual(await rows({ ...monkClaws, unarmedStrikeSource: "" }).then(result => result[0]), ["武藝", "+6", "1d8+3力場"], "a monk defaults to the bigger martial arts die, made force");
    assert.deepEqual(await sourcePicker().then(result => result.slice(0, 3)), [false, ["武藝（1d8 鈍擊）", "天生利爪（1d6 揮砍，敏捷）"], "martial-arts"]);
    assert.deepEqual(await rows({ ...monkClaws, unarmedStrikeSource: "feat:user-feat-clawsaa1" }).then(result => result[0]), ["武藝", "+6", "1d6+3力場"],
      "Empowered Strikes still turns the claws into force");
    assert.deepEqual(await rows({ ...monkClaws, monkUnarmedDamageType: "normal", unarmedStrikeSource: "feat:user-feat-clawsaa1" }).then(result => result[0][2]), "1d6+3揮砍",
      "without force the claws keep slashing");

    // 武器熟練三種寫法（規劃 20.2、22.3）看武器定義：法師拿到「軍用武器中有靈巧的」熟練刺劍、短劍，不熟練長劍；指定武器只熟練那一把；
    // 特殊武器只有「特殊」分類或指定才熟練，職業的簡易＋軍用不涵蓋。
    const proficientWith = (grants, names, cls = "wizard") => page.evaluate(async ([state, names]) => {
      await applyCharacterWithLibrary(state);
      return names.map(name => isWeaponProficient(getWeaponByName(name)));
    }, [{ ...base, class: cls, [`feat-choice-${cls}-level-4`]: "user-feat-weapons1", __userContent: { version: 1, feats: [{ id: "user-feat-weapons1", name: "武器訓練",
      type: "general", grants, effects: [{ name: "訓練", text: "武器訓練。" }] }] } }, names]);
    assert.deepEqual(await proficientWith({ weapons: { withProperty: [{ categories: ["martial"], properties: ["finesse"] }] } }, ["刺劍", "短劍", "長劍", "匕首"]),
      [true, true, false, true], "martial weapons with finesse");
    assert.deepEqual(await proficientWith({ weapons: { items: ["長劍"] } }, ["長劍", "長劍+1", "刺劍", "鏈條（武器）"]), [true, true, false, false],
      "one named weapon (its magic versions too)");
    assert.deepEqual(await proficientWith({ weapons: { categories: ["special"] } }, ["鏈條（武器）", "長劍"]), [true, false], "the special category");
    assert.deepEqual(await proficientWith({ tools: 1 }, ["鏈條（武器）", "長劍", "長弓"], "fighter"), [false, true, true], "simple + martial does not cover special weapons");
    assert.deepEqual(await page.evaluate(() => [isRangedWeapon(getWeaponByName("長弓")), isRangedWeapon(getWeaponByName("標槍")), isMonkWeapon(getWeaponByName("短劍")),
      isMonkWeapon(getWeaponByName("長劍")), getWeaponDefinition("長弓+1")?.name]), [true, false, true, false, "長弓"], "melee/ranged and monk weapons come from the definitions");

    // 自訂物品的新武器・新護甲（6b，規劃 22.2～22.4、21.32）：分類、近戰／遠程、武僧武器、熟練（簡易軍用照職業、特殊只在給予時、有屬性的分類也涵蓋）、
    // 精通選單、攻擊列（名稱不寫「(自訂)」）、特殊護甲的 AC 算法與訓練。
    const newGear = { version: 1, feats: [{ id: "user-feat-special1", name: "異器訓練", type: "general", grants: { weapons: { categories: ["special"] }, armor: ["special"] },
      effects: [{ name: "訓練", text: "特殊武器與護甲。" }] }], items: [
      { id: "user-item-blade001", kind: "weapon", name: "鏈刃", rarity: "common", weapon: { category: "martial", kind: "melee", damage: { dice: "1d8", type: "slashing" }, properties: ["finesse", "light"], mastery: "失衡", weight: "3 磅" } },
      { id: "user-item-whip0001", kind: "weapon", name: "妖鞭", rarity: "rare", weapon: { category: "special", kind: "melee", damage: { dice: "1d10", type: "slashing" }, properties: ["reach", { versatile: "1d10" }], mastery: "劃傷" } },
      homebrewCrossbow,
      { id: "user-item-shell001", kind: "armor", name: "龜甲背心", rarity: "common", armor: { category: "special", ac: 14, dex: "max2", strength: 13, stealthDisadvantage: true, weight: "20 磅" } },
      { id: "user-item-plate001", kind: "armor", name: "鐵皮甲", rarity: "common", armor: { category: "heavy", ac: 17, weight: "60 磅" } }] };
    const gearInventory = { version: 1, items: [["鏈刃", "user-item-blade001"], ["妖鞭", "user-item-whip0001"], ["連弩", "user-item-xbow0001"], ["龜甲背心", "user-item-shell001"], ["鐵皮甲", "user-item-plate001"]]
      .map(([name, id], index) => ({ uid: `gear${index}`, quantity: 1, itemId: `${name}(自訂)`, magic: { id } })) };
    const gear = (extra = {}) => page.evaluate(async state => {
      await applyCharacterWithLibrary(state);
      // 載入舊格式的資料時自動計算會關掉；這裡只看 AC 的算法，打開後重算一次。
      document.getElementById("auto-calculate-key-stats-toggle").checked = true;
      updateACDisplay();
      const names = ["鏈刃(自訂)", "妖鞭(自訂)", "連弩(自訂)"];
      return {
        rules: names.map(name => [getWeaponDefinition(name)?.category, isRangedWeapon(getWeaponByName(name)), isMonkWeapon(getWeaponByName(name)), isWeaponProficient(getWeaponByName(name))]),
        hand: Array.from(document.getElementById("mainHand").options, option => option.textContent).slice(-4),
        armor: Array.from(document.getElementById("armor").options, option => option.textContent).filter(text => text && !text.startsWith("--")),
        mastery: Array.from(document.querySelectorAll("#classFeatures select[data-class-pick]")).slice(0, 1).flatMap(select => Array.from(select.options, option => option.textContent)).filter(text => /鏈刃|妖鞭|連弩/u.test(text)),
        attack: ["name", "hit", "dmg"].map(key => document.getElementById(`atk-main-${key}`).value),
        ac: document.getElementById("ac-display").value
      };
    }, { ...base, dex: "16", __userContent: newGear, __inventory: gearInventory, ...extra });
    const fighter = await gear({ mainHand: "鏈刃(自訂)", armor: "鐵皮甲(自訂)" });
    assert.deepEqual(fighter.rules, [["martial", false, true, true], ["special", false, false, false], ["simple", true, false, true]],
      "new weapons carry their category, melee/ranged and monk status; a fighter covers simple and martial but not special");
    assert.deepEqual(fighter.hand, ["臨時武器", "-- 自創武器 --", "鏈刃", "連弩"], "an unproficient special weapon is not listed in the hand select");
    assert.deepEqual(fighter.armor, ["鐵皮甲"], "untrained special armor is not listed in the armor select");
    assert.deepEqual(fighter.mastery, ["鏈刃（失衡）"], "the mastery menu lists proficient new weapons by name");
    assert.deepEqual([...fighter.attack, fighter.ac], ["鏈刃", "+5", "1d8+3揮砍", "17"], "the attack row and heavy-armor AC use the new definitions");
    const trained = await gear({ "feat-choice-fighter-level-4": "user-feat-special1", mainHand: "妖鞭(自訂)", armor: "龜甲背心(自訂)" });
    assert.deepEqual(trained.rules.map(rule => rule[3]), [true, true, true], "the special category grant covers new special weapons");
    assert.deepEqual([trained.hand.slice(-3), trained.armor], [["鏈刃", "妖鞭", "連弩"], ["龜甲背心", "鐵皮甲"]], "trained special gear is listed");
    assert.deepEqual([...trained.attack, trained.ac], ["妖鞭", "+5", "1d10+3揮砍", "16"], "special armor with \"at most +2\" adds dex up to 2");
    // 失去熟練（拿掉專長）：已裝備的保留並標「（沒有熟練）」，不卸下。
    const lost = await page.evaluate(() => {
      const select = document.getElementById("feat-choice-fighter-level-4");
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return [document.getElementById("mainHand").selectedOptions[0]?.textContent, document.getElementById("armor").selectedOptions[0]?.textContent,
        Inventory.entries().filter(entry => entry.slot).map(entry => entry.slot).sort()];
    });
    assert.deepEqual(lost, ["妖鞭（沒有熟練）", "龜甲背心（沒有熟練）", ["armor", "mainHand"]], "losing proficiency keeps the equipped special gear and marks it");
    // 指定武器、有屬性的分類：法師拿到「指定這把」或「軍用武器中有靈巧的」也熟練。
    const wizard = await page.evaluate(async state => {
      await applyCharacterWithLibrary(state);
      return ["鏈刃(自訂)", "妖鞭(自訂)", "連弩(自訂)"].map(name => isWeaponProficient(getWeaponByName(name)));
    }, { ...base, class: "wizard", "feat-choice-wizard-level-4": "user-feat-wizgear1", __inventory: gearInventory, __userContent: { ...newGear, feats: [{ id: "user-feat-wizgear1", name: "武器訓練", type: "general",
      grants: { weapons: { items: ["user-item-whip0001"], withProperty: [{ categories: ["martial"], properties: ["finesse"] }] } }, effects: [{ name: "訓練", text: "武器訓練。" }] }] } });
    assert.deepEqual(wizard, [true, true, true], "a named new weapon (by its item ID) and martial weapons with finesse are covered; a wizard knows simple weapons");
    await rows();

    // 跑團武器卡：固定傷害只顯示數字，不是擲骰按鈕；昏迷不會「掉落」徒手。
    await rows();
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("actions"); });
    await page.click("#tabletop-action-tab-action");
    await page.waitForFunction(() => document.querySelectorAll("#tabletop-weapon-summary .tabletop-weapon-attack-card dd")[2]?.textContent === "4鈍擊", null, { timeout: 5000 });
    assert.equal(await page.locator("#tabletop-weapon-summary .tabletop-weapon-attack-card dd").nth(2).locator("button").count(), 0, "a flat damage is not a dice button");
    // 固定傷害和同一列的命中一樣是有外框、垂直置中的格子，只是不能按。
    assert.deepEqual(await page.evaluate(() => {
      const card = document.querySelector("#tabletop-weapon-summary .tabletop-weapon-attack-card");
      const [hit, damage] = [card.querySelectorAll("dd")[1].firstElementChild, card.querySelectorAll("dd")[2].firstElementChild];
      const box = element => element.getBoundingClientRect();
      const style = getComputedStyle(damage);
      return [damage.classList.contains("tabletop-inline-roll--static"), style.borderTopStyle !== "none" && parseFloat(style.borderTopWidth) > 0,
        Math.abs(box(hit).height - box(damage).height) <= 1, Math.abs(box(hit).top - box(damage).top) <= 1, style.alignItems, style.cursor];
    }), [true, true, true, true, "center", "default"], "the flat damage cell matches the hit cell");
    // 更換武器視窗：選了臨時武器的那一手下面有「投擲」勾選，和裝備頁同一個欄位。
    await page.locator("#tabletop-weapon-summary [data-weapon-switch]").first().click();
    const switchDialog = page.locator(".app-dialog", { hasText: "更換武器" });
    await switchDialog.waitFor();
    const throwRows = switchDialog.locator(".tabletop-weapon-switch__throw");
    assert.deepEqual(await throwRows.evaluateAll(rows => rows.map(row => row.hidden)), [true, true], "the throw toggle stays hidden without an improvised weapon");
    await switchDialog.locator(".tabletop-weapon-switch__select").first().selectOption("臨時武器");
    assert.deepEqual(await throwRows.evaluateAll(rows => rows.map(row => row.hidden)), [false, true], "choosing an improvised weapon shows its throw toggle");
    await throwRows.first().locator("input").check();
    assert.deepEqual(await page.evaluate(() => [document.getElementById("mainHandImprovisedThrown").checked, document.getElementById("atk-main-name").value]),
      [true, "臨時武器（投擲）"], "the dialog toggle writes the equipment-page tick");
    await page.evaluate(() => { const toggle = document.getElementById("mainHandImprovisedThrown"); toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true })); });
    await switchDialog.locator(".tabletop-weapon-switch__select").first().focus();
    assert.equal(await throwRows.first().locator("input").isChecked(), false, "the dialog follows the equipment-page tick");
    // 臨時武器的傷害類型也能在視窗改，寫進同一個欄位；武器卡、攻擊列一起更新。
    const improvisedDamage = switchDialog.locator(".tabletop-weapon-switch__damage");
    assert.deepEqual(await improvisedDamage.evaluateAll(slots => slots.map(slot => slot.hidden)), [false, true], "the improvised hand offers its damage type");
    await improvisedDamage.first().locator("select").selectOption("piercing");
    await page.waitForFunction(() => document.querySelectorAll("#tabletop-weapon-summary .tabletop-weapon-attack-card dd")[2]?.textContent.endsWith("穿刺"), null, { timeout: 3000 });
    assert.deepEqual([await page.inputValue("#improvisedDamageType"), await page.inputValue("#atk-main-dmg")], ["piercing", "1d4+3穿刺"], "the dialog writes the improvised damage type");
    await improvisedDamage.first().locator("select").selectOption("normal");
    await switchDialog.locator(".tabletop-weapon-switch__select").first().selectOption("徒手");
    await switchDialog.getByRole("button", { name: "完成" }).click();
    await switchDialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => dropHeldEquipment()), null, "an unarmed hand drops nothing");
    await page.evaluate(() => TabletopMode.setMode("sheet"));

    // 內建專長的跑團按鈕寫了骰式（actions[].dice）：說明區照自訂專長多一個擲骰按鈕。
    assert.deepEqual(await page.evaluate(async state => {
      const action = featRules["擒抱者"].actions[0];
      action.dice = "1d4";
      try {
        await applyCharacterWithLibrary(state);
        const option = ActionPanel.getTabletopOptions(action.mode).find(item => item.key === action.key);
        return [option.userContent, option.dice];
      } finally { delete action.dice; }
    }, { ...base, str: "13", "feat-choice-fighter-level-4": "擒抱者" }), [true, "1d4"], "a built-in feat button with dice uses the custom-feat dice renderer");
    // 讀檔時徒手與武藝照職業對換（唯一的讀檔轉換）；其他對不上的值照舊。
    assert.deepEqual(await rows({ mainHand: "武藝", offHand: "武藝" }).then(result => result.map(row => row[0])), ["徒手", "徒手"], "a fighter's saved 武藝 loads as 徒手");
    assert.deepEqual(await rows({ class: "monk", mainHand: "徒手" }).then(result => result[0][0]), "武藝", "a monk's saved 徒手 loads as 武藝");

    // 臨時武器的傷害類型只認鈍擊、穿刺、揮砍（讀取時退回預設，同其他傷害類型欄位），不合格的字串只當資料、不執行。
    for (const value of ["fire", "<img src=x onerror=window.__improvised=1>"]) {
      assert.deepEqual(await rows({ mainHand: "臨時武器", improvisedDamageType: value }).then(result => result[0][2]), "1d4+3鈍擊", `${value} falls back to bludgeoning`);
    }
    assert.equal(await page.evaluate(() => Boolean(window.__improvised) || Boolean(document.querySelector("#equipment-loadout-summary-content img"))), false);

    // 契約那一手：徒手、臨時武器是近戰攻擊，只是不能當契約武器。
    await page.evaluate(state => applyCharacterWithLibrary(state), { ...base, class: "warlock", level: "3", cha: "16", "eldritch-invocation-0-1": true, mainHandPactWeapon: true, mainHand: "徒手" });
    assert.equal(await page.evaluate(() => document.getElementById("mainHand").selectedOptions[0].textContent), "徒手（不能當契約武器）");

    // 副手徒手的裝備摘要和攻擊列一致：不加力量時只寫 1。
    await rows({ offHand: "徒手" });
    assert.match(await page.locator("#equipment-loadout-summary-content").textContent(), /徒手：\s*近戰、1＋力量 鈍擊[\s\S]*徒手：\s*近戰、1 鈍擊/u, "the off-hand summary drops 力量 like the attack row");

    // 角色卡動作頁正打開「徒手」的說明時，改力量或換武器會跟著更新。
    await rows();
    assert.equal(await page.locator("#action-option-grid button").count(), 0, "restoring attacks does not build the hidden reference");
    const beforeActions = await page.evaluate(() => collectStateObject());
    await page.evaluate(() => showTab("actions"));
    assert.deepEqual(await page.evaluate(() => collectStateObject()), beforeActions, "opening the reference leaves saved attack fields intact");
    // 動作頁改版（#197）後，徒手是「攻擊」底下的一段。
    const sheetUnarmedLine = () => page.evaluate(() => document.querySelector('#action-description [data-action-detail="unarmed"] .action-description-copy').textContent.split("\n").pop());
    assert.equal(await sheetUnarmedLine(), "目前（徒手）：命中 +5，傷害 4鈍擊。");
    await page.locator('#action-option-grid [data-action-option-key="attack"]').click();
    const unchanged = await page.locator('#action-description [data-action-detail="unarmed"] .action-description-copy').evaluate(copy => {
      ActionPanel.refreshUnarmedDescription();
      return copy.isConnected;
    });
    assert(unchanged, "recomputing the same attack keeps the existing description");
    const grapple = await page.locator('#action-description [data-action-detail="grapple"]').elementHandle();
    await page.evaluate(() => { const str = document.getElementById("str"); str.value = "18"; str.dispatchEvent(new Event("input", { bubbles: true })); str.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForFunction(() => document.querySelector('#action-description [data-action-detail="unarmed"] .action-description-copy').textContent.endsWith("命中 +6，傷害 5鈍擊。"), null, { timeout: 3000 });
    assert.equal(await grapple.evaluate(section => section.isConnected), true, "new attack values leave unrelated rules intact");
    await page.evaluate(() => showTab("basic"));

    // 荒野形態的進階裝備欄：投擲的臨時武器標「（投擲）」，徒手不列。
    await page.evaluate(async state => {
      await applyCharacterWithLibrary(state);
      TabletopMode.setMode("tabletop");
      TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 2);
      TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, TabletopMode.getDruidContext().token);
      void TabletopDruid.openOperation("shape");
    }, { ...base, class: "druid", level: "2", mainHand: "徒手", offHand: "臨時武器", offHandImprovisedThrown: true });
    const druidAdvanced = page.locator(".app-dialog .druid-advanced");
    await druidAdvanced.waitFor({ state: "attached" });
    assert.deepEqual(await druidAdvanced.evaluate(node => [node.textContent.includes("副手：臨時武器（投擲）"), node.textContent.includes("主手：")]), [true, false],
      "wild shape lists the thrown improvised weapon and skips the empty hand");
    await page.locator(".app-dialog").filter({ has: page.locator(".druid-advanced") }).getByRole("button", { name: "取消", exact: true }).click();
    await page.evaluate(() => TabletopMode.setMode("sheet"));

    // 荒野形態：跑團的「徒手」說明照武器卡用野獸的屬性（德魯伊力量 16，狼力量 14），角色卡仍用角色的力量。
    const wolf = await page.evaluate(async state => {
      await applyCharacterWithLibrary(state);
      TabletopMode.setMode("tabletop");
      const context = () => TabletopMode.getDruidContext();
      TabletopMode.setBuiltInResourceSpent("druid-wild-shape", 0, 2);
      TabletopMode.commitDruidOperation("known", { keys: ["wolf"] }, context().token);
      TabletopMode.commitDruidOperation("shape", { key: "wolf", equipment: { armor: "merge", main: "merge", off: "merge", other: "merge" } }, context().token);
      const line = options => options.find(option => option.key === "unarmed").description.split("\n").pop();
      const result = [line(ActionPanel.getTabletopOptions("basic")), line(ActionPanel.getOptions("basic"))];
      TabletopMode.commitDruidOperation("end", {}, context().token);
      TabletopMode.setMode("sheet");
      return result;
    }, { ...base, class: "druid", level: "2", str: "16", mainHand: "" });
    assert.deepEqual(wolf, ["目前（徒手）：命中 +4，傷害 3鈍擊。", "目前（徒手）：命中 +5，傷害 4鈍擊。"], "wild shape uses the beast's Strength for the tabletop description");
    assert.deepEqual(errors, [], "unarmed strike errors");
  } finally {
    await page.close();
  }
}

const USER_FEAT_ACTION_ID = "user-feat-act0test";

function userFeatFixture(name = "雙持防禦") {
  return { version: 1, feats: [{ id: USER_FEAT_ACTION_ID, name, type: "general",
    effects: [{ name: "格擋", text: "反應：AC +2。" }, { name: "追擊", text: "附贈動作攻擊一次。" }],
    actionSeq: 2, actions: [{ n: 1, mode: "reaction", label: "格擋", level: 4 }, { n: 2, mode: "bonus", label: "猛衝", level: 6 }] }] };
}

async function verifyUserFeatActions(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const read = () => page.evaluate(() => ["reaction", "bonus"].map(mode => ActionPanel.getTabletopOptions(mode)
    .filter(option => option.key.startsWith("user-feat-")).map(option => [option.key, option.label, option.source, option.description])));
  const load = (level, content, extra = {}) => page.evaluate(([level, content, extra]) => applyCharacterWithLibrary({ class: "fighter", level: String(level), race: "human", background: "soldier",
    "feat-choice-fighter-level-4": "user-feat-act0test", __userContent: content, ...extra }), [level, content, extra]);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode);
    const id = USER_FEAT_ACTION_ID;
    await load(4, userFeatFixture());
    assert.deepEqual(await read(), [[[`${id}-a1`, "格擋", "專長", "反應：AC +2。"]], []], "level 4 lists only the level-4 reaction, described by the same-name effect");
    await load(6, userFeatFixture());
    assert.deepEqual(await read(), [[[`${id}-a1`, "格擋", "專長", "反應：AC +2。"]], [[`${id}-a2`, "猛衝", "專長", "格擋：反應：AC +2。\n\n追擊：附贈動作攻擊一次。"]]],
      "a button without a same-name effect shows every effect; level 6 adds the bonus action");
    await page.evaluate(id => TabletopMode.setTabletopActionHidden(`official:reaction:${id}-a1`, true), id);
    await load(6, userFeatFixture("改名防禦"));
    assert.equal((await read())[0][0][0], `${id}-a1`, "renaming the feat keeps the button key");
    assert.equal(await page.evaluate(id => TabletopMode.getTabletopActionPreferences().hiddenKeys.includes(`official:reaction:${id}-a1`), id), true,
      "the hidden preference still names the renamed feat's button");
    await page.evaluate(id => TabletopMode.setTabletopActionHidden(`official:reaction:${id}-a1`, false), id);
    // 刪掉前面的按鈕：後面按鈕的序號（key）與隱藏偏好不變。
    await page.evaluate(id => TabletopMode.setTabletopActionHidden(`official:bonus:${id}-a2`, true), id);
    const withoutFirst = userFeatFixture();
    withoutFirst.feats[0].actions = withoutFirst.feats[0].actions.slice(1);
    await load(6, withoutFirst);
    assert.deepEqual((await read())[1].map(([key, label]) => [key, label]), [[`${id}-a2`, "猛衝"]], "deleting an earlier button keeps the later button's key");
    assert.equal(await page.evaluate(id => TabletopMode.getTabletopActionPreferences().hiddenKeys.includes(`official:bonus:${id}-a2`), id), true,
      "the later button's hidden preference still applies");
    await page.evaluate(id => TabletopMode.setTabletopActionHidden(`official:bonus:${id}-a2`, false), id);
    await load(6, userFeatFixture(), { "feat-choice-fighter-level-4": "" });
    assert.deepEqual(await read(), [[], []], "an unselected custom feat adds no buttons");
    // 作品存在內容庫：換到沒有 __userContent 的角色，選了它就照樣有按鈕；從內容庫刪掉後才沒有。
    await page.evaluate(() => applyCharacterWithLibrary({ class: "fighter", level: "6", race: "human", background: "soldier", "feat-choice-fighter-level-4": "user-feat-act0test" }));
    assert.deepEqual((await read()).map(list => list.map(([key]) => key)), [[`${id}-a1`], [`${id}-a2`]], "switching characters keeps the library's buttons");
    await page.evaluate(async () => { await UserContent.replaceLibrary(undefined); applyStateObject({ class: "fighter", level: "6", race: "human", background: "soldier", "feat-choice-fighter-level-4": "user-feat-act0test" }); });
    assert.deepEqual(await read(), [[], []], "a feat removed from the library drops its buttons");
    assert.equal(await page.evaluate(() => Object.keys(getAllFeatRules()).some(id => id.startsWith("user-"))), false, "nothing custom stays in featRules");
    assert.deepEqual(errors, [], "user feat action errors");
  } finally {
    await page.close();
  }
}

// 自訂專長的資格（屬性 13、重甲、施法、19 級傳奇恩惠）、可重複，以及起源專長出現在種族／自訂背景的選單；選單文字是「名稱(類別)」，收在最後一組「自創專長」。
async function verifyUserFeatEligibility(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await disableClassPrompts(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {}
  });
  page.on("pageerror", error => errors.push(String(error)));
  const feat = (id, name, type, extra = {}) => ({ id: `user-feat-${id}`, name, type, effects: [{ name: "效果", text: `${name}的效果。` }], ...extra });
  const content = { version: 1, feats: [
    feat("origin01", "夜行者", "origin"),
    feat("dexterty", "雙持防禦", "general", { prerequisite: { abilities: ["dex", "str"] } }),
    feat("heavyarm", "鐵壁", "general", { prerequisite: { armor: "heavy" } }),
    feat("casterxx", "法術專注", "general", { prerequisite: { spellcasting: true } }),
    feat("epicboon", "命運之賜", "epic"),
    feat("repeat01", "百鍊", "general", { repeatable: true }),
    feat("style001", "旋風架式", "style")
  ] };
  const base = { race: "human", background: "soldier", str: "10", dex: "10", con: "10", int: "10", wis: "10", cha: "10", "manual-feat-management": false };
  const eligible = (state, featId, key) => page.evaluate(async ([state, featId, key]) => {
    await applyCharacterWithLibrary(state);
    const spec = getFeatChoiceSpecs().find(item => item.key === key);
    return isFeatChoiceEligible(featId, spec);
  }, [{ ...base, __userContent: content, ...state }, featId, key]);
  const menu = id => page.evaluate(id => Array.from(document.getElementById(id)?.options || [], option => [option.value, option.textContent]).filter(([value]) => value.startsWith("user-")), id);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.UserContent && !!window.TabletopMode && !!window.SpellManagement?.getEntries);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); showTab("basic"); });
    // 屬性 13+（任一項）：讀屬性欄的原值。
    assert.equal(await eligible({ class: "fighter", level: "4" }, "user-feat-dexterty", "fighter-level-4"), false, "dex/str 10 fails a 13+ prerequisite");
    assert.equal(await eligible({ class: "fighter", level: "4", str: "13" }, "user-feat-dexterty", "fighter-level-4"), true, "either listed ability at 13 qualifies");
    // 重甲訓練、施法能力。
    assert.equal(await eligible({ class: "wizard", level: "4" }, "user-feat-heavyarm", "wizard-level-4"), false, "a wizard lacks heavy armor training");
    assert.equal(await eligible({ class: "fighter", level: "4" }, "user-feat-heavyarm", "fighter-level-4"), true, "a fighter has heavy armor training");
    // 護甲訓練（輕甲／中甲／重甲／盾牌）：讀職業的護甲訓練與生效中選項的 grants.armor（getArmorTrainingProficiencies）。
    const armorTypes = ["light", "medium", "heavy", "shield"];
    const armorContent = { version: 1, feats: armorTypes.map(armor => feat(`armor${armor.slice(0, 3)}`, `${armor}訓練`, "general", { prerequisite: { armor } })) };
    const armorEligibility = state => page.evaluate(async ([state, content, base]) => {
      await applyCharacterWithLibrary({ ...base, level: "4", __userContent: content, ...state });
      const spec = getFeatChoiceSpecs().find(item => item.type === "level");
      return ["light", "medium", "heavy", "shield"].map(armor => isFeatChoiceEligible(`user-feat-armor${armor.slice(0, 3)}`, spec));
    }, [state, armorContent, base]);
    for (const [state, expected] of [
      [{ class: "wizard" }, [false, false, false, false]],
      [{ class: "bard" }, [true, false, false, false]],
      [{ class: "druid" }, [true, false, false, true]],
      [{ class: "druid", "druid-sentinel": true }, [true, true, false, true]],
      [{ class: "barbarian" }, [true, true, false, true]],
      [{ class: "cleric" }, [true, true, false, true]],
      [{ class: "cleric", "cleric-guardian": true }, [true, true, true, true]],
      [{ class: "fighter" }, [true, true, true, true]]
    ]) assert.deepEqual(await armorEligibility(state), expected, `armor training prerequisites for ${JSON.stringify(state)}`);
    // 內建專長的 heavyArmor 改用同一個判斷：每個職業（牧師含守護者）結果和原本寫死的「戰士、聖騎士、守護者牧師」相同。
    const heavyArmorMismatches = await page.evaluate(base => Object.keys(classRules).flatMap(cls => [false, true].flatMap(guardian => {
      applyStateObject({ ...base, class: cls, level: "4", "cleric-guardian": guardian });
      const spec = getFeatChoiceSpecs().find(item => item.type === "level");
      const before = ["fighter", "paladin"].includes(cls) || (cls === "cleric" && guardian);
      return isFeatChoiceEligible("重甲減傷", spec) === before ? [] : [`${cls}${guardian ? "+guardian" : ""}`];
    })), base);
    assert.deepEqual(heavyArmorMismatches, [], "the built-in heavy armor prerequisite keeps its result for every class");
    // 具有戰鬥風格：讀目前生效的職業能力（feat: style，或勾選中帶 featChoice 的選項），聖騎士與遊俠要勾戰鬥風格選項才算。
    const styleContent = { version: 1, feats: [feat("fstyle01", "架式大師", "general", { prerequisite: { fightingStyle: true } })] };
    const styleEligible = state => page.evaluate(async ([state, content, base]) => {
      // applyStateObject 只改有寫的欄位：每個案例都明寫戰鬥風格相關選項。
      await applyCharacterWithLibrary({ ...base, level: "4", __userContent: content, "paladin-fighting-style": false, "paladin-blessed-warrior": false,
        "ranger-fighting-style": false, "ranger-druidic-warrior": false, ...state });
      return isFeatChoiceEligible("user-feat-fstyle01", getFeatChoiceSpecs().find(item => item.type === "level"));
    }, [state, styleContent, base]);
    for (const [state, expected] of [
      [{ class: "fighter" }, true],
      [{ class: "wizard" }, false],
      [{ class: "paladin" }, false],
      [{ class: "paladin", "paladin-fighting-style": true }, true],
      [{ class: "paladin", "paladin-blessed-warrior": true }, false],
      [{ class: "ranger" }, false],
      [{ class: "ranger", "ranger-fighting-style": true }, true]
    ]) assert.equal(await styleEligible(state), expected, `fighting style prerequisite for ${JSON.stringify(state)}`);
    assert.equal(await eligible({ class: "fighter", level: "4" }, "user-feat-casterxx", "fighter-level-4"), false, "a fighter cannot cast spells");
    assert.equal(await eligible({ class: "wizard", level: "4" }, "user-feat-casterxx", "wizard-level-4"), true, "a wizard can cast spells");
    // 類別：起源專長放在種族的起源專長；戰鬥風格不放在等級專長。
    assert.equal(await eligible({ class: "fighter", level: "4" }, "user-feat-origin01", "human-origin"), true, "a custom origin feat fits the human origin slot");
    assert.equal(await eligible({ class: "fighter", level: "4" }, "user-feat-style001", "fighter-level-4"), false, "a style feat never fits a level feat slot");
    // 傳奇恩惠：自動管理在 19 級才列出，自行管理不看等級。
    await page.evaluate(([base, content]) => applyCharacterWithLibrary({ ...base, class: "fighter", level: "18", __userContent: content }), [base, content]);
    assert.equal((await menu("feat-choice-fighter-level-16")).some(([value]) => value === "user-feat-epicboon"), false, "a custom epic boon is not listed below level 19");
    await page.evaluate(([base, content]) => applyCharacterWithLibrary({ ...base, class: "fighter", level: "19", __userContent: content }), [base, content]);
    assert.deepEqual(await menu("feat-choice-fighter-level-19"), [
      ["user-feat-origin01", "夜行者(起源)"], ["user-feat-dexterty", "雙持防禦(通用)"], ["user-feat-heavyarm", "鐵壁(通用)"], ["user-feat-casterxx", "法術專注(通用)"],
      ["user-feat-epicboon", "命運之賜(傳奇恩惠)"], ["user-feat-repeat01", "百鍊(通用)"]
    ], "level 19 lists every custom feat except the style feat (origin feats included, like built-ins), labelled 名稱(類別)");
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("#feat-choice-fighter-level-19 optgroup"), group => [group.label, group.children.length,
      Array.from(group.children).every(option => option.value.startsWith("user-")), group === group.parentElement.lastElementChild])),
    [["自創專長", 6, true, true]], "custom feats sit in the last 自創專長 group");
    assert.equal(await page.evaluate(() => {
      const values = Array.from(document.getElementById("feat-choice-fighter-level-19").options, option => option.value).filter(Boolean);
      return values.findIndex(value => value.startsWith("user-")) === values.length - 6;
    }), true, "custom feats come after every built-in feat");
    assert.deepEqual(await menu("feat-choice-fighting-style-fighter"), [["user-feat-style001", "旋風架式(戰鬥風格)"]], "custom style feats join the fighting style menu");
    assert.deepEqual(await menu("feat-choice-human-origin"), [["user-feat-origin01", "夜行者(起源)"]], "custom origin feats join the human origin menu");
    await page.evaluate(([base, content]) => applyCharacterWithLibrary({ ...base, class: "fighter", level: "4",
      __userContent: content, "manual-feat-management": true, __managedFeatRows: [{ type: "epic" }] }), [base, content]);
    assert.deepEqual(await menu("feat-0"), [["user-feat-epicboon", "命運之賜"]], "manual mode offers custom epic boons at level 4");
    // 可重複：不可重複的專長選兩次會警示，可重複的不會。
    const duplicates = picks => page.evaluate(async ([base, content, picks]) => {
      await applyCharacterWithLibrary({ ...base, class: "fighter", level: "8", __userContent: content, "feat-choice-fighter-level-4": picks[0], "feat-choice-fighter-level-6": picks[1] });
      return getFeatUsageEntries().filter(entry => entry.value && !entry.usable).map(entry => [entry.value, entry.unusableReasons.duplicate]);
    }, [base, content, picks]);
    assert.deepEqual(await duplicates(["user-feat-heavyarm", "user-feat-heavyarm"]), [["user-feat-heavyarm", true]], "a non-repeatable custom feat taken twice is a duplicate");
    assert.deepEqual(await duplicates(["user-feat-repeat01", "user-feat-repeat01"]), [], "a repeatable custom feat can be taken twice");
    // 已有某專長（排在這一格前面、而且可用的才算）、軍用武器熟練（全部軍用武器；盜賊那種部分的不算，前面的專長給的算）；警示寫出沒達到哪幾項。
    const refContent = { version: 1, feats: [
      feat("origin01", "夜行者", "origin"),
      feat("chain001", "鎖鏈專家", "general", { prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: "擒抱者" }, { kind: "martialWeapons" }] } }),
      feat("eitherxx", "二擇一", "general", { prerequisite: { mode: "any", conditions: [{ kind: "feat", feat: "擒抱者" }, { kind: "martialWeapons" }] } }),
      feat("refuser1", "夜巡", "general", { prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: "user-feat-origin01" }] } }),
      feat("refgone1", "遺緒", "general", { prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: "user-feat-gone0000" }] } }),
      feat("martonly", "軍械通", "general", { prerequisite: { mode: "all", conditions: [{ kind: "martialWeapons" }] } }),
      feat("martgive", "兵器訓練", "general", { grants: { weapons: { categories: ["martial"] } } })
    ] };
    const usage = state => page.evaluate(async ([base, content, state]) => {
      await applyCharacterWithLibrary({ ...base, str: "13", __userContent: content, ...state });
      return getFeatUsageEntries().filter(entry => entry.value).map(entry => [entry.value, entry.usable, entry.usable ? "" : getFeatUnusableMessage(entry)]);
    }, [base, refContent, state]);
    const unusable = async state => (await usage(state)).filter(([, usable]) => !usable).map(([value, , message]) => [value, message]);
    assert.deepEqual(await unusable({ class: "fighter", level: "8", "feat-choice-fighter-level-4": "擒抱者", "feat-choice-fighter-level-6": "user-feat-chain001" }), [],
      "a feat taken in an earlier row and a fighter's martial weapons meet both conditions");
    assert.deepEqual(await unusable({ class: "fighter", level: "8", "feat-choice-fighter-level-4": "user-feat-chain001", "feat-choice-fighter-level-6": "擒抱者" }),
      [["user-feat-chain001", "角色未達專長使用條件：專長「擒抱者」要在這一格之前取得。"]], "a feat taken in a later row does not count");
    assert.deepEqual(await unusable({ class: "wizard", level: "8", "feat-choice-wizard-level-4": "擒抱者", "feat-choice-wizard-level-8": "user-feat-chain001" }),
      [["user-feat-chain001", "角色未達專長使用條件：沒有軍用武器熟練。"]], "a wizard lacks martial weapons");
    assert.deepEqual(await unusable({ class: "rogue", level: "8", "feat-choice-rogue-level-4": "擒抱者", "feat-choice-rogue-level-8": "user-feat-chain001" }),
      [["user-feat-chain001", "角色未達專長使用條件：沒有軍用武器熟練。"]], "a rogue's partial martial proficiency does not count");
    assert.deepEqual(await unusable({ class: "wizard", level: "8", "feat-choice-wizard-level-4": "user-feat-martgive", "feat-choice-wizard-level-8": "user-feat-martonly" }), [],
      "martial weapons granted by an earlier feat count");
    assert.deepEqual(await unusable({ class: "wizard", level: "8", "feat-choice-wizard-level-4": "user-feat-martonly", "feat-choice-wizard-level-8": "user-feat-martgive" }),
      [["user-feat-martonly", "角色未達專長使用條件：沒有軍用武器熟練。"]], "martial weapons granted by a later feat do not count");
    assert.deepEqual(await unusable({ class: "fighter", level: "4", "feat-choice-human-origin": "user-feat-origin01", "feat-choice-fighter-level-4": "user-feat-refuser1" }), [],
      "a custom origin feat from the human origin row counts for a later row");
    assert.deepEqual(await unusable({ class: "wizard", level: "4", "feat-choice-wizard-level-4": "user-feat-eitherxx" }),
      [["user-feat-eitherxx", "角色未達專長使用條件：以下任一項都沒有達到——還沒有專長「擒抱者」；沒有軍用武器熟練。"]], "an any-mode prerequisite lists every unmet condition");
    assert.deepEqual(await unusable({ class: "fighter", level: "4", "feat-choice-wizard-level-4": "", "feat-choice-fighter-level-4": "user-feat-eitherxx" }), [],
      "any-mode passes with one condition met");
    assert.deepEqual(await unusable({ class: "fighter", level: "4", "feat-choice-fighter-level-4": "user-feat-refgone1" }),
      [["user-feat-refgone1", "角色未達專長使用條件：先決條件的自創專長已經刪除。"]], "a deleted feat reference never qualifies");
    assert.match(await page.evaluate(() => getFeatText("user-feat-refgone1").html), /具專長「找不到的自創專長」/u, "the subtitle names the missing feat");
    assert.match(await page.evaluate(() => getFeatText("user-feat-chain001").html), /4 級以上；具專長「擒抱者」 且 具軍用武器熟練/u, "the subtitle lists both new conditions");
    await page.evaluate(([base, content]) => applyCharacterWithLibrary({ ...base, str: "13", class: "wizard", level: "8", __userContent: content,
      "feat-choice-wizard-level-4": "擒抱者", "feat-choice-wizard-level-8": "user-feat-chain001" }), [base, refContent]);
    assert.ok((await page.locator(".feat-eligibility-warning").allTextContents()).includes("角色未達專長使用條件：沒有軍用武器熟練。"), "the sheet warning spells out the unmet condition");
    assert.equal(await page.evaluate(() => getFeatUnusableMessage(getFeatUsageEntries().find(entry => entry.value === "user-feat-chain001"), { brief: true })),
      "角色未達專長使用條件", "the PDF reminder keeps one sentence");
    // 警示裡的自訂專長名稱只當文字：名稱含 HTML 不會變成元素（兩個警示位置都看）。
    const xssContent = { version: 1, feats: [feat("xssimg01", "<img src=x>", "general"),
      feat("xssbold1", "<b>粗體</b>", "general", { prerequisite: { mode: "all", conditions: [{ kind: "feat", feat: "user-feat-xssimg01" }] } })] };
    const xssWarnings = await page.evaluate(async ([base, content]) => {
      await applyCharacterWithLibrary({ ...base, str: "13", class: "fighter", level: "8", __userContent: content,
        "feat-choice-fighter-level-4": "user-feat-xssbold1", "feat-choice-fighter-level-6": "user-feat-xssimg01" });
      return { warnings: Array.from(document.querySelectorAll("#feats-area .feat-eligibility-warning"), node => [node.id, node.textContent, node.children.length]),
        injected: document.querySelectorAll("#feats-area .feat-eligibility-warning img, #feats-area .feat-eligibility-warning b").length };
    }, [base, xssContent]);
    assert.equal(xssWarnings.injected, 0, "feat names in the prerequisite warning never become elements");
    assert.ok(xssWarnings.warnings.some(([id, text, children]) => id === "derived-feat-fighter-level-4-desc-warning"
      && text === "角色未達專長使用條件：專長「<img src=x>」要在這一格之前取得。" && children === 0), `the description warning shows the name as text: ${JSON.stringify(xssWarnings.warnings)}`);
    // 自行管理：分類選單的自訂專長顯示名稱，不顯示 ID。
    await page.evaluate(([base, content]) => applyCharacterWithLibrary({ ...base, class: "fighter", level: "4", __userContent: content, "manual-feat-management": true,
      __managedFeatRows: [{ type: "origin", value: "user-feat-origin01" }] }), [base, content]);
    assert.deepEqual(await menu("feat-0"), [["user-feat-origin01", "夜行者"]], "manual rows show only the custom feat name");
    assert.equal(await page.locator('#feat-0 optgroup').getAttribute("label"), "自創專長", "manual rows group custom feats last");
    assert.equal(await page.locator("#feat-0-desc .feat-desc-title").textContent(), "夜行者");
    // 自創背景（第 8 步）：起源專長清單也列出自訂起源專長（最後一組「自創專長」），背景說明顯示名稱。
    await page.evaluate(([base, content]) => applyCharacterWithLibrary({ ...base, class: "fighter", level: "4", background: "user-bg-nightwat",
      __userContent: { ...content, backgrounds: [{ id: "user-bg-nightwat", name: "夜巡人", abilities: ["str", "dex", "con"], feat: { id: "user-feat-origin01" },
        skills: ["運動", "隱匿"], tool: { fixed: "里拉琴" }, equipmentA: "長棍" }] } }), [base, content]);
    assert.equal(await page.evaluate(() => getBackgroundRules("user-bg-nightwat")?.feat.id), "user-feat-origin01", "a custom background keeps its custom origin feat");
    assert.match(await page.locator("#backgroundFeatures").textContent(), /專長：夜行者/u, "the background panel names the custom feat");
    await page.evaluate(() => { void UserContent.openBackgroundEditor("user-bg-nightwat"); });
    assert.deepEqual(await page.locator("#ub-feat option").evaluateAll(options => options.filter(option => option.value.startsWith("user-"))
      .map(option => [option.textContent, option.parentElement.label])), [["夜行者(起源)", "自創專長"]], "the custom background origin feat list includes custom origin feats");
    await page.locator('.app-dialog[data-variant="user-background-editor"] .app-dialog__button--secondary').click();
    assert.deepEqual(errors, [], "user feat eligibility errors");
  } finally {
    await page.close();
  }
}

// 給予與選擇的共用底層（user-content.js 的 normalizeChoices／normalizeGrants／resolveGrants／summarizeGrants，純函式）：
// Node 直接載入檢查。形狀對齊內容檔職業選項的 grants，之後的子職能力、種族特質沿用；不認得的鍵原樣保存。
function verifyUserGrantShapes() {
  const skills = { 運動: "str", 體操: "dex", 隱匿: "dex", 奧祕: "int", 察覺: "wis", 欺瞞: "cha" };
  const damageTypes = ["acid", "cold", "fire", "lightning", "thunder"];
  const context = { window: { getFeatTypes: () => ["origin", "general", "style", "epic"], CharacterSkillAbilities: skills,
    CharacterRollModeTargets: ["先攻", ...Object.keys(skills), "力量豁免", "敏捷豁免", "體質豁免", "智力豁免", "感知豁免", "魅力豁免", "死亡豁免", "專注", "力量檢定"],
    getDamageTypes: () => damageTypes, getDamageTypeLabel: id => ({ acid: "強酸", cold: "冷凍", fire: "火焰", lightning: "閃電", thunder: "雷鳴" })[id] || "",
    getGrantLanguageOptions: () => [{ value: "dwarvish", label: "矮人語" }, { value: "elvish", label: "精靈語" }, { value: "abyssal", label: "深淵語" }],
    DND_CONDITIONS: [{ key: "charmed", zh: "魅惑" }, { key: "frightened", zh: "恐慌" }, { key: "poisoned", zh: "中毒" }] }, console };
  vm.createContext(context);
  loadUserContent(context);
  const { normalizeChoices, normalizeGrants, resolveGrants, summarizeGrants, cleanPicks, fillGrantNames, grantItemText } = context.window.UserContent;
  const plain = value => JSON.parse(JSON.stringify(value));
  // 選擇：只存資料，種類是傷害類型、職業、職業法術、自訂清單；屬性、技能不再是選擇種類。
  assert.deepEqual(plain(normalizeChoices([{ id: "gelem", label: "元素", kind: "damage", count: 2, from: ["fire", "acid", "cold"], note: "x" },
    { id: "gclas", label: "職業", kind: "class", count: 1, from: ["wizard", "private-class"] },
    { id: "gspel", label: "法術", kind: "classSpell", count: 2, spellClass: "wizard", spellLevel: 0 }])),
  [{ id: "gelem", label: "元素", kind: "damage", count: 2, from: ["acid", "cold", "fire"], note: "x" },
    { id: "gclas", label: "職業", kind: "class", count: 1, from: ["wizard", "private-class"] },
    { id: "gspel", label: "法術", kind: "classSpell", count: 2, spellClass: "wizard", spellLevel: 0 }], "choices keep a fixed order and unknown keys");
  const group = (extra = {}) => ({ id: "gaaaa", label: "風格", kind: "list", count: 1, items: ["迅捷", "沉穩"], ...extra });
  for (const [label, value] of [
    ["four groups", ["gaaaa", "gbbbb", "gcccc", "gdddd"].map((id, index) => group({ id, label: `組${index}` }))],
    ["no groups", []], ["the same id twice", [group(), group({ label: "別名" })]], ["the same label twice", [group(), group({ id: "gbbbb" })]],
    ["a bad id", [group({ id: "choice" })]], ["an ability group", [{ id: "gaaaa", label: "屬性", kind: "ability", count: 1 }]],
    ["a skill group", [{ id: "gaaaa", label: "技能", kind: "skill", count: 1 }]], ["a count over the list", [group({ count: 3 })]],
    ["count zero", [group({ count: 0 })]], ["a label that is a text name", [group({ label: "豁免" })]], ["a label with braces", [group({ label: "{風格}" })]],
    ["a list with one item", [group({ items: ["一"] })]], ["a duplicate item", [group({ items: ["一", "一"] })]], ["from on a list", [group({ from: ["迅捷"] })]],
    ["a spell level 10", [{ id: "gaaaa", label: "法術", kind: "classSpell", count: 1, spellClass: "wizard", spellLevel: 10 }]],
    ["a dangerous key", [JSON.parse('{"id":"gaaaa","label":"風格","kind":"list","count":1,"items":["一","二"],"__proto__":{"x":1}}')]]
  ]) assert.equal(normalizeChoices(value), null, `${label} is rejected`);

  // 給予：每一項是固定的清單，或 { choose, from? }（玩家選／技能頁勾），依固定順序；不認得的鍵原樣保存。
  assert.deepEqual(plain(normalizeGrants({ armor: ["shield", "light"], weapons: { categories: ["martial"] }, saves: ["cha", "str"], weaponMastery: 2, tools: 1, unarmed: { die: 6 } })),
    { saves: ["str", "cha"], armor: ["light", "shield"], weapons: { categories: ["martial"] }, weaponMastery: 2, tools: 1, unarmed: { die: 6 } },
    "fixed grants are sorted into a fixed order and unknown keys are kept");
  assert.deepEqual(plain(normalizeGrants({ abilityIncrease: { choose: 1, from: ["wis", "int"] }, saves: { choose: 1, from: ["wis", "int"], note: 1 },
    skills: { choose: 2, from: ["察覺", "隱匿"], expertiseIfProficient: true }, expertise: { choose: 1 }, resistances: { choose: 1, from: ["fire", "acid"] },
    advantage: ["敏捷豁免", "先攻", "隱匿"] })),
  { abilityIncrease: { choose: 1, from: ["int", "wis"] }, saves: { choose: 1, from: ["int", "wis"], note: 1 },
    skills: { choose: 2, from: ["隱匿", "察覺"], expertiseIfProficient: true }, expertise: { choose: 1 }, resistances: { choose: 1, from: ["acid", "fire"] },
    advantage: ["先攻", "隱匿", "敏捷豁免"] }, "chosen grants keep choose, from and the flag");
  for (const [label, value] of [
    ["saves from a choice (old format)", { saves: "choice" }], ["an empty grant", {}], ["an unknown armor", { armor: ["plate"] }],
    ["a duplicate armor", { armor: ["light", "light"] }], ["an exotic weapon category", { weapons: { categories: ["exotic"] } }], ["zero tools", { tools: 0 }],
    ["seven masteries", { weaponMastery: 7 }], ["a dangerous key", JSON.parse('{"tools":1,"__proto__":{"x":1}}')], ["a weapon list", { weapons: ["martial"] }],
    ["an unknown advantage", { advantage: ["攻擊"] }], ["an unknown resistance", { resistances: ["radiant"] }], ["a skill count (old format)", { skills: 2 }],
    ["choose over from", { saves: { choose: 2, from: ["str"] } }], ["choose zero", { resistances: { choose: 0 } }], ["a fixed ability increase", { abilityIncrease: ["str"] }],
    ["a false flag", { skills: { choose: 1, expertiseIfProficient: false } }],
    ["old choice links", { fromChoices: { saves: ["gaaaa"] }, saves: "x" }], ["an empty fixed list", { advantage: [] }],
    ["neither fixed nor chosen", { saves: {} }], ["fixed and chosen skills", { skills: { fixed: ["隱匿"], choose: 1 } }],
    ["fixed and chosen expertise", { expertise: { fixed: ["隱匿"], choose: 1 } }], ["a choice range with a fixed value", { saves: { fixed: ["con"], choose: 1, from: ["con", "wis"] } }],
    ["choose over the range left by fixed", { resistances: { fixed: ["acid", "cold", "fire", "lightning"], choose: 2 } }]
  ]) assert.equal(normalizeGrants(value), null, `${label} is rejected`);
  // 豁免、抗性、優勢：一行裡可以同時有固定與玩家選；只有固定時存成清單。
  assert.deepEqual(plain(normalizeGrants({ saves: { choose: 1, fixed: ["con"] }, resistances: { fixed: ["fire", "acid"] }, advantage: { fixed: ["先攻"], choose: 1, from: ["隱匿", "察覺"] } })),
    { saves: { fixed: ["con"], choose: 1 }, resistances: ["acid", "fire"], advantage: { fixed: ["先攻"], choose: 1, from: ["隱匿", "察覺"] } },
    "fixed and chosen parts share one row; fixed alone becomes a list");
  const mixedGrants = { saves: { fixed: ["con"], choose: 1, from: ["int", "wis"] } };
  assert.deepEqual([plain(resolveGrants(mixedGrants, { saves: ["con", "wis"] })), plain(resolveGrants(mixedGrants, {}))], [{ saves: ["con", "wis"] }, { saves: ["con"] }],
    "the fixed part is always given and the pick adds to it; a fixed value is not a pick");
  // 編輯視窗的摘要寫出可選範圍；角色卡（compact）只寫固定的加上選好的，還沒選的寫「另外選 N 項」。
  const card = { compact: true };
  assert.deepEqual([grantItemText("saves", mixedGrants), grantItemText("saves", mixedGrants, [], card), grantItemText("saves", mixedGrants, [{ saves: ["wis"] }], card),
    grantItemText("resistances", { resistances: { choose: 2 } }, [{ resistances: ["fire"] }], card), grantItemText("resistances", { resistances: { choose: 1 } }, [], card),
    fillGrantNames("{豁免}", mixedGrants), fillGrantNames("{豁免}", mixedGrants, [{ saves: ["wis"] }])],
  ["豁免熟練：體質，另外智力或感知擇一", "豁免熟練：體質，另外選 1 項", "豁免熟練：體質、感知", "傷害抗性：火焰，另外選 1 項", "傷害抗性：選 1 項",
    "體質、［豁免］", "體質、感知"], "texts write both parts");
  // 屬性+1 的上限照專長類別：傳奇恩惠 30。
  assert.equal(grantItemText("abilityIncrease", { abilityIncrease: { choose: 1 } }, [], { abilityMax: 30 }), "屬性+1：任選一項（最高 30）");

  // 一格選的值：只留可選、不重複的，最多 choose 個；玩家選的豁免、抗性、優勢換成選的值，沒選時那一項不給。
  const grants = { saves: { choose: 1, from: ["int", "wis", "cha"] }, resistances: { choose: 2, from: ["acid", "cold", "fire"] }, advantage: ["先攻"],
    skills: { choose: 2 }, expertise: ["察覺"] };
  const picks = { saves: ["str", "wis", "cha"], resistances: ["fire", "fire", "thunder", "cold", "acid"], advantage: ["隱匿"] };
  assert.deepEqual(plain(cleanPicks(grants, picks)), { saves: ["wis"], resistances: ["fire", "cold"] }, "picks drop values outside the range, duplicates and extras");
  assert.deepEqual(plain(resolveGrants(grants, picks)), { saves: ["wis"], resistances: ["cold", "fire"], advantage: ["先攻"], skills: { choose: 2 }, expertise: ["察覺"] },
    "a row's picks resolve into the grants");
  assert.deepEqual(plain(resolveGrants(grants, {})), { advantage: ["先攻"], skills: { choose: 2 }, expertise: ["察覺"] }, "nothing picked gives only the fixed grants");
  const summary = plain(summarizeGrants([
    { effects: { armor: ["heavy"], saves: ["con"], weaponMastery: 1, skills: ["隱匿"], resistances: ["fire"], advantage: ["先攻"] } },
    { effects: { armor: ["light", "heavy"], weapons: { categories: ["martial"] }, weaponMastery: 2, expertise: ["察覺"], resistances: ["acid", "fire"],
      skills: { choose: 1, from: ["運動", "體操"], expertiseIfProficient: true } } }
  ]));
  assert.deepEqual(summary, { armor: ["light", "heavy"], armorItems: [], weaponCategories: ["martial"], weaponItems: [], weaponWithProperty: [], saves: ["con"], advantage: ["先攻"], resistances: ["acid", "fire"],
    skills: ["隱匿"], expertise: ["察覺"], expertiseSkills: ["運動", "體操", "察覺"], weaponMastery: 3, tools: 0, improvisedWeapons: false, unarmedStrike: null },
  "several sources merge: lists are unions, slot counts add up, expertise opens for the fixed and either-or skills");
  assert.deepEqual(plain(summarizeGrants([])), { armor: [], armorItems: [], weaponCategories: [], weaponItems: [], weaponWithProperty: [], saves: [], advantage: [], resistances: [], skills: [], expertise: [], expertiseSkills: [],
    weaponMastery: 0, tools: 0, improvisedWeapons: false, unarmedStrike: null });
  // 說明的 {豁免}、{抗性}、{優勢}：固定的或選的值用頓號連接（多格合在一起），沒選時「［豁免］」；沒有這一項時照原文。
  assert.equal(fillGrantNames("{豁免}豁免；{抗性}抗性；{優勢}；{熟練}；{屬性}", { saves: { choose: 1 }, resistances: { choose: 1 }, advantage: ["先攻", "隱匿"] },
    [{ resistances: ["fire"] }, { resistances: ["cold"] }]), "［豁免］豁免；火焰、冷凍抗性；先攻、隱匿；{熟練}；{屬性}");
  // 角色卡「給予：」與編輯視窗摘要的文字。
  assert.deepEqual([grantItemText("abilityIncrease", { abilityIncrease: { choose: 1, from: ["int", "wis"] } }),
    grantItemText("abilityIncrease", { abilityIncrease: { choose: 2 } }),
    grantItemText("saves", { saves: { choose: 1, from: ["int", "wis", "cha"] } }), grantItemText("saves", { saves: { choose: 1 } }, [{ saves: ["wis"] }], { compact: true }),
    grantItemText("skills", { skills: { choose: 1, from: ["隱匿", "察覺"], expertiseIfProficient: true } }), grantItemText("expertise", { expertise: ["隱匿"] }),
    grantItemText("weapons", { weapons: { categories: ["martial"] }, improvisedWeapons: true, weaponMastery: 1 }), grantItemText("tools", { tools: 2 })],
  ["屬性+1：智力或感知擇一（最高 20）", "屬性+1：任選二項（各 +1，最高 20）", "豁免熟練：智力、感知、魅力擇一", "豁免熟練：感知",
    "技能熟練：隱匿或察覺擇一（技能頁勾；已熟練改專精）", "技能專精：隱匿（技能頁勾）", "武器：軍用武器、臨時武器、精通 1 種", "工具熟練：任選二項（自己填）"]);
  // 臨時武器熟練與徒手打擊傷害骰：骰子只能 1d4～1d12，兩種骰各取最大。舊寫法 improvisedWeapons: true 讀進來時併進 weapons.categories（規劃 20.2）。
  assert.deepEqual(plain(normalizeGrants({ improvisedWeapons: true, unarmedStrike: { freeHandsDice: "1d8", dice: "1d4", note: "x" } })),
    { weapons: { categories: ["improvised"] }, unarmedStrike: { dice: "1d4", freeHandsDice: "1d8", note: "x" } }, "unarmed dice are kept with unknown keys; old improvised proficiency folds into the categories");
  for (const [label, value] of [["false improvised", { improvisedWeapons: false }], ["an empty unarmed strike", { unarmedStrike: {} }],
    ["a 1d7 unarmed die", { unarmedStrike: { dice: "1d7" } }], ["two dice", { unarmedStrike: { dice: "2d4" } }], ["an unarmed number", { unarmedStrike: 6 }]]) {
    assert.equal(normalizeGrants(value), null, `${label} is rejected`);
  }
  assert.deepEqual(plain(summarizeGrants([{ effects: { unarmedStrike: { dice: "1d6" } } }, { effects: { improvisedWeapons: true, unarmedStrike: { dice: "1d4", freeHandsDice: "1d10" } } }])).unarmedStrike,
    { dice: "1d6", freeHandsDice: "1d10" }, "each unarmed die takes the largest source");
  // 武器熟練三種寫法與護甲的特殊、指定護甲（規劃 20.2、21.1）：分類（含臨時、特殊）、指定武器（內建品名或 user-item- 作品 ID）、
  // 有某些屬性的某分類武器（屬性符合任一即可），依固定順序；徒手打擊可以只改類型或屬性（21.7）。不合格的整份拒絕。
  assert.deepEqual(plain(normalizeGrants({ armor: ["special", "light"], armorItems: ["user-item-efgh5678"],
    weapons: { categories: ["special", "simple"], items: ["鏈條（武器）", "user-item-abcd1234"], withProperty: [{ categories: ["martial", "simple"], properties: ["light", "finesse"] }] },
    unarmedStrike: { type: "slashing", ability: "strOrDex" } })),
  { armor: ["light", "special"], armorItems: ["user-item-efgh5678"], unarmedStrike: { type: "slashing", ability: "strOrDex" },
    weapons: { categories: ["simple", "special"], items: ["鏈條（武器）", "user-item-abcd1234"], withProperty: [{ categories: ["simple", "martial"], properties: ["finesse", "light"] }] } },
  "the three weapon forms, special armor and a type-only unarmed strike are kept in order");
  for (const [label, value] of [["an unknown category", { weapons: { categories: ["exotic"] } }], ["empty weapons", { weapons: {} }],
    ["a property group without properties", { weapons: { withProperty: [{ categories: ["martial"], properties: [] }] } }],
    ["a special property group", { weapons: { withProperty: [{ categories: ["special"], properties: ["light"] }] } }],
    ["five property groups", { weapons: { withProperty: Array.from({ length: 5 }, () => ({ categories: ["martial"], properties: ["light"] })) } }],
    ["a bad item id", { weapons: { items: ["user-item-x"] } }], ["duplicate items", { weapons: { items: ["長劍", "長劍"] } }],
    ["an unknown armor", { armor: ["exotic"] }], ["a fire unarmed strike", { unarmedStrike: { type: "fire" } }], ["a Wis unarmed strike", { unarmedStrike: { ability: "wis" } }]]) {
    assert.equal(normalizeGrants(value), null, `${label} is rejected`);
  }
  assert.deepEqual([grantItemText("weapons", { weapons: { categories: ["simple", "special"], items: ["鏈條（武器）"], withProperty: [{ categories: ["martial"], properties: ["finesse", "light"] }] }, weaponMastery: 1 }),
    grantItemText("armor", { armor: ["medium", "special"] }), grantItemText("unarmedStrike", { unarmedStrike: { dice: "1d6", type: "slashing", ability: "dex" } }),
    grantItemText("unarmedStrike", { unarmedStrike: { type: "piercing" } })],
  ["武器：簡易武器、特殊武器、鏈條（武器）、軍用武器中有靈巧或輕型的、精通 1 種", "護甲：中甲、特殊護甲", "徒手傷害：1d6 揮砍，敏捷", "徒手傷害：不改骰子，穿刺"]);
  assert.deepEqual(plain(summarizeGrants([{ effects: { weapons: { categories: ["improvised"], items: ["長劍"], withProperty: [{ categories: ["martial"], properties: ["light"] }] }, armorItems: ["user-item-efgh5678"] } },
    { effects: { weapons: { items: ["長劍", "鏈條（武器）"] }, armor: ["special"] } }])), { armor: ["special"], armorItems: ["user-item-efgh5678"], weaponCategories: ["improvised"],
    weaponItems: ["長劍", "鏈條（武器）"], weaponWithProperty: [{ categories: ["martial"], properties: ["light"] }], saves: [], advantage: [], resistances: [], skills: [], expertise: [],
    expertiseSkills: [], weaponMastery: 0, tools: 0, improvisedWeapons: true, unarmedStrike: null }, "weapon items and property groups merge; improvised comes from the category");

  // A 層新給予（3b）：語言（固定＋玩家選，存語言代號）、傷害免疫、狀態免疫、檢定劣勢（只有固定）、黑暗視覺、移動、死亡豁免最低值；
  // 優勢目標多了死亡豁免、專注、屬性檢定。形狀對齊魔法物品的 hint／effects，依固定順序，不認得的鍵（含 movement 裡的）原樣保存。
  assert.deepEqual(plain(normalizeGrants({ deathSaveMinimum: 10, movement: { fly: 30, hover: true, swim: "speed", minimum: 35, note: 1 }, darkvision: 60,
    disadvantage: ["隱匿"], conditionImmunities: ["poisoned", "charmed"], immunities: ["fire"], advantage: ["力量檢定", "死亡豁免", "專注"],
    languages: { fixed: ["elvish"], choose: 1, from: ["abyssal", "dwarvish"] } })),
  { languages: { fixed: ["elvish"], choose: 1, from: ["dwarvish", "abyssal"] }, advantage: ["死亡豁免", "專注", "力量檢定"], immunities: ["fire"],
    conditionImmunities: ["charmed", "poisoned"], disadvantage: ["隱匿"], darkvision: 60, deathSaveMinimum: 10,
    movement: { swim: "speed", fly: 30, hover: true, minimum: 35, note: 1 } }, "the new grants keep a fixed order, and unknown keys inside movement are kept");
  for (const [label, value] of [
    ["a free-text language", { languages: ["矮人語"] }], ["an excluded language", { languages: ["thieves-cant"] }], ["a chosen immunity", { immunities: { choose: 1 } }],
    ["a chosen disadvantage", { disadvantage: { choose: 1 } }], ["an unknown condition", { conditionImmunities: ["burning"] }], ["an empty immunity list", { immunities: [] }],
    ["darkvision 0", { darkvision: 0 }], ["darkvision 62", { darkvision: 62 }], ["darkvision as text", { darkvision: "60" }], ["darkvision 305", { darkvision: 305 }],
    ["an empty movement", { movement: {} }], ["hover alone", { movement: { hover: true } }], ["hover without fly", { movement: { swim: 30, hover: true } }],
    ["a walk speed mode", { movement: { walk: 30 } }], ["a speed of 7", { movement: { climb: 7 } }], ["a false hover", { movement: { fly: 30, hover: false } }],
    ["death save minimum 1", { deathSaveMinimum: 1 }], ["death save minimum 20", { deathSaveMinimum: 20 }], ["a dangerous movement key", { movement: JSON.parse('{"swim":30,"__proto__":{"x":1}}') }],
    ["an unknown advantage target", { advantage: ["智力檢定"] }]
  ]) assert.equal(normalizeGrants(value), null, `${label} is rejected`);
  // 語言的玩家選：說明的 {語言}、角色卡與編輯視窗的文字；固定的給予寫在「給予：」一行。
  const languageGrant = { languages: { fixed: ["elvish"], choose: 1 } };
  assert.deepEqual(plain(resolveGrants(languageGrant, { languages: ["abyssal"] })), { languages: ["elvish", "abyssal"] }, "a picked language adds to the fixed one");
  assert.deepEqual([fillGrantNames("你學會{語言}。", languageGrant), fillGrantNames("你學會{語言}。", languageGrant, [{ languages: ["dwarvish"] }]),
    grantItemText("languages", languageGrant), grantItemText("languages", languageGrant, [], { compact: true }),
    grantItemText("darkvision", { darkvision: 60 }), grantItemText("deathSaveMinimum", { deathSaveMinimum: 10 }),
    grantItemText("movement", { movement: { swim: "speed", climb: 30, fly: 60, hover: true, minimum: 35 } }),
    grantItemText("conditionImmunities", { conditionImmunities: ["charmed", "poisoned"] }), grantItemText("immunities", { immunities: ["fire"] }),
    grantItemText("disadvantage", { disadvantage: ["隱匿"] })],
  ["你學會精靈語、［語言］。", "你學會精靈語、矮人語。", "語言：精靈語，另外任選一種", "語言：精靈語，另外選 1 項", "黑暗視覺：60 呎", "死亡豁免：原骰 9 以下算 10",
    "移動：游泳＝步行速度、攀爬 30 呎、飛行 60 呎（懸停），步行至少 35 呎", "狀態免疫：魅惑、中毒", "傷害免疫：火焰", "檢定劣勢：隱匿"],
  "texts for the new grants");

  // B 層固定加值（第 7 步 7a）：AC 加值（固定、熟練加值、屬性調整值＋至少 +1）、無甲 AC 兩種算法、中甲敏捷上限、速度加值、最大 HP；
  // 依固定順序，物件裡不認得的欄位原樣保存；條件只收各項列出的那幾種。
  assert.deepEqual(plain(normalizeGrants({ hitPoints: { perLevel: 2 }, speedBonus: { value: 10, condition: "notHeavyArmor", note: 1 }, mediumArmorDexMax: 3,
    unarmoredAc: { ability: "con", condition: "noArmor" }, acBonus: { value: { ability: "cha", minimum: 1 }, condition: "armor" }, darkvision: 60 })),
  { darkvision: 60, acBonus: { value: { ability: "cha", minimum: 1 }, condition: "armor" }, unarmoredAc: { ability: "con", condition: "noArmor" },
    mediumArmorDexMax: 3, speedBonus: { value: 10, condition: "notHeavyArmor", note: 1 }, hitPoints: { perLevel: 2 } }, "fixed bonuses keep a fixed order and unknown keys");
  assert.deepEqual([plain(normalizeGrants({ acBonus: { value: "proficiency" } })), plain(normalizeGrants({ unarmoredAc: { base: 13, condition: "unarmored" } })),
    plain(normalizeGrants({ hitPoints: { fixed: 50 } })), plain(normalizeGrants({ speedBonus: { value: 60, condition: "unarmored" } }))],
  [{ acBonus: { value: "proficiency" } }, { unarmoredAc: { base: 13, condition: "unarmored" } }, { hitPoints: { fixed: 50 } }, { speedBonus: { value: 60, condition: "unarmored" } }],
  "proficiency bonus, a fixed unarmored base, a fixed HP bonus and the largest speed bonus are accepted");
  for (const [label, value] of [
    ["AC +0", { acBonus: { value: 0 } }], ["AC +11", { acBonus: { value: 11 } }], ["a negative AC bonus", { acBonus: { value: -1 } }], ["AC as text", { acBonus: { value: "1" } }],
    ["an AC condition for speed", { acBonus: { value: 1, condition: "notHeavyArmor" } }], ["an unknown ability", { acBonus: { value: { ability: "luck" } } }],
    ["at least +2", { acBonus: { value: { ability: "cha", minimum: 2 } } }], ["an extra key in the value", { acBonus: { value: { ability: "cha", max: 3 } } }],
    ["an unarmored AC without a condition", { unarmoredAc: { ability: "con" } }], ["an unarmored AC with dexterity", { unarmoredAc: { ability: "dex", condition: "noArmor" } }],
    ["an unarmored AC with both kinds", { unarmoredAc: { ability: "con", base: 13, condition: "noArmor" } }], ["an unarmored base of 10", { unarmoredAc: { base: 10, condition: "noArmor" } }],
    ["an unarmored base of 21", { unarmoredAc: { base: 21, condition: "noArmor" } }], ["an unarmored AC while wearing armor", { unarmoredAc: { ability: "con", condition: "armor" } }],
    ["a medium armor cap of 4", { mediumArmorDexMax: 4 }], ["a speed bonus of 7", { speedBonus: { value: 7 } }], ["a speed bonus of 65", { speedBonus: { value: 65 } }],
    ["a speed condition for AC", { speedBonus: { value: 10, condition: "armor" } }], ["HP per level 6", { hitPoints: { perLevel: 6 } }], ["HP fixed 51", { hitPoints: { fixed: 51 } }],
    ["HP with both kinds", { hitPoints: { perLevel: 1, fixed: 5 } }], ["an empty HP bonus", { hitPoints: {} }], ["a dangerous key", { acBonus: JSON.parse('{"value":1,"__proto__":{"x":1}}') }]
  ]) assert.equal(normalizeGrants(value), null, `${label} is rejected`);
  assert.deepEqual([grantItemText("acBonus", { acBonus: { value: 1, condition: "armor" } }), grantItemText("acBonus", { acBonus: { value: { ability: "cha", minimum: 1 } } }),
    grantItemText("acBonus", { acBonus: { value: "proficiency", condition: "unarmored" } }), grantItemText("unarmoredAc", { unarmoredAc: { ability: "wis", condition: "noArmor" } }),
    grantItemText("unarmoredAc", { unarmoredAc: { base: 13, condition: "unarmored" } }), grantItemText("mediumArmorDexMax", { mediumArmorDexMax: 3 }),
    grantItemText("speedBonus", { speedBonus: { value: 10, condition: "notHeavyArmor" } }), grantItemText("hitPoints", { hitPoints: { perLevel: 2 } }),
    grantItemText("hitPoints", { hitPoints: { fixed: 5 } })],
  ["AC 加值：+1（穿著護甲時）", "AC 加值：+魅力調整值（至少 +1）", "AC 加值：+熟練加值（沒穿護甲也沒拿盾牌時）", "無甲 AC：10＋敏捷＋感知（沒穿護甲時）",
    "無甲 AC：13＋敏捷（沒穿護甲也沒拿盾牌時）", "敏捷上限：中甲的敏捷最多 +3", "速度加值：+10 呎（沒穿重甲時）", "最大 HP：每級 +2", "最大 HP：固定 +5"],
  "texts for the fixed bonuses");

  // 7b：豁免加值、檢定加值（沒寫範圍是全部）、先攻加值、攻擊加值（命中、傷害至少一個；近戰、遠程或所有武器）、法術加值（只有固定數字）。
  assert.deepEqual(plain(normalizeGrants({ spellBonus: { dc: 2, attack: 1 }, attackBonus: { damage: "proficiency", weapons: "ranged", attack: 2 },
    initiativeBonus: { value: "proficiency" }, checkBonus: { value: 2, skills: ["察覺", "運動"] }, saveBonus: { value: { ability: "cha", minimum: 1 }, saves: ["cha", "con"] } })),
  { saveBonus: { value: { ability: "cha", minimum: 1 }, saves: ["con", "cha"] }, checkBonus: { value: 2, skills: ["運動", "察覺"] }, initiativeBonus: { value: "proficiency" },
    attackBonus: { attack: 2, damage: "proficiency", weapons: "ranged" }, spellBonus: { attack: 1, dc: 2 } }, "7b bonuses keep a fixed order and list order");
  assert.deepEqual([plain(normalizeGrants({ saveBonus: { value: 1 } })), plain(normalizeGrants({ checkBonus: { value: 1 } })), plain(normalizeGrants({ attackBonus: { attack: 1 } })),
    plain(normalizeGrants({ spellBonus: { dc: 10 } }))], [{ saveBonus: { value: 1 } }, { checkBonus: { value: 1 } }, { attackBonus: { attack: 1 } }, { spellBonus: { dc: 10 } }],
  "all saves, all ability checks, all weapons and a single spell bonus are accepted");
  assert.deepEqual(plain(normalizeGrants({ spellBonus: { healing: 3, damage: 2 } })),
    { spellBonus: { damage: 2, healing: 3 } }, "a feat can modify spell outcomes without changing its attack bonus or save DC");
  for (const [label, value] of [
    ["an empty save list", { saveBonus: { value: 1, saves: [] } }], ["an unknown save", { saveBonus: { value: 1, saves: ["luck"] } }],
    ["an unknown skill", { checkBonus: { value: 1, skills: ["飛行"] } }], ["a check bonus of 0", { checkBonus: { value: 0 } }],
    ["an attack bonus with neither part", { attackBonus: { weapons: "melee" } }],
    ["an unknown weapon range", { attackBonus: { attack: 1, weapons: "thrown" } }], ["a negative damage bonus", { attackBonus: { damage: -1 } }],
    ["a spell bonus with no fields", { spellBonus: {} }], ["a spell bonus from proficiency", { spellBonus: { attack: "proficiency" } }], ["a spell DC of 11", { spellBonus: { dc: 11 } }],
    ["fractional spell damage", { spellBonus: { damage: 1.5 } }], ["spell healing of zero", { spellBonus: { healing: 0 } }]
  ]) assert.equal(normalizeGrants(value), null, `${label} is rejected`);
  assert.deepEqual([grantItemText("saveBonus", { saveBonus: { value: { ability: "cha", minimum: 1 } } }), grantItemText("saveBonus", { saveBonus: { value: 1, saves: ["str", "con"] } }),
    grantItemText("checkBonus", { checkBonus: { value: 2, skills: ["察覺", "求生"] } }), grantItemText("checkBonus", { checkBonus: { value: 1 } }),
    grantItemText("initiativeBonus", { initiativeBonus: { value: "proficiency" } }), grantItemText("attackBonus", { attackBonus: { attack: 1, damage: 1, weapons: "melee" } }),
    grantItemText("attackBonus", { attackBonus: { attack: 2, weapons: "ranged" } }), grantItemText("attackBonus", { attackBonus: { damage: { ability: "wis", minimum: 1 } } }),
    grantItemText("spellBonus", { spellBonus: { attack: 1, dc: 1 } })],
  ["豁免加值：全部豁免 +魅力調整值（至少 +1）", "豁免加值：力量、體質豁免 +1", "檢定加值：察覺、求生 +2", "檢定加值：所有屬性檢定 +1", "先攻加值：+熟練加值",
    "攻擊加值：近戰武器：命中 +1、傷害 +1", "攻擊加值：遠程武器：命中 +2", "攻擊加值：所有武器：傷害 +感知調整值（至少 +1）", "法術加值：法術命中 +1、法術 DC +1"],
  "texts for the 7b bonuses");
}

// 自訂按鈕的骰式與說明的數值填空（user-content.js 的純函式）：Node 直接載入檢查，不開瀏覽器。
function verifyUserDiceTemplates() {
  const context = { window: { getFeatTypes: () => ["origin", "general", "style", "epic"] }, console };
  vm.createContext(context);
  loadUserContent(context);
  const { parseDiceTemplate, resolveDiceTemplate, substituteUserText, describeUserText, normalize } = context.window.UserContent;
  const accepted = ["1d8+{感知}", "{熟練}d6", "2d6+{力量}+1d4", "1D8 ＋ {感知}", "1d3-1", "1d100+{法術攻擊}", "1d100+{法術命中}", "1d8+0", "{等級}d6+{等級}d6+{等級}d6+{等級}d6+20d6", "１ｄ８＋｛感知｝", "1d8－2"];
  // 調整值最高 10、熟練加值最高 7：四個調整值當骰數再加 40 顆是 80 顆，存得了（用 20 試擲時會被誤擋）。
  accepted.push("{力量}d6+{敏捷}d6+{體質}d6+{智力}d6+20d6+20d6", "{熟練}d6+{熟練}d6+{熟練}d6+{熟練}d6+20d6+20d6");
  accepted.push("1d8+(2)", "1d6+11/2", "1d6+(2+3)");
  for (const template of accepted) assert.equal(parseDiceTemplate(template).ok, true, `${template} parses`);
  const rejected = {
    "1d7": "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。",
    "1d{感知}": "骰面只能是 d3、d4、d6、d8、d10、d12、d20、d100。",
    "{foo}": "不認得「{foo}」。",
    "1d8+{法術DC}": "「{法術DC}」只能寫在說明裡，骰式不能用。",
    "{力量值}d6": "「{力量值}」只能寫在說明裡，骰式不能用。",
    "1d8+{劣勢}": "「{劣勢}」只能寫在說明裡，骰式不能用。",
    "d6": "骰子前面要寫骰數，例如 1d6。",
    "1d8+d4": "骰子前面要寫骰數，例如 1d6。",
    "1d8+": "＋、－ 後面要接數字或骰子。",
    "1d8++2": "＋、－ 後面要接數字或骰子。",
    "1d8-": "＋、－ 後面要接數字或骰子。",
    "{感知}+1d8": "骰式要從骰子開始，例如 1d8+{感知}。",
    "+1d8": "骰式要從骰子開始，例如 1d8+{感知}。",
    "1d8*2": "此處只接受數字，骰式只能用來加減。",
    "21d6": "骰數請填 1～20，或用 {熟練}、{等級} 等名稱，例如 {熟練}d6。",
    "0d6": "骰數請填 1～20，或用 {熟練}、{等級} 等名稱，例如 {熟練}d6。",
    "1d8+100": "骰式裡的數字請填 0～99。",
    "1d4+1d4+1d4+1d4+1d4+1d4+1d4": "骰式最多 6 項、4 個名稱。",
    "1d4+{熟練}+{熟練}+{熟練}+{熟練}+{熟練}": "骰式最多 6 項、4 個名稱。",
    "{等級}d6+{等級}d6+{等級}d6+{等級}d6+20d6+20d6": "「{等級}」最高 20 時，這個骰式會超過 100 顆骰子，請改小骰數。",
    "{等級}d8+{等級}d8+{等級}d8+{等級}d8+20d8+1d8":"「{等級}」最高 20 時，這個骰式會超過 100 顆骰子，請改小骰數。",
    // 每個名稱用自己的上限試擲：法術命中最高 30（20 時 80 顆、30 時 120 顆）；舊名 {法術攻擊} 也一樣，訊息寫新名稱。
    "{法術命中}d20+{法術命中}d20+{法術命中}d20+{法術命中}d20": "「{法術命中}」最高 30 時，這個骰式會超過 100 顆骰子，請改小骰數。",
    "{法術攻擊}d6+{法術攻擊}d6+{法術攻擊}d6+{法術攻擊}d6": "「{法術命中}」最高 30 時，這個骰式會超過 100 顆骰子，請改小骰數。",
    // 一個一個到最高都擲得了、一起到最高才超過：列出全部（熟練 7＋等級 20＋法術命中 30＋調整值 10＝67，再加 20d6＋20d6）。
    "{熟練}d6+{等級}d6+{法術命中}d6+{力量}d6+20d6+20d6": "「{熟練}」「{等級}」「{法術命中}」「{力量}」都到最高（7、20、30、10）時，這個骰式會超過 100 顆骰子，請改小骰數。",
    ["x".repeat(41)]: "骰式最多 40 字。"
  };
  for (const [template, error] of Object.entries(rejected)) assert.equal(parseDiceTemplate(template).error, error, `${template} is rejected`);
  assert.equal(parseDiceTemplate(3).ok, false, "a non-string template is rejected");
  const values = { 熟練: 3, 力量: -1, 敏捷: 2, 體質: 0, 智力: 1, 感知: 3, 魅力: 0, 等級: 5, 法術攻擊: null };
  const resolve = template => {
    const result = resolveDiceTemplate(parseDiceTemplate(template).terms, values);
    return [result.ok, result.expression, result.note, result.reason, result.skipped.map(item => `${item.name}:${item.count}`).join(",")];
  };
  for (const template of ["1d6+11/2", "1d6+(2+3)"]) assert.equal(resolve(template)[1], "1d6+5");
  assert.deepEqual(resolve("1d8+{感知}"), [true, "1d8+3", "感知 +3", "", ""]);
  assert.deepEqual(resolve("1d8+{力量}"), [true, "1d8-1", "力量 −1", "", ""], "a negative value merges into the sign");
  assert.deepEqual(resolve("1d8-{力量}"), [true, "1d8+1", "力量 −1", "", ""]);
  assert.deepEqual(resolve("{熟練}d6+{體質}"), [true, "3d6", "熟練 3、體質 +0", "", ""], "a zero constant is left out of the expression");
  assert.deepEqual(resolve("{等級}d6+2"), [true, "5d6+2", "等級 5", "", ""]);
  assert.deepEqual(resolve("{力量}d6+1d4"), [true, "1d4", "力量 −1", "", "力量:-1"], "a name count of 0 or less skips only that group");
  assert.deepEqual(resolve("{力量}d6+2"), [false, "", "力量 −1", "noDice", "力量:-1"], "nothing to roll when every group is skipped");
  assert.deepEqual(resolve("1d20+{法術攻擊}"), [false, "", "", "missing", ""], "a missing spell attack bonus is never treated as 0");
  assert.equal(resolveDiceTemplate(parseDiceTemplate("{等級}d20+{等級}d20").terms, { 等級: 60 }).reason, "tooMany", "more than 100 dice cannot be rolled");
  // 說明文字：跑團代入數值（正負號合併、骰數只寫數字、沒有值寫「—」），角色卡換成文字；不認得的名稱照原文。
  const text = "DC 8+{熟練}+{感知}，1d8+{力量}、{熟練}d6；{感知}、{法術DC}、{DC感知}、{未知}";
  assert.equal(substituteUserText(text, { ...values, 法術DC: null, 感知DC: 14 }), "DC 8+3+3，1d8-1、3d6；3、—、14、{未知}",
    "the old name {DC感知} still reads the {感知DC} value");
  // 新名稱（規劃 21.16）：{感知DC}、{法術命中}（舊名 {法術攻擊} 照樣認得）、屬性值 {感知值}。
  assert.equal(substituteUserText("{感知DC}／{法術命中}／{法術攻擊}／{感知值}", { ...values, 感知DC: 14, 法術命中: 5, 感知值: 16 }), "14／+5／+5／16");
  // 21.17：單獨寫的調整值不帶正號（負數照樣寫「−」），作者自己寫 ＋ 才帶；{法術命中} 照舊帶 ＋。
  assert.equal(substituteUserText("最多 {感知} 名；{力量}；+{感知}、+{力量}；{法術命中}", { ...values, 法術命中: 5 }), "最多 3 名；−1；+3、-1；+5",
    "a lone modifier shows no plus sign, a written + keeps it");
  // 骰數 0 以下：顯示「−1d8」，但數字和 d 之間有 U+2060，DiceRoller.findExpressions 不會從「−」後面掃到 1d8。
  assert.equal(substituteUserText("{力量}d8+{熟練}、{體質}d6、{感知}d8", values), "−1\u2060d8+3、0\u2060d6、3d8", "a dice count of 0 or less cannot form a dice expression");
  assert.equal(describeUserText("{力量DC}、{法術命中}、{力量值}、{DC力量}"), "8＋熟練加值＋力量調整值、法術命中加值、力量值、8＋熟練加值＋力量調整值");
  assert.equal(describeUserText(text), "DC 8+熟練加值+感知調整值，1d8+力量調整值、熟練加值d6；感知調整值、法術豁免難度、8＋熟練加值＋感知調整值、{未知}");
  // 存檔：按鈕的 dice 用同一個解析檢查，不合格整份拒絕；合格的照存。
  const withDice = dice => ({ version: 1, feats: [{ id: "user-feat-dicetest", name: "擲骰", type: "general", effects: [{ name: "效果", text: "說明" }],
    actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "擲骰", level: 1, dice }] }] });
  assert.equal(normalize(withDice("1d8+{感知}"))?.feats[0].actions[0].dice, "1d8+{感知}");
  for (const dice of ["1d7", "{foo}", "{感知}+1d8", "1d8*2", "1d8".padEnd(41, "+"), 3, "", null]) {
    assert.equal(normalize(withDice(dice)), null, `dice ${JSON.stringify(dice)} rejects the whole custom content`);
  }
  // 自訂子職的名稱（4b）：只有帶子職的 context 才認得；骰子類自己就是一項骰子、不能當骰數；數字類可以當骰數；試擲用各名稱的上限。
  const sub = { names: { 職業等級: { word: "武僧等級", kind: "number", max: 20 }, 武藝骰: { word: "武藝骰", kind: "dice", max: { count: 1, sides: 12 } },
    偷襲骰: { word: "偷襲骰", kind: "dice", max: { count: 10, sides: 6 } }, 鏽紋次數: { word: "鏽紋次數", kind: "number", max: 5 },
    大表: { word: "大表", kind: "number", max: 30 } },
  values: { 職業等級: 6, 武藝骰: { count: 1, sides: 8 }, 偷襲骰: null, 鏽紋次數: 3, 大表: 3 } };
  assert.equal(parseDiceTemplate("{武藝骰}+{職業等級}", sub).ok, true, "a dice name is a dice term");
  assert.equal(parseDiceTemplate("{武藝骰}+{職業等級}").error, "不認得「{武藝骰}」。", "the subclass names need the subclass context");
  assert.equal(parseDiceTemplate("{武藝骰}d6", sub).error, "「{武藝骰}」是骰子，不能當骰數。");
  assert.equal(parseDiceTemplate("{職業等級}+{武藝骰}", sub).error, "骰式要從骰子開始，例如 1d8+{感知}。");
  assert.equal(parseDiceTemplate("{鏽紋次數}d6+{偷襲骰}+{偷襲骰}", sub).ok, true);
  // 試擲上限各自：{職業等級} 20（四組 80 顆＋20 顆＝100 顆剛好可以）；等級表欄照表裡最大的值（30 × 4＝120 顆，擋下）。
  assert.equal(parseDiceTemplate("{職業等級}d6+{職業等級}d6+{職業等級}d6+{職業等級}d6+20d6", sub).ok, true, "{職業等級} is tried at 20");
  assert.equal(parseDiceTemplate("{大表}d6+{大表}d6+{大表}d6+{大表}d6", sub).error,
    "「{大表}」最高 30 時，這個骰式會超過 100 顆骰子，請改小骰數。", "a table column is tried at its own maximum");
  assert.equal(parseDiceTemplate("{偷襲骰}+{偷襲骰}+{偷襲骰}+20d6+20d6+20d6", sub).ok, true, "{偷襲骰} is tried at 10 dice (30 + 60)");
  let subResolved = resolveDiceTemplate(parseDiceTemplate("{武藝骰}+{職業等級}", sub).terms, sub.values);
  assert.deepEqual([subResolved.expression, subResolved.note], ["1d8+6", "武藝骰 1d8、職業等級 6"]);
  subResolved = resolveDiceTemplate(parseDiceTemplate("{偷襲骰}+1", sub).terms, sub.values);
  assert.deepEqual([subResolved.ok, subResolved.reason, subResolved.name], [false, "missing", "偷襲骰"], "a dice name without a value is missing");
  assert.equal(substituteUserText("{武藝骰}+{職業等級}；{偷襲骰}；+{鏽紋次數}；{武藝骰}d6", sub.values, sub), "1d8+6；—；+3；{武藝骰}d6");
  assert.equal(describeUserText("{武藝骰}、{職業等級}、{鏽紋次數}", sub), "武藝骰、武僧等級、鏽紋次數");
  assert.equal(describeUserText("{武藝骰}、{職業等級}"), "{武藝骰}、{職業等級}", "other content does not know the subclass names");
  console.log("User dice templates: parsing, substitution, skipped groups, missing values and saved-template checks passed.");
}

// 自訂專長的「給予」：檢定優勢接無條件優勢（角色卡圓框 A、跑團「優勢」標籤：技能、豁免、先攻），傷害抗性列在跑團總覽的「抗性」；
// 玩家選的抗性在專長方框裡選；跑團按鈕的名稱與說明的 {抗性}、{優勢} 代入固定或選的值（可重複取得時合在一起）。
async function verifyUserFeatChoiceGrants(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const content = { version: 1, feats: [{ id: "user-feat-choiceg1", name: "多才多藝", type: "general", repeatable: true,
    grants: { advantage: ["先攻", "隱匿", "感知豁免"], resistances: { choose: 1, from: ["acid", "cold", "fire"] } },
    effects: [{ name: "元素抗性", text: "你對{抗性}傷害有抗性，{優勢}有優勢。" }], actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "{抗性}爆發", level: 4 }] }] };
  const state = { class: "fighter", level: "6", race: "human", background: "soldier", dex: "14", wis: "12",
    "feat-choice-fighter-level-4": "user-feat-choiceg1", "feat-choice-fighter-level-6": "user-feat-choiceg1",
    "derived-feat-fighter-level-4-user-pick-resistances-1": "fire", "derived-feat-fighter-level-6-user-pick-resistances-1": "cold", __userContent: content };
  // 角色卡的圓框 A：技能、豁免、先攻（內容沒變時不重建，所以等到排程跑完）。
  const marks = () => page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    const badge = container => container?.querySelector(":scope > .roll-mode-badge")?.dataset.tipText || "";
    return { stealth: badge(document.querySelector('#tab-skills .skill-cell .skill-tip[data-skill="隱匿"]')?.closest(".skill-cell")?.querySelector(".skill-name")),
      wisSave: badge(document.getElementById("prof-wis")?.closest(".save-name")),
      initiative: badge(document.getElementById("initiative-input")?.closest(".basic-combat-field")?.querySelector(".mini-stat-label")) };
  });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode);
    await page.evaluate(state => applyCharacterWithLibrary(state), state);
    // 先攻另有勇士的運動健將（6 級戰士的預設子職），兩個來源寫在同一個圓框。
    assert.deepEqual(await marks(), { stealth: "優勢：多才多藝（專長）", wisSave: "優勢：多才多藝（專長）", initiative: "優勢：運動健將（勇士 3 級）、多才多藝（專長）" },
      "fixed advantage on a skill, a save and initiative shows as the A mark");
    // 跑團：技能、豁免、先攻的「優勢」標籤；總覽的抗性（兩格各選一種）。
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    const tags = await page.evaluate(() => ({
      skills: Array.from(document.querySelectorAll(".tabletop-skill-value--advantage .tabletop-skill-value__label"), label => label.textContent),
      saves: Array.from(document.querySelectorAll(".tabletop-saving-throw--advantage .tabletop-saving-throw__label"), label => label.textContent),
      initiative: document.querySelector(".tabletop-key-stat .magic-advantage-tag")?.title || ""
    }));
    assert.deepEqual(tags, { skills: ["運動", "隱匿"], saves: ["感知"], initiative: "優勢：運動健將（勇士 3 級）、多才多藝（專長）" },
      "the tabletop shows the advantage tags, the champion's own included");
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    // 跑團「抗性」合成一行（「抗性：火焰、冷凍，傷害減半。」，規劃 21.12）：拆出每一種傷害類型。
    const resistances = () => page.evaluate(() => Array.from(document.getElementById("tabletop-mode").innerText.matchAll(/抗性：\s*([^，\n]*)，傷害減半。/gu), match => match[1].split("、")).flat().sort());
    const sorted = list => [...list].sort();
    assert.deepEqual(await resistances(), sorted(["火焰", "冷凍"]), "each slot's picked damage type is a resistance in the overview");
    // 跑團按鈕：名稱與說明的 {元素} 代入兩格選的值。
    assert.deepEqual(await page.evaluate(() => ActionPanel.getTabletopOptions("bonus").filter(option => option.key.startsWith("user-feat-"))
      .map(option => [option.label, option.description])), [["火焰、冷凍爆發", "元素抗性：你對火焰、冷凍傷害有抗性，先攻、隱匿、感知豁免有優勢。"]],
    "button names and descriptions fill in the fixed and picked values");
    // 換選擇：抗性跟著換，沒選的那格不給；同一種抗性種族也有時不重複列（矮人的毒素）。
    await page.evaluate(state => applyCharacterWithLibrary({ ...state, race: "dwarf",
      "derived-feat-fighter-level-4-user-pick-resistances-1": "", "derived-feat-fighter-level-6-user-pick-resistances-1": "acid" }), state);
    assert.deepEqual(await resistances(), sorted(["毒素", "強酸"]), "changing the pick changes the resistance; race resistances stay");

    // 效果來源（character-rules.js 的 getActiveEffectSources()）：自訂專長、內容檔專長各一筆，source 的 kind／id／label；
    // 同一種抗性、優勢由兩個專長給時只出現一次（優勢的來源寫在同一個標籤裡）。
    const second = { id: "user-feat-choiceg2", name: "警覺之心", type: "general", grants: { advantage: ["隱匿"], resistances: ["fire"] },
      effects: [{ name: "警覺", text: "你對火焰傷害有抗性，隱匿有優勢。" }] };
    await page.evaluate(async state => {
      featRules["擒抱者"].grants = { unarmedStrike: { dice: "1d6" } };
      await applyCharacterWithLibrary(state);
      TabletopMode.setMode("sheet");
    }, { class: "fighter", level: "8", race: "human", background: "soldier", str: "13", dex: "14", wis: "12",
      "feat-choice-fighter-level-4": "user-feat-choiceg1", "feat-choice-fighter-level-6": "擒抱者", "feat-choice-fighter-level-8": "user-feat-choiceg2",
      "derived-feat-fighter-level-4-user-pick-resistances-1": "fire", __userContent: { ...content, feats: [...content.feats, second] } });
    try {
      assert.deepEqual(await page.evaluate(() => getActiveEffectSources().map(({ source, effects }) => [source, Object.keys(effects).sort()])),
        [[{ kind: "feat", id: "user-feat-choiceg1", label: "多才多藝" }, ["advantage", "resistances"]],
          [{ kind: "feat", id: "擒抱者", label: "擒抱者", builtin: true }, ["unarmedStrike"]],
          [{ kind: "feat", id: "user-feat-choiceg2", label: "警覺之心" }, ["advantage", "resistances"]]],
        "a custom feat and a content feat are each one feat source with their id and label");
      assert.deepEqual(await page.evaluate(() => getActiveEffectSources().filter(entry => entry.effects.resistances?.length).map(entry => formatEffectSourceLabel(entry.source))),
        ["多才多藝（專長）", "警覺之心（專長）"], "resistance sources are labelled as feats");
      assert.equal((await marks()).stealth, "優勢：多才多藝（專長）、警覺之心（專長）", "the same advantage from two feats is one mark listing both sources");
      await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
      assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll(".tabletop-skill-value--advantage .tabletop-skill-value__label"), label => label.textContent)),
        ["運動", "隱匿"], "the tabletop shows one advantage tag for the shared target (運動 is the champion's own)");
      await page.evaluate(() => TabletopMode.setPanel("overview"));
      assert.deepEqual(await resistances(), ["火焰"], "the same resistance from two feats is listed once");
    } finally {
      await page.evaluate(() => { delete featRules["擒抱者"].grants; });
    }
    assert.deepEqual(errors, [], "user feat choice grant errors");
  } finally {
    await page.close();
  }
}

// A 層新給予（3b）在角色卡與跑團的顯示：抗性同一種一行並列出來源（種族、專長、魔法物品）、傷害免疫與狀態免疫、
// 黑暗視覺取種族、給予與魔法物品的最大值並寫出來源、速度格第二行的游泳／攀爬、步行速度至少、速度計算說明的「其他移動方式」、
// 死亡豁免最低值與優勢、專注的優勢、屬性檢定的優勢（連那個屬性的技能，敏捷含先攻）與劣勢標籤（優勢與劣勢互相抵銷）。
async function verifyUserGrantDisplays(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const feat = { id: "user-feat-nightowl", name: "夜行者", type: "general",
    grants: { resistances: ["poison", "fire"], immunities: ["lightning"], conditionImmunities: ["frightened", "charmed"], darkvision: 60,
      movement: { swim: "speed", climb: 20, minimum: 35 }, deathSaveMinimum: 8, advantage: ["力量檢定", "死亡豁免", "專注", "隱匿"], disadvantage: ["隱匿", "察覺"] },
    effects: [{ name: "夜行", text: "你在黑暗中如魚得水。" }] };
  const belt = { uid: "belt", quantity: 1, attuned: true, worn: true, magic: { id: "belt-of-dwarvenkind" } };
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "4", race: "dwarf", background: "soldier",
    str: "14", dex: "12", con: "14", wis: "12", "auto-calculate-key-stats-toggle": true, mainHand: "", offHand: "", armor: "",
    "derived-feat-fighter-level-4": "user-feat-nightowl", __inventory: { version: 1, items: [belt] }, __userContent: { version: 1, feats: [feat] } };
  const lines = panel => page.evaluate(panel => Array.from(document.querySelectorAll(`#tabletop-panel-${panel} .tabletop-defense-summary__item`), item => item.innerText.replace(/\s+/gu, " ").trim()), panel);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.UserContent && !!window.TabletopMode && !!window.MagicItemCatalog);
    await page.evaluate(state => applyCharacterWithLibrary(state), base);
    // 角色卡：步行速度至少 35（矮人 30），計算說明那一列寫出來源；「其他移動方式」列出每個來源。
    assert.equal(await page.inputValue("#speed-display"), "35", "the granted minimum walking speed raises the sheet speed");
    await page.click("#speed-display");
    const dialog = page.locator('.app-dialog[data-variant="calculation"]');
    await dialog.waitFor();
    assert.deepEqual(await dialog.locator("tr").evaluateAll(rows => rows.map(row => row.innerText.replace(/\s+/gu, " ").trim())),
      ["基礎速度 種族：矮人 30 呎", "夜行者（專長） 速度至少 35 呎，取較高 至少 35 呎", "速度 35 呎", "游泳 夜行者（專長）：等於步行速度 35 呎", "攀爬 夜行者（專長） 20 呎 20 呎"],
      "the speed explanation names the minimum's source and lists the other movement modes");
    assert.equal(await dialog.locator(".calculation-dialog-subhead").innerText(), "其他移動方式（跑團總覽顯示；同一種取最大）");
    await dialog.locator(".app-dialog__button--primary").click();
    // 角色卡圓框：力量檢定的 A 在力量標題與運動旁；隱匿的優勢與劣勢抵銷；察覺的 D。
    const badge = selector => page.evaluate(selector => document.querySelector(selector)?.querySelector(":scope > .roll-mode-badge")?.dataset.tipText || "", selector);
    await page.waitForFunction(() => document.querySelector("#str")?.closest(".ability")?.querySelector(".ability-title .roll-mode-badge"));
    assert.deepEqual([await badge("#tab-basic .ability:has(#str) .ability-title"), await badge("#tab-skills .skill-cell:has(#prof-運動) .skill-name"),
      await badge("#tab-skills .skill-cell:has(#prof-隱匿) .skill-name"), await badge("#tab-skills .skill-cell:has(#prof-察覺) .skill-name")],
    ["優勢：夜行者（專長）", "優勢：運動健將（勇士 3 級）、夜行者（專長），力量檢定", "", "劣勢：夜行者（專長）"],
    "an ability-check advantage marks the ability and its skills; advantage and disadvantage on stealth cancel out");

    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
    // 分組（規劃 21.12）：抗性合成一行（毒素由矮人、專長與矮人腰帶給，只列一次），每一種的來源點那一行展開，
    // 桌機另有滑鼠提示；免疫、狀態免疫接在抗性後面，都在「防禦」組。
    const sourceRows = panel => page.evaluate(panel => Array.from(document.querySelectorAll(`#tabletop-panel-${panel} .tabletop-hint-row__toggle`), button => ({
      group: button.closest(".tabletop-hint-group").dataset.hintGroup, label: button.getAttribute("aria-label"), expanded: button.getAttribute("aria-expanded"),
      sources: Array.from(button.nextElementSibling.querySelectorAll("dt"), name => `${name.textContent}：${name.nextElementSibling.textContent}`),
      title: button.title })), panel);
    assert.deepEqual(await sourceRows("overview"), [
      { group: "defense", label: "抗性：毒素、火焰，傷害減半。（來源）", expanded: "false",
        sources: ["毒素：矮人（種族）、夜行者（專長）、矮人腰帶（物品）", "火焰：夜行者（專長）"], title: "毒素：矮人（種族）、夜行者（專長）、矮人腰帶（物品）\n火焰：夜行者（專長）" },
      { group: "defense", label: "免疫：閃電，傷害無效。（來源）", expanded: "false", sources: ["閃電：夜行者（專長）"], title: "閃電：夜行者（專長）" },
      { group: "defense", label: "狀態免疫：魅惑、恐慌。（來源）", expanded: "false", sources: ["魅惑：夜行者（專長）", "恐慌：夜行者（專長）"],
        title: "魅惑：夜行者（專長）\n恐慌：夜行者（專長）" }
    ], "resistances, immunities and condition immunities are one line each in the defense group, with sources per type");
    const overview = await lines("overview");
    // 物品自己的提示行只列抗性、免疫以外的部分（規劃 21.32：抗性只留合併的那一行）。
    assert.ok(overview.some(line => line.startsWith("矮人腰帶：黑暗視覺 60 呎；懂矮人語。")), "the item's own hint keeps the other parts");
    assert.ok(!overview.some(line => line.startsWith("矮人腰帶：") && line.includes("傷害抗性")), "the item's resistance only appears in the merged line");
    // 沒寫 group 的提示在能力提醒。「運動健將」的優勢已標在先攻與運動，不在總覽重列。
    const groupSummary = panel => page.evaluate(panel => Array.from(document.querySelectorAll(`#tabletop-panel-${panel} .tabletop-hint-group`), group => [
      group.dataset.hintGroup, group.querySelector(".tabletop-hint-group__count").textContent,
      Array.from(group.querySelectorAll(":scope > .tabletop-defense-summary__list > .tabletop-defense-summary__item"), item => item.querySelector("strong")?.textContent.replace(/：$/u, ""))]), panel);
    const overviewGroups = await groupSummary("overview");
    assert.deepEqual(overviewGroups.map(([key, count]) => [key, count]), [["defense", "3"], ["ability", String(overviewGroups[1]?.[2].length)]], "overview groups: defense then ability");
    assert.ok(overviewGroups[1][2].includes("矮人腰帶") && !overviewGroups[1][2].includes("運動健將"));
    assert.match(await page.locator("#tabletop-initiative .magic-advantage-tag").getAttribute("title"), /運動健將/u);
    // 點合併行展開來源（真的按鈕：滑鼠與鍵盤都能開關），重畫後保留展開；再按一次收起。
    const resistanceRow = page.locator("#tabletop-panel-overview .tabletop-hint-row__toggle").first();
    await resistanceRow.click();
    assert.deepEqual(await resistanceRow.evaluate(button => [button.getAttribute("aria-expanded"), button.nextElementSibling.hidden, button.nextElementSibling.id === button.getAttribute("aria-controls")]),
      ["true", false, true], "clicking the merged line shows its sources");
    await page.evaluate(() => TabletopMode.refresh());
    assert.equal(await page.locator("#tabletop-panel-overview .tabletop-hint-row__toggle").first().getAttribute("aria-expanded"), "true", "a re-render keeps the sources open");
    await page.locator("#tabletop-panel-overview .tabletop-hint-row__toggle").first().focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("#tabletop-panel-overview .tabletop-hint-row__toggle").first().getAttribute("aria-expanded"), "false", "the keyboard closes the sources");
    // 收合「防禦」：清單隱藏、標題接摘要；收合狀態記在裝置偏好（只記收合的組，總覽與技能頁分開；清除紀錄會重置），重畫後照舊。
    const HINT_KEY = "dnd.tabletopHintGroupDisclosure.v1";
    const defenseToggle = () => page.locator('#tabletop-panel-overview [data-hint-group-toggle="overview:defense"]');
    await defenseToggle().click();
    await page.evaluate(() => TabletopMode.refresh());
    assert.deepEqual(await defenseToggle().evaluate(button => [button.getAttribute("aria-expanded"), button.getAttribute("aria-label"),
      document.getElementById(button.getAttribute("aria-controls")).hidden, getComputedStyle(button.querySelector(".tabletop-hint-group__preview")).display !== "none",
      document.activeElement === button]),
    ["false", "防禦，3 項：抗性、免疫、狀態免疫", true, true, true], "a collapsed group shows a summary, survives a re-render and keeps focus");
    assert.deepEqual(await page.evaluate(key => [dndStorage.getItem(key), APP_STORAGE_KEYS.includes(key)], HINT_KEY), ['{"overview:defense":false}', true],
      "only the collapsed group is stored, and clearing records resets it");
    await defenseToggle().click();
    assert.equal(await page.evaluate(key => dndStorage.getItem(key), HINT_KEY), "{}", "expanding removes the entry");
    // 速度：第一行步行，第二行小字游泳（等於步行速度）、攀爬。
    assert.deepEqual(await page.evaluate(() => [document.querySelector("#tabletop-speed").firstChild.textContent, document.querySelector("#tabletop-speed .tabletop-speed-extra")?.textContent]),
      ["35 呎", "游泳 35・攀爬 20"], "other movement modes sit on a second line of the speed box");
    // 屬性檢定的優勢：標籤接在屬性名稱後面。
    assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll("#tabletop-ability-modifiers .tabletop-ability-modifier"))
      .find(item => item.querySelector(".magic-advantage-tag"))?.querySelector(".tabletop-ability-modifier__label + .magic-advantage-tag")?.title), "優勢：夜行者（專長）");
    // 技能頁：黑暗視覺取最大並寫出各來源；專注的優勢；技能的優勢與劣勢標籤（由力量檢定帶出的寫在滑鼠提示）。
    await page.evaluate(() => TabletopMode.setPanel("skills"));
    // 技能頁：專注（防禦）與「感官」（能力提醒）是合併行，來源點開看；矮人體魄（內容檔 group: defense）在防禦組。
    assert.deepEqual(await sourceRows("skills"), [
      { group: "defense", label: "專注：維持專注的體質豁免有優勢。（來源）", expanded: "false", sources: ["優勢：夜行者（專長）"], title: "優勢：夜行者（專長）" },
      { group: "ability", label: "感官：黑暗視覺 120 呎。（來源）", expanded: "false",
        sources: ["黑暗視覺：取最大：矮人（種族）120 呎、夜行者（專長）60 呎、矮人腰帶（物品）60 呎"], title: "黑暗視覺：取最大：矮人（種族）120 呎、夜行者（專長）60 呎、矮人腰帶（物品）60 呎" }
    ], "darkvision takes the largest of race, grants and magic items; a concentration advantage is listed");
    const skillGroups = await groupSummary("skills");
    assert.ok(skillGroups.find(([key]) => key === "defense")?.[2].includes("矮人體魄"), "a racial trait tagged defense sits in the defense group");
    assert.equal(await page.locator('#tabletop-panel-skills [data-hint-group-toggle="skills:defense"]').getAttribute("aria-expanded"), "true", "the skills page keeps its own disclosure state");
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("#tabletop-skill-values .magic-advantage-tag"), tag => [
      tag.closest(".tabletop-skill-value").querySelector(".tabletop-skill-value__label").textContent, tag.firstChild.textContent, tag.title])),
    [["運動", "優勢", "優勢：運動健將（勇士 3 級）、夜行者（專長），力量檢定"], ["察覺", "劣勢", "劣勢：夜行者（專長）"]],
    "skill tags: the champion's own advantage, one derived from a strength check, a disadvantage, and stealth cancelled");
    // 死亡豁免：最低值和魔法物品一起取最大（這裡只有給予），優勢寫在說明與標題旁。
    await page.evaluate(() => { applyStateObject({ hp: "0" }); TabletopMode.applyState({ activeConditions: ["unconscious", "prone", "incapacitated"] }); TabletopMode.setPanel("overview"); });
    await page.locator("#tabletop-death-saves .tabletop-death-roll").waitFor();
    assert.match(await page.locator("#tabletop-death-saves .tabletop-field-help").first().innerText(),
      /夜行者（專長）：原骰 7 以下改為 8；有優勢：夜行者（專長）（可擲兩顆取高）。$/u, "the death save minimum and advantage come from the grant");
    assert.equal(await page.locator("#tabletop-death-title .magic-advantage-tag").getAttribute("title"), "優勢：夜行者（專長）");
    assert.equal(await page.evaluate(() => TabletopMode.logic.evaluateDeathSaveRoll(3, { minimum: 8 }).die), 8);
    // 脫下腰帶、改成沒有黑暗視覺的種族：只剩給予的 60 呎，只寫一個來源。
    await page.evaluate(async state => { await applyCharacterWithLibrary({ ...state, race: "human", hp: "", __inventory: { version: 1, items: [] } }); TabletopMode.applyState({ activeConditions: [] }); TabletopMode.setPanel("skills"); }, base);
    assert.deepEqual((await sourceRows("skills")).find(row => row.label.startsWith("感官"))?.sources, ["黑暗視覺：夜行者（專長）"], "one source is just named");
    // 內容檔職業能力與種族特質的優勢在跑團也標（和角色卡圓框 A 同一份來源，寫法相同）；護甲的劣勢只在角色卡。
    // 勇士 3 級「運動健將」（運動、先攻）、侏儒「侏儒狡黠」（智力、感知、魅力豁免）；全身板甲的隱匿劣勢。
    await page.evaluate(async state => { await applyCharacterWithLibrary({ ...state, race: "gnome", armor: "全身板甲", hp: "", "derived-feat-fighter-level-4": "",
      __inventory: { version: 1, items: [] } }); TabletopMode.setMode("sheet"); }, base);
    await page.waitForFunction(() => document.querySelector("#tab-skills .skill-cell:has(#prof-隱匿) .skill-name > .roll-mode-badge"));
    assert.deepEqual([await badge("#tab-skills .skill-cell:has(#prof-運動) .skill-name"), await badge("#tab-skills .skill-cell:has(#prof-隱匿) .skill-name")],
      ["優勢：運動健將（勇士 3 級）", "劣勢：隱匿劣勢（全身板甲）"], "the sheet marks the champion's advantage and the armor's stealth disadvantage");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    assert.deepEqual(await page.evaluate(() => ({
      skills: Array.from(document.querySelectorAll("#tabletop-skill-values .magic-advantage-tag, #tabletop-skill-values .roll-disadvantage-tag"), tag => [
        tag.closest(".tabletop-skill-value").querySelector(".tabletop-skill-value__label").textContent, tag.firstChild.textContent, tag.title]),
      saves: Array.from(document.querySelectorAll("#tabletop-saving-throw-values .magic-advantage-tag"), tag => tag.title),
      initiative: document.querySelector("#tabletop-initiative .magic-advantage-tag")?.title || "" })), {
      skills: [["運動", "優勢", "優勢：運動健將（勇士 3 級）"]],
      saves: ["優勢：侏儒狡黠（侏儒）", "優勢：侏儒狡黠（侏儒）", "優勢：侏儒狡黠（侏儒）"],
      initiative: "優勢：運動健將（勇士 3 級）" }, "tabletop tags the class feature and racial trait advantages, but not the armor's stealth disadvantage");
    // 跑團也拿護甲的劣勢來抵銷（和角色卡一致），但不顯示它自己的劣勢標籤。戰士受過所有護甲訓練，這裡用 7 級野蠻人
    //（「野性直覺」先攻優勢）穿沒受過訓練的全身板甲：先攻兩邊抵銷、都不標；力量與敏捷技能只有護甲劣勢，角色卡標 D、跑團不標。
    await page.evaluate(async state => { await applyCharacterWithLibrary({ ...state, class: "barbarian", level: "7", race: "human", armor: "全身板甲", hp: "",
      "derived-feat-fighter-level-4": "", __inventory: { version: 1, items: [] } }); TabletopMode.setMode("sheet"); }, base);
    await page.waitForFunction(() => document.querySelector("#tab-skills .skill-cell:has(#prof-運動) .skill-name > .roll-mode-badge"));
    assert.deepEqual([await badge("#tab-skills .skill-cell:has(#prof-運動) .skill-name"),
      await page.evaluate(() => document.querySelector('#tab-basic .basic-combat-field .roll-mode-badge[data-skill="先攻"]')?.dataset.tipText || "")],
    ["劣勢：未受訓的護甲（全身板甲）", ""], "on the sheet the untrained armor marks athletics with D and cancels the barbarian's initiative advantage");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("skills"); });
    await page.waitForFunction(() => document.getElementById("tabletop-initiative")?.querySelector("button"));
    assert.deepEqual(await page.evaluate(() => ({
      skills: Array.from(document.querySelectorAll("#tabletop-skill-values .magic-advantage-tag"), tag => tag.title),
      saves: Array.from(document.querySelectorAll("#tabletop-saving-throw-values .magic-advantage-tag"), tag => tag.title),
      initiative: Array.from(document.querySelectorAll("#tabletop-initiative .magic-advantage-tag"), tag => tag.title),
      initiativeMarked: /優勢|劣勢/u.test(document.querySelector("#tabletop-initiative button").getAttribute("aria-label")) })), {
      skills: [], saves: [], initiative: [], initiativeMarked: false },
    "tabletop cancels initiative with the armor too, and shows no tag for the armor's own disadvantage");
    // 脫掉護甲：先攻的「野性直覺」優勢回到跑團。
    await page.evaluate(() => { const armor = document.getElementById("armor"); armor.value = ""; armor.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForFunction(() => document.querySelector("#tabletop-initiative .magic-advantage-tag"));
    assert.equal(await page.evaluate(() => document.querySelector("#tabletop-initiative .magic-advantage-tag").title), "優勢：野性直覺（野蠻人 7 級）",
      "without the armor the barbarian's initiative advantage shows in tabletop mode");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.deepEqual(errors, [], "user grant display errors");
  } finally {
    await page.close();
  }
}

// 跑團說明區的自訂專長按鈕：說明的數值填空（目前數值）、說明裡的骰式可點、「擲骰」按鈕的紀錄名稱，以及擲不了時的提示。
async function verifyUserFeatDice(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {}
    window.__userDiceRolls = [];
    addEventListener("diceroll", event => window.__userDiceRolls.push([event.detail.label, event.detail.expression || ""]));
    // 每一則出現過的 toast 文字：toast 5.2 秒就消失、最多同時 3 則，機器忙時輪詢可能來不及看到。
    window.__shownToasts = [];
    new MutationObserver(() => document.querySelectorAll(".app-toast__message").forEach(message => {
      if (message.textContent && !window.__shownToasts.includes(message.textContent)) window.__shownToasts.push(message.textContent);
    })).observe(document, { subtree: true, childList: true, characterData: true });
  });
  page.on("pageerror", error => errors.push(String(error)));
  const content = { version: 1, feats: [{ id: "user-feat-dicefeat", name: "銳眼", type: "general",
    effects: [{ name: "銳眼之擊", text: "額外造成 1d6+{感知} 傷害，DC {DC感知}。" }, { name: "蠻力", text: "力量擲骰。" }, { name: "法擊", text: "法術攻擊。" }],
    actionSeq: 3, actions: [{ n: 1, mode: "bonus", label: "銳眼之擊", level: 1, dice: "1d8+{感知}" }, { n: 2, mode: "action", label: "蠻力", level: 1, dice: "{力量}d6+2" },
      { n: 3, mode: "reaction", label: "法擊", level: 1, dice: "1d20+{法術攻擊}" }] }] };
  // toast 的文字在下一個 requestAnimationFrame 才填入，等它出現再檢查（點完馬上讀，機器忙時會讀到空白）；
  // 比對出現過的 toast（__shownToasts），不會因為它已經消失或被新的擠掉而錯過。
  const toastWith = async (text, message) => {
    const read = () => page.evaluate(() => window.__shownToasts);
    await page.waitForFunction(text => window.__shownToasts.some(item => item.includes(text)), text, { timeout: 15000 }).catch(() => {});
    assert((await read()).some(item => item.includes(text)), `${message}: ${JSON.stringify(await read())}`);
  };
  const description = mode => page.locator(`#tabletop-action-panel-${mode} .tabletop-action-description`);
  const open = async (mode, key) => {
    await page.click(`#tabletop-action-tab-${mode}`);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="${key}"]`));
  };
  const toasts = () => page.locator(".app-toast").allTextContents();
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode && !!window.DiceRoller);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(async content => {
      await applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier", str: "8", wis: "16",
        "feat-choice-fighter-level-4": "user-feat-dicefeat", __userContent: content });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, content);
    // 動作頁（角色卡）顯示文字；跑團代入數值，說明裡的骰式可點。
    assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("bonus").find(option => option.key === "user-feat-dicefeat-a1").description),
      "額外造成 1d6+感知調整值 傷害，DC 8＋熟練加值＋感知調整值。", "the sheet shows names as words");
    await open("bonus", "user-feat-dicefeat-a1");
    assert.equal(await description("bonus").locator(".tabletop-action-description__copy").evaluate(copy => copy.firstChild.textContent + copy.querySelector("button").textContent),
      "額外造成 1d6+3", "tabletop substitutes the current wisdom modifier and the dice become clickable");
    assert.match(await description("bonus").innerText(), /DC 13。/u, "DC names become 8 + proficiency + modifier");
    const roll = description("bonus").locator(".tabletop-user-dice__roll");
    assert.equal(await roll.textContent(), "擲骰：1d8+3");
    assert.equal(await roll.evaluate(button => button.matches(".tabletop-action-main > .tabletop-action-resource-use")), true);
    await checkOperationArea(description("bonus"), 0);
    await roll.click();
    await page.evaluate(() => { document.getElementById("wis").value = "18"; document.getElementById("wis").dispatchEvent(new Event("input", { bubbles: true })); });
    await roll.click();
    await description("bonus").locator(".tabletop-action-description__copy > button").first().click();
    assert.deepEqual(await page.evaluate(() => window.__userDiceRolls.map(([label]) => label)),
      ["銳眼之擊 1d8+3（感知 +3）", "銳眼之擊 1d8+4（感知 +4）", "銳眼之擊 1d6+4"], "the roll log names the button, the resolved dice and the source; values are re-read after the sheet changes");
    // 名稱當骰數、代入後是負數：那組不擲；全部都不擲時只有提示。
    await open("action", "user-feat-dicefeat-a2");
    await description("action").locator(".tabletop-user-dice__roll").click();
    await toastWith("骰數是 −1（力量），這次沒有骰子可擲。", "a negative dice count explains why nothing was rolled");
    // 沒有法術命中加值：不擲並提示手動擲。
    await open("reaction", "user-feat-dicefeat-a3");
    await description("reaction").locator(".tabletop-user-dice__roll").click();
    await toastWith("角色卡沒有法術命中加值，請手動擲 1d20+{法術攻擊}。", "a missing spell attack bonus is not rolled as 0");
    assert.equal(await page.evaluate(() => window.__userDiceRolls.length), 3, "neither failure reaches the dice roller");
    // 擲骰功能關閉：擲骰按鈕改成文字。
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await open("bonus", "user-feat-dicefeat-a1");
    assert.equal(await description("bonus").locator(".tabletop-user-dice__roll").count(), 0);
    assert.equal(await description("bonus").locator(".tabletop-user-dice__text").innerText(), "骰式：1d8+4（感知 +4）", "the expression stays readable while dice are off");
    // 公式骰算不出來（命名公式、括號寫法）：說明原因，而且任何地方都不露出存檔用的編號。
    const formulaFeat = { id: "user-feat-diceform", name: "星爆手", type: "general", effects: [{ name: "星爆", text: "造成星爆傷害。" }],
      formulaSeq: 1, formulas: [{ n: 1, name: "星爆", expr: "({智力})d6" }], actionSeq: 2,
      actions: [{ n: 1, mode: "bonus", label: "星爆", level: 1, dice: "〔星爆〕+2" }, { n: 2, mode: "reaction", label: "星擊", level: 1, dice: "(1)d20+{法術攻擊}" }] };
    // 選項庫的「使用：擲」：等級表欄位同樣以編號存檔。
    const formulaLibrary = { id: "user-ol-diceform", name: "星象", shortName: "星象", attach: { kind: "class", id: "fighter" }, picks: [{ level: 1, value: 1 }],
      formulaSeq: 1, formulas: [{ n: 1, name: "星爆", expr: "({智力})d6" }], tableSeq: 1,
      table: [{ n: 1, kind: "number", label: "星數", values: [{ level: 1, value: 0 }] }], optionSeq: 2,
      options: [{ n: 1, name: "流星", text: "流星。", use: { dice: "〔星爆〕+2" } }, { n: 2, name: "星雨", text: "星雨。", use: { dice: "({星數})d6" } }] };
    await page.evaluate(async data => {
      await applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier", int: "10",
        "feat-choice-fighter-level-4": "user-feat-diceform", __userContent: data });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, { version: 11, feats: [formulaFeat], optionLibraries: [formulaLibrary] });
    assert.deepEqual(await page.evaluate(() => ActionPanel.getTabletopOptions("bonus").find(option => option.key === "user-feat-diceform-a1").dice),
      "〔#1〕+2", "the library stores the formula by number");
    const noNumbers = async (locator, message) => {
      const shown = await locator.evaluate(root => [root.textContent, ...[root, ...root.querySelectorAll("*")]
        .flatMap(node => [node.getAttribute("aria-label"), node.getAttribute("title")])].filter(Boolean));
      assert.deepEqual(shown.filter(text => text.includes("#")), [], message);
    };
    const failures = [
      ["bonus", "user-feat-diceform-a1", "〔星爆〕+2", "星爆", "骰數須為 1～100 的整數"],
      ["reaction", "user-feat-diceform-a2", "(1)d20+{法術攻擊}", "星擊", "缺少「{法術攻擊}」的數值"]
    ];
    const rolled = await page.evaluate(() => window.__userDiceRolls.length);
    for (const [mode, key, shown, label, reason] of failures) {
      await open(mode, key);
      const button = description(mode).locator(".tabletop-user-dice__roll");
      assert.equal(await button.textContent(), `擲骰：${shown}`);
      assert.equal(await button.getAttribute("aria-label"), `擲 ${label} ${shown}`);
      await noNumbers(page.locator(`#tabletop-action-panel-${mode}`), `${label}: no saved numbers on the action panel`);
      await button.click();
      await toastWith(`${reason}，請手動擲 ${shown}。`, `${label}: the toast states why nothing was rolled`);
      assert.deepEqual(await page.evaluate(([mode, key]) => UserContent.describeActionDice(ActionPanel.getTabletopOptions(mode)
        .find(option => option.key === key)), [mode, key]), { ok: false, text: `${reason}，不會擲骰` }, `${label}: the use confirmation states why`);
    }
    assert.equal(await page.evaluate(() => window.__userDiceRolls.length), rolled, "a formula that cannot be worked out is not rolled");
    assert.deepEqual(await page.evaluate(() => window.__shownToasts.filter(text => text.includes("#"))), [], "no toast shows saved numbers");
    assert.deepEqual(await page.evaluate(() => {
      const box = document.createElement("div");
      UserContent.renderOptionLibraryBlock(box, "user-ol-diceform");
      return { used: box.textContent.match(/擲 (?:〔星爆〕\+2|\(\{星數\}\)d6)/gu), numbered: box.textContent.includes("#") };
    }), { used: ["擲 〔星爆〕+2", "擲 ({星數})d6"], numbered: false }, "the option library shows formula and column names");
    await page.evaluate(() => DiceRoller.setEnabled(false));
    for (const [mode, key, shown] of failures) {
      await open(mode, key);
      assert.equal(await description(mode).locator(".tabletop-user-dice__text").innerText(), `骰式：${shown}`);
    }
    await page.evaluate(() => { DiceRoller.setEnabled(true); TabletopMode.setMode("sheet"); });
    assert.deepEqual(errors, [], "user feat dice errors");
  } finally {
    await page.close();
  }
}

// 自訂專長的次數資源與「使用能力」：確認文字寫出骰式；先扣 1 次、扣成功才擲；扣失敗不擲；擲不了或擲骰關閉時次數照扣並提示。
async function verifyUserFeatResourceUse(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {}
    window.__userResourceRolls = [];
    addEventListener("diceroll", event => window.__userResourceRolls.push([event.detail.label, window.TabletopMode?.getBuiltInResourceSpent?.("user-feat-usefeat1-r")]));
  });
  page.on("pageerror", error => errors.push(String(error)));
  const key = "user-feat-usefeat1-r";
  const content = { version: 1, feats: [{ id: "user-feat-usefeat1", name: "銳眼", type: "general",
    effects: [{ name: "銳眼之擊", text: "額外造成傷害。" }, { name: "蠻力", text: "用力。" }],
    resource: { uses: { kind: "fixed", count: 3 }, recover: { short: 0 } },
    actionSeq: 2, actions: [{ n: 1, mode: "bonus", label: "銳眼之擊", level: 1, useResource: true, dice: "1d8+{感知}" },
      { n: 2, mode: "action", label: "蠻力", level: 1, useResource: true, dice: "{力量}d6+2" }] }] };
  const description = mode => page.locator(`#tabletop-action-panel-${mode} .tabletop-action-description`);
  const open = async (mode, optionKey) => {
    await page.click(`#tabletop-action-tab-${mode}`);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="${optionKey}"]`));
  };
  const decision = () => page.getByRole("alertdialog").filter({ hasText: "消耗 1 次銳眼" });
  const use = async mode => {
    await description(mode).locator(".tabletop-action-resource-use").click();
    const dialog = decision();
    await dialog.waitFor();
    return dialog;
  };
  const spent = () => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), key);
  const rolls = () => page.evaluate(() => window.__userResourceRolls);
  const toasts = () => page.locator(".app-toast").allTextContents();
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode && !!window.DiceRoller);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(async content => {
      await applyCharacterWithLibrary({ class: "fighter", level: "4", race: "human", background: "soldier", str: "8", wis: "16",
        "feat-choice-fighter-level-4": "user-feat-usefeat1", __userContent: content });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, content);
    assert.deepEqual(await page.evaluate(key => {
      const spec = getCharacterResourceSpecs({ className: "fighter", level: "4", race: "human" }).find(item => item.key === key);
      return [spec?.label, spec?.maximum, spec?.recoveryNote];
    }, key), ["銳眼", 3, "長休後全回復。"], "the feat resource is a built-in style resource named after the feat");
    await open("bonus", "user-feat-usefeat1-a1");
    assert.equal(await description("bonus").locator(".tabletop-user-dice__roll").count(), 0, "a resource-backed button rolls through 使用能力 instead of its own button");
    assert.equal(await description("bonus").locator(".tabletop-action-resource-status").textContent(), "消耗 1 次銳眼 · 剩餘 3/3");
    let dialog = await use("bonus");
    // 確認視窗的精簡寫法（規劃 21.18）：使用前 → 使用後，骰式不列代入來源。
    assert.match(await dialog.textContent(), /消耗 1 次銳眼（3 → 2），擲 1d8\+3。/u, "the confirmation names the dice");
    assert.doesNotMatch(await dialog.textContent(), /確認後會|目前剩餘|感知 \+3/u, "the confirmation is short");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => window.__userResourceRolls.length === 1);
    assert.deepEqual(await rolls(), [["銳眼之擊 1d8+3（感知 +3）", 1]], "the roll happens after one use is spent");
    // 扣失敗（確認前次數被別處用完）：不擲骰。
    dialog = await use("bonus");
    await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 3, 3), key);
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll(".app-toast"), toast => toast.textContent).some(text => text.includes("資源已變更或已耗盡")));
    assert.equal((await rolls()).length, 1, "a failed spend does not roll");
    // 名稱當骰數、代入後是負數：確認文字先說明，次數照扣，只有提示。
    await page.evaluate(key => TabletopMode.setBuiltInResourceSpent(key, 0, 3), key);
    await open("action", "user-feat-usefeat1-a2");
    dialog = await use("action");
    assert.match(await dialog.textContent(), /消耗 1 次銳眼（3 → 2）；骰數是 −1（力量），不會擲骰。/u);
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll(".app-toast"), toast => toast.textContent).some(text => text.includes("這次沒有骰子可擲。")));
    assert.deepEqual([await spent(), (await rolls()).length], [1, 1], "the use is spent but nothing is rolled");
    // 擲骰功能關閉：次數照扣，提示手動擲。
    await page.evaluate(() => DiceRoller.setEnabled(false));
    await open("bonus", "user-feat-usefeat1-a1");
    dialog = await use("bonus");
    assert.match(await dialog.textContent(), /消耗 1 次銳眼（2 → 1）；擲骰功能已關閉，請手動擲 1d8\+3。/u, "with dice off the confirmation says to roll by hand");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll(".app-toast"), toast => toast.textContent).some(text => text.includes("擲骰功能已關閉，請手動擲 1d8+3（感知 +3）。")));
    assert.deepEqual([await spent(), (await rolls()).length], [2, 1], "with dice off the use is spent and the player rolls by hand");
    await page.evaluate(() => { DiceRoller.setEnabled(true); TabletopMode.setMode("sheet"); });
    assert.deepEqual(errors, [], "user feat resource errors");
  } finally {
    await page.close();
  }
}

// 自訂子職的次數資源與跑團按鈕（規劃 4b、21.18）：資源照職業資源畫（等級表的次數）、按鈕扣這項能力／同子職另一項能力（共用）／職業資源（點數池扣 2 點）、
// 確認視窗的精簡寫法、骰式用 {職業等級}、{武藝骰} 與等級表的欄名；不是那個職業時這些名稱沒有值；使用者文字只當文字。
async function verifyUserSubclassResourceButtons(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {}
    window.__subclassRolls = [];
    addEventListener("diceroll", event => window.__subclassRolls.push(event.detail.label));
  });
  page.on("pageerror", error => errors.push(String(error)));
  page.on("dialog", dialog => { errors.push(`native dialog: ${dialog.message()}`); void dialog.dismiss(); });
  const SC = "user-sc-rustfist";
  const content = { version: 1, feats: [], subclasses: [{
    id: SC, class: "monk", name: "鏽紋拳士", shortName: "鏽紋", featureSeq: 3, tableSeq: 2,
    table: [{ n: 1, label: "鏽紋骰", kind: "die", values: [{ level: 3, value: "d6" }, { level: 6, value: "d8" }, { level: 11, value: "d10" }] },
      { n: 2, label: "鏽紋次數", kind: "number", values: [{ level: 3, value: 2 }, { level: 6, value: 3 }] }],
    features: [
      { n: 1, level: 3, name: "鏽紋刻印", text: "命中時額外造成 {鏽紋骰} 黯蝕傷害（{職業等級} 級）。<img src=x onerror=alert(1)>",
        resource: { uses: { kind: "table", column: 2 }, recover: { short: 0, byLevel: [{ level: 6, short: 1 }] }, label: "<b>鏽紋</b>" },
        actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "啟動鏽紋", level: 3, dice: "{鏽紋骰}", use: { from: "self" } }] },
      { n: 2, level: 3, name: "鏽氣衝擊", text: "造成 {武藝骰}+{職業等級} 黯蝕傷害。",
        actionSeq: 2, actions: [{ n: 2, mode: "action", label: "鏽氣衝擊", level: 3, dice: "{武藝骰}+{職業等級}", use: { from: "class", key: "monk-focus-points", cost: 2 } }] },
      { n: 3, level: 6, name: "鏽紋護壁", text: "盟友被攻擊時用反應。", actionSeq: 1, actions: [{ n: 1, mode: "reaction", label: "鏽紋護壁", level: 6, use: { from: "feature", n: 1 } }] }
    ] }] };
  const description = mode => page.locator(`#tabletop-action-panel-${mode} .tabletop-action-description`);
  const open = async (mode, optionKey) => {
    await page.click(`#tabletop-action-tab-${mode}`);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="${optionKey}"]`));
  };
  const use = async (mode, text) => {
    await description(mode).locator(".tabletop-action-resource-use").click();
    const dialog = page.getByRole("alertdialog").filter({ hasText: text });
    await dialog.waitFor();
    return dialog;
  };
  const spent = key => page.evaluate(resource => TabletopMode.getBuiltInResourceSpent(resource), key);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode && !!window.DiceRoller);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(async content => {
      await applyCharacterWithLibrary({ class: "monk", level: "6", race: "human", background: "soldier", dex: "16", wis: "16", subclass: "user-sc-rustfist", __userContent: content });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, content);
    assert.deepEqual(await page.evaluate(() => getCharacterResourceSpecs({ className: "monk", level: "6", race: "human" })
      .filter(spec => spec.key.startsWith("user-sc-")).map(spec => [spec.key, spec.label, spec.kind, spec.maximum, spec.recoveryNote])),
    [["user-sc-rustfist-f1-r", "<b>鏽紋</b>", "uses", 3, "短休回 1 次，長休全回。"]], "the subclass resource follows the table and the recovery for the class level");
    // 扣這項能力的次數：說明的名稱填數字（骰子可以點），確認視窗精簡，先扣再擲。
    await open("bonus", `${SC}-f1-a1`);
    const bonus = await description("bonus").evaluate(node => ({ text: node.textContent, html: node.querySelector("img, b") !== null,
      dice: Array.from(node.querySelectorAll(".tabletop-dice-expression"), button => button.textContent) }));
    assert(bonus.text.includes("命中時額外造成 1d8 黯蝕傷害（6 級）。<img src=x onerror=alert(1)>") && !bonus.html,
      `the subclass names are filled and user text stays text: ${bonus.text}`);
    assert.deepEqual(bonus.dice, ["1d8"], "the table die in the description can be rolled");
    assert.equal(await description("bonus").locator(".tabletop-action-resource-status").textContent(), "消耗 1 次<b>鏽紋</b> · 剩餘 3/3");
    let dialog = await use("bonus", "消耗 1 次");
    assert.equal((await dialog.locator(".app-dialog__body").textContent()).trim(), "消耗 1 次<b>鏽紋</b>（3 → 2），擲 1d8。", "the short confirmation");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => window.__subclassRolls.length === 1);
    assert.deepEqual([await spent(`${SC}-f1-r`), await page.evaluate(() => window.__subclassRolls)], [1, ["啟動鏽紋 1d8（鏽紋骰 1d8）"]],
      "one use is spent before the roll, and the roll log keeps the source");
    // 共用：別項能力的按鈕扣同一個資源。
    await open("reaction", `${SC}-f3-a1`);
    assert.equal(await description("reaction").locator(".tabletop-action-resource-status").textContent(), "消耗 1 次<b>鏽紋</b> · 剩餘 2/3");
    dialog = await use("reaction", "消耗 1 次");
    assert.equal((await dialog.locator(".app-dialog__body").textContent()).trim(), "消耗 1 次<b>鏽紋</b>（2 → 1）。", "no dice: only the spend");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(key => TabletopMode.getBuiltInResourceSpent(key) === 2, `${SC}-f1-r`);
    // 扣職業資源的點數：專注點一次扣 2 點；不夠時不能用。
    await open("action", `${SC}-f2-a2`);
    assert.equal(await description("action").locator(".tabletop-action-resource-status").textContent(), "消耗 2 點專注點 · 剩餘 6/6");
    dialog = await use("action", "消耗 2 點專注點");
    assert.equal((await dialog.locator(".app-dialog__body").textContent()).trim(), "消耗 2 點專注點（6 → 4），擲 1d8+6。", "a point pool spends 2 points");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => window.__subclassRolls.length === 2);
    assert.deepEqual([await spent("monk-focus-points"), (await page.evaluate(() => window.__subclassRolls))[1]], [2, "鏽氣衝擊 1d8+6（武藝骰 1d8、職業等級 6）"]);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("monk-focus-points", 5, 6));
    await open("bonus", `${SC}-f1-a1`);
    await open("action", `${SC}-f2-a2`);
    assert.deepEqual(await description("action").locator(".tabletop-action-resource-use").evaluate(button => [button.disabled, button.getAttribute("aria-label")]),
      [true, "鏽氣衝擊；專注點不夠"], "with 1 point left a 2-point button cannot be used");
    // 職業資源還沒有（2 級以前沒有專注點）：照樣寫出來但不能用；3 級以前沒有子職按鈕。
    await page.evaluate(() => { document.getElementById("level").value = "3"; document.getElementById("level").dispatchEvent(new Event("change")); });
    assert.deepEqual(await page.evaluate(() => getCharacterResourceSpecs({ className: "monk", level: "3", race: "human" }).find(spec => spec.key === "user-sc-rustfist-f1-r")?.maximum), 2,
      "at level 3 the table gives 2 uses");
    // 不是那個職業時，{職業等級} 等名稱沒有值。
    assert.equal(await page.evaluate(() => UserContent.substituteUserText("{武藝骰}+{職業等級}", UserContent.getUserTextValues(), null)), "{武藝骰}+{職業等級}",
      "without the subclass context the names are left as written");
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.deepEqual(errors, [], "custom subclass resource button errors");
  } finally {
    await page.close();
  }
}

async function verifyUserSubclassActionConfirmation(browser, url) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const editor = await context.newPage();
    const subclassId = "user-sc-cloudday";
    const actionKey = `${subclassId}-f1-a1`;
    const resourceKey = `${subclassId}-f1-r`;
    const library = { version: 1, feats: [], subclasses: [{
      id: subclassId, class: "fighter", name: "雲石守衛", shortName: "雲石", featureSeq: 1,
      features: [{
        n: 1, level: 3, name: "雲石擊", text: "用雲石之力攻擊。",
        resource: { uses: { kind: "fixed", count: 4 }, recover: { short: 0 }, pool: true },
        actionSeq: 1, actions: [{ n: 1, mode: "action", label: "雲石擊", level: 3, dice: "1d6", use: { from: "self", cost: 1 },
          upgrades: [{ level: 5, text: "雲石強度為 {職業等級}。", append: true }, { level: 6, dice: "2d8", cost: 3 }] }]
      }]
    }] };
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.UserContent && window.TabletopMode && window.DiceRoller && window.ActionPanel);
    await page.evaluate(async ({ library, subclassId }) => {
      const saved = await UserContent.replaceLibrary(library);
      if (!saved.ok) throw new Error(`Could not install subclass fixture: ${JSON.stringify(saved)}`);
      applyStateObject({ class: "barbarian", level: "1", race: "human", background: "soldier", str: "14",
        __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 5, subclassId }] } });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, { library, subclassId });
    await gotoWorkspaceSheet(editor, url);
    await editor.waitForFunction(id => window.UserContent?.getState()?.subclasses.some(item => item.id === id), subclassId);
    const panel = page.locator("#tabletop-action-panel-action");
    const option = panel.locator(`[data-action-option-key="${actionKey}"]`);
    const openUse = async () => {
      await expandAction(option);
      await panel.locator(".tabletop-action-resource-use").click();
      const confirmation = page.getByRole("alertdialog").filter({ hasText: "使用雲石擊" });
      await confirmation.waitFor();
      return confirmation;
    };
    const read = () => page.evaluate(key => ({
      used: TabletopMode.getBuiltInResourceSpent(key) || 0,
      history: JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]")
    }), resourceKey);
    const updateAction = changes => editor.evaluate(({ subclassId, changes }) => {
      const library = UserContent.getState();
      const feature = library.subclasses.find(item => item.id === subclassId).features[0];
      if (changes) Object.assign(feature.actions[0], changes);
      else delete feature.actions;
      return UserContent.replaceLibrary(library);
    }, { subclassId, changes });
    const rejected = page.locator(".app-toast__message").filter({ hasText: "這次沒有消耗資源，也沒有擲骰。" });

    await page.click("#tabletop-action-tab-action");
    const description = await page.evaluate(key => ActionPanel.getTabletopOptions("action").find(item => item.key === key).description, actionKey);
    assert.match(description, /用雲石之力攻擊。\s*雲石強度為 5。/u, "子職強化只看所屬職業的等級");
    const before = await read();
    assert.deepEqual(before, { used: 0, history: [] });
    let confirmation = await openUse();
    assert.match(await confirmation.textContent(), /消耗 1 點雲石擊（4 → 3），擲 1d6/u);
    assert.equal((await updateAction({ dice: "1d8", use: { from: "self", cost: 2 } })).ok, true);
    await page.waitForFunction(id => UserContent.getState()?.subclasses.find(item => item.id === id)?.features[0].actions[0].dice === "1d8", subclassId);
    await confirmation.getByRole("button", { name: "使用能力" }).click();
    await rejected.waitFor();
    assert.deepEqual(await read(), before, "the old confirmation cannot spend the old cost or roll either die");
    await page.evaluate(() => AppDialog.dismissToasts());

    confirmation = await openUse();
    assert.match(await confirmation.textContent(), /消耗 2 點雲石擊（4 → 2），擲 1d8/u);
    await confirmation.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length === 1);
    const after = await read();
    assert.deepEqual([after.used, after.history.map(roll => roll.expression)], [2, ["1d8"]]);
    const diceClose = page.locator("#dice-roller-close");
    if (await diceClose.isVisible()) await diceClose.click();

    confirmation = await openUse();
    assert.equal((await updateAction(null)).ok, true);
    await page.waitForFunction(id => {
      const feature = UserContent.getState()?.subclasses.find(item => item.id === id)?.features[0];
      return feature?.resource?.pool === true && !feature.actions;
    }, subclassId);
    await confirmation.getByRole("button", { name: "使用能力" }).click();
    await rejected.waitFor();
    assert.deepEqual(await read(), after, "the deleted action cannot spend its retained resource or roll again");
    await option.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => ActionPanel.getTabletopOptions("action")
      .some(item => item.resourceKey === "fighter-action-surge")), true, "built-in fighter actions remain available");
  } finally {
    await context.close();
  }
  console.log("Custom subclass action confirmation: cross-tab cost, dice and removal passed for a multiclass character.");
}

// 原創擴充的內容檔專長（source: extended）：次數資源與「使用能力」扣次數（useResource）、跑酷高手的攀爬速度（grants.movement）、
// 苦中作樂的工具名額（grants.tools）與道聽塗說的技能選擇提醒；背景給的起源專長也算。
async function verifyOriginalExpansionFeats(browser, url) {
  const page = await browser.newPage(), errors = [];
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const description = mode => page.locator(`#tabletop-action-panel-${mode} .tabletop-action-description`);
  const open = async (mode, optionKey) => {
    await page.click(`#tabletop-action-tab-${mode}`);
    await expandAction(page.locator(`#tabletop-action-panel-${mode} [data-action-option-key="${optionKey}"]`));
  };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.TabletopMode && !!window.ProficiencyCheck);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(() => {
      applyStateObject({ class: "fighter", level: "6", race: "human", background: "storyteller", str: "13", dex: "14", con: "14", hp: "",
        "feat-choice-human-origin": "苦中作樂", "feat-choice-fighter-level-4": "跑酷高手", "feat-choice-fighter-level-6": "生死之交" });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    });
    assert.deepEqual(await page.evaluate(() => ["feat-hearsay", "feat-life-bond", "feat-trace-reader"].map(key => {
      const spec = getCharacterResourceSpecs({ className: "fighter", level: "6", race: "human" }).find(item => item.key === key);
      return spec && [spec.label, spec.maximum, spec.recoveryNote];
    })), [["江湖見聞", 3, "長休後全回復。"], ["赴險相救", 1, "短休或長休後回復。"], undefined],
    "content feat resources appear for selected feats (the background's origin feat too) and not for others");
    // 按鈕：道聽塗說（背景）、苦中作樂（人類起源）、跑酷高手、生死之交；條件式的優勢寫在按鈕說明。
    await open("action", "dynamic-action-feat-hearsay");
    assert.match(await description("action").textContent(), /魅力（遊說）檢定具有優勢/u, "江湖見聞 lists 廣結人脈 in its description");
    assert.equal(await description("action").locator(".tabletop-action-resource-status").textContent(), "消耗 1 次江湖見聞 · 剩餘 3/3");
    await open("action", "dynamic-action-feat-good-cheer");
    assert.match(await description("action").textContent(), /英雄激勵/u);
    await open("movement", "dynamic-movement-feat-freerunner");
    assert.match(await description("movement").textContent(), /最多 15 呎[\s\S]*維持平衡/u, "踏壁而行 includes 險地立足");
    await open("reaction", "dynamic-reaction-feat-life-bond");
    assert.match(await description("reaction").textContent(), /死亡豁免具有優勢/u, "赴險相救 includes 生死一線");
    await description("reaction").locator(".tabletop-action-resource-use").click();
    const dialog = page.getByRole("alertdialog").filter({ hasText: "消耗 1 次赴險相救（1 → 0）。" });
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("feat-life-bond") === 1);
    // 跑酷高手：攀爬速度等於步行速度，跑團速度格第二行與計算說明列出來源。
    assert.equal(await page.evaluate(() => document.querySelector("#tabletop-speed .tabletop-speed-extra")?.textContent), "攀爬 30");
    assert.deepEqual(await page.evaluate(() => getActiveEffectMovement().climb), [{ value: "speed", label: "跑酷高手（專長）" }]);
    // 苦中作樂的工具名額、道聽塗說的技能選擇：技能頁提醒。
    const issues = await page.evaluate(() => ProficiencyCheck.getIssues().map(issue => issue.message));
    assert.ok(issues.includes("苦中作樂：還要填工具 1 項。"), `tool slot reminder: ${issues.join(" / ")}`);
    assert.ok(issues.some(message => message.startsWith("道聽塗說的技能")), `skill choice reminder: ${issues.join(" / ")}`);
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.deepEqual(errors, [], "original expansion feat errors");
  } finally {
    await page.close();
  }
  console.log("Original expansion feats: resources, buttons, climb speed and reminders passed.");
}

// 自訂子職的選項清單（規劃第 19 節 4c）：跑團總覽的提示標題接單選組選的選項、內容接選項說明（從清單選 N 項只接名稱）；
// 按鈕說明列出「已選：」每個選項的名稱與說明（數值填空填數字）；選項的給予（抗性）出現在跑團、來源寫「能力・選項（子職）」。
async function verifyUserSubclassOptionsTabletop(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const SC = "user-sc-rustopt2";
  const content = { version: 1, feats: [], subclasses: [{
    id: SC, class: "fighter", name: "鏽紋劍士", shortName: "鏽紋", featureSeq: 2,
    features: [
      { n: 1, level: 3, name: "鏽紋刻印", text: "你在武器上刻下鏽紋。", summary: "刻在武器上的鏽紋。", hint: { panels: ["overview"] },
        optionSet: { mode: "single", changeOn: "rest", itemSeq: 2, items: [
          { n: 1, name: "灼鏽", text: "命中時 +{力量} 火焰傷害。" }, { n: 2, name: "寒鏽", text: "你對冷凍傷害有抗性。", grants: { resistances: ["cold"] } }] } },
      { n: 2, level: 3, name: "鏽紋戰技", text: "每回合用 1 種戰技。", hint: { panels: ["overview"] }, actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "鏽紋戰技", level: 3 }],
        optionSet: { mode: "learn", count: 2, itemSeq: 3, items: [
          { n: 1, name: "擊退斬", text: "推開 10 呎（DC {力量DC}）。" }, { n: 2, name: "絆腿", text: "目標倒地。" }, { n: 3, name: "佯攻", text: "優勢。" }] } }
    ] }] };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(async ({ content, SC }) => {
      await applyCharacterWithLibrary({ class: "fighter", level: "3", race: "human", background: "soldier", str: "16", subclass: SC, __userContent: content,
        __userContentPicks: { [`${SC}-f1`]: { options: [`${SC}-f1-o2`] }, [`${SC}-f2`]: { options: [`${SC}-f2-o1`, `${SC}-f2-o2`] } } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    }, { content, SC });
    await page.waitForFunction(() => document.getElementById("tabletop-overview-rule-summary").textContent.includes("鏽紋刻印（寒鏽）"));
    const summary = await page.locator("#tabletop-overview-rule-summary").innerText();
    assert.match(summary, /鏽紋刻印（寒鏽）：刻在武器上的鏽紋。你對冷凍傷害有抗性。/u, "the overview hint names the chosen option and adds its text");
    assert.match(summary, /鏽紋戰技：每回合用 1 種戰技。已選：擊退斬、絆腿。/u, "a learned list only adds the names in the overview");
    assert.deepEqual(await page.evaluate(() => getActiveEffectSources().filter(entry => entry.source.kind === "subclass").map(entry => formatEffectSourceLabel(entry.source))),
      ["鏽紋刻印・寒鏽（子職）"], "the chosen option's grant is an effect source");
    assert.match(await page.locator("#tabletop-mode").innerText(), /冷凍/u, "the option's resistance shows on the tabletop");
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await page.click("#tabletop-action-tab-bonus");
    await page.locator(`#tabletop-action-panel-bonus [data-action-option-key="${SC}-f2-a1"]`).click();
    const description = await page.locator("#tabletop-action-panel-bonus .tabletop-action-description").innerText();
    assert.match(description, /每回合用 1 種戰技。[\s\S]*已選：[\s\S]*擊退斬：推開 10 呎（DC 13）。[\s\S]*絆腿：目標倒地。/u,
      `the button lists the chosen options with filled numbers: ${description}`);
    assert.doesNotMatch(description, /佯攻/u, "options that are not chosen stay out");
    // 換選項：跑團文字跟著換（不用重新整理）。
    await page.evaluate(SC => { const input = document.getElementById(`${SC}-f1-o1`); input.checked = true; input.dispatchEvent(new Event("change")); }, SC);
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.waitForFunction(() => document.getElementById("tabletop-overview-rule-summary").textContent.includes("鏽紋刻印（灼鏽）"));
    assert.match(await page.locator("#tabletop-overview-rule-summary").innerText(), /鏽紋刻印（灼鏽）：刻在武器上的鏽紋。命中時 \+3 火焰傷害。/u);
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.deepEqual(errors, [], "subclass option tabletop errors");
  } finally {
    await page.close();
  }
  console.log("Custom subclass options: tabletop hints, button descriptions and option grants passed.");
}

// 自訂魔能祈喚、超魔法（4d）：祈喚的給予經效果來源、給予法術進法術清單、跑團按鈕（來源「魔能祈喚」、數值填空、擲骰）、跑團提示；
// 超魔法在跑團「超魔法」區多一個「使用」按鈕，照「使用能力」的確認視窗扣術法點、有骰式再擲；術法點不夠時停用。範例一律用自創名稱。
async function verifyUserClassOptionsTabletop(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {}
    window.__classOptionRolls = [];
    addEventListener("diceroll", event => window.__classOptionRolls.push(event.detail.label));
  });
  page.on("pageerror", error => errors.push(String(error)));
  const content = { version: 1, feats: [], classOptions: [
    { id: "user-co-rustgaze", kind: "invocation", name: "鏽紋凝視", text: "對一個生物留下鏽痕，傷害 +{魅力}。", prereq: { level: 5 },
      summary: "鏽痕：傷害 +{魅力}。", hint: { panels: ["overview"] }, grants: { darkvision: 60, resistances: ["acid"] }, spell: { id: "detect-magic", use: "at-will" },
      actionSeq: 1, actions: [{ n: 1, mode: "bonus", label: "鏽痕標記", dice: "1d6+{魅力}" }] },
    { id: "user-co-rustcorr", kind: "metamagic", name: "鏽蝕法術", text: "目標 AC 減 1（{魅力} 輪）。", cost: 2, dice: "1d4" }
  ] };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(async content => {
      await applyCharacterWithLibrary({ class: "warlock", level: "5", race: "human", background: "soldier", cha: "16", __userContent: content,
        __userClassOptions: { invocations: ["user-co-rustgaze"] } });
    }, content);
    assert.deepEqual(await page.evaluate(() => [getActiveEffectSources().filter(entry => entry.source.kind === "invocation").map(entry => [formatEffectSourceLabel(entry.source), entry.effects]),
      SpellManagement.getEntries().filter(entry => entry.spellId === "detect-magic").map(entry => [entry.spellSource, entry.sourceLabel, entry.castMode])]),
    [[["鏽紋凝視（魔能祈喚）", { resistances: ["acid"], darkvision: 60 }]], [["eldritch-invocation", "來源：魔能祈喚（鏽紋凝視）", "at-will"]]],
    "a chosen custom invocation grants its effects and its spell through the invocation source");
    await page.evaluate(() => { TabletopMode.setMode("tabletop"); TabletopMode.setPanel("overview"); });
    await page.waitForFunction(() => document.getElementById("tabletop-overview-rule-summary")?.textContent.includes("鏽紋凝視"));
    assert.match(await page.locator("#tabletop-overview-rule-summary").innerText(), /鏽紋凝視：鏽痕：傷害 \+?3。/u, "the invocation hint fills numbers on the overview");
    assert.match(await page.locator("#tabletop-mode").innerText(), /強酸/u, "the granted resistance shows on the tabletop");
    await page.evaluate(() => TabletopMode.setPanel("actions"));
    await page.click("#tabletop-action-tab-bonus");
    const button = page.locator('#tabletop-action-panel-bonus [data-action-option-key="user-co-rustgaze-a1"]');
    assert.equal((await button.innerText()).replace(/\s+/gu, ""), "鏽痕標記魔能祈喚", "the invocation button is tagged like built-in invocations");
    await button.click();
    const description = page.locator("#tabletop-action-panel-bonus .tabletop-action-description");
    assert.match(await description.innerText(), /對一個生物留下鏽痕，傷害 \+3。/u, "the button description is the invocation text with filled numbers");
    await description.locator(".tabletop-user-dice__roll").click();
    await page.waitForFunction(() => window.__classOptionRolls.length === 1);
    assert.equal(await page.evaluate(() => window.__classOptionRolls[0]), "鏽痕標記 1d6+3（魅力 +3）", "the button rolls with the warlock's numbers");
    // 超魔法：術士 5 級，術法點 5；「使用」扣 2 點並擲 1d4。
    await page.evaluate(async () => {
      TabletopMode.setMode("sheet");
      await applyCharacterWithLibrary({ class: "sorcerer", level: "5", race: "human", background: "soldier", cha: "16", "metamagic-option-1": true,
        __userClassOptions: { metamagic: ["user-co-rustcorr"] } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
    });
    const card = page.locator("#tabletop-metamagic-options .tabletop-metamagic-option--custom");
    await card.waitFor();
    assert.deepEqual(await card.evaluate(node => [node.querySelector("strong").textContent, node.querySelector(".content-user-tag").textContent,
      node.querySelector(".tabletop-metamagic-option__text").textContent, node.querySelector(".tabletop-action-resource-status").textContent]),
    ["鏽蝕法術", "自創", "目標 AC 減 1（3 輪）。", "消耗 2 點術法點 · 剩餘 5/5"], "the custom metamagic card fills numbers and shows the cost");
    // 內建超魔法也有「使用」（內容檔的 cost）：謹慎法術扣 1 點。
    assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll("#tabletop-metamagic-options .tabletop-metamagic-option:not(.tabletop-metamagic-option--custom)"),
      node => [node.querySelector("strong").textContent, node.querySelector(".tabletop-action-resource-status")?.textContent || ""])),
    [["謹慎法術", "消耗 1 點術法點 · 剩餘 5/5"]], "built-in metamagic has a use button with the content-file cost");
    await card.getByRole("button", { name: /^使用鏽蝕法術/u }).click();
    const dialog = page.locator('.app-dialog[aria-hidden="false"]').last();
    await dialog.waitFor();
    assert.equal((await dialog.locator(".app-dialog__body").textContent()).trim(), "消耗 2 點術法點（5 → 3），擲 1d4。", "the confirmation uses the short form");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    await page.waitForFunction(() => TabletopMode.getBuiltInResourceSpent("sorcerer-sorcery-points") === 2 && window.__classOptionRolls.length === 2);
    assert.equal(await page.evaluate(() => window.__classOptionRolls[1]), "鏽蝕法術 1d4", "the dice roll after spending");
    await page.waitForFunction(() => document.querySelector("#tabletop-metamagic-options .tabletop-metamagic-option--custom .tabletop-action-resource-status")?.textContent === "消耗 2 點術法點 · 剩餘 3/5");
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 4, 5));
    await page.evaluate(() => { TabletopMode.setPanel("actions"); TabletopMode.setPanel("spells"); });
    await page.waitForFunction(() => document.querySelector("#tabletop-metamagic-options .tabletop-metamagic-option--custom button")?.disabled === true, null, { timeout: 3000 })
      .catch(() => assert.fail("too few points disable the button"));
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    await page.evaluate(async () => {
      await applyCharacterWithLibrary({ class: "sorcerer", level: "20", race: "human", background: "soldier", cha: "16",
        "metamagic-option-1": true, __userClassOptions: { metamagic: ["user-co-rustcorr"] } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
    });
    const free = card.getByRole("button", { name: /^免消耗使用鏽蝕法術/u });
    await card.waitFor();
    assert.equal(await free.count(), 0, "Arcane Apotheosis requires active Innate Sorcery");
    assert.equal(await page.evaluate(() => TabletopMode.startState("sorcerer-innate-sorcery").ok), true);
    await free.waitFor();
    assert.equal(await card.locator(".tabletop-action-resource-use").innerText(), "花 2 點使用");
    await checkOperationArea(card, 1);
    await page.setViewportSize({ width: 360, height: 844 });
    await checkOperationArea(card, 1);
    await free.click();
    await dialog.getByRole("button", { name: "免消耗使用" }).click();
    await page.waitForFunction(() => window.__classOptionRolls.length === 3);
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("sorcerer-sorcery-points") || 0), 0);
    assert.deepEqual(errors, [], "custom class option tabletop errors");
  } finally {
    await page.close();
  }
  console.log("Custom invocations and metamagic: grants, spells, buttons, hints and sorcery point use passed.");
}

// 給予法術在跑團（5b，規劃 21.27）：來源自己的施法屬性和角色卡不同時，法術詳情與施法視窗多一行「施法屬性：智力・豁免 DC 14・攻擊 +6」，
// 自動擲骰的攻擊用那一組數字；和角色卡相同時不多寫；免費次數照現有（每長休 1 次）。
async function verifyUserGrantedSpellsTabletop(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => {
    try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {}
    window.__grantedRolls = [];
    addEventListener("diceroll", event => window.__grantedRolls.push([event.detail.label, event.detail.expression]));
  });
  page.on("pageerror", error => errors.push(String(error)));
  const content = { version: 1,
    feats: [{ id: "user-feat-grants02", name: "林語者", type: "general", effects: [{ name: "林中低語", text: "你學會迷蹤步。" }],
      spellSeq: 1, spells: [{ n: 1, spell: "misty-step", use: "longRest" }], spellAbility: { kind: "fixed", ability: "wis" } }],
    races: [{ id: "user-race-grants02", name: "林語族", creatureType: "人型生物", sizes: ["中型"], speed: 30, traitSeq: 1,
      traits: [{ n: 1, level: 1, name: "火花天賦", text: "你會一個法師戲法。", spellSeq: 2,
        spells: [{ n: 1, pick: { ring: 0, classes: ["wizard"] }, use: "prepared" }, { n: 2, spell: "custom-spell-ember001", use: "longRest" }],
        spellAbility: { kind: "fixed", ability: "int" } }] }],
    spells: [{ spellId: "custom-spell-ember001", nameZh: "餘燼之觸", level: 1, school: "塑能", castingTime: "action", castingTimeText: "", ritual: false,
      rangeType: "touch", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "", duration: "instant", durationText: "",
      concentration: false, description: "目標進行敏捷豁免，DC {法術DC}。\n近戰法術攻擊 {法術命中}，命中造成 1d6+{法術命中} 火焰傷害。", classes: ["wizard"] }] };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.UserContent && !!window.TabletopMode && !!window.DiceRoller);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(async content => {
      await applyCharacterWithLibrary({ class: "ranger", level: "5", race: "user-race-grants02", background: "sage", int: "16", wis: "12", dex: "14",
        "spellcasting-ability": "wis", "derived-feat-ranger-level-4": "user-feat-grants02", __userContentPicks: { "user-race-grants02-t1": { spell1: ["fire-bolt"] } }, __userContent: content });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("spells");
    }, content);
    const detail = async spellId => {
      await page.locator(`#tabletop-mode [data-spell-id="${spellId}"]`).first().click();
      const dialog = page.locator('.app-dialog[aria-hidden="false"]').last();
      await dialog.waitFor();
      return dialog;
    };
    let dialog = await detail("fire-bolt");
    assert.deepEqual(await dialog.locator(".tabletop-spell-detail__source").allTextContents(), ["來源：火花天賦（林語族）", "施法屬性：智力・豁免 DC 14・攻擊 +6"],
      "a source with its own casting ability shows its DC and attack");
    await dialog.locator(".app-dialog__button--primary").click();
    await page.waitForFunction(() => window.__grantedRolls.length >= 1);
    assert.deepEqual(await page.evaluate(() => window.__grantedRolls[0]), ["火焰箭｜遠程法術命中檢定", "1d20+6"], "the attack roll uses the source's ability, not the sheet's");
    // 迷蹤步：施法屬性和角色卡一樣（感知），不多寫那一行；施法視窗照現有的免費次數。
    await page.locator('.app-dialog[aria-hidden="false"]').last().getByRole("button", { name: "未命中", exact: true }).click();
    await page.locator('.app-dialog[aria-hidden="false"]').last().getByRole("button", { name: "完成", exact: true }).click();
    await page.locator(".app-dialog").waitFor({ state: "detached" });
    dialog = await detail("misty-step");
    assert.deepEqual(await dialog.locator(".tabletop-spell-detail__source").allTextContents(), ["來源：林語者（專長）"], "the same ability as the sheet adds no line");
    await dialog.locator(".app-dialog__button--primary").click();
    const cast = page.locator('.app-dialog[aria-hidden="false"]').last();
    await cast.locator(".tabletop-cast-summary").waitFor();
    const summary = await cast.locator(".tabletop-cast-summary__row").allTextContents();
    assert(summary.includes("消耗1 次免費施法（1 → 0），不消耗法術位") && !summary.some(row => row.startsWith("施法屬性")), `free uses as before, no ability row: ${summary.join(" / ")}`);
    await cast.getByRole("button", { name: "取消" }).click();
    // 經給予法術拿到的自創法術：詳情多一行施法屬性，敘述的 {法術DC}／{法術命中}（含骰式）也用來源的數字（角色卡是 DC 12、+4）。
    await page.waitForFunction(() => !document.querySelector('.app-dialog[aria-hidden="false"]'));
    dialog = await detail("custom-spell-ember001");
    assert.deepEqual([await dialog.locator(".tabletop-spell-detail__ability").textContent(),
      (await dialog.locator(".tabletop-custom-spell-description").innerText()).split("\n").map(line => line.trim()).filter(Boolean),
      await dialog.locator(".tabletop-custom-spell-description button").allTextContents()],
    ["施法屬性：智力・豁免 DC 14・攻擊 +6", ["目標進行敏捷豁免，DC 14。", "近戰法術攻擊 +6，命中造成 1d6+6 火焰傷害。"], ["1d6+6"]],
    "a granted custom spell fills {法術DC} and {法術命中} with the source's ability");
    await dialog.getByRole("button", { name: "關閉", exact: true }).click();
    await page.evaluate(() => TabletopMode.setMode("sheet"));
    assert.deepEqual(errors, [], "granted spell tabletop errors");
  } finally {
    await page.close();
  }
  console.log("Granted spells on the tabletop: own casting ability numbers in the detail and the attack roll passed.");
}

// 魔力泉源的轉換視窗（4d-2，規劃 21.22）：說明下方「術法點 剩餘 N/M［轉換］」；兩區一環一列、停用原因；
// 轉成術法點會超過上限時照樣可以按，列表寫浪費幾點與「請問 DM」，按下去先跳確認視窗；訊息在視窗最下面一行。
async function verifyFontOfMagicDialog(browser, url) {
  const page = await browser.newPage(), errors = [];
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.TabletopMode);
    await page.evaluate(() => { document.getElementById("legal-modal")?.style.setProperty("display", "none"); });
    await page.evaluate(() => {
      applyStateObject({ class: "sorcerer", level: "7", race: "human", background: "soldier", cha: "16", __spellSlotsUsed: { "1": 2, "2": 3 } });
      TabletopMode.setMode("tabletop");
      TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 3, 7);
      TabletopMode.setPanel("actions");
    });
    await page.click("#tabletop-action-tab-bonus");
    await page.locator('#tabletop-action-panel-bonus [data-action-option-key="dynamic-bonus-class-i5lemn"]').click();
    const control = page.locator("#tabletop-action-panel-bonus .tabletop-font-of-magic-control");
    assert.equal(await control.locator(".tabletop-action-resource-status").textContent(), "術法點 剩餘 4/7", "the control shows the points left");
    await control.getByRole("button", { name: /^開啟魔力泉源的轉換視窗/u }).click();
    const dialog = page.locator('.app-dialog[data-variant="font-of-magic"]');
    await dialog.waitFor();
    const rows = () => dialog.locator(".tabletop-font-of-magic__row").evaluateAll(items => items.map(item =>
      [item.querySelector(".tabletop-font-of-magic__ring").textContent, Array.from(item.querySelectorAll(".tabletop-font-of-magic__main small"), small => small.textContent).join("｜"),
        item.querySelector("button").disabled]));
    assert.deepEqual(await rows(), [
      ["一環", "法術位剩 2/4・換後 5/7 點", false],
      ["二環", "二環法術位都用完了", true],
      ["三環", "法術位剩 3/3・換後 7/7 點", false],
      ["四環", "法術位剩 1/1・換後 7/7 點，浪費 1 點｜⚠ 點數溢出能否轉換，請問DM", false],
      ["一環", "術士 2 級起・換後剩 2/7 點・補回 1 格已用的", false],
      ["二環", "術士 3 級起・換後剩 1/7 點・補回 1 格已用的", false],
      ["三環", "術法點不夠（要 5 點，剩 4 點）", true],
      ["四環", "術法點不夠（要 6 點，剩 4 點）", true],
      ["五環", "術士 9 級起（目前 7 級）", true]], "each ring is one row with its reason when disabled");
    assert.deepEqual(await dialog.locator(".tabletop-font-of-magic__intro li").allTextContents(), ["術法點最多 7 點，長休後回滿。",
      "法術位換點數：幾環換幾點，不用動作。", "點數換法術位：用附贈動作，照下表扣點，最高 5 環；換來的法術位長休後消失。"], "three short lines explain the rules");
    assert.equal(await dialog.locator(".tabletop-font-of-magic__main strong").textContent(), "浪費 1 點", "the wasted points are bold");
    await dialog.locator('[data-font-of-magic="points-1"]').click();
    assert.equal(await dialog.locator(".tabletop-font-of-magic__status").textContent(), "用 1 個一環法術位換 1 點術法點（4 → 5）。無需動作。");
    await dialog.locator('[data-font-of-magic="slot-3"]').click();
    assert.equal(await dialog.locator(".tabletop-font-of-magic__status").textContent(), "花 5 點術法點（5 → 0），生成 1 個三環法術位（臨時，長休後消散）。這是附贈動作。");
    assert.deepEqual(await page.evaluate(() => [collectStateObject().createdSpellSlots, collectStateObject().__spellSlotsUsed]),
      [{ "3": { count: 1, used: 0 } }, { "1": 3, "2": 3 }], "converting checks a slot; creating for a full ring adds a temporary slot");
    assert.equal((await rows())[2][1], "法術位剩 3/3＋臨時 1・先用臨時的・換後 3/7 點", "the temporary slot is listed and used first");
    // 會超過上限：確認視窗，取消就不動。
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("sorcerer-sorcery-points", 2, 7));
    await dialog.getByRole("button", { name: "完成" }).click();
    await page.waitForFunction(() => document.querySelector(".tabletop-font-of-magic-control .tabletop-action-resource-status")?.textContent === "術法點 剩餘 5/7");
    await page.waitForFunction(() => document.activeElement?.textContent === "轉換", null, { timeout: 3000 }).catch(() => assert.fail("focus returns to the convert button"));
    await control.locator("button").click();
    await dialog.waitFor();
    await dialog.locator('[data-font-of-magic="points-3"]').click();
    const confirm = page.locator('.app-dialog[aria-hidden="false"]').last();
    await confirm.getByRole("button", { name: "取消" }).waitFor();
    assert.deepEqual([await confirm.locator(".app-dialog__header h2").textContent(),
      await confirm.locator(".tabletop-font-of-magic-confirm > p").allTextContents(),
      (await confirm.locator(".tabletop-font-of-magic-confirm__warning").innerText()).split("\n").map(line => line.trim()).filter(Boolean)],
    ["三環法術位換點數", ["三環法術位 −1", "術法點 5 → 7（滿了，浪費 1 點）"],
      ["⚠ 規則寫『術法點不能超過上限』，這句有兩種讀法：", "可以轉，多的點數作廢", "不能轉", "每一桌的判法都不同，按鈕轉換之前，先詢問你的 DM。"]],
    "the confirmation lists the change on two lines, then the two readings of the rule");
    await confirm.getByRole("button", { name: "取消" }).click();
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("sorcerer-sorcery-points")), 2, "cancelling changes nothing");
    await dialog.locator('[data-font-of-magic="points-3"]').click();
    await page.locator('.app-dialog[aria-hidden="false"]').last().getByRole("button", { name: "轉換" }).click();
    await page.waitForFunction(() => document.querySelector(".tabletop-font-of-magic__status")?.textContent.startsWith("用 1 個三環"));
    assert.equal(await dialog.locator(".tabletop-font-of-magic__status").textContent(), "用 1 個三環法術位換 3 點術法點（5 → 7，上限），浪費 1 點。無需動作。");
    assert.deepEqual(await page.evaluate(() => [collectStateObject().createdSpellSlots, TabletopMode.getBuiltInResourceSpent("sorcerer-sorcery-points")]),
      [{ "3": { count: 1, used: 1 } }, 0], "the confirmed conversion uses the temporary slot and fills the pool");
    await dialog.getByRole("button", { name: "完成" }).click();
    // 跑團法術頁：虛線的臨時格與說明；勾選改的是臨時格的數量。
    await page.evaluate(() => TabletopMode.setPanel("spells"));
    const created = page.locator("#tabletop-spell-slots .tabletop-created-slot");
    await created.waitFor();
    assert.deepEqual([await created.count(), await created.isChecked(), await page.locator(".tabletop-created-slot-note").isVisible()], [1, true, true]);
    await created.uncheck();
    assert.deepEqual(await page.evaluate(() => collectStateObject().createdSpellSlots), { "3": { count: 1, used: 0 } }, "unticking the temporary slot frees it");
    // 不是術士就沒有。
    await page.evaluate(() => { TabletopMode.setMode("sheet"); applyStateObject({ class: "wizard", level: "7", race: "human", background: "soldier" }); });
    assert.equal(await page.evaluate(() => TabletopMode.getFontOfMagicContext().available), false, "other classes have no Font of Magic");
    assert.deepEqual(errors, [], "font of magic dialog errors");
  } finally {
    await page.close();
  }
  console.log("Font of Magic dialog: rows, reasons, overflow confirmation, temporary slots and messages passed.");
}

// B 層固定加值（第 7 步 7a）：自訂專長給的 AC 加值、無甲 AC、中甲敏捷上限、速度加值、最大 HP 算進角色卡的數字與計算說明；
// 條件看護甲與盾牌；同一個來源只算一次；子職的每級 HP 照職業等級；沒有新欄位的作品數字不變。
async function verifyUserFixedBonuses(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const feat = (id, name, grants, type = "general") => ({ id, name, type, grants, effects: [{ name, text: "測試用。" }] });
  const library = { version: 1, feats: [
    feat("user-feat-ironwall", "鐵壁架勢", { acBonus: { value: "proficiency", condition: "armor" }, unarmoredAc: { ability: "con", condition: "noArmor" },
      mediumArmorDexMax: 3, speedBonus: { value: 10, condition: "notHeavyArmor" }, hitPoints: { perLevel: 2 } }, "style"),
    feat("user-feat-stoneskn", "石膚", { acBonus: { value: 1, condition: "noShield" }, speedBonus: { value: 5, condition: "unarmored" }, hitPoints: { fixed: 5 } }),
    feat("user-feat-oldnight", "夜視", { darkvision: 60 }, "style")] };
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, class: "fighter", level: "5", race: "human", background: "soldier",
    str: "16", dex: "18", con: "14", int: "10", wis: "12", cha: "8", "auto-calculate-key-stats-toggle": true, mainHand: "", offHand: "", armor: "", __userContent: library };
  const numbers = () => page.evaluate(() => ["ac-display", "hp-display", "speed-display"].map(id => document.getElementById(id).value));
  const tipRows = id => page.evaluate(id => {
    const tip = getCalculationTip(document.getElementById(id));
    return { summary: tip.summary || "", rows: tip.rows.map(row => [row.label, row.detail || "", row.value].join(" ")), notes: tip.notes || [] };
  }, id);
  const apply = state => page.evaluate(state => applyCharacterWithLibrary(state), { ...base, ...state });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.UserContent && !!window.TabletopMode && !!window.MagicItemCatalog);
    // 沒有新欄位的作品（只給黑暗視覺）：數字和沒有專長時一樣。
    await apply({});
    const plain = await numbers();
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-oldnight" });
    assert.deepEqual(await numbers(), plain, "a work without fixed bonuses leaves AC, HP and speed unchanged");
    assert.deepEqual(plain, ["14", "44", "30"], "baseline numbers");

    // 沒穿護甲：無甲 AC（10＋敏捷＋體質 16）比一般（14）高，石膚沒拿盾牌 +1；HP 每級 +2、固定 +5；速度 +10（沒穿重甲）+5（沒穿護甲也沒拿盾牌）。
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-ironwall", "derived-feat-fighter-level-4": "user-feat-stoneskn" });
    assert.deepEqual(await numbers(), ["17", "59", "45"], "unarmored: the custom unarmored AC wins, and HP and speed bonuses add up");
    assert.deepEqual(await tipRows("ac-display"), { summary: "沒穿護甲，用鐵壁架勢（專長）的算法：10 ＋ 敏捷調整值 ＋ 體質調整值。",
      rows: ["基礎 鐵壁架勢（專長） 10", "敏捷調整值  +4", "體質調整值  +2", "石膚 專長：沒拿盾牌時 +1"], notes: ["沒採用的算法：一般（10＋敏捷）14。"] },
    "the AC explanation names the adopted formula, each bonus's source and the unused formula");
    assert.deepEqual((await tipRows("hp-display")).rows.slice(3), ["鐵壁架勢 專長：每級 +2 10", "石膚 專長：固定 +5 5"], "HP rows name the source");
    assert.deepEqual((await tipRows("speed-display")).rows, ["基礎速度 種族：人類 30 呎", "鐵壁架勢 專長：沒穿重甲時 +10 呎", "石膚 專長：沒穿護甲也沒拿盾牌時 +5 呎"],
      "speed rows name the source and the condition");
    await page.click("#ac-display");
    const dialog = page.locator('.app-dialog[data-variant="calculation"]');
    await dialog.waitFor();
    assert.equal(await dialog.getByText("沒採用的算法：一般（10＋敏捷）14。", { exact: true }).count(), 1, "the dialog shows the unused formula");
    await dialog.locator(".app-dialog__button--primary").click();

    // 中甲：敏捷最多 +3、穿著護甲時 +熟練加值；石膚的速度（沒穿護甲也沒拿盾牌）不算。
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-ironwall", "derived-feat-fighter-level-4": "user-feat-stoneskn", armor: "鱗甲" });
    assert.deepEqual(await numbers(), ["21", "59", "40"], "medium armor: dex up to +3, the armor bonus and no unarmored speed");
    const medium = await tipRows("ac-display");
    assert.deepEqual([medium.summary, medium.rows, medium.notes], ["穿著鱗甲（中甲）：護甲的 AC ＋ 敏捷調整值，敏捷最多加 3（鐵壁架勢（專長））。",
      ["鱗甲（中甲）  14", "敏捷調整值 敏捷調整值 +4，中甲最多 +3（鐵壁架勢（專長）） +3", "鐵壁架勢 專長：熟練加值，穿著護甲時 +3", "石膚 專長：沒拿盾牌時 +1"], []],
    "medium armor explanation");
    // 重甲：沒穿重甲的速度不算；拿盾牌：沒拿盾牌的 AC 不算。
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-ironwall", "derived-feat-fighter-level-4": "user-feat-stoneskn", armor: "鎖子甲", offHand: "盾牌" });
    assert.deepEqual(await numbers(), ["21", "59", "30"], "heavy armor and a shield: 16 + shield 2 + proficiency 3, and no speed bonus");

    // 同一個來源只算一次；子職的每級 HP 照職業等級並寫出職業。
    const repeated = await page.evaluate(() => {
      const source = { source: { kind: "feat", id: "user-feat-ironwall", label: "鐵壁架勢" }, effects: { acBonus: { value: 2 } } };
      const subclassId = getCharacterClassEntries()[0].subclassId;
      return { list: getActiveEffectBonusList("acBonus", {}, [source, source]).map(item => item.value),
        hp: getActiveEffectHitPoints([{ source: { kind: "subclass", id: `${subclassId}-f1`, label: "鐵壁" }, effects: { hitPoints: { perLevel: 1 } } }]) };
    });
    assert.deepEqual(repeated, { list: [2], hp: [{ name: "鐵壁", kindLabel: "子職", perLevel: 1, classLevel: 5, classLabel: "戰士" }] },
      "a repeated source counts once; subclass HP follows the class level");
    assert.deepEqual(await page.evaluate(() => getCharacterMaxHpBreakdown({ className: "fighter", level: "5", constitutionScore: "14", race: "human",
      effectHitPoints: [{ name: "鐵壁", kindLabel: "子職", perLevel: 1, classLevel: 5, classLabel: "戰士" }] }).rows.at(-1)),
    { label: "鐵壁", detail: "子職：每級 +1（戰士等級）", expression: "1 × 5", value: 5 }, "subclass HP row");
    // 內建專長改走內容檔的給予（防禦、強韌體魄、迅捷步法）：數字和以前寫死時一樣，計算說明寫「專長」。
    const builtin = async (extra) => { await apply({ __userContent: { version: 1, feats: [] }, ...extra }); return numbers(); };
    assert.deepEqual(await builtin({ "derived-feat-fighting-style-fighter": "防禦", armor: "鱗甲" }), ["17", "44", "30"], "Defense: medium armor 14 + 2 + 1");
    assert.deepEqual((await tipRows("ac-display")).rows.at(-1), "防禦 專長：穿著護甲時 +1", "Defense row");
    assert.deepEqual(await builtin({ "derived-feat-fighting-style-fighter": "防禦" }), ["14", "44", "30"], "Defense adds nothing without armor");
    assert.deepEqual(await builtin({ "derived-feat-fighter-level-4": "強韌體魄" }), ["14", "54", "30"], "Sturdy Physique: 2 HP per level");
    assert.deepEqual((await tipRows("hp-display")).rows.at(-1), "強韌體魄 專長：每級 +2 10", "Sturdy Physique row");
    assert.deepEqual(await builtin({ "derived-feat-fighter-level-4": "迅捷步法" }), ["14", "44", "40"], "Swift Footwork: speed +10");
    assert.deepEqual((await tipRows("speed-display")).rows.at(-1), "迅捷步法 專長 +10 呎", "Swift Footwork row");
    assert.deepEqual(await builtin({ "derived-feat-fighter-level-4": "迅捷步法", dex: "12", con: "12" }), ["11", "39", "30"], "an unusable Swift Footwork adds nothing");
    assert.deepEqual(errors, [], "no page errors");
  } finally {
    await page.close();
  }
  console.log("Fixed bonuses: AC, unarmored AC, medium armor dex cap, speed and HP passed; built-in Defense, Sturdy Physique and Swift Footwork unchanged.");
}

// B 層固定加值（第 7 步 7b）：豁免、檢定（指定技能或所有屬性檢定，所有屬性檢定也加先攻）、先攻、攻擊（近戰、遠程、所有武器含徒手）、法術命中與 DC；
// 小浮層寫「名稱（種類・說明）」；同一個來源只算一次；沒有新欄位的作品數字不變。
async function verifyUserCheckAttackBonuses(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const feat = (id, name, grants, type = "general") => ({ id, name, type, grants, effects: [{ name, text: "測試用。" }] });
  const library = { version: 1, feats: [
    feat("user-feat-oathbnd1", "守誓之心", { saveBonus: { value: { ability: "cha", minimum: 1 } }, checkBonus: { value: 2, skills: ["察覺", "求生"] },
      initiativeBonus: { value: "proficiency" }, attackBonus: { attack: 1, damage: 1, weapons: "melee" }, spellBonus: { attack: 1, dc: 2 } }, "style"),
    feat("user-feat-luckyone", "好運", { checkBonus: { value: 1 }, saveBonus: { value: 2, saves: ["wis"] }, attackBonus: { attack: "proficiency", weapons: "ranged" } }),
    feat("user-feat-oldnight", "夜視", { darkvision: 60 }, "style")] };
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, class: "fighter", level: "5", race: "human", background: "soldier",
    str: "16", dex: "14", con: "14", int: "10", wis: "12", cha: "8", "spellcasting-ability": "int", "auto-calculate-key-stats-toggle": true,
    mainHand: "長劍", offHand: "", armor: "", __userContent: library };
  const numbers = () => page.evaluate(() => [...["save-str", "save-wis", "save-cha", "skill-察覺", "skill-運動", "initiative-input", "atk-main-hit", "atk-main-dmg",
    "spell-save-dc", "spell-attack-bonus"].map(id => document.getElementById(id).value)]);
  const popup = id => page.evaluate(id => getCalculationTip(document.getElementById(id)).rows.map(row => `${row.label} ${row.value}`), id);
  const apply = state => page.evaluate(state => applyCharacterWithLibrary(state), { ...base, ...state });
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.UserContent && !!window.TabletopMode && !!window.MagicItemCatalog);
    await apply({});
    const plain = await numbers();
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-oldnight" });
    assert.deepEqual(await numbers(), plain, "a work without fixed bonuses leaves saves, skills, initiative, attacks and spell numbers unchanged");
    assert.deepEqual(plain, ["+3", "+1", "-1", "+1", "+3", "+2", "+6", "1d10+3揮砍", "11", "+3"], "baseline numbers");
    // 守誓之心：全部豁免 +魅力（至少 +1）、察覺 +2、先攻 +熟練、近戰命中與傷害 +1、法術 +1／DC +2；好運：所有屬性檢定 +1（也加先攻）、感知豁免 +2、遠程命中 +熟練。
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-oathbnd1", "derived-feat-fighter-level-4": "user-feat-luckyone" });
    assert.deepEqual(await numbers(), ["+4", "+4", "0", "+4", "+4", "+6", "+7", "1d10+4揮砍", "13", "+4"], "the bonuses add to every number they cover");
    assert.deepEqual([await popup("save-cha"), await popup("save-wis"), await popup("skill-察覺"), await popup("initiative-input")], [
      ["魅力調整值 -1", "守誓之心（專長・魅力調整值，至少 +1） +1"],
      ["感知調整值 +1", "守誓之心（專長・魅力調整值，至少 +1） +1", "好運（專長） +2"],
      ["感知調整值 +1", "守誓之心（專長） +2", "好運（專長） +1"],
      ["敏捷調整值 +2", "守誓之心（專長・熟練加值） +3", "好運（專長） +1"]], "popups name each source, its kind and how the value is worked out");
    assert.deepEqual([await popup("atk-main-hit"), await popup("atk-main-dmg"), await popup("spell-save-dc")], [
      ["力量調整值 +3", "熟練加值 +3", "守誓之心（專長・近戰） +1"],
      ["武器傷害（兩用，雙手） 1d10", "力量調整值 +3", "守誓之心（專長・近戰） +1", "傷害類型 揮砍"],
      ["基礎 8", "熟練加值（5 級） +3", "智力調整值（施法屬性） +0", "守誓之心（專長） +2"]], "attack and spell popups list the effect sources");
    // 遠程武器：只加遠程那一項（+熟練加值），不加近戰的。徒手算近戰。
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-oathbnd1", "derived-feat-fighter-level-4": "user-feat-luckyone", mainHand: "長弓" });
    assert.deepEqual(await page.evaluate(() => [document.getElementById("atk-main-hit").value, document.getElementById("atk-main-dmg").value]), ["+8", "1d8+2穿刺"],
      "a ranged weapon gets only the ranged bonus");
    assert.deepEqual(await popup("atk-main-hit"), ["敏捷調整值 +2", "熟練加值 +3", "好運（專長・遠程・熟練加值） +3"], "the ranged popup names the range and the value");
    await apply({ "derived-feat-fighting-style-fighter": "user-feat-oathbnd1", mainHand: "徒手" });
    assert.deepEqual(await page.evaluate(() => [document.getElementById("atk-main-hit").value, document.getElementById("atk-main-dmg").value]), ["+7", "5鈍擊"],
      "an unarmed strike counts as melee");
    // 同一個來源只算一次。
    assert.deepEqual(await page.evaluate(() => {
      const source = { source: { kind: "feat", id: "user-feat-oathbnd1", label: "守誓之心" }, effects: { checkBonus: { value: 2 } } };
      return getActiveEffectTargetedBonuses("checkBonus", "skills", "察覺", {}, [source, source]).map(item => item.value);
    }), [2], "a repeated source counts once");
    // 箭術改走內容檔的給予：遠程武器命中 +2（數字同以前寫死時），近戰武器、投擲的臨時武器不加；浮層寫「箭術（專長・遠程）」。
    const archery = async mainHand => { await apply({ __userContent: { version: 1, feats: [] }, "derived-feat-fighting-style-fighter": "箭術", mainHand }); return page.evaluate(() => document.getElementById("atk-main-hit").value); };
    assert.deepEqual([await archery("長弓"), await archery("長劍")], ["+7", "+6"], "Archery adds +2 to ranged weapons only");
    assert.deepEqual(await popup("atk-main-hit"), ["力量調整值 +3", "熟練加值 +3"], "no Archery row for a melee weapon");
    await archery("長弓");
    assert.deepEqual(await popup("atk-main-hit"), ["敏捷調整值 +2", "熟練加值 +3", "箭術（專長・遠程） +2"], "Archery row");
    assert.deepEqual(errors, [], "no page errors");
  } finally {
    await page.close();
  }
  console.log("Fixed bonuses 7b: saves, checks, initiative, attacks and spell numbers passed; built-in Archery unchanged.");
}

async function verifyToggleNumericalEffects(browser, url) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.TabletopStates && document.readyState === "complete");
    await page.locator("#legal-close-btn").evaluate(button => button.click());
    const results = await page.evaluate(() => {
      const setCharacter = (classId, level, extra = {}) => {
        if (extra.__multiclass) applyStateObject({ class: classId, level: String(level) });
        applyStateObject({ class: classId, level: String(level), race: "human", str: "16", dex: "12", con: "14", int: "14", wis: "10", cha: "14",
          hp: "12", speed: "30", "speed-input": "30", "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true, ...extra });
        TabletopMode.setMode("tabletop");
      };
      const field = id => document.getElementById(id).value;
      const weapon = () => calculateHandAttacks({ effectSources: TabletopMode.getEffectSources() })[0];
      const getRage = (level, mainHand, extra = {}) => {
        setCharacter("barbarian", level, { mainHand, ...extra });
        const baseline = field("atk-main-dmg");
        const started = TabletopMode.startState("barbarian-rage").ok;
        const result = weapon();
        const roll = getTabletopRollModes(getActiveMagicEffects(), { sources: TabletopMode.getEffectSources() });
        return { started, baseline, sameSheet: field("atk-main-dmg") === baseline, damage: result.damage,
          sources: result.details?.magicSources.map(item => item.label),
          modes: [roll["save:str"]?.mode, roll["運動"]?.mode],
          resistances: getActiveEffectValues("resistances", TabletopMode.getEffectSources()).map(item => item.value) };
      };
      const rage = getRage(5, "巨斧");
      const upgradedRage = getRage(9, "巨斧");
      const finesse = getRage(5, "刺劍", { dex: "18" });
      const bareHanded = getRage(5, "徒手");
      const multiclass = getRage(3, "巨斧", { __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 7 }] } });

      setCharacter("paladin", 20, { subclass: "devotion", mainHand: "長劍", offHand: "徒手" });
      const paladin = [TabletopMode.startState("paladin-sacred-weapon").ok, TabletopMode.startState("paladin-holy-nimbus").ok];
      const sacred = weapon().details?.magicAttackBonus;
      const unarmed = calculateHandAttacks({ effectSources: TabletopMode.getEffectSources() })[1].details?.magicAttackBonus;
      setCharacter("monk", 18);
      const monk = [TabletopMode.startState("monk-superior-defense").ok, TabletopMode.getBuiltInResourceSpent("monk-focus-points"),
        getActiveEffectValues("resistances", TabletopMode.getEffectSources()).map(item => item.value)];

      setCharacter("sorcerer", 14, { subclass: "draconic", "spellcasting-ability": "cha",
        __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 3, options: { values: { "mc-spellcasting-ability": "int" } } }] } });
      const sorcerer = [TabletopMode.startState("sorcerer-innate-sorcery").ok, TabletopMode.startState("sorcerer-dragon-wings").ok];
      const sorcererNumbers = TabletopSpells.getEntryCastNumbers({ spellClass: "sorcerer", spellSource: "class" });
      const wizardNumbers = TabletopSpells.getEntryCastNumbers({ spellClass: "wizard", spellSource: "class" });
      const dc = [sorcererNumbers?.saveDc - Number(field("spell-save-dc")), wizardNumbers?.saveDc - getSpellCastingBreakdown("int").saveDc.total];
      const speed = document.getElementById("tabletop-speed").textContent;

      const grants = classRules.barbarian.features.find(item => item.id === "barbarian-rage").stateGrants[0].grants;
      const changes = { acBonus: { value: 2 }, speedBonus: { value: 10 }, saveBonus: { value: 1 }, checkBonus: { value: 2 }, initiativeBonus: { value: 3 } };
      Object.assign(grants, changes);
      // 測試資料也走正式的內容更新通知，不假設職業特性每次都重新讀取。
      markClassContentChanged();
      const diff = (automatic) => {
        setCharacter("barbarian", 5, { "auto-calculate-key-stats-toggle": automatic, __autoCalculatedChecks: automatic,
          "ac-display": "16", "speed-display": "30", "save-wis": "+3", "skill-察覺": "+4", "initiative-input": "+5" });
        const ids = ["ac-display", "speed-display", "save-wis", "skill-察覺", "initiative-input"];
        const getRunning = () => ids.map(id => Number.parseInt(TabletopMode.getDruidEffectiveValue(id, field(id)), 10));
        const baseline = getRunning();
        const savedSheet = ids.map(field);
        TabletopMode.startState("barbarian-rage");
        return { gained: getRunning().map((value, index) => value - baseline[index]), before: savedSheet, after: ids.map(field),
          note: document.getElementById("tabletop-stat-effect-note").textContent };
      };
      let deltas;
      try { deltas = [diff(true), diff(false)]; }
      finally {
        Object.keys(changes).forEach(key => delete grants[key]);
        markClassContentChanged();
      }
      const wildFeature = classRules.druid.features.find(item => item.id === "druid-wild-shape");
      const previous = wildFeature.stateGrants;
      let wild;
      wildFeature.stateGrants = [...(previous || []), { state: "druid-wild-shape", grants: {
        wildShapeAc: { base: 13, ability: "wis" }, wildShapeTempHp: { multiplier: 3 }, wildShapeCasting: true,
        acBonus: { value: 2 }, resistances: ["fire"]
      } }];
      markClassContentChanged();
      try {
        setCharacter("druid", 3, { wis: "16", druid: { knownForms: ["cat"] } });
        const before = getActiveEffectValues("resistances", TabletopMode.getEffectSources()).map(item => item.value);
        const result = TabletopMode.commitDruidOperation("shape", { key: "cat" });
        wild = { before, result, active: TabletopMode.isStateActive("druid-wild-shape"),
          resistance: getActiveEffectValues("resistances", TabletopMode.getEffectSources()).map(item => item.value),
          hp: TabletopMode.getLifeStatus().temporaryHp, ac: TabletopMode.getDruidEffectiveValue("ac-display"),
          blocked: TabletopMode.getCastingBlocker().blocked };
      } finally {
        if (previous) wildFeature.stateGrants = previous;
        else delete wildFeature.stateGrants;
        markClassContentChanged();
      }
      return { rage, upgradedRage, finesse, bareHanded, multiclass, paladin, sacred, unarmed, monk, sorcerer, dc, speed, deltas, wild };
    });
    const { rage, upgradedRage, finesse, bareHanded, multiclass, paladin, sacred, unarmed, monk, sorcerer, dc, speed, deltas, wild } = results;
    assert.equal(rage.started, true);
    assert.equal(rage.damage, "1d12+5揮砍");
    assert.deepEqual(rage.modes, ["advantage", "advantage"]);
    assert.deepEqual(rage.resistances, ["bludgeoning", "piercing", "slashing"]);
    assert.equal(rage.sameSheet, true);
    assert.ok(rage.sources.includes("狂暴（職業・狂暴中）"));
    assert.equal(upgradedRage.damage, "1d12+6揮砍");
    assert.equal(finesse.damage, finesse.baseline, "Rage leaves Dexterity attacks alone");
    assert.equal(bareHanded.damage, "6鈍擊");
    assert.equal(multiclass.damage, rage.damage, "Rage scales with Barbarian level");
    assert.deepEqual(paladin, [true, true]);
    assert.equal(sacred, 2);
    assert.equal(unarmed, 0);
    assert.deepEqual(monk.slice(0, 2), [true, 3]);
    assert.equal(monk[2].length, 12);
    assert.equal(monk[2].includes("force"), false);
    assert.deepEqual(sorcerer, [true, true]);
    assert.deepEqual(dc, [1, 0], "Innate Sorcery only raises its own class DC");
    assert.match(speed, /飛行 60/);
    for (const delta of deltas) {
      assert.deepEqual(delta.gained, [2, 10, 1, 2, 5]);
      assert.deepEqual(delta.after, delta.before, "running bonuses respect the sheet and manually entered values");
      assert.match(delta.note, /狂暴中（AC）/);
    }
    assert.equal(wild.result.ok, true, wild.result.message);
    assert.deepEqual(wild.before, []);
    assert.deepEqual(wild.resistance, ["fire"]);
    assert.equal(wild.active, true);
    assert.equal(wild.hp, 9);
    assert.equal(wild.ac, "18", "three higher Wisdom points and one AC bonus apply to the beast AC floor");
    assert.equal(wild.blocked, false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Toggle effects: Rage attack ability and progression, other built-in toggles, AC/speed/check differences and unchanged sheet values passed.");
}

// B 層固定加值（第 7 步 7c）：自訂物品的數值加值（作品的 effects）照內建魔法物品算：奇物穿戴才算（AC、無甲 AC、豁免、檢定、先攻、速度、
// 每級 HP、法術、屬性值），魔法武器只加拿著它的那一手，魔法護甲穿著才算；奇物的 AC 可以只在沒穿護甲也沒拿盾牌時算；計算說明只寫物品名稱；
// 沒有 effects 的作品數字不變。
async function verifyUserItemFixedBonuses(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const items = [
    { id: "user-item-owlcharm", kind: "wondrous", name: "夜梟護符", rarity: "rare", use: "worn",
      effects: { ac: 1, saves: 1, speed: 5, initiative: 2, checks: 1, hitPoints: { perLevel: 1 }, spellAttack: 1, spellSaveDc: 1, abilities: { str: { set: 19 } }, unarmoredAc: 13 } },
    { id: "user-item-guardian", kind: "wondrous", name: "守護手環", rarity: "rare", use: "worn", effects: { ac: 2, acCondition: "unarmored" } },
    { id: "user-item-oldcharm", kind: "wondrous", name: "舊護符", rarity: "common", use: "worn", grants: { darkvision: 60 } },
    { id: "user-item-rustblad", kind: "base", name: "鏽紋長劍", rarity: "rare", base: "長劍", effects: { attack: 1, damage: 2 } },
    { id: "user-item-ironcoat", kind: "base", name: "鐵衣", rarity: "rare", base: "鱗甲", effects: { ac: 2 } }];
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, class: "wizard", level: "5", race: "human", background: "sage",
    str: "10", dex: "14", con: "14", int: "16", wis: "10", cha: "8", "spellcasting-ability": "int", "auto-calculate-key-stats-toggle": true,
    mainHand: "", offHand: "", armor: "", __userContent: { version: 1, items } };
  const worn = (uid, id) => ({ uid, quantity: 1, worn: true, magic: { id } });
  const numbers = () => page.evaluate(() => ["ac-display", "hp-display", "speed-display", "initiative-input", "save-dex", "skill-運動", "spell-save-dc", "spell-attack-bonus"]
    .map(id => document.getElementById(id).value));
  const tip = id => page.evaluate(id => getCalculationTip(document.getElementById(id)).rows.map(row => [row.label, row.detail || "", row.value].join(" ")), id);
  // 套用的角色讓豁免、技能的舊數字和計算結果不同時，自動計算開關會先跳「開啟自動計算」確認（既有行為，內建魔法物品也一樣）：按「開啟並更新」。
  const apply = async state => {
    await page.evaluate(state => applyCharacterWithLibrary(state), { ...base, ...state });
    const confirm = page.locator(".app-dialog").filter({ hasText: "開啟自動計算" }).getByRole("button", { name: "開啟並更新" });
    if (await confirm.count()) await confirm.click();
  };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.UserContent && !!window.TabletopMode && !!window.MagicItemCatalog);
    await apply({});
    const plain = await numbers();
    assert.deepEqual(plain, ["12", "32", "30", "+2", "+2", "0", "14", "+6"], "baseline numbers");
    // 沒有 effects 的作品（6a、6b 存的）穿著：數字不變。沒穿戴的奇物不算。
    await apply({ __inventory: { version: 1, items: [worn("old", "user-item-oldcharm")] } });
    assert.deepEqual(await numbers(), plain, "an item without effects leaves the numbers unchanged");
    await apply({ __inventory: { version: 1, items: [{ uid: "charm", quantity: 1, magic: { id: "user-item-owlcharm" } }] } });
    assert.deepEqual(await numbers(), plain, "a wondrous item that is not worn does nothing");
    // 夜梟護符穿著：無甲 AC 13＋敏捷 2＋1；HP 每級 +1；速度 +5；先攻 +1（所有屬性檢定）+2；敏捷豁免 +1；力量設為 19 → 運動 +4＋1；法術 DC、命中各 +1。
    await apply({ __inventory: { version: 1, items: [worn("charm", "user-item-owlcharm")] } });
    assert.deepEqual(await numbers(), ["16", "37", "35", "+5", "+3", "+5", "15", "+7"], "a worn wondrous item adds every bonus");
    assert.deepEqual([await tip("speed-display"), await tip("initiative-input"), (await tip("hp-display")).at(-1)],
      [["基礎速度 種族：人類 30 呎", "夜梟護符 魔法物品 +5 呎"], ["敏捷調整值  +2", "夜梟護符  +1", "夜梟護符  +2"], "夜梟護符 魔法物品：每級 +1 5"],
      "the explanations write the item's name, as for built-in magic items");
    // 守護手環：只在沒穿護甲也沒拿盾牌時 +2。
    await apply({ __inventory: { version: 1, items: [worn("guard", "user-item-guardian")] } });
    assert.equal((await numbers())[0], "14", "the unarmored-only AC bonus applies without armor or shield");
    await apply({ armor: "皮甲", __inventory: { version: 1, items: [worn("guard", "user-item-guardian"), { uid: "leather", itemId: "皮甲", quantity: 1 }] } });
    assert.equal((await numbers())[0], "13", "the unarmored-only AC bonus stops while wearing armor");
    // 魔法武器只加拿著它的那一手；魔法護甲穿著才算。
    const gear = { class: "fighter", __inventory: { version: 1, items: [{ uid: "blade", itemId: "長劍", quantity: 1, magic: { id: "user-item-rustblad" } },
      { uid: "coat", itemId: "鱗甲", quantity: 1, magic: { id: "user-item-ironcoat" } }] } };
    await apply({ ...gear, mainHand: "鏽紋長劍(自訂)", armor: "鐵衣(自訂)" });
    assert.deepEqual(await page.evaluate(() => ["ac-display", "atk-main-hit", "atk-main-dmg"].map(id => document.getElementById(id).value)), ["18", "+4", "1d10+2揮砍"],
      "the magic weapon adds to the hand holding it, the magic armor while worn");
    assert.deepEqual(await tip("atk-main-hit"), ["力量調整值  +0", "熟練加值  +3", "鏽紋長劍  +1"], "the hit popup writes the item's name");
    // AC 說明的護甲名稱是畫面上的名稱，不寫「(自訂)」（7c 審查）。
    assert.deepEqual(await page.evaluate(() => { const tip = getCalculationTip(document.getElementById("ac-display")); return [tip.summary, tip.rows[0].label]; }),
      ["穿著鐵衣（中甲）：護甲的 AC ＋ 敏捷調整值，敏捷最多加 2。", "鐵衣（中甲）"], "the AC explanation shows the custom armor's name without (自訂)");
    await apply({ ...gear, mainHand: "", armor: "" });
    assert.deepEqual(await page.evaluate(() => ["ac-display", "atk-main-hit"].map(id => document.getElementById(id).value)), ["12", ""], "carried but not equipped: nothing");
    // 新護甲（6b 從零定義：輕甲、中甲、特殊）的 AC 加值：穿上才算、脫下不算（7c 審查：種類要認得自訂的新護甲）。
    const newArmor = (id, name, armor) => ({ id, kind: "armor", name, rarity: "rare", armor, effects: { ac: 2 } });
    const armorItems = [newArmor("user-item-newlight", "風紋皮衣", { category: "light", ac: 12 }), newArmor("user-item-newmediu", "岩紋胸甲", { category: "medium", ac: 14 }),
      newArmor("user-item-newspeci", "星紋甲", { category: "special", ac: 13, dex: "full" })];
    for (const [item, worn] of [[armorItems[0], "16"], [armorItems[1], "18"], [armorItems[2], "17"]]) {
      const state = { class: "fighter", __userContent: { version: 1, items: [...items, ...armorItems] },
        __inventory: { version: 1, items: [{ uid: "armor", itemId: `${item.name}(自訂)`, quantity: 1, magic: { id: item.id } }] } };
      await apply({ ...state, armor: `${item.name}(自訂)` });
      const shown = await page.evaluate(() => [document.getElementById("ac-display").value, getCalculationTip(document.getElementById("ac-display")).rows.at(-1).label]);
      assert.deepEqual(shown, [worn, "護甲的魔法加值"], `${item.armor.category} custom armor: the AC bonus counts while worn`);
      await apply({ ...state, armor: "" });
      assert.equal(await page.evaluate(() => document.getElementById("ac-display").value), "12", `${item.armor.category} custom armor: no AC bonus when taken off`);
    }
    // 手寫的 condition（6b 原樣保存的格式）照內建魔法物品的意思：沒穿護甲也沒拿盾牌時，整件物品的效果才算。
    const legacy = { id: "user-item-oldguard", kind: "wondrous", name: "舊護手", rarity: "rare", use: "worn", effects: { ac: 1, condition: "unarmored" } };
    const legacyState = { class: "fighter", __userContent: { version: 1, items: [legacy] } };
    await apply({ ...legacyState, __inventory: { version: 1, items: [worn("legacy", legacy.id)] } });
    assert.equal(await page.evaluate(() => document.getElementById("ac-display").value), "13", "a hand-written unarmored condition counts without armor or shield");
    await apply({ ...legacyState, offHand: "盾牌", __inventory: { version: 1, items: [worn("legacy", legacy.id), { uid: "shield", itemId: "盾牌", quantity: 1 }] } });
    assert.equal(await page.evaluate(() => document.getElementById("ac-display").value), "14", "a hand-written unarmored condition stops the item while holding a shield");
    assert.deepEqual(errors, [], "no page errors");
  } finally {
    await page.close();
  }
  console.log("Fixed bonuses 7c: custom item effects for wondrous items, weapons, magic and new armor, shown armor names and hand-written conditions passed.");
}

// 萬事通照 SRD（使用者 2026-11-30 決定）：只加在沒有熟練、也沒有因為其他原因加上熟練加值的技能檢定；先攻不加。
async function verifyJackOfAllTradesSrd(browser, url) {
  const page = await browser.newPage(), errors = [];
  await addUserLibraryHelper(page);
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  const feat = { id: "user-feat-athlete1", name: "運動好手", type: "general", grants: { checkBonus: { value: "proficiency", skills: ["運動"] } }, effects: [{ name: "運動", text: "測試用。" }] };
  const base = { __spellManagement: { version: 2, manual: false, entries: [] }, __autoCalculatedChecks: true, class: "bard", level: "5", race: "human", background: "sage",
    str: "10", dex: "14", con: "12", int: "10", wis: "10", cha: "16", "auto-calculate-key-stats-toggle": true, __userContent: { version: 1, feats: [feat] } };
  const read = () => page.evaluate(() => ["initiative-input", "skill-運動", "skill-體操"].map(id => document.getElementById(id).value));
  const popup = id => page.evaluate(id => getCalculationTip(document.getElementById(id)).rows.map(row => row.label + " " + row.value), id);
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.UserContent && !!window.TabletopMode);
    // 5 級吟遊詩人（熟練 +3，萬事通 +1）：先攻只有敏捷 +2；沒熟練的運動、體操各加 1。
    await page.evaluate(state => applyCharacterWithLibrary(state), base);
    assert.deepEqual(await read(), ["+2", "+1", "+3"], "Jack of All Trades adds to unproficient skills but not to initiative");
    assert.deepEqual(await popup("initiative-input"), ["敏捷調整值 +2"], "the initiative popup has no Jack of All Trades row");
    // 運動已經因為其他原因加上熟練加值：不加萬事通。
    await page.evaluate(state => applyCharacterWithLibrary(state), { ...base, "derived-feat-bard-level-4": "user-feat-athlete1" });
    assert.deepEqual(await read(), ["+2", "+3", "+3"], "a skill that already adds the proficiency bonus gets no Jack of All Trades");
    assert.deepEqual(await popup("skill-運動"), ["力量調整值 +0", "運動好手（專長・熟練加值） +3"], "the skill popup lists the proficiency source only");
    // 帶警覺：先攻＝敏捷＋熟練加值。
    await page.evaluate(state => applyCharacterWithLibrary(state), { ...base, "derived-feat-bard-level-4": "警覺" });
    assert.equal((await read())[0], "+5", "a bard with Alert has Dexterity plus the proficiency bonus");
    // 警覺改走內容檔的給予（先攻＋熟練加值，數字不變）：浮層寫「警覺（專長・熟練加值）」。
    assert.deepEqual(await popup("initiative-input"), ["敏捷調整值 +2", "警覺（專長・熟練加值） +3"], "the Alert row names the feat and the proficiency bonus");
    assert.deepEqual(errors, [], "no page errors");
  } finally {
    await page.close();
  }
  console.log("Jack of All Trades (SRD): unproficient skills only, no initiative, no double proficiency; Alert from the feat content passed.");
}

// 兼職 C7：職業資源照各職業的職業等級、同名資源加職業名、魔力泉源、短休減力竭、AC 擇最高、速度加值、額外攻擊不疊加、跑團資源小標。
async function verifyMulticlassC7(browser, url) {
  const page = await browser.newPage(), errors = [];
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => !!window.ActionPanel && !!window.TabletopMode && !!window.MulticlassUI);
    const setup = (startClass, level, classes, scores = [14, 16, 14, 10, 12, 10]) => page.evaluate(({ startClass, level, classes, scores }) => {
      const field = (id, value) => { const el = document.getElementById(id); el.value = String(value); el.dispatchEvent(new Event("change", { bubbles: true })); };
      if (isCharacterMulticlassEnabled()) { setCharacterMulticlassState({ enabled: true, classes: [] }); setCharacterMulticlassState(null); }
      // 背景清空：前面讀進的角色（契約法術位那段）帶了背景，背景的屬性加值會改到 AC。
      field("background", ""); field("race", "human"); field("class", startClass); field("level", String(level));
      ["str", "dex", "con", "int", "wis", "cha"].forEach((ability, index) => field(ability, scores[index]));
      if (classes) setCharacterMulticlassState({ enabled: true, classes });
      updateACDisplay();
    }, { startClass, level, classes, scores });
    const builtIn = () => page.evaluate(() => TabletopMode.getRestContext().specs.filter(spec => spec.target.type === "builtIn")
      .map(spec => [spec.key, spec.label, spec.maximum, spec.classId]));

    // 單職業：資源和以前一樣（key、數量），職業資源帶 classId。
    await setup("fighter", 5);
    assert.deepEqual(await builtIn(), [["fighter-second-wind", "回氣", 3, "fighter"], ["fighter-action-surge", "動作如潮", 1, "fighter"]], "single-class fighter resources");
    // 戰士 5＋武僧 3：起始職業不吃總等級（動作如潮不會變 8 級的數量），武僧專注點照武僧 3 級。
    await setup("fighter", 5, [{ classId: "monk", level: 3 }]);
    assert.deepEqual(await builtIn(), [["fighter-second-wind", "回氣", 3, "fighter"], ["fighter-action-surge", "動作如潮", 1, "fighter"],
      ["monk-focus-points", "專注點", 3, "monk"], ["monk-uncanny-metabolism", "調息歸元", 1, "monk"]], "each class uses its own class level");
    // 牧師＋聖騎士：同名的引導神力加職業名；兼職術士有魔力泉源。
    await setup("cleric", 3, [{ classId: "paladin", level: 3 }, { classId: "sorcerer", level: 2 }]);
    const labels = (await builtIn()).map(item => item[1]);
    assert.ok(labels.includes("引導神力（牧師）") && labels.includes("引導神力（聖騎士）"), "same-named resources name their class");
    assert.ok(!labels.includes("聖療（聖騎士）"), "unique labels stay as they are");
    assert.equal(await page.evaluate(() => TabletopMode.getFontOfMagicContext().available), true, "Font of Magic from a secondary sorcerer");
    // 跑團資源區：兩個以上職業有資源時依職業分段加小標，讀屏念「N 級」。
    const headings = await page.evaluate(async () => {
      TabletopMode.setMode("tabletop"); TabletopMode.setPanel("resources"); TabletopResources.refresh();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const list = [...document.querySelectorAll("#tabletop-built-in-resources .tabletop-resource-class-heading")].map(item => item.textContent);
      TabletopMode.setMode("sheet");
      return list;
    });
    assert.deepEqual(headings, ["牧師 3 級", "聖騎士 3 級", "術士 2 級"], "class headings in the resource panel");
    // 術士 3＋契術師 3（接 C6）：魔力泉源的「法術位換點數」多一列契約法術位，扣的是「契約魔法」卡的格子。
    // 「契約魔法」卡要職業、等級、種族、背景都選了才出現：補選背景（不用讀檔：讀檔會關掉自動計算，影響後面的 AC 案例）。
    await setup("sorcerer", 3, [{ classId: "warlock", level: 3 }]);
    const pactPoints = await page.evaluate(async () => {
      const background = document.getElementById("background");
      background.value = "sage";
      background.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 300));
      const row = TabletopMode.getFontOfMagicContext().toPoints.find(item => item.pact);
      const before = [...document.querySelectorAll("#pactslot-row input[type=checkbox]:checked")].length;
      const result = row ? TabletopMode.convertSpellSlotToPoints(row.level, { pact: true }) : null;
      return { level: row?.level, ok: result?.ok, used: [...document.querySelectorAll("#pactslot-row input[type=checkbox]:checked")].length - before };
    });
    assert.deepEqual(pactPoints, { level: 2, ok: true, used: 1 }, "Font of Magic can spend a pact slot");
    // 遊俠 9＋戰士 1（總等級 10）：不知疲倦看遊俠等級，短休不減力竭。
    await setup("ranger", 9, [{ classId: "fighter", level: 1 }]);
    assert.equal(await page.evaluate(() => TabletopMode.getRestContext().shortRestExhaustion), 0, "Tireless follows the ranger level");

    // AC：野蠻人 5＋武僧 3 沒穿護甲，擇最高並列出沒採用的算法；體質空白時留空。
    await setup("barbarian", 5, [{ classId: "monk", level: 3 }]);
    const tip = await page.evaluate(() => getArmorClassCalculationTip());
    assert.equal(tip.summary, "沒穿護甲，用野蠻人的無甲防禦：10 ＋ 敏捷調整值 ＋ 體質調整值。", "the best unarmored formula is used");
    assert.deepEqual(tip.notes, ["沒採用的算法：武僧的無甲防禦（10＋敏捷＋感知）14。"], "the unused formula is listed");
    assert.equal(await page.evaluate(() => document.getElementById("ac-display").value), "15", "multiclass AC");
    assert.deepEqual(await page.evaluate(() => getSpeedCalculationTip().rows.map(row => row.label)), ["基礎速度", "無甲移動", "快速移動"], "both class speed bonuses apply");
    await page.evaluate(() => { const con = document.getElementById("con"); con.value = ""; con.dispatchEvent(new Event("change", { bubbles: true })); updateACDisplay(); });
    assert.equal(await page.evaluate(() => document.getElementById("ac-display").value), "", "a blank ability any class formula reads leaves AC blank");
    // 單職業野蠻人：計算說明照舊（「有無甲防禦」、不列沒採用的算法）。
    await setup("barbarian", 5);
    const single = await page.evaluate(() => getArmorClassCalculationTip());
    assert.equal(single.summary, "沒穿護甲，有無甲防禦：10 ＋ 敏捷調整值 ＋ 體質調整值。", "single-class AC summary unchanged");
    assert.equal(single.notes, undefined, "single-class AC has no unused-formula note");
    await setup("monk", 1, [], [10, 16, 10, 10, 8, 10]);
    assert.equal(await page.inputValue("#ac-display"), "13", "低感知時可用一般 AC，無甲防禦不會降低 AC");
    assert.equal((await page.evaluate(() => getArmorClassCalculationTip())).summary, "沒穿護甲：10 ＋ 敏捷調整值。");

    // 額外攻擊：戰士 11＋野蠻人 5 只留戰士的；契術師 12 饕餮魔刃＋戰士 5 兩組都留，契術師 5 饑渴魔刃＋戰士 5 只留戰士。
    const extra = () => page.evaluate(() => ActionPanel.getTabletopOptions("action").filter(option => /額外攻擊|魔刃/.test(option.label)).map(option => option.key));
    await setup("fighter", 11, [{ classId: "barbarian", level: 5 }]);
    assert.deepEqual(await extra(), ["dynamic-action-fighter-113ebtz"], "only the most attacks stays");
    await setup("warlock", 12, [{ classId: "fighter", level: 5 }]);
    await page.evaluate(() => {
      const parts = getClassRules("warlock").appendix.find(item => item.kind === "invocations").parts;
      ["warlock-pact-of-the-blade", "warlock-thirsting-blade", "warlock-devouring-blade"].forEach(id => {
        const box = document.getElementById(`eldritch-invocation-${parts.findIndex(part => part.id === id)}-1`);
        box.checked = true;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      });
    });
    assert.deepEqual(await extra(), ["dynamic-action-warlock-curated-thirsting-blade", "dynamic-action-warlock-curated-devouring-blade", "dynamic-action-fighter-113ebtz"],
      "a pact-weapon source with more attacks stays beside the fighter");
    await page.evaluate(() => {
      const parts = getClassRules("warlock").appendix.find(item => item.kind === "invocations").parts;
      const box = document.getElementById(`eldritch-invocation-${parts.findIndex(part => part.id === "warlock-devouring-blade")}-1`);
      box.checked = false;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.deepEqual(await extra(), ["dynamic-action-fighter-113ebtz"], "Thirsting Blade does not stack with Extra Attack");
    assert.deepEqual(errors, [], "no page errors");
  } finally {
    await page.close();
  }
  console.log("Multiclass C7: class resources per class level, same-named labels, Font of Magic, Tireless, AC/speed, Extra Attack and resource headings passed.");
}

async function verifyRageStateLifecycle(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await addUserLibraryHelper(page);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await gotoWorkspaceSheet(page, url);
    await page.waitForFunction(() => window.TabletopStates && document.readyState === "complete");
    await page.locator("#legal-close-btn").evaluate(button => button.click());
    const setup = (level, extra = {}) => page.evaluate(([level, extra]) => {
      applyStateObject({ class: "barbarian", subclass: "berserker", level: String(level), race: "human",
        str: "16", dex: "12", con: "14", int: "10", wis: "10", cha: "10",
        hp: "12", ...extra });
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("overview");
    }, [level, extra]);
    const card = page.locator("#tabletop-state-overview [data-tabletop-state=barbarian-rage]");
    const active = () => page.evaluate(() => TabletopMode.isStateActive("barbarian-rage"));
    const begin = async () => {
      await card.getByRole("button", { name: "進入狂暴", exact: true }).click();
      return page.getByRole("alertdialog", { name: "進入狂暴？" });
    };
    const confirm = async dialog => {
      await dialog.getByRole("button", { name: "進入狂暴", exact: true }).click();
      await page.waitForFunction(() => TabletopMode.isStateActive("barbarian-rage"));
    };

    await setup(6, { activeConditions: ["frightened"], concentrationSpellId: "bless" });
    assert.match(await card.innerText(), /剩 4／4/);
    let dialog = await begin();
    assert.match(await dialog.innerText(), /狂暴將消耗 1 次（4 → 3）/);
    assert.match(await dialog.innerText(), /會結束你對「祝福術[^」]*」的專注/);
    assert.match(await dialog.innerText(), /無我狂暴：會解除恐慌/);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [
      TabletopMode.getBuiltInResourceSpent("barbarian-rage"), TabletopMode.getConcentrationSpellId()
    ]), [0, "bless"]);
    dialog = await begin();
    await confirm(dialog);
    assert.deepEqual(await page.evaluate(() => [
      TabletopMode.getBuiltInResourceSpent("barbarian-rage"), TabletopMode.getConcentrationSpellId(),
      TabletopMode.getCastingBlocker()?.id, TabletopMode.collectState().activeConditions.includes("frightened"),
      TabletopMode.commitSpellCastResource({ spellId: "bless" }, {}).reason
    ]), [1, "", "barbarian-rage", false, "casting-blocked"]);
    assert.match(await card.innerText(), /傷害 \+2/);
    assert.equal(await page.evaluate(() => TabletopMode.applyLifeOperation("damage", 12).then(result => result.ok)), true);
    assert.equal(await active(), false, "unconsciousness ends rage");
    await clickTabletopUndo(page);
    assert.equal(await active(), true, "HP undo restores the original rage without changing its cost");
    assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("barbarian-rage")), 1);
    assert.deepEqual(await page.evaluate(async () => {
      const rest = TabletopMode.getRestContext();
      return (await TabletopMode.commitRest("shortRest", {}, rest.token)).endedStates;
    }), ["barbarian-rage"]);
    assert.equal(await active(), false);

    await setup(6, { activeStates: [{ id: "barbarian-rage" }], activeConditions: ["charmed", "frightened", "poisoned"] });
    const negative = () => page.evaluate(() => TabletopMode.getConditionRuleEntries("overview").map(item => item.conditionKey));
    assert.deepEqual(await negative(), ["poisoned"], "only the conditions covered by Mindless Rage are suppressed");
    await page.evaluate(() => TabletopMode.endState("barbarian-rage"));
    assert.deepEqual(await negative(), ["charmed", "frightened", "poisoned"], "restored records are preserved");

    await setup(5, { activeStates: [{ id: "barbarian-rage" }], concentrationSpellId: "bless" });
    assert.equal(await page.evaluate(() => TabletopMode.getConcentrationSpellId()), "", "restored rage also disallows concentration");
    await page.evaluate(() => {
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("bonus");
    });
    const actions = page.locator("#tabletop-action-panel-bonus");
    await actions.locator('[data-action-option-key="dynamic-bonus-barbarian-3te1cj"]').click();
    const actionsDescription = actions.locator(".tabletop-action-description");
    await actionsDescription.getByRole("button", { name: "結束狂暴", exact: true }).click();
    await page.waitForFunction(() => !TabletopMode.isStateActive("barbarian-rage"));
    await actionsDescription.getByRole("button", { name: "進入狂暴", exact: true }).click();
    await confirm(page.getByRole("alertdialog", { name: "進入狂暴？" }));

    await setup(5, { armor: "鎖子甲" });
    assert.equal(await card.getByRole("button", { name: "進入狂暴", exact: true }).isDisabled(), true);
    assert.match(await card.innerText(), /穿著重甲時不能進入狂暴/);
    await setup(15, { activeStates: [{ id: "barbarian-rage" }], activeConditions: ["stunned"] });
    assert.equal(await active(), true, "persistent rage continues through non-unconscious incapacitation");
    await setup(15, { activeStates: [{ id: "barbarian-rage" }], activeConditions: ["unconscious"] });
    assert.equal(await active(), false, "persistent rage ends on unconsciousness");

    const openRecovery = async spent => {
      await setup(15, { builtInResourceUsage: { "barbarian-rage": spent } });
      await page.evaluate(() => {
        TabletopMode.setPanel("actions");
        TabletopActions.setMode("action");
      });
      const panel = page.locator("#tabletop-action-panel-action");
      await expandAction(panel.locator('[data-action-option-key="dynamic-action-barbarian-curated-persistent-rage"]'));
      return panel.locator(".tabletop-action-description .tabletop-action-resource-use");
    };
    const recoveryStatus = () => page.evaluate(() => ["barbarian-rage", "barbarian-persistent-rage"]
      .map(key => TabletopMode.getBuiltInResourceSpent(key)));
    const recoveryDialog = page.getByRole("alertdialog", { name: "使用持久狂暴？" });
    const spend = recoveryDialog.getByRole("button", { name: "恢復狂暴次數" });
    const recoveryHint = page.locator("#tabletop-action-panel-action .tabletop-action-resource-status");
    assert.equal(await (await openRecovery(0)).isDisabled(), true, "full rage cannot consume the daily recovery");
    assert.match(await recoveryHint.innerText(), /狂暴次數已滿/);
    await (await openRecovery(2)).click();
    await spend.waitFor();
    assert.match(await recoveryDialog.innerText(), /從 3 次恢復到 5 次/);
    await page.evaluate(() => TabletopMode.setBuiltInResourceSpent("barbarian-rage", 0, 5));
    await spend.click();
    assert.deepEqual(await recoveryStatus(), [0, 0], "recheck after confirmation");
    await (await openRecovery(3)).click();
    assert.match(await recoveryDialog.innerText(), /從 2 次恢復到 5 次/);
    await page.evaluate(() => {
      window.recoveryEvents = [];
      window.recordRecovery = () => window.recoveryEvents.push(["barbarian-rage", "barbarian-persistent-rage"]
        .map(key => TabletopMode.getBuiltInResourceSpent(key)));
      window.addEventListener("tabletopstatechange", window.recordRecovery);
    });
    await spend.click();
    assert.deepEqual(await recoveryStatus(), [0, 1], "recover all spent rages exactly once");
    assert.match(await recoveryHint.innerText(), /持久狂暴已用過，長休後可再用/);
    assert.deepEqual(await page.evaluate(() => {
      window.removeEventListener("tabletopstatechange", window.recordRecovery);
      return window.recoveryEvents;
    }), [[0, 1]], "no intermediate resource state reaches listeners");

    const relent = page.getByRole("dialog", { name: "頑強狂暴" });
    const checkRelentless = async (amount, dc, choice) => {
      const pending = page.evaluate(damage => TabletopMode.applyLifeOperation("damage", damage), amount);
      assert.ok((await relent.innerText()).includes(`DC ${dc} 體質豁免`));
      assert.ok(await relent.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await relent.getByRole("button", { name: choice, exact: true }).click();
      const result = await pending;
      if (choice === "取消本次受傷") assert.equal(result.canceled, true);
      else assert.equal(result.ok, true);
    };
    const rageStatus = () => page.evaluate(() => [
      TabletopMode.getLifeStatus().currentHp, TabletopMode.getBuiltInResourceSpent("barbarian-relentless-rage"),
      TabletopMode.isStateActive("barbarian-rage")
    ]);
    await setup(11, { activeStates: [{ id: "barbarian-rage" }] });
    await page.setViewportSize({ width: 320, height: 800 });
    await checkRelentless(12, 10, "不使用豁免，HP 歸零");
    assert.deepEqual(await rageStatus(), [0, 0, false], "declining the save takes damage without increasing the DC");
    await clickTabletopUndo(page);
    assert.deepEqual(await rageStatus(), [12, 0, true]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await checkRelentless(12, 10, "確認成功（HP 改為 22）");
    assert.deepEqual(await rageStatus(), [22, 1, true]);
    await checkRelentless(22, 15, "確認失敗（HP 歸零）");
    assert.deepEqual(await rageStatus(), [0, 2, false]);
    await clickTabletopUndo(page);
    assert.deepEqual(await rageStatus(), [22, 1, true]);
    await checkRelentless(22, 15, "確認失敗（HP 歸零）");
    await page.evaluate(async () => {
      await TabletopMode.applyLifeOperation("heal", 12);
      TabletopMode.startState("barbarian-rage");
    });
    await checkRelentless(12, 20, "取消本次受傷");
    assert.deepEqual(await rageStatus(), [12, 2, true]);

    await setup(11, { activeStates: [{ id: "barbarian-rage" }], exhaustionLevel: 1 });
    await page.evaluate(() => DiceRoller.setEnabled(true));
    const rollSave = async bonus => {
      await page.evaluate(value => { document.getElementById("save-con").value = value; }, bonus);
      const pending = page.evaluate(() => TabletopMode.applyLifeOperation("damage", 12));
      await relent.getByRole("button", { name: "擲體質豁免" }).click();
      assert.equal(await relent.getByRole("button", { name: "不使用豁免，HP 歸零" }).isDisabled(), bonus !== "",
        "only a completed roll commits the use if damage is applied");
      const primary = relent.locator(".app-dialog__button--primary");
      if (bonus === "") assert.equal(await primary.count(), 0);
      else {
        const total = Number((await relent.innerText()).match(/豁免總值 (-?\d+)/)[1]);
        assert.equal(await primary.innerText(), total >= 10 ? "確認成功（HP 改為 22）" : "確認失敗（HP 歸零）");
      }
      const result = await relent.innerText();
      await relent.getByRole("button", { name: "取消本次受傷" }).click();
      assert.ok((await pending).canceled);
      return result;
    };
    const history = () => page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
    await rollSave("＋5");
    const rolls = await history();
    assert.equal(JSON.parse(rolls)[0].expression, "1d20+5-2");
    assert.match(await rollSave(""), /缺少體質豁免加值/);
    assert.equal(await history(), rolls, "an unknown save bonus must not roll as +0");
    await page.evaluate(() => DiceRoller.setEnabled(false));

    // 舊檔的六格已滿仍可使用，重讀第七次的紀錄後 DC 繼續遞增。
    await setup(11, { activeStates: [{ id: "barbarian-rage" }], builtInResourceUsage: { "barbarian-relentless-rage": 6 } });
    await checkRelentless(12, 40, "確認成功（HP 改為 22）");
    assert.deepEqual(await rageStatus(), [22, 7, true]);
    await clickTabletopUndo(page);
    assert.deepEqual(await rageStatus(), [12, 6, true]);
    await checkRelentless(12, 40, "確認成功（HP 改為 22）");
    const saved = await page.evaluate(() => collectStateObject());
    await page.setViewportSize({ width: 320, height: 800 });
    await page.evaluate(() => TabletopMode.setPanel("resources"));
    const counter = page.locator("#tabletop-built-in-resources .tabletop-resource-row")
      .filter({ has: page.getByRole("heading", { name: "頑強狂暴", exact: true }) });
    await counter.waitFor();
    assert.ok(await counter.evaluate(row => row.scrollWidth <= row.clientWidth + 1));
    // 每次點擊都會重建整列，最後一格永遠是下一次的空格。
    await counter.locator("input:not(:checked)").last().click();
    assert.deepEqual(await rageStatus(), [22, 8, true]);
    await counter.locator("input:checked").last().click();
    assert.deepEqual(await rageStatus(), [22, 7, true]);
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const kind of ["shortRest", "longRest"]) {
      await page.evaluate(data => applyStateObject(data), saved);
      assert.deepEqual(await rageStatus(), [22, 7, true]);
      await checkRelentless(22, 45, "取消本次受傷");
      assert.equal(await page.evaluate(rest => TabletopMode.commitRest(rest, {}, TabletopMode.getRestContext().token).ok, kind), true);
      assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("barbarian-relentless-rage")), 0);
    }

    await setup(6, { __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level: 14, subclassId: "draconic" }] } });
    const overview = page.locator("#tabletop-state-overview");
    const compact = overview.locator(".tabletop-state-overview__collapsed");
    const titles = {
      rage: overview.getByRole("button", { name: "狂暴", exact: true }),
      innate: overview.getByRole("button", { name: "天生術法", exact: true }),
      wings: overview.getByRole("button", { name: "龍族之翼", exact: true }),
      bear: overview.getByRole("button", { name: "變形術：棕熊", exact: true })
    };
    assert.equal(await titles.rage.getAttribute("aria-expanded"), "true");
    await titles.rage.press("Enter");
    assert.equal(await titles.rage.getAttribute("aria-expanded"), "false");
    assert.equal(await titles.rage.evaluate(button => button === document.activeElement), true);
    assert.equal(await card.count(), 0, "the collapsed card leaves only its title");
    await titles.wings.click();
    assert.deepEqual(await compact.getByRole("button").allTextContents(), ["狂暴", "龍族之翼"]);
    assert.equal(await titles.innate.getAttribute("aria-expanded"), "true");
    assert.equal(await page.evaluate(() => TabletopMode.startState("spell-polymorph", { form: "brown_bear", by: "other" }).ok), true);
    assert.equal(await titles.rage.getAttribute("aria-expanded"), "false", "state updates preserve collapsed cards");
    await titles.innate.click();
    await titles.bear.click();
    assert.equal(await overview.locator(".polymorph-card").count(), 0);
    const compactRows = () => compact.getByRole("button").evaluateAll(buttons => new Set(buttons.map(button => Math.round(button.getBoundingClientRect().top))).size);
    await page.setViewportSize({ width: 1280, height: 800 });
    assert.equal(await compactRows(), 1, "collapsed titles line up horizontally");
    await page.setViewportSize({ width: 375, height: 800 });
    assert.ok(await compactRows() > 1, "collapsed titles wrap on a narrow screen");
    await titles.bear.press("Space");
    assert.equal(await titles.bear.getAttribute("aria-expanded"), "true");
    assert.match(await overview.locator(".polymorph-card").innerText(), /臨時 HP/);
    assert.equal(await page.evaluate(() => TabletopMode.isStateActive("spell-polymorph")), true, "disclosure preserves the active state");
    await titles.innate.click();
    const overlap = await page.evaluate(async () => {
      const feat = { id: "user-feat-fearless", name: "測試免疫", type: "general",
        grants: { conditionImmunities: ["frightened"] }, effects: [{ name: "測試", text: "免疫恐慌。" }] };
      await applyCharacterWithLibrary({ class: "barbarian", level: "6", subclass: "berserker", hp: "12",
        activeConditions: ["charmed", "frightened"], "derived-feat-barbarian-level-4": feat.id,
        __userContent: { version: 1, feats: [feat] } });
      const before = getActiveEffectValues("conditionImmunities", TabletopMode.getEffectSources()).map(item => item.value);
      const start = () => [TabletopMode.startState("barbarian-rage").ok, TabletopMode.collectState().activeConditions];
      const mindless = start();
      // 同樣的免疫來自一般狀態時，保留原本就免疫的手動紀錄，只移除新免疫的狀態。
      const grants = classRules.barbarian.features.find(item => item.id === "barbarian-rage").stateGrants[0].grants;
      grants.conditionImmunities = ["charmed", "frightened"];
      markClassContentChanged();
      try {
        await applyCharacterWithLibrary({ class: "barbarian", level: "5", subclass: "berserker", hp: "12",
          activeConditions: ["charmed", "frightened"], "derived-feat-barbarian-level-4": feat.id,
          __userContent: { version: 1, feats: [feat] } });
        return [before, mindless, start()];
      } finally {
        delete grants.conditionImmunities;
        markClassContentChanged();
      }
    });
    assert.deepEqual(overlap, [["frightened"], [true, []], [true, ["frightened"]]], "only Mindless Rage ends both conditions with overlapping immunity");
    await verifyStateBenefits(page);
    await verifyLinkedStateCosts(page);
    await verifyStateGrantsForActions(page);
    await verifyClassActionEffects(page);
    await verifyReplacementAndEndEffects(page);
    await verifyVariableStateCost(page);
    await verifyStateChoiceChecks(page);
    await verifyRolledRestChoice(page);
    await verifyClassOptionLimits(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
  console.log("Toggle states: Rage confirmation, concentration, immunity, armor, incapacitation, rest, undo and Relentless Rage passed.");
}

// 僅在本頁加入虛構的術士能力，公開建置也能驗證共用的狀態與武器顯示。
async function verifyStateBenefits(page) {
  const state = "sorcerer-innate-sorcery";
  const feature = "test-channel";
  await page.evaluate(({ state, feature }) => {
    classRules.sorcerer.features.push({
      id: feature, level: 2, name: "測試引導",
      stateBenefit: { state, temporaryHp: "level", rollLabel: "測試骰", once: { label: "強化", startHint: "可強化", detail: "限一次" } },
      turnWeapon: { properties: ["light"], reachBonus: 5, additionalMasteries: ["迅切", "緩速"] },
      actions: [{ mode: "reaction", key: feature, while: state }]
    });
    classTabletopText.sorcerer.tabletop[feature] = "測試引導";
    classTabletopText.sorcerer.summaries[feature] = "擲 1d8";
    markClassContentChanged();
    applyStateObject({ class: "fighter", level: "1", hp: "20", str: "14", dex: "12", mainHand: "匕首",
      __inventory: { version: 1, items: [{ uid: "dagger", itemId: "匕首", quantity: 1 }] },
      __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level: 4 }] } });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("reaction");
  }, { state, feature });
  const note = page.locator("#tabletop-weapon-summary .weapon-turn-note");
  assert.match(await note.innerText(), /僅限你的回合，觸及 10 呎/);
  assert.deepEqual(await note.getByRole("button").allTextContents(), ["緩速"]);
  const panel = page.locator("#tabletop-action-panel-reaction");
  const action = panel.locator('[data-action-option-key="test-channel"]');
  assert.equal(await action.count(), 0);
  assert.equal(await page.evaluate(state => TabletopMode.startState(state).ok, state), true);
  await action.click();
  await page.evaluate(() => TabletopMode.applyLifeOperation("damage", 1));
  await panel.getByRole("button", { name: "使用 強化" }).click();
  const status = () => page.evaluate(state => [TabletopMode.getActiveStateRecord(state), TabletopMode.collectState().temporaryHp,
    TabletopMode.getBuiltInResourceSpent(state)], state);
  const spent = { id: state, used: { [feature]: 1 } };
  assert.deepEqual(await status(), [spent, 3, 1]);
  await page.locator("#tabletop-tab-overview").click();
  await clickTabletopUndo(page);
  assert.deepEqual(await status(), [spent, 4, 1], "HP undo preserves a later use");
  await page.evaluate(state => TabletopMode.endState(state), state);
  assert.deepEqual(await status(), [null, 4, 1]);
  const card = page.locator('#tabletop-state-overview [data-tabletop-state="sorcerer-innate-sorcery"]');
  await card.getByRole("button", { name: "啟動天生術法" }).click();
  const dialog = page.getByRole("alertdialog", { name: "啟動天生術法？" });
  const keep = dialog.getByRole("checkbox", { name: /保留目前的 4 點臨時 HP/ });
  assert.equal(await keep.isChecked(), true);
  assert.match(await dialog.innerText(), /未勾選則改用新的 4 點，兩者不相加/);
  const boost = dialog.getByRole("checkbox", { name: "現在使用 強化" });
  assert.equal(await boost.isChecked(), false);
  await boost.check();
  await dialog.getByRole("button", { name: "啟動天生術法" }).click();
  assert.deepEqual(await status(), [spent, 4, 2]);
  assert.match(await card.innerText(), /1d8/u);
  // 因啟動而解除自身變形時，先失去舊臨時 HP，再套用新來源。
  assert.deepEqual(await page.evaluate(state => {
    classRules.sorcerer.features.find(item => item.id === state).state.endsConcentration = true;
    markClassContentChanged();
    return [1, 10].map(temporaryHp => {
      applyStateObject({ class: "sorcerer", level: "5", hp: "20", temporaryHp,
        concentrationSpellId: "polymorph", activeStates: [{ id: "spell-polymorph", form: "brown_bear", by: "self" }] });
      const result = TabletopMode.startState(state);
      return [result.ok, TabletopMode.collectState().temporaryHp, TabletopMode.isStateActive("spell-polymorph")];
    });
  }, state), [[true, 5, false], [true, 5, false]]);
  assert.deepEqual(await page.evaluate(state => [1, 5, 10].map(temporaryHp => {
    const id = "spell-polymorph";
    applyStateObject({ class: "sorcerer", level: "5", hp: "20", temporaryHp,
      activeStates: [{ id, form: "brown_bear", by: "other", used: { ink: 1 } }] });
    TabletopMode.startState(state);
    TabletopMode.endState(state);
    const data = JSON.parse(collectJsonExportText().text);
    validateCharacterState(data);
    applyStateObject(data);
    const before = TabletopMode.getActiveStateRecord(id);
    TabletopMode.endState(id);
    return [before.used, TabletopMode.collectState().temporaryHp];
  }), state), [[{ ink: 1 }, 5], [{ ink: 1 }, 0], [{ ink: 1 }, 0]], "dismissal only clears the spell's own remaining temporary HP");
}

async function verifyReplacementAndEndEffects(page) {
  const initial = await page.evaluate(() => {
    const id = "test-route";
    classRules.fighter.features.push(
      { id, name: "路線", level: 2, state: { label: "路線", reapply: true },
        stateChoice: { state: id, choices: [
          { id: "near", name: "近路", detail: "運動檢定有優勢。", grants: { advantage: ["運動"] } },
          { id: "far", name: "遠路", detail: "不影響檢定。" }
        ] } },
      { id: "test-station", name: "驛站", level: 2, state: { label: "驛站" } },
      { id: "test-supply", name: "補給", level: 4, stateBenefit: { state: "test-station", healingOnEnd: "level" } }
    );
    classTabletopText.fighter.summaries["test-supply"] = "結束時可治療。";
    markClassContentChanged();
    applyStateObject({ class: "fighter", level: "5", con: "12", hp: "8" });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("overview");
    const set = value => TabletopMode.startState(id, { choices: { [id]: value } }).ok;
    const marked = () => Boolean(getActiveEffectAdvantages(TabletopMode.getEffectSources())["運動"]?.length);
    return [set("near"), marked(), set("bad"), marked(), set("far"), marked(),
      TabletopMode.getActiveStateIds().filter(key => key === id).length, TabletopMode.startState("test-station").ok];
  });
  assert.deepEqual(initial, [true, true, false, true, true, false, 1, true]);
  const card = page.locator('#tabletop-state-overview [data-tabletop-state="test-station"]');
  const life = () => page.evaluate(() => [TabletopMode.getLifeStatus().currentHp, TabletopMode.isStateActive("test-station")]);
  const before = (await life())[0];
  for (const label of ["取消", "治療自己"]) {
    await card.getByRole("button", { name: "結束驛站", exact: true }).click();
    await page.locator(".app-dialog__surface:visible").getByRole("button", { name: label, exact: true }).click();
    assert.deepEqual(await life(), label === "取消" ? [before, true] : [before + 5, false]);
  }
}

async function verifyVariableStateCost(page) {
  const effects = await page.evaluate(() => {
    const id = "test-escort", resource = "fighter-second-wind";
    classRules.fighter.features.push({
      id, level: 2, name: "護送", state: { label: "護送", restart: true, start: { resource } },
      stateGrants: [{ state: id, grants: { resistances: ["fire"] } }],
      stateChoice: { state: id, choices: [
        { id: "team", name: "結伴", detail: "一同前往。", resourceCost: 2, grantsFromLevel: 4, grants: { movement: { climb: 30 } } },
        { id: "ally", name: "同行者", detail: "只讓別人前往。", excludeSelf: true }
      ] }
    });
    markClassContentChanged();
    const test = (level, order) => {
      applyStateObject({ class: "fighter", level: String(level) });
      TabletopMode.setMode("tabletop");
      return order.map(value => {
        const ok = TabletopMode.startState(id, { choices: { [id]: value } }).ok;
        const sources = TabletopMode.getEffectSources().filter(entry => entry.state === id);
        return [ok, TabletopMode.getBuiltInResourceSpent(resource),
          Boolean(getActiveEffectValues("resistances", sources).length), Boolean(getActiveEffectMovement(sources).climb.length),
          TabletopMode.getActiveStateChoices().find(entry => entry.state === id)?.choice.id];
      });
    };
    return [test(2, ["team"]), test(5, ["ally", "team", "ally"])];
  });
  assert.deepEqual(effects, [
    [[true, 2, true, false, "team"]],
    [[true, 1, false, false, "ally"], [true, 3, true, true, "team"], [false, 3, true, true, "team"]]
  ]);
}

async function verifyStateChoiceChecks(page) {
  const results = await page.evaluate(() => {
    const id = "test-footwork";
    classRules.fighter.features.push({
      id, level: 2, name: "步法", state: { label: "步法" },
      stateChoice: { state: id, changeOn: "turnStart", changeFromLevel: 5, choices: [
        { id: "stride", name: "大步", detail: "快速前進。", checkDieMinimum: { minimum: 8, abilities: ["dex"] } },
        { id: "step", name: "小步", detail: "謹慎前進。" }
      ] }
    });
    markClassContentChanged();
    return [4, 5].map(level => {
      applyStateObject({ class: "fighter", level: String(level) });
      TabletopMode.setMode("tabletop");
      const started = TabletopMode.startState(id, { choices: { [id]: "stride" } }).ok;
      const read = ability => TabletopMode.getCheckDieMinimum(ability)?.minimum ?? null;
      const group = TabletopMode.getTurnStartChoices(id)[0];
      return [started, read("dex"), read("str"), group?.choose("step") ?? false, read("dex")];
    });
  });
  assert.deepEqual(results, [[true, 8, null, false, 8], [true, 8, null, true, null]]);
}

async function verifyClassOptionLimits(page) {
  const results = await page.evaluate(() => {
    const id = "test-post", names = ["辨識線索", "探路", "交涉"];
    const options = names.map((name, index) => {
      const key = "test-duty-" + index;
      classTabletopText.fighter.tabletop["fighter-" + key] = "執行" + name;
      return { id: id + "-" + key, name, actions: [{ key, mode: "action", resource: "fighter-second-wind",
        effect: { kind: "bonus", formula: "1d4" }, ...(index === 0 ? { checkBonusOnly: true } : {}) }],
        hint: { panels: ["skills"], minLevel: 4 } };
    });
    classRules.fighter.features.push({ id, level: 2, name: "勤務", choose: { byLevel: { 2: 2, 4: 3 } },
      options, picks: [{ kind: "tool", count: 1, from: "gaming" }] });
    const template = document.createElement("template");
    template.innerHTML = classFeatures.fighter;
    template.content.querySelector('[data-class-feature-panel="class"]').insertAdjacentHTML("beforeend",
      `<section class="fighter-feature class-feature-section" data-feature-level="2" data-feature-id="${id}"><h3>勤務</h3>
      <ul>${options.map(option => `<li><label><input type="checkbox" data-character-field id="${option.id}">${option.name}</label></li>`).join("")}</ul></section>`);
    classFeatures.fighter = template.innerHTML;
    markClassContentChanged();
    const inspect = () => {
      const state = collectStateObject();
      return [
        options.map(option => state[option.id]),
        ActionPanel.getTabletopOptions("action").filter(option => option.key.startsWith("test-duty-")).map(option => option.key),
        TabletopMode.getClassHintEntries("skills").filter(item => names.includes(item.label)).map(item => item.label),
        getClassFeatureChoiceIssues().map(issue => issue.message).filter(message => message.includes("勤務"))
      ];
    };
    const state = { class: "fighter", race: "dwarf", background: "acolyte",
      ...Object.fromEntries(options.map(option => [option.id, true])) };
    applyStateObject({ ...state, level: "3" });
    const over = inspect();
    document.getElementById(options[0].id).click();
    const changed = inspect();
    applyStateObject({ ...state, level: "4", hp: "12", "tool-proficiency-list-count": 2, "tool-proficiency-1": "骰子",
      activeConditions: ["incapacitated"] });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    DiceRoller.setEnabled(true);
    return [over, changed, inspect()];
  });
  assert.deepEqual(results, [
    [[true, true, true], ["test-duty-0", "test-duty-1"], [], ["戰士勤務已選 3 項，超過目前上限 2 項。", "戰士勤務的賭具尚未選擇。"]],
    [[false, true, true], ["test-duty-1", "test-duty-2"], [], ["戰士勤務的賭具尚未選擇。"]],
    [[true, true, true], ["test-duty-0", "test-duty-1", "test-duty-2"], ["辨識線索", "探路", "交涉"], []]
  ]);
  await page.click("#tabletop-action-tab-action");
  const panel = page.locator("#tabletop-action-panel-action");
  const use = panel.locator(".tabletop-action-resource-use");
  await panel.locator('[data-action-option-key="test-duty-1"]').click();
  assert.ok(await use.isDisabled(), "同為加骰，一般動作在失能時停用");
  await panel.locator('[data-action-option-key="test-duty-0"]').click();
  assert.ok(await use.isEnabled(), "失能仍可為既有檢定加骰");
  await use.click();
  await page.locator(".app-dialog__surface:visible").getByRole("button", { name: "使用能力", exact: true }).click();
  await closeDiceRoller(page);
  assert.equal(await page.evaluate(() => TabletopMode.getBuiltInResourceSpent("fighter-second-wind")), 1);
}

async function verifyRolledRestChoice(page) {
  // 只在這張測試頁替現有的二選一能力加入長休擲骰。
  const result = await page.evaluate(async () => {
    const rule = classRules.ranger.subclasses.find(item => item.id === "hunter").features
      .find(feature => feature.id === "ranger-defensive-tactics");
    const [even, odd] = rule.options.map(option => option.id);
    Object.assign(rule, { changeOn: "longRest", restRoll: { die: 4, even, odd } });
    markClassContentChanged();
    applyStateObject({ class: "ranger", subclass: "hunter", level: "7", hp: "8", con: "14", [odd]: true });
    const use = options => {
      const { token } = TabletopMode.getRestContext({ kind: "longRest", includeCraftedExpiration: true });
      return TabletopMode.commitRest("longRest", { options }, token);
    };
    const picks = () => [even, odd].filter(id => document.getElementById(id).checked);
    DiceRoller.setEnabled(false);
    const blocked = await use({ [rule.id]: "roll" });
    const untouched = !blocked.ok && picks().join() === odd;
    DiceRoller.setEnabled(true);
    const rolled = await use({ [rule.id]: "roll" });
    const value = rolled.optionRolls?.[0]?.roll.total;
    const picked = value >= 1 && value <= 4 && picks().join() === (value % 2 ? odd : even);
    const cleared = await use({});
    return [untouched, picked, cleared.ok, picks()];
  });
  assert.deepEqual(result, [true, true, true, []]);
}

async function verifyLinkedStateCosts(page) {
  const owner = "sorcerer-innate-sorcery";
  const linked = "test-mirror";
  const keys = { owner, linked };
  const initial = await page.evaluate(({ owner, linked }) => {
    const features = [
      { id: linked, level: 2, name: "試映",
        resource: { key: linked, uses: { byLevel: { 2: 2, 5: 3 } }, recover: { long: "all" } },
        state: { label: "試映", start: { resource: linked, withState: owner }, endsOn: ["zeroHp"],
          zeroHpReaction: { resource: linked, hitPoints: "level", label: "回光" } },
        actions: [{ key: "test-refill", mode: "bonus", resource: linked, restoreWith: owner, label: "補充鏡片" }] },
      { id: "test-repair", level: 2, name: "修復", actions: [
        { key: "test-repair", mode: "bonus", resource: linked, healingDie: 4, label: "修復" }] },
      { id: "test-spark", level: 2, name: "試火", stateBenefit: { state: owner,
        turnDamage: { attacks: ["unarmed"], die: 8, levelDivisor: 3, types: ["fire"] } } },
      { id: "test-retry", level: 2, name: "試運", stateBenefit: { state: owner,
        saveReroll: { progression: "cantrips" } } }
    ];
    classRules.sorcerer.features.push(...features);
    for (const item of features) {
      classTabletopText.sorcerer.tabletop[item.id] = item.name;
      classTabletopText.sorcerer.summaries[item.id] = item.name;
    }
    markClassContentChanged();
    const mode = TabletopMode;
    applyStateObject({ class: "sorcerer", level: "5", con: "14", hp: "8", "auto-calculate-key-stats-toggle": true });
    mode.setMode("tabletop");
    mode.setPanel("overview");
    const history = Object.fromEntries(Array.from({ length: 49 }, (_, i) => ["test-old-" + i, 1]));
    mode.applyState({ builtInResourceUsage: history });
    const token = mode.getStateStartDetails(owner).token;
    mode.setBuiltInResourceSpent(linked, 1, 3);
    const stale = mode.startState(owner, { token, companions: [linked] });
    const before = mode.getBuiltInResourceSpent(owner);
    mode.setBuiltInResourceSpent(linked, 0, 3);
    const standalone = mode.startState(linked);
    const start = mode.startState(owner, { companions: [linked] });
    const saved = mode.collectState();
    mode.applyState(saved);
    if (Object.keys(mode.collectState().builtInResourceUsage).length !== 51) throw Error("linked costs lost on reload");
    const hit = mode.getStateBenefits("turnDamage")[0];
    const save = mode.getStateBenefits("saveReroll")[0];
    const marked = mode.setBenefitUsed(hit, true);
    const active = mode.getActiveStateRecord(owner).used;
    mode.endState(owner);
    return [stale.ok, before, standalone.ok, start.ok, hit.bonus, save.bonus, marked, active,
      mode.setBenefitUsed(save, true), mode.isStateActive(linked),
      TabletopActions.getActionResourceState({ resourceKey: linked }).remaining];
  }, keys);
  assert.deepEqual(initial, [false, 0, false, true, 1, 5, true, { "test-spark": 1 }, false, true, 2]);
  // 上一例的測試引導同時給予 5 點臨時 HP，復原後仍要先吸收傷害。
  const pending = page.evaluate(() => TabletopMode.applyLifeOperation("damage", 13));
  const dialog = page.getByRole("dialog", { name: "即將降至 0 HP" });
  await dialog.getByRole("button", { name: /^回光（改為 5 HP）/ }).click();
  assert.equal((await pending).ok, true);
  const status = () => page.evaluate(({ owner, linked }) => [TabletopMode.getLifeStatus().currentHp,
    TabletopMode.getBuiltInResourceSpent(owner), TabletopMode.getBuiltInResourceSpent(linked),
    TabletopMode.isStateActive(linked)], keys);
  assert.deepEqual(await status(), [5, 1, 2, true]);
  await page.evaluate(() => AppDialog.dismissToasts());
  await clickTabletopUndo(page);
  assert.deepEqual(await status(), [8, 1, 1, true]);
  await page.evaluate(() => { TabletopMode.setPanel("actions"); TabletopActions.setMode("bonus"); DiceRoller.setEnabled(false); });
  const panel = page.locator("#tabletop-action-panel-bonus");
  await panel.locator('[data-action-option-key="test-repair"]').click();
  await panel.getByRole("button", { name: /選骰治療/ }).click();
  const heal = page.getByRole("dialog", { name: "試映" });
  await heal.locator("select").selectOption("2");
  await heal.getByRole("button", { name: "輸入骰值" }).click();
  await heal.locator("input").fill("3");
  await heal.getByRole("button", { name: "治療" }).click();
  assert.deepEqual(await status(), [11, 1, 3, true]);
  await panel.locator('[data-action-option-key="test-refill"]').click();
  await panel.getByRole("button", { name: /花 1 次天生術法恢復試映（天生術法剩 1 次）/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "恢復 1 次" }).click();
  assert.deepEqual(await status(), [11, 2, 2, true]);
  await page.evaluate(() => TabletopMode.applyLifeOperation("damage", 6));
  assert.deepEqual(await status(), [10, 2, 2, true]);

  // 回光只能在歸零前選擇。選擇豁免後，失敗不得重新提供反應或扣除反應資源。
  await page.evaluate(linked => {
    applyStateObject({ class: "barbarian", level: "11", con: "14", hp: "8",
      __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level: 5 }] },
      activeStates: [{ id: "barbarian-rage" }, { id: linked }], builtInResourceUsage: { [linked]: 1 } });
    TabletopMode.setPanel("overview");
  }, linked);
  const damage = page.evaluate(() => TabletopMode.applyLifeOperation("damage", 8));
  assert.match(await dialog.innerText(), /不能再對這次傷害使用回光/);
  await dialog.getByRole("button", { name: "放棄回光，查看頑強狂暴" }).click();
  const saveDialog = page.getByRole("dialog", { name: "頑強狂暴" });
  assert.doesNotMatch(await saveDialog.innerText(), /回光/);
  await saveDialog.getByRole("button", { name: "確認失敗（HP 歸零）", exact: true }).click();
  assert.equal((await damage).ok, true);
  assert.deepEqual(await status(), [0, 0, 1, false]);
  await clickTabletopUndo(page);
  assert.deepEqual(await status(), [8, 0, 1, true]);

  const speed = await page.evaluate(() => [4, 5].map(level => {
    applyStateObject({ class: "druid", level: "5", race: "human", hp: "20", armor: "",
      druid: { knownForms: ["wolf"], formKey: "wolf" },
      __multiclass: { enabled: true, classes: [{ classId: "barbarian", level }] } });
    return TabletopMode.getDruidEffectiveValue("speed-display");
  }));
  assert.deepEqual(speed, ["步行 40 呎", "步行 50 呎"], "retained fast movement uses the class level in Wild Shape");
  const monkForms = await page.evaluate(() => ["merge", "wear"].map(wear => {
    applyStateObject({ class: "druid", level: "5", race: "human", hp: "20", armor: "獸皮甲", wis: "16", "weapon-attack-automation": true,
      __inventory: { version: 1, items: [{ uid: "armor", itemId: "獸皮甲", quantity: 1 },
        { uid: "stone", quantity: 1, attuned: true, worn: true, magic: { id: "ioun-stone", kind: "insight" } }] },
      druid: { knownForms: ["wolf"], formKey: "wolf", equipment: { armor: wear, other: wear } },
      __multiclass: { enabled: true, classes: [{ classId: "monk", level: 6, subclassId: "open-hand" }] } });
    return [TabletopMode.getDruidEffectiveValue("speed-display"),
      getUnarmedStrikeSummary({ tabletop: true, includeDetails: true }).details.baseDamage,
      TabletopActions.getActionResourceState({ resourceKey: "monk-wholeness" }).maximum,
      TabletopMode.getRestContext().specs.find(spec => spec.key === "monk-wholeness").maximum];
  }));
  assert.deepEqual(monkForms, [["步行 55 呎", "1d8", 3, 3], ["步行 40 呎", "1", 4, 4]],
    "荒野形態中的無甲移動、武藝和運功療傷依當下穿戴的護甲及感知物品計算");
}

async function verifyStateGrantsForActions(page) {
  // 兩個獨立的虛構狀態，分別檢查共用資源動作與手動標記的歸屬。
  await page.evaluate(() => {
    for (const [id, name, grants] of [
      ["test-practice", "練習架式", { freeFlurryOfBlows: true, unarmedReachBonus: 5, unarmedDamageTypes: ["psychic"] }],
      ["test-glass", "玻璃身", { conditions: ["invisible"], movement: { fly: "speed" } }]
    ]) {
      classRules.monk.features.push({ id, level: 2, name, state: { label: name, endsOn: ["incapacitated"] },
        stateGrants: [{ state: id, grants }] });
    }
    markClassContentChanged();
    applyStateObject({ class: "monk", subclass: "open-hand", level: "10", hp: "15" });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("bonus");
    TabletopMode.startState("test-practice");
  });
  const strike = () => page.evaluate(() => {
    const effect = TabletopActions.getResolutionAttack({ kind: "unarmed" }).unarmedEffects;
    return effect ? [effect.reach, effect.types] : null;
  });
  assert.deepEqual(await strike(), [10, ["psychic"]]);
  const panel = page.locator("#tabletop-action-panel-bonus");
  await panel.locator('[data-action-option-key="dynamic-bonus-monk-curated-focused-aim"]').click();
  const use = panel.getByRole("button", { name: "疾風連擊", exact: true });
  const step = panel.getByRole("button", { name: "御風而行", exact: true });
  const spent = () => page.evaluate(() => TabletopMode.getBuiltInResourceSpent("monk-focus-points"));
  assert.match(await panel.innerText(), /疾風連擊：無須消耗專注點，進行 3 次徒手打擊/);
  assert.match(await panel.locator(".tabletop-action-resource-status").innerText(), /無須消耗專注點/);
  assert.equal(await spent(), 0);
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: "使用能力" });
  await use.click();
  await page.evaluate(() => TabletopMode.endState("test-practice"));
  await confirm.click();
  assert.equal(await spent(), 0, "確認期間消耗條件改變，不可沿用舊操作");
  assert.equal(await strike(), null);
  assert.match(await panel.innerText(), /疾風連擊：消耗 1 點專注點/);
  await page.evaluate(() => {
    TabletopMode.setBuiltInResourceSpent("monk-focus-points", 9, 10);
    TabletopMode.startState("test-practice");
  });
  await panel.getByText("無須消耗專注點 · 剩 1／10 點").waitFor();
  await step.click();
  await confirm.click();
  assert.equal(await spent(), 10, "只有疾風連擊免費");
  await step.and(page.locator(":disabled")).waitFor();
  assert.ok(await use.isEnabled(), "專注點耗盡仍能用免費招式");

  await page.evaluate(() => {
    TabletopMode.setPanel("overview");
    TabletopMode.startState("test-glass");
    TabletopMode.applyState(TabletopMode.collectState());
    AppDialog.dismissToasts();
  });
  const tag = page.locator('#tabletop-active-conditions [data-condition-key="invisible"]');
  const manual = () => page.evaluate(() => TabletopMode.collectState().activeConditions);
  assert.deepEqual(await manual(), []);
  const flying = () => page.evaluate(() => ActionPanel.getTabletopOptions("movement").some(item => item.key === "flying"));
  assert.equal(await flying(), true);
  await tag.click();
  const detail = page.getByRole("dialog", { name: "隱形說明" });
  assert.match(await detail.innerText(), /玻璃身/);
  assert.equal(await detail.getByRole("button", { name: "狀態結束" }).count(), 0);
  await detail.getByRole("button", { name: "關閉", exact: true }).click();
  await page.click("#tabletop-condition-manage");
  await page.locator('[data-condition-option="invisible"]').check();
  await page.locator("#tabletop-condition-form").getByRole("button", { name: "套用" }).click();
  assert.deepEqual(await manual(), ["invisible"]);
  await tag.click();
  await detail.getByRole("button", { name: "移除手動標記" }).click();
  assert.deepEqual(await manual(), []);
  assert.equal(await tag.count(), 1);
  await page.evaluate(() => TabletopMode.endState("test-glass"));
  await tag.waitFor({ state: "detached" });
  assert.equal(await flying(), false);
  await page.evaluate(() => {
    TabletopMode.applyState({ activeConditions: ["invisible"] });
    TabletopMode.startState("test-glass");
    TabletopMode.applyState({ ...TabletopMode.collectState(), activeConditions: ["invisible", "stunned"] });
  });
  assert.equal(await page.evaluate(() => TabletopMode.isStateActive("test-glass")), false);
  assert.ok((await manual()).includes("invisible"), "失能只結束能力提供的隱形");
}

async function verifyClassActionEffects(page) {
  // 虛構的術士能力同時消耗次數和術法點，骰式跟著職業等級改變。
  const charges = "test-lens";
  const points = "sorcerer-sorcery-points";
  await page.evaluate(({ charges, points }) => {
    const rules = classRules.sorcerer;
    rules.progression.testDie = { byLevel: { 2: 4, 5: 6 }, format: "2d{}" };
    rules.progression.lensDie = { byLevel: { 2: 4, 5: 6 }, format: "1d{}" };
    rules.progression.prismDie = { byLevel: { 2: 4, 5: 6 }, format: "d{}" };
    rules.features.push({ id: charges, name: "試驗透鏡", level: 2,
      resource: { key: charges, uses: 2, recover: { long: "all" } },
      actions: [
        { key: "test-mend", label: "修補光束", mode: "action", resource: charges, extraResource: { key: points, cost: 2 },
          effect: { kind: "healing", progression: "testDie", ability: "cha", target: "choice" } },
        { key: "test-ray", label: "散射光束", mode: "action",
          effect: { kind: "damage", formula: "3d4", ability: "cha", damageType: "光耀" } },
        { key: "test-shield", label: "折射護盾", mode: "action",
          effect: { kind: "temporary-hp", progression: "prismDie", multiplier: 2 } },
        { key: "test-ward", label: "星塵護盾", mode: "reaction", resource: charges,
          effect: { kind: "temporary-hp", progression: "lensDie", ability: "cha", optionalFromLevel: 5, target: "choice" } },
        { key: "test-wave", label: "星塵波", mode: "action",
          effect: { kind: "damage", formula: "1d4", addClassLevel: true, damageType: "cold",
            save: { ability: "dex", dcAbility: "spellcasting", onSuccess: "half" } } },
        { key: "test-boost", label: "聚焦加速", mode: "action",
          effect: { kind: "bonus", progression: "prismDie" } },
        { key: "test-dampen", label: "衰減光束", mode: "reaction", resource: charges,
          freeRoll: { fromLevel: 5, dice: "1d4", label: "餘暉" },
          effect: { kind: "reduction", formula: "1d6", ability: ["cha", "con"], minimum: 1 } },
        { key: "test-filter", label: "濾光", mode: "reaction", resource: charges, endConditions: ["blinded", "deafened"] },
        { key: "test-reflect", label: "反射", mode: "reaction", resource: charges,
          effect: { kind: "temporary-hp", formula: "1d6", addClassLevel: "half" } },
        { key: "test-spectrum", label: "分光透鏡", mode: "action",
          effect: { kind: "damage", progression: "lensDie", count: 2, damageTypes: ["radiant", "psychic"],
            save: { ability: "con", dcAbility: "cha", onSuccess: "half" } } },
        { key: "test-lens-glow", label: "透鏡（微光）", mode: "bonus",
          effect: { kind: "healing", formula: "1d4", ability: "cha", target: "choice" },
          presentation: { group: "微光", label: "修補", note: "餘光", useLabel: "選擇目標", costNote: "不消耗透鏡次數" } },
        { key: "test-lens-focus", label: "透鏡（聚光修補）", mode: "bonus", resource: charges,
          effect: { kind: "healing", formula: "2d4", ability: "cha", target: "choice" },
          presentation: { group: "聚光", label: "修補", note: "回復", useLabel: "聚光修補", shared: true,
            details: [{ id: "test-lens-focus:detail:0", level: 2 }, { id: "test-lens-focus:detail:1", level: 6 }] } },
        { key: "test-lens-flash", label: "透鏡（聚光閃擊）", mode: "bonus", resource: charges,
          effect: { kind: "damage", formula: "2d4", ability: "cha", damageType: "光耀" },
          presentation: { group: "聚光", label: "閃擊", note: "光耀", useLabel: "聚光閃擊", shared: true } }
      ] });
    Object.assign(classTabletopText.sorcerer.tabletop, {
      [charges]: "透鏡測試", "test-lens-focus:detail:0": "聚焦光束", "test-lens-focus:detail:1": "強化光束"
    });
    markClassContentChanged();
    applyStateObject({ class: "sorcerer", level: "5", cha: "14", con: "14", hp: "7", "auto-calculate-key-stats-toggle": true });
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("action");
    DiceRoller.setEnabled(false);
  }, { charges, points });
  const panel = page.locator("#tabletop-action-panel-action");
  const spent = () => page.evaluate(([key, points]) => [TabletopMode.getBuiltInResourceSpent(key),
    TabletopMode.getBuiltInResourceSpent(points), TabletopMode.getLifeStatus().currentHp], [charges, points]);
  const setPoints = n => page.evaluate(([key, n]) => TabletopMode.setBuiltInResourceSpent(key, n, 5), [points, n]);
  await panel.locator('[data-action-option-key="test-mend"]').click();
  const use = panel.locator(".tabletop-action-resource-use");
  const manual = async () => {
    await use.click();
    const dialog = page.getByRole("dialog", { name: "使用修補光束" });
    assert.match(await dialog.innerText(), /1 次試驗透鏡.*2 點術法點/);
    await targetPicker(dialog, "這次治療誰？").choose("self");
    await dialog.getByRole("button", { name: "使用能力" }).click();
    const total = page.getByRole("dialog", { name: "修補光束" });
    assert.match(await total.innerText(), /擲 2d6，加 2，輸入總值。/);
    await total.getByLabel("手動擲骰總值").fill("8");
    return total;
  };
  await (await manual()).getByRole("button", { name: "取消" }).click();
  assert.deepEqual(await spent(), [0, 0, 7]);
  const stale = await manual();
  await setPoints(1);
  await stale.getByRole("button", { name: "確定" }).click();
  assert.deepEqual(await spent(), [0, 1, 7]);
  await (await manual()).getByRole("button", { name: "確定" }).click();
  await page.getByRole("dialog", { name: "修補光束" }).getByRole("button", { name: "完成" }).click();
  assert.deepEqual(await spent(), [1, 3, 15]);
  await setPoints(4);
  await panel.getByText(/術法點不足/).waitFor();
  assert.ok(await use.isDisabled());
  await page.evaluate(() => DiceRoller.setEnabled(true));
  await panel.locator('[data-action-option-key="test-ray"]').click();
  await panel.locator('[data-action-resolution="test-ray"]').click();
  await closeDiceRoller(page);
  const roll = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0]);
  assert.equal(roll.expression, "3d4+2");
  assert.match(roll.label, /散射光束.*光耀/);
  const triggerEffect = async key => {
    await expandAction(panel.locator('[data-action-option-key="' + key + '"]'));
    await panel.locator('[data-action-resolution="' + key + '"]').click();
  };
  const latestRoll = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0]);
  await triggerEffect("test-boost");
  await closeDiceRoller(page);
  assert.match((await latestRoll()).label, /聚焦加速.*加值/);
  assert.equal((await latestRoll()).expression, "1d6");
  await triggerEffect("test-shield");
  await closeDiceRoller(page);
  const shield = await latestRoll();
  assert.match(shield.label, /折射護盾.*臨時 HP/);
  assert.equal(shield.expression, "(1d6) × 2");
  assert.equal(shield.values.length, 1);
  assert.equal(shield.total, shield.values[0].value * 2);
  assert.deepEqual(await page.evaluate(() => {
    const steps = [{ effect: { kind: "temporary-hp", formula: "1d6", multiplier: 2 } }];
    return [TabletopResolution.normalize(steps),
      TabletopResolution.normalizeClassAction([{ effect: { ...steps[0].effect, target: "self" } }])];
  }), [null, null], "效果倍率僅用於內建動作顯示他人獲得的臨時 HP");
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await panel.locator('[data-action-option-key="test-spectrum"]').click();
  await panel.locator('[data-action-resolution="test-spectrum"]').click();
  const spectrum = page.getByRole("dialog", { name: "使用分光透鏡" });
  await spectrum.getByRole("combobox").selectOption("radiant");
  await spectrum.getByRole("button", { name: "結算" }).click();
  const total = page.getByRole("dialog", { name: "分光透鏡", exact: true });
  assert.match(await total.innerText(), /擲 2d6，輸入總值。/);
  await total.getByLabel("手動擲骰總值").fill("9");
  await total.getByRole("button", { name: "確定" }).click();
  assert.match(await total.innerText(), /體質豁免.*DC 13[\s\S]*光耀 9.*成功減半 4/);
  await total.getByRole("button", { name: "完成" }).click();
  await page.evaluate(() => DiceRoller.setEnabled(true));
  assert.deepEqual(await spent(), [1, 4, 15]);

  // 同名短標靠分組與副標辨識。常用、排序與隱藏仍針對個別入口。
  await page.evaluate(() => TabletopActions.setMode("bonus"));
  const bonus = page.locator("#tabletop-action-panel-bonus");
  const option = key => bonus.locator(`[data-action-option-key="test-lens-${key}"]`);
  const description = bonus.locator(".tabletop-action-description");
  const groups = bonus.locator(".tabletop-action-group");
  const keys = locator => locator.locator('[data-action-option-key^="test-lens-"]').evaluateAll(nodes =>
    nodes.map(node => node.dataset.actionOptionKey));
  const shared = groups.filter({ has: page.locator('[data-action-option-key="test-lens-focus"]') });
  assert.deepEqual(await keys(shared), ["test-lens-focus", "test-lens-flash"]);
  assert.match(await shared.locator(".tabletop-action-group__title").innerText(), /聚光.*共用 1／2 次/u);
  assert.deepEqual(await option("glow").locator("span").allInnerTexts(), ["修補", "餘光"]);
  assert.deepEqual(await option("focus").locator("span").allInnerTexts(), ["修補", "回復"]);
  assert.match(await option("focus").getAttribute("aria-label"), /聚光.*修補.*回復/u);
  await option("glow").click();
  assert.equal(await description.locator("[data-action-resolution]").innerText(), "選擇目標");
  assert.equal(await description.locator(".tabletop-action-resource-status").innerText(), "不消耗透鏡次數");
  await option("focus").click();
  assert.match(await description.innerText(), /透鏡（聚光修補）[\s\S]*聚焦光束/u);
  assert.doesNotMatch(await description.innerText(), /強化光束|透鏡測試/u);
  assert.equal(await description.locator(".tabletop-action-resource-use").innerText(), "聚光修補");
  await description.locator(".tabletop-action-favorite").click();
  await page.locator("#tabletop-action-tab-favorites").click();
  const favorite = page.locator('#tabletop-action-panel-favorites [data-action-option-key="official:bonus:test-lens-focus"]');
  assert.deepEqual(await favorite.locator("span").allInnerTexts(), ["透鏡（聚光修補）", "附贈"]);
  await page.evaluate(() => {
    TabletopMode.setTabletopActionOrder({ bonus: ["official:bonus:test-lens-flash", "official:bonus:test-lens-glow", "official:bonus:test-lens-focus"] });
    TabletopActions.setMode("bonus");
  });
  assert.deepEqual(await keys(bonus), ["test-lens-flash", "test-lens-glow", "test-lens-focus"]);
  await page.evaluate(() => TabletopMode.setTabletopActionHidden("official:bonus:test-lens-flash", true));
  await option("flash").waitFor({ state: "detached" });
  assert.deepEqual(await keys(bonus), ["test-lens-glow", "test-lens-focus"]);
  assert.deepEqual(await keys(shared), ["test-lens-focus"]);
  assert.deepEqual(await spent(), [1, 4, 15]);

  // 低等級仍可使用原反應，追加骰只看該職業等級，法術 DC 的熟練加值看總等級。
  const effects = await page.evaluate(() => {
    const setup = (level, ability) => applyStateObject({
      class: "fighter", level: "5", int: "10", cha: "14", hp: "7", "auto-calculate-key-stats-toggle": true,
      "spellcasting-ability": "int", __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level,
        options: { values: { "mc-spellcasting-ability": ability }, lists: {} } }] }
    });
    const find = (mode, key) => ActionPanel.getTabletopOptions(mode).find(item => item.key === key);
    setup(4, "");
    const unselected = find("action", "test-wave").resolution;
    const levels = [4, 5].map(level => {
      setup(level, "cha");
      const ward = find("reaction", "test-ward");
      const wave = find("action", "test-wave").resolution[0];
      return [ward.resourceKey, ward.resolution?.[0].effect || null, wave.effect.add, wave.check.dc];
    });
    return { unselected, levels };
  });
  assert.equal(effects.unselected, undefined, "術士兼職未選施法屬性時，不借用起始職業的智力 DC");
  const levelBonus = { source: "class-level", classId: "sorcerer" };
  assert.deepEqual(effects.levels, [
    [charges, null, levelBonus, 14],
    [charges, { kind: "temporary-hp", formula: "1d6", target: "choice", add: { source: "ability", ability: "cha" } }, levelBonus, 14]
  ]);

  await page.evaluate(() => {
    applyStateObject({ class: "sorcerer", level: "5", cha: "16", con: "12", hp: "8", activeConditions: ["blinded", "deafened", "prone"] });
    TabletopMode.setPanel("actions");
    TabletopActions.setMode("reaction");
    DiceRoller.setEnabled(true);
  });
  const reaction = page.locator("#tabletop-action-panel-reaction");
  const choose = key => expandAction(reaction.locator('[data-action-option-key="test-' + key + '"]'));
  const spend = reaction.locator(".tabletop-action-resource-use");
  const decision = page.locator(".app-dialog__surface:visible");
  const confirm = () => decision.getByRole("button", { name: "使用能力", exact: true }).click();
  const used = () => page.evaluate(key => TabletopMode.getBuiltInResourceSpent(key), charges);
  await choose("filter");
  await spend.click();
  await decision.getByRole("button", { name: "取消" }).click();
  assert.equal(await used(), 0);
  await spend.click();
  await confirm();
  assert.equal(await used(), 1);
  assert.deepEqual(await page.evaluate(() => TabletopMode.collectState().activeConditions), ["prone"]);
  await spend.and(page.locator(":disabled")).waitFor();
  await choose("reflect");
  await spend.click();
  await confirm();
  await closeDiceRoller(page);
  assert.equal((await latestRoll()).expression, "1d6+2");
  await choose("dampen");
  assert.ok(await spend.isDisabled());
  await reaction.getByRole("button", { name: /餘暉 1d4/ }).click();
  await page.getByLabel("屬性調整值", { exact: true }).selectOption("con");
  await confirm();
  await closeDiceRoller(page);
  assert.equal((await latestRoll()).expression, "1d4+1");
  assert.equal(await used(), 2, "已用完次數時仍可選擇獨立骰式，不再扣費");
  assert.equal(await page.evaluate(() => TabletopResolution.normalize([{ effect: { kind: "reduction", formula: "1d4" } }])), null);
}

// 判定與實際擲骰一起檢查。不同入口的同一項檢定都要保留雙方來源，且只產生一筆擲骰。
async function verifyD20Modes(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.setDefaultTimeout(6500);
  page.on("pageerror", error => errors.push(String(error)));
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const choose = name => dialog.getByRole("button", { name, exact: true }).click();
  const state = (extra = {}) => page.evaluate(async extra => {
    AppDialog.dismissToasts();
    TabletopMode.setMode("sheet");
    await applyCharacterWithLibrary({ class: "fighter", subclass: "champion", level: "4", race: "human", background: "soldier",
      str: "14", dex: "14", con: "14", int: "10", wis: "12", cha: "10", hp: "35", armor: "", mainHand: "短劍", offHand: "",
      "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, __autoCalculatedChecks: true,
      __multiclass: { enabled: false, classes: [] }, activeConditions: [], activeStates: [], __inventory: { version: 1, items: [] }, ...extra });
    DiceRoller.setEnabled(true);
    TabletopMode.setMode("tabletop");
    TabletopMode.setPanel("skills");
    AppDialog.dismissToasts();
    window.testRolls = [];
    const faces = [20, 2, 3];
    crypto.getRandomValues = values => values.fill((faces.shift() || 1) - 1);
  }, extra);
  const skill = name => page.locator("#tabletop-skill-values").getByRole("button", { name: new RegExp("擲" + name) });
  const last = async () => {
    await page.waitForFunction(() => testRolls.length > 0);
    return page.evaluate(() => {
      AppDialog.dismissToasts();
      return testRolls.splice(0);
    });
  };
  try {
    await addUserLibraryHelper(page);
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(() => {
      window.onboardingTour?.finish?.();
      window.addEventListener("diceroll", event => testRolls.push(event.detail));
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
    });
    const armor = { armor: "鎖子甲", __inventory: { version: 1, items: [{ uid: "mail", itemId: "鎖子甲", quantity: 1 }] } };
    await state(armor);
    await skill("隱匿").click();
    assert.match(await dialog.innerText(), /隱匿劣勢（鎖子甲）/u);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await choose("關閉訊息");
    assert.equal(await page.evaluate(() => testRolls.length), 0, "關閉視窗不擲骰");
    await skill("隱匿").click();
    await choose("劣勢");
    const rolls = await last();
    assert.equal(rolls.length, 1);
    assert.deepEqual(rolls[0].values, [20, 2]);
    assert.equal(rolls[0].keptValue, 2);
    assert.equal(rolls[0].keepLowest, true);
    await state({ ...armor, class: "wizard", subclass: "", mainHand: "", offHand: "短劍" });
    const attackModes = await page.evaluate(() => ["str", "dex", "int"].map(ability =>
      getTabletopRollSources({ d20Kind: "attack", attack: "unarmed", ability }).disadvantages.length));
    assert.deepEqual(attackModes, [1, 1, 0], "沒有武器攻擊列時，未受訓的護甲仍影響用力量或敏捷的徒手打擊");
    const feat = { id: "user-feat-rollmode", name: "測試步法", type: "general", grants: {
      advantage: ["敏捷檢定", "隱匿", "體質豁免"], disadvantage: ["隱匿", "專注"]
    }, effects: [{ name: "步法", text: "用於檢定。" }] };
    await state({ ...armor, "derived-feat-fighter-level-4": feat.id, __userContent: { version: 1, feats: [feat] }, activeConditions: ["poisoned"] });
    const sources = await page.evaluate(() => getTabletopRollSources({ d20Kind: "check", d20Target: "隱匿" }));
    assert.equal(sources.advantages.length, 2);
    assert.equal(sources.disadvantages.length, 3);
    await skill("隱匿").click();
    await choose("D20檢定");
    assert.equal((await last())[0].values.length, 1, "多個優勢和更多劣勢仍只擲一顆");
    const preparing = page.evaluate(() => TabletopResolution.prepareD20({ d20Kind: "self-save", d20Target: "concentration", label: "專注" }));
    await choose("D20檢定");
    const cancel = await preparing;
    assert.equal(cancel.rollModeNote, "優劣相抵", "專注繼承體質豁免，與專注劣勢相抵");
    await state({ activeConditions: ["restrained", "incapacitated"] });
    await page.locator("#tabletop-saving-throw-values").getByRole("button", { name: /^擲敏捷豁免/u }).click();
    await choose("劣勢");
    assert.equal((await last())[0].keptValue, 2);
    await page.evaluate(() => TabletopMode.setPanel("overview"));
    await page.locator("#tabletop-initiative button").first().click();
    await choose("D20檢定");
    assert.equal((await last())[0].values.length, 1, "勇士先攻優勢與失能相抵");
    const indomitable = { level: "9", activeConditions: ["restrained"], "derived-feat-fighter-level-4": "", builtInResourceUsage: {} };
    for (const exhaustionLevel of [0, 1]) {
      await state({ ...indomitable, exhaustionLevel });
      await page.locator("#tabletop-saving-throw-values").getByRole("button", { name: /^擲敏捷豁免/u }).click();
      await choose("劣勢");
      assert.equal((await last())[0].keptValue, 2);
      await page.getByRole("button", { name: "使用不屈", exact: true }).click();
      const replace = dialog.getByLabel("選擇重擲的 d20");
      assert.equal(await replace.inputValue(), "1", "預設重擲較低的一顆");
      if (exhaustionLevel) assert.match(await dialog.innerText(), /力竭 2/u);
      await choose("確認失敗，重擲");
      await page.getByText(exhaustionLevel ? /重擲 3，與保留的 20 取低，3 \+9 = 12/u : /重擲 3，與保留的 20 取低，3 \+11 = 14/u).waitFor();
      assert.deepEqual((await last())[0].values, [3], "只新增一顆原骰，保留原調整值和另一顆骰");
    }
    await state({ ...indomitable, exhaustionLevel: 1 });
    const staged = page.evaluate(() => TabletopResolution.run([{
      check: { kind: "self-save", ability: "dex", dc: 15 }, effect: { kind: "damage", fixed: 1, target: "self" }
    }]));
    await choose("劣勢");
    await choose("確認失敗，重擲");
    await choose("失敗");
    assert.equal((await staged).results[0].total, 12, "分段結算已自動扣力竭，重擲不重複扣");
    await choose("完成");
    // 危害的原預選仍是較高加值，勇士可改用具優勢的運動。中毒時先與其相抵。
    for (const poisoned of [false, true]) {
      await state({ activeConditions: poisoned ? ["falling", "poisoned"] : ["falling"], "derived-feat-fighter-level-4": "" });
      await page.evaluate(() => {
        TabletopMode.setPanel("overview");
        document.getElementById("skill-運動").value = "+3";
        document.getElementById("skill-體操").value = "+4";
      });
      await page.locator('.tabletop-condition-tag[data-condition-key="falling"]').click();
      const selected = dialog.getByRole("combobox", { name: "落水減傷技能" });
      assert.equal(await selected.inputValue(), "體操");
      assert.equal(await selected.locator('option[value="運動"]').textContent(), poisoned ? "運動 +3（優劣相抵）" : "運動 +3（優勢）");
      await selected.selectOption("運動");
      await choose("落水減傷豁免");
      await choose(poisoned ? "D20檢定" : "優勢");
      const [roll] = await last();
      assert.equal(roll.expression, poisoned ? "1d20+3" : "2d20 取高+3");
      assert.match(roll.label, /落水減傷：運動檢定/u);
      await choose("關閉");
    }
    await state({ "derived-feat-fighter-level-4": "" });
    // 沒有已知來源也先詢問。三個按鈕等寬並排、順序固定，已知來源排除的擲法停用。
    await keepD20Prompt(page);
    const buttons = () => page.getByRole("button", { name: "D20檢定", exact: true }).waitFor().then(() => dialog.locator(".app-dialog__actions button").evaluateAll(nodes => nodes.map(node => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return { text: node.textContent, off: node.disabled, primary: node.classList.contains("app-dialog__button--primary"), left, top, width, height };
    })));
    const describe = list => list.map(({ text, off, primary }) => text + (off ? "停用" : "") + (primary ? "主" : ""));
    for (const width of [320, 412, 720]) {
      await page.setViewportSize({ width, height: 900 });
      await skill("隱匿").click();
      const list = await buttons();
      assert.deepEqual(describe(list), ["劣勢", "D20檢定主", "優勢"]);
      assert.ok(list.every(item => Math.abs(item.width - list[0].width) < 1 && item.top === list[0].top && item.height >= 44), `三個按鈕在 ${width}px 等寬並排`);
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await page.evaluate(() => testRolls.length), 0, "選擇前不擲骰");
      await choose("劣勢");
      const [roll] = await last();
      assert.deepEqual([roll.values.length, roll.keepLowest], [2, true]);
    }
    for (const [extra, expected] of [
      [armor, ["劣勢主", "D20檢定", "優勢停用"]],
      [{ activeConditions: ["poisoned"], "derived-feat-fighter-level-4": feat.id, __userContent: { version: 1, feats: [{ ...feat, grants: { advantage: ["隱匿"] } }] } },
        ["劣勢停用", "D20檢定主", "優勢停用"]],
      [{ "derived-feat-fighter-level-4": feat.id, __userContent: { version: 1, feats: [{ ...feat, grants: { advantage: ["隱匿"] } }] } },
        ["劣勢停用", "D20檢定", "優勢主"]]
    ]) {
      await state(extra);
      await skill("隱匿").click();
      assert.deepEqual(describe(await buttons()), expected);
      await choose("關閉訊息");
    }
    // 攻擊結算先詢問，選完才擲命中，再由玩家確認結果。
    await state();
    const attack = page.evaluate(() => TabletopResolution.run([{ check: { kind: "attack", attack: "spell", ability: "int" }, effect: { kind: "damage", formula: "1d6" } }])).catch(error => error);
    assert.deepEqual(describe(await buttons()), ["劣勢", "D20檢定主", "優勢"]);
    assert.equal(await page.evaluate(() => testRolls.length), 0);
    await choose("優勢");
    assert.equal((await last())[0].keptValue, 20);
    await choose("未命中");
    await attack;
    // 關閉擲骰功能時由玩家手擲，不多問。
    const manual = await page.evaluate(async () => {
      DiceRoller.setEnabled(false);
      const roll = await TabletopResolution.prepareD20({ d20Kind: "check", d20Target: "歷史", label: "歷史" });
      DiceRoller.setEnabled(true);
      return roll.count;
    });
    assert.equal(manual, 1);
    const direct = await page.evaluate(() => {
      const roll = { sides: 20, count: 2, notify: false };
      return [DiceRoller.roll({ ...roll, keepHighest: true, keepLowest: true }).values.length,
        DiceRoller.roll(roll).values.length];
    });
    assert.deepEqual(direct, [1, 2], "直接傳入互斥旗標也只擲一顆，普通 2d20 仍擲兩顆相加");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// 只需要一張開好的角色卡的檢查，各自開新頁面。
const sheetPageErrors = [];
function onSheetPage(check) {
  const run = async (browser, url) => {
    const page = await browser.newPage();
    try {
      page.on("pageerror", error => sheetPageErrors.push(String(error)));
      await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
      await gotoWorkspaceSheet(page, url);
      await page.waitForFunction(() => !!window.ActionPanel && !!window.TabletopMode);
      await check(page, url);
    } finally { await page.close(); }
  };
  return Object.defineProperty(run, "name", { value: check.name });
}

async function verifyActionCoverage(page) {
  console.log(`Action metadata: ${await verifyCoverage(page)} coverage assertions passed.`);
}

// 依區段列出要跑的檢查。沒有指定區段時全部都跑，順序就是執行順序。
function listChecks(section) {
  const { verifyBarbarianActions } = require("./tools/regression-barbarian");
  const { verifyBardActions } = require("./tools/regression-bard");
  const { verifyClericActions } = require("./tools/regression-cleric");
  const { verifyDruidActions } = require("./tools/regression-druid");
  const { verifyMonkActions } = require("./tools/regression-monk");
  const { verifyRogueChecks } = require("./tools/regression-rogue-checks");
  const { verifyRogueDamage } = require("./tools/regression-rogue-damage");
  const { verifyRogueHiding } = require("./tools/regression-rogue-hiding");
  const { verifyInvisibility } = require("./tools/regression-invisibility");
  const { verifyPaladinActions } = require("./tools/regression-paladin");
  const { rangerChecks } = require("./tools/regression-ranger");
  const { verifySelfSpells } = require("./tools/regression-self-spells");
  const { verifySorcererActions } = require("./tools/regression-sorcerer");
  const { verifyWarlockActions } = require("./tools/regression-warlock");
  const { verifyWeaponAttacks } = require("./tools/regression-weapon-attacks");
  const { verifyWizardActions } = require("./tools/regression-wizard");
  // 不開瀏覽器的格式檢查，每個區段都先跑。
  const content = [verifyFeatContent, verifyUserDiceTemplates, verifyUserGrantShapes];
  const cleric = [verifyClericChannelDivinity, verifyClericStrikesAndIntervention, verifyClericActions, verifySelfSpells];
  const rogue = [verifyRogueActions, verifyRogueChecks, verifyRogueDamage, verifyRogueHiding, verifyInvisibility];
  const classActions = [
    verifyBardTabletop, verifyActionCardToggle, verifyOperationArea, ...cleric, verifyLayOnHands, verifyPaladinAuras, verifyPaladinStates, verifyPaladinActions,
    verifyFighterResources, verifyRangerActions, ...rangerChecks, ...rogue, verifyBarbarianActions, verifyBardActions, verifyDruidActions,
    verifyMonkActions, verifySorcererActions, verifyWarlockActions, verifyWizardActions, verifySrdSubclassTabletop, verifyFavoriteActions
  ];
  const sections = {
    "--paladin-only": [verifyPaladinStates, verifyPaladinAuras, verifyLayOnHands, verifySacredWeapon, verifyPaladinActions],
    "--lay-on-hands-only": [verifyLayOnHands, verifyPaladinAuras],
    "--fighter-only": [verifyFighterResources],
    "--ranger-only": [verifyRangerActions, ...rangerChecks],
    "--rogue-only": rogue,
    "--bard-only": [verifyBardActions],
    "--barbarian-only": [verifyBarbarianActions, verifyRageStateLifecycle],
    "--monk-only": [verifyMonkActions],
    "--sorcerer-only": [verifySorcererActions],
    "--warlock-only": [verifyWarlockActions],
    "--wizard-only": [verifyWizardActions],
    "--cleric-only": cleric,
    "--druid-only": [verifyDruidActions],
    "--resolution-only": [verifySharedActionResolution, verifyWeaponAttacks, onSheetPage(verifyManualWeaponVisibility), verifyEquipmentLoadout],
    "--operation-area-only": [verifyBardTabletop, verifyActionCardToggle, verifyOperationArea, verifyFavoriteActions, verifyUserFeatDice, verifyUserClassOptionsTabletop],
    "--class-actions-only": [
      ...classActions, onSheetPage(verifyActionCoverage), onSheetPage(verifyClassTabletopUpdates), verifyRageStateLifecycle,
      verifyUserSubclassActionConfirmation, verifyUserClassOptionsTabletop
    ]
  };
  if (section) {
    assert(Object.hasOwn(sections, section), `Unknown option: ${section}`);
    return [...content, ...sections[section]];
  }
  return [
    ...content, ...classActions, verifyCustomSpellClassFeatures, verifyCustomSpellScaling, verifyMergedActionUi,
    verifyCustomSpellUi, verifyFillValuesInSpellsAndActions, verifyTabletopSpellPanelLayout, onSheetPage(verifyActionCoverage),
    onSheetPage(verifyUiAndPersistence), onSheetPage(verifyClassTabletopUpdates), verifySharedActionResolution, verifyWeaponAttacks,
    verifyConditionEffects, verifyDeathSaveMagicItems, verifyUnconsciousDropsHands, onSheetPage(verifyManualWeaponVisibility),
    verifyEquipmentLoadout, verifyProficiencyBonusDisplay, verifyAutomaticFeatRows, verifyFeatDisclosureMemory, verifyFeatEligibilityWarnings,
    verifyLegacyShareFeatCompatibility, verifyLegacyEmptyFeatRows, verifyFeatSetSeparation, verifyManualFeatCategories,
    verifyUserFeatActions, verifyUserFeatEligibility, verifyUserFeatDice, verifyUserFeatResourceUse,
    verifyUserSubclassResourceButtons, verifyUserSubclassActionConfirmation, verifyUserSubclassOptionsTabletop,
    verifyUserClassOptionsTabletop, verifyUserGrantedSpellsTabletop, verifyFontOfMagicDialog, verifyOriginalExpansionFeats,
    verifyUserFeatChoiceGrants, verifyUserGrantDisplays, verifyD20Modes, verifyUserFixedBonuses, verifyUserCheckAttackBonuses,
    verifyToggleNumericalEffects, verifyJackOfAllTradesSrd, verifyUserItemFixedBonuses, verifyUnarmedStrikes,
    verifyMulticlassC7, verifyRageStateLifecycle
  ];
}

async function main() {
  const { only, list, rest } = parseCheckArgs(process.argv.slice(2));
  const useWebkit = rest.includes("--webkit");
  const sections = rest.filter(arg => arg !== "--webkit");
  assert(sections.length <= 1, "Choose at most one section");
  assert(!only || !sections.length, "--only cannot be combined with a section");
  const checks = selectChecks(listChecks(sections[0]), only);
  if (list) return console.log(checks.map(check => check.name).join("\n"));
  const root = __dirname;
  const server = http.createServer((req, res) => {
    const address = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(address.pathname);
    // 角色首頁會清除站主參數。新增或切換角色的站內導覽也要以站主身分載入。
    if ((pathname === "/" || pathname === "/index.html") && address.searchParams.get("analytics") !== "owner") {
      address.searchParams.set("analytics", "owner");
      res.writeHead(302, { Location: address.pathname + address.search }).end();
      return;
    }
    const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404).end(); return; }
      res.setHeader("Content-Type", {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8"}[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = useWebkit ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const url = `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`;
    if (!await runChecks(checks, { browser, url, errors: sheetPageErrors, script: "validate-action-metadata.js" })) process.exitCode = 1;
    else console.log("Tabletop action regression passed.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
