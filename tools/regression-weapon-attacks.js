"use strict";

const assert = require("node:assert/strict");
const { disableClassPrompts, gotoWorkspaceSheet, missedNotice } = require("./regression-workspace");

const WEAPONS = ["巨劍", "重弩", "巨斧", "長棍", "短劍", "彎刀", "長弓", "釘頭錘", "巨棒", "長劍"];
const HIT_NOTES = {
  巨斧: /^武器精通・順劈：近戰命中後，可再攻擊目標 5 呎內/mu, 長棍: /^武器精通・失衡：可要求目標進行體質豁免（DC 13），失敗則倒地。/mu,
  短劍: /^武器精通・侵擾：.*下一次攻擊檢定具有優勢/mu, 彎刀: /^武器精通・迅切：.*不需使用附贈/mu,
  長弓: /^武器精通・緩速：.*降低 10 呎/mu, 釘頭錘: /^武器精通・削弱：.*劣勢/mu, 巨棒: /^武器精通・推離：.*10 呎/mu
};

async function openSheet(browser, url, width) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await disableClassPrompts(page);
  await gotoWorkspaceSheet(page, url);
  await page.evaluate(() => window.onboardingTour?.finish?.());
  const dialog = page.locator(".app-dialog__surface:visible").last();
  const button = name => dialog.getByRole("button", { name, exact: true });
  const text = () => dialog.innerText();
  return {
    page, errors, dialog, button, text,
    critical: dialog.getByLabel("重擊（傷害骰加倍）"),
    savage: dialog.getByLabel(/兇蠻打手/u),
    setup: (extra = {}) => page.evaluate(async ({ extra, weapons }) => {
      TabletopMode.setMode("sheet");
      const picks = Object.fromEntries([1, 2, 3, 4, 5, 6].map(index => [`fighter-weapon-mastery-pick-${index}`, ""]));
      await applyStateObject({
        class: "fighter", subclass: "", level: "1", race: "human", background: "sage",
        str: "16", dex: "14", con: "14", int: "10", wis: "10", cha: "10", hp: "30",
        "weapon-attack-automation": true, "auto-calculate-key-stats-toggle": true, mainHand: "巨劍", offHand: "",
        mainHandPactWeapon: false, offHandAsMain: false, activeStates: [], activeConditions: [], builtInResourceUsage: {},
        __multiclass: { enabled: false, classes: [] }, __spellSlotsUsed: {}, ...picks, "fighter-weapon-mastery-pick-1": extra.mainHand || "巨劍",
        __inventory: { version: 1, items: [...weapons.map(id => ({ uid: id, itemId: id, quantity: 1 })), { uid: "arrows", itemId: "箭矢", quantity: 20, ammo: true }] },
        ...extra
      });
      DiceRoller.setEnabled(true);
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
      TabletopActions.setMode("action");
      AppDialog.dismissToasts();
    }, { extra, weapons: WEAPONS }),
    // 依序指定接下來的骰點，用完後固定擲出最後一個數字。
    dice: (...values) => page.evaluate(values => {
      let index = 0;
      crypto.getRandomValues = target => {
        for (let i = 0; i < target.length; i++) target[i] = values[Math.min(index++, values.length - 1)] - 1;
        return target;
      };
    }, values),
    attack: (hand = "main") => page.locator(`[data-weapon-resolution="${hand}"]`).first().click(),
    history: count => page.evaluate(count => JSON.parse(dndStorage.getItem("dnd.diceRollHistory.v1") || "[]").slice(0, count)
      .map(row => row.expression), count),
    // 未命中而且沒有後續時只有短提示，其他結果都開視窗。
    async finish() {
      await button("完成").or(page.locator("#app-toast .app-toast__message", { hasText: "未命中。" })).first().waitFor();
      if (!await button("完成").count()) return missedNotice(page);
      assert.ok(await dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1)), "結果不溢出");
      const result = await text();
      await button("完成").click();
      return result;
    }
  };
}

// 沒有任何命中加成的角色，也要先確認命中與重擊，再擲傷害。
async function verifyHitFirst({ setup, dice, attack, history, finish, critical, savage, button, text }) {
  await setup();
  await dice(20, 4);
  await attack();
  assert.match(await text(), /^主手巨劍・攻擊[\s\S]*20 \+ 5 = 25\n擲出 20，必定命中，而且是重擊。/u);
  assert.doesNotMatch(await text(), /確認有沒有命中|巨劍；|巨劍\n/u, "結果已經確定，標題有武器名稱就不重複");
  assert.equal(await critical.isChecked(), true);
  assert.equal(await savage.count(), 0, "沒有專長時不列");
  assert.deepEqual(await history(1), ["1d20+5"], "確認命中前不擲傷害");
  await button("命中").click();
  // 擲 d20 寫「命中檢定」，標題才用「攻擊」稱呼整個攻擊。
  assert.match(await finish(), /^主手巨劍・攻擊[\s\S]*近戰武器命中檢定 20 \+ 5 = 25\n+重擊\n+近戰武器傷害｜揮砍 /u, "沒有命中加成的角色也寫出重擊");
  assert.deepEqual(await history(2), ["4d6+3", "1d20+5"]);

  await dice(12, 4);
  await attack();
  assert.equal(await critical.isChecked(), false);
  assert.match(await text(), /12 \+ 5 = 17\n把總值報給 DM，確認有沒有命中/u);
  assert.doesNotMatch(await text(), /必定/u);
  await button("命中").click();
  const hit = await finish();
  assert.doesNotMatch(hit, /劃傷|精通|重擊/u, "劃傷只在未命中時生效");
  assert.deepEqual(await history(1), ["2d6+3"]);

  // 其他職業的武器與徒手也一樣，沒有武器精通時不列。
  for (const [extra, expected, ability] of [
    [{ class: "wizard", mainHand: "短劍" }, "2d6+3", "1d20+3"], [{ class: "monk", mainHand: "武藝" }, "2d6+3", "1d20+5"],
    [{ class: "cleric", mainHand: "徒手" }, "4", "1d20+5"]
  ]) {
    await setup(extra);
    await dice(20, 3);
    await attack();
    assert.equal(await critical.isChecked(), true, extra.class);
    await button("命中").click();
    assert.doesNotMatch(await finish(), /武器精通/u, extra.class);
    assert.deepEqual(await history(2), [expected, ability], extra.class);
  }
}

async function verifyMasteries({ page, setup, dice, attack, history, finish, button, text, dialog }) {
  const primary = () => dialog.locator(".app-dialog__button--primary").allTextContents();
  // 劃傷未命中直接算出傷害，只看攻擊屬性調整值，不擲骰。
  await setup();
  await dice(1);
  await attack();
  assert.match(await text(), /擲出 1，必定未命中。/u);
  assert.doesNotMatch(await text(), /確認有沒有命中/u);
  assert.deepEqual(await primary(), ["未命中"]);
  await button("未命中").click();
  assert.match(await finish(), /近戰武器命中檢定 1 \+ 5 = 6.*\n+未命中\n+武器精通・劃傷｜未命中仍造成 3 點揮砍傷害/u);
  assert.deepEqual((await history(2))[1], "1d20+5", "劃傷是固定傷害");
  await setup({ str: "10" });
  await dice(20, 5);
  await attack();
  assert.match(await text(), /重型武器（巨劍），力量未達 13/u);
  assert.deepEqual(await primary(), ["劣勢"]);
  await button("劣勢").click();
  assert.deepEqual(await history(1), ["2d20 取低+2"]);
  assert.deepEqual(await primary(), ["命中"]);
  await button("未命中").click();
  assert.match(await finish(), /劃傷：力量調整值不是正數，這次沒有傷害/u);

  for (const [mainHand, note] of Object.entries(HIT_NOTES)) {
    await setup({ mainHand });
    await dice(12, 4);
    await attack();
    await button("命中").click();
    assert.match(await finish(), note, mainHand);
    await attack();
    if (mainHand === "短劍") await button("D20檢定").click();
    await button("未命中").click();
    const missed = await finish();
    if (mainHand === "彎刀") assert.match(missed, note, "迅切和是否命中無關");
    else assert.equal(missed, `主手${mainHand}・攻擊：未命中。`, "沒有後續要處理，只用短提示");
  }

  // 沒有真的選這把武器的精通，就不生效。
  for (const pick of ["", "長棍"]) {
    await setup({ "fighter-weapon-mastery-pick-1": pick });
    await dice(5);
    await attack();
    await button("未命中").click();
    assert.equal(await finish(), "主手巨劍・攻擊：未命中。", `選了「${pick}」`);
  }

  // 手填攻擊不知道用哪一項屬性，只提醒算法。
  await setup({ "weapon-attack-automation": false, "atk-main-name": "巨劍", "atk-main-hit": "+5", "atk-main-dmg": "2d6+3" });
  await dice(5);
  await attack();
  await button("未命中").click();
  assert.match(await finish(), /武器精通・劃傷：攻擊未命中時，仍造成等同本次攻擊屬性調整值的傷害/u);

  // 戰術大師替換後，原本的精通不再生效。用反應攻擊時也能替換。
  await setup({ level: "9" });
  const replacement = page.locator("#tabletop-weapon-summary").getByLabel("這次攻擊的武器精通");
  await replacement.selectOption("削弱");
  await dice(5);
  await attack();
  await button("未命中").click();
  assert.doesNotMatch(await finish(), /劃傷|削弱/u);
  assert.equal(await replacement.inputValue(), "", "只替換這一擊");
  await attack();
  await button("未命中").click();
  assert.match(await finish(), /武器精通・劃傷｜未命中仍造成 3 點揮砍傷害/u);
  await page.evaluate(() => TabletopActions.setMode("reaction"));
  const option = page.locator('#tabletop-action-panel-reaction [data-action-option-key$="opportunity-attack"]').first();
  if (await option.getAttribute("aria-expanded") !== "true") await option.click();
  const react = () => page.locator("#tabletop-action-panel-reaction .tabletop-action-description:visible").getByRole("button", { name: /攻擊結算/u }).click();
  await dice(12, 4);
  await react();
  const field = dialog.getByLabel("這次攻擊的武器精通");
  await dialog.getByLabel("攻擊方式").selectOption({ label: "徒手" });
  assert.equal(await field.count(), 0, "徒手沒有精通可以替換");
  await dialog.getByLabel("攻擊方式").selectOption({ label: "主手 巨劍" });
  await field.selectOption("推離");
  await button("D20檢定").click();
  await button("命中").click();
  assert.match(await finish(), /戰術大師改用推離：命中大型或更小的生物/u);
  await react();
  await button("D20檢定").click();
  await button("未命中").click();
  assert.match(await finish(), /武器精通・劃傷｜未命中仍造成 3 點揮砍傷害/u);
}

async function verifySavageAttacker({ page, setup, dice, attack, history, finish, button, text, dialog, critical, savage }) {
  const soldier = { background: "soldier" };
  const prior = async () => (await history(3)).slice(0, 3);
  await setup(soldier);
  await dice(12, 1, 2, 5, 6);
  await attack();
  assert.equal(await savage.isChecked(), false, "每回合 1 次，由玩家決定要不要用");
  await savage.check();
  await button("命中").click();
  assert.match(await finish(), /5 \+ 6 \+ 3 = 14；兇蠻打手：第 1 次 6，第 2 次 14，採用較高的/u, "不必再選，兩次點數都列出");
  assert.deepEqual(await prior(), ["2d6+3", "2d6+3", "1d20+5"]);

  // 第一次較高時用第一次。重擊時兩次都加倍。
  await dice(20, 5, 5, 5, 5, 1);
  await attack();
  assert.equal(await critical.isChecked(), true);
  await savage.check();
  await button("命中").click();
  assert.match(await finish(), /= 23；兇蠻打手：第 1 次 23，第 2 次 7，採用較高的/u);
  assert.deepEqual(await prior(), ["4d6+3", "4d6+3", "1d20+5"]);

  // 未命中不擲，徒手打擊不是武器。
  await dice(12, 3);
  await attack();
  await savage.check();
  await button("命中").click();
  assert.match(await finish(), /第 1 次 9，第 2 次 9$/mu);
  await attack();
  await savage.check();
  await button("未命中").click();
  assert.match(await finish(), /劃傷/u);
  await setup({ ...soldier, mainHand: "徒手" });
  await attack();
  assert.equal(await savage.count(), 0);
  await button("結束，不擲傷害").click();
  await button("完成").click();

  // 偷襲等額外傷害只擲一次。
  await setup({ ...soldier, class: "rogue", level: "3", mainHand: "短劍" });
  await dice(12, 1, 6, 4);
  await attack();
  await savage.check();
  await dialog.getByLabel(/^偷襲/u).check();
  await button("命中").click();
  assert.match(await finish(), /偷襲/u);
  assert.deepEqual(await history(4), ["2d6", "1d6+3", "1d6+3", "1d20+5"]);

  // 魔法武器附加的傷害骰只擲一次，即使類型和武器相同（本站裁定）。
  await setup({ ...soldier, mainHand: "惡毒武器（巨劍）",
    __inventory: { version: 1, items: [{ uid: "vicious", itemId: "巨劍", quantity: 1, magic: { id: "vicious-weapon" } }] } });
  await dice(12, 1, 1, 6, 6, 2);
  await attack();
  await savage.check();
  await button("命中").click();
  const vicious = await finish();
  assert.match(vicious, /兇蠻打手：第 1 次 5，第 2 次 15/u);
  assert.equal(vicious.match(/兇蠻打手/gu).length, 1, "附加的傷害骰不重擲");
  assert.deepEqual(await history(4), ["2d6", "2d6+3", "2d6+3", "1d20+5"]);

  // 停用擲骰時只問命中與否，傷害列出骰式，不問總值。
  await setup(soldier);
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await attack();
  assert.match(await text(), /擲 1d20，加 5\s/u);
  assert.equal(await dialog.locator("input[type=number]").count(), 0);
  await savage.check();
  await button("命中").click();
  assert.match(await finish(), /揮砍 2d6\+3；兇蠻打手：傷害骰擲兩次，選一次用/u);
  await attack();
  await critical.check();
  await button("命中").click();
  assert.match(await finish(), /揮砍 4d6\+3/u, "重擊直接列出加倍後的骰式");
}

// 真擊術是用武器攻擊，命中、重擊與兇蠻打手都照武器結算，精通的提醒排在傷害後面。
async function verifyTrueStrike({ page, setup, dice, history, finish, button, critical, savage, dialog }) {
  await setup({ background: "soldier", int: "18", mainHand: "長棍",
    __multiclass: { enabled: true, classes: [{ classId: "wizard", level: 5, subclassId: "", options: { values: { "mc-spellcasting-ability": "int" }, lists: {} } }] },
    __spellManagement: { version: 2, manual: false, entries: [{ spellId: "true-strike", spellClass: "wizard" }] } });
  const cast = async () => {
    await page.evaluate(() => TabletopMode.setPanel("spells"));
    await page.locator('#tabletop-selected-spells button[data-spell-id="true-strike"]').first().click();
    await button("施法").click();
    await dialog.getByLabel("施法武器").waitFor();
    await button("施法").click();
    await critical.waitFor();
  };
  await dice(20, 2, 2, 6, 6, 3);
  await cast();
  assert.equal(await critical.isChecked(), true);
  await savage.check();
  await button("命中").click();
  assert.match(await finish(), /兇蠻打手：第 1 次 8，第 2 次 16，採用較高的[\s\S]*額外光耀傷害[\s\S]*武器精通・失衡：可要求目標進行體質豁免（DC 15）/u);
  assert.deepEqual(await history(4), ["2d6", "2d8+4", "2d8+4", "1d20+7"]);
}

async function verifyAttackCounts({ page, setup }) {
  const note = page.locator("#tabletop-weapon-summary .tabletop-weapon-attack-count");
  const read = async (extra, invocations = []) => {
    await setup({ mainHand: "長劍", ...extra });
    await page.evaluate(invocations => {
      if (!invocations.length) return;
      TabletopMode.setMode("sheet");
      const parts = getClassRules("warlock").appendix.find(item => item.kind === "invocations").parts;
      for (const id of invocations) {
        const input = document.getElementById(`eldritch-invocation-${parts.findIndex(part => part.id === id)}-1`);
        input.checked = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      TabletopMode.setMode("tabletop");
      TabletopMode.setPanel("actions");
    }, invocations);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 80)));
    return await note.count() ? note.innerText() : "";
  };
  const multiclass = (classId, level) => ({ __multiclass: { enabled: true, classes: [{ classId, level }] } });
  const press = "每次按一次結算。";
  const twice = "攻擊動作可攻擊 2 次。" + press;
  for (const [level, expected] of [["4", ""], ["5", twice], ["11", "攻擊動作可攻擊 3 次。" + press], ["20", "攻擊動作可攻擊 4 次。" + press]]) {
    assert.equal(await read({ level }), expected, `戰士 ${level} 級`);
  }
  for (const classId of ["barbarian", "monk", "paladin", "ranger"]) assert.equal(await read({ class: classId, level: "5" }), twice, classId);
  for (const classId of ["rogue", "wizard"]) assert.equal(await read({ class: classId, level: "11" }), "", classId);
  assert.equal(await read({ level: "5", ...multiclass("barbarian", 5) }), twice, "不同職業的額外攻擊不疊加");
  assert.equal(await read({ level: "4", ...multiclass("barbarian", 4) }), "", "各看自己的職業等級");
  const blade = ["warlock-pact-of-the-blade", "warlock-thirsting-blade"];
  assert.equal(await read({ class: "warlock", level: "5" }, blade), "攻擊動作可攻擊 2 次，只限契約武器。" + press);
  assert.doesNotMatch(await page.locator("#tabletop-weapon-rule-summary").textContent(), /饑渴魔刃/u, "武器區已經寫出次數，提示不重複");
  assert.equal(await read({ level: "5", ...multiclass("warlock", 5) }, blade), twice, "次數相同時不另列契約武器");
  assert.equal(await read({ level: "5", ...multiclass("warlock", 12) }, [...blade, "warlock-devouring-blade"]),
    "攻擊動作可攻擊 2 次。都用契約武器時可攻擊 3 次。" + press);
  assert.equal(await read({ level: "5", mainHand: "重弩" }), twice + "重弩要裝填，每個動作只能射 1 次，有能力忽略裝填時除外。");
  assert.equal(await read({ level: "4", mainHand: "重弩" }), "", "只攻擊 1 次時不必提醒裝填");
  // 擲骰關閉時命中與傷害只是文字，重新開啟就恢復成按鈕。
  const cells = page.locator("#tabletop-weapon-summary .tabletop-weapon-field dd");
  await read({ level: "5", mainHand: "巨劍" });
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await note.getByText(/只報數值/u).waitFor();
  assert.match(await note.innerText(), /只報數值就不用按結算。要加額外效果時再按。/u);
  assert.deepEqual(await cells.evaluateAll(list => list.slice(1).map(cell => cell.querySelectorAll("button").length)), [0, 0]);
  assert.match(await cells.nth(2).innerText(), /^2d6\+\d+揮砍$/u);
  await page.evaluate(() => DiceRoller.setEnabled(true));
  await page.locator('#tabletop-weapon-summary button[aria-label^="擲主手 巨劍命中"]').waitFor();
  await read({ level: "5", mainHand: "長弓" });
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await note.getByText(/要扣彈藥或加額外效果時再按/u).waitFor();
  await page.evaluate(() => Inventory.setAmmo("arrows", false));
  await note.getByText(/要加額外效果時再按/u).waitFor();
  assert.doesNotMatch(await note.innerText(), /扣彈藥/u, "卸下箭矢後，手擲提示不再要求結算彈藥");
  await page.evaluate(() => DiceRoller.setEnabled(true));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
}

// 上一擊留下的優勢（鑽研攻擊、侵擾）：下一次攻擊先問擲幾顆，是不是同一個目標由玩家判斷。
async function verifyFollowUps({ page, setup, dice, attack, history, finish, button, text, dialog, critical }) {
  const single = button("D20檢定");
  const twice = button("優勢");
  const keep = name => dialog.getByLabel(`打別的目標，${name}留到下次再問`);
  const pending = () => page.evaluate(() => TabletopResolution.hasFollowUps());
  const resolve = async (outcome, roll) => {
    await attack();
    if (roll) await roll.click();
    await button(outcome).click();
    return finish();
  };
  const fits = () => dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1));

  // 鑽研攻擊：未命中才有。取消不算用掉，擲出後就用掉，再次未命中會重新取得。
  await setup({ level: "13" });
  await dice(5);
  const saved = await page.evaluate(() => JSON.stringify(TabletopMode.collectState()));
  await resolve("未命中");
  assert.equal(await pending(), true);
  assert.equal(await page.evaluate(() => JSON.stringify(TabletopMode.collectState())), saved, "提醒不寫進存檔");
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([collectStateObject(), collectShareState()])), /剛才沒打中|followUp/u);
  await attack();
  assert.match(await text(), /^鑽研攻擊[\s\S]*鑽研攻擊：再攻擊剛才沒打中的目標時有優勢，到你的下個回合結束前。\n符合：擲 2 顆取高。同時有劣勢就擲 1 顆。\n不符合：擲 1 顆。同時有劣勢就擲 2 顆取低。\n/u);
  assert.ok(await fits());
  assert.equal(await keep("鑽研攻擊").isChecked(), false);
  await button("關閉訊息").click();
  assert.equal(await pending(), true, "取消攻擊不算用掉");
  await page.locator(".app-dialog").waitFor({ state: "detached" });
  await resolve("未命中", twice);
  assert.equal((await history(2))[1], "2d20 取高+8");
  assert.equal(await pending(), true, "再次未命中會重新取得");
  await resolve("命中", twice);
  assert.equal(await pending(), false);
  await resolve("命中");
  assert.equal((await history(2))[1], "1d20+8", "用掉後不再詢問");

  await setup({ level: "13", mainHand: "長棍" });
  assert.equal(await resolve("未命中"), "主手長棍・攻擊：未命中。鑽研攻擊：下次攻擊時會提醒你。");
  await resolve("命中", twice);
  await setup({ level: "13" });

  // 打別的目標時可以保留，沒有勾選就用掉。
  await resolve("未命中");
  await attack();
  await keep("鑽研攻擊").check();
  await single.click();
  await button("命中").click();
  await finish();
  assert.equal(await pending(), true);
  await resolve("命中", single);
  assert.equal(await pending(), false, "同一個目標有劣勢時，擲 1 顆也用掉");
  // 單擲命中也會詢問，但不知道有沒有命中，不會產生新的提醒。
  await resolve("未命中");
  await page.locator("#tabletop-weapon-summary").getByRole("button", { name: /^擲主手 巨劍命中/u }).click();
  await twice.click();
  assert.deepEqual([(await history(1))[0], await pending()], ["2d20 取高+8", false]);
  await setup({ level: "12" });
  await resolve("未命中");
  assert.equal(await pending(), false, "13 級才有鑽研攻擊");

  // 侵擾：命中並造成傷害，而且真的選了這把武器的精通。各職業都適用。
  const pick = classId => ({ [`${classId}-weapon-mastery-pick-1`]: "短劍" });
  for (const extra of [{}, { class: "rogue", ...pick("rogue") }, { class: "barbarian", ...pick("barbarian") }]) {
    const label = extra.class || "fighter";
    await setup({ mainHand: "短劍", ...extra });
    await dice(12, 4);
    await resolve("未命中");
    assert.equal(await pending(), false, label + " 未命中不算");
    assert.match(await resolve("命中"), /武器精通・侵擾：.*具有優勢。下次攻擊時會提醒你。/u, label);
    await attack();
    assert.match(await text(), /^侵擾[\s\S]*侵擾：再攻擊剛才打傷的目標時有優勢/u, label);
    await twice.click();
    await button("未命中").click();
    await finish();
    assert.match((await history(1))[0], /^2d20 取高/u, label);
    assert.equal(await pending(), false, label);
  }
  await setup({ mainHand: "短劍", str: "1", dex: "1" });
  await dice(12, 1);
  assert.doesNotMatch(await resolve("命中"), /會提醒你/u);
  assert.equal(await pending(), false, "傷害是 0 就沒有侵擾");
  await setup({ mainHand: "短劍", "fighter-weapon-mastery-pick-1": "長棍" });
  await resolve("命中");
  assert.equal(await pending(), false, "沒有選這把武器的精通");
  await setup({ mainHand: "短劍", level: "9" });
  await page.locator("#tabletop-weapon-summary").getByLabel("這次攻擊的武器精通").selectOption("推離");
  await dice(12, 4);
  await resolve("命中");
  assert.equal(await pending(), false, "戰術大師替換後侵擾不生效");

  // 兩項同時存在只問一次，可以只保留其中一項。
  await setup({ mainHand: "短劍", level: "13" });
  await resolve("命中");
  await attack();
  await keep("侵擾").check();
  await single.click();
  await button("未命中").click();
  await finish();
  await attack();
  assert.match(await text(), /^侵擾、鑽研攻擊/u);
  assert.ok(await fits());
  await keep("侵擾").check();
  await twice.click();
  await critical.waitFor();
  assert.equal((await history(1))[0], "2d20 取高+8", "只取高一次");
  await button("命中").click();
  await finish();
  await attack();
  assert.match(await text(), /^侵擾\n/u);
  await button("關閉訊息").click();
  await page.locator(".app-dialog").waitFor({ state: "detached" });

  // 載入另一份角色資料後，前一份的提醒失效。
  await setup({ mainHand: "短劍" });
  assert.equal(await pending(), false);

  // 和穩定瞄準、精準追獵並存，也只問一次。
  await setup({ class: "rogue", level: "3", mainHand: "短劍", ...pick("rogue"), activeStates: [{ id: "rogue-steady-aim" }],
    __multiclass: { enabled: true, classes: [{ classId: "ranger", level: 17, subclassId: "hunter" }] } });
  await page.evaluate(() => TabletopMode.setConcentrationSpellId("hunters-mark"));
  await dice(12, 4);
  await resolve("命中", twice);
  await attack();
  assert.match(await text(), /^精準追獵、侵擾[\s\S]*符合：擲 2 顆取高[\s\S]*不符合：擲 1 顆/u);
  await button("關閉訊息").click();
  await page.evaluate(() => { TabletopMode.endState("rogue-steady-aim"); TabletopMode.startState("rogue-steady-aim"); });
  await attack();
  assert.match(await text(), /^穩定瞄準、精準追獵、侵擾/u);
  assert.match(await text(), /沒有劣勢：擲 2 顆取高。/u);
  assert.doesNotMatch(await text(), /符合：擲/u, "穩定瞄準不限目標");
  assert.ok(await fits());
  await twice.click();
  assert.equal(await dialog.getByRole("checkbox", { name: /^獵人印記/u }).isChecked(), false, "不一定是打標記目標");
  await button("未命中").click();
  await finish();
  assert.deepEqual([(await history(1))[0].startsWith("2d20 取高"), await pending(), await page.evaluate(() => TabletopMode.getSteadyAim().ready)], [true, false, false]);

  // 停用擲骰時也先問，選了命中或未命中才算用掉。
  await setup({ level: "13" });
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await attack();
  await button("未命中").click();
  await finish();
  await attack();
  await twice.click();
  assert.match(await text(), /擲 2d20 取高/u);
  await button("取消").click();
  assert.equal(await pending(), true, "取消不算用掉");
  if (await button("完成").count()) await button("完成").click();
  await attack();
  await twice.click();
  await button("命中").click();
  await finish();
  assert.equal(await pending(), false);
}

// 藉機攻擊、魯莽攻擊、法術與野獸攻擊也是下一次攻擊檢定。
async function verifyFollowUpSources({ page, setup, dice, attack, history, finish, button, text, dialog, critical }) {
  const pending = () => page.evaluate(() => TabletopResolution.hasFollowUps());
  const hit = async outcome => {
    await button(outcome).click();
    return finish();
  };
  await setup({ class: "barbarian", level: "2", mainHand: "短劍", "barbarian-weapon-mastery-pick-1": "短劍" });
  await dice(12, 4);
  await attack();
  await hit("命中");
  await page.evaluate(() => TabletopActions.setMode("reaction"));
  const option = page.locator('#tabletop-action-panel-reaction [data-action-option-key$="opportunity-attack"]').first();
  if (await option.getAttribute("aria-expanded") !== "true") await option.click();
  await page.locator("#tabletop-action-panel-reaction .tabletop-action-description:visible").getByRole("button", { name: /攻擊結算/u }).click();
  assert.match(await text(), /侵擾：再攻擊剛才打傷的目標時有優勢/u);
  assert.ok(await dialog.evaluate(node => [node, node.querySelector(".app-dialog__body")].every(item => item.scrollWidth <= item.clientWidth + 1)));
  await button("優勢").click();
  await critical.waitFor();
  assert.match((await history(1))[0], /^2d20 取高/u, "藉機攻擊的視窗已經問過，不再另外詢問");
  await hit("命中");
  await page.evaluate(() => TabletopActions.setMode("action"));
  await page.locator('#tabletop-action-panel-action [data-action-option-key="dynamic-action-class-8jjnkp"]').click();
  await page.locator("#tabletop-action-panel-action .tabletop-action-description:visible").getByRole("button", { name: /使用能力/u }).click();
  assert.match(await text(), /^魯莽攻擊[\s\S]*侵擾：/u);
  await dialog.getByLabel("打別的目標，侵擾留到下次再問").check();
  await button("擲命中").click();
  await hit("未命中");
  assert.equal(await pending(), true, "魯莽攻擊打別的目標時保留");

  // 法術攻擊：未命中也有鑽研攻擊，下一次武器或法術攻擊都會問。
  const wizard = level => ({ int: "18", __multiclass: { enabled: true, classes: [{ classId: "wizard", level, subclassId: "", options: { values: { "mc-spellcasting-ability": "int" }, lists: {} } }] },
    __spellManagement: { version: 2, manual: false, entries: ["fire-bolt", "true-strike"].map(spellId => ({ spellId, spellClass: "wizard" })) } });
  const cast = async (id, weapon = false) => {
    await page.evaluate(() => { AppDialog.dismissToasts(); TabletopMode.setPanel("spells"); });
    await page.locator(`#tabletop-selected-spells button[data-spell-id="${id}"]`).first().click();
    await button("施法").click();
    if (weapon) await dialog.getByLabel("施法武器").waitFor();
    if (weapon) await button("施法").click();
  };
  await setup({ level: "13", ...wizard(5) });
  await dice(5);
  await cast("fire-bolt");
  await hit("未命中");
  await cast("fire-bolt");
  assert.match(await text(), /^鑽研攻擊/u);
  await button("優勢").click();
  await critical.waitFor();
  assert.match((await history(1))[0], /^2d20 取高/u);
  await hit("命中");
  assert.equal(await pending(), false);

  // 真擊術的傷害另有步驟，造成傷害後才有侵擾。
  await setup({ mainHand: "短劍", ...wizard(5) });
  await dice(12, 4);
  await cast("true-strike", true);
  await critical.waitFor();
  assert.equal(await pending(), false);
  await hit("命中");
  assert.equal(await pending(), true);
  // 沒有鑽研攻擊的角色，下一次法術攻擊也會先問。
  await cast("fire-bolt");
  assert.match(await text(), /^侵擾/u);
  await button("D20檢定").click();
  await hit("未命中");
  assert.equal(await pending(), false);

  // 天生術法的優勢也列在同一次詢問。
  await setup({ mainHand: "短劍", cha: "16", __multiclass: { enabled: true, classes: [{ classId: "sorcerer", level: 3, subclassId: "", options: { values: { "mc-spellcasting-ability": "cha" }, lists: {} } }] },
    __spellManagement: { version: 2, manual: false, entries: [{ spellId: "fire-bolt", spellClass: "sorcerer" }] } });
  await page.evaluate(() => TabletopMode.startState("sorcerer-innate-sorcery"));
  await dice(12, 4);
  await attack();
  await hit("命中");
  await cast("fire-bolt");
  await dialog.getByLabel("法術攻擊檢定").waitFor();
  await button("施法").click();
  assert.match(await text(), /^天生術法、侵擾/u);
  assert.doesNotMatch(await text(), /打別的目標或已經過期/u, "天生術法不限目標");
  await button("優勢").click();
  await hit("未命中");
  assert.match((await history(1))[0], /^2d20 取高/u);
  assert.equal(await pending(), false);

  // 野獸攻擊未命中一樣適用。
  await setup({ level: "13", __multiclass: { enabled: true, classes: [{ classId: "druid", level: 4, subclassId: "" }] },
    druid: { knownForms: ["wolf"], formKey: "wolf" } });
  const beast = () => page.locator("#tabletop-weapon-summary .druid-beast-attack-card").getByRole("button", { name: /攻擊結算/u }).first().click();
  await dice(5);
  await beast();
  await hit("未命中");
  await beast();
  assert.match(await text(), /^鑽研攻擊/u);
  await button("優勢").click();
  await critical.waitFor();
  assert.match((await history(1))[0], /^2d20 取高/u);
  await hit("命中");
  assert.equal(await pending(), false);
}

// 從首頁換到另一個角色，前一個角色的提醒不會跟過去。
async function verifyFollowUpActors({ page, setup, dice, attack, button, finish }) {
  const pending = () => page.evaluate(() => TabletopResolution.hasFollowUps());
  await setup({ level: "13" });
  await dice(5);
  await attack();
  await button("未命中").click();
  await finish();
  assert.equal(await pending(), true);
  await page.evaluate(() => { TabletopMode.setMode("sheet"); TabletopMode.setMode("tabletop"); });
  assert.equal(await pending(), true, "切換檢視不影響");
  const first = await page.evaluate(async () => { await saveAllFields(); const { id } = WorkspaceCharacters.getActive(); WorkspaceCharacters.navigate(null); return id; });
  const home = page.locator("#workspace-home");
  await home.getByRole("button", { name: "新增角色", exact: true }).click();
  await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
  await page.waitForFunction(id => window.WorkspaceCharacters?.getActive()?.id && WorkspaceCharacters.getActive().id !== id
    && document.getElementById("alignment")?.dataset.autosaveBound === "true", first);
  assert.equal(await pending(), false);
}

async function verifyWeaponAttacks(browser, url) {
  const context = await openSheet(browser, url, 320);
  try {
    for (const check of [verifyHitFirst, verifyMasteries, verifySavageAttacker, verifyTrueStrike, verifyAttackCounts,
      verifyFollowUps, verifyFollowUpSources, verifyFollowUpActors]) await check(context);
    assert.deepEqual(context.errors, []);
  } finally {
    await context.page.close();
  }
  console.log("Weapon attacks: hit confirmation, weapon mastery, Tactical Master, Savage Attacker, True Strike, attack counts, Studied Attacks and Vex passed.");
}

module.exports = { verifyWeaponAttacks };
