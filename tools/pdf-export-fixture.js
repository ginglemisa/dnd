"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const PDFLib = require("../pdf-lib.custom.min.js");
const fontkit = require("../fontkit.custom.min.js");

const asset = name => readFileSync(join(__dirname, "..", name));

// 只替換角色輸入與下載，保留範本、嵌字、欄位初繪與扁平化流程。
function createPdfExporter(sheetTemplate, buildPdfFieldPayload) {
  let blob;
  const window = { PDFLib, fontkit, buildPdfFieldPayload };
  const env = {
    window, fetch: async name => new Response(asset(name)),
    document: { createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } },
    URL: { createObjectURL(value) { blob = value; } }, setTimeout() {}
  };
  vm.compileFunction(asset("pdf-export.js").toString(), Object.keys(env))(...Object.values(env));
  return async (outputMode, state = {}) => {
    const result = await window.exportCharacterPdfFromState(state, { outputMode, sheetTemplate });
    assert.deepEqual(result.missingFields, []);
    return PDFLib.PDFDocument.load(await blob.arrayBuffer());
  };
}

// /V 仍可能保留被裁掉的文字。查初繪文字的實際基線，也核對提示所指的頁面。
function readPrimary(form, fields) {
  const result = {};
  for (const name of fields) {
    const field = form.getTextField(name);
    const widget = field.acroField.getWidgets()[0];
    const normal = widget.getAppearances().normal;
    const appearance = normal.getUnencodedContents?.() || PDFLib.decodePDFRawStream(normal).decode();
    const stream = Buffer.from(appearance).toString("ascii");
    const baselines = [...stream.matchAll(/1 0 0 1 \S+ (\S+) Tm/g)];
    result[name] = field.getText();
    assert.equal(baselines.length, result[name].split("\n").length, name);
    assert.ok(baselines.every(row => Number(row[1]) >= 2 && Number(row[1]) < widget.getRectangle().height), name);
    if (!normal.getUnencodedContents) {
      const size = text => Number(/([\d.]+)\s+Tf/.exec(text)?.[1]);
      assert.equal(size(field.acroField.getDefaultAppearance()), size(stream), name);
    }
  }
  return result;
}

// 以兩段剛好達到輸入上限的文字驗證實際分頁。外貌刻意多斷行，使故事與外貌在不同頁開始。
async function verifyProfilePages(t, sheetTemplate, outputMode) {
  const portrait = sheetTemplate === "official";
  const fields = {
    APP: Array.from({ length: 160 }, (_, i) => "貌" + String(i).padStart(3, "0")).join("\n") + "末",
    BG_AND_PER: "林".repeat(3199) + "森"
  };
  const note = "棍".repeat(120);
  const build = createPdfExporter(sheetTemplate, (state, { landscapeDetails }) => {
    Object.assign(landscapeDetails, {
      spells: [], sections: [{ kind: "class", title: "戰士", items: [{ title: "回氣", text: "測試能力" }] }]
    });
    if (portrait) return { ...fields, note1: note };
    landscapeDetails.characterProfile = fields;
    return { "wp-note-1": note, extra1: "玩家筆記" };
  });
  const drawn = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
  let primary;
  const inspect = form => {
    if (portrait) primary = readPrimary(form, ["APP", "BG_AND_PER"]);
    else assert.equal(form.getTextField("extra1").getText(), "玩家筆記");
  };
  const flatten = PDFLib.PDFForm.prototype.flatten;
  t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
    inspect(this);
    return flatten.call(this, options);
  });
  const doc = await build(outputMode);
  const editable = outputMode === "editable";
  const form = editable && doc.getForm();
  if (editable) inspect(form);
  const pages = drawn.mock.calls[0].this.doc.getPages().map((page, i) => {
    const labels = drawn.mock.calls.filter(call => call.this === page).map(call => call.arguments);
    if (!editable) return labels.map(([text, options]) => {
      if (/^[貌林]/u.test(text)) assert.equal(options.size, 9);
      return text;
    });
    const annotations = doc.getPage(i).node.Annots()?.asArray() || [];
    const details = form.getFields().filter(f => f.getName().startsWith("detail-") && annotations.includes(f.ref));
    return labels.map(([value]) => value).concat(details.map(field => {
      assert.ok(!field.isReadOnly());
      if (field.getName().endsWith("-text")) {
        assert.ok(field.isMultiline());
        assert.match(field.acroField.getDefaultAppearance(), / 9 Tf/);
      }
      return field.getText();
    }));
  });
  const sectionLabels = pages.slice(2).flat();
  assert.deepEqual(sectionLabels.filter(label => ["戰士", "角色介紹", "補充資料"].includes(label)), ["戰士", "角色介紹", "補充資料"]);
  assert.ok(pages[2].includes("角色介紹"), "利用職業特性後的餘白");
  const paragraphs = sectionLabels.filter(value => /^[貌林棍]/u.test(value));
  assert.equal(paragraphs.join("").replace(/\n/g, ""), fields.APP.replace(/\n/g, "") + fields.BG_AND_PER + note);
  const pageOf = title => pages.findIndex(text => text.includes(title)) + 1;
  assert.equal(pageOf("外貌"), 3);
  assert.ok(pageOf("背景故事與性格") > 3);
  if (portrait) {
    assert.equal(primary.APP, fields.APP.split("\n").slice(0, 6).join("\n") + "\n全文見第 3 頁");
    assert.equal(primary.BG_AND_PER, ("林".repeat(21) + "\n").repeat(14) + "全文見第 " + pageOf("背景故事與性格") + " 頁");
  } else {
    assert.match(pages[0].join("").replace(/\s/g, ""), /特性3.*介紹3.*補充/);
  }
}

module.exports = { createPdfExporter, verifyProfilePages, readPrimary, asset, PDFLib, fontkit };
