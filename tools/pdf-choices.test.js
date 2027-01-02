"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts } = require("./regression-workspace");
const { serve } = require("./performance/server");

async function openSheet(t) {
  const site = await serve();
  t.after(() => site.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, site.url);
  await page.evaluate(() => loadScriptOnce("pdf-field-map.js"));
  return page;
}

test("PDF 專長短句代入角色總等級及含裝備的熟練加值，保留名稱和未定等級的公式", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(() => ["official", "third-party"].flatMap(sheetTemplate =>
    ["compact", "editable"].map(outputMode => {
      const field = sheetTemplate === "official" ? "feat-trat" : "feats1";
      const state = { class: "fighter", level: "3", __multiclass: { enabled: true, classes: [{ classId: "rogue", level: 2 }] } };
      const text = (id, extra = state, bonus = 1) => buildPdfFieldPayload({ ...extra, "feat-0": id },
        { sheetTemplate, outputMode, magicProficiencyBonus: bonus })[field].replaceAll("\n", "");
      return {
        alert: text("警覺"), healer: text("醫療兵"), armor: text("重甲減傷"), crafted: text("廢物新生"),
        hp: text("強韌體魄"), blank: text("強韌體魄", {}), base: text("警覺", state, 0),
        custom: text("熟{proficiency}")
      };
    })));
  for (const c of cases) {
    assert.match(c.alert, /先攻\+4/u);
    assert.match(c.healer, /\+4/u);
    assert.match(c.armor, /減4/u);
    assert.match(c.crafted, /價至多40金/u);
    assert.match(c.hp, /HP上限\+10/u);
    assert.match(c.blank, /HP上限\+等級×2/u);
    assert.match(c.base, /先攻\+3/u);
    assert.equal(c.custom, "熟{proficiency}");
  }
});

test("非施法兼職在職業摘要與詳頁保留每職生命骰，四職或有施法來源保留總覽", async t => {
  const page = await openSheet(t);
  const result = await page.evaluate(() => {
    const build = (job, level, secondary) => ["official", "third-party"].flatMap(sheetTemplate =>
      ["compact", "editable"].map(outputMode => {
        const classes = secondary.map(([classId, level]) => ({ classId, level }));
        const details = {};
        buildPdfFieldPayload({ class: job, level: String(level), __multiclass: { enabled: true, classes } },
          { sheetTemplate, outputMode, landscapeDetails: details });
        return { overview: details.hasOverview, titles: details.classSummary.filter(s => s.startsWith("【")),
          full: details.sections.filter(s => s.kind === "class").map(s => s.title) };
      }));
    return {
      barbarian: build("barbarian", 16, [["fighter", 4]]),
      monk: build("monk", 17, [["rogue", 3]]),
      three: build("fighter", 8, [["monk", 7], ["rogue", 5]]),
      four: build("fighter", 5, [["barbarian", 5], ["monk", 5], ["rogue", 5]]),
      caster: build("fighter", 1, [["cleric", 19]])
    };
  });
  for (const [key, labels] of [
    ["barbarian", ["野蠻人 16 級｜16d12", "戰士 4 級｜4d10"]],
    ["monk", ["武僧 17 級｜17d8", "盜賊 3 級｜3d8"]],
    ["three", ["戰士 8 級｜8d10", "武僧 7 級｜7d8", "盜賊 5 級｜5d8"]]
  ]) {
    for (const sheet of result[key]) {
      assert.equal(sheet.overview, false);
      assert.deepEqual(sheet.titles, labels.map(label => "【" + label + "】"));
      assert.ok(labels.every((label, i) => sheet.full[i].startsWith(label)));
    }
  }
  assert.ok([...result.four, ...result.caster].every(sheet => sheet.overview));
});

test("直式故事與外貌填入原欄，橫式另送詳頁，兩版保留背景來源，紙本不預填激勵，副手提示不占攻擊列", async t => {
  const page = await openSheet(t);
  const cases = await page.evaluate(async () => {
    const background = { id: "user-bg-pdfmemo1", name: "巡演團員", intro: "帶著琴譜\n去看海", abilities: ["dex", "wis", "cha"],
      feat: { id: "警覺" }, skills: ["表演", "察覺"], tool: { chooseFrom: "instrument" }, equipmentA: "鼓、旅行者服裝" };
    const merge = await UserContent.mergeLibrary({ version: 1, backgrounds: [background] });
    if (!merge.ok) throw new Error(JSON.stringify(merge));
    const state = { class: "fighter", level: "1", race: "human", background: background.id, "tool-proficiency-0": "鼓",
      "derived-feat-background": "警覺", "heroic-inspiration": true, "atk-main-name": "長弓", "atk-off-name": "(雙手佔用)",
      "gear-extra": "記得帶鼓棒", "character-story": "渡口長大。\n喜歡唱歌。", "character-appearance": "褐色捲髮，肩背一面鼓。" };
    return ["official", "third-party"].flatMap(sheetTemplate => ["compact", "editable"].map(outputMode => {
      const details = {};
      const fields = buildPdfFieldPayload(state, { sheetTemplate, outputMode, landscapeDetails: details });
      const official = sheetTemplate === "official";
      return { official, outputMode, story: fields.BG_AND_PER, look: fields.APP, notes: fields.extra1, gear: fields.Equip,
        inspiration: fields[official ? "hero insp" : "heroInspiration1"], off: fields[official ? "attack-wp-name2" : "attack-weap-name-2"],
        kinds: details.sections.map(s => s.kind), background: details.sections.find(s => s.kind === "background").items[0],
        profile: details.characterProfile, fields: JSON.stringify(fields) };
    }));
  });
  for (const c of cases) {
    assert.equal(c.inspiration, c.outputMode === "editable");
    assert.equal(c.off, "");
    assert.deepEqual(c.kinds, ["race", "background", "feats", "class"]);
    assert.equal(c.background.title, "巡演團員");
    assert.match(c.background.text, /技能熟練：表演、察覺\n工具熟練：鼓\n起源專長：警覺\n帶著琴譜\n去看海/u);
    if (c.official) {
      assert.equal(c.story, "渡口長大。\n喜歡唱歌。");
      assert.equal(c.look, "褐色捲髮，肩背一面鼓。");
      assert.doesNotMatch(c.gear, /渡口|捲髮/u);
      assert.equal(c.profile, undefined);
    } else {
      assert.match(c.notes, /記得帶鼓棒/u);
      assert.doesNotMatch(c.fields, /渡口|喜歡唱歌|捲髮/u);
      assert.deepEqual(c.profile, { APP: "褐色捲髮，肩背一面鼓。", BG_AND_PER: "渡口長大。\n喜歡唱歌。" });
    }
  }
});

test("直式與橫式 PDF 的種族與專長詳頁依來源逐格讀取已選值", async t => {
  const page = await openSheet(t);
  const data = await page.evaluate(async () => {
    const race = "user-race-pdfcase1", feat = "user-feat-pdfcase2", mode = "user-feat-pdfcase3";
    const optionSet = { mode: "single", changeOn: "never", itemSeq: 2, items: [
      { n: 1, name: "霜紋", text: "不畏寒風。", grants: { resistances: ["cold"] } },
      { n: 2, name: "焰紋", text: "不畏熱浪。", grants: { resistances: ["fire"] } }
    ] };
    const traits = Array.from({ length: 7 }, (_, i) => ({ n: i + 1, level: 1, name: "羽翼" + (i + 1), text: "順風而行。" }));
    traits[0].grants = { resistances: { choose: 1, from: ["acid", "cold"] } };
    traits.push({ n: 9, level: 1, name: "紋路", text: "選擇紋路。", optionSet });
    const library = await UserContent.mergeLibrary({ version: 1,
      races: [{ id: race, name: "羽族", creatureType: "人型生物", sizes: ["中型"], speed: 30, darkvision: 60, traitSeq: 9, traits }],
      feats: [
        { id: feat, type: "general", name: "守護印記", repeatable: true,
          spellSeq: 1, spells: [{ n: 1, pick: { ring: 0, classes: ["wizard"] }, use: "prepared" }],
          spellAbility: { kind: "choose", from: ["int", "cha"] },
          grants: { resistances: { choose: 1, from: ["cold", "fire"] } }, effects: [{ name: "抵擋", text: "選了{抗性}。" }] },
        { id: mode, type: "origin", name: "羽飾", effects: [{ name: "外觀", text: "選擇紋路。" }], optionSet }
      ] });
    if (!library.ok) throw new Error(JSON.stringify(library));
    const id = race + "-t9";
    const state = {
      class: "wizard", level: "8", race,
      __userContentPicks: { [id]: { options: [id + "-o1"] }, [race + "-t1"]: { resistances: ["cold"] } },
      "derived-feat-wizard-level-4": feat, "derived-feat-wizard-level-4-user-pick-resistances-1": "cold",
      "derived-feat-wizard-level-4-user-pick-spell1-1": "fire-bolt", "derived-feat-wizard-level-4-user-pick-spellAbility-1": "cha",
      "derived-feat-wizard-level-8": feat, "derived-feat-wizard-level-8-user-pick-resistances-1": "fire",
      "derived-feat-wizard-level-8-user-pick-spell1-1": "mage-hand", "derived-feat-wizard-level-8-user-pick-spellAbility-1": "int",
      "derived-feat-background": mode, "derived-feat-background-user-pick-mode-1": "o2"
    };
    const manual = { "manual-feat-management": true, "feat-0": feat, "feat-1": "", "feat-2": feat,
      __managedFeatRows: [{ value: feat, userPicks: { resistances: ["fire"] } }, {}, { value: feat, userPicks: { resistances: ["cold"] } }] };
    return ["official", "third-party"].map(sheetTemplate => {
      const read = character => {
        const details = {};
        buildPdfFieldPayload(character, { sheetTemplate, landscapeDetails: details });
        return Object.fromEntries(details.sections.map(s => [s.kind, s.items]));
      };
      const auto = read(state);
      return { trait: auto.race.at(-1), pick: auto.race.find(item => item.title === "羽翼1"), feats: auto.feats, manual: read(manual).feats,
        stale: read({ ...state, __userContentPicks: { [id]: { options: [id + "-o3"] } } }).race.at(-1) };
    });
  });
  const attacks = await page.evaluate(() => {
    const id = "user-feat-pdfcase2";
    applyStateObject({
      class: "ranger", level: "5", background: "criminal", race: "human", wis: "12", cha: "16", int: "14",
      "auto-calculate-key-stats-toggle": true, "spellcasting-ability": "wis", "feat-choice-ranger-level-4": id,
      "derived-feat-ranger-level-4": id, "derived-feat-ranger-level-4-user-pick-spell1-1": "fire-bolt",
      "derived-feat-ranger-level-4-user-pick-spellAbility-1": "cha",
      "derived-feat-ranger-level-4-user-pick-resistances-1": "cold"
    });
    const state = collectStateObject({ includeDerivedSpellRows: true });
    return ["official", "third-party"].map(sheetTemplate => {
      const details = {};
      const fields = buildPdfFieldPayload(state, { sheetTemplate, landscapeDetails: details, spellCastingRows: getPdfSpellCastingRows() });
      return [fields.cast_hit || fields.spell_cast_toHit1, fields.tohit1 || fields.toHit1,
        details.casters.map(row => [row.ability, row.attack])];
    });
  });
  for (const attack of attacks) {
    assert.deepEqual(attack, ["+4", "+6", [["感知", "+4"], ["魅力", "+6"]]], "主職與專長指定的施法屬性分開計算");
  }
  for (const { trait, pick, feats, manual, stale } of data) {
    assert.match(pick.text, /已選抗性：冷凍/u);
    assert.match(trait.text, /已選：霜紋\n不畏寒風。\n冷凍抗性/u);
    assert.doesNotMatch(trait.text, /焰紋|火焰/u);
    assert.doesNotMatch(stale.text, /已選|抗性/u);
    assert.match(feats[0].text, /已選：焰紋/u);
    assert.doesNotMatch(feats[0].text, /霜紋/u);
    assert.match(feats[1].text, /施法屬性：魅力.*火焰箭/u);
    assert.match(feats[2].text, /法師之手/u);
    assert.doesNotMatch(feats[2].text, /施法屬性/u, "隱藏但保留的施法屬性不列印");
    assert.deepEqual(feats.slice(1).map(item => item.text.split("\n").at(-1)), ["抵擋：選了冷凍。", "抵擋：選了火焰。"]);
    assert.deepEqual(manual.map(item => item.text.split("\n").at(-1)), ["抵擋：選了火焰。", "抵擋：選了冷凍。"]);
  }
});

test("自創變身依類型、飛行與裝備 CR 上限分頁，未開圖鑑也能印出非野獸", async t => {
  const page = await openSheet(t);
  await page.route("**/5e_char_sheet.pdf", route => route.fulfill({ path: require.resolve("../5e_char_sheet.pdf") }));
  const data = await page.evaluate(async () => {
    const form = { types: ["celestial"], maxCr: "2", known: 4, flight: true, mode: "bonus",
      hours: 3, tempHp: 5, casting: false, spend: false };
    const record = {
      id: "user-cl-pdfshape", name: "星界旅人", shortName: { medium: "星界", narrow: "星", pdf: "星" },
      hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"],
      skills: { choose: 2, from: ["察覺", "求生", "運動"] }, proficiencies: {}, multiclass: {}, subclassLevels: [],
      spellcasting: { progression: "none" }, featureSeq: 2, features: [
        { n: 1, level: 3, name: "天界化身", text: "化身為天界生物。", transformation: form },
        { n: 2, level: 5, name: "森林化身", text: "化身為走獸。",
          transformation: { ...form, types: ["beast"], maxCr: "1/4", hours: 1, flight: false } }
      ]
    };
    const celestial = record.id + "-f1", forest = record.id + "-f2";
    const ring = { id: "user-item-pdfshape", kind: "wondrous", name: "星界護符", rarity: "rare", use: "worn",
      attunement: true, transformationCr: { target: celestial, maxCr: "4" } };
    const result = await UserContent.replaceLibrary({ ...UserContent.getExportState(), classes: [record], items: [ring] });
    if (!result.ok) throw new Error(JSON.stringify(result));
    await applyStateObject({ class: record.id, level: "5", race: "human", background: "soldier",
      __inventory: { version: 1, items: [{ uid: "star-ring", quantity: 1, worn: true, attuned: true, magic: { id: ring.id } }] } });
    if (!TabletopMode.setTransformationKnown(celestial, ["couatl"]).ok || !TabletopMode.setTransformationKnown(forest, ["wolf"]).ok) {
      throw new Error("無法設定已知形態");
    }
    const state = collectStateObject();
    state.transformations.known[celestial].push("wolf", "mm_missing");
    state.transformations.known[forest].push("owl", "giant_spider");
    const before = JSON.stringify(state);
    const details = {};
    buildPdfFieldPayload(state, { sheetTemplate: "official", landscapeDetails: details });
    const groups = details.shapeGroups.map(group => [group.title, group.hours, group.forms.map(form => form.key), group.note]);
    const text = details.sections.find(s => s.kind === "class").items.map(item => item.text).join("\n");
    await ensurePdfExportReady();
    let blob;
    const original = URL.createObjectURL;
    URL.createObjectURL = value => { blob = value; return original.call(URL, value); };
    try {
      await exportCharacterPdfFromState(state, { sheetTemplate: "third-party", outputMode: "editable" });
    } finally { URL.createObjectURL = original; }
    const doc = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
    const fields = doc.getForm().getFields().filter(field => field.getName().startsWith("wild-"));
    const cards = fields.map(field => field.getText()).join("").replace(/\s/gu, "");
    buildPdfFieldPayload({ ...state, class: "ranger", companion: { name: "暫存" } }, { landscapeDetails: details });
    return { groups, text, cards, loaded: BestiaryCatalog.isLoaded(), unchanged: before === JSON.stringify(state),
      absent: [details.companion, details.shapeGroups.length] };
  });
  assert.deepEqual(data.groups.map(group => group.slice(0, 3)), [["天界化身", 3, ["couatl"]], ["森林化身", 1, ["wolf"]]]);
  assert.match(data.groups[0][3], /最高 CR 4.*可飛行/u);
  assert.match(data.groups[1][3], /最高 CR 1\/4.*不可飛行/u);
  assert.match(data.text, /目前不符條件：狼\n另有 1 種形態資料暫缺/u);
  assert.ok(data.loaded && data.unchanged);
  assert.match(data.cards, /羽蛇.*CR4.*心靈防護.*狼.*咬擊/u);
  assert.doesNotMatch(data.cards, /巨蜘蛛|貓頭鷹|資料暫缺/u);
  assert.deepEqual(data.absent, [null, 0]);
});
