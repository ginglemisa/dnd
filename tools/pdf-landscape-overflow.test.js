"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const PDFLib = require("../pdf-lib.custom.min.js");
const fontkit = require("../fontkit.custom.min.js");

const asset = name => readFileSync(join(__dirname, "..", name));
const notes = Array.from({ length: 10 }, (_, i) => "GREATER WEAPON DAMAGE BONUS" + i);
const cantrip = "自創冰晶流星連珠術";
const attackNote = "自選 | 120 呎";
const longName = "極長名稱用來測試同列備註空間不足的攻擊";
const shortDamage = "1d8+5 揮砍 + 2d6 火焰 + 1d8 光耀";
const longDamage = shortDamage + " + 1d6 力場 + 3d6 閃電 + 2d8 黯蝕 + 1d10 冷凍 + 1d12 毒素";
const longNote = "僅於先攻後第一回合，命中後移動 10 呎。";

// 以公開範本和兩套實際字型量測。測試只替換角色輸入與下載，保留欄位的初繪流程。
for (const outputMode of ["editable", "compact"]) {
  test("橫式角色卡先接續法術表，再列兼職、寬英文筆記與長名攻擊、多段傷害全文 " + outputMode, async t => {
    const window = { PDFLib, fontkit, buildPdfFieldPayload(state, { landscapeDetails }) {
      const spell = row => ({ ["sp-name-" + row]: "測試法術" + row });
      Object.assign(landscapeDetails, { sections: [], classSummary: ["回氣"], notes: notes.join("\n"),
        spells: Array.from({ length: 27 }, (_, i) => spell(i + 21)),
        hasOverview: true, classes: [{ name: "戰士", level: 1 }, { name: "法師", level: 5 }],
        casters: [{ name: "法師", ability: "智力" }] });
      return { classFeatures1: "回氣", classFeatures2: notes.join("\n"),
        ...Object.assign({}, ...Array.from({ length: 20 }, (_, i) => spell(i + 1))),
        "attack-weap-name-1": cantrip, "wp-note-1": attackNote,
        "attack-weap-name-2": longName, "wp-note-2": attackNote,
        "attack-weap-name-3": "霜火魔劍", dmg_type_3: shortDamage, "wp-note-3": longNote,
        "attack-weap-name-4": "八相劍", dmg_type_4: longDamage, "wp-note-4": longNote,
        "attack-weap-name-5": "魔箭", dmg_type_5: longDamage, "wp-note-5": attackNote };
    } };
    let blob;
    const env = {
      window, fetch: async name => new Response(asset(name)),
      document: { createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } },
      URL: { createObjectURL(value) { blob = value; } }, setTimeout() {}
    };
    vm.compileFunction(asset("pdf-export.js").toString(), Object.keys(env))(...Object.values(env));
    // 列印版的詳頁直接畫字，主頁在扁平化前讀。可編輯版直接讀取重開的表單。
    const drawn = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
    let primary;
    const readPrimary = form => {
      const field = name => form.getTextField(name);
      const rect = name => field(name).acroField.getWidgets()[0].getRectangle();
      for (const slot of [3, 4, 5]) {
        const damage = rect("dmg_type_" + slot), note = rect("wp-note-" + slot);
        assert.ok(damage.x + damage.width < note.x && note.width > 0, "傷害不可覆蓋備註");
        assert.ok(note.x + note.width <= rect("wp-note-1").x + rect("wp-note-1").width + 0.01, "不得超過攻擊表右界");
      }
      return ["attack-weap-name-1", "wp-note-1", "wp-note-2", "classFeatures2", "dmg_type_3", "dmg_type_4",
        "wp-note-4", "wp-note-5"].map(name => field(name).getText());
    };
    const flatten = PDFLib.PDFForm.prototype.flatten;
    t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
      primary = readPrimary(this);
      return flatten.call(this, options);
    });
    const result = await window.exportCharacterPdfFromState({}, { outputMode, sheetTemplate: "third-party" });
    assert.equal(result.missingFields.length, 0);
    const doc = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
    const editable = outputMode === "editable";
    const form = editable ? doc.getForm() : null;
    const text = editable
      ? form.getFields().filter(f => f.getName().startsWith("detail-")).map(f => f.getText()).join("\n")
      : drawn.mock.calls.map(c => c.arguments[0]).join("\n");
    for (const line of notes) assert.ok(text.includes(line), line);
    assert.ok(text.includes(longName));
    if (editable) primary = readPrimary(form);
    const [name, first, second, guide, thirdDamage, fourthDamage, fourthNote, fifthNote] = primary;
    const plain = value => value.replace(/\s/g, "");
    assert.ok(plain(text).includes(plain(longDamage)) && plain(text).includes(plain(longNote)));
    assert.equal(thirdDamage, shortDamage, "列印版仍能在原頁完整顯示三段傷害");
    assert.equal(fifthNote, attackNote, "過長傷害不應擠走能顯示的備註");
    if (editable) {
      assert.equal(fourthDamage, longDamage);
      assert.equal(fourthNote, longNote);
      assert.ok(plain(text).includes("霜火魔劍｜傷害" + plain(shortDamage)));
      // 保留 /V 原文，首繪須能直接讀到附頁頁碼。
      const face = fontkit.create(asset("fonts/NotoSansTC-Regular-IdentityCID.otf"));
      const gids = Array.from("見第6頁", ch => face.glyphForCodePoint(ch.codePointAt(0)).id.toString(16).padStart(4, "0")).join("");
      for (const key of ["dmg_type_3", "dmg_type_4", "wp-note-4"]) {
        const stream = form.getTextField(key).acroField.getWidgets()[0].getAppearances().normal;
        const appearance = new TextDecoder().decode(PDFLib.decodePDFRawStream(stream).decode());
        assert.ok(appearance.toLowerCase().includes(gids), key + " 缺少頁碼");
      }
    } else {
      assert.equal(fourthDamage, "見第6頁");
      assert.equal(fourthNote, "見第6頁");
    }
    if (editable) assert.equal(name, cantrip);
    assert.ok(first.includes(cantrip) && first.includes(attackNote));
    assert.equal(second, attackNote);
    assert.match(guide, /見第 6 頁起/);
    assert.equal(doc.getPageCount(), 6);
    // 頁首和頁碼兩版都直接繪製，依實際 PDF 頁面分組核對。
    const labels = drawn.mock.calls[0].this.doc.getPages().map(page =>
      drawn.mock.calls.filter(call => call.this === page).map(call => call.arguments[0]).join("").replace(/\s/g, ""));
    assert.match(labels[0], /職業5.*特性6.*補充6/);
    assert.match(labels[1], /法術續表見第3頁起/);
    assert.match(labels[2], /法術續表第21[–～]45列.*03\/06/);
    assert.match(labels[3], /法術續表第46[–～]47列.*04\/06/);
    assert.match(labels[4], /職業與施法.*05\/06/);
    assert.match(labels[5], /特性與能力.*06\/06/);
    if (editable) {
      const names = form.getFields().map(field => field.getName());
      const order = ["sp-name-20", "sp-name-21", "sp-name-46", "job-1-1", "detail-1-title"].map(key => names.indexOf(key));
      assert.ok(order.every((index, i) => index >= 0 && (!i || order[i - 1] < index)), order.join(","));
    }
  });
}
