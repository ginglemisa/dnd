"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPdfExporter, verifyProfilePages, asset, PDFLib, fontkit } = require("./pdf-export-fixture");

const notes = Array.from({ length: 10 }, (_, i) => "GREATER WEAPON DAMAGE BONUS" + i);
const cantrip = "自創冰晶流星連珠術";
const attackNote = "自選 | 120 呎";
const longName = "極長名稱用來測試同列備註空間不足的攻擊";
const shortDamage = "1d8+5 揮砍 + 2d6 火焰 + 1d8 光耀";
const longDamage = shortDamage + " + 1d6 力場 + 3d6 閃電 + 2d8 黯蝕 + 1d10 冷凍 + 1d12 毒素";
const longNote = "僅於先攻後第一回合，命中後移動 10 呎。";

test("橫式列印版依筆記重排職業兩欄，微縮單筆專長與兩位數先攻符號", async t => {
  const classSummary = Array.from({ length: 22 }, (_, i) => "能力 " + (i + 1));
  const memo = ["第一行", "第二行", "第三行", "第四行"];
  const feat = "測試武器大師(通用)";
  const build = createPdfExporter("third-party", (state, { landscapeDetails }) => {
    Object.assign(landscapeDetails, {
      sections: [], spells: [], classSummary, notes: memo.join("\n"),
      featLines: { detailed: [feat, "熟習"], brief: [feat, "熟習"] }
    });
    return { proficiencyBonus1: "+7", initiative1: "+10", feats1: "測試武器大師(通\n用)\n熟習" };
  });
  const flatten = PDFLib.PDFForm.prototype.flatten;
  t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
    const field = name => this.getTextField(name);
    const stream = name => Buffer.from(field(name).acroField.getWidgets()[0].getAppearances()
      .normal.getUnencodedContents()).toString("ascii");
    const sizes = name => [...stream(name).matchAll(/([\d.]+) Tf/g)].map(m => Number(m[1]));
    const positions = name => [...stream(name).matchAll(/1 0 0 1 (\S+) (\S+) Tm/g)].map(m => [Number(m[1]), Number(m[2])]);
    const cols = ["classFeatures1", "classFeatures2"];
    assert.deepEqual(cols.flatMap(name => field(name).getText().split("\n")), [...classSummary, ...memo]);
    for (const name of cols) {
      assert.deepEqual(sizes(name), [9.2]);
      assert.equal(positions(name).length, 13);
      assert.ok(positions(name).every(([, y]) => y >= 2));
    }
    assert.equal(field("feats1").getText(), feat + "\n熟習");
    assert.deepEqual(sizes("feats1"), [8.4, 8.8]);
    assert.deepEqual(sizes("proficiencyBonus1"), [8.5]);
    assert.deepEqual(sizes("initiative1"), [13, 20]);
    const [[signX, signY], [digitsX, digitsY]] = positions("initiative1");
    assert.ok(signX >= 2 && signX < digitsX && signY > digitsY);
    return flatten.call(this, options);
  });
  await build("compact");
});

for (const [jobs, casters, pact, spells, firstCount] of [
  [2, 2, true, 11, 11], [2, 1, false, 17, 17], [12, 8, true, 32, 6], [0, 0, false, 26, 25]
]) {
  test(`橫式 ${jobs} 職 ${casters} 施法來源、續表 ${spells} 列依剩餘高度連續分頁`, async t => {
    const build = createPdfExporter("third-party", (state, { landscapeDetails }) => {
      Object.assign(landscapeDetails, {
        sections: [], hasOverview: jobs > 0, pact: pact && { level: 2, count: 2 },
        classes: Array.from({ length: jobs }, (_, i) => ({ name: "職業" + i, level: 1, die: 8 })),
        casters: Array.from({ length: casters }, (_, i) => ({ name: "來源" + i, ability: "智力" })),
        spells: Array.from({ length: spells }, (_, i) => ({ ["sp-name-" + (21 + i)]: "法術" + i }))
      });
      return {};
    });
    const drawn = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
    const doc = await build("compact");
    assert.equal(doc.getPageCount(), 3 + Math.ceil((spells - firstCount) / 25));
    const pages = drawn.mock.calls[0].this.doc.getPages().slice(2)
      .map(page => drawn.mock.calls.filter(c => c.this === page).map(c => c.arguments));
    const rows = pages.map(page => page.filter(([text]) => /^法術\d+$/.test(text)));
    assert.equal(rows[0].length, firstCount);
    assert.deepEqual(rows.flat().map(([text]) => text), Array.from({ length: spells }, (_, i) => "法術" + i));
    for (const page of rows) {
      assert.ok(page.at(-1)[1].y > 32);
      page.forEach(([, { size, y }], i) => {
        assert.equal(size, 10);
        assert.ok(Math.abs(page[0][1].y - y - i * 19.25) < 1e-6);
      });
    }
    const guide = label => pages[0].find(([text]) => text.startsWith(label))?.[1].y;
    if (jobs) assert.ok(guide("職業" + (jobs - 1)) > guide("法術名稱"));
    if (pact) assert.ok(guide("契約法術位") > guide("法術名稱"));
    assert.equal(Boolean(guide("職業與施法筆記")), spells === 11);
    if (spells === 11) assert.ok(guide("職業與施法筆記") < rows[0].at(-1)[1].y);
  });
}

for (const outputMode of ["editable", "compact"]) {
  test("橫式自訂長子職完整移到總覽，首頁保留職業分界 " + outputMode, async t => {
    const custom = "自訂/長名稱劍術流派";
    const build = createPdfExporter("third-party", (state, { landscapeDetails }) => {
      Object.assign(landscapeDetails, {
        sections: [], spells: [], hasOverview: false, casters: [],
        classes: [{ name: "戰士", level: 3, subclass: "勇士" }, { name: "武僧", level: 5, subclass: custom }],
        classNameParts: { Class1: ["勇士", custom] }
      });
      return { Class1: "勇士/" + custom };
    });
    const drawn = t.mock.method(PDFLib.PDFPage.prototype, "drawText");
    const inspect = form => assert.equal(form.getTextField("Class1").getText(), "勇士/...");
    const flatten = PDFLib.PDFForm.prototype.flatten;
    t.mock.method(PDFLib.PDFForm.prototype, "flatten", function (options) {
      inspect(this);
      return flatten.call(this, options);
    });
    const doc = await build(outputMode);
    assert.equal(doc.getPageCount(), 3);
    if (outputMode === "editable") {
      inspect(doc.getForm());
      assert.equal(doc.getForm().getTextField("job-2-3").getText(), custom);
    } else assert.ok(drawn.mock.calls.some(c => c.arguments[0] === custom));
  });
  test("橫式角色介紹在職業特性與補充資料之間，外貌先於故事 " + outputMode, async t => {
    await verifyProfilePages(t, "third-party", outputMode);
  });

  test("橫式兼職與法術續表合頁後，寬英文筆記、長名攻擊與多段傷害仍指向全文 " + outputMode, async t => {
    const build = createPdfExporter("third-party", (state, { landscapeDetails }) => {
      const spell = row => ({ ["sp-name-" + row]: "測試法術" + row });
      Object.assign(landscapeDetails, {
        sections: [{ kind: "class", title: "戰士 1 級", items: [{ title: "回氣", text: "測試能力" }] }],
        classSummary: ["回氣"], notes: notes.join("\n"),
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
    });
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
    const doc = await build(outputMode);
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
      const gids = Array.from("見第5頁", ch => face.glyphForCodePoint(ch.codePointAt(0)).id.toString(16).padStart(4, "0")).join("");
      for (const key of ["dmg_type_3", "dmg_type_4", "wp-note-4"]) {
        const stream = form.getTextField(key).acroField.getWidgets()[0].getAppearances().normal;
        const appearance = new TextDecoder().decode(PDFLib.decodePDFRawStream(stream).decode());
        assert.ok(appearance.toLowerCase().includes(gids), key + " 缺少頁碼");
      }
    } else {
      assert.equal(fourthDamage, "見第5頁");
      assert.equal(fourthNote, "見第5頁");
    }
    if (editable) assert.equal(name, cantrip);
    assert.ok(first.includes(cantrip) && first.includes(attackNote));
    assert.equal(second, attackNote);
    assert.match(guide, /見第 5 頁起/);
    assert.equal(doc.getPageCount(), 5);
    // 頁首和頁碼兩版都直接繪製，依實際 PDF 頁面分組核對。
    const labels = drawn.mock.calls[0].this.doc.getPages().map(page =>
      drawn.mock.calls.filter(call => call.this === page).map(call => call.arguments[0]).join("").replace(/\s/g, ""));
    assert.match(labels[0], /職業3.*特性5.*補充5/);
    assert.match(labels[1], /法術續表見第3頁起/);
    assert.match(labels[2], /職業與施法.*法術續表第21[–～]39列.*03\/05/);
    assert.match(labels[3], /法術續表第40[–～]47列.*04\/05/);
    assert.match(labels[4], /特性與能力.*05\/05/);
    if (editable) {
      const names = form.getFields().map(field => field.getName());
      const order = ["sp-name-20", "job-1-1", "job-1-4", "job-2-1", "caster-1-1",
        "sp-name-21", "sp-name-39", "sp-name-40", "sp-name-47", "detail-1-title"].map(key => names.indexOf(key));
      assert.ok(order.every((index, i) => index >= 0 && (!i || order[i - 1] < index)), order.join(","));
    }
  });
}
