"use strict";

// Full authored library and optional padding with legal forward-compatible works.
function makeWorkspaceLibrary({ targetBytes = 0 } = {}) {
  const repeated = (count, create) => Array.from({ length: count }, (_, index) => create(index + 1));
  const id = (kind, index) => "user-" + kind + "-" + String(index).padStart(8, "0");
  const spellId = index => "custom-spell-capacity-" + index;
  const phrase = "編寫容量與角色依賴測試。";
  const description = length => phrase.repeat(Math.ceil(length / phrase.length)).slice(0, length);
  const name = (prefix, index, length) => prefix.padEnd(length - String(index).length, "測") + index;
  const options = (count, maximum, sum) => repeated(count, n => {
    const length = Math.min(maximum, sum - (count - n));
    sum -= length;
    return { n, name: name("選項", n, 16), text: description(length) };
  });
  const optionSet = { mode: "learn", count: 2, itemSeq: 12, items: options(12, 1000, 12000) };
  const feature = (prefix, n, level, textLength, detail = {}) => ({
    n, level, name: name(prefix, n, 16), text: description(textLength), ...detail
  });
  const classes = repeated(6, n => ({
    id: id("cl", n), name: name("自創職業", n, 16), shortName: { medium: "旅" + n, narrow: "旅" + n, pdf: "旅" + n },
    hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"], skills: { choose: 2, from: "any" },
    proficiencies: {}, multiclass: {}, subclassLevels: [3, 6, 10, 14],
    spellcasting: { progression: "full", ability: "int", list: "wizard",
      spells: repeated(80, spellId), cantrips: [{ level: 1, value: 2 }], prepared: [{ level: 1, value: 2 }] },
    featureSeq: 12, features: repeated(12, seq => feature("職業能力", seq, seq, 2000, seq === 1 ? { optionSet } : {}))
  }));
  const feats = repeated(30, n => ({
    id: id("feat", n), name: name("專長", n, 16), type: "origin",
    effects: repeated(2, effect => ({ name: name("效果", effect, 16), text: description(2000) }))
  }));
  const subclasses = repeated(24, n => ({
    id: id("sc", n), class: classes[Math.floor((n - 1) / 4)].id, name: name("子職", n, 16), shortName: "學派",
    intro: description(600), featureSeq: 5, features: repeated(5, seq => feature("子職能力", seq, [3, 3, 6, 10, 14][seq - 1], 2000,
      seq === 1 ? { optionSet } : {}))
  }));
  const races = repeated(12, n => ({
    id: id("race", n), name: name("種族", n, 6), creatureType: "人型生物", sizes: ["中型"], speed: 30, intro: description(1000),
    traitSeq: 3, traits: repeated(3, seq => feature("種族特質", seq, 1, seq === 3 ? 1000 : 2000))
  }));
  const backgrounds = repeated(12, n => ({
    id: id("bg", n), name: name("背景", n, 6), intro: description(1200), abilities: ["str", "dex", "int"], feat: { id: feats[n - 1].id },
    skills: ["運動", "察覺"], tool: { fixed: "木匠工具" }, equipmentA: description(300)
  }));
  const spells = repeated(80, n => ({
    spellId: spellId(n), nameZh: name("法術", n, 80), level: 1, school: "幻術", castingTime: "custom", castingTimeText: description(240),
    ritual: false, rangeType: "custom", rangeFeet: 1, rangeText: description(240), verbal: true, somatic: true,
    material: true, materials: description(1000), duration: "custom", durationText: description(240), concentration: false,
    description: description(8000), classes: [classes[(n - 1) % classes.length].id]
  }));
  const items = repeated(50, n => ({
    id: id("item", n), kind: "wondrous", name: name("魔法物品", n, 16), rarity: "rare", use: "held", text: description(3000),
    pool: { label: "充能", max: 10 }, actionSeq: 4,
    uses: repeated(4, seq => ({ n: seq, name: "用途" + seq, type: "action", cost: 1, text: description(500) }))
  }));
  const classOptions = repeated(40, n => ({
    id: id("co", n), kind: n <= 30 ? "invocation" : "metamagic",
    name: name("職業選項", n, 16), text: description(1500), ...(n > 30 ? { cost: 1 } : {})
  }));
  const creatures = repeated(12, n => ({
    id: id("creature", n), name: name("哨塔", n, 12), self: "哨塔測試資料卡甲", nameEn: name("Capacity Sentinel", n, 40),
    intro: description(400), size: "small", type: "construct", alignment: "unaligned", cr: "1/2",
    ac: 13, initiative: 1, hp: { dice: "4d8+4" }, speed: { walk: 20 },
    abilities: { str: 12, dex: 12, con: 12, int: 5, wis: 10, cha: 5 }, passivePerception: 10, entrySeq: 10,
    traits: repeated(6, seq => ({ id: "e" + seq, name: "特性" + seq, text: description(800) })),
    actions: repeated(4, seq => ({ id: "e" + (seq + 6), name: "動作" + seq, text: description(800) }))
  }));
  const optionLibraries = repeated(8, n => ({
    id: id("ol", n), name: name("自創選項庫", n, 16), shortName: "選" + n, intro: description(600),
    attach: { kind: "subclass", id: subclasses[n - 1].id }, picks: [{ level: 3, value: 2 }], optionSeq: 40,
    options: options(40, 1000, 12000)
  }));
  const library = { version: 2, feats, classes, subclasses, races, spells, items, backgrounds, classOptions, creatures, optionLibraries };
  fillLibraryBytes(library, targetBytes);
  return library;
}

function fillLibraryBytes(library, targetBytes) {
  const size = value => Buffer.byteLength(JSON.stringify(value));
  let used = size(library);
  let group = [];
  for (let index = 0; index < 720 && used < targetBytes - 100; index += 1) {
    if (index % 60 === 0) {
      const key = "compatPayload" + (index / 60);
      group = library[key] = [];
      used += size(key) + 4; // comma, colon and empty array
    }
    const work = { id: "capacity-record-" + index, text: "", extraText: "" };
    const overhead = size(work) + (group.length ? 1 : 0);
    const length = Math.floor(Math.min(120000, targetBytes - used - overhead) / 3);
    if (length < 1) break;
    work.text = "卷".repeat(Math.min(length, 20000));
    work.extraText = "頁".repeat(Math.max(0, length - 20000));
    group.push(work);
    used += overhead + length * 3;
  }
}

// 同一份 V10 範例從匯入、編輯到跑團施法。選 5 環時可同時核對升環與奇數除法。
function makeSummonLibrary() {
  const creature = {
    id: "user-creature-fogguard", name: "霧中守衛", size: "medium", type: "undead", alignment: "unaligned",
    cr: "none", ac: "11+{法術環階}", initiative: "shared", hp: { value: "30+10*({法術環階}-3)" }, speed: { walk: 30 },
    abilities: { str: 14, dex: 12, con: 14, int: 8, wis: 12, cha: 8 }, saves: { dex: "1+{熟練}" },
    skills: [{ skill: "察覺", bonus: "1+{熟練}" }], passivePerception: "11+{熟練}", entrySeq: 3,
    actions: [
      { id: "e1", name: "連擊", multiattack: [{ ref: "e2", count: "{法術環階}/2" }] },
      { id: "e2", name: "霜爪", attack: { kind: "melee", bonus: "{法術命中}", reach: 5 },
        hit: [{ dice: "1d8+3+{法術環階}", type: "cold" }], onHit: [{ condition: "grappled", escapeDc: "{法術DC}" }] },
      { id: "e3", name: "寒霧", save: { ability: "con", dc: "{法術DC}", targetText: "範圍內每個生物",
        failure: [{ dice: "{法術環階}d6", type: "cold" }], success: "half" } }
    ]
  };
  const spell = {
    spellId: "custom-spell-fogguard", nameZh: "召來守衛", level: 3, school: "咒法", castingTime: "action", castingTimeText: "",
    ritual: false, rangeType: "touch", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "",
    duration: "instant", durationText: "", concentration: false, classes: ["wizard"],
    description: "以 {法術環階} 環召來{霧中守衛}。傷害 {法術環階}d6，DC {法術DC}。"
  };
  return { version: 10, creatures: [creature], spells: [spell] };
}

module.exports = { makeWorkspaceLibrary, makeSummonLibrary };
