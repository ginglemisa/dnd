"use strict";

const assert = require("node:assert/strict");

// 房規庫第 12 版的背景與職業寫法。沿用 validate-custom-class-library.js 的網站 VM，只看讀取結果，不寫入內容庫。
function verifyLibraryFormats(options) {
  // 這個 VM 不載入畫面模組與裝備目錄。補上少量清單，才能分辨不存在的語言、工具與武器，結束後還原。
  const { context, inside } = options;
  const languages = inside([["dwarvish", "矮人語"], ["elvish", "精靈語"], ["giant", "巨人語"]].map(([value, label]) => ({ value, label })));
  const lists = {
    getGrantLanguageOptions: () => languages,
    ToolProficiencyCatalog: { isTool: name => ["盜賊工具", "領航員工具", "骰子"].includes(name) },
    EQUIPMENT_WEAPON_DEFINITIONS: inside(["長劍", "刺劍", "短弓"].map(name => ({ name })))
  };
  const before = Object.keys(lists).map(key => [key, Object.getOwnPropertyDescriptor(context, key)]);
  Object.assign(context, lists);
  try { verify(options); } finally {
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(context, key, descriptor);
      else delete context[key];
    }
  }
}

function verify({ api, inside, own, record, caster }) {
  const inspect = data => own(api.inspectLibrary(inside(data)));
  const base = { id: "user-bg-lamp0001", name: "守燈人", skills: ["察覺", "歷史"], equipmentA: "提燈、油 3 瓶、旅行者服裝" };
  const full = { ...base, abilities: ["con", "int", "wis"], feat: { id: "警覺" }, tool: { fixed: "盜賊工具" } };
  const library = (backgrounds, version = api.VERSION) => ({ version, backgrounds: [].concat(backgrounds) });
  const accept = (background, label) => {
    const result = inspect(library(background));
    assert.equal(result.status, "ok", `${label} ${JSON.stringify(result.issues)}`);
    assert.deepEqual(result.library.backgrounds, [background], label);
    assert.deepEqual(inspect(result.library).library, result.library, `${label}，再次讀取不變`);
  };
  const reject = (background, field, label) => {
    const result = inspect(library(background));
    assert.equal(result.status, "invalid", label);
    assert.equal(result.path, "backgrounds[0]", label);
    if (field) assert.deepEqual(result.issues.map(issue => issue.field), [field], label);
    return result.issues;
  };

  assert.equal(api.VERSION, 12);
  accept(base, "屬性加值、起源專長與工具都可省略");
  accept(full, "既有寫法不變");
  accept({ ...base, abilities: full.abilities }, "只省略專長和工具");
  accept({ ...base, feat: { id: "user-feat-missing1" } }, "專長有寫但暫缺時保留引用");
  for (const tool of [{ fixed: "盜賊工具" }, { chooseFrom: "gaming" }, { name: "陸上載具" }, { name: "字".repeat(12) },
    [{ chooseFrom: "gaming" }, { name: "陸上載具" }], [{ fixed: "領航員工具" }, { name: "水上載具" }], [{ name: "飛行載具" }, { name: "水上載具" }],
    [{ chooseFrom: "artisan" }, { chooseFrom: "instrument" }]]) accept({ ...base, tool }, `工具 ${JSON.stringify(tool)}`);
  // 內建工具清單之後可能變長，同名的自填名稱仍須讀得進來。編輯器與角色卡另外引導改選內建項目。
  accept({ ...base, tool: { name: "盜賊工具" } }, "與內建工具同名的自填名稱");
  for (const grants of [{ languages: ["elvish"] }, { languages: { choose: 2 } }, { languages: { fixed: ["elvish"], choose: 1, from: ["dwarvish", "giant"] } },
    { languageNames: ["燈語"] }, { languages: { fixed: ["elvish"], choose: 1, from: ["dwarvish", "giant"] }, languageNames: ["燈語", "鐘語"] }]) {
    accept({ ...base, grants }, `語言 ${JSON.stringify(grants)}`);
  }

  for (const abilities of [[], ["str"], ["str", "dex", "dex"], null]) reject({ ...base, abilities }, "abilities", `屬性 ${JSON.stringify(abilities)}`);
  for (const feat of [null, "警覺", []]) reject({ ...base, feat }, "feat", `專長 ${JSON.stringify(feat)}`);
  reject({ ...base, feat: { id: "" } }, "", "空白專長編號不等於沒有提供");
  for (const tool of [[], [{ name: "陸上載具" }], [{ name: "陸上載具" }, { name: "陸上載具" }], [{ fixed: "盜賊工具" }, { fixed: "盜賊工具" }],
    [{ name: "甲" }, { name: "乙" }, { name: "丙" }], [{ name: "陸上載具" }, null], [{ name: "陸上載具" }, { fixed: "不存在的工具" }],
    { name: "" }, { name: " " }, { name: "字".repeat(13) }, { name: "陸上\n載具" }, { name: 1 }, { name: "陸上載具", fixed: "盜賊工具" }]) {
    reject({ ...base, tool }, "tool", `工具 ${JSON.stringify(tool)}`);
  }
  // 原本就會拒絕、也沒有逐欄說明的寫法維持原樣。
  for (const tool of [null, {}, { fixed: "不存在的工具" }, { chooseFrom: "vehicle" }, { fixed: "盜賊工具", chooseFrom: "gaming" }]) {
    assert.deepEqual(reject({ ...base, tool }, "", `既有的工具錯誤 ${JSON.stringify(tool)}`), []);
  }
  for (const grants of [{}, null, [], { skills: ["察覺"] }, { languages: ["elvish"], resistances: ["fire"] }, { languages: [] }, { languages: ["不存在"] },
    { languages: { choose: 0 } }, { languages: { choose: 3, from: ["dwarvish", "giant"] } }, { languageNames: [] }, { languageNames: ["字".repeat(9)] }]) {
    reject({ ...base, grants }, "grants", `給予 ${JSON.stringify(grants)}`);
  }

  // 第 11 版會原樣保留背景的未知欄位。升版後不可讓同名資料突然給予語言。
  const old = { ...full, grants: { languages: ["elvish"] } };
  const input = inside(library(old, 11));
  const migrated = own(api.inspectLibrary(input));
  assert.equal(migrated.status, "ok");
  assert.deepEqual(migrated.library.backgrounds, [{ ...full, GRANTS: old.grants }]);
  assert.deepEqual(own(input), library(old, 11), "轉換不改動來源");
  assert.deepEqual(inspect(migrated.library).library, migrated.library);
  assert.deepEqual(inspect(library({ ...old, GRANTS: "先前的值" }, 11)).library.backgrounds,
    [{ ...full, GRANTS: "先前的值", X00001: old.grants }], "已有保留鍵時另取名稱");
  assert.deepEqual(inspect(library(full, 11)).library.backgrounds, [full], "沒有同名欄位的舊背景不變");
  assert.equal(api.inspectLibrary(inside(library(base, api.VERSION + 1))).status, "newer");

  const cast = (spellcasting, rest = {}) => inspect({ version: api.VERSION,
    classes: [{ ...caster, ...rest, spellcasting: { ...caster.spellcasting, cantrips: [], ...spellcasting } }] });
  const acceptCast = (spellcasting, label, rest) => {
    const result = cast(spellcasting, rest);
    assert.equal(result.status, "ok", `${label} ${JSON.stringify(result.issues)}`);
    assert.deepEqual(result.library.classes[0].spellcasting, { ...caster.spellcasting, cantrips: [], ...spellcasting }, label);
    assert.deepEqual(inspect(result.library).library, result.library, `${label}，再次讀取不變`);
  };
  const rejectCast = (spellcasting, label, rest) => {
    const result = cast(spellcasting, rest);
    assert.equal(result.status, "invalid", label);
    assert.equal(result.path, "classes[0]", label);
    return result.issues;
  };
  const row = (formula, level = 1) => ({ prepared: [{ level, value: { formula } }] });
  acceptCast(row("max(1, {職業等級}+{感知})"), "公式準備數");
  acceptCast(row("max(1, floor({職業等級}/2)+{魅力})", 2), "從 2 級開始的公式");
  acceptCast(row("{熟練}+{#1}"), "熟練與成長表", { tableSeq: 1, table: [{ n: 1, label: "燈數", kind: "number", values: [{ level: 1, value: 2 }] }] });
  acceptCast({ prepared: [{ level: 2, value: 2 }, { level: 3, value: 3 }] }, "從 2 級開始的固定數字");
  acceptCast({ prepared: [{ level: 2, value: 2 }], cantrips: [{ level: 2, value: 2 }] }, "戲法同時開始");
  acceptCast({ prepared: [{ level: 2, value: 2 }], cantrips: [{ level: 1, value: 0 }, { level: 2, value: 2 }] }, "開始前戲法數是 0");
  // 引用作品公式時存編號，改名不影響存檔。
  const named = cast(row("max(1,〔備法〕)"), { formulaSeq: 1, formulas: [{ n: 1, name: "備法", expr: "{職業等級}+{智力}" }] });
  assert.equal(named.status, "ok", JSON.stringify(named.issues));
  assert.deepEqual(named.library.classes[0].spellcasting.prepared, [{ level: 1, value: { formula: "max(1,〔#1〕)" } }]);

  rejectCast({ prepared: [] }, "沒有準備數");
  rejectCast({ prepared: [{ level: 2, value: 2 }], cantrips: [{ level: 1, value: 2 }] }, "開始施法前不能有戲法");
  rejectCast({ prepared: [{ level: 1, value: { formula: "1" } }, { level: 2, value: { formula: "2" } }] }, "公式只能寫一列");
  rejectCast({ prepared: [{ level: 1, value: 1 }, { level: 2, value: { formula: "2" } }] }, "公式和數字不能混用");
  rejectCast({ prepared: [{ level: 1, value: { formula: "1", note: "x" } }] }, "公式物件只收 formula");
  rejectCast({ cantrips: [{ level: 1, value: { formula: "2" } }] }, "戲法數不收公式");
  rejectCast({ prepared: [{ level: 21, value: 2 }] }, "超過 20 級");
  for (const formula of ["", "{職業等級}d6", "1d4", "{法術DC}", "{法術命中}", "{本次消耗}", "{力量值}", "{不存在}", "1+", "〔沒有這條〕"]) {
    rejectCast(row(formula), `公式 ${formula}`);
  }
  assert.deepEqual(rejectCast(row("{職業等級}+{法術DC}"), "法術 DC").map(issue => issue.field), ["spellcasting.prepared[0].value.formula"]);

  // 手寫 JSON 引用長名稱時，以存檔的編號計算 120 字上限，和編輯器相同。
  const long = "十二字長的共用公式名稱喔";
  const sum = Array(9).fill(`〔${long}〕`).join("+");
  const wordy = (formula, dice) => inspect({ version: api.VERSION, feats: [{ id: "user-feat-lamp0001", name: "數燈", type: "origin",
    formulaSeq: 1, formulas: [{ n: 1, name: long, expr: "1" }], effects: [{ name: "數燈", text: "數一數燈。" }], grants: { initiativeBonus: { value: { formula } } },
    resource: { uses: { kind: "formula", formula }, recover: { short: 0 } }, actionSeq: 1, actions: [{ n: 1, mode: "action", label: "數燈", level: 1, dice }] }] });
  assert.ok(sum.length > 120);
  const stored = wordy(sum, `1d6+${sum}`);
  assert.equal(stored.status, "ok", JSON.stringify(stored.issues));
  const short = Array(9).fill("〔#1〕").join("+");
  assert.deepEqual([stored.library.feats[0].resource.uses.formula, stored.library.feats[0].grants.initiativeBonus.value.formula, stored.library.feats[0].actions[0].dice],
    [short, short, `1d6+${short}`]);
  const tooLong = "1" + "+1".repeat(60);
  for (const [formula, dice] of [[tooLong, "1d6"], ["1", `(1)d6+${tooLong}`], [Array(40).fill(`〔${long}〕`).join("+"), "1d6"]]) {
    assert.equal(wordy(formula, dice).status, "invalid", "實際超過 120 字仍拒絕");
  }

  const arm = (proficiencies, multiclass = {}) => inspect({ version: api.VERSION, classes: [{ ...record, proficiencies, multiclass }] });
  const weapons = { categories: ["simple"], items: ["長劍", "刺劍"] };
  const armed = arm({ weapons, armor: ["light"] }, { proficiencies: { weapons: { items: ["短弓"] } } });
  assert.equal(armed.status, "ok", JSON.stringify(armed.issues));
  assert.deepEqual(armed.library.classes[0].proficiencies.weapons, weapons);
  assert.deepEqual(armed.library.classes[0].multiclass.proficiencies.weapons, { items: ["短弓"] });
  for (const items of [[], ["不存在的武器"], ["長劍", "長劍"], ["user-item-abcd1234"], "長劍"]) {
    assert.equal(arm({ weapons: { items } }).path, "classes[0]", `指名武器 ${JSON.stringify(items)}`);
    assert.equal(arm({}, { proficiencies: { weapons: { items } } }).path, "classes[0]", `兼職指名武器 ${JSON.stringify(items)}`);
  }
}

module.exports = { verifyLibraryFormats };
