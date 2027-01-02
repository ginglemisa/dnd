"use strict";
const assert = require("node:assert/strict");
const { gotoWorkspaceSheet, openReference } = require("./regression-workspace");

async function verifyPlayerCreatures(page, reader, close, fits) {
  const dialog = page.locator(".reader-creatures");
  const category = name => dialog.getByRole("button", { name, exact: true });
  const input = dialog.locator("input[type=search]");
  const row = id => dialog.locator(`[data-reader-star="${id}"]`).locator("..").locator(".reader-title");
  const links = page.locator(".reader-creature-links");
  const data = await page.evaluate(() => {
    const rows = BestiaryCatalog.listPlayerCreatures();
    const byId = new Map(rows.map(row => [row.id, row.categories]));
    return {
      unique: byId.size === rows.length,
      swarm: rows.some(row => row.swarm),
      examples: ["owl", "skeleton", "riding_horse", "otherworldly_steed", "draconic_spirit", "owlbear", "mm_reader"]
        .map(id => byId.get(id) || []),
      extraFamiliar: rows.some(row => row.id === "crab" && row.categories.includes("familiar"))
    };
  });
  assert.deepEqual(data, { unique: true, swarm: false, extraFamiliar: true,
    examples: [["beast", "familiar"], ["familiar", "summon"], ["beast", "mount"], ["mount"], ["summon"], [], ["beast"]] });

  await reader.locator('[data-reader-group="playerCreature"]').click();
  await dialog.waitFor();
  await fits();
  await category("野獸").click();
  await input.fill("測試燈狼");
  assert.match(await row("monster:mm_reader").innerText(), /MM/);
  await input.fill("owlbear");
  assert.equal(await dialog.locator(".reader-title").count(), 0);
  await category("魔寵").click();
  await dialog.getByLabel("全部 CR").selectOption("0");
  for (const query of ["使魔", "Familiar", "魔寵"]) {
    await input.fill(query);
    assert.equal(await row("monster:owl").count(), 1);
    assert.equal(await row("monster:imp").count(), 0);
  }
  await dialog.locator('[data-reader-star="monster:owl"]').click();
  assert.equal(await page.evaluate(() => BestiaryViewer.readBookmarks().ids.includes("owl")), true);
  await dialog.getByLabel("全部 CR").selectOption("");
  await input.fill("imp");
  await row("monster:imp").click();
  assert.deepEqual(await links.locator("button").allTextContents(), ["鏈之魔契", "尋獲魔寵"]);
  await close();
  await category("坐騎").click();
  await input.fill("魅影駒");
  await row("monster:riding_horse").click();
  await links.getByRole("button", { name: "魅影駒" }).click();
  await page.locator('[data-variant="spell-readonly"]').waitFor();
  await close();
  await close();
  await input.fill("異界坐騎");
  await dialog.locator('[data-reader-star="summon:otherworldly_steed"]').click();
  await row("summon:otherworldly_steed").click();
  const article = page.locator(".reader-article").last();
  await article.getByLabel("施法環階").selectOption("4");
  assert.match(await article.locator(".bestiary-cast__stats").innerText(), /HP 45/);
  assert.equal(await article.locator("[data-bestiary-roll]").count(), 0);
  await fits();
  await close();
  assert.equal(await input.inputValue(), "異界坐騎");
  await category("其他召喚物").click();
  await input.fill("");
  assert.equal(await row("summon:draconic_spirit").count(), 1);
  await row("spell:giant-insect").click();
  await page.locator('[data-variant="spell-readonly"]').waitFor();
  await close();
  await close();
  await reader.getByRole("button", { name: "書籤", exact: true }).click();
  const marks = page.locator(".reader-browser");
  assert.equal(await marks.locator('[data-reader-star="monster:owl"]').count(), 1);
  await marks.locator(".reader-title").filter({ hasText: "異界坐騎" }).click();
  assert.equal(await article.getByLabel("施法環階").inputValue(), "", "每次查閱只試算當前卡片");
  await close();
  await close();
}

// 選角頁可以完全不建立角色。查閱前後只允許變動裝置書籤。
async function verifyReferenceReader(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const reader = page.locator(".reference-reader");
  const openReader = page.getByRole("button", { name: "資料查閱", exact: true });
  const backToRoles = page.getByRole("button", { name: "我的角色", exact: true });
  const input = reader.locator("input[type=search]");
  const list = page.locator(".reader-browser").last();
  const detail = page.locator(".reader-article").last();
  const openFirst = () => reader.locator(".reader-preview .reader-more").first().click();
  const close = async () => {
    const count = await page.locator(".app-dialog").count();
    assert.ok(count > 0);
    await page.keyboard.press("Escape");
    await page.waitForFunction(n => document.querySelectorAll(".app-dialog").length === n - 1, count);
  };
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll(".app-dialog__body, .reader-index, .reader-search, .reader-article")]
      .every(node => node.scrollWidth <= node.clientWidth + 1)), true, "查閱不能把頁面或對話框撐寬");
  const storage = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) =>
    !["dnd.referenceBookmarks.v1", BestiaryViewer.BOOKMARK_KEY].includes(key))));
  try {
    await page.goto(url);
    await openReader.waitFor();
    await page.evaluate(() => document.querySelector("#legal-close-btn")?.click());
    assert.equal(await page.evaluate(() => window.ReferenceBook), undefined);
    const before = await storage();
    const bookScript = "**/reference-book.generated.js*";
    const interrupt = route => route.abort();
    await page.route(bookScript, interrupt);
    await openReader.click();
    const retry = reader.getByRole("button", { name: "重新載入" });
    await retry.waitFor();
    assert.equal(await backToRoles.isVisible(), true);
    await page.unroute(bookScript, interrupt);
    // 查閱在開啟時建立索引。用 SRD 狼加上虛構特性，讓公開建置也能驗證 MM。
    const lanternIntro = "燈狼照亮夜路。\n棲地　測試幽谷、測試平原\n寶藏　測試月石";
    const originalBestiary = await page.evaluateHandle(intro => {
      const { privateBestiaryData, privateBestiaryDescriptions } = window;
      const meta = { id: "mm_reader", name: "測試燈狼", nameEn: "Reader Lantern Wolf" };
      window.privateBestiaryData = {
        rows: [{ ...BestiaryCatalog.getRow("wolf"), ...meta }],
        creatures: { mm_reader: { ...BestiaryCatalog.get("wolf"), ...meta, self: meta.name, source: "mm", ac: 17,
          traits: [{ id: "lantern", name: "燈火", text: "{self}能施放{spell:fireball}。" }] } }
      };
      window.privateBestiaryDescriptions = { owlbear: "測試梟熊介紹", mm_reader: intro };
      return { privateBestiaryData, privateBestiaryDescriptions };
    }, lanternIntro);
    await retry.click();
    await input.waitFor();
    assert.equal(await page.locator(".workspace-home__actions").isVisible(), false);
    assert.equal(await reader.locator(".reader-index").count(), 4);
    const directory = reader.locator(".reader-index");
    assert.deepEqual(await directory.nth(1).locator("button").allTextContents(),
      ["法術", "裝備", "魔法物品", "野獸與召喚物", "神祇簡介", "冒險者聯盟"]);
    assert.deepEqual(await directory.nth(2).locator("button").allTextContents(),
      ["角色創建", "遊戲玩法", "動作", "技能", "裝備規則", "施法規則", "狀態與危害", "規則速查"]);
    assert.deepEqual(await directory.nth(3).locator("button").allTextContents(),
      ["旅行與環境", "陷阱與毒藥", "詛咒與疾病", "恐懼與壓力", "戰鬥遭遇", "怪物資料", "魔法物品規則"]);
    await verifyPlayerCreatures(page, reader, close, fits);
    const counts = await page.evaluate(() => {
      const total = {};
      for (const row of ReferenceBook) total[row.chapter] = (total[row.chapter] || 0) + 1;
      return total;
    });
    assert.deepEqual(counts, { glossary: 156, toolbox: 9, play: 9, creation: 6, casting: 11,
      monsters: 1, magic: 14, origins: 2, feats: 1, gear: 14 });
    assert.equal(await reader.locator('[data-reader-group="monsters"]').count(), 0);
    await reader.locator('[data-reader-group="monster"]').click();
    const viewer = page.locator('[data-variant="bestiary-viewer"]');
    const guide = viewer.getByRole("button", { name: "怪物通則", exact: true });
    const monsterSearch = viewer.locator(".bestiary-viewer__search");
    await monsterSearch.fill("owlbear");
    await guide.click();
    const jump = detail.getByLabel("跳至小節");
    assert.equal(await detail.locator("h3").first().innerText(), "數據塊概覽");
    const stack = await page.locator(".app-dialog").evaluateAll(nodes => nodes.map(node => Number(getComputedStyle(node).zIndex)));
    assert.ok(stack[1] >= stack[0], "通則必須顯示在怪物清單上方");
    await jump.selectOption({ label: "生命值" });
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "生命值");
    await detail.locator("[data-spell-version=srd]").click();
    await detail.locator(".spell-version__srd-body:visible").waitFor();
    assert.match(await detail.innerText(), /數據塊的各個部分/);
    await detail.locator("[data-spell-version=en]").click();
    await detail.locator("[lang=en] .spell-version__srd-body").waitFor();
    assert.match(await detail.innerText(), /Stat Block Overview[\s\S]+Parts of a Stat Block[\s\S]+Limited Usage/);
    await fits();
    await close();
    assert.ok(await guide.evaluate(node => node === document.activeElement));
    assert.equal(await monsterSearch.inputValue(), "owlbear");
    await monsterSearch.fill("");
    await close();
    await fits();
    await input.fill("Extreme Cold");
    assert.match(await reader.locator(".reader-name").first().innerText(), /酷寒/);
    await openFirst();
    await page.waitForFunction(() => document.querySelector(".reader-article")?.closest(".app-dialog__body").scrollTop > 0);
    await fits();
    await close();
    await input.fill("Stunned");
    assert.match(await reader.locator(".reader-name").first().innerText(), /震懾/);
    await openFirst();
    await detail.locator("[data-spell-version=srd]").click();
    const full = detail.locator(".spell-version__srd-body:visible");
    await full.waitFor();
    assert.match(await full.innerText(), /力量與敏捷豁免自動失敗/);
    assert.doesNotMatch(await full.innerText(), /速度/);
    await detail.locator("[data-spell-version=en]").click();
    await page.waitForFunction(() => document.querySelector(".reader-article [lang=en] .spell-version__srd-body"));
    assert.match(await full.innerText(), /Incapacitated/);
    await detail.locator(".reader-links button").first().click();
    await page.waitForFunction(() => document.querySelectorAll(".reader-article").length === 2);
    await fits();
    await close();
    assert.equal(await detail.locator("[data-spell-version=en]").getAttribute("aria-pressed"), "true");
    await close();
    assert.equal(await input.inputValue(), "Stunned");

    await input.fill("火球");
    assert.equal(await reader.locator(".reader-result .reader-star").first().getAttribute("data-reader-star"), "spell:fireball");
    assert.match(await reader.locator(".reader-preview").first().innerText(), /8d6/i);
    await reader.locator(".reader-title").first().click();
    assert.equal(await reader.locator(".reader-preview").first().isVisible(), false);
    await reader.locator(".reader-title").first().click();
    await reader.locator(".reader-star").first().click();
    await openFirst();
    await page.locator('[data-variant="spell-readonly"]').waitFor();
    await close();
    await reader.locator(".reader-tool").filter({ hasText: "書籤" }).click();
    assert.match(await list.innerText(), /火球術/);
    await close();
    await input.fill("法師三環");
    assert.match(await reader.locator(".reader-meta").first().innerText(), /三環.*法師/);
    await input.fill("owlbear");
    await reader.locator(".reader-star").first().click();
    assert.equal(await page.evaluate(() => BestiaryViewer.readBookmarks().ids.includes("owlbear")), true);
    await openFirst();
    assert.equal(await page.locator('[data-variant="bestiary-card"] .bestiary-card__intro').textContent(), "測試梟熊介紹");
    await fits();
    assert.equal(await page.locator(".app-dialog [data-bestiary-roll]").count(), 0);
    await close();

    const lanternQueries = ["測試幽谷", "測試平原", "測試月石", "Reader Lantern Wolf"];
    for (const query of lanternQueries) {
      await input.fill(query);
      assert.match(await reader.locator(".reader-name").first().innerText(), /測試燈狼/, query);
    }
    assert.match(await reader.locator(".reader-meta").first().innerText(), /MM/);
    const preview = await reader.locator(".reader-preview p").first().innerText();
    assert.match(preview, /AC 17.*燈火.*火球術/);
    assert.match(preview, /棲地 測試幽谷、測試平原｜寶藏 測試月石/);
    await fits();
    await reader.locator('[data-reader-star="monster:mm_reader"]').click();
    assert.equal(await page.evaluate(() => BestiaryViewer.readBookmarks().ids.includes("mm_reader")), true);
    await reader.locator(".reader-tool").filter({ hasText: "書籤" }).click();
    await list.locator(".reader-title").filter({ hasText: "測試燈狼" }).click();
    const card = page.locator('[data-variant="bestiary-card"]');
    assert.equal(await card.locator(".bestiary-card__intro").innerText(), lanternIntro);
    assert.match(await card.locator(".bestiary-card__source").innerText(), /MM/);
    assert.equal(await card.locator("[data-bestiary-roll], .app-dialog__actions button").count(), 0);
    await card.locator('[data-bestiary-spell="fireball"]').click();
    const spell = page.locator('[data-variant="spell-readonly"]');
    assert.match(await spell.locator(".spell-readonly-name").innerText(), /火球術/);
    assert.deepEqual(await spell.locator(".app-dialog__actions button").allTextContents(), ["關閉"]);
    await fits();
    await close();
    await close();
    await close();

    await reader.locator(".reader-clear").click();
    await reader.locator('[data-reader-group="spell"]').click();
    await page.locator("#spell-browse-name").selectOption("fireball");
    assert.match(await page.locator(".spell-browser-detail").innerText(), /8d6/i);
    assert.equal(await page.locator(".spell-browser-detail .reader-star").getAttribute("aria-pressed"), "true");
    await close();
    await reader.locator('[data-reader-group="skill"]').click();
    assert.equal(await list.locator(".reader-title").count(), 18);
    await list.locator("input").fill("Survival");
    await list.locator(".reader-title").first().click();
    assert.match(await detail.innerText(), /追蹤/);
    await close();
    await close();
    await reader.locator('[data-reader-group="equipment"]').click();
    await list.locator("input").fill("Longsword");
    await list.locator(".reader-title").first().click();
    await page.locator('[data-variant="equipment-detail"]').waitFor();
    await close();
    await close();
    await reader.locator('[data-reader-group="class"]').click();
    await list.locator(".reader-title").first().click();
    await page.locator('[data-variant="character-features"]').waitFor();
    const layers = await page.locator(".app-dialog").evaluateAll(nodes => nodes.map(node => Number(getComputedStyle(node).zIndex)));
    assert.ok(layers[1] >= layers[0], "角色能力不可被底層分類清單蓋住");
    await page.locator("#character-features-tab-race").click();
    assert.equal(await page.locator("#character-features-tab-race").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator(".app-dialog [data-class-view-action]:visible").count(), 0);
    await close();
    await list.waitFor();
    await close();

    await input.fill("Grappler");
    assert.match(await reader.locator(".reader-name").first().innerText(), /擒抱者/);
    await openFirst();
    const feat = page.locator('[data-variant="feat-detail"]');
    await feat.waitFor();
    assert.equal(await feat.locator("#skillPopup").count(), 1);
    await close();
    // 警覺在各內容包都有狀態提示。從專長開啟時，提示和關閉鈕都須位在目前的對話框內。
    await input.fill("警覺");
    await openFirst();
    await feat.locator("button.condition-tip").first().click();
    await page.locator('[data-variant="feat-detail"] #skillPopup').waitFor();
    await page.locator("#skillPopup .close").click();
    await close();
    await reader.locator(".reader-clear").click();

    for (const width of [360, 414, 720, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await fits();
    }
    await reader.locator('[data-reader-group="glossary"]').click();
    await list.locator("input").fill("Damage Types");
    await list.locator(".reader-title").first().click();
    await detail.locator("table").first().waitFor();
    await fits();
    await close();
    await close();
    await reader.locator(".reader-tool").filter({ hasText: "章節" }).click();
    await page.locator(".reader-contents").getByText("裝備規則", { exact: true }).click();
    await list.locator("input").fill("Food, Drink, and Lodging");
    await list.locator(".reader-title").first().click();
    await detail.locator("[data-spell-version=en]").click();
    const table = detail.locator("[lang=en] table");
    await table.waitFor();
    const costs = await table.locator("tr").evaluateAll(rows => rows.map(row => Array.from(row.cells, cell => cell.textContent)));
    assert.ok(costs.some(row => row[0] === "Comfortable" && row[1] === "8 SP"));
    assert.ok(costs.some(row => row[2] === "Comfortable" && row[3] === "2 SP"));
    await fits();
    await close();
    await close();
    await close();
    const back = await backToRoles.boundingBox();
    await backToRoles.press("Enter");
    assert.equal(await reader.count(), 0);
    assert.equal(await openReader.evaluate(node => node === document.activeElement), true);
    const entry = await openReader.boundingBox();
    assert(Math.abs(back.x - entry.x) <= 1 && back.height >= 44, "切換頁面時入口保持原位與觸控高度");
    assert.deepEqual(await page.evaluate(() => WorkspaceCharacters.list()), []);
    assert.deepEqual(await storage(), before);

    await originalBestiary.evaluate(data => { Object.assign(window, data); });
    await originalBestiary.dispose();
    // 以虛構私人章節核對同鍵替換、缺項回退和原本的裝置書籤。
    await page.evaluate(() => {
      window.previousReaderPack = window.privateReferenceBook;
      window.privateReferenceBook = [{
        key: "toolbox:traps", group: "private-example", title: "橋梁", source: "測試版",
        name: "木橋陷阱", nameEn: "Bridge Trap", site: '<h3>橋面</h3><p>木板鬆動。<a href="#toolbox:poison">毒藥</a></p>',
        en: "<h3>Deck</h3><p>Loose planks.</p>", sections: [["橋面", "Deck"]]
      }, {
        key: "play:bridge", group: "play", chapter: "play", directory: "player", before: "play:proficiency",
        title: "玩法補充", source: "測試版", name: "過橋", nameEn: "Crossing",
        site: '<p><a href="#monster:missing_test">未附生物</a></p>', en: "<p>Crossing</p>"
      }, {
        key: "play:proficiency", group: "play", chapter: "play", directory: "player", title: "玩法補充",
        source: "測試版", name: "熟練範例", nameEn: "Proficiency Examples", site: "<p>範例</p>", en: "<p>Example</p>"
      }];
      window.privateReferenceBook.push({
        key: "private-old:list", group: "private-old", directory: "bookmarks", title: "舊索引",
        name: "過橋索引", nameEn: "Former Index", source: "測試版", site: "<p>木橋</p>", en: "<p>Bridge</p>"
      });
      localStorage.setItem("dnd.referenceBookmarks.v1", JSON.stringify({ version: 1, ids: [
        "toolbox:traps", "monsters:stat-block-overview", "monsters:parts-of-a-stat-block", "private-old:list"
      ] }));
    });
    await openReader.click();
    await reader.locator('[data-reader-group="private-example"]').waitFor();
    assert.equal(await directory.nth(3).locator('[data-reader-group="monster"]').count(), 1);
    assert.equal(await directory.nth(1).locator('[data-reader-group="playerCreature"]').count(), 1);
    assert.equal(await reader.locator('[data-reader-group="private-old"]').count(), 0);
    await input.fill("Former Index");
    assert.equal(await reader.locator(".reader-result").count(), 0);
    await input.fill("");
    assert.equal(await reader.locator('[data-reader-group="trap"]').count(), 1, "保留未替換的毒藥");
    assert.equal(await reader.locator(".reader-index").count(), 4);
    await reader.locator('[data-reader-group="background"]').click();
    assert.deepEqual(await list.locator(".reader-star").evaluateAll(nodes => nodes.slice(0, 2).map(n => n.dataset.readerStar.split(":")[0])),
      ["toolbox", "background"], "創建背景排在各背景之前");
    await list.locator(".reader-title").first().click();
    assert.equal(await detail.locator(".reader-star").getAttribute("data-reader-star"), "toolbox:creating-a-background");
    await close();
    await close();
    const rules = reader.locator(".reader-group").filter({ hasText: "遊戲規則" }).locator("+ .reader-index");
    assert.equal(await rules.locator('[data-reader-group="play"]').innerText(), "玩法補充");
    assert.equal(await rules.locator('[data-reader-group="action"]').count(), 0);
    for (const group of ["skill", "condition"]) {
      assert.equal(await rules.locator(`[data-reader-group="${group}"]`).count(), 1, "缺少對應段落時速查留在目錄");
    }
    const play = reader.locator('[data-reader-group="play"]');
    assert.equal(await play.count(), 1);
    await play.click();
    const order = await list.locator(".reader-star").evaluateAll(nodes => nodes.map(n => n.dataset.readerStar));
    assert.equal(order.length, counts.play + 1);
    assert.deepEqual(order.slice(3, 5), ["play:bridge", "play:proficiency"]);
    await list.locator(".reader-title").filter({ hasText: "過橋" }).click();
    assert.equal(await detail.locator("a").count(), 0);
    assert.match(await detail.innerText(), /未附生物/);
    await close();
    await list.locator('[data-reader-star="play:actions"]').locator("..").locator(".reader-title").click();
    const quick = detail.locator(".reader-browser");
    await quick.locator('input[type="search"]').fill("Dash");
    await quick.locator('[data-reader-star="glossary:dash"]').locator("..").locator(".reader-title").click();
    assert.equal(await detail.locator(".reader-star").first().getAttribute("data-reader-star"), "glossary:dash");
    await close();
    await detail.getByRole("button", { name: "查看動作摘要表" }).click();
    assert.equal(await quick.isVisible(), false);
    assert.equal(await detail.locator("table:visible tbody tr").count(), 12);
    await detail.getByRole("button", { name: "返回動作速查" }).click();
    assert.equal(await quick.locator("input").inputValue(), "Dash");
    await fits();
    await close();
    await close();
    await reader.locator(".reader-tool").filter({ hasText: "書籤" }).click();
    assert.equal(await list.locator('[data-reader-star^="monsters:"]').count(), 1);
    await list.locator(".reader-title").filter({ hasText: "怪物通則" }).click();
    assert.equal(await detail.locator("h3").first().innerText(), "數據塊概覽");
    await close();
    await list.locator(".reader-title").filter({ hasText: "過橋索引" }).click();
    assert.match(await detail.innerText(), /木橋/);
    await close();
    await list.locator(".reader-title").filter({ hasText: "木橋陷阱" }).click();
    assert.equal(await detail.locator('[data-spell-version="site"]').innerText(), "測試版");
    await detail.locator('a[href="#toolbox:poison"]').click();
    await page.waitForFunction(() => document.querySelectorAll(".reader-article").length === 2);
    assert.equal(await detail.locator(".reader-star").getAttribute("data-reader-star"), "toolbox:poison");
    await close();
    await detail.locator('[data-spell-version="en"]').click();
    assert.match(await detail.innerText(), /Loose planks/);
    assert.doesNotMatch(await detail.innerText(), /SRD 5\.2\.1/);
    assert.equal(await detail.locator(".reader-select option").last().innerText(), "Deck");
    await close();
    await close();
    await backToRoles.click();
    await page.evaluate(() => {
      window.privateReferenceBook = window.previousReaderPack;
      delete window.previousReaderPack;
    });

    const corrupt = '{"version":2,"ids":["future"]}';
    await page.evaluate(value => localStorage.setItem("dnd.referenceBookmarks.v1", value), corrupt);
    await openReader.click();
    for (const query of lanternQueries) {
      await input.fill(query);
      assert.equal(await reader.locator(".reader-result").count(), 0, `移除測試包後重開查閱不可沿用「${query}」的舊索引`);
    }
    assert.equal(await page.evaluate(() => BestiaryViewer.readBookmarks().ids.includes("mm_reader")), true, "暫缺的怪物仍保留書籤");
    await input.fill("Fireball");
    await reader.locator(".reader-star").first().click();
    assert.equal(await page.evaluate(() => localStorage.getItem("dnd.referenceBookmarks.v1")), corrupt);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  console.log("資料查閱：免創角、分類、摘要、書籤、MM 唯讀查閱、三版切換、巢狀視窗與窄螢幕通過。");
}

// 角色卡、跑團與分享頁的查閱視窗：蓋在目前畫面上，只供閱讀，關閉後角色與畫面都不變。
async function verifyReferenceWindow(browser, url) {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const reader = page.locator('.app-dialog[data-variant="reference-reader"]');
  const input = reader.locator("input[type=search]");
  const features = page.locator("#character-features-modal");
  const close = async () => {
    const count = await page.locator(".app-dialog").count();
    await page.keyboard.press("Escape");
    await page.waitForFunction(n => document.querySelectorAll(".app-dialog").length === n - 1, count);
  };
  const find = async query => {
    await input.fill(query);
    await reader.locator(".reader-preview .reader-more").first().click();
  };
  const controls = () => features.locator("input:visible, select:visible, [data-class-view-action]:visible").count();
  const character = () => page.evaluate(() => collectStateObject());
  const ownTabs = async () => {
    await page.evaluate(() => { TabletopMode.setMode("sheet"); openCharacterFeatures("class"); });
    await features.waitFor();
    const tabs = await features.locator('[role="tab"]:visible').allTextContents();
    const checked = await page.evaluate(() => document.querySelectorAll("#eldritch-invocations-output input:checked").length);
    await close();
    return [tabs, checked];
  };
  try {
    await gotoWorkspaceSheet(page, url);
    await page.evaluate(async () => {
      applyStateObject({ class: "warlock", level: "5", race: "elf", background: "sage", str: "10", dex: "14", con: "14", int: "10", wis: "12", cha: "18" });
      openCharacterFeatures("invocations");
    });
    await features.locator("#eldritch-invocations-output input:not(:disabled)").first().check();
    await close();
    const before = await character();
    const tabs = await ownTabs();
    assert.ok(tabs[0].length > 4 && tabs[1] === 1, "契術師自己有魔祈頁籤與一項勾選");

    for (const mode of ["sheet", "tabletop"]) {
      await page.evaluate(mode => TabletopMode.setMode(mode), mode);
      await openReference(page);
      assert.equal(await reader.getByRole("heading", { level: 2, name: "資料查閱", exact: true }).count(), 1);
      assert.deepEqual(await reader.locator(".app-dialog__header .reader-tool").allTextContents(), ["章節", "書籤"]);
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), "BUTTON", "開啟時不聚焦搜尋欄，手機不會跳出鍵盤");
      assert.equal(await reader.locator(".app-dialog__body").evaluate(body => body.scrollWidth <= body.clientWidth + 1), true);

      await reader.locator('[data-reader-group="playerCreature"]').click();
      const creatures = page.locator(".reader-creatures");
      await creatures.getByRole("button", { name: "坐騎", exact: true }).click();
      await creatures.locator(".reader-title").filter({ hasText: "異界坐騎" }).click();
      const summon = page.locator(".reader-article").last();
      await summon.getByLabel("施法環階").selectOption("4");
      assert.equal(await summon.getByText("套用目前角色").count(), 0);
      assert.equal(await summon.locator("[data-bestiary-roll]").count(), 0);
      await close();
      await close();

      // 角色自己的職業也只看文字，只留四個主要頁籤。文中的法術開唯讀法術書，不詢問準備。
      await reader.locator('[data-reader-group="class"]').click();
      await page.locator(".reader-browser").last().locator(".reader-title", { hasText: "契術師" }).first().click();
      await features.waitFor();
      assert.deepEqual([await controls(), await features.locator('[role="tab"]:visible').count()], [0, 4], mode + " 的職業頁只供閱讀");
      const spell = features.locator(".spell-highlight-action:visible").first();
      if (await spell.count()) {
        await spell.click();
        const book = page.locator('[data-variant="spell-readonly"]');
        await book.waitFor();
        assert.deepEqual(await book.locator(".app-dialog__actions button").allTextContents(), ["關閉"]);
        await close();
      }
      await features.locator("#character-features-tab-race").click();
      assert.equal(await controls(), 0);
      await close();
      await close();
      // 超魔與魔祈在角色卡是勾選清單，查閱改用單篇說明。
      await find("強效法術");
      assert.match(await page.locator(".reader-article").last().innerText(), /術法點/u);
      await close();
      await find("塔洛斯");
      const deity = page.locator('[data-variant="deities"]');
      await deity.locator(".deity-item.is-target").waitFor();
      assert.equal(await deity.locator(".app-dialog__header h2").innerText(), "被遺忘國度神祇簡介");
      assert.match(await page.evaluate(() => document.activeElement?.textContent), /塔洛斯/u, "直接跳到搜尋的神祇");
      await close();
      await find("聯盟");
      await page.locator('[data-variant="al-rules"]').waitFor();
      await close();
      await input.fill("");
      await close();
      assert.equal(await reader.count(), 0);
      assert.deepEqual(await page.evaluate(() => [document.activeElement?.id, TabletopMode.getMode(), document.body.classList.contains("reader-dialog-open")]),
        ["utility-menu-toggle", mode, false], "關閉後回到原本的畫面");
      assert.deepEqual(await character(), before, mode + " 查閱後角色不變");
    }
    assert.deepEqual(await ownTabs(), tabs, "角色自己的頁籤與勾選照舊");

    // 兼職角色自己的職業頁籤列只出現在角色能力，查閱時不列。
    await page.evaluate(state => applyStateObject({ ...state, __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level: 2 }] } }), before);
    const classTabs = features.locator("[data-class-tab]:visible");
    await page.evaluate(() => openCharacterFeatures("class"));
    await features.waitFor();
    assert.equal(await classTabs.count(), 2, "角色能力照常列出兩個職業");
    await close();
    await openReference(page, "class");
    await page.locator(".reader-browser").last().locator(".reader-title", { hasText: "契術師" }).first().click();
    await features.getByRole("tab", { name: "特性", exact: true }).click();
    assert.deepEqual([await classTabs.count(), await features.locator('[role="tab"]:visible').count()], [0, 4]);
    for (let left = 3; left > 0; left--) await close();
    await page.evaluate(state => applyStateObject(state), before);

    // 分享頁也能查閱，不讀寫觀看者的角色。
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    await page.goto("about:blank");
    await page.goto(url + hash);
    await page.waitForFunction(() => window.SHARE_MODE === true && document.getElementById("auto-calculate-key-stats-toggle")?.dataset.shareLocked === "true");
    const shared = await character();
    await page.evaluate(() => {
      const meta = { id: "mm_share_test", name: "私人測試狼" };
      window.privateBestiaryData = {
        rows: [{ ...BestiaryCatalog.getRow("wolf"), ...meta }],
        creatures: { mm_share_test: { ...BestiaryCatalog.get("wolf"), ...meta, source: "mm" } }
      };
    });
    await openReference(page, "playerCreature");
    const creatures = page.locator(".reader-creatures");
    await creatures.locator("input").fill("私人測試狼");
    assert.equal(await creatures.locator(".reader-title").count(), 0);
    await creatures.locator("input").fill("貓頭鷹");
    assert.equal(await creatures.locator('[data-reader-star="monster:owl"]').count(), 1);
    await close();
    await openReference(page, "race");
    await page.locator(".reader-browser").last().locator(".reader-title").first().click();
    await features.waitFor();
    assert.equal(await controls(), 0);
    await close();
    await close();
    await close();
    assert.deepEqual(await character(), shared, "分享頁查閱後角色不變");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  console.log("資料查閱視窗：角色卡、跑團與分享頁只供閱讀，角色、頁籤、勾選、模式與焦點照舊。");
}

module.exports = { verifyReferenceReader, verifyReferenceWindow };
