"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const { chromium } = require("playwright");
require("./tools/regression-legal-notice");
const { gotoWorkspaceSheet, reloadAsOwner, openMenu } = require("./tools/regression-workspace");

// Code moved out of index.html loads in place as local scripts without defer/async.
function getExtractedPageScriptFiles(html) {
  return [...html.matchAll(/<script\b(?![^>]*\b(?:defer|async)\b)[^>]*\bsrc="(?!https?:|\/\/|data:)([^"?#]+)[^"]*"[^>]*>\s*<\/script>/gi)].map(match => match[1]);
}

async function validateSkillAbilities(browser, url) {
  const page = await browser.newPage();
  try {
    // 模擬只更動 YAML 的屬性對應，驗證分組、文字、計算與原存檔鍵會一起跟上。
    await page.route("**/core-rules.generated.js?*", async route => {
      const response = await route.fetch();
      const source = await response.text();
      await route.fulfill({ response, body: source + '\nglobalThis.CoreRules = { ...CoreRules, skills: { ...CoreRules.skills, 運動: "dex" } };' });
    });
    await gotoWorkspaceSheet(page, url);
    const result = await page.evaluate(() => {
      applyStateObject({ str: "16", dex: "8", "prof-運動": false, "exp-運動": false });
      const inputs = [...document.querySelectorAll('.skill-grid [data-calculation="skill"]')];
      const saved = collectStateObject();
      const invalid = inputs.filter(input => {
        const group = input.closest(".skill-group");
        const cell = input.closest(".skill-cell");
        const name = cell.querySelector(".skill-tip").dataset.skill;
        const ability = CoreRules.skills[name];
        const label = CoreRules.abilities[ability];
        return group.querySelector(".skill-group-mod").dataset.ability !== ability
          || group.querySelector(".skill-group-heading span").textContent !== label
          || cell.querySelector(".skill-ability").textContent !== "(" + label + ")"
          || ["skill-", "prof-", "exp-"].some(prefix => !Object.hasOwn(saved, prefix + name));
      });
      return { invalid: invalid.map(el => el.id), ids: inputs.map(el => el.id).sort(),
        expected: Object.keys(CoreRules.skills).map(name => "skill-" + name).sort(), value: saved["skill-運動"] };
    });
    assert.deepEqual(result.invalid, []);
    assert.deepEqual(result.ids, result.expected);
    assert.equal(result.value, "-1");
  } finally { await page.close(); }
}

async function validatePointBuy(page) {
  const sheetValues = () => page.evaluate(() => ["str", "dex", "con", "int", "wis", "cha"].map(key => document.getElementById(key).value));
  const originalValues = await sheetValues();
  await page.locator("#set-default-abilities").click();
  await page.locator("#ability-choice-point-buy").click();
  // Background bonus abilities come from the background content files.
  const initialBackground = await page.inputValue("#point-buy-background");
  for (const [background, open] of [["acolyte", "int,wis,cha"], ["criminal", "dex,con,int"], ["sage", "con,int,wis"], ["soldier", "str,dex,con"], ["fieldhand", "str,con,wis"], ["seeker", "con,wis,cha"], ["", ""]]) {
    await page.selectOption("#point-buy-background", background);
    assert.equal(await page.locator("#point-buy-rows .point-buy-row:not(.point-buy-row--bonus-locked)").evaluateAll(rows => rows.map(row => row.dataset.ability).join(",")), open, `${background || "no background"}: bonus abilities`);
  }
  await page.selectOption("#point-buy-background", initialBackground);
  const originalBackground = await page.inputValue("#background");
  await page.selectOption("#point-buy-background", "criminal");
  await page.locator("#point-buy-close").click();
  await page.locator("#point-buy-exit-confirm").click();
  const cancelled = await page.evaluate(async () => {
    if (!await saveAllFields()) throw new Error("save after cancelling point buy failed");
    const saved = await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id);
    return [saved.state, collectShareState()].map(data => [data.background || "", Object.hasOwn(data, "point-buy-background")]);
  });
  assert.deepEqual(cancelled, [[originalBackground, false], [originalBackground, false]]);
  await page.locator("#set-default-abilities").click();
  await page.locator("#ability-choice-point-buy").click();
  assert.equal(await page.inputValue("#point-buy-background"), initialBackground);
  assert.equal(await page.locator("#point-buy-apply").isEnabled(), true, "unused points do not disable apply");
  await page.locator("#point-buy-apply").click();
  assert.match(await page.locator("#point-buy-exit-message").textContent(), /還有 27 點未使用/);
  await page.locator("#point-buy-exit-continue").click();
  assert.deepEqual(await sheetValues(), originalValues, "cancelling under-budget apply preserves scores");
  await page.locator('[data-action="base-inc"][data-ability="str"]').click();
  await page.locator('[data-action="base-inc"][data-ability="str"]').click();
  assert.equal(await page.locator("#point-buy-remain").textContent(), "25");
  await page.locator("#point-buy-apply").click();
  assert.match(await page.locator("#point-buy-exit-message").textContent(), /還有 25 點未使用/);
  assert.deepEqual(await sheetValues(), originalValues, "scores stay unchanged before confirmation");
  await page.locator("#point-buy-exit-confirm").click();
  assert.deepEqual(await sheetValues(), ["10", "8", "8", "8", "8", "8"]);
  assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.pointBuyLastApplied.v1")).base.str), 10);
  await page.waitForFunction(() => JSON.parse(getStoredCharacterAutosave() || "{}").str === "10");
  await reloadAsOwner(page);
  await page.waitForFunction(() => document.getElementById("alignment")?.dataset.autosaveBound === "true");
  if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
  assert.deepEqual(await sheetValues(), ["10", "8", "8", "8", "8", "8"], "under-budget scores survive reload");
  await page.locator("#set-default-abilities").click();
  await page.locator("#ability-choice-point-buy").click();
  assert.equal(await page.locator("#point-buy-used").textContent(), "2", "last under-budget allocation reopens");
  await page.locator("#ability-choice-default").click();
  await page.locator('[data-default-ability-class="fighter"]').click();
  assert.equal(await page.locator("#point-buy-used").textContent(), "27");
  await page.locator("#point-buy-apply").click();
  assert.doesNotMatch(await page.locator("#point-buy-exit-message").textContent(), /未使用/, "full-budget apply has no unused-points reminder");
  await page.locator("#point-buy-exit-continue").click();
  await page.locator("#point-buy-close").click();
  await page.locator("#point-buy-exit-confirm").click();
}

async function validateDiceHistory(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  try {
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    // Include both historical formats before reloading the history reader.
    await page.evaluate(() => dndStorage.setItem("dnd.diceRollHistory.v1", JSON.stringify([
      "1d6=3",
      { label: "舊紀錄", expression: "1d20", total: 12, values: [{ value: 12, sides: 20 }] }
    ])));
    await reloadAsOwner(page);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    // 選單開著時可以直接按浮在上方的骰子，選單會先關上。
    await openMenu(page);
    assert.equal(await page.locator("#dice-system-toggle").getAttribute("aria-checked"), "true");
    await page.locator("#dice-roller-fab").click();
    assert.equal(await page.locator("#utility-menu-toggle").getAttribute("aria-expanded"), "false");
    const hint = page.locator("#dice-roller-stage .dice-roller-empty .dice-roller-hint");
    assert.equal(await hint.innerText(), "長按骰子清空，長按 ROLL 加備註。");
    await page.locator("#dice-roller-history-view").click();
    assert.equal(await hint.count(), 0);
    await page.locator("#dice-roller-total-view").click();
    assert.equal(await hint.isVisible(), true);
    await page.locator('.dice-roller-die[data-die="20"]').click();

    const roll = page.locator("#dice-roller-roll");
    const dialog = page.locator(".app-dialog");
    const input = page.locator(".app-dialog__roll-note-input");
    const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]"));
    const settledCount = async expected => {
      await page.waitForTimeout(250);
      assert.equal((await history()).length, expected);
    };
    const hold = async () => {
      await roll.hover();
      await page.mouse.down();
      await dialog.waitFor({ state: "visible" });
    };
    const shortcut = async () => {
      await roll.focus();
      await page.keyboard.press("Shift+Enter");
      await input.waitFor({ state: "visible" });
      assert.equal(await input.evaluate(element => document.activeElement === element), true);
    };

    // Cancelling before releasing the original pointer must never roll.
    await hold();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await settledCount(2);
    assert.equal(await dialog.count(), 0);
    assert.equal(await roll.evaluate(element => document.activeElement === element), true);
    await roll.click();
    await settledCount(3);
    assert.equal(await hint.count(), 0);

    // After release over the dialog there may be no click to consume the flag.
    // Both normal keyboard activation methods must still work immediately.
    for (const key of ["Enter", "Space"]) {
      const before = (await history()).length;
      await hold();
      await page.mouse.up();
      await page.locator(".app-dialog__button--secondary").click();
      await settledCount(before);
      await page.keyboard.press(key);
      await settledCount(before + 1);
    }

    const note = "調查密門 <b>文字</b>\n第二行";
    await shortcut();
    await settledCount(5);
    await input.fill(`  ${note}  `);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(".app-dialog__button--primary").evaluate(element => document.activeElement === element), true);
    await page.keyboard.press("Enter");
    await settledCount(6);
    assert.equal((await history())[0].note, note);
    await page.locator("#dice-roller-history-view").click();
    assert((await page.locator(".dice-roller-history-open").first().textContent()).includes(note));
    assert.equal(await page.locator(".dice-roller-history-open b").count(), 0);
    await page.locator(".dice-roller-history-open").first().click();
    assert((await page.locator(".dice-roller-detail-expression").textContent()).includes(note));

    await shortcut();
    await page.keyboard.press("Escape");
    await settledCount(6);
    await shortcut();
    await page.locator(".app-dialog__button--primary").click();
    await settledCount(7);
    assert.equal((await history())[0].note, "");

    // Exercise a real touch pointer sequence, including implicit capture.
    const cdp = await page.context().newCDPSession(page);
    const rect = await roll.boundingBox();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }] });
    await dialog.waitFor({ state: "visible" });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await input.fill("觸控備註");
    await page.locator(".app-dialog__button--primary").tap();
    await settledCount(8);
    assert.equal((await history())[0].note, "觸控備註");

    await reloadAsOwner(page);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    await page.locator("#dice-roller-fab").click();
    await page.locator("#dice-roller-history-view").click();
    assert((await page.locator(".dice-roller-history-open").first().textContent()).includes("觸控備註"));
    assert((await page.locator(".dice-roller-history").textContent()).includes(note));
    assert.equal(await page.locator(".dice-roller-history-entry.is-legacy").textContent(), "1d6=3");
    assert((await page.locator(".dice-roller-history-open").last().textContent()).includes("舊紀錄：1d20=12"));
    assert.deepEqual(errors, []);
    await cdp.detach();
    console.log("Dice history: pointer/keyboard/touch notes, cancellation, focus and legacy reload passed.");
  } finally {
    await page.close();
  }
}

async function validateManualDice(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, reducedMotion: "reduce" });
  try {
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await gotoWorkspaceSheet(page, url);
    await page.locator("#dice-roller-fab").click();
    const die = sides => page.locator(`.dice-roller-die[data-die="${sides}"]`);
    const modes = page.locator(".dice-roller-modes");
    const high = modes.getByRole("button", { name: "優勢" });
    const low = modes.getByRole("button", { name: "劣勢" });
    const reroll = page.locator(".dice-roller-reroll");
    const damage = page.locator("button.dice-roller-result");
    const total = page.locator("#dice-roller-total-value");
    const history = () => page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")));
    const roll = async (dice, partial = false) => {
      await page.evaluate(dice => {
        const original = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = values => {
          values[0] = dice.shift() - 1;
          if (!dice.length) crypto.getRandomValues = original;
          return values;
        };
      }, dice);
      await (partial ? reroll : page.locator("#dice-roller-roll")).tap();
      await page.locator(".dice-roller-result").first().waitFor();
      return (await history())[0];
    };
    assert.equal(await modes.isVisible(), false);
    await die(20).tap();
    await die(20).tap();
    assert.equal((await roll([18, 17])).total, 35);
    await high.tap();
    const advantage = await roll([18, 17, 6, 2]);
    assert.equal(advantage.total, 24, "each pair keeps one D20");
    assert.deepEqual(advantage.values.map(die => die.value), [18, 17, 6, 2]);
    assert.deepEqual(await page.locator(".dice-roller-result > :first-child").allTextContents(), ["18", "6"]);
    assert.deepEqual(await page.locator(".dice-roller-result s").allTextContents(), ["17", "2"]);
    assert.equal(await damage.count(), 0);
    assert.equal(await high.getAttribute("aria-pressed"), "true");
    await low.tap();
    assert.equal(await high.getAttribute("aria-pressed"), "false");
    const disadvantage = await roll([18, 17, 6, 6]);
    assert.equal(disadvantage.total, 23);
    assert.deepEqual(disadvantage.values.map(die => Boolean(die.dropped)), [true, false, false, true]);
    await low.tap();
    assert.equal(await low.getAttribute("aria-pressed"), "false");
    await high.tap();
    for (const sides of [8, 6, 6, 4]) await die(sides).tap();
    const mixed = await roll([18, 17, 6, 2, 5, 3, 1, 4]);
    assert.equal(mixed.total, 37);
    assert.deepEqual(await damage.locator(".dice-roller-result-info").allTextContents(), ["D8", "D6", "D6", "D4"]);
    await damage.nth(1).tap();
    await damage.nth(2).press("Space");
    assert.equal(await total.textContent(), "33");
    assert.equal(await reroll.textContent(), "重擲 2 顆");
    assert.equal((await history()).length, 4, "excluding dice edits the same roll");
    assert.equal((await history())[0].originalTotal, 37);
    const optionFont = await high.evaluate(node => getComputedStyle(node).fontSize);
    for (const [width, height] of [[320, 568], [360, 800], [414, 896], [720, 1024], [768, 1024], [1024, 768], [568, 320]]) {
      await page.setViewportSize({ width, height });
      const layout = await page.locator(".dice-roller-card").evaluate(async card => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const controls = [...card.querySelectorAll(".dice-roller-option, button.dice-roller-result")];
        const panels = [...card.querySelectorAll(".dice-roller-header, .dice-roller-results, .dice-roller-total, .dice-roller-controls")];
        return {
          fit: panels.every(node => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1),
          usable: controls.every(button => button.offsetWidth >= 44 && button.offsetHeight >= 44),
          font: getComputedStyle(card.querySelector(".dice-roller-option")).fontSize,
          labels: controls.filter(node => node.matches(".dice-roller-option")).map(node => node.textContent).sort()
        };
      });
      assert.deepEqual(layout, { fit: true, usable: true, font: optionFont, labels: ["優勢", "劣勢", "重擲 2 顆"] }, `manual controls at ${width}px`);
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator("#dice-roller-history-view").click();
    assert.equal(await reroll.isVisible(), false);
    await page.locator(".dice-roller-history-open").first().click();
    assert.equal(await page.locator(".dice-roller-detail-results .dice-roller-pair").count(), 2);
    assert.match(await page.locator(".dice-roller-detail-expression").textContent(), /原始總和 37/);
    await page.locator(".dice-roller-detail-back").click();
    await page.locator("#dice-roller-total-view").click();
    await damage.nth(1).tap();
    await damage.nth(2).tap();
    assert.equal(await reroll.isVisible(), false);
    assert.deepEqual((await history())[0], mixed);

    await damage.first().tap();
    await damage.last().tap();
    await die(20).press("Delete");
    assert.equal(await modes.isVisible(), false);
    await die(10).tap();
    const partial = await roll([8, 2], true);
    assert.deepEqual(partial.values.map(die => die.value), [18, 17, 6, 2, 8, 3, 1, 2]);
    assert.equal(partial.total, 38);
    assert.equal(partial.label, "重擲 2 顆");
    assert.equal(partial.originalTotal, undefined);
    assert.equal((await history())[1].total, 28);
    assert.equal(await reroll.isVisible(), false);
    await die(20).tap();
    assert.equal(await high.getAttribute("aria-pressed"), "false");
    await die(100).tap();
    await die(12).tap();
    await damage.first().tap();
    const next = await roll([100, 20, 12, 10, 8, 6, 6, 4]);
    assert.equal(next.total, 166);
    assert.equal(await damage.count(), 6, "only D4 through D12 are editable");
    assert.equal(await reroll.isVisible(), false);
    await high.tap();
    await page.locator("#dice-roller-clear").tap();
    assert.equal(await modes.isVisible(), false);
    await die(6).tap();
    await roll([4]);
    await damage.first().tap();
    assert.equal(await total.textContent(), "0");
    assert.equal(await page.locator(".dice-roller-result-info").count(), 0);
    await reloadAsOwner(page);
    await page.locator("#dice-roller-fab").click();
    await page.locator("#dice-roller-history-view").click();
    const rows = page.locator(".dice-roller-history-open");
    assert.match(await rows.first().textContent(), /原始總和 4/);
    assert.equal(await rows.nth(2).locator(".dice-roller-pair").count(), 2);
    assert.deepEqual(errors, []);
    console.log("Manual dice: D20 pairs, mixed rolls, exclusion, selective reroll, history and touch layouts passed.");
  } finally {
    await page.close();
  }
}

async function main() {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (match[1].trim()) new vm.Script(match[1]);
  }
  for (const file of getExtractedPageScriptFiles(html)) {
    new vm.Script(fs.readFileSync(path.join(__dirname, file), "utf8"), { filename: file });
  }
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(__dirname, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(__dirname + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
      if (error) return res.writeHead(404).end();
      res.setHeader("Content-Type", { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" }[path.extname(file)] || "application/octet-stream");
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.addInitScript(() => { try { if (localStorage.getItem("dnd.diceSystemEnabled.v1") === null) localStorage.setItem("dnd.diceSystemEnabled.v1", "false"); } catch {} });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    const url = `http://127.0.0.1:${server.address().port}/?analytics=owner`;
    if (!process.argv.includes("--dice-only")) await validateSkillAbilities(browser, url);
    await gotoWorkspaceSheet(page, url);
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    if (process.argv.includes("--point-buy-only")) {
      await validatePointBuy(page);
      assert.deepEqual(errors, []);
      console.log("Point buy: under-budget reminder, cancellation, confirmed apply, autosave and last allocation restore passed.");
      return;
    }
    await validateDiceHistory(browser, url);
    await validateManualDice(browser, url);
    if (process.argv.includes("--dice-only")) {
      assert.deepEqual(errors, []);
      return;
    }
    // A fresh context prevents point-buy autosave from changing ability-roll fixtures.
    const pointBuy = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    pointBuy.on("pageerror", error => errors.push(String(error)));
    try {
      await gotoWorkspaceSheet(pointBuy, url);
      if (await pointBuy.locator("#legal-ack-btn").isVisible()) await pointBuy.locator("#legal-ack-btn").click();
      await validatePointBuy(pointBuy);
      console.log("Point buy: reminder, cancellation, apply, autosave and restore passed.");
    } finally { await pointBuy.close(); }
    await page.locator("#set-default-abilities").click();
    const choices = await page.locator(".ability-choice-actions button").evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    assert.equal(choices[0].top, choices[1].top);
    assert(choices[0].right < choices[1].left);
    await page.evaluate(() => {
      const original = crypto.getRandomValues.bind(crypto);
      const dice = [6,6,6,1, 5,5,5,1, 5,5,5,2, 4,4,4,1, 3,3,3,1, 1,1,1,1];
      crypto.getRandomValues = values => {
        values[0] = dice.shift() - 1;
        if (!dice.length) crypto.getRandomValues = original;
        return values;
      };
    });
    await page.locator("#ability-choice-roll").click();
    await page.locator("#dice-roller-close").focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "dice-roller-total-view", "focus stays in the modal");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "dice-roller-close");
    assert.equal(await page.evaluate(() => DiceRoller.isEnabled()), false, "explicit ability roll does not change the global dice preference");
    assert.equal(await page.locator(".dice-ability-results strong").count(), 0, "opening the modal does not reveal results");
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length), 0);
    await page.waitForFunction(() => {
      const canvas = document.querySelector(".dice-ability-art canvas");
      return canvas && canvas.getContext("2d").getImageData(180, 180, 1, 1).data[3] > 0;
    });
    const still = await page.locator(".dice-ability-art canvas").evaluate(canvas => canvas.toDataURL());
    await page.waitForTimeout(250);
    assert.equal(await page.locator(".dice-ability-art canvas").evaluate(canvas => canvas.toDataURL()), still, "invitation image stays still");
    if (process.env.DND_ABILITY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_ABILITY_SCREENSHOT_DIR, "ability-invitation.png") });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(".dice-ability-start").click();
    assert.equal(await page.locator(".dice-ability-art img").count(), 1);
    await page.waitForTimeout(900);
    assert.equal(await page.locator(".dice-ability-results strong").count(), 0, "animation does not reveal results early");
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").length), 0);
    await page.waitForFunction(() => document.querySelectorAll(".dice-ability-results strong").length === 6);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(await page.locator(".dice-ability-results strong").allTextContents(), ["18", "15", "15", "12", "9", "3"]);
    const selects = page.locator(".dice-ability-assignments select");
    await selects.nth(0).selectOption("1");
    assert.deepEqual(await selects.nth(1).locator("option").allTextContents(), ["選數值", "18", "15", "12", "9", "3"]);
    await selects.nth(1).selectOption("2");
    assert.equal(await selects.nth(2).locator("option").filter({ hasText: /^15$/ }).count(), 0, "both copies of 15 are consumed");
    await selects.nth(0).selectOption("");
    assert.equal(await selects.nth(2).locator("option").filter({ hasText: /^15$/ }).count(), 1, "clearing releases one copy");
    await selects.nth(1).selectOption("");
    for (let i = 0; i < 6; i++) await selects.nth(i).selectOption(String(i));
    const bonuses = page.locator(".dice-ability-bonuses select");
    for (const [i, key] of ["str", "dex"].entries()) await bonuses.nth(i).selectOption(key);
    assert.equal(await bonuses.nth(1).locator('option[value="str"]').count(), 0, "background attributes must differ");
    await page.locator('input[name="ability-bonus-pattern"][value="2,1,0"]').check();
    assert.equal(await bonuses.nth(2).isHidden(), true, "+2/+1 hides the unused third background attribute");
    assert.equal(await bonuses.nth(2).isDisabled(), true, "the unused background attribute is not interactive");
    assert.equal(await page.locator(".dice-ability-apply").isEnabled(), true, "+2/+1 only requires two background attributes");
    assert.equal(await page.locator(".dice-ability-status").textContent(), "力量 20 · 敏捷 16 · 體質 15 · 智力 12 · 感知 9 · 魅力 3");
    await page.locator('input[name="ability-bonus-pattern"][value="1,1,1"]').check();
    assert.equal(await bonuses.nth(2).isVisible(), true, "+1/+1/+1 restores the third background attribute");
    assert.equal(await page.locator(".dice-ability-apply").isDisabled(), true, "+1/+1/+1 requires all three background attributes");
    await bonuses.nth(2).selectOption("con");
    assert.equal(await page.locator(".dice-ability-status").textContent(), "力量 19 · 敏捷 16 · 體質 16 · 智力 12 · 感知 9 · 魅力 3");
    await page.locator('input[name="ability-bonus-pattern"][value="2,1,0"]').check();
    assert.equal(await page.locator(".dice-ability-status").textContent(), "力量 20 · 敏捷 16 · 體質 15 · 智力 12 · 感知 9 · 魅力 3");
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      for (const [width, height] of [[390, 844], [320, 568], [1280, 800], [844, 390]]) {
        await page.setViewportSize({ width, height });
        const layout = await page.evaluate(() => {
          const stage = document.getElementById("dice-roller-stage");
          const resultRects = [...document.querySelectorAll(".dice-ability-results strong")].map(el => el.getBoundingClientRect().toJSON());
          return { overflow: stage.scrollWidth > stage.clientWidth, stageHeight: stage.clientHeight, contentHeight: stage.scrollHeight, resultRects };
        });
        assert.equal(layout.overflow, false, `${theme} ${width}: no horizontal scroll`);
        assert.equal(layout.resultRects[0].top, layout.resultRects[1].top);
        assert.equal(layout.resultRects[0].top, layout.resultRects[2].top);
        assert.equal(layout.resultRects[3].top, layout.resultRects[5].top);
        assert(layout.resultRects[3].top > layout.resultRects[0].top);
        if (process.env.DND_ABILITY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_ABILITY_SCREENSHOT_DIR, `ability-${theme}-${width}.png`) });
        if (height >= 800) assert(layout.contentHeight <= layout.stageHeight, `${theme} ${width}: form fits at normal height ${JSON.stringify(layout)}`);
        await page.locator(".dice-ability-apply").scrollIntoViewIfNeeded();
        const button = await page.locator(".dice-ability-apply").boundingBox();
        assert(button.y >= 0 && button.y + button.height <= height, "apply remains reachable on short screens");
        await page.locator("#dice-roller-stage").evaluate(el => { el.scrollTop = 0; });
      }
    }
    await page.locator("#dice-roller-history-view").click();
    assert.equal(await page.locator(".dice-roller-history-entry").count(), 6);
    assert.equal(await page.locator(".dice-ability-history-dice > span").count(), 24);
    assert.equal(await page.locator(".dice-ability-history-dice .is-dropped").count(), 6);
    const history = await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1")));
    for (const entry of history) {
      assert.equal(entry.values.length, 4);
      assert.equal(entry.values.filter(die => die.dropped).length, 1, "ties discard exactly one die");
      assert.equal(entry.total, entry.values.reduce((sum, die) => sum + die.value, 0) - Math.min(...entry.values.map(die => die.value)));
    }
    await page.locator(".dice-roller-history-open").first().click();
    assert.equal(await page.locator(".dice-roller-detail-result").count(), 4);
    assert.equal(await page.locator(".dice-roller-detail-result.is-dropped").count(), 1);
    assert.equal(await page.locator("#dice-roller-total-value").textContent(), "18");
    await page.locator(".dice-roller-detail-back").click();
    await page.locator("#dice-roller-total-view").click();
    assert.equal(await selects.nth(0).inputValue(), "0");
    assert.equal(await bonuses.nth(0).inputValue(), "str");
    // Leaving the modal keeps the last rolls and choices until the player re-rolls.
    const openAbilityRoll = async () => {
      await page.locator("#set-default-abilities").click();
      await page.locator("#ability-choice-roll").click();
      await page.locator(".dice-ability-form").waitFor();
    };
    const formState = () => page.evaluate(() => ({
      results: [...document.querySelectorAll(".dice-ability-results strong")].map(el => el.textContent),
      assignments: [...document.querySelectorAll(".dice-ability-assignments select")].map(el => el.value),
      pattern: document.querySelector('input[name="ability-bonus-pattern"]:checked').value,
      bonuses: [...document.querySelectorAll(".dice-ability-bonuses select")].map(el => el.value),
      start: document.querySelectorAll(".dice-ability-start").length,
      reroll: !document.querySelector(".dice-ability-reroll").hidden,
      status: document.querySelector(".dice-ability-status").textContent
    }));
    const rolledState = {
      results: ["18", "15", "15", "12", "9", "3"], assignments: ["0", "1", "2", "3", "4", "5"], pattern: "2,1,0", bonuses: ["str", "dex", ""],
      start: 0, reroll: true, status: "力量 20 · 敏捷 16 · 體質 15 · 智力 12 · 感知 9 · 魅力 3"
    };
    assert.deepEqual(await formState(), rolledState);
    await page.keyboard.press("Escape");
    await openAbilityRoll();
    assert.deepEqual(await formState(), rolledState, "closing and reopening restores rolls and choices");
    assert.equal(await page.evaluate(() => APP_STORAGE_KEYS.includes("dnd.abilityRollLast.v1")), true, "clear records resets the remembered ability roll");
    const rerollBox = await page.locator(".dice-ability-reroll").boundingBox();
    const hintBox = await page.locator(".dice-ability-hint").boundingBox();
    const formBox = await page.locator(".dice-ability-form").boundingBox();
    assert(Math.abs(rerollBox.y + rerollBox.height / 2 - (hintBox.y + hintBox.height / 2)) < 4, "re-roll sits on the hint row");
    assert(Math.abs(rerollBox.x + rerollBox.width - (formBox.x + formBox.width)) < 2, "re-roll sits at the right edge");
    const quickBuildEntry = page.locator("#help-quick-build-btn");
    assert.equal(await quickBuildEntry.isVisible(), true, "a blank character offers quick build");
    await page.locator(".dice-ability-apply").click();
    assert.equal(await quickBuildEntry.isVisible(), false, "rolled scores hide the quick build entry");
    const expected = ["20", "16", "15", "12", "9", "3"];
    const sheetValues = () => page.evaluate(() => ["str", "dex", "con", "int", "wis", "cha"].map(key => document.getElementById(key).value));
    assert.deepEqual(await sheetValues(), expected);
    assert.equal(await page.evaluate(() => document.activeElement.closest("#set-default-abilities, #tab-basic")?.id), "set-default-abilities", "focus returns to the entry beside the ability scores");
    await page.waitForFunction(() => JSON.parse(getStoredCharacterAutosave() || "{}").str === "20");
    await reloadAsOwner(page);
    await page.waitForFunction(() => window.DiceRoller && window.WorkspaceCharacters?.getActive() &&
      document.getElementById("alignment")?.dataset.autosaveBound === "true");
    if (await page.locator("#legal-ack-btn").isVisible()) await page.locator("#legal-ack-btn").click();
    assert.deepEqual(await sheetValues(), expected, "applied values survive autosave and reload");
    await page.evaluate(() => {
      DiceRoller.setEnabled(true);
    });
    await page.locator("#dice-roller-fab").click();
    await page.locator("#dice-roller-history-view").click();
    assert.equal(await page.locator(".dice-ability-history-dice .is-dropped").count(), 6, "discard markers survive reload");
    await page.locator("#dice-roller-close").click();
    await openAbilityRoll();
    assert.deepEqual(await formState(), rolledState, "applying and reloading keep the last rolls and choices");
    const historyBeforeCancel = await page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"));
    const rerollDialog = page.locator(".app-dialog");
    await page.locator(".dice-ability-reroll").click();
    await rerollDialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await formState(), rolledState, "cancelling the re-roll keeps everything");
    await page.locator(".dice-ability-reroll").click();
    await rerollDialog.getByRole("button", { name: "重新擲骰", exact: true }).click();
    assert.equal(await page.locator(".dice-ability-start").count(), 1, "re-roll starts a new roll");
    assert.equal(await page.locator(".dice-ability-reroll").isHidden(), true, "re-roll hides while rolling");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1300);
    assert.equal(await page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1")), historyBeforeCancel, "closing during animation cancels the pending roll");
    assert.deepEqual(await sheetValues(), expected, "closing without applying preserves scores");
    await openAbilityRoll();
    assert.deepEqual(await formState(), rolledState, "a cancelled re-roll keeps the previous result");
    await page.evaluate(() => {
      const original = crypto.getRandomValues.bind(crypto);
      const dice = [2,2,2,1, 6,6,6,1, 3,3,3,1, 4,4,4,1, 5,5,5,1, 1,1,1,1];
      crypto.getRandomValues = values => {
        values[0] = dice.shift() - 1;
        if (!dice.length) crypto.getRandomValues = original;
        return values;
      };
    });
    await page.locator(".dice-ability-reroll").click();
    await rerollDialog.getByRole("button", { name: "重新擲骰", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".dice-ability-results strong").length === 6);
    assert.deepEqual(await formState(), {
      results: ["18", "15", "12", "9", "6", "3"], assignments: ["", "", "", "", "", ""], pattern: "2,1,0", bonuses: ["str", "dex", ""],
      start: 0, reroll: true, status: "分配六個數值，並選擇兩個不同的背景屬性。"
    }, "re-roll replaces the numbers, clears assignments and keeps background bonuses");
    assert.equal(JSON.parse(await page.evaluate(() => dndStorage.getItem("dnd.diceRollHistory.v1"))).length, JSON.parse(historyBeforeCancel).length + 6, "re-roll adds six history entries");
    assert.deepEqual(await page.evaluate(() => JSON.parse(dndStorage.getItem("dnd.abilityRollLast.v1"))),
      { totals: [6, 18, 9, 12, 15, 3], assignments: ["", "", "", "", "", ""], pattern: "2,1,0", bonuses: ["str", "dex", ""] });
    await page.keyboard.press("Escape");
    await page.evaluate(() => dndStorage.setItem("dnd.abilityRollLast.v1", JSON.stringify({ totals: [1, 2], assignments: [] })));
    await openAbilityRoll();
    assert.equal(await page.locator(".dice-ability-start").count(), 1, "invalid stored rolls fall back to a fresh roll");
    assert.equal(await page.locator(".dice-ability-reroll").isHidden(), true);
    await page.keyboard.press("Escape");
    await page.locator("#dice-roller-fab").click();
    assert.equal(await page.locator(".dice-ability-form").count(), 0);
    await page.locator('.dice-roller-die[data-die="6"]').click();
    await page.locator("#dice-roller-roll").click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator(".dice-roller-result").count(), 1);
    await page.locator("#dice-roller-close").click();
    await page.locator("#set-default-abilities").click();
    await page.locator("#ability-choice-roll").click();
    await page.evaluate(() => DiceRoller.rollExpressionsInModal([{ label: "測試", expression: "1d6+2" }]));
    assert.equal(await page.locator(".dice-ability-form").count(), 0);
    assert.equal(await page.locator(".dice-roller-controls").isVisible(), true);
    assert.equal(await page.locator(".dice-roller-automated-result").count(), 1);
    await page.locator("#dice-roller-close").click();
    const minimumRolls = await page.evaluate(() => {
      const raised = DiceRoller.rollExpressionsInModal([{ label: "最小值測試", expression: "1d4-9", min: 1 }]).results[0];
      const stageText = document.querySelector("#dice-roller-stage").textContent;
      const totalText = document.querySelector("#dice-roller-total-value")?.textContent || "";
      const history = JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0];
      document.getElementById("dice-roller-close").click();
      const plain = DiceRoller.rollExpressionsInModal([{ label: "無最小值", expression: "1d4-9" }]).results[0];
      const plainHistory = JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1"))[0];
      document.getElementById("dice-roller-close").click();
      const lucky = DiceRoller.rollExpression("1d6+10", { label: "高於最小值", min: 1 });
      return { raised: { total: raised.total, rawTotal: raised.rawTotal, min: raised.min }, stageText, totalText, history, plain: plain.total, plainHistory, lucky: { total: lucky.total, rawTotal: lucky.rawTotal } };
    });
    assert.equal(minimumRolls.raised.total, 1, "min raises a low expression total to the minimum");
    assert.ok(minimumRolls.raised.rawTotal <= -5 && minimumRolls.raised.min === 1, "raised roll keeps the original total");
    assert.match(minimumRolls.stageText, /最少 1/, "modal shows the minimum rule");
    assert.equal(minimumRolls.totalText.trim(), "1", "modal total shows the minimum");
    assert.equal(minimumRolls.history.total, 1, "history stores the raised total");
    assert.match(minimumRolls.history.note, /最少 1/, "history notes the original total");
    assert.ok(minimumRolls.plain <= -5 && minimumRolls.plainHistory.total === minimumRolls.plain && !minimumRolls.plainHistory.note, "rolls without min are unchanged");
    assert.ok(minimumRolls.lucky.total >= 11 && minimumRolls.lucky.rawTotal === undefined, "totals above min are not marked as raised");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => onboardingTour.start(2));
    await page.waitForFunction(() => onboardingTour.active && !onboardingTour.isTransitioning && onboardingTour.currentIndex === 2);
    assert.equal(await page.locator("#ability-choice-modal").isVisible(), true, "ability choices open before selecting the roll option");
    await page.locator("#ability-choice-roll").click();
    await page.getByRole("button", { name: "留在導覽", exact: true }).click();
    assert.equal(await page.evaluate(() => onboardingTour.active), true);
    await page.locator("#ability-choice-roll").click();
    await page.getByRole("button", { name: "開始擲骰", exact: true }).click();
    await page.waitForFunction(() => !onboardingTour.active && document.querySelector(".dice-ability-form"));
    await page.locator("#dice-roller-close").click();
    assert.equal(await page.locator("#help-quick-build-btn").isVisible(), false, "a character in progress has no quick build entry");
    await page.evaluate(() => { void quickBuild.open(); });
    assert.equal(await page.locator("#quick-build-title").isVisible(), true, "the wizard opens above the sheet");
    assert.deepEqual(errors, []);

    // 骰子圖載入失敗時，擲骰前的畫面改放同一顆 D20。
    const fallback = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await fallback.route("**/images/dice*.webp*", route => route.abort());
      await gotoWorkspaceSheet(fallback, url);
      await fallback.locator("#set-default-abilities").click();
      await fallback.locator("#ability-choice-roll").click();
      await fallback.locator('.dice-ability-art use[href="#icon-d20-solid"]').waitFor();
    } finally { await fallback.close(); }
    console.log("Ability rolls: six drop-lowest results, duplicate allocation, both background patterns, history persistence, autosave, focus, normal/automated dice and responsive light/dark layouts passed.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
