"use strict";

// 自創主職的 2014 格式寫法：準備法術數用公式、2 級以後才開始施法、指名武器熟練。
// 由 validate-user-classes.js 呼叫（--class-2014-only 只跑這一組）。
const assert = require("node:assert/strict");

const base = {
  hitDie: 8, primaryAbility: { all: ["感知"] }, saves: ["敏捷", "感知"], skills: { choose: 2, from: ["察覺", "求生", "運動"] },
  proficiencies: { weapons: { categories: ["simple"] }, armor: [] }, multiclass: {}, subclassLevels: [], featureSeq: 0, features: []
};
const classOf = (key, name, extra) => ({ ...base, id: `user-cl-${key}`, name, shortName: { medium: name.slice(0, 2), narrow: name.slice(0, 1), pdf: name.slice(0, 1) }, ...extra });
const GRID = "user-cl-grid2014", OATH = "user-cl-oath2014", SAGE = "user-cl-sage2014", LATE = "user-cl-late2014", EDGE = "user-cl-edge2014";
const LIBRARY = [
  classOf("oath2014", "誓行者", {
    formulaSeq: 1, formulas: [{ n: 1, name: "備法底數", expr: "floor({職業等級}/2)" }],
    spellcasting: { progression: "half", ability: "cha", list: "paladin", cantrips: [],
      prepared: [{ level: 2, value: { formula: "max(1,〔備法底數〕+{魅力})" } }] }
  }),
  classOf("sage2014", "燈冊師", {
    spellcasting: { progression: "full", ability: "int", list: "wizard", cantrips: [{ level: 1, value: 3 }],
      prepared: [{ level: 1, value: { formula: "max(1,{職業等級}+{智力})" } }] }
  }),
  classOf("late2014", "晚禱者", {
    spellcasting: { progression: "half", ability: "wis", list: "ranger", cantrips: [],
      prepared: [{ level: 2, value: 2 }, { level: 5, value: 4 }] }
  }),
  classOf("grid2014", "數燈人", {
    tableSeq: 1, table: [{ n: 1, label: "燈數", kind: "number", values: [{ level: 1, value: 2 }] }],
    formulaSeq: 1, formulas: [{ n: 1, name: "備法底數", expr: "{燈數}+1" }],
    spellcasting: { progression: "full", ability: "cha", list: "wizard", cantrips: [], prepared: [{ level: 1, value: { formula: "{燈數}+〔備法底數〕+{魅力}" } }] }
  }),
  classOf("edge2014", "刃客", {
    proficiencies: { weapons: { categories: ["simple"], items: ["長劍", "刺劍"] }, armor: [] },
    multiclass: { proficiencies: { weapons: { items: ["長弓"] } } },
    spellcasting: { progression: "none" }
  })
];

async function load(page) {
  const result = await page.evaluate(async classes => {
    await UserContent.useWorkspace({ onRemoval: () => true });
    const result = await UserContent.replaceLibrary({ version: UserContent.VERSION, classes });
    return { ok: result.ok, detail: JSON.stringify(result).slice(0, 600) };
  }, LIBRARY);
  assert.ok(result.ok, result.detail);
}

const apply = (page, state) => page.evaluate(state => applyStateObject({ background: "soldier", race: "human", language1: "dwarvish",
  language2: "elvish", str: "14", dex: "14", con: "14", int: "16", wis: "16", cha: "16", ...state }), state);

const read = page => page.evaluate(() => {
  const entry = getCharacterClassEntries()[0];
  return { slots: getCharacterSpellSlots().slots.join(""), limit: getPreparedSpellLimit(entry), progression: getClassEntrySpellcasting(entry),
    capable: hasSpellcastingCapability(), statsHidden: document.getElementById("spell-casting-stats-wrap").hidden,
    requirement: getPreparedSpellRequirement(),
    reminders: [...getClassFeatureChoiceIssues(), ...buildPdfPrecheckMessages()].map(item => item.message).filter(text => /法術|施法|戲法/.test(text)) };
});

const weapons = page => page.evaluate(() => ["匕首", "長劍", "刺劍", "長弓", "巨劍"]
  .filter(name => isWeaponProficient(getWeaponByName(name))).join());

async function pdfWeaponText(page) {
  if (!await page.evaluate(() => typeof buildPdfFieldPayload === "function")) await page.addScriptTag({ url: "/pdf-field-map.js" });
  return page.evaluate(() => buildPdfFieldPayload(collectStateObject(), { sheetTemplate: "third-party", outputMode: "editable" }).weaponsProficiency1);
}

async function verifySheet(browser, url, boot) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await boot(page, url);
    await load(page);

    // 開始施法以前：沒有法術位、準備數與施法缺項提醒。
    for (const id of [OATH, LATE]) {
      await apply(page, { class: id, level: "1" });
      assert.deepEqual(await read(page), { slots: "000000000", limit: null, progression: "none", capable: false, statsHidden: true,
        requirement: "", reminders: [] }, `${id} 1 級`);
    }
    await apply(page, { class: LATE, level: "5", "spellcasting-ability": "wis" });
    assert.deepEqual([(await read(page)).slots, (await read(page)).limit], ["420000000", 4]);

    // 公式照職業等級與目前屬性計算。
    const numbers = [];
    for (const level of [2, 5, 20]) {
      await apply(page, { class: OATH, level: String(level), "spellcasting-ability": "cha" });
      const result = await read(page);
      numbers.push(`${level}:${result.slots}/${result.limit}`);
    }
    assert.deepEqual(numbers, ["2:200000000/4", "5:420000000/5", "20:433320000/13"]);
    await apply(page, { class: SAGE, level: "1", "spellcasting-ability": "int" });
    assert.deepEqual([(await read(page)).limit, await page.evaluate(() => SpellManagement.getLimits().prepared)], [4, 4]);
    await apply(page, { class: SAGE, level: "1", int: "", "spellcasting-ability": "int" });
    assert.equal((await read(page)).limit, 1, "屬性空白時比照其他計算當作 10");

    // 屬性改變後，法術頁的超量提醒要跟著更新。
    await apply(page, { class: OATH, level: "5", "spellcasting-ability": "cha" });
    await page.evaluate(id => ["bless", "command", "cure-wounds", "heroism", "shield-of-faith"]
      .forEach(spell => SpellManagement.addPlayerSpell(spell, { spellClass: "" })), OATH);
    const status = () => page.evaluate(() => {
      const node = document.getElementById("spell-prepared-status");
      return node.hidden ? "" : node.textContent;
    });
    assert.equal(await status(), "");
    await page.locator("#cha").fill("8");
    await page.waitForFunction(() => !document.getElementById("spell-prepared-status").hidden);
    assert.match(await status(), /^已準備 5／1，超出 4 個。/u);
    await page.locator("#cha").fill("16");
    await page.waitForFunction(() => document.getElementById("spell-prepared-status").hidden);

    // 兼職：晚於 1 級開始施法的半施法向下取整；1 級就施法的沿用進位。
    const merged = async (id, level, classes = [{ classId: "cleric", level: 1 }]) => {
      await apply(page, { class: id, level: String(level), __multiclass: { enabled: true, classes } });
      return page.evaluate(() => getCharacterSpellSlots().slots.join(""));
    };
    assert.equal(await merged(OATH, 3), "300000000");
    assert.equal(await merged(LATE, 5), "420000000");
    assert.equal(await merged(OATH, 1), "200000000");
    assert.equal(await merged("paladin", 1), "300000000");
    assert.equal(await merged("paladin", 3), "420000000");

    // 特性表：格內寫「公式」，算式在表下列一次；角色的表格也帶著。
    const table = await page.evaluate(id => {
      const doc = new DOMParser().parseFromString(classFeatures[id], "text/html");
      const grid = doc.querySelector(".class-feature-table");
      const column = [...grid.tHead.rows[0].cells].findIndex(cell => cell.textContent === "準備法術");
      const role = buildClassLevelTableSection(id, 3);
      return { cells: [0, 1, 19].map(row => grid.tBodies[0].rows[row].cells[column].textContent),
        note: [...doc.querySelectorAll(".class-feature-table-note")].map(node => node.textContent),
        role: role.querySelectorAll(".class-feature-table-note").length };
    }, OATH);
    assert.deepEqual(table, { cells: ["—", "公式", "公式"],
      note: ["準備法術公式：max(1,〔備法底數〕+魅力調整值)。〔備法底數〕＝floor(誓行者等級/2)"], role: 1 });
    assert.equal(await page.evaluate(id => classFeatures[id].includes("class-feature-table-note"), LATE), false);
    // 公式用到成長表欄位時寫欄名，不露出存檔編號。
    await apply(page, { class: GRID, level: "1" });
    assert.equal((await read(page)).limit, 8);
    assert.equal(await page.evaluate(id => new DOMParser().parseFromString(classFeatures[id], "text/html").querySelector(".class-feature-table-note").textContent, GRID),
      "準備法術公式：燈數+〔備法底數〕+魅力調整值。〔備法底數〕＝燈數+1");

    // 指名武器：起始職業與兼職各拿自己那一份。
    await apply(page, { class: EDGE, level: "1" });
    assert.equal(await weapons(page), "匕首,長劍,刺劍");
    assert.equal(await page.evaluate(id => getClassRules(id).profile.weapons, EDGE), "簡易武器、長劍、刺劍");
    assert.equal(await page.evaluate(id => getClassRules(id).multiclass.weapons, EDGE), "長弓");
    assert.equal(await pdfWeaponText(page), "簡易武器、長劍、刺劍");
    await apply(page, { class: "wizard", level: "1", __multiclass: { enabled: true, classes: [{ classId: EDGE, level: 1 }] } });
    assert.equal(await weapons(page), "匕首,長弓");
    assert.match(await pdfWeaponText(page), /和長弓$/u);
    await apply(page, { class: "fighter", level: "1", __multiclass: { enabled: true, classes: [{ classId: EDGE, level: 1 }] } });
    assert.doesNotMatch(await pdfWeaponText(page), /長弓/u, "已熟練整類時不重列指名武器");

    // 分享連結看到相同的名額、法術位與熟練。
    await apply(page, { class: OATH, level: "5", "spellcasting-ability": "cha" });
    const hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
    const viewer = await browser.newPage();
    try {
      await boot(viewer, url + hash);
      await viewer.waitForFunction(() => SHARE_MODE === true && getCharacterClassEntries()[0]?.level === 5);
      assert.deepEqual([(await read(viewer)).slots, (await read(viewer)).limit], ["420000000", 5]);
    } finally { await viewer.close(); }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

const dialog = page => page.locator('.app-dialog[aria-hidden="false"]').last();

async function openEditor(page, classId) {
  await page.evaluate(classId => { UserClassEditor.open({ classId }); }, classId);
  await dialog(page).locator("#user-cl-name").waitFor();
}

async function openFold(page, selector) {
  await page.evaluate(selector => {
    for (let node = document.querySelector(selector).parentElement; node; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
  }, selector);
}

async function saveEditor(page) {
  await dialog(page).getByRole("button", { name: "儲存職業", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.app-dialog[aria-hidden="false"] #user-cl-name'));
}

const record = (page, id) => page.evaluate(id => UserContent.getClassRecord(id), id);

async function noSidewaysScroll(page, label) {
  const overflow = await page.evaluate(() => {
    const body = document.querySelector('.app-dialog[aria-hidden="false"] #user-cl-name').closest(".app-dialog__body");
    return body.scrollWidth - body.clientWidth;
  });
  assert.ok(overflow <= 0, `${label}：編輯視窗橫向多出 ${overflow}px`);
}

async function verifyEditor(browser, url, boot) {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await boot(page, url);
    await load(page);

    // 開啟後直接儲存，資料不變。
    for (const { id } of LIBRARY) {
      const before = await record(page, id);
      await openEditor(page, id);
      await saveEditor(page);
      assert.deepEqual(await record(page, id), before, `${id} 重存`);
    }

    await openEditor(page, OATH);
    await openFold(page, "#user-cl-casting");
    assert.equal(await page.locator("#user-cl-casting-prepared-mode").inputValue(), "formula");
    assert.equal(await page.locator("#user-cl-casting-start").inputValue(), "2");
    assert.equal(await page.locator("#user-cl-casting-formula").inputValue(), "max(1,〔備法底數〕+{魅力})");
    assert.equal(await page.locator("#user-cl-casting-prepared-2").isVisible(), false);
    await noSidewaysScroll(page, "公式");
    // 目前的角色沒有這個職業，只是無法試算，不是寫錯。
    await page.locator("#user-cl-casting-formula").fill("max(1,{職業等級})");
    await page.locator(".user-content-field", { has: page.locator("#user-cl-casting-formula") })
      .locator(".user-formula-preview", { hasText: "目前無法試算：缺少「{職業等級}」的數值。" }).waitFor();
    await page.locator("#user-cl-casting-formula").fill("max(1,〔備法底數〕+{魅力})");

    // 切換寫法時兩邊填過的內容都留著。
    await page.locator("#user-cl-casting-prepared-mode").selectOption("levels");
    assert.equal(await page.locator("#user-cl-casting-formula").isVisible(), false);
    await page.locator("#user-cl-casting-prepared-2").fill("3");
    await noSidewaysScroll(page, "逐級數字");
    await page.locator("#user-cl-casting-prepared-mode").selectOption("formula");
    assert.equal(await page.locator("#user-cl-casting-formula").inputValue(), "max(1,〔備法底數〕+{魅力})");
    await dialog(page).getByText("逐級數字還留在這個視窗，儲存時只存公式。", { exact: true }).waitFor();
    await page.locator("#user-cl-casting-prepared-mode").selectOption("levels");
    assert.equal(await page.locator("#user-cl-casting-prepared-2").inputValue(), "3");
    await dialog(page).getByText("公式還留在這個視窗，儲存時只存逐級數字。", { exact: true }).waitFor();

    // 公式不能用法術命中與法術 DC；戲法不能早於開始施法的等級。
    await page.locator("#user-cl-casting-prepared-mode").selectOption("formula");
    await page.locator("#user-cl-casting-formula").fill("{法術DC}");
    await dialog(page).getByRole("button", { name: "儲存職業", exact: true }).click();
    assert.equal(await page.locator("#user-cl-casting-formula").getAttribute("aria-invalid"), "true");
    await page.locator("#user-cl-casting-formula").fill("max(1,{職業等級}+{魅力})");
    await page.locator("#user-cl-casting-start").selectOption("3");
    await page.locator("#user-cl-casting-cantrips-1").fill("2");
    await dialog(page).getByRole("button", { name: "儲存職業", exact: true }).click();
    assert.equal(await page.locator("#user-cl-casting-cantrips-1").getAttribute("aria-invalid"), "true");
    await page.locator("#user-cl-casting-cantrips-1").fill("");
    await saveEditor(page);
    assert.deepEqual((await record(page, OATH)).spellcasting.prepared, [{ level: 3, value: { formula: "max(1,{職業等級}+{魅力})" } }]);

    // 逐級數字：第一個有填的等級就是開始施法的等級；全部留空會擋下。
    await openEditor(page, LATE);
    await openFold(page, "#user-cl-casting");
    await page.locator("#user-cl-casting-prepared-2").fill("");
    await page.locator("#user-cl-casting-prepared-5").fill("");
    await dialog(page).getByRole("button", { name: "儲存職業", exact: true }).click();
    assert.equal(await page.locator("#user-cl-casting-prepared-1").getAttribute("aria-invalid"), "true");
    await page.locator("#user-cl-casting-prepared-3").fill("3");
    await dialog(page).getByText("從職業 3 級開始施法。", { exact: false }).waitFor();
    await saveEditor(page);
    assert.deepEqual((await record(page, LATE)).spellcasting.prepared, [{ level: 3, value: 3 }]);

    // 指名武器在編輯器加入與移除。
    await openEditor(page, EDGE);
    await openFold(page, "#user-cl-starting-weapon-items-add");
    await openFold(page, "#user-cl-mc-weapon-items-add");
    await page.locator("#user-cl-starting-weapon-items-add").selectOption("短弓");
    await dialog(page).getByRole("button", { name: "移除刺劍", exact: true }).click();
    await dialog(page).getByRole("button", { name: "移除長弓", exact: true }).click();
    await noSidewaysScroll(page, "指名武器");
    await saveEditor(page);
    const edge = await record(page, EDGE);
    assert.deepEqual(edge.proficiencies.weapons, { categories: ["simple"], items: ["長劍", "短弓"] });
    assert.equal(edge.multiclass.proficiencies?.weapons, undefined);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifyClassCasting2014(browser, url, { boot }) {
  await verifySheet(browser, url, boot);
  await verifyEditor(browser, url, boot);
  console.log("自創主職：公式準備數、晚開始施法、兼職取整與指名武器的角色卡和編輯器通過。");
}

module.exports = { verifyClassCasting2014 };
