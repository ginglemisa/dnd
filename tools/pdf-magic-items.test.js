"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");
require("./regression-legal-notice");
const { gotoWorkspaceSheet, disableClassPrompts, clickMenuEntry } = require("./regression-workspace");
const { serve } = require("./performance/server");
const { privateAssetsSkipped, missingPrivateAssets, MISSING_HELP } = require("./copy-private-assets");
const { PDFLib, readPrimary, createPdfExporter } = require("./pdf-export-fixture");

async function openSheet(t, { preload = true } = {}) {
  const site = await serve();
  t.after(() => site.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, site.url);
  if (preload) await page.evaluate(() => ensurePdfExportReady());
  return page;
}

async function openFormatStep(page, state, name = "") {
  const modal = page.locator(".pdf-export-flow-modal");
  await page.evaluate(state => { window.modalDone = showPdfExportModal(state, [], null); }, state);
  await modal.getByRole("button", { name: "繼續" }).click();
  await modal.getByRole("button", { name: /橫式角色卡/u }).click();
  if (name) await modal.locator("#pdf-export-character-name").fill(name);
  await modal.getByRole("button", { name: "下一步" }).click();
  return modal;
}

// 只暫停第一次請求。以實際網路事件控制順序，不依賴計時或預先載入匯出程式。
async function holdScript(page, pattern) {
  const gate = Promise.withResolvers();
  const requested = page.waitForRequest(pattern);
  await page.route(pattern, async route => await gate.promise ? route.continue() : route.abort(), { times: 1 });
  return { requested, finish: gate.resolve };
}

test("首次開啟 PDF 要先判斷物品選項，繪圖程式還在載入時即可勾選並匯出", async t => {
  const page = await openSheet(t, { preload: false });
  const map = await holdScript(page, "**/pdf-field-map.js*");
  const exporter = await holdScript(page, "**/pdf-export.js*");
  await page.route("**/5e_char_sheet.pdf", route => route.fulfill({ path: join(__dirname, "../5e_char_sheet.pdf") }));
  let descriptions = 0;
  page.on("request", req => { if (req.url().includes("/magic-item-text.generated.js")) descriptions++; });
  const state = { mainHand: "長劍+1" };
  const modal = await openFormatStep(page, state, "長".repeat(90));
  const box = modal.getByRole("checkbox", { name: "附上魔法物品詳情" });
  const compact = modal.getByRole("button", { name: /美觀易讀版/u });
  await map.requested;
  assert.equal(await modal.locator(".pdf-export-format-option:disabled").count(), 2);
  assert.equal(await box.count(), 0);
  await compact.evaluate(button => button.click());
  map.finish(true);
  await exporter.requested;
  await box.waitFor({ timeout: 5000 });
  assert.equal(await modal.locator(".pdf-export-format-option:enabled").count(), 2);
  assert.equal(await box.isChecked(), false);
  await box.check();
  await compact.click();
  exporter.finish(true);
  await modal.getByRole("button", { name: "返回修改名稱" }).click();
  await modal.locator("#pdf-export-character-name").fill("星光");
  await modal.getByRole("button", { name: "下一步" }).click();
  assert.equal(await box.isChecked(), true, "返回修改名稱仍保留這次的勾選");
  assert.equal(descriptions, 0);
  const download = page.waitForEvent("download");
  await compact.click();
  await download;
  const result = await page.evaluate(() => modalDone);
  assert.equal(result.includeMagicItems, true);
  assert.equal(result.outputMode, "compact");
  assert.equal(descriptions, 1);
  await openFormatStep(page, state);
  assert.equal(await box.isChecked(), false, "另一次匯出不沿用之前的勾選");
  await page.keyboard.press("Escape");
});

test("PDF 欄位對照載入時可取消，重開後失敗可重試，無魔法物品也能匯出", async t => {
  const page = await openSheet(t, { preload: false });
  const map = await holdScript(page, "**/pdf-field-map.js*");
  await page.route("**/5e_char_sheet.pdf", route => route.fulfill({ path: join(__dirname, "../5e_char_sheet.pdf") }));
  const modal = await openFormatStep(page, { mainHand: "長劍+1" });
  await map.requested;
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => modalDone), null);
  await openFormatStep(page, { mainHand: "長劍" });
  map.finish(false);
  const retry = modal.getByRole("button", { name: "重新載入選項" });
  await retry.waitFor();
  assert.equal(await modal.locator(".pdf-export-format-option:disabled").count(), 2);
  await retry.click();
  await modal.locator(".pdf-export-format-option:enabled").first().waitFor();
  assert.equal(await modal.getByRole("checkbox").count(), 0);
  const download = page.waitForEvent("download");
  await modal.getByRole("button", { name: /可編輯表單版/u }).click();
  await download;
  const result = await page.evaluate(() => modalDone);
  assert.equal(result.includeMagicItems, false);
  assert.equal(result.outputMode, "editable");
});

test("匯出選單用點擊當下的裝備位置區分同名魔杖，存檔與分享不加欄位", async t => {
  const page = await openSheet(t);
  await page.route("**/5e_char_sheet.pdf", route => route.fulfill({ path: join(__dirname, "../5e_char_sheet.pdf") }));
  const before = await page.evaluate(async () => {
    applyStateObject({ class: "fighter", level: "1", mainHand: "魔法飛彈魔杖", __inventory: { version: 1,
      items: [0, 3].map((charges, i) => ({ uid: i ? "second" : "first", quantity: 1,
        magic: { id: "wand-of-magic-missiles" }, charges: { charges } })) } });
    InventoryUI.syncEquippedSlots({ prefer: "second", slot: "mainHand" });
    const saved = collectStateObject({ includeDerivedSpellRows: true });
    return {
      held: Inventory.entries().find(entry => entry.slot === "mainHand")?.uid,
      saved: saved.__inventory, share: collectShareState().__inventory,
      legacy: await PDF_FIELD_MAP.buildMagicItemDetails(saved)
    };
  });
  assert.equal(before.held, "second");
  assert.ok(!before.saved.equipped && before.saved.items.every(item => !item.slot));
  assert.equal(before.legacy.length, 2);
  for (const item of before.legacy) assert.match(item.text, /主手有同名物品，裝備狀態待確認/u);

  await clickMenuEntry(page, "#export-pdf-btn");
  const modal = page.locator(".pdf-export-flow-modal");
  await modal.getByRole("button", { name: "繼續" }).click();
  await modal.getByRole("button", { name: /橫式角色卡/u }).click();
  await modal.getByRole("button", { name: "下一步" }).click();
  await modal.getByRole("checkbox", { name: "附上魔法物品詳情" }).check();
  // 模擬後續角色狀態已變更，不能在真正製作 PDF 時才讀裝備位置。
  assert.equal(await page.evaluate(() => {
    InventoryUI.syncEquippedSlots({ prefer: "first", slot: "mainHand" });
    return Inventory.entries().find(entry => entry.slot === "mainHand")?.uid;
  }), "first");
  const download = page.waitForEvent("download");
  await modal.getByRole("button", { name: /可編輯表單版/u }).click();
  const doc = await PDFLib.PDFDocument.load(readFileSync(await (await download).path()));
  const texts = doc.getForm().getFields().filter(field => /^magic-item-\d+-text$/.test(field.getName())).map(field => field.getText());
  assert.equal(texts.length, 2);
  assert.match(texts[0], /未裝備\n充能 0\/7/u);
  assert.match(texts[1], /已裝備（主手）\n充能 3\/7/u);
  assert.deepEqual(await page.evaluate(() => [collectStateObject().__inventory, collectShareState().__inventory]),
    [before.saved, before.share]);
});

test("只從實際物品和裝備取詳情，同名不同狀態分列，房規文字不解析成 HTML", async t => {
  const page = await openSheet(t);
  const result = await page.evaluate(async () => {
    const user = { id: "user-item-pdfowl01", kind: "wondrous", name: "夜梟護符", rarity: "uncommon", use: "worn",
      text: "護符<img src=x onerror=alert(1)>。", grants: { darkvision: 60 }, actionSeq: 2,
      pool: { label: "珠子", max: 5, recover: "dawn", amount: "1d4 + 1" },
      spells: [{ n: 1, spell: "magic-missile", cost: 1, maxCost: 3, saveDc: 15, attackBonus: 7 }],
      uses: [{ n: 2, name: "閃爍", type: "bonus", cost: 0, text: "護符亮起星光。" }] };
    const merged = await UserContent.mergeLibrary({ version: 1, items: [user] });
    if (!merged.ok) throw new Error(JSON.stringify(merged));
    const wand = { quantity: 1, magic: { id: "wand-of-magic-missiles" } };
    const state = { mainHand: "魔法飛彈魔杖", offHand: "長劍+2", "gear-notes": "飛翼之靴",
      __inventory: { version: 1, equipped: { mainHand: "second" }, items: [
        { uid: "bag", itemId: "背包", quantity: 1 },
        { uid: "first", ...wand, charges: { charges: 0 } },
        { uid: "second", ...wand, charges: { charges: 3 } },
        { uid: "ring", quantity: 1, in: "bag", magic: { id: "ring-of-protection" } },
        { uid: "worn", quantity: 1, magic: { id: "ring-of-protection" }, worn: true, attuned: true },
        { uid: "drink", itemId: "治療藥水", quantity: 2 }, { uid: "also", itemId: "治療藥水", quantity: 3 },
        { uid: "owl", magic: { id: user.id }, quantity: 1, charges: { charges: 2 } },
        { uid: "missing", quantity: 1, magic: { id: "user-item-unknown1" } },
        { uid: "free", name: "防護斗篷", quantity: 1 }
      ] } };
    const before = JSON.stringify(state);
    const items = await PDF_FIELD_MAP.buildMagicItemDetails(state);
    const shield = { offHandAsMain: true, main2Shield: true, main2ShieldItem: "盾牌+1" };
    const legacy = await PDF_FIELD_MAP.buildMagicItemDetails(shield);
    return { items, legacy, unchanged: before === JSON.stringify(state) };
  });
  assert.equal(result.unchanged, true);
  assert.deepEqual(result.items.map(item => item.title),
    ["魔法飛彈魔杖", "魔法飛彈魔杖", "防護戒指", "防護戒指", "治療藥水", "夜梟護符", "長劍+2"]);
  const texts = result.items.map(item => item.text);
  assert.match(texts[0], /未裝備\n充能 0\/7（黎明恢復 1d6 \+ 1）/u);
  assert.match(texts[1], /已裝備（主手）\n充能 3\/7/u);
  assert.match(texts[2], /需同調\n數量 1 ｜ 未穿戴 ｜ 未同調/u);
  assert.match(texts[3], /已穿戴 ｜ 已同調/u);
  assert.match(texts[4], /藥水 ｜ 常見 ｜ 無需同調\n數量 5/u);
  assert.match(texts[4], /2d4 \+ 2/u);
  assert.match(texts[5], /珠子 2\/5（黎明恢復 1d4 \+ 1）/u);
  assert.match(texts[5], /護符<img src=x onerror=alert\(1\)>。[\s\S]*黑暗視覺[\s\S]*魔法飛彈[\s\S]*閃爍（附贈動作）：護符亮起星光。/u);
  assert.doesNotMatch(texts[5], /編輯|自訂|自創/u);
  assert.match(texts[6], /武器 ｜ 稀有 ｜ 無需同調\n數量 1 ｜ 已裝備（副手）\n基底：長劍/u);
  assert.match(result.legacy[0].text, /已裝備（主手 2 的盾牌）/u);
});

test("僅橫式列印版縮寫自動攻擊的惡毒武器，備註與詳頁保留原文", async t => {
  const page = await openSheet(t);
  const weapon = "惡毒武器（巨斧）";
  const note = "+1d8光耀傷害";
  const result = await page.evaluate(async ({ weapon, note }) => {
    const second = "惡毒武器（三叉戟）";
    const state = { mainHand: weapon, "atk-main-name": weapon, "atk-main-note": note,
      offHand: second, "atk-off-name": second, "atk-off-note": "長".repeat(60) };
    const options = { sheetTemplate: "third-party", outputMode: "compact" };
    const first = (changes, extra) => {
      const fields = buildPdfFieldPayload({ ...state, ...changes }, { ...options, ...extra });
      return fields["attack-weap-name-1"] || fields["attack-wp-name1"];
    };
    const details = {};
    const fields = buildPdfFieldPayload({ ...state, "weapon-attack-automation": true }, { ...options, landscapeDetails: details });
    return {
      fields, names: details.fullAttackNames, title: (await PDF_FIELD_MAP.buildMagicItemDetails(state))[0].title,
      legacy: first(), manual: first({ "weapon-attack-automation": false }), unmatched: first({ mainHand: "巨斧" }),
      editable: first({}, { outputMode: "editable" }), portrait: first({}, { sheetTemplate: "official" })
    };
  }, { weapon, note });
  assert.equal(result.legacy, "惡毒巨斧");
  for (const key of ["title", "manual", "unmatched", "editable", "portrait"]) assert.equal(result[key], weapon, key);
  const build = createPdfExporter("third-party", (state, { landscapeDetails }) => {
    Object.assign(landscapeDetails, { sections: [], spells: [], fullAttackNames: result.names });
    return result.fields;
  });
  const draw = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
  const flatten = PDFLib.PDFForm.prototype.flatten;
  t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
    assert.equal(this.getTextField("attack-weap-name-1").getText(), "惡毒巨斧");
    assert.equal(this.getTextField("attack-weap-name-2").getText(), "惡毒三叉戟");
    assert.equal(this.getTextField("wp-note-1").getText(), note);
    assert.equal(this.getTextField("wp-note-2").getText(), "見第3頁");
    return flatten.call(this, options);
  });
  await build("compact");
  assert.ok(draw.mock.calls.some(call => call.arguments[0] === "惡毒武器（三叉戟） ｜ 備註"));
});

test("PDF 最後一步只讓可辨識物品勾選詳情，未勾不載入本文，網路失敗仍保留摘要", async t => {
  const page = await openSheet(t);
  let requests = 0;
  await page.route("**/magic-item-text.generated.js*", route => { requests++; return route.abort(); });
  const modal = page.locator(".pdf-export-flow-modal");
  const check = modal.getByRole("checkbox", { name: "附上魔法物品詳情" });
  for (const [width, state, visible] of [
    [1200, { "gear-notes": "防護戒指", __inventory: { version: 1, items: [{ magic: { id: "dmg-test-missing" }, quantity: 1 }] } }, false],
    [1200, { mainHand: "長劍+1" }, true],
    [320, { __inventory: { version: 1, items: [{ uid: "wand", magic: { id: "wand-of-magic-missiles" }, quantity: 1 }] } }, true]
  ]) {
    await page.setViewportSize({ width, height: 760 });
    await openFormatStep(page, state);
    assert.equal(await check.count(), Number(visible));
    if (visible) {
      assert.equal(await check.isChecked(), false);
      await check.check();
      assert.equal(await check.isChecked(), true);
      assert.ok(await modal.evaluate(node => node.scrollWidth <= node.clientWidth));
    }
    await page.keyboard.press("Escape");
  }
  assert.equal(requests, 0);
  const rows = await page.evaluate(() => PDF_FIELD_MAP.buildMagicItemDetails({ mainHand: "長劍+1", offHand: "盾牌+1" }));
  assert.equal(requests, 1);
  assert.equal(rows.length, 2);
  for (const row of rows) assert.match(row.text, /已裝備[\s\S]+物品說明載入失敗/u);
});

// 實際讀取範本與字型。虛構的長物品跨過一整頁，逐頁確認圖鑑、詳情與頁碼。
for (const sheetTemplate of ["third-party", "official"]) {
  const portrait = sheetTemplate === "official";
  test(sheetTemplate + " 同調欄獨立寫入，魔法物品詳情排在荒野形態後", { skip: portrait && privateAssetsSkipped() }, async t => {
    if (portrait) assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
    const page = await openSheet(t);
    const assets = portrait ? ["5e_char_sheet_of.pdf", "fonts/AdobeFanHeitiStd-Bold.otf"] : ["5e_char_sheet.pdf"];
    for (const asset of assets) await page.route("**/" + asset, route => route.fulfill({ path: join(__dirname, "..", asset) }));
    const name = "星河".repeat(20) + "護符";
    const body = "極光".repeat(1800) + "尾聲";
    const state = await page.evaluate(({ name, body }) => {
      const id = "dmg-test-sky";
      window.privateMagicItemData = {
        rules: { [id]: { name, category: "wondrous", source: "dmg", use: "worn", rarity: "rare", attunement: true } },
        text: { [id]: { html: "<p>星光<br>閃耀</p><script>危險</script><table><tr><td>骰值</td><td>效果</td></tr></table><p>" + body + "</p>" } }
      };
      const key = getDruidBeastForms(0.25).find(form => isDruidBeastAllowed(form, 2, 0.25)).key;
      return { class: "druid", level: "2", druid: { knownForms: [key] }, __inventory: { version: 1,
        items: [id, "ring-of-protection", "wand-of-magic-missiles", "winged-boots", "cloak-of-protection"]
          .map((id, i) => ({ uid: "magic" + i, quantity: 1, magic: { id }, attuned: i !== 2 })) } };
    }, { name, body });
    const fields = [1, 2, 3].map(n => (portrait ? "MI" : "attunedItem") + n);
    for (const outputMode of ["compact", "editable"]) {
      const download = page.waitForEvent("download");
      const report = await page.evaluate(async ({ state, sheetTemplate, outputMode, fields }) => {
        const draw = PDFLib.PDFPage.prototype.drawText;
        const flatten = PDFLib.PDFForm.prototype.flatten;
        const pages = [];
        let primary;
        PDFLib.PDFPage.prototype.drawText = function(text, options) {
          const number = this.doc.getPages().indexOf(this);
          (pages[number] ||= []).push(text);
          return draw.call(this, text, options);
        };
        PDFLib.PDFForm.prototype.flatten = function(options) {
          primary = Object.fromEntries(fields.map(field => [field, this.getTextField(field).getText()]));
          return flatten.call(this, options);
        };
        try {
          const result = await exportCharacterPdfFromState(state, {
            characterName: "星光", sheetTemplate, outputMode, includeMagicItems: true
          });
          return { pages, primary, missing: result.missingFields };
        } finally {
          PDFLib.PDFPage.prototype.drawText = draw;
          PDFLib.PDFForm.prototype.flatten = flatten;
        }
      }, { state, sheetTemplate, outputMode, fields });
      assert.deepEqual(report.missing, []);
      const doc = await PDFLib.PDFDocument.load(readFileSync(await (await download).path()));
      const pages = report.pages;
      const first = pages.findIndex(row => row?.includes("魔法物品詳情"));
      assert.ok(first > 2 && pages[first - 1].includes("荒野形態"));
      assert.ok(doc.getPageCount() >= first + 2);
      for (let i = first; i < doc.getPageCount(); i++) {
        assert.ok(pages[i].includes("魔法物品詳情") && pages[i].includes("星光"));
        assert.ok(pages[i].some(label => label.replace(/\s/g, "").replace(/\b0/g, "") === (i + 1) + "/" + doc.getPageCount()));
      }
      let primary = report.primary;
      // 固定版每欄都會重印物品名，跨頁檢查只接續內文。
      let details = pages.slice(first).flat().filter(text => /極光|尾聲|骰值/u.test(text)).join("");
      if (outputMode === "editable") {
        const form = doc.getForm();
        primary = readPrimary(form, fields);
        const gear = form.getTextField(portrait ? "Equip" : "equipment1").getText().replace(/\n/g, "");
        assert.ok(gear.includes("同調 1：" + name) && gear.includes("同調（第 4 件起）：防護斗篷"));
        details = form.getFields().filter(field => /^magic-item-\d+-text$/.test(field.getName())).map(field => field.getText()).join("");
      } else {
        assert.ok(!doc.catalog.has(PDFLib.PDFName.of("AcroForm")));
      }
      assert.match(primary[fields[0]], /^星河.+…$/u);
      assert.equal(primary[fields[1]], "防護戒指");
      assert.equal(primary[fields[2]], "飛翼之靴");
      assert.ok(details.replace(/\n/g, "").includes(body));
      assert.match(details, /星光\n閃耀\n骰值 ｜ 效果/u);
      assert.doesNotMatch(details, /危險/u);
    }
    const hidden = await page.evaluate(state => {
      window.SHARE_MODE = true;
      return PDF_FIELD_MAP.hasMagicItems({ __inventory: { items: [state.__inventory.items[0]] } });
    }, state);
    assert.equal(hidden, false);
  });
}
