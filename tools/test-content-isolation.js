"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { build } = require("./build");
const { renderPrivateReferenceBook, loadReferenceBook } = require("./reference-book");
const { readerFingerprint, checkReplacedSources } = require("./reference-baseline");
const { useSpellContent } = require("./content/site-sources");
const { loadSpells } = require("./spell-content/load");
const { renderSpellSources, renderPrivateSpells } = require("./spell-content/site-data");
const { loadContent, loadPrivateClassDescriptions, applyPrivateAppendixNotes, findAppendixPart } = require("./class-content/load");
const { loadFeats } = require("./feat-content/load");
const { renderFeatData, renderPrivateFeatText } = require("./feat-content/site-data");
const { loadBackgrounds } = require("./background-content/load");
const { renderBackgroundData, renderPrivateBackgrounds } = require("./background-content/site-data");
const { loadRaces, loadPrivateRaceDescriptions } = require("./race-content/load");
const { renderRaceData, renderPrivateRaces } = require("./race-content/site-data");
const { loadBestiary, loadPrivateBestiary, checkPrivateBestiaryIdBaseline, loadPrivateBestiaryDescriptions } = require("./bestiary/load");
const { renderBestiarySources, renderPrivateBestiaryData, renderPrivateBestiaryDescriptions, INDEX_NAME, DATA_NAME } = require("./bestiary/site-data");
const { loadMagicItems, loadPrivateMagicItems } = require("./magic-item-content/load");
const { checkPrivateMagicItemIdBaseline } = require("./magic-item-content/id-baseline");
const { renderMagicItemSources, renderPrivateMagicItemData, OUTPUT_NAME: MAGIC_NAME, TEXT_OUTPUT_NAME: MAGIC_TEXT_NAME } = require("./magic-item-content/site-data");
const { renderSiteData, renderPrivateClassDescriptions, PRIVATE_OUTPUT_NAME, PRIVATE_STUB } = require("./class-content/site-data");

const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const hash = text => createHash("sha256").update(text).digest("hex");
const snapshot = () => Object.fromEntries(fs.readdirSync(root)
  .filter(name => name.endsWith(".generated.js") && name !== PRIVATE_OUTPUT_NAME)
  .map(name => [name, hash(read(name))]));

// 以虛構資料覆蓋一筆公開專長、再新增一筆，沒有私人包的環境也可測。
function checkFeatReplacements() {
  const publicFeats = loadFeats();
  const privateDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "feat-pack-"));
  const readPack = () => loadFeats({ includePrivate: true, publicFeats, privateDir });
  const write = (name, data) => fs.writeFileSync(path.join(privateDir, name), JSON.stringify(data));
  const sample = { source: "private", type: "origin", name: "測試專長", nameEn: "Test",
    effects: [{ name: "測試", text: "測試效果" }], quickBuildIntro: "測試簡介",
    reference: { body: "測試譯文" }, referenceEn: { body: "Test text" } };
  try {
    write("replace.yaml", { ...sample, id: "警覺" });
    assert.throws(readPack, /重複/);
    write("replace.yaml", { ...sample, id: "警覺", replaces: true });
    write("extra.yaml", { ...sample, id: "test-extra", name: "新增測試", nameEn: "Extra", replaces: true });
    assert.throws(readPack, /replaces/);
    write("extra.yaml", { ...sample, id: "test-extra", name: "新增測試", nameEn: "Extra" });
    const merged = readPack();
    assert.equal(merged.size, publicFeats.size + 1);
    assert.throws(() => renderFeatData(merged), /私人專長/);
    const source = renderPrivateFeatText(merged, {}) + renderFeatData(publicFeats);
    const result = require("node:vm").runInNewContext(source + "\n[featRules, privateFeatText]");
    assert.deepEqual(Object.keys(result[0]), [...merged.keys()]);
    assert.equal(result[0]["警覺"].grants, undefined);
    assert.equal(result[0]["警覺"].source, "private");
    assert.equal(result[1]["test-extra"].referenceEn.body, "Test text");
    assert.ok(publicFeats.get("警覺").grants);
  } finally {
    for (const file of ["replace.yaml", "extra.yaml"]) fs.rmSync(path.join(privateDir, file), { force: true });
    fs.rmdirSync(privateDir);
  }
}

function checkBackgroundPack(classes) {
  const publicFeats = loadFeats();
  const base = loadBackgrounds(classes, publicFeats);
  const feats = new Map(publicFeats).set("test-origin", { type: "origin" });
  const privateDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "background-pack-"));
  const readPack = () => loadBackgrounds(classes, feats, { includePrivate: true, publicBackgrounds: base, privateDir });
  const write = data => fs.writeFileSync(path.join(privateDir, data.id + ".yaml"), JSON.stringify(data));
  const replacement = { ...base.get("soldier"), file: undefined, source: "private", name: "測試甲",
    nameEn: "Example", description: "替換後的描述", feat: "test-origin", tool: "書法工具",
    equipment: { A: { items: ["書法工具"], gold: 1 }, B: { gold: 50 } } };
  const extra = { ...replacement, id: "test-extra", name: "測試乙", menuOrder: 1, quickBuildOrder: 99,
    tool: { chooseFrom: "artisan" } };
  try {
    write(replacement);
    assert.throws(readPack, /重複/);
    write({ ...replacement, replaces: true });
    write({ ...extra, replaces: true });
    assert.throws(readPack, /replaces/);
    write({ ...extra, source: "srd" });
    assert.throws(readPack, /source: private/);
    write(extra);
    const merged = readPack();
    assert.equal(merged.size, base.size + 1);
    assert.throws(() => renderBackgroundData(merged, classes), /私人背景/);
    const source = renderPrivateBackgrounds(merged, classes) + renderBackgroundData(base, classes);
    const [rules, text, order] = require("node:vm").runInNewContext(source + "\n[backgroundRules, backgroundText, privateBackgroundData.quickBuildOrder]");
    assert.deepEqual(Object.keys(rules), [...merged.keys()]);
    assert.equal(Object.keys(rules)[0], extra.id);
    assert.equal(order.at(-1), extra.id);
    assert.equal(rules.soldier.nameEn, replacement.nameEn);
    assert.equal(rules.soldier.feat.id, replacement.feat);
    assert.equal(text.soldier.description, replacement.description);
    assert.equal(text.soldier.toolGroup, undefined);
    assert.equal(text.soldier.tool, "書法工具");
    assert.equal(rules[extra.id].tool.chooseFrom, "artisan");
    assert.equal(text[extra.id].tool, "工匠工具選 1 種");
    assert.equal(base.get("soldier").source, "srd");
    assert.equal(hash(read("background-content.generated.js")), hash(renderBackgroundData(base, classes)));
  } finally {
    for (const entry of [replacement, extra]) fs.rmSync(path.join(privateDir, entry.id + ".yaml"), { force: true });
    fs.rmdirSync(privateDir);
  }
}

const testSpell = { id: "test-light", source: "private", name: "測試光芒", nameEn: "Test Light", level: 0,
  school: "illusion", classes: ["wizard"], castingTime: ["action"], range: "self", components: ["V"],
  duration: "instantaneous", site: { body: "測試法術。" } };

function checkMagicItemPack(local, publicSpellSource) {
  const base = loadMagicItems();
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "magic-pack-"));
  const file = path.join(dir, "magic-item-id-baseline.json");
  const itemDir = path.join(dir, "magic-items");
  const introDir = path.join(dir, "magic-item-descriptions");
  const item = { id: "dmg-test-weapon", nameEn: "Test Weapon", name: "測試武器", source: "dmg", category: "weapon",
    rarity: "rare", attunement: true, base: { any: ["melee-weapon", "ammunition"], label: "任意近戰武器或彈藥" },
    pools: [{ id: "charges", label: "充能", max: 2 }], actions: [{ id: "cast", pool: "charges", spell: testSpell.id }],
    text: "測試說明。\n\n**啟動。** 施放測試法術。" };
  const supplement = { id: "amulet-of-health", name: "測試別名", nameEn: "Test Alias", text: "補充介紹。" };
  const itemFile = path.join(itemDir, item.id + ".yaml");
  const introFile = path.join(introDir, supplement.id + ".yaml");
  const treasureFile = path.join(dir, "treasure-tables.yaml");
  const row = { max: 100, item: supplement.id };
  const theme = { description: "測試主題說明。", tables: { common: [row] } };
  const treasureTables = { 測試主題: theme };
  const load = () => loadPrivateMagicItems(base, dir);
  const write = (target, data) => fs.writeFileSync(target, JSON.stringify(data));
  const evaluate = pack => JSON.parse(require("node:vm").runInNewContext(renderPrivateMagicItemData(pack) + "\nJSON.stringify(privateMagicItemData)"));
  try {
    assert.equal(renderPrivateMagicItemData(load()), "");
    for (const invalid of [{}, { " ": theme }, { test: theme }, { 測試: {} }, { 測試: { ...theme, extra: true } },
      { 測試: { ...theme, description: " " } }, { 測試: { ...theme, tables: {} } }, { 測試: { ...theme, tables: { artifact: [row] } } }]) {
      write(treasureFile, invalid);
      assert.throws(load, /treasure-tables\.yaml/);
    }
    const limits = (...values) => values.map(max => ({ ...row, max }));
    for (const rows of [[], [{}], [{ ...row, detail: " " }], [{ ...row, extra: true }], [{ ...row, item: item.id }],
      limits(0, 100), limits(1.5, 100), limits(101), limits(99), limits(5, 5, 100), limits(5, 4, 100)]) {
      write(treasureFile, { 測試: { ...theme, tables: { ...theme.tables, rare: rows } } });
      assert.throws(load, /treasure-tables\.yaml.*rare/);
    }
    write(treasureFile, treasureTables);
    const tablesOnly = load();
    assert.throws(() => renderMagicItemSources(tablesOnly), /寶藏表/);
    assert.deepEqual(evaluate(tablesOnly), { rules: {}, text: {}, supplements: {}, treasureTables });
    fs.rmSync(treasureFile);
    fs.mkdirSync(introDir);
    for (const invalid of [{ id: "missing" }, { id: supplement.id, text: " " }, { ...supplement, rarity: "common" }]) {
      write(introFile, invalid);
      assert.throws(load, /amulet-of-health\.yaml/);
    }
    write(introFile, supplement);
    assert.equal(load().items.size, 0, "可單獨補充 SRD 說明");
    fs.mkdirSync(itemDir);
    write(itemFile, item);
    assert.throws(load, /test-light/);
    useSpellContent(publicSpellSource + renderPrivateSpells(new Map([[testSpell.id, testSpell]])));
    const pack = load();
    assert.deepEqual(checkPrivateMagicItemIdBaseline(pack, { file }), []);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(checkPrivateMagicItemIdBaseline(pack, { file, update: true }), []);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { items: [item.id], options: [item.id + ":action:cast", item.id + ":pool:charges"] });
    assert.match(checkPrivateMagicItemIdBaseline(null, { file }).join(""), /dmg-test-weapon/);
    assert.throws(() => renderMagicItemSources(pack), /私人魔法物品/);
    assert.equal(base.items.has(item.id), false);
    const { source, textSource } = renderMagicItemSources(base);
    assert.equal(local[MAGIC_NAME], hash(source), "魔法物品目錄只含公開資料");
    assert.equal(local[MAGIC_TEXT_NAME], hash(textSource), "魔法物品說明只含公開資料");
    const { id, text, ...rules } = item;
    const data = evaluate(pack);
    assert.equal(Object.hasOwn(data, "treasureTables"), false);
    assert.deepEqual(data.rules, { [id]: rules });
    assert.match(data.text[id].html, /<strong>啟動。<\/strong>/);
    assert.deepEqual(data.supplements, { [supplement.id]: { name: supplement.name, nameEn: supplement.nameEn, html: "<p>補充介紹。</p>" } });
    const combined = { ...treasureTables, 測試二: { description: "測試另一組物品。", tables: {
      "very-rare": [{ max: 1, item: item.id, detail: "測試款式" }, row], legendary: [row]
    } } };
    write(treasureFile, combined);
    assert.deepEqual(evaluate(load()), { ...data, treasureTables: combined });
    for (const [invalid, error] of [[{ source: "srd" }, /source: dmg/], [{ id: "test-weapon" }, /id 應為 dmg-test-weapon/],
      [{ id: "dmg-" + "a".repeat(61) }, /存檔上限 64/],
      [{ name: base.items.get(supplement.id).name }, /重複/], [{ base: { fixed: "標槍" }, displayName: "閃電標槍" }, /裝備名稱.*重複/],
      [{ actions: [{ id: "cast", pool: "missing", spell: "mage-hand" }] }, /不是這件物品的 pools/],
      [{ pools: [{ ...item.pools[0], option: { kind: "gold" } }] }, /不是這件物品的選項/],
      [{ options: [{ id: "kind", label: "款式", choices: [{ value: "gold", label: "金" }, { value: "silver", label: "銀" }] }],
        pools: [{ ...item.pools[0], option: { kind: "gold" } }] }, /能力的 option 必須符合次數池/]]) {
      write(itemFile, { ...item, ...invalid });
      assert.throws(load, error);
    }
  } finally {
    useSpellContent(publicSpellSource);
    for (const target of [itemFile, introFile, treasureFile, file]) fs.rmSync(target, { force: true });
    for (const target of [itemDir, introDir, dir]) if (fs.existsSync(target)) fs.rmdirSync(target);
  }
}

// 即使本機沒有私人內容，也能測 MM 互引、SRD 連結、私人法術及兩種產物的邊界。
function checkBestiaryPack(local, publicSpellSource) {
  const base = loadBestiary();
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "bestiary-pack-"));
  const introDir = path.join(dir, "descriptions");
  const shared = path.join(dir, "_shared.yaml");
  const file = path.join(dir, "bestiary-id-baseline.json");
  const load = () => loadPrivateBestiary(base, dir);
  const writeShared = data => fs.writeFileSync(shared, JSON.stringify(data));
  const labels = { tags: { "test-tag": "測試標籤" }, languages: { "test-language": "測試語" } };
  const notes = ["第一段測試說明。", "第二段測試說明。"];
  const write = data => fs.writeFileSync(path.join(dir, data.id + ".yaml"), JSON.stringify(data));
  const first = { id: "mm_test_a", name: "測試甲獸", nameEn: "Example A", self: "甲獸", source: "mm", size: "small", type: "beast",
    alignment: "neutral", cr: "2", ac: 12, initiative: 0, hp: { average: 9, dice: "2d8" }, speed: { walk: 20 },
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, passivePerception: 10, languages: { none: true },
    traits: [{ id: "link", name: "連結", text: "{self}能看見{creature:mm_test_b}與{creature:bat}。" }] };
  const second = { ...first, id: "mm_test_b", name: "測試乙獸", nameEn: "Example B", self: "乙獸", type: "fey", cr: "1/4",
    tags: ["test-tag"], languages: { speaks: ["common", "test-language"] },
    traits: [{ id: "agile", name: "靈活", std: "agile" }], lair: { text: "{creature:mm_test_a}住在這裡。" },
    actions: [{ id: "cast", name: "施法", spellcasting: { ability: "int", dc: 10,
      lists: [{ use: "at-will", spells: ["mage-hand", "test-light"] }] } }] };
  try {
    assert.equal(renderPrivateBestiaryData(load()), "");
    for (const browse of [{}, { habitats: {} }, { habitats: { " ": ["bat"] } }, { habitats: { 測試地: [] } },
      { habitats: { 測試地: ["bat", "bat"] } }, { notes: [] }, { notes: [" "] }, { notes: [1] }, { extra: true }]) {
      writeShared({ browse });
      assert.throws(load, /_shared\.yaml.*browse/);
    }
    for (const id of ["missing", "otherworldly_steed"]) {
      writeShared({ browse: { habitats: { 測試地: [id] } } });
      assert.throws(load, new RegExp("測試地.*" + id));
    }
    writeShared({ browse: { notes } });
    const notesOnly = load();
    assert.throws(() => renderBestiarySources(notesOnly), /私人查閱資料/);
    const notesContext = {};
    require("node:vm").runInNewContext(renderPrivateBestiaryData(notesOnly), notesContext);
    assert.deepEqual(JSON.parse(JSON.stringify(notesContext.privateBestiaryData)), { rows: [], creatures: {}, browse: { notes } });
    writeShared({ browse: { habitats: { 測試地: ["bat"] } } });
    assert.deepEqual(load().browse, { habitats: { bat: ["測試地"] } });
    fs.rmSync(shared);
    write(first);
    assert.throws(load, /mm_test_b/);
    writeShared({ labels: { languages: { common: "重複語言" } } });
    assert.throws(load, /與公開資料重複/);
    writeShared({ labels });
    write(second);
    assert.throws(load, /test-light/);
    useSpellContent(publicSpellSource + renderPrivateSpells(new Map([[testSpell.id, testSpell]])));
    const withoutBrowse = load();
    assert.doesNotMatch(renderPrivateBestiaryData(withoutBrowse), /"browse"/);
    assert.throws(() => renderBestiarySources(withoutBrowse), /私人怪物/);
    writeShared({ labels, browse: { habitats: { 測試二區: ["bat", first.id], 測試一區: [first.id, second.id, "bat"] }, notes } });
    const pack = load();
    assert.deepEqual(checkPrivateBestiaryIdBaseline(pack, { file }), []);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(checkPrivateBestiaryIdBaseline(pack, { file, update: true }), []);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { creatures: [first.id, second.id] });
    assert.match(checkPrivateBestiaryIdBaseline(null, { file }).join(""), /mm_test_a/);
    assert.throws(() => renderBestiarySources({ ...base, rows: [...base.rows, ...pack.rows] }), /清單列/);
    assert.equal(base.creatures.has(first.id), false);
    const { indexSource, dataSource } = renderBestiarySources(base);
    assert.equal(local[INDEX_NAME], hash(indexSource), "怪物索引與野獸須只含公開內容");
    assert.equal(local[DATA_NAME], hash(dataSource), "延遲載入的怪物須只含公開內容");
    fs.mkdirSync(introDir);
    fs.writeFileSync(path.join(introDir, "family.yaml"), JSON.stringify([{ targets: ["bat", first.id], intro: "測試共用介紹" }]));
    const descriptions = loadPrivateBestiaryDescriptions(new Map([...base.creatures, ...pack.creatures]), introDir);
    const context = {};
    require("node:vm").runInNewContext(renderPrivateBestiaryData(pack) + renderPrivateBestiaryDescriptions(descriptions), context);
    const data = JSON.parse(JSON.stringify(context.privateBestiaryData));
    assert.deepEqual(data.rows.map(row => row.id), [second.id, first.id]);
    assert.deepEqual(data.rows, withoutBrowse.rows);
    assert.deepEqual(data.browse, { habitats: { bat: ["測試二區", "測試一區"], [first.id]: ["測試二區", "測試一區"], [second.id]: ["測試一區"] }, notes });
    assert.deepEqual(data.labels, { tag: { "test-tag": "測試標籤" }, language: { "test-language": "測試語" } });
    assert.deepEqual(data.creatures, { [first.id]: first, [second.id]: second });
    assert.deepEqual({ ...context.privateBestiaryDescriptions }, { bat: "測試共用介紹", [first.id]: "測試共用介紹" });
    for (const [invalid, reason] of [[{ source: "srd" }, /source: mm/], [{ name: base.creatures.get("bat").name }, /重複/],
      [{ traits: [{ ...first.traits[0], text: "{creature:otherworldly_steed}" }] }, /otherworldly_steed/],
      [{ hp: { average: 20, dice: "2d8" } }, /hp.average/], [{ self: "TODO" }, /TODO/], [{ extra: true }, /extra/]]) {
      write({ ...first, ...invalid });
      assert.throws(load, reason);
    }
  } finally {
    useSpellContent(publicSpellSource);
    for (const item of [first, second]) fs.rmSync(path.join(dir, item.id + ".yaml"), { force: true });
    for (const item of [shared, file, path.join(introDir, "family.yaml")]) fs.rmSync(item, { force: true });
    if (fs.existsSync(introDir)) fs.rmdirSync(introDir);
    fs.rmdirSync(dir);
  }
}

function checkBestiaryDescriptions() {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "bestiary-descriptions-"));
  const file = path.join(dir, "family.yaml");
  const extra = path.join(dir, "individual.yaml");
  const creatures = new Map([["one", Object.freeze({})], ["two", Object.freeze({})], ["steed", { summon: {} }]]);
  const load = () => loadPrivateBestiaryDescriptions(creatures, dir);
  const shared = { targets: ["one", "two"], intro: "共用第一段\n\n共用第二段" };
  try {
    assert.equal(renderPrivateBestiaryDescriptions(load()), "");
    fs.writeFileSync(extra, JSON.stringify([{ targets: ["two"], intro: "跨檔補充" }]));
    fs.writeFileSync(file, JSON.stringify([shared, { targets: ["two"], intro: "個別補充" }]));
    const context = {};
    require("node:vm").runInNewContext(renderPrivateBestiaryDescriptions(load()), context);
    assert.deepEqual({ ...context.privateBestiaryDescriptions }, { one: shared.intro, two: shared.intro + "\n\n個別補充\n\n跨檔補充" });
    for (const invalid of [{ targets: [] }, { targets: ["two", "two"] }, { targets: ["missing"] },
      { targets: ["steed"] }, { intro: "  " }, { ac: 20 }]) {
      fs.writeFileSync(file, JSON.stringify([{ ...shared, ...invalid }]));
      assert.throws(load, /family\.yaml/);
    }
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(extra, { force: true });
    fs.rmdirSync(dir);
  }
}

// 同一 ID 可替換查閱全文或不相鄰的段落，兩種情況都不新增法術或改變施法。
function checkSpellDescriptions() {
  const { loadPrivateSpellDescriptions } = require("./spell-content/load");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "spell-descriptions-"));
  const file = path.join(dir, "spell-descriptions.yaml");
  const first = { id: "one", source: "srd", name: "測試甲", nameEn: "Test One", level: 1, school: "evocation",
    classes: ["wizard"], castingTime: ["action"], components: ["V"], range: "self", duration: "instantaneous", upcast: true,
    site: { body: "舊說明。\n升環施法：增加傷害。", outcomes: [{ kind: "damage", formula: "1d6", upcastDice: "1d6", damageType: "fire" }] },
    srd: { body: "首段。\n\n**保留**這段。\n\n末段。" }, en: { body: "First.\n\n_Keep_ this.\n\nLast." } };
  const second = { ...first, id: "two", name: "測試乙", nameEn: "Test Two", site: { ...first.site, tabletop: "獨立跑團說明。" } };
  const spells = new Map([["one", first], ["two", second]]);
  const original = renderSpellSources(spells);
  const catalog = (pack = "") => require("node:vm").runInNewContext(original.source + pack + read("spell-list.js") + "\nSpellCatalog");
  const site = [{ from: "舊說明", to: "新說明" }];
  const references = [
    { startsWith: "首段", startsWithEn: "First", reference: "新首段。", referenceEn: "New first." },
    { startsWith: "末段", startsWithEn: "Last", reference: "新末段。", referenceEn: "New last." }
  ];
  const full = { reference: { header: "標頭", body: "全文" }, referenceEn: { header: "Header", body: "Full text" } };
  const load = data => {
    fs.writeFileSync(file, JSON.stringify(data));
    return loadPrivateSpellDescriptions(spells, file);
  };
  try {
    assert.equal(renderPrivateSpells(spells, {}, loadPrivateSpellDescriptions(spells, file)), "");
    const descriptions = load({ one: { site, references }, two: { site, references: full } });
    const local = catalog(renderPrivateSpells(spells, {}, descriptions));
    assert.deepEqual(renderSpellSources(spells), original, "私人文字不可改寫公開法術或 SRD 查閱稿");
    const base = catalog();
    assert.equal(local.privateSpellCount, 0);
    assert.deepEqual([...local.getSpellIds("wizard", 1)], ["one", "two"]);
    for (const id of spells.keys()) {
      assert.equal(local.getSpell(id).desc, base.getSpell(id).desc.replace("舊說明", "新說明"));
      assert.equal(base.getPrivateReferences(id), undefined);
      assert.equal(local.hasSrdText(id), true);
      assert.equal(local.resolveSpellId(base.getDisplayName(id)), id);
      assert.equal(JSON.stringify(local.getSpellHeader(id)), JSON.stringify(base.getSpellHeader(id)));
      assert.equal(JSON.stringify(local.getCastMetadata(id)), JSON.stringify(base.getCastMetadata(id)));
      assert.equal(local.resolveCastOutcomes(id, { effectiveLevel: 2 })[0].expression, "1d6+1d6");
    }
    assert.equal(local.getTabletopText("one"), local.getSpell("one").desc);
    assert.equal(local.getTabletopText("two"), base.getTabletopText("two"));
    assert.equal(local.getPrivateReferences("one").reference.body, "新首段。\n\n保留這段。\n\n新末段。");
    assert.equal(local.getPrivateReferences("one").referenceEn.body, "New first.\n\nKeep this.\n\nNew last.");
    assert.deepEqual(structuredClone(local.getPrivateReferences("two")), full);
    const mixed = new Map(spells).set("three", { ...first, id: "three", name: "測試丙", nameEn: "Test Three", source: "private" });
    assert.equal(catalog(renderPrivateSpells(mixed, {}, descriptions)).privateSpellCount, 1);
    assert.throws(() => load({ missing: { site, references } }), /missing/);
    for (const invalid of [{ level: 2 }, { site: [{ from: "找不到", to: "新" }] }, { site: [{ from: "。", to: "！" }] },
      { site: [{ from: "升環施法", to: "說明" }] }, { references: [references[0], references[0]] },
      { references: [{ ...references[0], startsWithEn: "Last" }] }, { references: { reference: full.reference } }]) {
      assert.throws(() => load({ one: { site, references, ...invalid } }), /spell-descriptions\.yaml/);
    }
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  }
}

function checkClassDescriptions(classes) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "class-intro-"));
  const file = path.join(dir, "class-descriptions.yaml");
  const load = data => {
    fs.writeFileSync(file, JSON.stringify(data));
    return loadPrivateClassDescriptions(classes, file);
  };
  const reference = { header: "測試副標", body: "第一段 & 文字\n\n第二段" };
  try {
    assert.deepEqual(loadPrivateClassDescriptions(classes, file), {});
    assert.equal(renderPrivateClassDescriptions(classes, load({})), "");
    assert.throws(() => load({ missing: { reference } }), /找不到 SRD 職業/);
    assert.throws(() => load({ bard: { subclasses: { life: "srd" } } }), /找不到 SRD 子職/);
    for (const entry of [{}, { reference: { ...reference, body: " " } }, { referenceEn: { ...reference, header: "<b>" } },
      { sidebar: { reference } }, { sidebar: { afterLevel: 2 } }, { sidebar: { afterLevel: 0, reference } },
      { reference, features: [] }, { subclasses: {} }, { subclasses: { life: "other" } },
      { subclasses: { life: { reference, name: "測試" } } }]) {
      assert.throws(() => load({ cleric: entry }), /class-descriptions.yaml/);
    }
    assert.throws(() => renderPrivateClassDescriptions(classes, load({ bard: { sidebar: { afterLevel: 6, reference } } })), /sidebar.afterLevel/);
    const entries = load({ cleric: { reference, subclasses: { life: "srd" } },
      bard: { sidebar: { afterLevel: 2, reference }, subclasses: { lore: { referenceEn: { header: "Example", body: "Text" } } } } });
    const source = renderPrivateClassDescriptions(classes, entries);
    assert.doesNotMatch(source, /classFeatures|classRules|classTabletopText|classSrdText/);
    const data = require("node:vm").runInNewContext(source + "\nprivateClassDescriptions");
    assert.match(data.cleric.reference, /測試副標<\/div><p>第一段 &amp; 文字<\/p><p>第二段<\/p>/);
    assert.deepEqual(Object.keys(data.cleric.subclasses.life), ["site"]);
    assert.ok(read("class-srd.generated.js").includes(data.cleric.subclasses.life.site));
    assert.match(data.bard.subclasses.lore.referenceEn, /Example/);
    assert.ok(data.bard.subclasses.lore.site);
    assert.equal(data.bard.reference, undefined);
    // 沒有寫進私人包的職業沿用網站簡介，只補上標明 SRD 的子職介紹。
    assert.deepEqual(Object.keys(data.wizard), ["subclasses"]);
    assert.equal(data.wizard.subclasses.evoker.label, "SRD");
    assert.ok(read("class-srd.generated.js").includes(data.wizard.subclasses.evoker.site));
    assert.equal(data.cleric.subclasses.life.label, undefined);
    assert.equal(data.bard.sidebar.afterLevel, 2);
    assert.equal(data.bard.sidebar.referenceEn, undefined);
    assert.match(data.bard.sidebar.reference, /測試副標<\/h4><p>第一段 &amp; 文字<\/p><p>第二段<\/p><\/aside>/);
    assert.ok(!read("class-srd.generated.js").includes(data.bard.sidebar.reference));
    // 附錄補充以小節 ID 對應，查閱版依標題找位置。併入網站版時不改公開職業目錄。
    const notes = load({ warlock: { appendixNotes: { "warlock-pact-of-the-chain": { reference: { header: "測試補充", body: "第一行 & 文字\n第二行" } } } } });
    assert.throws(() => load({ warlock: { appendixNotes: { "warlock-missing": { reference } } } }), /附錄找不到小節/);
    assert.throws(() => load({ warlock: { appendixNotes: { "warlock-pact-of-the-chain": { referenceEn: reference } } } }), /class-descriptions.yaml/);
    const [note] = require("node:vm").runInNewContext(renderPrivateClassDescriptions(classes, notes) + "\nprivateClassDescriptions.warlock.appendixNotes");
    assert.deepEqual({ ...note.heading }, { reference: "鏈之魔契 Pact of the Chain", referenceEn: "Pact of the Chain" });
    assert.match(note.reference, /class-phb-note.*測試補充<\/h4><p>第一行 &amp; 文字<br>第二行<\/p>/);
    const part = findAppendixPart(classes.get("warlock"), "warlock-pact-of-the-chain");
    const copy = new Map([["warlock", structuredClone(classes.get("warlock"))]]);
    applyPrivateAppendixNotes(copy, notes);
    assert.ok(!part.text.includes("測試補充"));
    assert.match(findAppendixPart(copy.get("warlock"), part.id).text, /\n\n\*\*測試補充：\*\*第一行 & 文字\\\n第二行\n$/);
    assert.ok(copy.get("warlock").extendedBy.appendixNotes);
    const testSpell = { source: "private", classes: ["bard"], level: 2, school: "illusion",
      name: "測試幻術", nameEn: "Test & Spell", concentration: true, ritual: true, components: ["M"] };
    const spells = new Map([["example", testSpell]]);
    const render = spellListAdditions => renderPrivateClassDescriptions(classes, load({ bard: { spellListAdditions } }), spells);
    const extra = require("node:vm").runInNewContext(render([{ id: "example", specificMaterial: true }])
      + "\nprivateClassDescriptions.bard.spellListAdditions");
    assert.match(extra.reference, /測試幻術<\/td><td>幻術<\/td><td>C, R, M/);
    assert.match(extra.referenceEn, /Test &amp; Spell<\/td><td>Illusion<\/td><td>C, R, M/);
    assert.doesNotMatch(render([{ id: "example" }]), /C, R, M/);
    assert.throws(() => render([{ id: "example" }, { id: "example" }]), /重複法術/);
    assert.throws(() => render([{ id: "absent" }]), /私人法術/);
    testSpell.components = ["V"];
    assert.throws(() => render([{ id: "example", specificMaterial: true }]), /沒有材料成分/);
    testSpell.classes = ["druid"];
    assert.throws(() => render([{ id: "example" }]), /私人法術/);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  }
}

function checkRacePack() {
  const publicRaces = loadRaces();
  const privateDir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "race-pack-"));
  const readPack = () => loadRaces({ includePrivate: true, publicRaces, privateDir });
  const file = path.join(privateDir, "test-race.yaml");
  const descriptionsFile = path.join(privateDir, "race-descriptions.yaml");
  const readDescriptions = (races, data) => {
    fs.writeFileSync(descriptionsFile, JSON.stringify(data));
    return loadPrivateRaceDescriptions(races, descriptionsFile);
  };
  const sample = { id: "test-race", source: "private", name: "測試族", shortName: "試", quickBuildIntro: "測試短評",
    creatureType: "人型生物", sizes: [{ size: "小型", height: "測試身高" }, { size: "中型", height: "較高" }],
    speed: 25, description: "測試用", castAbility: "wis", pdf: { lines: ["測試"] },
    traits: [{ id: "test", name: "測試", text: "測試特質", spells: [{ spell: "mage-hand", level: 1 }] }] };
  try {
    fs.writeFileSync(file, JSON.stringify({ ...sample, source: "srd" }));
    assert.throws(readPack, /source: private/);
    fs.writeFileSync(file, JSON.stringify(sample));
    const merged = readPack();
    assert.equal(merged.size, publicRaces.size + 1);
    assert.throws(() => renderRaceData(merged), /私人種族/);
    const source = renderRaceData(publicRaces);
    assert.deepEqual(loadPrivateRaceDescriptions(merged, descriptionsFile), {});
    assert.throws(() => readDescriptions(merged, { missing: { description: "文字" } }), /找不到種族/);
    assert.throws(() => readDescriptions(merged, { elf: { options: { missing: "文字" } } }), /找不到血統/);
    for (const entry of [{}, { description: " " }, { description: "文字", speed: 40 },
      { quickBuildIntro: "短評" }, { options: { drow: "<p>文字</p>" } }]) {
      assert.throws(() => readDescriptions(merged, { elf: entry }), /race-descriptions.yaml/);
    }
    const sampleDescriptions = {
      elf: { description: "測試介紹 & 分段\n\n第二段", options: { high_elf: "測試傳承" } },
      tiefling: { options: { chthonic: "測試遺贈" } }
    };
    // 沒有新增種族也能單獨套用介紹。公開目錄與私人包不可重複存放同一套規則。
    const overrides = readDescriptions(publicRaces, sampleDescriptions);
    const pack = renderPrivateRaces(publicRaces, overrides);
    const evaluate = (script, expression) => JSON.parse(require("node:vm").runInNewContext(`${script}\nJSON.stringify(${expression})`));
    const run = prefix => evaluate(prefix + source, "{ raceRules, raceText }");
    const base = run("");
    const local = run(pack);
    assert.deepEqual(local.raceRules, base.raceRules);
    assert.deepEqual(evaluate(pack, "[privateRaceData.rules, privateRaceData.text, privateRaceData.raceCards]"), [{}, {}, {}]);
    assert.ok(local.raceText.elf.html.includes("測試介紹 &amp; 分段<br><br>第二段"));
    assert.ok(local.raceText.elf.html.includes('<span data-race-choice-option="high_elf">高等精靈：測試傳承<br><br></span>'));
    assert.ok(!local.raceText.elf.html.includes(publicRaces.get("elf").description.trim()));
    const legacy = publicRaces.get("tiefling").choice.options.find(option => option.value === "chthonic");
    assert.equal(local.raceText.tiefling.html, base.raceText.tiefling.html.replace(legacy.description, "測試遺贈"));
    for (const id of Object.keys(overrides)) local.raceText[id].html = base.raceText[id].html;
    assert.deepEqual(local.raceText, base.raceText, "短評、跑團、PDF 和其他種族須保持不變");
    assert.equal(renderRaceData(publicRaces), source, "本機建置不可改寫公開種族");
    const combined = readDescriptions(merged, { ...sampleDescriptions, [sample.id]: { description: "私人種族新介紹" } });
    const fields = { race: sample.id };
    const context = { document: { getElementById: id => ({ value: fields[id] }) },
      window: { getCharacterTotalLevel: () => 1 } };
    require("node:vm").runInNewContext(renderPrivateRaces(merged, combined) + source
      + read("spell-sources.js") + `
        window.getRaceRules = id => raceRules[id];
        window.getRaceChoiceOption = (id, value) => raceRules[id]?.choice?.options.find(option => option.value === value);
        this.pack = privateRaceData;`, context);
    assert.equal(context.pack.raceCards[sample.id], sample.quickBuildIntro);
    assert.equal(context.pack.text[sample.id].shortName, sample.shortName);
    assert.equal(context.pack.sizeHeights[sample.id]["小型"], "測試身高");
    assert.match(context.pack.text[sample.id].html, /測試特質/);
    assert.match(context.pack.text[sample.id].html, /私人種族新介紹/);
    assert.doesNotMatch(context.pack.text[sample.id].html, /測試用/);
    const [spell] = context.getRacialDerivedSpellSpecs();
    assert.equal(spell.key, "race-test-race-base-cantrips-mage-hand-0");
    assert.equal(spell.castAbility, "wis");
    fields.race = "elf";
    assert.equal(context.getRacialDerivedSpellSpecs().length, 0);
    fields["elf-lineage"] = "drow";
    assert.equal(context.getRacialDerivedSpellSpecs()[0].key, "race-elf-drow-cantrips-dancing-lights-0");
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(descriptionsFile, { force: true });
    fs.rmdirSync(privateDir);
  }
}

function checkReaderChanges(file) {
  const key = "toolbox:traps";
  const replaced = new Map([[key, { name: "木橋", file: "bridge.yaml" }]]);
  const before = {
    name: "過橋", nameEn: "Crossing", srd: "需擲 1d6。", en: "Roll 1d6.",
    site: "1. **檢定。** DC 15。\n- **力量**　+2。\n> **_失敗。_** 不能移動。"
  };
  const site = "1. **檢定：**DC 15。\n- **力量：**+2。\n> **_失敗：_**不能移動。";
  const baseline = JSON.stringify({ [key]: readerFingerprint(before) });
  fs.writeFileSync(file, baseline);
  const compare = changes => {
    const warnings = [], messages = [];
    checkReplacedSources(replaced, new Map([[key, readerFingerprint({ ...before, ...changes })]]), {
      file, warn: text => warnings.push(text), info: text => messages.push(text)
    });
    assert.equal(fs.readFileSync(file, "utf8"), baseline);
    return { warn: warnings.join("\n"), info: messages.join("\n") };
  };
  assert.deepEqual(compare({}), { warn: "", info: "" });
  for (const edit of [{ site }, { site: site.replace("：**DC", "：** DC") }, { srd: "需擲 **1d6**。" }, { en: "Roll  1d6." }]) {
    const result = compare(edit);
    assert.equal(result.warn, "");
    assert.match(result.info, /僅排版變動.*toolbox:traps/);
  }
  // 同時改排版和規則時不能降為一般資訊，也不可抹掉正負號、數字間隔或步驟序號。
  for (const [from, to] of [["不能", "可以"], ["+2", "-2"], ["15", "1 5"], ["1. ", ""], ["DC 15。", "DC 16。"]]) {
    const result = compare({ site: site.replace(from, to) });
    assert.equal(result.info, "");
    assert.match(result.warn, /提醒：1 條公開查閱內容有變動[\s\S]+網站版/);
  }
  assert.match(compare({ nameEn: "Bridge" }).warn, /（名稱）/);
  assert.match(compare({ site, srd: "需擲 2d6。" }).warn, /重要提醒[\s\S]+（SRD）/);
  assert.match(compare({ en: "Roll 1d8.", site: "擲 1d8。" }).warn, /重要提醒[\s\S]+（網站版、原文）/);
}

function checkPrivateReader() {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "reader-pack-"));
  const file = path.join(dir, "reader.yaml");
  const sample = { id: "bridge", name: "木橋", nameEn: "Bridge", site: "### 過橋\n木橋 <b> & 石橋", en: "### Cross\nBridge" };
  const write = entries => fs.writeFileSync(file, JSON.stringify({ id: "example", source: "測試版", title: "橋梁", entries }));
  const replacement = { ...sample, id: "local", replaces: "toolbox:traps" };
  const baselineFile = path.join(dir, "baseline.json");
  try {
    assert.equal(renderPrivateReferenceBook(dir), "");
    write([sample, sample]);
    assert.throws(() => renderPrivateReferenceBook(dir), /重複/);
    write([{ ...sample, replaces: "toolbox:missing" }]);
    assert.throws(() => renderPrivateReferenceBook(dir), /不存在/);
    write([{ ...sample, en: "Bridge" }]);
    assert.throws(() => renderPrivateReferenceBook(dir), /小節/);
    write([{ ...sample, en: "### Cross\n| Bank |\n| --- |\n| East |" }]);
    assert.throws(() => renderPrivateReferenceBook(dir), /表格/);
    for (const invalid of ["![示意](bridge.jpg)", "[地點](https://example.org/)", "<img src=\"x\">", "[圖說](local.png)"]) {
      write([{ ...sample, en: sample.en + "\n" + invalid }]);
      assert.throws(() => renderPrivateReferenceBook(dir), /圖片或外部連結/);
    }
    const linked = { ...replacement, site: replacement.site + "\n[木板](#private-example:bridge)" };
    fs.writeFileSync(file, JSON.stringify({ id: "former", title: "舊章節", source: "測試版",
      directory: "bookmarks", entries: [replacement] }));
    assert.throws(() => renderPrivateReferenceBook(dir), /舊書籤不能取代/);
    write([linked]);
    assert.throws(() => renderPrivateReferenceBook(dir), /連結不存在/);
    write([sample, linked]);
    const context = {};
    require("node:vm").runInNewContext(renderPrivateReferenceBook(dir), context);
    const [first, second] = context.privateReferenceBook;
    assert.equal(first.key, "private-example:bridge");
    assert.equal(first.site, "<h3>過橋</h3><p>木橋 &lt;b&gt; &amp; 石橋</p>");
    assert.equal(first.sections[0][1], "Cross");
    assert.equal(second.key, replacement.replaces);
    assert.equal(second.source, "測試版");
    assert.match(second.site, /<a href="#private-example:bridge">木板<\/a>/);
    assert.equal(loadReferenceBook().find(item => item.key === second.key).nameEn, "Traps");
    // 公開內容變動或尚未記錄時只提醒，不改產物、不自動更新指紋。
    const check = update => {
      const notes = [];
      const source = renderPrivateReferenceBook(dir, { file: baselineFile, update, warn: text => notes.push(text) });
      assert.equal(source, renderPrivateReferenceBook(dir));
      return notes.join("\n");
    };
    assert.match(check(), /1 條私人替換尚未記錄[\s\S]+木橋（toolbox:traps）/);
    assert.equal(fs.existsSync(baselineFile), false);
    assert.equal(check(true), "");
    const saved = JSON.parse(fs.readFileSync(baselineFile, "utf8"));
    assert.deepEqual(Object.keys(saved), ["toolbox:traps"]);
    assert.equal(check(), "");
    // 原有整條指紋仍可比對，普通建置不會擅自升級。
    const legacy = JSON.stringify({ "toolbox:traps": saved["toolbox:traps"].raw });
    fs.writeFileSync(baselineFile, legacy);
    assert.equal(check(), "");
    assert.equal(fs.readFileSync(baselineFile, "utf8"), legacy);
    const outdated = JSON.stringify({ "toolbox:traps": "000000000000" });
    fs.writeFileSync(baselineFile, outdated);
    assert.match(check(), /1 條公開查閱內容有變動[\s\S]+木橋（toolbox:traps）/);
    assert.equal(fs.readFileSync(baselineFile, "utf8"), outdated);
    fs.writeFileSync(baselineFile, "{");
    assert.match(check(), /尚未記錄/);
    checkReaderChanges(baselineFile);
    const player = entries => fs.writeFileSync(file, JSON.stringify({ id: "guide", directory: "player",
      chapter: "play", title: "教學", source: "測試版", entries }));
    player([replacement]);
    assert.throws(() => renderPrivateReferenceBook(dir), /替換章節不符/);
    player([{ ...sample, id: "proficiency" }]);
    assert.throws(() => renderPrivateReferenceBook(dir), /替換章節不符/);
    player([{ ...sample, before: "play:unknown" }]);
    assert.throws(() => renderPrivateReferenceBook(dir), /插入位置無效/);
    player([{ ...sample, before: "play:combat", site: sample.site + "\n[飛鳥](#monster:mock_a_b) [飛行](#feat:飛行)" },
      { ...sample, replaces: "play:combat", related: ["play:bridge"] }]);
    require("node:vm").runInNewContext(renderPrivateReferenceBook(dir), context);
    const [insert, combat] = context.privateReferenceBook;
    assert.equal(insert.before, combat.key);
    assert.equal(insert.directory, "player");
    assert.equal(insert.chapter, "play");
    assert.ok(combat.related.includes(insert.key));
    assert.match(insert.site, /<a href="#monster:mock_a_b">飛鳥<\/a> <a href="#feat:飛行">飛行<\/a>/);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(baselineFile, { force: true });
    fs.rmdirSync(dir);
  }
}

checkPrivateReader();
checkFeatReplacements();
checkSpellDescriptions();
checkBestiaryDescriptions();
build({ quiet: true });
checkRacePack();
const local = snapshot();
const localPrivate = hash(read(PRIVATE_OUTPUT_NAME));
try {
  build({ quiet: true, publicOnly: true });
  assert.deepEqual(snapshot(), local, "切換公開建置只應改變私人檔案");
  assert.equal(hash(read(PRIVATE_OUTPUT_NAME)), hash(PRIVATE_STUB), "公開版須清空私人檔案");
  // 兩次建置若都誤用了私人資料，仍須比對僅讀公開來源的結果。
  const spells = loadSpells();
  assert.equal(local["race-content.generated.js"], hash(renderRaceData(loadRaces())), "種族產物須只含公開內容");
  assert.equal(local["feat-content.generated.js"], hash(renderFeatData(loadFeats({ includePrivate: false }))), "專長產物須只含公開內容");
  const { classes, multiclassRules } = loadContent({ packs: ["srd"], spells });
  checkClassDescriptions(classes);
  checkBackgroundPack(classes);
  const expected = { spell: renderSpellSources(spells), class: renderSiteData(classes, multiclassRules) };
  checkBestiaryPack(local, expected.spell.source);
  checkMagicItemPack(local, expected.spell.source);
  for (const [key, { source, srdSource }] of Object.entries(expected)) {
    assert.equal(local[key + "-content.generated.js"], hash(source), key + " 產物須只含公開內容");
    assert.equal(local[key + "-srd.generated.js"], hash(srdSource), key + " 查閱檔須只含公開內容");
  }
} finally {
  build({ quiet: true });
}
assert.equal(hash(read(PRIVATE_OUTPUT_NAME)), localPrivate, "本機資料須完整還原");
console.log("公開法術、專長、背景、種族、職業、怪物資料庫、怪物介紹、魔法物品、查閱內容與私人檔隔離檢查通過。");
