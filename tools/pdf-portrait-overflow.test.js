"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const PDFLib = require("../pdf-lib.custom.min.js");
const fontkit = require("../fontkit.custom.min.js");
const { missingPrivateAssets, privateAssetsSkipped, MISSING_HELP } = require("./copy-private-assets");

const asset = name => readFileSync(join(__dirname, "..", name));
const rows = (label, count) => Array.from({ length: count }, (_, i) =>
  label + " " + String(i + 1).padStart(3, "0") + " 持續到回合結束。").join("\n");
const notes = {
  "class-a-2": rows("CLASS", 34), "speice-trat": rows("RACE", 26), "feat-trat": rows("FEAT", 26),
  Equip: rows("EQUIP", 86), wp_pro: rows("WEAPON", 16), tool_pro: rows("TOOL", 10),
  Lang: rows("LANG", 10), note1: rows("ATTACK", 6), "spnt-1": rows("SPELL", 4)
};

// /V 仍可能保留被裁掉的文字。查初繪文字的實際基線，也核對提示所指的頁面。
function readPrimary(form) {
  const result = {};
  for (const name of ["class-a-1", ...Object.keys(notes)]) {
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

for (const outputMode of ["editable", "compact"]) {
  test("直式滿欄筆記與提示可見，長補充資料依各筆起頁指引 " + outputMode, { skip: privateAssetsSkipped() }, async t => {
    assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
    const window = { PDFLib, fontkit, buildPdfFieldPayload(state, { landscapeDetails }) {
      Object.assign(landscapeDetails, {
        sections: [{ kind: "class", title: "戰士 6 級｜勇士", items: [{ title: "回氣", text: "測試能力" }] }],
        spells: [{ "sp-name-31": "測試續表" }], notes: state["class-extra"]
      });
      return { "class-a-1": rows("LEFT", 26), ...notes, "class-a-2": state["class-extra"] };
    } };
    let blob;
    const env = {
      window, fetch: async name => new Response(asset(name)),
      document: { createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } },
      URL: { createObjectURL(value) { blob = value; } }, setTimeout() {}
    };
    vm.compileFunction(asset("pdf-export.js").toString(), Object.keys(env))(...Object.values(env));
    const drawn = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
    const flatten = PDFLib.PDFForm.prototype.flatten;
    let primary;
    t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
      primary = readPrimary(this);
      return flatten.call(this, options);
    });
    const state = { "class-extra": notes["class-a-2"] };
    const result = await window.exportCharacterPdfFromState(state, { outputMode, sheetTemplate: "official" });
    assert.deepEqual(result.missingFields, []);
    assert.equal(state["class-extra"], notes["class-a-2"]);
    const doc = await PDFLib.PDFDocument.load(await blob.arrayBuffer());
    const pages = drawn.mock.calls[0].this.doc.getPages().map(page =>
      drawn.mock.calls.filter(call => call.this === page).map(call => call.arguments[0]));
    if (outputMode === "editable") {
      const form = doc.getForm();
      primary = readPrimary(form);
      doc.getPages().forEach((page, i) => {
        const annotations = page.node.Annots()?.asArray() || [];
        for (const field of form.getFields()) {
          if (/^detail-\d+-text$/.test(field.getName()) && annotations.includes(field.ref)) pages[i].push(field.getText());
        }
      });
    }
    assert.ok(pages[0].includes("詳見第 4 頁"));
    assert.doesNotMatch(primary["class-a-2"], /見第/u);
    assert.equal(primary["class-a-1"], rows("LEFT", 26));
    for (const [name, value] of Object.entries(notes)) {
      const lines = value.split("\n");
      const page = pages.findIndex(values => values.some(text => text.includes(lines[0]))) + 1;
      assert.ok(page >= 4, name);
      if (name === "class-a-2") assert.equal(page, 4);
      else assert.ok(primary[name].endsWith("見第 " + page + " 頁"), name);
      const prefix = lines[0].split(" ")[0] + " ";
      assert.deepEqual(pages.slice(3).flat().join("\n").split("\n").filter(line => line.startsWith(prefix)), lines, name);
    }
  });
}
