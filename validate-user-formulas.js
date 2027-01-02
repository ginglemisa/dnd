"use strict";
const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright");
const { serve } = require("./tools/performance/server");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet } = require("./tools/regression-workspace");
const sample = {
  id: "user-cl-star0001", name: "星術師", shortName: { medium: "星術", narrow: "星", pdf: "星" }, hitDie: 8, primaryAbility: { all: ["智力"] }, saves: ["敏捷", "智力"],
  skills: { choose: 2, from: ["察覺", "求生", "運動"] }, proficiencies: {}, multiclass: {}, subclassLevels: [3],
  spellcasting: { progression: "none" }, featureSeq: 1, features: [{ n: 1, level: 1, name: "星力", text: "上限為點。",
    grants: { acBonus: { value: 2 }, speedBonus: { value: 10 } },
    optionSet: { mode: "learn", count: 1, itemSeq: 3,
      items: ["星風", "彗星", "光芒"].map((name, i) => ({ n: i + 1, name, text: name + "效果" })) }
  }]
};

// 掛載真實編輯器與彈窗。只有建立第一件測試作品使用 API，其餘操作都走編輯表單。
async function open(page, url) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await gotoWorkspaceSheet(page, url);
  const close = page.locator("#legal-close-btn");
  if (await close.isVisible()) await close.click();
  return errors;
}

const named = (container, name) => container.getByRole("button", { name, exact: true });
const title = box => box.locator("summary").first();
const formulaRow = box => box.locator(".user-formula-row").last();
async function define(box, name, expr) {
  await named(box, "＋ 新增公式").click();
  const row = formulaRow(box);
  await row.getByLabel("公式名稱").fill(name);
  await row.getByLabel("算式或骰式").fill(expr);
  return row;
}

async function fits(node) {
  assert.equal(await node.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, "窄視窗內公式欄位應可換列");
}

async function verifyBonuses(form) {
  const ac = form.locator('[data-grant="acBonus"]');
  const speed = form.locator('[data-grant="speedBonus"]');
  const count = form.locator("#user-cl-optionset-count-kind-1");
  for (const field of [ac, speed, count]) await field.evaluate(el => { el.closest("details").open = true; });
  await named(ac, "編輯AC 加值").click();
  await ac.locator('select[aria-label="AC 加值"]').selectOption("formula");
  await ac.locator("input[data-formula-field]").fill("{熟練}");
  const acTools = ac.locator(".user-formula-tools");
  await acTools.locator("button").first().click();
  assert.equal(await acTools.locator("button").filter({ hasText: /法術DC|法術命中|智力值|智力DC|消耗骰/ }).count(), 0);
  assert.equal(await acTools.locator("button").filter({ hasText: "〔星力值〕" }).count(), 1);
  await named(speed, "編輯速度加值").click();
  await speed.locator('input[type="checkbox"][id$="-use-formula"]').check();
  await speed.locator("input[data-formula-field]").fill("{熟練}*5");
  await count.selectOption("formula");
  const picks = form.locator("#user-cl-optionset-formula-1");
  await picks.fill("min(3,{熟練})");
  const countTools = picks.locator("..").locator(".user-formula-tools");
  await countTools.locator("button").first().click();
  assert.equal(await countTools.locator("button").filter({ hasText: /智力|星力值|護盾值|消耗骰/ }).count(), 0);
  assert.equal(await countTools.locator("button").filter({ hasText: "{熟練}" }).count(), 1);
}

async function verifyClass(page) {
  const added = await page.evaluate(record => UserContent.replaceLibrary({ version: 2, classes: [record] }), sample);
  assert.equal(added.ok, true);
  const form = page.locator(".user-class-form");
  const box = form.locator(".user-formulas");
  const edit = () => page.evaluate(id => { void UserClassEditor.open({ classId: id }); }, sample.id);
  await edit();
  await title(box).click();
  await define(box, "星力上限", "{職業等級}+{智力}");
  const row = box.locator(".user-formula-row").first();
  await box.locator("select").selectOption("manual");
  await box.getByLabel("職業等級").fill("11");
  await box.getByLabel("智力值").fill("18");
  await row.getByRole("checkbox").check();
  assert.equal(await row.locator(".user-formula-preview").textContent(), "試算：15");
  await row.getByText("查看 1～20 級").click();
  await row.locator(".user-formula-level").nth(19).waitFor();
  assert.equal(await row.locator(".user-formula-level span").nth(10).textContent(), "15");
  const input = form.locator("#user-cl-feature-1-text");
  await input.evaluate(el => {
    el.closest("details").open = true;
    el.setSelectionRange(3, 3);
  });
  const trigger = form.locator('[aria-controls="user-cl-feature-1-text-name-tips"]');
  const tips = form.locator("#user-cl-feature-1-text-name-tips");
  await trigger.click();
  await tips.locator("button.user-name-chip").filter({ hasText: "星力上限" }).click();
  assert.equal(await input.inputValue(), "上限為〔星力上限〕點。");
  const name = row.getByLabel("公式名稱");
  await name.click();
  await name.fill("星力值");
  await row.getByLabel("算式或骰式").focus();
  assert.equal(await input.inputValue(), "上限為〔星力值〕點。");
  await named(row, "刪除公式").click();
  assert.match(await box.locator('[role="alert"]').textContent(), /仍有引用/);
  await input.evaluate(el => el.setSelectionRange(0, 0));
  await trigger.click();
  await named(tips, "＋ 新增公式並插入").click();
  const nested = page.locator(".user-formula-inputs.user-content-form");
  await nested.getByLabel("公式名稱").fill("護盾值");
  await nested.getByLabel("算式或骰式").fill("〔星力值〕/2");
  await named(page, "加入並插入").click();
  await nested.waitFor({ state: "detached" });
  assert.equal(await input.inputValue(), "〔護盾值〕上限為〔星力值〕點。");
  assert.deepEqual(await input.evaluate(el => [el === document.activeElement, el.selectionStart]), [true, 5]);
  const use = await define(box, "消耗骰", "{本次消耗}d6");
  await box.getByLabel("本次消耗").fill("4");
  assert.equal(await use.locator(".user-formula-preview").textContent(), "試算：4d6");
  await named(use, "上移").click();
  assert.equal(await page.evaluate(id => UserContent.getClassRecord(id).formulas, sample.id), undefined);
  const detail = form.locator(".user-subclass-feature").first();
  const source = detail.locator("#user-cl-feature-1-uses-source");
  await source.evaluate(el => { el.closest("details").open = true; });
  await source.selectOption("formula");
  const cap = detail.getByLabel("使用上限公式", { exact: true });
  const capTools = cap.locator("..").locator(".user-formula-tools");
  await capTools.locator("button").first().click();
  assert.equal(await capTools.locator("button").filter({ hasText: /消耗骰|本次消耗/ }).count(), 0);
  await capTools.locator("button").filter({ hasText: "〔星力值〕" }).click();
  assert.equal(await cap.inputValue(), "〔星力值〕");
  const addAction = detail.getByText("＋ 新增快捷按鈕", { exact: true });
  await addAction.evaluate(el => { el.closest("details").open = true; });
  await addAction.click();
  const dice = detail.locator('input[data-formula-field="dice"]').first();
  await dice.fill("1d8+{智力}");
  assert.match(await dice.locator("..").locator(".user-content-counter").textContent(), /／40$/);
  await dice.fill("ceil({職業等級}/4)d6+{智力}");
  assert.match(await dice.locator("..").locator(".user-content-counter").textContent(), /／120$/);
  assert.equal(await detail.locator(".user-content-dice-preview:visible").first().textContent(), "試算會擲：3d6+4");
  await dice.fill("1d8+〔護盾值〕");
  assert.equal(await detail.locator(".user-content-dice-preview:visible").first().textContent(), "試算會擲：1d8+7");
  await verifyBonuses(form);
  await fits(form);
  await named(page, "儲存職業").click();
  await form.waitFor({ state: "detached" });
  const stored = await page.evaluate(id => UserContent.getClassRecord(id), sample.id);
  assert.deepEqual(stored.formulas.map(entry => entry.n), [1, 3, 2]);
  assert.equal(stored.formulas[2].expr, "〔#1〕/2");
  assert.equal(stored.features[0].text, "〔#2〕上限為〔#1〕點。");
  assert.equal(stored.features[0].resource.uses.formula, "〔#1〕");
  assert.equal(stored.features[0].actions[0].dice, "1d8+〔#2〕");
  assert.equal(stored.features[0].grants.acBonus.value.formula, "{熟練}");
  assert.equal(stored.features[0].grants.speedBonus.value.formula, "{熟練}*5");
  assert.equal(stored.features[0].optionSet.count.formula, "min(3,{熟練})");
  await edit();
  assert.equal(await form.locator('[data-grant="acBonus"] input[data-formula-field]').inputValue(), "{熟練}");
  assert.equal(await form.locator('[data-grant="speedBonus"] input[data-formula-field]').inputValue(), "{熟練}*5");
  assert.equal(await form.locator("#user-cl-optionset-formula-1").inputValue(), "min(3,{熟練})");
  assert.equal(await input.inputValue(), "〔護盾值〕上限為〔星力值〕點。");
  await title(box).click();
  await title(row).click();
  await row.getByLabel("算式或骰式").fill("〔護盾值〕");
  await named(page, "儲存職業").click();
  assert.match(await box.locator('[role="alert"]').textContent(), /循環/);
  await row.getByLabel("算式或骰式").fill("{職業等級}+{智力}");
  await named(page, "儲存職業").click();
  await form.waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(id => UserContent.getClassRecord(id), sample.id), stored);
}

async function verifyShared(page) {
  await page.evaluate(() => { void UserContent.openSubclassEditor(); });
  const sub = page.locator('[data-formula-editor="subclass"]');
  await sub.locator("#user-sc-name").fill("星界行者");
  await sub.locator("#user-sc-short-name").fill("星界");
  await sub.locator("#user-sc-class").selectOption(sample.id);
  await sub.locator("#user-sc-feature-name-1").fill("暗星");
  const text = sub.locator("#user-sc-feature-text-1");
  await text.fill("可使用次數為");
  await sub.locator('[aria-controls="user-sc-feature-text-1-name-tips"]').click();
  const refs = sub.locator("#user-sc-feature-text-1-name-tips button").filter({ hasText: "主職・" });
  assert.equal(await refs.count(), 1);
  await refs.click();
  assert.equal(await text.inputValue(), "可使用次數為〔主職・星力值〕");
  await named(page, "儲存子職").click();
  await sub.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => UserContent.getSubclasses()[0].features[0].text), "可使用次數為〔主職・#1〕");
  await page.evaluate(id => { void UserClassEditor.open({ classId: id }); }, sample.id);
  const box = page.locator(".user-formulas");
  await title(box).click();
  const row = box.locator(".user-formula-row").first();
  await title(row).click();
  await row.getByRole("checkbox").click();
  assert.equal(await row.getByRole("checkbox").isChecked(), true);
  assert.match(await box.locator('[role="alert"]').textContent(), /星界行者/);
  await named(page, "取消").click();
  await box.waitFor({ state: "detached" });
  await page.evaluate(() => { void UserContent.openOptionLibraryEditor(); });
  const library = page.locator('[data-formula-editor="library"]');
  await library.locator("#user-ol-target").selectOption(sample.id);
  await title(box).click();
  assert.match(await box.locator(".user-formula-shared").innerText(), /主職・星力值/);
}

async function verifySpell(page) {
  await page.evaluate(() => { void TabletopCustomSpells.openEditor(); });
  const spell = page.locator('[data-formula-editor="spell"]');
  await spell.locator("#tabletop-custom-spell-nameZh").fill("流星迴響");
  await spell.locator("#tabletop-custom-spell-level").selectOption("2");
  await spell.locator("#tabletop-custom-spell-description").fill("造成〔星火〕傷害。");
  await spell.getByLabel("不加入任何職業的法術清單").check();
  const box = spell.locator(".user-formulas");
  await title(box).click();
  await define(box, "星火", "{法術環階}d6+2");
  await box.locator("select").selectOption("manual");
  await box.getByLabel("法術環階").fill("5");
  const resolution = spell.locator(".tabletop-resolution-editor");
  await title(resolution).click();
  await named(resolution, "＋ 新增步驟").click();
  await resolution.locator('[aria-label="數值"]').selectOption("expr");
  await named(resolution, "結算公式插入公式或數值").click();
  await resolution.locator("button.user-name-chip").filter({ hasText: "星火" }).click();
  const expression = resolution.locator('[aria-label="數值或骰式公式"]');
  assert.equal(await expression.inputValue(), "〔星火〕");
  assert.equal(await resolution.locator(".user-formula-preview:visible").textContent(), "試算：5d6+2");
  await fits(spell);
  await named(page, "新增法術").click();
  await spell.waitFor({ state: "detached" });
  const stored = await page.evaluate(() => UserContent.getSpells()[0]);
  assert.equal(stored.description, "造成〔#1〕傷害。");
  assert.equal(stored.resolution[0].effect.amountFormula, "〔#1〕");
  assert.equal(stored.formulas[0].expr, "{法術環階}d6+2");
  await page.evaluate(id => { void TabletopCustomSpells.openEditor(id); }, stored.spellId);
  assert.equal(await expression.inputValue(), "〔星火〕");
  await named(page, "取消").click();
  await spell.waitFor({ state: "detached" });
}

async function verifyCreature(page) {
  await page.evaluate(() => { void UserContent.openCreatureEditor(); });
  const form = page.locator('[data-formula-editor="creature"]');
  const box = form.locator(".user-formulas");
  await form.locator("#uc-name").fill("星辰護衛");
  await title(box).click();
  await define(box, "鋼鐵星光之祝福守護者", "11+{法術環階}");
  await box.locator("select").selectOption("manual");
  await box.getByLabel("法術環階").fill("4");
  const ac = form.locator("#uc-ac");
  const tools = ac.locator("..").locator(".user-formula-tools");
  await ac.selectText();
  await tools.locator("button").first().click();
  await tools.locator("button").filter({ hasText: "鋼鐵星光之祝福守護者" }).click();
  assert.equal(await ac.inputValue(), "〔鋼鐵星光之祝福守護者〕");
  await fits(form);
  await named(page, "儲存生物").click();
  await form.waitFor({ state: "detached" });
  const stored = await page.evaluate(() => UserContent.getLibrary().creatures[0]);
  assert.equal(stored.ac, "〔#1〕");
  await page.evaluate(id => { void UserContent.openCreatureEditor(id); }, stored.id);
  assert.equal(await ac.inputValue(), "〔鋼鐵星光之祝福守護者〕");
  await named(page, "取消").click();
  await form.waitFor({ state: "detached" });
}

async function verifyEditors(page) {
  const text = "〔#1〕次";
  const resource = { uses: { kind: "formula", formula: "〔#1〕" }, recover: { short: 0 } };
  const examples = [
    ["Feat", "feats", { id: "user-feat-star0010", name: "星之靈", type: "origin", effects: [{ name: "引導", text }], resource }],
    ["Race", "races", { id: "user-race-star0010", name: "星裔", creatureType: "人型生物", sizes: ["中型"], speed: 30,
      traitSeq: 1, traits: [{ n: 1, level: 1, name: "星華", text, resource }] }],
    ["ClassOption", "classOptions", { id: "user-co-star0010", name: "星之眼", kind: "invocation", text }],
    ["Item", "items", { id: "user-item-star0010", name: "星織衣", kind: "wondrous", rarity: "common", use: "worn", text }],
    ["OptionLibrary", "optionLibraries", { id: "user-ol-star0010", name: "星之力", shortName: "星力", attach: { kind: "class", id: "warlock" },
      picks: [{ level: 1, value: 1 }], optionSeq: 1, options: [{ n: 1, name: "星印", text }], resource: { ...resource, label: "星點" } }]
  ];
  for (const [kind, key, original] of examples) {
    const record = { ...original, formulaSeq: 1, formulas: [{ n: 1, name: "星之數", expr: "{熟練}+1" }] };
    const added = await page.evaluate(data => UserContent.replaceLibrary(data), { version: 11, [key]: [record] });
    assert.equal(added.ok, true);
    await page.evaluate(([kind, id]) => { void UserContent["open" + kind + "Editor"](id); }, [kind, record.id]);
    const current = page.locator("[data-formula-editor]").first();
    const box = current.locator(".user-formulas");
    await title(box).click();
    await box.locator("select").selectOption("manual");
    await box.getByLabel("角色等級").fill("9");
    await title(box.locator(".user-formula-row")).click();
    await box.getByLabel("算式或骰式").fill("{熟練}+2");
    assert.equal(await box.locator(".user-formula-preview").textContent(), "試算：6");
    await fits(current);
    await page.getByRole("button", { name: /^儲存/ }).last().click();
    await current.waitFor({ state: "detached" });
    const stored = await page.evaluate(key => UserContent.getLibrary()[key][0], key);
    record.formulas[0].expr = "{熟練}+2";
    assert.deepEqual(stored, record);
  }
}

async function main() {
  const server = await serve();
  let browser;
  try {
    browser = await (process.argv.includes("--webkit") ? webkit : chromium).launch({ headless: true });
    for (const width of [320, 720]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce",
        hasTouch: width === 320, colorScheme: width === 320 ? "light" : "dark" });
      const errors = await open(page, server.url);
      if (width === 320) {
        await verifyEditors(page);
        await verifyCreature(page);
      }
      await verifySpell(page);
      await verifyClass(page);
      await verifyShared(page);
      assert.deepEqual(errors, []);
      await page.close();
      console.log(width + "px 共用公式編輯、試算、引用、重開與主職分享通過。");
    }
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
