"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPdfExporter, verifyProfilePages, readPrimary, PDFLib } = require("./pdf-export-fixture");
const { missingPrivateAssets, privateAssetsSkipped, MISSING_HELP } = require("./copy-private-assets");

const rows = (label, count) => Array.from({ length: count }, (_, i) =>
  label + " " + String(i + 1).padStart(3, "0") + " 持續到回合結束。").join("\n");
const notes = {
  "class-a-2": rows("CLASS", 34), "speice-trat": rows("RACE", 26), "feat-trat": rows("FEAT", 26),
  Equip: rows("EQUIP", 86), wp_pro: rows("WEAPON", 16), tool_pro: rows("TOOL", 10),
  Lang: rows("LANG", 10), note1: rows("ATTACK", 6), "spnt-1": rows("SPELL", 4)
};

const primaryFields = ["class-a-1", ...Object.keys(notes)];

test("直式列印版空白角色介紹不新增頁面，空字型子集仍可匯出", { skip: privateAssetsSkipped() }, async () => {
  assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
  const build = createPdfExporter("official", (state, { landscapeDetails }) => {
    Object.assign(landscapeDetails, { sections: [], spells: [] });
    return { APP: "", BG_AND_PER: "" };
  });
  assert.equal((await build("compact")).getPageCount(), 2);
});

test("直式列印版短備註放大置中，長備註仍能換行，可編輯版保留原字級", { skip: privateAssetsSkipped() }, async t => {
  assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
  const build = createPdfExporter("official", (state, { landscapeDetails }) => {
    Object.assign(landscapeDetails, { sections: [], spells: [] });
    return {
      note1: "+1d8光耀傷害", note2: "長".repeat(24), note6: "略".repeat(15),
      "spnt-1": "戰士 | 學派:塑能", "spnt-2": "法".repeat(18), "spnt-u": "術".repeat(10)
    };
  });
  const flatten = PDFLib.PDFForm.prototype.flatten;
  t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
    for (const [name, expected] of [["note1", 9], ["spnt-1", 9], ["note6", 8], ["spnt-u", 8.2], ["note2"], ["spnt-2"]]) {
      const widget = this.getTextField(name).acroField.getWidgets()[0];
      const stream = Buffer.from(widget.getAppearances().normal.getUnencodedContents()).toString("ascii");
      const size = Number(/([\d.]+) Tf/.exec(stream)[1]);
      const y = [...stream.matchAll(/1 0 0 1 \S+ (\S+) Tm/g)].map(m => Number(m[1]));
      if (expected) {
        assert.equal(size, expected, name);
        assert.equal(y.length, 1, name);
        // 直式字型的上升與下降部各占 0.88 與 0.12 em。
        assert.ok(Math.abs(y[0] + size * 0.38 - widget.getRectangle().height / 2) < 0.01, name);
      } else {
        assert.ok(size >= 7 && y.length === 2 && y[1] >= 2, name);
      }
    }
    return flatten.call(this, options);
  });
  assert.equal((await build("compact")).getPageCount(), 2);
  const editable = (await build("editable")).getForm();
  for (const [name, size] of [["note1", 8], ["spnt-1", 7.5]]) {
    const field = editable.getTextField(name);
    assert.ok(field.isMultiline());
    assert.equal(Number(/([\d.]+) Tf/.exec(field.acroField.getDefaultAppearance())[1]), size);
  }
});

test("直式列印版職業摘要按欄高換欄並接續完整筆記", { skip: privateAssetsSkipped() }, async t => {
  assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
  const classSummary = Array.from({ length: 22 }, (_, i) => "能力 " + (i + 1));
  classSummary[0] = "【野蠻人 16 級｜16d12】";
  classSummary[19] = "【戰士 4 級｜4d10】";
  const memo = "附贈動作狂暴";
  const build = createPdfExporter("official", (state, { landscapeDetails }) => {
    Object.assign(landscapeDetails, { sections: [], spells: [], classSummary, notes: memo });
    return { "max-hd": "16d12+4d10", "class-a-1": classSummary.slice(0, 17).join("\n"), "class-a-2": [...classSummary.slice(17), memo].join("\n") };
  });
  const flatten = PDFLib.PDFForm.prototype.flatten;
  t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
    assert.equal(this.getTextField("max-hd").getText(), "見職業能力");
    const fields = readPrimary(this, ["class-a-1", "class-a-2"]);
    assert.equal(fields["class-a-1"], classSummary.slice(0, 19).join("\n"));
    assert.equal(fields["class-a-2"], [...classSummary.slice(19), memo].join("\n"));
    return flatten.call(this, options);
  });
  assert.equal((await build("compact")).getPageCount(), 2);
});

for (const outputMode of ["editable", "compact"]) {
  test("直式角色介紹摘要各自指向全文起頁 " + outputMode, { skip: privateAssetsSkipped() }, async t => {
    assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
    await verifyProfilePages(t, "official", outputMode);
  });

  test("直式角色介紹依實際欄寬判斷，超過建議字數仍可留在原欄 " + outputMode, { skip: privateAssetsSkipped() }, async t => {
    assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
    const fields = { APP: "林".repeat(84), BG_AND_PER: "林".repeat(315) };
    const build = createPdfExporter("official", (state, { landscapeDetails }) => {
      Object.assign(landscapeDetails, { sections: [], spells: [] });
      return { ...fields };
    });
    const inspect = form => {
      for (const [name, value] of Object.entries(fields)) assert.equal(form.getTextField(name).getText(), value);
    };
    const flatten = PDFLib.PDFForm.prototype.flatten;
    t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
      inspect(this);
      return flatten.call(this, options);
    });
    const doc = await build(outputMode);
    assert.equal(doc.getPageCount(), 2);
    if (outputMode === "editable") inspect(doc.getForm());
  });

  test("直式滿欄筆記與提示可見，長補充資料依各筆起頁指引 " + outputMode, { skip: privateAssetsSkipped() }, async t => {
    assert.deepEqual(missingPrivateAssets(), [], MISSING_HELP);
    const build = createPdfExporter("official", (state, { landscapeDetails }) => {
      Object.assign(landscapeDetails, {
        sections: [{ kind: "class", title: "戰士 6 級｜勇士", items: [{ title: "回氣", text: "測試能力" }] }],
        spells: [{ "sp-name-31": "測試續表" }], notes: state["class-extra"]
      });
      return { "class-a-1": rows("LEFT", 26), ...notes, "class-a-2": state["class-extra"] };
    });
    const drawn = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
    const flatten = PDFLib.PDFForm.prototype.flatten;
    let primary;
    t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
      primary = readPrimary(this, primaryFields);
      return flatten.call(this, options);
    });
    const state = { "class-extra": notes["class-a-2"] };
    const doc = await build(outputMode, state);
    assert.equal(state["class-extra"], notes["class-a-2"]);
    const pages = drawn.mock.calls[0].this.doc.getPages().map(page =>
      drawn.mock.calls.filter(call => call.this === page).map(call => call.arguments[0]));
    if (outputMode === "editable") {
      const form = doc.getForm();
      primary = readPrimary(form, primaryFields);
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
