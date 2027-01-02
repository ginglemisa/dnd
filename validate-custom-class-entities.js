// 先 npm run build，再執行 node validate-custom-class-entities.js。
"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { expandAction, closeDiceRoller } = require("./tools/regression-workspace");

const LEGACY_REVISION = "9e53ea5afe7f020498b43ee82018be28787a9aab";
const LEGACY = "dndchar_autosave_v1";
const PROTECTED = "dndchar_autosave_protected_v1";
const LIBRARY = "dnd.userContentLibrary.v1";
const CREATURE = {
  id: "user-creature-copper01", name: "銅羽哨塔", size: "small", type: "construct", alignment: "unaligned", cr: "1/2",
  ac: 13, initiative: 1, hp: { dice: "4d8+4" }, speed: { walk: 20 },
  abilities: { str: 12, dex: 12, con: 12, int: 5, wis: 10, cha: 5 }, passivePerception: 10,
  actions: [{ id: "e1", name: "輕擊", attack: { kind: "melee", bonus: 3, reach: 5 }, hit: [{ dice: "1d4+1", type: "bludgeoning" }] }]
};
const CLASS = {
  id: "user-cl-foundry1", name: "銅羽工匠", shortName: { medium: "銅羽", narrow: "銅", pdf: "銅" },
  hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"],
  skills: { choose: 2, from: ["察覺", "求生", "運動"] }, proficiencies: {}, multiclass: {}, subclassLevels: [],
  spellcasting: { progression: "none" }, featureSeq: 2,
  features: [
    { n: 1, level: 1, name: "銅羽哨塔", text: "部署在叢林觀測。",
      deployable: { kind: "turret", creatureId: CREATURE.id, limit: 3, expiry: "keep", deployCost: 0, commandMode: "action", commandCost: 0 } },
    { n: 2, level: 1, name: "銅羽隨伴", text: "隨著工匠旅行的銅羽生物。",
      deployable: { kind: "companion", creatureId: CREATURE.id, limit: 2, expiry: "keep", deployCost: 0, commandMode: "action", commandCost: 0,
        growth: { hpPerLevel: 3, armor: "proficiency", attack: "proficiency", commandUses: 3 } } }
  ]
};
const ROLE = { class: "fighter", level: "4", race: "human", background: "soldier",
  __spellManagement: { version: 2, manual: false, entries: [] } };
const ARCHIVE_WORKS = { version: 2, classes: [CLASS], creatures: [CREATURE] };
const OWNED = [
  { uid: "uce-000000000000000000000001", featureId: CLASS.id + "-f1", kind: "turret", templateId: CREATURE.id, expiry: "keep", hp: 4 },
  { uid: "uce-000000000000000000000002", featureId: CLASS.id + "-f1", kind: "turret", templateId: CREATURE.id, expiry: "longRest", hp: 0 },
  { uid: "uce-000000000000000000000003", featureId: CLASS.id + "-f2", kind: "companion", templateId: CREATURE.id, expiry: "keep", hp: 12, used: 1 },
  { uid: "uce-000000000000000000000004", featureId: CLASS.id + "-f2", kind: "companion", templateId: CREATURE.id, expiry: "keep", hp: 9, used: 2 }
];

function buildOldSite(temp) {
  const root = path.join(temp, "legacy");
  const archive = path.join(temp, "legacy.tar");
  fs.mkdirSync(root);
  const names = execFileSync("git", ["ls-tree", "-z", "--name-only", LEGACY_REVISION], { cwd: __dirname, encoding: "utf8" }).split("\0");
  const rootFiles = names.filter(name => /\.(?:js|json|webmanifest)$/.test(name) && !name.startsWith("validate-"));
  execFileSync("git", ["archive", "--format=tar", "--output", archive, LEGACY_REVISION, "--",
    "index.html", "css", "images", "tools", "content", ...rootFiles], { cwd: __dirname });
  execFileSync("tar", ["-xf", archive, "-C", root]);
  execFileSync(process.execPath, ["tools/build.js", "--public-only"], {
    cwd: root, env: { ...process.env, NODE_PATH: path.join(__dirname, "node_modules") }, stdio: "inherit"
  });
  return root;
}

function serveSites(old) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg" };
  return http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const prefix = pathname.startsWith("/legacy/") ? "/legacy/" : pathname.startsWith("/current/") ? "/current/" : "";
    if (!prefix) return res.writeHead(404).end();
    const root = prefix === "/legacy/" ? old : __dirname;
    const relative = pathname.slice(prefix.length);
    const filename = path.resolve(root, relative);
    const type = types[path.extname(filename)];
    if (!filename.startsWith(root + path.sep) || !type
      || /(?:^|[\\/])(?:private|node_modules)(?:[\\/]|$)|\.private\./i.test(relative)) return res.writeHead(404).end();
    fs.readFile(filename, (error, bytes) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(bytes);
    });
  });
}

function ready(page) {
  return page.waitForFunction(() => document.getElementById("alignment")?.dataset.autosaveBound === "true" && autosaveLockState !== "starting");
}

async function open(page, url) {
  await page.goto(url);
  if (new URL(url).pathname.startsWith("/current/")) {
    const home = page.locator("#workspace-home");
    const add = home.getByRole("button", { name: "新增角色", exact: true });
    await add.waitFor();
    const existing = home.locator(".workspace-character").first();
    if (await existing.count()) await existing.click();
    else {
      await add.click();
      await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
    }
    await page.waitForURL(next => next.searchParams.has("character"));
  }
  await ready(page);
}

function readLegacy(page) {
  return page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [LEGACY, PROTECTED, LIBRARY]);
}

function readWorkspace(page) {
  return page.evaluate(async () => ({
    roles: await WorkspaceCharacters.list(), library: (await Twd20Data.readLibrary()).value
  }));
}

function readActive(page) {
  return page.evaluate(async () => (await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id)).state);
}

function live(page) {
  return page.evaluate(() => collectStateObject().userClassEntities);
}

function upload(page, data) {
  return page.locator("#import-json-file").setInputFiles({
    name: "user-class-entities.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data))
  });
}

async function verifyLegacyTab(browser, old, current, useLocks) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    if (!useLocks) await context.addInitScript(() => Object.defineProperty(navigator, "locks", { configurable: true, value: undefined }));
    const previous = await context.newPage();
    await open(previous, old);
    assert.equal(await previous.evaluate(role => {
      applyStateObject(role);
      return saveAllFields();
    }, ROLE), true);
    assert.equal(JSON.parse((await readLegacy(previous))[0]).__saveVersion, 7);

    const next = await context.newPage();
    await open(next, current);
    assert.equal(await live(next), undefined, "a v7 record with no entities still loads");
    assert.equal((await readWorkspace(next)).roles.length, 1, "the v7 save migrates once into one role");
    const saved = await next.evaluate(async ({ role, works, entities }) => {
      const added = await UserContent.replaceLibrary(works);
      if (!added.ok) throw new Error(JSON.stringify(added));
      applyStateObject({ ...role, __saveVersion: 8, userClassEntities: entities });
      const deleted = await UserContent.replaceLibrary({ version: 2 });
      if (!deleted.ok) throw new Error(JSON.stringify(deleted));
      return saveAllFields();
    }, { role: ROLE, works: ARCHIVE_WORKS, entities: OWNED });
    assert.equal(saved, true);
    const protectedState = await readWorkspace(next);
    assert.equal(protectedState.roles[0].state.__saveVersion, 13);
    assert.equal(protectedState.roles[0].state.class, "fighter");
    assert.deepEqual(protectedState.roles[0].state.userClassEntities, OWNED);
    assert.deepEqual(protectedState.library.classes, []);
    assert.deepEqual(await live(next), OWNED, "removing class and creature works retains the instances");

    await previous.locator("#alignment").focus();
    await previous.keyboard.press("ArrowDown");
    await previous.locator("#alignment").selectOption("LG");
    assert.equal(await previous.evaluate(() => flushPendingAutosave()), true);
    const afterOldWrite = await readLegacy(previous);
    assert.equal(JSON.parse(afterOldWrite[0]).__saveVersion, 7);
    assert.equal(JSON.parse(afterOldWrite[0]).userClassEntities, undefined);
    assert.deepEqual(await readWorkspace(next), protectedState, "the real v7 page cannot overwrite the IndexedDB role");
    await open(next, current);
    assert.deepEqual(await live(next), OWNED);
  } finally {
    await context.close();
  }
}

async function verifyDataAndImport(browser, current) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    await open(page, current);
    const bounds = await page.evaluate(({ role, sample, companion }) => {
      const valid = entities => {
        try { validateCharacterState({ ...role, userClassEntities: entities }); return true; } catch { return false; }
      };
      const many = Array.from({ length: 361 }, (_, i) => ({ ...(i % 2 ? sample : companion), uid: "uce-" + i.toString(16).padStart(24, "0") }));
      const { hp, ...projected } = sample;
      return {
        valid: [valid([]), valid([projected]), valid([{ ...sample, hp: 0 }]), valid([{ ...sample, hp: 9999 }]), valid(many.slice(0, 360)),
          valid([{ ...companion, used: 0 }]), valid([{ ...companion, used: 99 }]), valid([sample, companion])],
        invalid: [valid(null), valid([sample, sample]), valid([sample, { ...companion, uid: sample.uid }]), valid(many),
          valid([{ ...sample, hp: -1 }]), valid([{ ...sample, hp: 10000 }]), valid([{ ...sample, hp: "4" }]),
          valid([{ ...sample, uid: "uce-c0ffee" }]), valid([{ ...sample, featureId: "fighter-f1" }]),
          valid([{ ...sample, kind: "guardian" }]), valid([{ ...sample, templateId: "wrong/slug" }]),
          valid([{ ...sample, expiry: "immediate" }]), valid([{ ...sample, name: "任意文字" }]),
          valid([{ ...sample, used: 0 }]), valid([{ ...sample, used: 1 }]), valid([{ ...companion, used: -1 }]),
          valid([{ ...companion, used: 100 }]), valid([{ ...companion, used: 0.5 }]), valid([{ ...companion, used: "2" }])]
      };
    }, { role: ROLE, sample: OWNED[0], companion: OWNED[2] });
    assert.deepEqual(bounds, { valid: Array(8).fill(true), invalid: Array(19).fill(false) });
    const empty = await readWorkspace(page);
    await upload(page, { ...ROLE, __saveVersion: 8, userClassEntities: [OWNED[0], OWNED[0]] });
    const error = page.getByRole("dialog", { name: "匯入失敗", exact: true });
    await error.waitFor();
    assert.deepEqual(await readWorkspace(page), empty, "preflight rejects the entire import before changing storage");
    await error.getByRole("button", { name: "知道了", exact: true }).click();

    const file = { ...ROLE, class: CLASS.id, __saveVersion: 8, __userContent: ARCHIVE_WORKS, userClassEntities: OWNED };
    await upload(page, file);
    await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
    await page.waitForFunction(uid => window.TabletopMode?.collectState?.().userClassEntities?.[0]?.uid === uid, OWNED[0].uid);
    await ready(page);
    assert.deepEqual(await live(page), OWNED);
    assert.deepEqual((await readActive(page)).userClassEntities, OWNED);
    // 匯入後的整理由自動存檔寫入。先存完再記下基準，之後的變動才算是分享頁造成的。
    assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
    const main = await readWorkspace(page);
    assert.equal(main.library.creatures[0].id, CREATURE.id);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.evaluate(() => WorkspaceBackup.download("character"))
    ]);
    const exported = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
    const { shared, hash } = await page.evaluate(async () => {
      const shared = collectShareState();
      return { shared, hash: await encodeStateToHash(shared) };
    });
    const projected = OWNED.map(({ hp, used, ...entry }) => entry);
    assert.deepEqual(exported.character.state.userClassEntities, OWNED);
    assert.equal(exported.library.creatures[0].id, CREATURE.id);
    assert.deepEqual(shared.userClassEntities, projected);
    assert.equal(shared.__userContent.creatures[0].id, CREATURE.id, "the shared dependency scan includes the creature template used by the instances");

    const viewer = await context.newPage();
    await viewer.goto(current + hash);
    await viewer.waitForFunction(count => window.SHARE_MODE === true && window.TabletopMode?.collectState?.().userClassEntities?.length === count,
      OWNED.length);
    assert.deepEqual(await live(viewer), projected);
    const sharedHp = await viewer.evaluate(() => TabletopMode.getUserClassEntities().map(({ hp, maximum }) => [hp, maximum]));
    assert.deepEqual(sharedHp, [[22, 22], [22, 22], [34, 34], [34, 34]], "omitted HP displays the template or growth-adjusted maximum");
    assert.equal(await viewer.evaluate(() => saveAllFields()), false);
    assert.deepEqual(await readWorkspace(viewer), main);
    await viewer.close();
  } finally {
    await context.close();
  }
}

async function verifyLiveDeployment(browser, current) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await open(page, current);
    const placed = await page.evaluate(async ({ role, works, id }) => {
      const added = await UserContent.replaceLibrary(works);
      if (!added.ok) throw new Error(JSON.stringify(added));
      applyStateObject({ ...role, class: id });
      for (const suffix of ["-f1", "-f2"]) {
        const featureId = id + suffix;
        const context = TabletopMode.getClassEntityContext(featureId, "deploy");
        if (!context || context.message) throw new Error(context?.message || "找不到部署或召喚能力");
        const result = await TabletopMode.commitClassEntityDeployment(featureId, JSON.stringify(context));
        if (!result.ok) throw new Error(JSON.stringify(result));
      }
      return TabletopMode.collectState().userClassEntities;
    }, { role: ROLE, works: ARCHIVE_WORKS, id: CLASS.id });
    assert.equal(placed.length, 2);
    assert.match(placed[0].uid, /^uce-[0-9a-f]{24}$/u);
    assert.match(placed[1].uid, /^uce-[0-9a-f]{24}$/u);
    assert.notEqual(placed[0].uid, placed[1].uid);
    assert.deepEqual(placed[0], { ...OWNED[0], uid: placed[0].uid, hp: 22 });
    const { used, ...unspent } = OWNED[2];
    assert.deepEqual(placed[1], { ...unspent, uid: placed[1].uid, hp: 34 }, "a summoned companion begins at its derived maximum without used charges");
    assert.deepEqual((await readActive(page)).userClassEntities, placed);
    await open(page, current);
    assert.deepEqual(await live(page), placed);
  } finally {
    await page.close();
  }
}

async function verifyPrivateTemplate(browser, current) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await open(page, current);
    const works = structuredClone(ARCHIVE_WORKS);
    const id = "mm_" + "z".repeat(97);
    works.classes[0].features[0].deployable.creatureId = id;
    const entities = [{ ...OWNED[0], templateId: id }, OWNED[2]];
    const result = await page.evaluate(async ({ works, role, entities, id }) => {
      const meta = { id, name: "測試霜獸", nameEn: "Test Beast" };
      const pack = {
        rows: [{ ...BestiaryCatalog.getRow("wolf"), ...meta }],
        creatures: { [id]: { ...BestiaryCatalog.get("wolf"), ...meta, source: "mm", self: meta.name } }
      };
      // 先在缺包的環境還原，補回後同一份紀錄就能使用。
      const saved = await UserContent.replaceLibrary(works);
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      applyStateObject({ ...role, class: works.classes[0].id, userClassEntities: entities });
      if (!await saveAllFields()) throw new Error("無法保存暫缺的模板");
      const count = () => TabletopMode.getUserClassEntities().filter(entry => entry.template).length;
      const before = count();
      const backup = JSON.parse(collectJsonExportText().text);
      window.privateBestiaryData = pack;
      const restored = count();
      const shared = collectShareState();
      validateCharacterState(shared);
      window.privateBestiaryData = undefined;
      return { before, restored, after: count(), shared, backup, raw: collectStateObject().userClassEntities };
    }, { works, role: ROLE, entities, id });
    assert.deepEqual([result.before, result.restored, result.after], [1, 2, 1]);
    assert.deepEqual(result.raw, entities);
    assert.deepEqual(result.backup.userClassEntities, entities);
    assert.equal(result.backup.__userContent.classes[0].features[0].deployable.creatureId, id);
    assert.equal(JSON.stringify(result.shared).includes(id), false);
    assert.equal(result.shared.__userContent.classes[0].features[0].deployable, undefined);
    assert.equal(result.shared.__userContent.creatures[0].id, CREATURE.id);
    assert.deepEqual(result.shared.userClassEntities.map(entry => entry.templateId), [CREATURE.id]);
  } finally {
    await page.close();
  }
}

async function verifyPrivateDeployment(browser, current) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await open(page, current);
    const works = structuredClone(ARCHIVE_WORKS);
    const rows = [
      { id: "mm_test_turret", name: "測試虹光塔", nameEn: "Test Prism Tower" },
      { id: "mm_test_companion", name: "測試虹光獸", nameEn: "Test Prism Beast" }
    ];
    const pack = { rows, creatures: {} };
    for (const [index, feature] of works.classes[0].features.entries()) {
      const row = rows[index];
      pack.creatures[row.id] = { ...CREATURE, ...row, source: "mm", self: row.name, hp: { ...CREATURE.hp, average: 22 },
        actions: [{ ...CREATURE.actions[0], name: "測試虹光擊" }] };
      feature.resource = { uses: { kind: "fixed", count: 5 }, recover: { short: 1 }, pool: true, label: "銅羽點" };
      Object.assign(feature.deployable, { creatureId: row.id, deployCost: 1, commandCost: 2 });
    }
    await page.evaluate(async ({ works, pack, role }) => {
      window.privateBestiaryData = pack;
      const saved = await UserContent.replaceLibrary(works);
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      applyStateObject({ ...role, class: works.classes[0].id });
      if (!await saveAllFields()) throw new Error("無法保存部署前的角色");
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, { works, pack, role: ROLE });
    const read = () => page.evaluate(id => ({
      entities: TabletopMode.collectState().userClassEntities,
      stats: TabletopMode.getUserClassEntities().map(entry => [entry.maximum, entry.armorClass, entry.remainingUses]),
      spent: [1, 2].map(n => TabletopMode.getBuiltInResourceSpent(id + "-f" + n + "-r")),
      history: JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]")
    }), CLASS.id);
    async function openAction(key, label) {
      await page.locator("#tabletop-action-tab-action").click();
      await expandAction(page.locator(`[data-action-option-key="${key}"]`));
      await page.locator("#tabletop-action-panel-action").getByRole("button", { name: label, exact: true }).click();
      return page.getByRole("dialog", { name: label, exact: true });
    }
    for (const [index, label] of ["部署砲台", "召喚夥伴"].entries()) {
      const dialog = await openAction(`${CLASS.id}-f${index + 1}-deploy`, label);
      assert.ok((await dialog.innerText()).includes(rows[index].name));
      await dialog.getByRole("button", { name: label, exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
    }
    const placed = await read();
    assert.deepEqual(placed.spent, [1, 1]);
    assert.deepEqual(placed.stats, [[22, 13, null], [34, 15, 3]]);
    assert.deepEqual(placed.entities.map(item => [item.kind, item.templateId, item.hp]), [["turret", rows[0].id, 22], ["companion", rows[1].id, 34]]);
    for (const [index, label] of ["指揮砲台", "指揮夥伴"].entries()) {
      const dialog = await openAction(`${CLASS.id}-f${index + 1}-command`, label);
      await dialog.getByRole("checkbox", { name: new RegExp(rows[index].name, "u") }).check();
      await dialog.getByLabel("動作", { exact: true }).selectOption({ label: "測試虹光擊" });
      await dialog.getByRole("button", { name: label, exact: true }).click();
      await closeDiceRoller(page);
    }
    const commanded = await read();
    assert.deepEqual(commanded.spent, [3, 3]);
    assert.deepEqual(commanded.entities, [placed.entities[0], { ...placed.entities[1], used: 1 }]);
    assert.deepEqual(commanded.stats, [[22, 13, null], [34, 15, 2]]);
    assert.deepEqual(commanded.history.map(item => [item.label, item.expression]), [
      ["第 1 隻夥伴・鈍擊傷害", "1d4+1"], ["第 1 隻夥伴・命中", "1d20+5"],
      ["第 1 座砲台・鈍擊傷害", "1d4+1"], ["第 1 座砲台・命中", "1d20+3"]
    ]);
    const shared = await page.evaluate(() => collectShareState());
    assert.equal(shared.userClassEntities, undefined);
    assert.deepEqual(shared.__userContent.classes[0].features.map(item => item.deployable), [undefined, undefined]);
    assert.doesNotMatch(JSON.stringify([commanded.history, shared]), /mm_test_|測試虹光|Test Prism/u);
    assert.deepEqual((await readActive(page)).userClassEntities, commanded.entities);
    // 重新開啟時沒有虛構包。補回後，資源、指揮次數及裝置擲骰紀錄均應與原本相同。
    await open(page, current);
    assert.deepEqual(await live(page), commanded.entities);
    assert.equal(await page.evaluate(() => TabletopMode.getUserClassEntities().every(entry => !entry.template)), true);
    await page.evaluate(pack => { window.privateBestiaryData = pack; }, pack);
    assert.deepEqual(await read(), commanded);
  } finally {
    await page.close();
  }
}

async function verifyCompanionRuntime(browser, current) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await open(page, current);
    const companions = OWNED.filter(entry => entry.kind === "companion");
    const featureId = companions[0].featureId;
    await page.evaluate(async ({ works, role, companions }) => {
      const librarySaved = await UserContent.replaceLibrary(works);
      if (!librarySaved.ok) throw new Error(JSON.stringify(librarySaved));
      applyStateObject({ ...role, class: works.classes[0].id, hp: "17", userClassEntities: companions });
      if (!await saveAllFields()) throw new Error("無法保存成長型夥伴");
    }, { works: ARCHIVE_WORKS, role: ROLE, companions });
    const readRuntime = () => page.evaluate(() => ({
      raw: TabletopMode.collectState().userClassEntities, hp: document.getElementById("hp").value,
      maximum: TabletopMode.getUserClassEntities().map(item => item.maximum)
    }));
    assert.deepEqual(await readRuntime(), { raw: companions, hp: "17", maximum: [34, 34] });
    await page.locator("#level").selectOption("8");
    assert.deepEqual(await readRuntime(), { raw: companions, hp: "17", maximum: [46, 46] });
    await page.locator("#level").selectOption("2");
    assert.deepEqual(await readRuntime(), { raw: companions, hp: "17", maximum: [28, 28] });

    const operations = await page.evaluate(async ({ first, second, featureId }) => {
      const get = uid => TabletopMode.getUserClassEntities().find(item => item.uid === uid);
      const target = get(first);
      const injured = await TabletopMode.commitClassEntityManagement(first, JSON.stringify(target), "hp", 6);
      const context = TabletopMode.getClassEntityContext(featureId, "command");
      const ids = [second];
      const preview = TabletopMode.getClassEntityCommand(context, ids, "e1");
      if (!preview.ok) throw new Error(JSON.stringify(preview));
      const commanded = await TabletopMode.commitClassEntityCommand(featureId, ids, "e1", preview.token);
      const exhausted = TabletopMode.getClassEntityCommand(TabletopMode.getClassEntityContext(featureId, "command"), ids, "e1");
      return { injured: injured.ok, commanded: commanded.ok, exhausted: exhausted.ok, attack: preview.attackBreakdown };
    }, { first: companions[0].uid, second: companions[1].uid, featureId });
    assert.deepEqual(operations, { injured: true, commanded: true, exhausted: false, attack: { base: 3, bonus: 2, total: 5 } });
    const expected = [{ ...companions[0], hp: 6 }, { ...companions[1], used: 3 }];
    assert.deepEqual(await readRuntime(), { raw: expected, hp: "17", maximum: [28, 28] });
    assert.deepEqual((await readActive(page)).userClassEntities, expected);
    await open(page, current);
    assert.deepEqual(await readRuntime(), { raw: expected, hp: "17", maximum: [28, 28] });

    const multiclass = await page.evaluate(() => {
      const saved = collectStateObject();
      applyStateObject({ ...saved, __multiclass: { enabled: true, classes: [{ classId: "fighter", level: 7 }] } });
      return TabletopMode.getUserClassEntities().map(item => ({
        maximum: item.maximum, armorClass: item.armorClass, attackBonus: item.attackBonus
      }));
    });
    assert.deepEqual(multiclass, Array(2).fill({ maximum: 28, armorClass: 17, attackBonus: 4 }),
      "growth HP uses the owning class level while armor and attack use total proficiency");
    assert.deepEqual(await readRuntime(), { raw: expected, hp: "17", maximum: [28, 28] });
  } finally {
    await page.close();
  }
}

async function verifyCollision(browser, current) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await open(page, current);
    const renamedClass = { ...CLASS, name: "銀羽工匠", shortName: { medium: "銀羽", narrow: "銀", pdf: "銀" } };
    const renamedTemplate = { ...CREATURE, name: "銀羽哨塔", ac: 14 };
    const incoming = { version: 2, classes: [renamedClass], creatures: [renamedTemplate] };
    const old = await page.evaluate(async ({ works, role, owned }) => {
      const wrote = await UserContent.replaceLibrary(works);
      if (!wrote.ok) throw new Error(JSON.stringify(wrote));
      applyStateObject({ ...role, userClassEntities: owned });
      if (!await saveAllFields()) throw new Error("舊角色儲存失敗");
      return collectStateObject().userClassEntities;
    }, { works: ARCHIVE_WORKS, role: ROLE, owned: OWNED });
    const merged = await page.evaluate(incoming => UserContent.mergeLibrary(incoming, { limits: "file" }), incoming);
    assert.equal(merged.ok, true);
    assert.deepEqual(await live(page), old, "merging works alone must not alter the current character");
    const creatureMove = merged.renamed.find(change => change.kind === "creatures" && change.sourceId === CREATURE.id);
    const classMove = merged.renamed.find(change => change.kind === "classes" && change.sourceId === CLASS.id);
    assert.notEqual(creatureMove.id, CREATURE.id);
    assert.notEqual(classMove.id, CLASS.id);

    const source = { ...ROLE, __saveVersion: 8, __userContent: incoming, userClassEntities: OWNED };
    const previousId = await page.evaluate(() => WorkspaceCharacters.getActive().id);
    await upload(page, source);
    await page.getByRole("button", { name: "合併並匯入", exact: true }).click();
    await page.waitForFunction(id => {
      const currentId = window.WorkspaceCharacters?.getActive()?.id;
      return currentId && currentId !== id;
    }, previousId);
    await ready(page);
    assert.deepEqual(await live(page), OWNED.map(entry => ({ ...entry, templateId: creatureMove.id,
      featureId: classMove.id + entry.featureId.slice(CLASS.id.length) })),
      "importing a role after separately merging its works still remaps the existing copies");
    const { library: works, roles } = await readWorkspace(page);
    assert.deepEqual(roles.find(role => role.id === previousId).state.userClassEntities, old);
    assert.equal(works.creatures.find(item => item.id === CREATURE.id).name, CREATURE.name);
    assert.equal(works.classes.find(item => item.id === CLASS.id).name, CLASS.name);
    assert.equal(works.creatures.find(item => item.id === creatureMove.id).name, renamedTemplate.name);
    assert.deepEqual(works.classes.find(item => item.id === classMove.id).features.map(feature => feature.deployable.creatureId),
      [creatureMove.id, creatureMove.id]);
  } finally {
    await page.close();
  }
}

async function main() {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const tempDir = fs.mkdtempSync(path.join(tempRoot, "twd20-entity-versions-"));
  let server;
  let browser;
  try {
    server = serveSites(buildOldSite(tempDir));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const origin = "http://127.0.0.1:" + server.address().port;
    const old = origin + "/legacy/index.html?analytics=owner";
    const current = origin + "/current/index.html?analytics=owner";
    await verifyDataAndImport(browser, current);
    await verifyLiveDeployment(browser, current);
    await verifyPrivateTemplate(browser, current);
    await verifyPrivateDeployment(browser, current);
    await verifyCompanionRuntime(browser, current);
    console.log("砲台與夥伴存檔：封閉形狀、360 筆上限、正式部署、分開扣用量與調整 HP、完整匯入及唯讀分享通過。");
    for (const locks of [false, true]) await verifyLegacyTab(browser, old, current, locks);
    console.log("砲台與夥伴存檔：真 v7 分頁有／無 Web Locks 均可寫自己的格，v8 原紀錄保持不變。");
    await verifyCollision(browser, current);
    console.log("砲台與夥伴存檔：撞號只改本次匯入的角色，原有作品保留。");
  } finally {
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    const resolved = fs.realpathSync(tempDir);
    if (path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith("twd20-entity-versions-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
