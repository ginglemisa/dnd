"use strict";

// Uses the same installed Playwright/browser as the other UI validators.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium, devices, webkit } = require("playwright");
require("./tools/regression-legal-notice");
const { reloadAsOwner, openMenu, closeMenu, clickMenuEntry, openSettings } = require("./tools/regression-workspace");
const { seedQuickBuild, importQuickBuild } = require("./tools/regression-quick-build");

const TABLETOP_COPY = [
  ["從這裡進入跑團模式", "角色準備好了，就可以開始冒險！\n\n打開右上角選單，骰子正中央就是「跑團模式」。這裡會集中顯示遊玩時常用的數值、動作與資源。\n\n按「下一步」，一起看看遊戲如何進行。", ["右上角選單", "跑團模式", "下一步"]],
  ["描述你的行動", "DM 會描述目前的情況，你只需要告訴 DM，你的角色打算採取什麼行動。\n\n例如：「我靠近木門，聽聽裡面有沒有聲音。」", []],
  ["需要判定時，再進行擲骰", "當 DM 要求進行檢定時，找到對應的數字加值，擲出 D20，再將兩者相加。\n\n如果手邊沒有骰子，可以從右上角選單開啟擲骰功能。", ["開啟擲骰功能"]],
  ["戰鬥開始時，決定行動順序", "當 DM 說請擲先攻時，擲出 D20 + 先攻加值，決定角色在戰鬥中的行動順序。\n\n你也可以開啟擲骰功能，點擊角色卡上的先攻數值進行擲骰。\n\n角色的速度代表一個回合中可以移動的距離。\n\n使用格線地圖時，通常 5 呎 = 1 格。", ["請擲先攻", "開啟擲骰功能", "速度", "5 呎 = 1 格"]],
  ["戰鬥中，你能做什麼？", "切換上方四個頁籤，點選範例看說明。\n\n輪到你時，通常可以移動並做一次動作。若能力或規則允許，還能做一次附贈動作。\n\n移動可以分段。假設能走 6 格，你可以先走 2 格，攻擊後再走 4 格。\n\n只要符合觸發條件，別人的回合也能用反應。", ["移動", "動作", "附贈動作", "移動", "反應"]],
  ["如果你想施放魔法", "先告訴 DM 你要用什麼法術，閱讀文字確認條件滿足後，就可以選擇目標。\n\n部分法術需要維持專注。\n一般情況下，玩家無法同時維持兩個需要專注的法術。", []],
  ["記錄角色狀態", "使用具有次數限制的能力或施放法術後，記得更新資源的數字，確認還剩下多少可用次數。\n\n受到傷害、恢復生命值，或罹患狀態時，也應立即記錄。", ["法術"]],
  ["基本遊戲流程", "1. DM 描述場景：你們在哪裡、看到什麼\n2. 你說出角色想做什麼，例如「我想撬開這扇門」\n3. DM 判斷需不需要擲骰；需要的話，擲出對應的檢定\n4. DM 依結果說明發生什麼事，你再更新 HP、法術位等狀態\n不斷重複這個循環，故事就會往前推進。準備好了嗎？", []]
];

const SHEET_COPY = [
  ["⚔️ 建立你的角色", "你的角色由三個選擇組成\n職業：你在冒險中的打法，例如揮劍、施法或潛行。\n背景：你冒險前的人生，會帶來一些技能和屬性加分。\n種族：你天生的血統，帶來特殊能力，例如能在黑暗中視物。\n\n選好後，移動速度、ＨＰ等數值會自動填好，不用自己計算。", 1, ["職業", "背景", "種族"]],
  ["決定角色屬性", "六項屬性代表角色的基本能力，並會影響攻擊、技能與各種檢定。\n\n你可以直接輸入屬性數值，也可以按上方的「決定屬性」，選擇購點或擲骰。", 2, ["六項屬性", "決定屬性"]],
  ["選擇購點或擲骰", "27 點購點讓你自行分配屬性，角色能力較為穩定。\n\n屬性擲骰則具有較高的隨機性，通常在 DM 同意使用時採用。\n\n選擇適合目前遊戲的方式後，即可開始配置屬性。", 3, ["27 點購點", "屬性擲骰", "DM 同意"]],
  ["配置基礎屬性", "你有 27 點可以分配。每項屬性從 8 開始，最高到 15。\n\n升到 9～13：每升 1 花 1 點\n升到 14、15：每升 1 花 2 點\n\n剩餘點數顯示在下方，花費不能超過 27 點。", 4, ["27 點", "剩餘點數"]],
  ["套用背景加值", "選擇背景後，將提供的屬性加值分配至角色屬性。\n\n確認所有數值後，點擊套用完成屬性設定。", 5, ["背景", "套用"]],
  ["🛡️ 選擇武器與護甲", "選擇武器或護甲後，可展開「裝備詳情」查看傷害、防禦與相關特性。選單只列出「攜帶物品」裡有的武器與護甲。\n\n遇到不熟悉的規則名詞，可以直接點擊詳情中的名稱查看說明。", 6, []],
  ["✨ 選擇與管理法術", "選好職業、等級、背景與種族（會施法時再選施法屬性）後，可按「準備法術」管理法術清單。", 7, []],
  ["🔎 搜尋規則資料", "法術與裝備頁面都提供搜尋功能。\n\n輸入名稱或關鍵字即可快速找到相關規則內容。", 8, []]
];

async function openCharacter(page, url) {
  await page.goto(url);
  if (!/^#(?:s2?|share)=/u.test(new URL(url).hash)) {
    const home = page.locator("#workspace-home");
    const add = home.getByRole("button", { name: "新增角色", exact: true });
    await add.waitFor();
    const existing = home.locator(".workspace-character").first();
    if (await existing.count()) {
      await existing.click();
    } else {
      await add.click();
      await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
    }
    await page.waitForFunction(() => Boolean(window.WorkspaceCharacters?.getActive()));
  }
  await page.waitForFunction(() => window.onboardingTour && window.quickBuild && window.TabletopMode);
}

async function verifyHomeGuides(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const home = page.locator("#workspace-home");
  const guide = home.getByRole("button", { name: "使用說明", exact: true });
  const snapshot = () => page.evaluate(async () => ({
    roles: await WorkspaceCharacters.list(),
    storage: Object.entries(localStorage).sort()
  }));
  try {
    await page.goto(url);
    await guide.waitFor();
    const homeUrl = page.url();
    await page.route(request => request.pathname === new URL(url).pathname, route => {
      const next = new URL(route.request().url());
      next.searchParams.set("analytics", "owner");
      return route.continue({ url: next.href });
    });
    const before = await snapshot();
    for (const [kind, name, width] of [["sheet", "認識角色卡", 320], ["tabletop", "初次遊玩", 1280], ["skip", "認識角色卡", 390]]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForFunction(width => innerWidth === width, width);
      // 改寬度後要過幾個影格才定位，兩者在同一刻量，免得拿舊版面的標題比新版面的按鈕。
      const heading = await home.getByRole("heading", { name: "我的角色" }).elementHandle();
      const [title, box] = await guide.evaluate((button, heading) => [heading, button].map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height };
      }), heading);
      assert(box.x >= title.x + title.width && box.x + box.width <= width && box.y < title.y + title.height);
      await guide.click();
      const dialog = page.getByRole("dialog", { name: "使用說明" });
      assert.deepEqual(await dialog.locator(".workspace-choice__label").allTextContents(), ["認識角色卡", "初次遊玩"]);
      await dialog.getByRole("button", { name, exact: true }).click();
      await page.waitForFunction(() => window.demoTour && window.onboardingTour?.active && !onboardingTour.isTransitioning);
      assert.deepEqual(await page.evaluate(() => [WorkspaceCharacters.ready(), WorkspaceCharacters.getActive(), collectStateObject().characterName, autosaveSuspended]),
        [false, null, "示範角色", true]);
      if (kind === "skip") {
        await page.keyboard.press("Escape");
      } else {
        assert.equal(await page.evaluate(() => onboardingTour.kind), kind);
        const next = page.locator("#tour-next-btn");
        for (let count = 0; count < 14 && await next.innerText() !== "回到選角頁面"; count++) {
          await next.click();
          await page.waitForFunction(() => window.onboardingTour?.active && !onboardingTour.isTransitioning);
        }
        assert.equal(await next.innerText(), "回到選角頁面");
        await next.click();
      }
      await guide.waitFor();
      assert.equal(page.url(), homeUrl);
      assert.deepEqual(await snapshot(), before, "demo leaves no character or preference behind");
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  console.log("Home guides: both demo tours, skip and isolated storage passed.");
}

async function verifyCharacterHome(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await page.goto(url);
    const home = page.locator("#workspace-home");
    await home.getByRole("heading", { name: "還沒有角色", exact: true }).waitFor();
    await home.getByRole("link", { name: "授權聲明", exact: true }).click();
    const about = page.getByRole("dialog", { name: "關於與授權", exact: true });
    await about.getByRole("button", { name: "回到選角頁面", exact: true }).click();
    await home.getByRole("button", { name: "新增角色", exact: true }).click();
    await page.getByRole("button", { name: "快速創角 LV1", exact: true }).click();
    await page.locator("#quick-build-wizard.open").waitFor();
    const roleId = new URL(page.url()).searchParams.get("character");
    assert.ok(roleId, "creating a character opens its own route");
    await page.locator(".quick-build-close").click();
    await reloadAsOwner(page);
    await page.waitForFunction(() => Boolean(window.WorkspaceCharacters?.getActive() && window.onboardingTour));
    assert.equal(await page.locator("#quick-build-wizard.open").count(), 0, "refresh keeps the card without relaunching its wizard");
    assert.equal(new URL(page.url()).searchParams.get("character"), roleId);
    await clickMenuEntry(page, "#switch-character-btn");
    await home.locator(".workspace-character").click();
    await page.waitForFunction(() => Boolean(window.WorkspaceCharacters?.getActive() && window.onboardingTour));
    assert.equal(new URL(page.url()).searchParams.get("character"), roleId, "switching returns to the role list with the original role");
    assert.equal(await home.count(), 0);
    // 從選角頁啟動過的空卡，關閉精靈、重載和切換角色後仍然不應要求刪除資料。
    await importQuickBuild(page, { class: "fighter", background: "soldier", race: "dwarf" }, { replace: false });
  } finally { await page.close(); }
  console.log("Character home: empty view, separate license, quick build, refresh, switch and opening the saved character passed.");
}

async function checkSubclassLibrary(page, trigger, expectedKind) {
  const library = page.locator('.app-dialog[data-variant="user-library-overview"]');
  await library.waitFor();
  assert(await page.locator("#tour-overlay").isHidden());
  assert.equal(await page.locator("#utility-menu-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(await library.locator("#user-library-category").inputValue(), expectedKind);
  const groups = library.locator(".user-library-kind");
  if (expectedKind === "subclasses") {
    assert.deepEqual(await groups.evaluateAll(items => items.map(group => [group.dataset.kind, group.open])), [["subclasses", true]]);
  } else {
    assert(await groups.count() > 1, "the first guide opens the unfiltered library overview");
    assert(await library.locator('.user-library-kind[data-kind="subclasses"]').isVisible());
  }
  await page.keyboard.press("Escape");
  await library.waitFor({ state: "hidden" });
  assert(await trigger.evaluate(el => document.activeElement === el), "closing the library returns focus to subclass help");
}

async function verifySubclassShortcut(page, trigger, info, activate) {
  await trigger[activate]();
  await info.getByRole("button", { name: "新增子職", exact: true })[activate]();
  assert.equal(await page.evaluate(() => onboardingTour.active), false, "the shortcut skips the menu guide");
  await checkSubclassLibrary(page, trigger, "subclasses");
}

async function verifySubclassMenuGuide(page, trigger, info, width) {
  const activate = width < 500 ? "tap" : "click";
  const toggle = page.locator("#utility-menu-toggle");
  // 骰面是三角形，亮框照中間的圖示與字。
  const button = page.locator("#user-library-btn");
  const label = button.locator(".d20-face__label");
  const library = page.locator('.app-dialog[data-variant="user-library-overview"]');
  const open = async (uiTheme = "warm", theme = "light") => {
    await page.evaluate(settings => Object.assign(document.documentElement.dataset, settings), { uiTheme, theme });
    await trigger[activate]();
    const add = info.getByRole("button", { name: "新增子職", exact: true });
    assert(await add.evaluate(el => el.classList.contains("app-dialog__button--primary")));
    // 視窗開啟動畫會縮放按鈕，播完再量。
    await page.waitForFunction(() => !document.querySelector(".app-dialog[data-entering]"));
    // 經典主題會在懸停時移動按鈕，取點擊當下的實際位置。亮框只在原位停 280 毫秒，
    // 從點擊起在頁面內逐格比對，不受測試與瀏覽器來回的時間影響。
    const start = await add.evaluateHandle(el => {
      const result = {};
      result.matched = new Promise(resolve => el.addEventListener("click", () => {
        const start = el.getBoundingClientRect().toJSON();
        const deadline = performance.now() + 5000;
        let seen = false;
        const check = () => {
          const preview = document.querySelector("#tour-overlay .app-dialog__button--primary");
          if (preview) {
            seen = true;
            const rect = preview.getBoundingClientRect();
            const ring = document.getElementById("tour-focus-ring").getBoundingClientRect();
            if (preview.textContent === "新增子職" && preview.inert
              && Math.abs(rect.x - start.x) < 1 && Math.abs(rect.y - start.y) < 1
              && Math.abs(ring.left - (start.x - 4)) < 1 && Math.abs(ring.top - (start.y - 4)) < 1
              && Math.abs(ring.width - start.width - 8) < 1 && Math.abs(ring.height - start.height - 8) < 1) return resolve(true);
          }
          if ((seen && !preview) || performance.now() > deadline) return resolve(false);
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }, { capture: true, once: true }));
      return result;
    });
    await add[activate]();
    if (width !== 320) {
      assert(await page.evaluate(start => start.matched, start), "the guide starts on the visible add button at its original position");
    }
    await start.dispose();
    await page.locator("#tour-overlay").waitFor();
    assert(await info.isHidden());
    assert(await page.locator("#tour-tooltip").isHidden());
    const colors = await page.locator(".tour-mask:visible").first().evaluate(mask => {
      const overlay = mask.closest("#tour-overlay");
      const original = overlay.dataset.tourKind;
      try {
        return [original, "sheet", "tabletop"].map(kind => {
          overlay.dataset.tourKind = kind;
          return getComputedStyle(mask).backgroundColor;
        });
      } finally {
        overlay.dataset.tourKind = original;
      }
    });
    assert.match(colors[0], /^rgba\(.+, 0\.\d+\)$/u, "the guide dims the page while keeping it visible");
    assert.deepEqual(colors, [colors[0], colors[0], colors[0]], `${uiTheme} ${theme} uses the same mask for all three guides`);
  };
  if (width === 390) {
    await open("warm", "dark");
    await page.keyboard.press("Escape");
    await closed(page);
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert(await trigger.evaluate(el => document.activeElement === el));
  }
  if (width === 320) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 440 });
    // 模擬無法寫入裝置偏好；同頁再次使用仍應直接開啟子職分類。
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "dnd.userLibraryMenuGuideSeen.v1") throw new DOMException("Storage full", "QuotaExceededError");
        return write.call(this, key, value);
      };
    });
  }
  await open(width === 1280 ? "classic" : "warm");
  if (width === 1280) {
    await page.waitForFunction(() => {
      const ring = document.getElementById("tour-focus-ring").getBoundingClientRect();
      const toggle = document.getElementById("utility-menu-toggle");
      const origin = document.querySelector("#tour-overlay .app-dialog__button--primary");
      return origin && ring.top < origin.getBoundingClientRect().top - 12 && ring.top > toggle.getBoundingClientRect().bottom
        && toggle.getAttribute("aria-expanded") === "false";
    });
    await page.waitForFunction(() => document.getElementById("utility-menu-toggle").getAttribute("aria-expanded") === "true");
    assert(await toggle.evaluate(el => {
      const ring = document.getElementById("tour-focus-ring").getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return ring.left <= box.left && ring.right >= box.right && ring.top <= box.top && ring.bottom >= box.bottom;
    }));
  }
  await ready(page, 0);
  assert.equal(await page.locator("#tour-overlay .app-dialog__button--primary").count(), 0);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await library.count(), 0);
  assert(await button.evaluate(el => {
    const ring = document.getElementById("tour-focus-ring").getBoundingClientRect();
    const box = el.querySelector(".d20-face__label").getBoundingClientRect();
    const menu = document.getElementById("utility-menu").getBoundingClientRect();
    return document.activeElement === el && box.top >= menu.top && box.bottom <= menu.bottom
      && ring.width < 120 && ring.left <= box.left && ring.right >= box.right && ring.top <= box.top && ring.bottom >= box.bottom;
  }), "only the library face is highlighted, visible and focused");
  if (width === 320) {
    const menu = page.locator("#utility-menu");
    const scroll = await menu.evaluate(el => el.scrollTop);
    await page.keyboard.press("Home");
    assert.equal(await menu.evaluate(el => el.scrollTop), scroll);
    await page.touchscreen.tap(12, 120);
    await closed(page);
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert(await trigger.evaluate(el => document.activeElement === el));
    await open("classic", "dark");
    await ready(page, 0);
  }
  if (width === 1280) {
    await page.keyboard.press("Tab");
    assert(await button.evaluate(el => document.activeElement === el));
    await page.keyboard.press("Enter");
  } else {
    await label.tap();
  }
  await checkSubclassLibrary(page, trigger, "");
  await closed(page);
}

async function verifySubclassHelp(browser, url) {
  const character = {
    class: "fighter", level: "3", subclass: "champion",
    __multiclass: { enabled: true, classes: [{ classId: "barbarian", level: 3, subclassId: "berserker" }] }
  };
  for (const width of [320, 390, 1280]) {
    const touch = width < 500;
    const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: touch, hasTouch: touch });
    try {
      await openCharacter(page, url);
      await page.evaluate(value => applyStateObject(value), character);
      assert.equal(await page.evaluate(() => flushPendingAutosave()), true);
      const state = () => page.evaluate(async () => [collectStateObject(), (await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id)).state]);
      const before = await state();
      const controls = ["#subclass", "#multiclass-subclass-0"];
      const info = page.getByRole("dialog", { name: "為什麼只有一個子職？", exact: true });
      for (const [index, selector] of controls.entries()) {
        await page.evaluate(settings => Object.assign(document.documentElement.dataset, settings),
          { uiTheme: width === 1280 ? "classic" : "warm", theme: index ? "dark" : "light" });
        const select = page.locator(selector);
        const trigger = page.locator(`${selector} + button.subclass-help-button`);
        const value = index ? "berserker" : "champion";
        assert.equal(await select.isDisabled(), true);
        assert.equal(await select.inputValue(), value);
        assert.equal(await trigger.textContent(), "ⓘ");
        const box = await trigger.boundingBox();
        assert.ok(box.height >= 44 && box.width > 44);
        for (const x of [2, box.width / 2, box.width - 2]) {
          await trigger[touch ? "tap" : "click"]({ position: { x, y: box.height / 2 } });
          const body = info.locator(".app-dialog__body");
          const [intro, aside, instructions] = await body.locator("p").allInnerTexts();
          assert.match(intro, /SRD/i, "the help identifies the licensed source");
          assert(aside.trim() && instructions.trim(), "the aside and instructions are present");
          assert(await body.evaluate(el => {
            const rulebook = el.querySelector("strong");
            const emphasis = el.querySelector("em");
            if (!rulebook?.innerText.trim() || !emphasis?.innerText.trim()) return false;
            const book = getComputedStyle(rulebook);
            const joke = getComputedStyle(emphasis);
            return Number(book.fontWeight) >= 700 && Number(joke.fontWeight) >= 700
              && joke.fontStyle === "italic" && book.color === joke.color
              && book.color !== getComputedStyle(rulebook.parentElement).color;
          }), "the rulebook and italic aside use bold accent text");
          assert(await body.evaluate(el => {
            const [intro, aside, instructions] = Array.from(el.children, p => p.getBoundingClientRect());
            return intro.bottom < aside.top && aside.bottom < instructions.top && el.scrollWidth <= el.clientWidth;
          }), "the three paragraphs have space between them and fit the dialog width");
          await info.getByRole("button", { name: "關閉", exact: true }).click();
          assert.equal(await trigger.evaluate(button => document.activeElement === button), true);
        }
        for (const key of ["Enter", "Space"]) {
          await trigger.focus();
          await page.keyboard.press(key);
          await info.waitFor();
          await page.keyboard.press("Escape");
          assert.equal(await trigger.evaluate(button => document.activeElement === button), true);
        }
        assert.equal(await select.isDisabled(), true);
        assert.equal(await select.inputValue(), value);
      }
      assert.deepEqual(await state(), before, "opening the help never changes shown or saved character data");
      await verifySubclassMenuGuide(page, page.locator(`${controls[width === 390 ? 1 : 0]} + button.subclass-help-button`), info, width);
      assert.deepEqual(await state(), before, "following the guide never changes character data");
      const shortcut = page.locator(`${controls[width === 390 ? 0 : 1]} + button.subclass-help-button`);
      await verifySubclassShortcut(page, shortcut, info, touch ? "tap" : "click");
      assert.deepEqual(await state(), before, "using the shortcut never changes character data");

      if (width === 1280) {
        const original = await page.evaluate(() => WorkspaceCharacters.getActive().id);
        await reloadAsOwner(page);
        await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && window.onboardingTour);
        await verifySubclassShortcut(page, shortcut, info, "click");
        await clickMenuEntry(page, "#user-library-btn");
        assert.equal(await page.locator("#user-library-category").inputValue(), "", "the normal menu still opens all categories");
        await page.keyboard.press("Escape");
        await clickMenuEntry(page, "#switch-character-btn");
        await page.locator("#workspace-home").getByRole("button", { name: "新增角色", exact: true }).click();
        await page.getByRole("button", { name: "建立空白角色", exact: true }).click();
        await page.waitForFunction(id => window.WorkspaceCharacters?.getActive() && WorkspaceCharacters.getActive().id !== id && window.onboardingTour, original);
        await page.evaluate(value => applyStateObject(value), character);
        await verifySubclassShortcut(page, page.locator("#subclass + button.subclass-help-button"), info, "click");
      }

      if (width === 390) {
        const shared = new URL(url);
        shared.hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
        const viewer = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
        try {
          await openCharacter(viewer, shared.href);
          assert.equal(await viewer.locator(".subclass-help-button").count(), 0, "sharing hides the subclass authoring hint");
          assert.equal(await viewer.locator(controls[0]).isDisabled(), true);
          assert.equal(await viewer.locator(controls[1]).isDisabled(), true);
        } finally { await viewer.close(); }

        await page.evaluate(value => applyStateObject(value), {
          ...character, level: "2", __multiclass: { enabled: true, classes: [{ classId: "barbarian", level: 2 }] }
        });
        assert.equal(await page.locator(controls[0]).isHidden(), true);
        assert.equal(await page.locator(".subclass-help-button").count(), 0, "neither class earns a hint before its subclass level");
        await page.evaluate(value => applyStateObject(value), {
          ...character, subclass: "user-sc-11111111",
          __multiclass: { enabled: true, classes: [{ classId: "barbarian", level: 3, subclassId: "user-sc-22222222" }] }
        });
        assert.equal(await page.locator(controls[0]).inputValue(), "user-sc-11111111");
        assert.equal(await page.locator(controls[1]).inputValue(), "user-sc-22222222");
        assert.equal(await page.locator(".subclass-help-button").count(), 0, "a missing custom selection never gets this hint");

        assert.equal(await page.evaluate(async value => {
          const works = [["fighter", "試煉鬥士"], ["barbarian", "風暴鬥士"]].map(([classId, name], index) => ({
            id: `user-sc-alt0000${index}`, class: classId, name, shortName: name.slice(0, 2), featureSeq: 1,
            features: [{ n: 1, level: 3, name: "試煉", text: "測試子職特性。" }]
          }));
          const result = await UserContent.replaceLibrary({ version: UserContent.VERSION, subclasses: works });
          applyStateObject(value);
          return result.ok;
        }, character), true);
        for (const [index, selector] of controls.entries()) {
          const select = page.locator(selector);
          assert.equal(await select.isEnabled(), true, "adding a second option keeps the native select editable");
          await select.selectOption(`user-sc-alt0000${index}`);
          assert.equal(await select.inputValue(), `user-sc-alt0000${index}`);
        }
        assert.equal(await page.locator(".subclass-help-button").count(), 0, "editable selects have no overlay");
      }
    } finally { await page.close(); }
  }
  console.log("Subclass help: both roles, touch/mouse, keyboard, guide cancellation, subclass shortcut across reload and characters, saved values, level, missing work and share guards passed.");
}

async function assertSheetCopy(page, stage) {
  const [title, body, progress, highlights] = SHEET_COPY[stage];
  await page.waitForFunction(([expectedTitle, expectedProgress]) =>
    document.getElementById("tour-step-title").textContent === expectedTitle
      && document.getElementById("tour-step-progress").textContent === `${expectedProgress}/8`,
  [title, progress]);
  assert.equal(await page.locator("#tour-step-title").textContent(), title);
  assert.equal(await page.locator("#tour-step-text").textContent(), body);
  assert.equal(await page.locator("#tour-step-progress").textContent(), `${progress}/8`);
  assert.equal(await page.locator("#tour-step-progress").getAttribute("aria-label"), `導覽進度：第 ${progress} 步，共 8 步`);
  assert.deepEqual(await page.locator("#tour-step-text .tour-step-emphasis").allTextContents(), highlights);
}

async function assertTourCopy(page, index) {
  const [title, text, highlights] = TABLETOP_COPY[index];
  assert.equal(await page.locator("#tour-step-title").textContent(), title);
  assert.equal(await page.locator("#tour-step-text").evaluate(el =>
    [...el.childNodes].filter(node => node.nodeName !== "DETAILS").map(node => node.textContent).join("")), text);
  assert.deepEqual(await page.locator("#tour-step-text .tour-step-emphasis").allTextContents(), highlights);
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const id = WorkspaceCharacters.getActive()?.id;
    const role = id ? await WorkspaceCharacters.get(id) : null;
    return {
      data: collectStateObject(),
      storage: {
        local: Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])),
        character: role ? { state: role.state, settings: role.settings } : null
      },
      hash: location.hash,
      dice: document.getElementById("dice-roller-stage")?.innerHTML,
      mode: TabletopMode.getMode(), panel: TabletopMode.getPanel(),
      resourceTab: document.querySelector('.tabletop-resource-tabs [aria-selected="true"]')?.id,
      sheet: document.querySelector(".tab-content.active")?.id,
      scroll: window.scrollY,
      focus: document.activeElement.id
    };
  });
}

async function assertSkillPreview(page) {
  const state = await page.evaluate(() => {
    const items = [...document.querySelectorAll("#tabletop-skill-values > .tabletop-skill-value")];
    const tops = [...new Set(items.map(item => Math.round(item.getBoundingClientRect().top)))].sort((a, b) => a - b);
    const hole = onboardingTour.activeHoles[0];
    const inside = item => {
      const rect = item.getBoundingClientRect();
      return hole.left <= rect.left && hole.right >= rect.right && hole.top <= rect.top && hole.bottom >= rect.bottom;
    };
    const heading = document.querySelector(".tabletop-skills .tabletop-section-heading").getBoundingClientRect();
    const values = Object.fromEntries(items.map(item => [
      item.querySelector(".tabletop-skill-value__label").textContent,
      [item.querySelector(".tabletop-skill-value__value").textContent, item.dataset.skillRank]
    ]));
    return {
      holes: onboardingTour.activeHoles.length,
      headingCovered: hole.top <= heading.top && hole.bottom >= heading.bottom,
      firstRowsCovered: items.filter(item => Math.round(item.getBoundingClientRect().top) <= tops[1]).every(inside),
      laterRowsCovered: items.some(item => Math.round(item.getBoundingClientRect().top) > tops[1] && inside(item)),
      values: ["運動", "體操", "奧祕", "自然", "洞悉", "威嚇", "欺瞞"].map(name => values[name])
    };
  });
  assert.deepEqual(state, {
    holes: 1, headingCovered: true, firstRowsCovered: true, laterRowsCovered: false,
    values: [["+6", "proficient"], ["+3", "untrained"], ["+3", "proficient"], ["+3", "proficient"],
      ["+2", "untrained"], ["+1", "proficient"], ["-1", "untrained"]]
  }, "skills step highlights the first two rows and shows the example scores and proficiencies");
}

async function ready(page, index) {
  await page.waitForFunction(index => onboardingTour.active && !onboardingTour.isTransitioning && onboardingTour.currentIndex === index, index);
}

async function pointBuyReady(page, phase) {
  await page.waitForFunction(phase => onboardingTour.active && !onboardingTour.isTransitioning
    && onboardingTour.currentIndex === 2 && onboardingTour.stepPhase === phase && onboardingTour.presentationFrame === null, phase);
}

// 4/8 temporarily leaves only STR and DEX, moves the points line under them and frames the base column.
async function assertPointBuyFocus(page) {
  const state = await page.evaluate(() => {
    const visible = element => element.getClientRects().length > 0;
    const hole = onboardingTour.activeHoles[0];
    const inside = rect => hole.left <= rect.left && hole.right >= rect.right && hole.top <= rect.top && hole.bottom >= rect.bottom;
    const modal = document.getElementById("point-buy-modal");
    const row = ability => modal.querySelector(`.point-buy-row[data-ability="${ability}"]`);
    const arrows = ["str", "dex"].map(ability => row(ability).querySelector('[data-action="base-inc"]').getBoundingClientRect());
    const decrease = ["str", "dex"].map(ability => row(ability).querySelector('[data-action="base-dec"]').getBoundingClientRect());
    const labels = ["str", "dex"].map(ability => row(ability).querySelector(".point-buy-ability").getBoundingClientRect());
    const summary = modal.querySelector(".point-buy-summary");
    const parts = [...summary.children].map(part => part.getBoundingClientRect());
    const head = modal.querySelector(".point-buy-table-head");
    const bonus = row("dex").querySelector(".point-buy-control-group--bonus");
    const contentRight = Math.max(...arrows.map(rect => rect.right), ...parts.map(rect => rect.right));
    return {
      holes: onboardingTour.activeHoles.length,
      rows: [...modal.querySelectorAll(".point-buy-row")].filter(visible).map(element => element.dataset.ability),
      controlsInside: [...arrows, ...decrease, ...labels].every(inside),
      pointsInside: parts.every(inside),
      pointsUnderDex: Math.abs(summary.getBoundingClientRect().top - row("dex").getBoundingClientRect().bottom) <= 12,
      stopsAtContent: Math.abs(hole.right - (contentRight + 6)) <= 1,
      headCovered: !visible(head) || hole.top <= head.getBoundingClientRect().top,
      bonusOutside: !visible(bonus) || bonus.querySelector("button").getBoundingClientRect().left >= hole.right,
      bonusHiddenOnNarrow: innerWidth >= 500 || !visible(bonus),
      totalOutside: row("dex").querySelector(".point-buy-total").getBoundingClientRect().left >= hole.right
    };
  });
  assert.deepEqual(state, {
    holes: 1, rows: ["str", "dex"], controlsInside: true, pointsInside: true, pointsUnderDex: true, stopsAtContent: true,
    headCovered: true, bonusOutside: true, bonusHiddenOnNarrow: true, totalOutside: true
  }, "4/8 shows only STR/DEX with the points line, framed up to the base-value arrows");
}

async function assertPointBuyFullLayout(page, message) {
  assert.deepEqual(await page.evaluate(() => {
    const visible = element => element.getClientRects().length > 0;
    const modal = document.getElementById("point-buy-modal");
    return {
      focus: modal.classList.contains("onboarding-tour-point-buy-focus"),
      rows: [...modal.querySelectorAll(".point-buy-row")].filter(visible).map(element => element.dataset.ability),
      bonus: [...modal.querySelectorAll(".point-buy-control-group--bonus")].filter(visible).length
    };
  }), { focus: false, rows: ["str", "dex", "con", "int", "wis", "cha"], bonus: 6 }, message);
}

async function assertPointBuyFocusRemoved(page, message) {
  assert.equal(await page.locator("#point-buy-modal.onboarding-tour-point-buy-focus").count(), 0, message);
}

async function identityDetailsReady(page) {
  await page.waitForFunction(() => onboardingTour.active && !onboardingTour.isTransitioning
    && onboardingTour.currentIndex === 0 && onboardingTour.stepPhase === 1);
  assert.equal(await page.locator("#tour-step-title").textContent(), "⚔️ 建立你的角色");
  assert.equal(await page.locator("#tour-step-text").textContent(), "點此查看職業、種族等詳情。");
  assert.equal(await page.locator("#tour-step-progress").textContent(), "1/8");
  assert.equal(await page.locator("#tour-prev-btn").isEnabled(), true);
  assert.equal(await page.evaluate(() => {
    const holes = onboardingTour.activeHoles;
    const button = document.querySelector('.basic-pair-field--class .mini-stat-label--features').getBoundingClientRect();
    const tip = document.getElementById("tour-tooltip").getBoundingClientRect();
    return holes.length === 1 && Math.abs(holes[0].left - (button.left - 8)) < 1
      && Math.abs(holes[0].right - (button.right + 8)) < 1
      && Math.abs(holes[0].top - (button.top - 8)) < 1
      && Math.abs(holes[0].bottom - (button.bottom + 8)) < 1
      && tip.left >= 0 && tip.top >= 0 && tip.right <= innerWidth && tip.bottom <= innerHeight;
  }), true, "1/8 details highlights only the class info label, with the tooltip inside the viewport");
}

async function closed(page) {
  await page.waitForFunction(() => !onboardingTour.active);
  // Include outstanding layout/animation callbacks and the autosave debounce.
  await page.waitForTimeout(650);
  assert.equal(await page.locator("#tour-overlay").isVisible(), false);
  assert.equal(await page.locator('.app-dialog[data-tour-spell-preview]').count(), 0);
  assert.equal(await page.locator("#tour-overlay.onboarding-resource-step").count(), 0);
  assert.equal(await page.locator("#main-content").evaluate(el => el.inert), false);
  assert.equal(await page.evaluate(() => document.body.style.touchAction), "");
  assert.equal(await page.locator(".tabs-shell").evaluate(el => getComputedStyle(el).visibility), "visible");
}

// 2/8, 6/8 and the first-table action step hide the fixed tab bar and put the highlight at the top.
async function assertBarHiddenWithTargetAtTop(page, selector, message) {
  await page.waitForFunction(() => !onboardingTour.isTransitioning);
  const state = await page.evaluate(selector => ({
    bar: getComputedStyle(document.querySelector(".tabs-shell")).visibility,
    top: document.querySelector(selector).getBoundingClientRect().top,
    canScroll: document.body.scrollHeight - innerHeight > scrollY + 1
  }), selector);
  assert.equal(state.bar, "hidden", message);
  assert(Math.abs(state.top - 8) <= 1 || (state.top > 8 && !state.canScroll), `${message}: ${JSON.stringify(state)}`);
}

async function enter(page) {
  await clickMenuEntry(page, "#usage-guide-btn");
  if (!await page.evaluate(() => SHARE_MODE)) await page.getByRole("button", { name: "初次遊玩", exact: true }).click();
  await ready(page, 0);
}

async function assertLayout(page) {
  const layout = await page.evaluate(() => {
    const tip = document.getElementById("tour-tooltip").getBoundingClientRect();
    const ring = document.getElementById("tour-focus-ring").getBoundingClientRect();
    const next = document.getElementById("tour-next-btn").getBoundingClientRect();
    return { tip: { left: tip.left, top: tip.top, right: tip.right, bottom: tip.bottom },
      highlightVisible: ring.width > 0 && ring.height > 0 && ring.bottom > 0 && ring.top < innerHeight,
      nextVisible: next.top >= 0 && next.bottom <= innerHeight,
      width: innerWidth, height: innerHeight, index: onboardingTour.currentIndex, ring: { left: ring.left, top: ring.top, bottom: ring.bottom, width: ring.width },
      dragged: Boolean(onboardingTour.tooltipDragPosition), scroll: scrollY, holes: onboardingTour.steps[onboardingTour.currentIndex].getHoles(), panel: TabletopMode.getPanel(), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert(layout.tip.left >= 0 && layout.tip.top >= 0 && layout.tip.right <= layout.width && layout.tip.bottom <= layout.height, JSON.stringify(layout));
  if (layout.index === 0) {
    assert.equal(layout.holes.length, 1, "mode introduction highlights the menu button");
    assert(layout.highlightVisible, JSON.stringify(layout));
  } else if (layout.index === 1 || layout.index === 7) {
    assert.equal(layout.holes.length, 0, "centered steps do not highlight any page content");
    assert.equal(await page.locator("#tour-focus-ring").isVisible(), false);
    assert.equal(await page.locator("#tour-focus-ring-secondary").isVisible(), false);
    if (!await page.evaluate(() => onboardingTour.tooltipDragPosition)) {
      assert(Math.abs((layout.tip.left + layout.tip.right) / 2 - layout.width / 2) <= 1, "introduction is horizontally centered");
      assert(Math.abs((layout.tip.top + layout.tip.bottom) / 2 - layout.height / 2) <= 1, "introduction is vertically centered");
    }
  } else {
    assert(layout.highlightVisible, JSON.stringify(layout));
    if (!layout.dragged) {
      const expectedLeft = Math.min(layout.width - (layout.tip.right - layout.tip.left) - 10, Math.max(10, layout.ring.left));
      assert(Math.abs(layout.tip.left - expectedLeft) <= 1, `tooltip aligns with the highlight's left edge: ${JSON.stringify(layout)}`);
    }
  }
  assert(layout.nextVisible && !layout.overflow, JSON.stringify(layout));
}

async function waitForTooltipLayout(page) {
  // Mobile emulation can report the previous fixed-position rect briefly after a tour step.
  // Wait for the rendered position before choosing pointer coordinates.
  await page.waitForFunction(() => {
    const tip = document.getElementById("tour-tooltip");
    return Math.abs(tip.getBoundingClientRect().top - parseFloat(tip.style.top)) <= 1;
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function verifyTooltipDrag(page) {
  await waitForTooltipLayout(page);
  const heading = await page.locator(".tour-heading-row").boundingBox();
  const before = await page.locator("#tour-tooltip").boundingBox();
  const deltaY = before.y >= 50 ? -40 : 40;
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await page.mouse.down();
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2 + deltaY, { steps: 5 });
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2 + deltaY);
  await page.mouse.up();
  const after = await page.locator("#tour-tooltip").boundingBox();
  assert(Math.abs(after.y - (before.y + deltaY)) <= 1,
    `heading drags the tooltip: ${JSON.stringify({ before, after, deltaY })}`);
  await page.evaluate(() => onboardingTour.renderStep({ ensureFocus: false }));
  assert.deepEqual(await page.locator("#tour-tooltip").boundingBox(), after, "render preserves dragged position");
}

// 拖曳說明框時最多可移出畫面 75%，碰到練習用骰子則提早停下。
async function verifyTooltipDragLimits(page, { dicePractice = false } = {}) {
  const tip = () => page.locator("#tour-tooltip").boundingBox();
  const drag = async (from, dx, dy) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
    await page.mouse.up();
  };
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const text = await page.locator("#tour-step-text").boundingBox();
  const start = await tip();
  await drag({ x: text.x + 6, y: text.y + 6 }, 2, 1);
  assert.deepEqual(await tip(), start, "a slightly unsteady tap does not move the window");
  await drag({ x: text.x + 6, y: text.y + 6 }, 0, 20);
  assert(Math.abs((await tip()).y - (start.y + 20)) <= 1, "dragging the guidance text moves the window");
  // Each drag grabs a visible, non-button point and stays inside the viewport.
  let box = await tip();
  await drag({ x: box.x + box.width / 2, y: box.y + 12 }, 0, viewport.height - 1 - (box.y + 12));
  box = await tip();
  const dice = dicePractice && await page.locator("#dice-roller-fab").boundingBox();
  if (dice && box.x + box.width > dice.x && box.x < dice.x + dice.width) {
    const gap = dice.y - box.y - box.height;
    assert(gap >= 0 && gap <= 16, `拖曳到最底時仍可按骰子：${JSON.stringify({ box, dice })}`);
    await assertTourDiceClear(page, 2);
  } else {
    assert(Math.abs(box.y - (viewport.height - box.height * 0.25)) <= 1, `bottom keeps 25% visible: ${JSON.stringify(box)}`);
  }
  await drag({ x: box.x + box.width / 2, y: box.y + 12 }, 0, 1 - (box.y + 12));
  box = await tip();
  assert(Math.abs(box.y - 10) <= 1, `the heading never leaves the top: ${JSON.stringify(box)}`);
  await drag({ x: box.x + box.width - 4, y: box.y + 12 }, 1 - (box.x + box.width - 4), 0);
  box = await tip();
  assert(Math.abs(box.x + box.width * 0.75) <= 1, `left keeps 25% visible: ${JSON.stringify(box)}`);
  const grab = box.x + box.width * 0.875;
  await drag({ x: grab, y: box.y + 12 }, 10 - box.x, 0);
  box = await tip();
  assert(box.x >= 0 && box.x + box.width <= viewport.width, `the visible part drags the window back: ${JSON.stringify(box)}`);
  await drag({ x: box.x + 4, y: box.y + 12 }, viewport.width - 1 - (box.x + 4), 0);
  box = await tip();
  assert(Math.abs(box.x - (viewport.width - box.width * 0.25)) <= 1, `right keeps 25% visible: ${JSON.stringify(box)}`);
  await page.evaluate(() => {
    onboardingTour.tooltipDragPosition = null;
    return onboardingTour.renderStep({ ensureFocus: false, animate: false });
  });
}

// 2/8 同時亮起「決定屬性」與六項屬性，兩者都在畫面內，說明不蓋住按鈕。
async function assertAbilityStep(page) {
  await assertSheetCopy(page, 1);
  assert.deepEqual(await page.evaluate(() => {
    const [hole] = onboardingTour.activeHoles;
    const [button, grid] = ["#set-default-abilities", "#tab-basic .ability-grid"].map(selector => document.querySelector(selector).getBoundingClientRect());
    const covers = rect => hole.left < rect.left && hole.right > rect.right && hole.top < rect.top && hole.bottom > rect.bottom;
    return {
      holes: onboardingTour.activeHoles.length, button: covers(button), grid: covers(grid),
      pressable: Boolean(document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2)?.closest("#set-default-abilities")),
      icon: document.querySelector("#tour-step-title use")?.getAttribute("href"),
      menuOpen: document.getElementById("utility-menu-toggle").getAttribute("aria-expanded")
    };
  }), { holes: 1, button: true, grid: true, pressable: true, icon: "#icon-d20", menuOpen: "false" },
  "step 2 highlights 決定屬性 together with the ability grid, without opening the menu");
}

async function assertActionPreview(page, mode, labels, selected, description) {
  await page.waitForFunction(() => onboardingTour.presentationFrame === null);
  const preview = page.locator("#tabletop-tour-action-preview");
  const tabs = page.locator(".tabletop-action-tabs [role=tab]:visible");
  assert.deepEqual(await tabs.allTextContents(), ["動作", "附贈", "移動", "反應"]);
  assert.equal(await page.locator("#tabletop-turn-help:visible, #tabletop-action-manage:visible").count(), 0);
  assert.equal(await page.locator("#tabletop-action-tab-" + mode).getAttribute("aria-selected"), "true");
  assert.equal(await page.locator("#tabletop-action-panel-" + mode + " > #tabletop-tour-action-preview").isVisible(), true);
  assert.deepEqual(await page.locator(".tabletop-action-panel:visible button:visible > span:first-child").allTextContents(), labels);
  assert.equal(await preview.locator('button[aria-pressed="true"].is-selected > span:first-child').textContent(), selected);
  assert.equal(await page.locator(".tabletop-action-context:visible").count(), 0);
  assert.equal(await page.locator(".tabletop-action-description__copy:visible").textContent(), description);
  const bounds = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const ring = rect("#tour-focus-ring");
    const tip = rect("#tour-tooltip");
    const targets = [".tabletop-action-browser .tabletop-section-heading", ".tabletop-action-tabs",
      "#tabletop-tour-action-preview", "#tabletop-tour-action-preview .tabletop-action-description"].map(rect);
    return {
      holes: onboardingTour.activeHoles.length, atTop: Math.abs(ring.top) <= 1,
      covered: targets.every(r => ring.left <= r.left && ring.right >= r.right && ring.top <= r.top && ring.bottom >= r.bottom),
      fits: Math.abs(tip.top - ring.bottom - 10) <= 1 && tip.bottom <= innerHeight,
      step: document.getElementById("tour-step-progress").textContent
    };
  });
  assert.deepEqual(bounds, { holes: 1, atTop: true, covered: true, fits: true, step: "5/8" }, mode);
  await assertLayout(page);
}

async function verifyTour(page, { width, height, caster, mode, complete }) {
  await page.setViewportSize({ width, height });
  await page.evaluate(({ caster, mode }) => {
    for (const [id, value] of [["race", "dwarf"], ["background", "soldier"]]) {
      document.getElementById(id).value = value;
      document.getElementById(id).dispatchEvent(new Event("change", { bubbles: true }));
    }
    const control = document.getElementById("class");
    control.value = caster ? "wizard" : "fighter";
    control.dispatchEvent(new Event("change", { bubbles: true }));
    document.getElementById("level").value = "1";
    document.getElementById("level").dispatchEvent(new Event("change", { bubbles: true }));
    showTab("equipment");
    TabletopMode.setPanel("resources", { restoreScroll: false });
    TabletopMode.setMode(mode, { restoreScroll: false });
    if (mode === "tabletop") document.getElementById("tabletop-resource-tab-inventory").click();
    document.getElementById("utility-menu-toggle").focus();
  }, { caster, mode });
  await page.waitForTimeout(750);
  await page.evaluate(async () => { window.scrollTo(0, 130); await window.flushPendingAutosave?.(); });
  const before = await snapshot(page);
  await enter(page);
  assert.equal(await page.evaluate(() => onboardingTour.steps.length), 8);
  await assertTourCopy(page, 0);
  await assertLayout(page);
  assert.equal(await page.evaluate(() => onboardingTour.tabletopMenuGuidePhase), "button");
  assert.equal(await page.locator("#utility-menu-toggle").getAttribute("aria-expanded"), "true");
  assert.equal(await page.evaluate(() => {
    const hole = onboardingTour.activeHoles[0];
    const button = document.querySelector("#tabletop-mode-toggle .d20-face__label").getBoundingClientRect();
    return hole && hole.left <= button.left && hole.right >= button.right
      && hole.top <= button.top && hole.bottom >= button.bottom;
  }), true, "introduction highlights the mode button after opening the menu");
  await page.locator("#tour-next-btn").click();
  await ready(page, 1);
  const examples = page.locator("#tour-step-text details");
  assert.equal(await examples.evaluate(el => el.open), false);
  await assertTourCopy(page, 1, caster);
  assert.equal(await examples.locator("summary").textContent(), "查看更多範例");
  assert.deepEqual(await examples.locator("p").allTextContents(), [
    "探索：「我檢查雕像後方，看看是否藏有機關。」",
    "社交：「我拿出貨單，試著讓守衛相信我們是商人。」",
    "戰鬥：「我靠近哥布林，拔出長劍攻擊。」"
  ]);
  await assertLayout(page);
  await verifyTooltipDrag(page);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "SUMMARY");
  await page.keyboard.press("Enter");
  assert.equal(await examples.evaluate(el => el.open), true);
  await assertLayout(page);
  if (process.env.DND_ONBOARDING_SCREENSHOT_DIR && width === 390 && !caster && mode === "sheet" && !complete) {
    fs.mkdirSync(process.env.DND_ONBOARDING_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(process.env.DND_ONBOARDING_SCREENSHOT_DIR, "examples-mobile.png") });
  }
  await page.keyboard.press("Enter");
  for (let index = 2; index < 8; index++) {
    await page.locator("#tour-next-btn").click();
    await ready(page, index);
    await assertLayout(page);
    await assertTourCopy(page, index, caster);
    if (index === 2) {
      await verifyTooltipDrag(page);
      await verifyTooltipDragLimits(page, { dicePractice: true });
      await assertSkillPreview(page);
    }
    if (index === 3) {
      await page.locator("#tour-prev-btn").click();
      await ready(page, 2);
      await assertSkillPreview(page);
      await page.locator("#tour-next-btn").click();
      await ready(page, 3);
      assert.equal(await page.evaluate(() => document.querySelector(".tabletop-skill-value__value").textContent
        === (document.getElementById("skill-運動").value.trim() || "—")), true,
        "leaving the skills step restores the character's own values");
    }
    if (index === 4) {
      const attack = () => assertActionPreview(page, "action", ["攻擊", "撤離"], "攻擊", "你可以用武器攻擊，也可以徒手打擊。");
      await attack();
      assert.equal(await page.locator(".tabs-shell").evaluate(el => getComputedStyle(el).visibility), "hidden",
        "action step hides the menu button");
      if (process.env.DND_ONBOARDING_SCREENSHOT_DIR && width === 390 && !caster && mode === "sheet" && !complete) {
        await page.screenshot({ path: path.join(process.env.DND_ONBOARDING_SCREENSHOT_DIR, "actions-mobile.png") });
      }
      if (!caster && mode === "sheet" && !complete) {
        const preview = page.locator("#tabletop-tour-action-preview");
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.id), "tabletop-action-tab-action");
        await page.keyboard.press("ArrowRight");
        await assertActionPreview(page, "bonus", ["喝藥水"], "喝藥水", "以附贈喝下一瓶治療藥水，恢復 2d4 + 2 點生命值。");
        await preview.getByRole("button", { name: "喝藥水" }).click();
        await page.locator("#tabletop-action-tab-movement").click();
        await assertActionPreview(page, "movement", ["攀爬", "跳遠"], "攀爬", "沒有攀爬速度時，爬 1 格通常要花 10 呎移動力。");
        await preview.getByRole("button", { name: "跳遠" }).click();
        await assertActionPreview(page, "movement", ["攀爬", "跳遠"], "跳遠", "力量值為 12 時，助跑至少 10 呎後，最多能跳 12 呎。跳躍也會消耗移動力。");
        await page.locator("#tabletop-action-tab-reaction").click();
        await assertActionPreview(page, "reaction", ["藉機攻擊", "直覺閃避"], "藉機攻擊", "看得見的敵人自行走出你的觸及範圍前，你可以對它做一次近戰攻擊。");
        await preview.getByRole("button", { name: "直覺閃避 盜賊 5 級" }).click();
        await assertActionPreview(page, "reaction", ["藉機攻擊", "直覺閃避"], "直覺閃避", "看得見的敵人命中你時，你可以讓這次攻擊的傷害減半（無條件捨去）。");
        await page.locator("#tabletop-action-tab-action").click();
        await preview.getByRole("button", { name: "撤離" }).click();
        await assertActionPreview(page, "action", ["攻擊", "撤離"], "撤離", "撤離後，本回合的移動不會引發藉機攻擊。");
        await page.locator("#tabletop-action-tab-bonus").click();
        await page.locator("#tabletop-action-tab-action").click();
        await attack();
      }
      await page.locator("#tour-prev-btn").click();
      await ready(page, index - 1);
      assert.equal(await page.locator("#tabletop-tour-action-preview").count(), 0);
      assert.equal(await page.locator("#tabletop-action-manage").evaluate(el => el.parentElement.hidden), false);
      assert.equal(await page.locator(".tabs-shell").evaluate(el => getComputedStyle(el).visibility), "visible");
      await page.locator("#tour-next-btn").click();
      await ready(page, index);
    }
    if (index === 5) {
      assert.equal(await page.locator("#tabletop-tour-action-preview").count(), 0, "leaving the action step removes the example");
      const spellPreview = await page.evaluate(() => {
        const dialog = document.querySelector('.app-dialog[data-tour-spell-preview]');
        const copy = dialog?.querySelector('.tabletop-spell-detail__copy');
        const hole = onboardingTour.activeHoles[0];
        const titleHole = onboardingTour.activeHoles[1];
        const title = dialog?.querySelector('.app-dialog__header h2');
        const titleRange = document.createRange();
        if (title) titleRange.selectNodeContents(title);
        const titleText = titleRange.getBoundingClientRect();
        const tip = document.getElementById('tour-tooltip').getBoundingClientRect();
        const expected = [
          '學派: 惑控', '施法時間: 動作', '射程: 30呎', '成分: V、S、M',
          '材料: 一個水果小餡餅和一片羽毛', '持續時間: 專注，最長1分鐘'
        ];
        return {
          dialog: Boolean(dialog), copy: Boolean(copy), lines: expected.map(line => copy?.textContent.includes(line)),
          hole, copyRect: copy?.getBoundingClientRect().toJSON(), tipTop: tip.top,
          title: title?.textContent, titleHole, titleText: titleText.toJSON(),
          titleCovered: Boolean(titleHole) && titleHole.left <= titleText.left && titleHole.right >= titleText.right
            && titleHole.top <= titleText.top && titleHole.bottom >= titleText.bottom
            && titleHole.right - titleHole.left <= titleText.width + 13,
          overlayInert: document.getElementById('tour-overlay').inert
        };
      });
      assert(spellPreview.dialog && spellPreview.copy && spellPreview.lines.every(Boolean)
        && spellPreview.hole?.top >= spellPreview.copyRect.top - 6
        && spellPreview.hole.bottom < spellPreview.copyRect.bottom
        && spellPreview.tipTop >= spellPreview.hole.bottom - 1
        && spellPreview.title === "狂笑術" && spellPreview.titleCovered
        && !spellPreview.overlayInert,
      `spell step previews Hideous Laughter and highlights its metadata and name: ${JSON.stringify(spellPreview)}`);
      if (width === 1280 && !caster && mode === "sheet" && !complete) {
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.getElementById("tour-tooltip").contains(document.activeElement)), true);
        await page.locator("#tour-prev-btn").click();
        await ready(page, 4);
        assert.equal(await page.locator('.app-dialog[data-tour-spell-preview]').count(), 0);
        await page.locator("#tour-next-btn").click();
        await ready(page, 5);
      }
    }
    if (index === 6) {
      const resourceStep = await page.evaluate(() => {
        const root = document.getElementById('tabletop-rest-resources');
        const inspiration = root.querySelector('.tabletop-rest-heading > .tabletop-resource-inline-checks');
        const rest = [...root.querySelectorAll('[data-rest]')].map(button => button.getBoundingClientRect());
        const hitDice = root.querySelector('[data-resource-key="hit-dice"]');
        const holes = onboardingTour.activeHoles;
        const tip = document.getElementById('tour-tooltip').getBoundingClientRect();
        const contains = (hole, rect) => Boolean(hole) && hole.left <= rect.left && hole.right >= rect.right
          && hole.top <= rect.top && hole.bottom >= rect.bottom;
        const overlaps = (hole, rect) => hole.left < rect.right && hole.right > rect.left && hole.top < rect.bottom && hole.bottom > rect.top;
        const labelAndCheckbox = [...inspiration.children].map(child => child.getBoundingClientRect());
        return {
          label: inspiration.querySelector('.proficiency-use-checks__label')?.textContent,
          hitDiceTitle: hitDice?.querySelector('h4 span')?.textContent,
          holes,
          covers: holes.length === 2 && labelAndCheckbox.every(rect => contains(holes[0], rect))
            && contains(holes[1], hitDice.getBoundingClientRect()),
          restCovered: rest.some(rect => holes.some(hole => overlaps(hole, rect))),
          tipTop: tip.top,
          tipHeight: tip.height,
          viewportHeight: innerHeight,
          dialog: Boolean(document.querySelector('.app-dialog[data-tour-spell-preview]'))
        };
      });
      assert(resourceStep.label === "英雄激勵" && resourceStep.hitDiceTitle === "生命骰"
        && resourceStep.covers && !resourceStep.restCovered && !resourceStep.dialog
        && (resourceStep.tipTop >= resourceStep.holes[1].bottom - 1
          || resourceStep.holes[1].bottom + 10 + resourceStep.tipHeight > resourceStep.viewportHeight - 10),
      `resource step highlights 英雄激勵 and 生命骰 on the character's real rows, not the rest buttons: ${JSON.stringify(resourceStep)}`);
      if (width <= 600) assert(resourceStep.holes[0].top <= 40,
        `phones scroll 英雄激勵 to the top: ${JSON.stringify(resourceStep.holes)}`);
      if (width === 1280 && !caster && mode === "sheet" && !complete) {
        // The real row sits in the highlight, but the tour must not let it change.
        const checkbox = page.locator('#tabletop-rest-resources .tabletop-resource-inline-checks input[type="checkbox"]');
        const box = await checkbox.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        assert.equal(await page.locator("#heroic-inspiration").isChecked(), false, "the highlighted checkbox stays display-only during the tour");
        await page.locator("#tour-prev-btn").click();
        await ready(page, 5);
        assert.equal(await page.locator("#tour-overlay.onboarding-resource-step").count(), 0);
        assert.equal(await page.locator('.app-dialog[data-tour-spell-preview]').count(), 1);
        await page.locator("#tour-next-btn").click();
        await ready(page, 6);
      }
      assert.equal(await page.locator("#tour-next-btn").textContent(), "下一步");
    }
    if (index === 7) {
      assert.equal(await page.locator("#tour-overlay.onboarding-resource-step").count(), 0, "the closing step clears the resource step");
      assert.equal(await page.locator("#tour-step-progress").textContent(), "8/8");
      assert.equal(await page.locator("#tour-next-btn").textContent(), "開始使用跑團模式");
      if (width === 1280 && !caster && mode === "sheet" && !complete) {
        await page.locator("#tour-prev-btn").click();
        await ready(page, 6);
        assert.equal(await page.locator("#tour-overlay.onboarding-resource-step").count(), 1);
        await page.locator("#tour-next-btn").click();
        await ready(page, 7);
      }
    }
  }
  if (complete) await page.locator("#tour-next-btn").click();
  else await page.keyboard.press("Escape");
  await closed(page);
  const after = await snapshot(page);
  for (const key of ["data", "storage", "hash", "dice", "sheet"]) assert.deepEqual(after[key], before[key], `${key}: ${JSON.stringify({ width, caster, mode, complete })}`);
  assert.equal(after.mode, complete ? "tabletop" : before.mode);
  assert.equal(after.panel, complete ? "overview" : before.panel);
  assert.equal(after.resourceTab, before.resourceTab, "離開導覽後保留原本的資源分類");
  assert.equal(after.scroll, complete ? 0 : before.scroll);
  assert.equal(after.focus, complete ? "tabletop-tab-overview" : before.focus);
}

// Sections open their own isolated pages, so they run side by side and their
// animation waits overlap. DND_ONBOARDING_WORKERS=1 runs them one at a time.
const BACKGROUND_WORKERS = Math.max(1, Number(process.env.DND_ONBOARDING_WORKERS) || 4);

// The 24 first-table tour combinations, grouped into lanes that each keep the original order.
const TOUR_LANES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 320, height: 568 }]
  .flatMap(viewport => [false, true].map(caster => ({ viewport, caster })));

async function verifyTourLane(page, { viewport, caster }) {
  for (const mode of ["sheet", "tabletop"]) {
    for (const complete of [false, true]) await verifyTour(page, { ...viewport, caster, mode, complete });
  }
}

async function verifySeparateTourLane(browser, url, lane) {
  const page = await browser.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await openCharacter(page, url);
  await page.waitForFunction(() => window.onboardingTour && window.quickBuild && window.TabletopMode);
  await verifyTourLane(page, lane);
  assert.deepEqual(errors, []);
  await page.close();
}

// Starts the tasks at once, at most `limit` at a time. After a failure no new task
// starts; `done` rejects with the first error once the running ones have finished.
function startTasks(tasks, limit) {
  const queue = [...tasks];
  let failed = false;
  let firstError;
  const worker = async () => {
    while (queue.length && !failed) {
      try { await queue.shift()(); }
      catch (error) { if (!failed) firstError = error; failed = true; }
    }
  };
  const done = Promise.all(Array.from({ length: limit }, worker)).then(() => { if (failed) throw firstError; });
  // Reported when `done` is awaited; this only avoids an early unhandled rejection.
  done.catch(() => {});
  return { done, stop: () => { queue.length = 0; } };
}

// 技能「奧秘」改寫成「奧祕」前存的快速創角草稿：技能選擇換成新字，草稿不被丟掉。
async function verifyLegacyArcanaDraft(browser, url) {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    try {
      localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true");
      if (!sessionStorage.getItem("legacy-arcana-seeded")) {
        sessionStorage.setItem("legacy-arcana-seeded", "1");
        localStorage.setItem("dnd.quickBuildDraft.v1", JSON.stringify({ version: 12, choices: { class: "wizard", classOptions: { skills: ["奧秘", "歷史"] } } }));
      }
    } catch {}
  });
  await openCharacter(page, url);
  await page.waitForFunction(() => window.quickBuild);
  const { draft, migrated } = await page.evaluate(async () => {
    quickBuild.open();
    const record = await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id);
    return { draft: quickBuild.getDraft(), migrated: Boolean(record.settings[quickBuild.storageKey]) };
  });
  assert.equal(migrated, true, "a draft without old autosave is kept in the migrated role");
  assert.deepEqual([draft.choices.class, draft.choices.classOptions.skills], ["wizard", ["奧祕", "歷史"]], "old arcana skill picks in a quick-build draft become 奧祕");
  await page.close();
}

async function verifyLibraryInstallGuide() {
  const output = process.env.DND_LIBRARY_INSTALL_SCREENSHOTS;
  if (output) fs.mkdirSync(output, { recursive: true });
  const seenKey = "dnd.userLibraryInstallGuideSeen.v1";
  for (const [engine, device, platform] of [
    [chromium, devices["Pixel 7"], "android"], [webkit, devices["iPhone 13"], "safari"]
  ]) {
    const browser = await engine.launch();
    try {
      for (const width of [320, 375, 1280]) {
        const desktopSafari = platform === "safari" && width === 1280;
        const context = await browser.newContext({
          ...(desktopSafari ? devices["Desktop Safari"] : device),
          viewport: { width, height: 720 }, serviceWorkers: "block"
        });
        try {
          await context.addInitScript(() => {
            const addEventListener = window.addEventListener;
            window.addEventListener = function (type, listener, options) {
              if (type === "beforeinstallprompt") window.testInstallPromptListener = listener;
              return addEventListener.call(this, type, listener, options);
            };
          });
          await context.route("**/*", route => {
            const url = new URL(route.request().url());
            const preview = url.hostname === "preview.github.io";
            if (!preview && url.hostname !== "twd20.com") return route.abort();
            const pathname = preview ? url.pathname.replace(/^\/dnd-codex\//, "/") : url.pathname;
            const file = path.resolve(__dirname, `.${pathname === "/" ? "/index.html" : pathname}`);
            if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
            return route.fulfill({ path: file });
          });
          const page = await context.newPage();
          const errors = [];
          page.on("pageerror", error => errors.push(String(error)));
          const toggle = page.locator("#utility-menu-toggle");
          const button = page.locator("#pwa-menu-btn");
          const reminder = page.locator('.app-dialog[data-variant="library-install-reminder"]');
          const overview = page.locator('.app-dialog[data-variant="user-library-overview"]');
          const open = () => page.evaluate(platform => window.LibraryInstallGuide.open(platform), platform);
          const screenshot = (name) => output && page.screenshot({ path: path.join(output, `${platform}-${width}-${name}.png`), animations: "disabled" });
          const closeOverview = () => overview.getByRole("button", { name: "關閉", exact: true }).click();
          const getPlatform = () => page.evaluate(() => window.LibraryInstallGuide.getPlatform());
          const record = () => page.evaluate(async key => {
            if (navigator.locks?.request) await navigator.locks.request(key, () => {});
            return dndStorage.getItem(key);
          }, seenKey);
          const sendPromptEvent = ({ trusted = true, available = true } = {}) => page.evaluate(({ trusted, available }) => {
            const event = trusted
              ? { isTrusted: true, preventDefault() { this.defaultPrevented = true; } }
              : new Event("beforeinstallprompt", { cancelable: true });
            if (available) {
              event.prompt = () => { window.installPromptRequested = true; };
              event.userChoice = Promise.resolve({ outcome: "accepted" });
            }
            if (trusted) window.testInstallPromptListener(event);
            else window.dispatchEvent(event);
            return Boolean(event.defaultPrevented);
          }, { trusted, available });
          async function openOverview() {
            await clickMenuEntry(page, "#user-library-btn");
            await overview.waitFor();
          }
          async function assertUnseen() {
            await overview.waitFor({ state: "detached" });
            assert.equal(await record(), null);
            assert.equal(await reminder.count(), 0);
          }
          async function assertBackupReminder() {
            await reminder.getByRole("heading", { name: "備份角色與資料庫" }).waitFor();
            const copy = await reminder.innerText();
            assert.match(copy, /累計 7 天.*可能清除網站資料.*匯出 JSON → 全部.*角色、自創房規和冒險日誌/su);
            assert.doesNotMatch(copy, /加入主畫面|安裝|查看加入/u);
            assert.deepEqual(await reminder.locator(".app-dialog__actions button").allTextContents(), ["知道了"]);
            assert.equal(await record(), "true");
          }
          await openCharacter(page, "https://twd20.com/?analytics=owner");

          await page.evaluate(() => UserContent.replaceLibrary({ version: 2, feats: [
            { id: "user-feat-insttest", name: "旅人專長", type: "general", effects: [{ name: "效果", text: "說明" }] }
          ] }));
          await openOverview();
          await screenshot("overview");
          if (platform === "android") {
            assert.equal(await getPlatform(), null, "Android UA and the site button alone do not prove installability");
            await closeOverview();
            await assertUnseen();
            assert.equal(await sendPromptEvent({ available: false }), false, "an event without prompt() is ignored");
            assert.equal(await sendPromptEvent({ trusted: false }), false, "script-dispatched events are ignored");
            await openOverview();
            await closeOverview();
            await assertUnseen();
            assert.equal(await sendPromptEvent(), true, "a capable event is captured for later use");
            assert.equal(await sendPromptEvent({ available: false }), false, "an invalid event cannot replace the saved event");
            await openOverview();
            assert.equal(await reminder.count(), 0, "the event does not interrupt an open library");
          } else {
            await button.evaluate(element => { element.style.display = "none"; });
            assert.equal(await getPlatform(), "safari", "Safari backups are independent of the install entry");
          }
          await closeOverview();
          if (platform === "safari") {
            await assertBackupReminder();
            await screenshot("reminder");
            if (width === 320) await reminder.getByRole("button", { name: "關閉訊息", exact: true }).click();
            else await reminder.getByRole("button", { name: "知道了", exact: true }).click();
          } else {
            const confirm = reminder.getByRole("button", { name: "查看加入方式" });
            await confirm.waitFor();
            await screenshot("reminder");
            await reminder.getByRole("button", { name: "稍後再說" }).click();
          }
          assert.equal(await toggle.evaluate(element => document.activeElement === element), true);
          assert.equal(await toggle.getAttribute("aria-expanded"), "false");
          await openOverview();
          await closeOverview();
          await overview.waitFor({ state: "detached" });
          assert.equal(await record(), "true");
          assert.equal(await reminder.count(), 0);

          if (platform === "safari" && !desktopSafari) {
            await button.evaluate(element => { element.style.removeProperty("display"); });
            const settings = await openSettings(page);
            await button.click();
            const steps = page.getByRole("dialog", { name: "加入主畫面", exact: true });
            await steps.waitFor();
            assert.equal(await steps.getByRole("listitem").count(), 4);
            assert.match(await steps.textContent(), /分享.*加入主畫面.*網頁 App.*匯出 JSON → 全部.*匯入 JSON/s);
            assert.equal(await steps.locator("ol").evaluate(list => list.scrollWidth <= list.clientWidth), true);
            await steps.getByRole("status").waitFor();
            assert.equal(await steps.getByRole("button", { name: "下載離線資料", exact: true }).count(), 1);
            await screenshot("steps");
            await steps.getByRole("button", { name: "關閉", exact: true }).click();
            assert.equal(await button.evaluate(element => document.activeElement === element), true, "closing the steps returns to the settings row");
            await page.keyboard.press("Escape");
            await settings.waitFor({ state: "detached" });
            assert.equal(await toggle.evaluate(element => document.activeElement === element), true);
          } else if (platform === "android") {
            // 提醒直接打開安裝視窗，不用再到選單裡找。取消後可以從設定再打開。
            const confirm = reminder.getByRole("button", { name: "查看加入方式" });
            const install = page.getByRole("dialog", { name: "加入主畫面", exact: true });
            assert.equal(await open(), true);
            await confirm.tap();
            await install.waitFor();
            assert.equal(await toggle.getAttribute("aria-expanded"), "false");
            await screenshot("install");
            await page.keyboard.press("Escape");
            assert.equal(await toggle.evaluate(element => document.activeElement === element), true);
            const settings = await openSettings(page);
            await button.tap();
            await install.waitFor();
            await install.getByRole("button", { name: "稍後", exact: true }).tap();
            await page.keyboard.press("Escape");
            await settings.waitFor({ state: "detached" });
            assert.equal(await open(), true);
            await confirm.tap();
            await install.waitFor();
            assert.equal(await page.evaluate(() => window.installPromptRequested), undefined);
            await install.getByRole("button", { name: "安裝", exact: true }).tap();
            assert.equal(await page.evaluate(() => window.installPromptRequested), true);
            assert.equal(await getPlatform(), null, "the prompt is no longer available after it is used");
            await sendPromptEvent();
            await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
            assert.equal(await getPlatform(), null, "an installation from the browser also clears the prompt");
          }
          assert.equal(await page.evaluate(() => {
            Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
            return LibraryInstallGuide.getPlatform();
          }), null);
          assert.equal(await page.evaluate(() => {
            delete navigator.standalone;
            history.replaceState(null, "", "#s2=example");
            return LibraryInstallGuide.getPlatform();
          }), null);
          assert.deepEqual(errors, []);
          await openCharacter(page, "https://preview.github.io/dnd-codex/?analytics=owner");
          assert.equal(await button.evaluate(element => element.hidden), true, "the preview has no install entry");
          assert.equal(await getPlatform(), platform === "safari" ? "safari" : null);
          await openOverview();
          await closeOverview();
          if (platform === "safari") {
            await assertBackupReminder();
            await reminder.getByRole("button", { name: "知道了", exact: true }).click();
          } else {
            await assertUnseen();
          }
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log("Library exit: Chromium Android and WebKit Safari at 320/375/1280, late/consumed install event, backup-only copy, manual steps, focus, standalone, sharing and preview passed.");
}

async function main() {
  if (process.argv.includes("--library-install-only")) return verifyLibraryInstallGuide();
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
  let background = null;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.DND_BROWSER_CHANNEL ? { channel: process.env.DND_BROWSER_CHANNEL } : {}) });
    const page = await browser.newPage();
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    const url = `http://127.0.0.1:${server.address().port}/index.html?analytics=owner`;
    if (process.argv.includes("--dice-only")) {
      await verifyTabletopDiceAndKeyStats(browser, url);
      return;
    }
    if (process.argv.includes("--guides-only")) {
      await verifyHomeGuides(browser, url);
      await openCharacter(page, url);
      for (const [name, kind] of [["認識角色卡", "sheet"], ["初次遊玩", "tabletop"]]) {
        const id = await page.evaluate(() => WorkspaceCharacters.getActive().id);
        await clickMenuEntry(page, "#usage-guide-btn");
        await page.getByRole("button", { name, exact: true }).click();
        await ready(page, 0);
        assert.deepEqual(await page.evaluate(() => [onboardingTour.kind, WorkspaceCharacters.getActive().id]), [kind, id]);
        await page.locator("#tour-skip-btn").click();
        await closed(page);
      }
      assert.deepEqual(errors, []);
      await verifyQuickBuildEntry(browser, url);
      await verifyShareModeEntries(browser, url);
      return;
    }
    if (process.argv.includes("--subclass-help-only")) {
      await verifySubclassHelp(browser, url);
      return;
    }
    await openCharacter(page, url);
    await page.waitForFunction(() => window.onboardingTour && window.quickBuild && window.TabletopMode);
    if (process.argv.includes("--imports-only")) {
      await verifyQuickBuildSafety(browser, url);
      await verifyCharacterHome(browser, url);
      await verifyQuickBuildBackgroundCards(browser, url);
      await verifyQuickBuildRaceCards(browser, url);
      await verifyQuickBuildGuidanceCopy(browser, url);
      await verifyLegacyArcanaDraft(browser, url);
      await verifyShareModeEntries(browser, url);
      await verifyImports(browser, url);
      await verifyImports(browser, url, { width: 390, height: 844 });
      await verifyPdfLifecycle(browser, url);
      return;
    }
    if (process.argv.includes("--touch-only")) {
      await verifyIdentityGuidance(browser, url);
      await verifyAbilityGuidance(browser, url);
      await verifyPointBuyGuidance(browser, url);
      await verifyTouch(browser, url);
      return;
    }
    background = startTasks([
      ...TOUR_LANES.slice(0, -1).map(lane => () => verifySeparateTourLane(browser, url, lane)),
      () => verifyCharacterHome(browser, url),
      () => verifyHomeGuides(browser, url),
      () => verifySubclassHelp(browser, url),
      () => verifySheetExitSafety(browser, url),
      () => verifyQuickBuildSafety(browser, url),
      () => verifyIdentityGuidance(browser, url),
      () => verifyImports(browser, url),
      () => verifyImports(browser, url, { width: 390, height: 844 }),
      () => verifyTabletopDiceAndKeyStats(browser, url),
      () => verifyAbilityGuidance(browser, url),
      () => verifyPointBuyGuidance(browser, url),
      () => verifyFirstTableCharacterData(browser, url),
      () => verifyQuickBuildEntry(browser, url),
      () => verifyShareModeEntries(browser, url),
      () => verifyTouch(browser, url),
      () => verifyPdfLifecycle(browser, url),
      () => verifyQuickBuildBackgroundCards(browser, url),
      () => verifyQuickBuildRaceCards(browser, url),
      () => verifyQuickBuildGuidanceCopy(browser, url),
      () => verifyLegacyArcanaDraft(browser, url)
    ], BACKGROUND_WORKERS);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => onboardingTour.start());
    await ready(page, 0);
    assert.equal(await page.evaluate(() => {
      const origin = onboardingTour.activeHoles[1];
      const tip = document.getElementById("tour-tooltip").getBoundingClientRect();
      return origin && Math.abs(tip.left - origin.left) <= 1 && tip.top >= origin.bottom;
    }), true, "sheet introduction aligns below the origin row on desktop");
    await page.locator("#tour-skip-btn").click();
    await closed(page);
    // The main page keeps the last lane, so the steps below start from the same state as before.
    await verifyTourLane(page, TOUR_LANES.at(-1));

    const beforeSpellCancel = await snapshot(page);
    await page.evaluate(() => onboardingTour.start(5, "tabletop"));
    await ready(page, 5);
    await page.keyboard.press("Escape");
    await closed(page);
    assert.deepEqual(await snapshot(page), beforeSpellCancel, "Escape from the spell preview restores the previous view and data");

    // Exit during each asynchronous positioning boundary, then restart rapidly.
    for (const delay of [0, 70, 110]) {
      const before = await snapshot(page);
      await page.evaluate(delay => {
        onboardingTour.startTabletop();
        setTimeout(() => onboardingTour.stop(), delay);
      }, delay);
      await closed(page);
      assert.deepEqual(await snapshot(page), before);
    }
    await page.evaluate(async () => {
      onboardingTour.startTabletop();
      onboardingTour.stop();
      await onboardingTour.startTabletop();
    });
    await ready(page, 0);
    await page.locator("#tour-skip-btn").click();
    await closed(page);
    await page.evaluate(async () => {
      const original = onboardingTour.getTabletopSteps;
      onboardingTour.getTabletopSteps = () => [{ tab: "skills", selector: "#missing-tour-target" }];
      await onboardingTour.startTabletop();
      onboardingTour.getTabletopSteps = original;
    });
    await closed(page);
    // 收掉上面刻意觸發的失敗提示，才不會蓋住後面的按鈕。
    await page.evaluate(() => AppDialog.dismissToasts());

    await page.evaluate(() => { TabletopMode.setMode("tabletop", { restoreScroll: false }); TabletopMode.setPanel("actions"); });
    await page.locator("#tabletop-turn-help").click();
    const turnHelp = await page.locator(".app-dialog__body").innerText();
    assert.equal(turnHelp.includes("常見動作："), false);
    assert.match(turnHelp, /假設能走 6 格，你可以先走 2 格，攻擊後再走 4 格。/);
    assert.match(turnHelp, /可以在別人的回合宣告觸發。\n\n也可以直接告訴 DM，你想嘗試什麼。/);
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.id), "tabletop-turn-help");

    await clickMenuEntry(page, "#usage-guide-btn");
    await page.getByRole("button", { name: "認識角色卡", exact: true }).click();
    await ready(page, 0);
    await assertSheetCopy(page, 0);
    assert.equal(await page.evaluate(() => {
      const holes = onboardingTour.steps[0].getHoles();
      const rows = [".basic-row--class-level", ".basic-row--origin"].map(selector => document.querySelector(selector).getBoundingClientRect());
      return holes.length === 2 && holes.every((hole, index) => (
        hole.left < rows[index].left && hole.right > rows[index].right
        && hole.top < rows[index].top && hole.bottom > rows[index].bottom
      ));
    }), true, "step 1 highlights class/level and background/race as two separate regions");
    assert.equal(await page.evaluate(() => {
      const holes = onboardingTour.activeHoles;
      const tip = document.getElementById("tour-tooltip").getBoundingClientRect();
      return holes.length === 2 && Math.abs(tip.left - Math.min(innerWidth - tip.width - 10, Math.max(10, holes[1].left))) <= 1
        && (tip.top >= holes[1].bottom || holes[1].bottom + 10 + tip.height > innerHeight - 10);
    }), true, "step 1 places its instruction below the origin row when it fits");
    await page.locator("#tour-next-btn").click();
    await identityDetailsReady(page);
    await page.locator("#tour-next-btn").click();
    await ready(page, 1);
    await assertAbilityStep(page);
    await assertBarHiddenWithTargetAtTop(page, "#tab-basic .ability-heading", "step 2 hides the tab bar and puts the ability heading at the top");
    await page.locator("#set-default-abilities").click();
    await ready(page, 2);
    assert.equal(await page.locator(".tabs-shell").evaluate(el => getComputedStyle(el).visibility), "visible", "step 3 shows the tab bar again");
    assert.equal(await page.locator("#ability-choice-modal").isVisible(), true, "pressing 決定屬性 opens the choice modal");
    await assertSheetCopy(page, 2);
    await page.locator("#ability-choice-point-buy").click();
    await pointBuyReady(page, 1);
    await assertSheetCopy(page, 3);
    await assertPointBuyFocus(page);
    assert.equal(await page.locator("#tour-next-btn").textContent(), "下一步", "4/8 advances to 5/8");
    await page.locator("#tour-next-btn").click();
    await pointBuyReady(page, 2);
    await assertSheetCopy(page, 4);
    await assertPointBuyFullLayout(page, "5/8 restores all six rows");
    assert.equal(await page.evaluate(() => {
      const [background, bonus] = onboardingTour.activeHoles;
      const contains = (hole, element) => {
        const rect = element.getBoundingClientRect();
        return hole.left <= rect.left && hole.right >= rect.right && hole.top <= rect.top && hole.bottom >= rect.bottom;
      };
      return onboardingTour.activeHoles.length === 2
        && contains(background, document.querySelector("#point-buy-modal .point-buy-background"))
        && contains(background, document.getElementById("point-buy-hint"))
        && !contains(background, document.querySelector("#point-buy-modal .point-buy-preset"))
        && contains(bonus, document.querySelector('#point-buy-rows .point-buy-row[data-ability="dex"] .point-buy-control-group--bonus'))
        && !contains(bonus, document.querySelector('#point-buy-rows .point-buy-row[data-ability="str"] .point-buy-control-group--bonus'));
    }), true, "5/8 highlights the background choice and DEX's background bonus control");
    await page.keyboard.press("Escape");
    await closed(page);
    // Complete all original steps, including equipment, spells and search.
    // 「下一步」advances the progress number; staying on the same number uses 「繼續」.
    const nextLabel = () => page.locator("#tour-next-btn").textContent();
    await page.evaluate(() => onboardingTour.start());
    await ready(page, 0);
    await assertSheetCopy(page, 0);
    assert.equal(await nextLabel(), "繼續");
    await page.locator("#tour-next-btn").click();
    await identityDetailsReady(page);
    assert.equal(await nextLabel(), "下一步");
    await page.locator("#tour-next-btn").click();
    await ready(page, 1);
    await assertSheetCopy(page, 1);
    assert.equal(await nextLabel(), "開啟決定屬性");
    await page.locator("#tour-next-btn").click();
    await ready(page, 2);
    await assertSheetCopy(page, 2);
    assert.equal(await nextLabel(), "下一步");
    for (let index = 3; index < 6; index++) {
      await page.locator("#tour-next-btn").click();
      await ready(page, index);
      await assertSheetCopy(page, index + 2);
      assert.equal(await nextLabel(), index === 5 ? "導覽完成" : "下一步");
      if (index === 3) {
        assert.equal(await page.locator("#equipment-loadout-details").evaluate(node => node.open), true, "the tour opens equipment details during the loadout step");
        await assertBarHiddenWithTargetAtTop(page, "#tab-equipment .equipment-loadout-controls", "step 6 hides the tab bar and puts the loadout at the top");
        await verifyTooltipDragLimits(page);
      }
      if (index === 4) {
        assert.equal(await page.locator("#equipment-loadout-details").evaluate(node => node.open), false, "leaving the loadout step restores the collapsed state");
        assert.equal(await page.locator(".tabs-shell").evaluate(el => getComputedStyle(el).visibility), "visible", "step 7 shows the tab bar again");
        assert.equal(await page.evaluate(() => {
          const holes = onboardingTour.activeHoles;
          return holes.length === 2 && scrollY === 0 && ["spells-tab-button", "spell-prepare"].every((id, index) => {
            const rect = document.getElementById(id).getBoundingClientRect();
            return holes[index].left <= rect.left && holes[index].right >= rect.right
              && holes[index].top <= rect.top && holes[index].bottom >= rect.bottom;
          });
        }), true, "spells step scrolls to top and highlights the Spells tab and Prepare Spells buttons");
      }
    }
    await page.locator("#tour-next-btn").click();
    await closed(page);
    await page.evaluate(() => onboardingTour.jumpToTarget({ tab: "equipment", selector: "#mainHand" }));
    assert.equal(await page.evaluate(() => document.activeElement.id), "mainHand");
    await page.evaluate(() => quickBuild.open());
    assert.equal(await page.locator("#quick-build-wizard").getAttribute("aria-hidden"), "false");
    await page.evaluate(() => quickBuild.close());
    const draft = await page.evaluate(() => quickBuild.getDraft());
    await page.evaluate(() => quickBuild.open());
    assert.deepEqual(await page.evaluate(() => quickBuild.getDraft()), draft);
    await page.evaluate(() => quickBuild.close());
    assert.deepEqual(errors, []);
    await background.done;
    console.log("First-table tour: desktop/mobile, both modes, spell preview and real resource rows for all classes, examples, back/next, completion/Escape and data/storage/focus/scroll preservation passed.");
    console.log("Cancellation races, failed positioning, turn dialog, legacy ability/point-buy branches, target jump and quick-build draft reopen passed.");
  } finally {
    // Let sections still running finish, so closing the browser cannot mask the real failure.
    if (background) { background.stop(); await background.done.catch(() => {}); }
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function verifyIdentityGuidance(browser, url) {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      const touch = viewport.width < 500;
      const page = await browser.newPage({ viewport, isMobile: touch, hasTouch: touch, reducedMotion });
      const activate = selector => page.locator(selector)[touch ? "tap" : "click"]();
      await openCharacter(page, url);
      await page.waitForFunction(() => window.onboardingTour);
      await page.waitForTimeout(650);
      await page.evaluate(() => window.flushPendingAutosave?.());
      const before = await snapshot(page);
      await page.evaluate(() => onboardingTour.start());
      await ready(page, 0);
      await assertSheetCopy(page, 0);
      assert.equal(await page.locator("#tour-prev-btn").isDisabled(), true);
      if (reducedMotion === "no-preference") {
        const animation = await page.evaluate(async () => {
          const width = () => onboardingTour.presentedHoles[0].right - onboardingTour.presentedHoles[0].left;
          const from = width();
          const transition = onboardingTour.next();
          // Repeated activation while moving must not skip the new explanation.
          onboardingTour.next();
          onboardingTour.prev();
          await new Promise(resolve => setTimeout(resolve, 120));
          const middle = width();
          const moving = onboardingTour.isTransitioning;
          await transition;
          return { from, middle, to: width(), moving, index: onboardingTour.currentIndex, phase: onboardingTour.stepPhase };
        });
        assert(animation.from > animation.middle && animation.middle > animation.to && animation.moving,
          `spotlight shrinks smoothly: ${JSON.stringify(animation)}`);
        assert.equal(animation.index, 0);
        assert.equal(animation.phase, 1);
      } else await activate("#tour-next-btn");
      await identityDetailsReady(page);
      const infoSelector = '.basic-pair-field--class .mini-stat-label--features';
      for (const close of ["button", "Escape", "backdrop"]) {
        await activate(infoSelector);
        assert.equal(await page.locator("#character-features-modal").isVisible(), true);
        assert.equal(await page.locator("#tour-overlay").isVisible(), false);
        assert.equal(await page.evaluate(() => autosaveSuspended), false, "normal detail controls retain autosave while the tour is paused");
        await activate('#character-features-modal [data-feature-tab="race"]');
        assert.equal(await page.locator('#character-features-modal [data-feature-tab="race"]').getAttribute("aria-selected"), "true");
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest("#character-features-modal"))), true);
        if (close === "Escape") await page.keyboard.press("Escape");
        else if (close === "backdrop") await page.locator("#character-features-modal").click({ position: { x: 2, y: 2 } });
        else await activate("#character-features-modal .app-dialog__close");
        await page.waitForFunction(() => !document.getElementById("character-features-modal")
          && !onboardingTour.identityDetailsOpen && onboardingTour.presentationFrame === null);
        await identityDetailsReady(page);
        assert.equal(await page.locator("#tour-overlay").isVisible(), true);
        assert.equal(await page.evaluate(() => autosaveSuspended), true, "tour previews suspend autosave again on resume");
        assert.equal(await page.evaluate(() => document.activeElement.matches('.basic-pair-field--class .mini-stat-label--features')), true);
      }
      if (process.env.DND_ONBOARDING_SCREENSHOT_DIR && reducedMotion === "no-preference") {
        await page.screenshot({ path: path.join(process.env.DND_ONBOARDING_SCREENSHOT_DIR, `identity-details-${viewport.width}.png`) });
      }
      await verifyTooltipDrag(page);
      await activate("#tour-prev-btn");
      await ready(page, 0);
      await assertSheetCopy(page, 0);
      await activate("#tour-next-btn");
      await identityDetailsReady(page);
      await activate("#tour-next-btn");
      await ready(page, 1);
      await assertSheetCopy(page, 1);
      await activate("#tour-prev-btn");
      await identityDetailsReady(page);
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => onboardingTour.isAllowedTourInteraction(document.activeElement)), true);
      await activate("#tour-skip-btn");
      await closed(page);
      const after = await snapshot(page);
      for (const key of ["data", "storage", "hash"]) assert.deepEqual(after[key], before[key], `identity guidance preserves ${key}`);
      await assertPageInteractive(page);
      await page.evaluate(async () => { await onboardingTour.start(); await onboardingTour.next(); });
      await activate(infoSelector);
      await page.evaluate(() => { AppDialog.showMessage({ title: "巢狀詳情", message: "關閉導覽時一起釋放鎖定" }); });
      await page.evaluate(() => onboardingTour.stop());
      await closed(page);
      await assertPageInteractive(page);
      // Cancellation while the spotlight is shrinking must also release all locks.
      await page.evaluate(async () => {
        await onboardingTour.start();
        onboardingTour.next();
        onboardingTour.stop();
      });
      await closed(page);
      await assertPageInteractive(page);
      await page.close();
    }
  }
  console.log("Identity guidance: both 1/8 phases, animation, repeated activation, back/next, skip, dragging, keyboard, narrow touch layouts and reduced motion passed.");
}

// A finished character sees its own numbers in both normal and share mode; anything else sees the example.
async function verifyFirstTableCharacterData(browser, url) {
  const open = async pageUrl => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    await openCharacter(page, pageUrl);
    await page.waitForFunction(() => window.onboardingTour && window.TabletopMode && window.DiceRoller);
    return page;
  };
  const skill = (page, name) => page.evaluate(name => {
    const item = [...document.querySelectorAll("#tabletop-skill-values > .tabletop-skill-value")]
      .find(element => element.querySelector(".tabletop-skill-value__label").textContent === name);
    return [item.querySelector(".tabletop-skill-value__value").textContent, item.dataset.skillRank];
  }, name);
  const initiative = page => page.locator("#tabletop-initiative").textContent();
  const startAt = async (page, index) => {
    await page.evaluate(index => onboardingTour.start(index, "tabletop"), index);
    await ready(page, index);
  };
  const stop = async page => {
    await page.keyboard.press("Escape");
    await closed(page);
  };
  const finished = {
    class: "fighter", level: "3", race: "dwarf",
    str: "16", dex: "18", con: "14", int: "10", wis: "12", cha: "8",
    "prof-運動": true, "prof-威嚇": true, "prof-洞悉": true, "prof-察覺": true
  };
  const page = await open(url);
  let hash;
  try {
    // 18 numbers plus at least 4 proficient or expert skills: own values. str 16 + proficiency 2 is +5; the example would be +6.
    await page.evaluate(state => applyStateObject(state), finished);
    await page.waitForTimeout(200);
    await startAt(page, 2);
    assert.deepEqual(await skill(page, "運動"), ["+5", "proficient"], "a finished character shows its own skills");
    await page.locator("#tour-next-btn").click();
    await ready(page, 3);
    assert.equal(await initiative(page), "+4", "a finished character shows its own initiative");
    await stop(page);

    // Every other state uses the example, and leaving the preview restores the sheet.
    await page.evaluate(() => TabletopMode.setMode("tabletop", { restoreScroll: false }));
    const previewed = () => page.evaluate(() => {
      TabletopMode.setOnboardingSkillPreview(true);
      const value = document.querySelector("#tabletop-skill-values .tabletop-skill-value__value").textContent;
      TabletopMode.setOnboardingSkillPreview(false);
      return value;
    });
    const setChecked = (id, checked) => page.evaluate(([id, checked]) => { document.getElementById(id).checked = checked; }, [id, checked]);
    assert.equal(await previewed(), "+5", "four proficient skills count as finished");
    await setChecked("prof-察覺", false);
    assert.equal(await previewed(), "+6", "three proficient skills use the example");
    await setChecked("exp-察覺", true);
    assert.equal(await previewed(), "+5", "expertise counts toward the four skills");
    await setChecked("exp-察覺", false);
    for (const id of ["prof-運動", "prof-威嚇", "prof-洞悉"]) await setChecked(id, false);
    assert.equal(await previewed(), "+6", "numbers without any proficiency use the example");
    for (const id of ["prof-運動", "prof-威嚇", "prof-洞悉", "prof-察覺"]) await setChecked(id, true);
    const blanked = await page.evaluate(() => {
      const input = document.getElementById("skill-奧祕");
      const value = input.value;
      input.value = "";
      return value;
    });
    assert.equal(await previewed(), "+6", "a missing skill number uses the example");
    await page.evaluate(value => { document.getElementById("skill-奧祕").value = value; }, blanked);
    hash = await page.evaluate(() => encodeStateToHash(collectShareState()));
  } finally { await page.close(); }

  const share = async (shareHash, verify) => {
    const shareUrl = new URL(url); shareUrl.hash = shareHash;
    const shared = await open(shareUrl.href);
    try {
      assert.equal(await shared.evaluate(() => window.SHARE_MODE), true);
      await verify(shared);
    } finally { await shared.close(); }
  };
  await share(hash, async shared => {
    await startAt(shared, 2);
    assert.deepEqual(await skill(shared, "運動"), ["+5", "proficient"], "a finished shared character shows its own skills");
    await shared.locator("#tour-next-btn").click();
    await ready(shared, 3);
    assert.equal(await initiative(shared), "+4", "a finished shared character shows its own initiative");
    await stop(shared);
  });

  const blank = await open(url);
  let blankHash;
  try {
    // Before a class is chosen there is no 生命骰 row, so only 英雄激勵 is highlighted.
    await startAt(blank, 6);
    assert.equal(await blank.locator('#tabletop-rest-resources [data-resource-key="hit-dice"]').count(), 0);
    assert.equal(await blank.evaluate(() => onboardingTour.activeHoles.length), 1, "a blank character highlights only 英雄激勵");
    await stop(blank);
    blankHash = await blank.evaluate(() => encodeStateToHash(collectShareState()));
  } finally { await blank.close(); }
  await share(blankHash, async shared => {
    await startAt(shared, 2);
    assert.deepEqual(await skill(shared, "運動"), ["+6", "proficient"], "a blank shared character shows the example skills");
    await shared.locator("#tour-next-btn").click();
    await ready(shared, 3);
    assert.equal(await initiative(shared), "+2", "a blank shared character shows the example initiative");
    await stop(shared);
  });
}

async function assertTourDiceClear(page, index) {
  await waitForTooltipLayout(page);
  const blocked = await page.evaluate(() => {
    const fab = document.getElementById("dice-roller-fab");
    const dice = fab.getBoundingClientRect();
    const hit = (el, r) => el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    const problems = hit(fab, dice) ? [] : [fab.id];
    for (const toast of document.querySelectorAll(".app-toast")) {
      const box = toast.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight) problems.push("toast 超出畫面");
      for (const control of [fab, ...document.querySelectorAll("#tour-tooltip button")]) {
        const r = control.getBoundingClientRect();
        if (r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) problems.push("toast 遮住 " + control.id);
      }
    }
    for (const el of document.querySelectorAll("#tour-tooltip, #tour-step-text, .tour-btn-row button")) {
      const r = el.getBoundingClientRect();
      if ((r.left < dice.right && r.right > dice.left && r.top < dice.bottom && r.bottom > dice.top)
        || (el.matches("button") && !hit(el, r))) problems.push(el.id);
    }
    return problems;
  });
  assert.deepEqual(blocked, [], `${page.viewportSize().width}px 導覽第 ${index + 1} 步說明與按鈕不遮擋骰子，按鈕都可操作`);
}

async function verifyTabletopDiceAndKeyStats(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  await page.addInitScript(() => { try { if (localStorage.getItem("dnd.diceSystemEnabled.v1") === null) localStorage.setItem("dnd.diceSystemEnabled.v1", "false"); } catch {} });
  await openCharacter(page, url);
  await page.waitForFunction(() => window.onboardingTour && window.TabletopMode && window.DiceRoller);
  const keyStats = () => page.evaluate(() => [
    document.getElementById("tabletop-initiative").textContent,
    document.getElementById("tabletop-speed").textContent
  ]);
  const persisted = () => page.evaluate(async () => {
    await window.flushPendingAutosave?.();
    const { state, settings } = await WorkspaceCharacters.get(WorkspaceCharacters.getActive().id);
    return JSON.stringify([collectStateObject(), state, settings, Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])]);
  });
  const toast = () => page.evaluate(() => document.getElementById("app-toast")?.innerText || "");

  // Empty sheet values receive example 先攻／速度 only while step 4 is shown.
  await page.evaluate(() => {
    document.getElementById("initiative-input").value = "";
    document.getElementById("speed-display").value = "";
    TabletopMode.setMode("tabletop", { restoreScroll: false });
    TabletopMode.refresh();
  });
  assert.deepEqual(await keyStats(), ["—", "—"]);
  assert.equal(await page.evaluate(() => DiceRoller.isEnabled()), false);
  const beforeTour = await persisted();
  await page.evaluate(() => onboardingTour.start(3, "tabletop"));
  await ready(page, 3);
  assert.deepEqual(await keyStats(), ["+2", "30 呎"], "step 4 fills missing initiative and speed with examples");
  assert.equal(await persisted(), beforeTour, "example values never reach character data or storage");
  await page.locator("#tour-prev-btn").click();
  await ready(page, 2);
  assert.deepEqual(await keyStats(), ["—", "—"], "leaving step 4 restores the original values");
  await page.locator("#tour-next-btn").click();
  await ready(page, 3);
  await page.keyboard.press("Escape");
  await closed(page);
  assert.deepEqual(await keyStats(), ["—", "—"], "closing the tour restores the original values");
  await page.evaluate(() => onboardingTour.start(3, "tabletop"));
  await ready(page, 3);
  await reloadAsOwner(page);
  await page.waitForFunction(() => window.onboardingTour && window.TabletopMode);
  await page.evaluate(() => TabletopMode.setMode("tabletop", { restoreScroll: false }));
  assert.notEqual((await keyStats())[0], "+2", "reloading mid-tour shows no example initiative");
  assert.equal(await page.evaluate(() => onboardingTour.active), false);

  // Existing numbers are kept, and the clickable link enables real dice rolls inside the tour.
  await page.evaluate(() => {
    document.getElementById("initiative-input").value = "+5";
    document.getElementById("speed-display").value = "25";
    document.querySelector('#tab-skills .skill-grid input[id^="skill-"]').value = "+3";
    TabletopMode.setMode("tabletop", { restoreScroll: false });
    TabletopMode.refresh();
  });
  await page.evaluate(() => onboardingTour.start(2, "tabletop"));
  await ready(page, 2);
  const skillRoll = page.locator(".tabletop-skills .tabletop-inline-roll").first();
  assert.equal(await skillRoll.isDisabled(), true);
  await page.locator("#tour-next-btn").press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.matches(".tour-step-action")), true, "可用鍵盤開啟擲骰功能");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => DiceRoller.isEnabled() && !document.querySelector(".tabletop-skills .tabletop-inline-roll").disabled);
  // The dice button glows undimmed instead of a toast.
  assert.equal(await page.locator("#dice-roller-fab").evaluate(el => el.classList.contains("dice-roller-fab--announce")), true);
  assert.doesNotMatch(await toast(), /擲骰功能開啟/);
  // The glowing dice button is not dimmed.
  await page.waitForFunction(() => {
    const fab = document.getElementById("dice-roller-fab").getBoundingClientRect();
    const x = (fab.left + fab.right) / 2;
    const y = (fab.top + fab.bottom) / 2;
    return onboardingTour.activeHoles.length === 1
      && document.elementsFromPoint(x, y).every(element => !element.classList.contains("tour-mask"));
  }, null, { timeout: 2000 });
  assert.equal(await page.evaluate(() => localStorage.getItem("dnd.diceSystemEnabled.v1")), "true",
    "the link uses the real dice switch");
  await skillRoll.click();
  await page.waitForFunction(() => /技能檢定：.*\+ 6 =/.test(document.getElementById("app-toast").innerText));
  assert.deepEqual(await page.evaluate(() => [onboardingTour.active, onboardingTour.currentIndex]), [true, 2]);
  await page.locator("#tour-next-btn").click();
  await ready(page, 3);
  assert.deepEqual(await keyStats(), ["+5", "25 呎"], "real values are not replaced by examples");
  assert.equal(await page.locator("#tabletop-initiative").evaluate(el => el.classList.contains("tour-roll-pulse")), true,
    "with dice already on, step 4 pulses the initiative on entry");
  await page.locator("#tabletop-initiative .tabletop-inline-roll").click({ force: true });
  await page.waitForFunction(() => /先攻：.*\+ 5 =/.test(document.getElementById("app-toast").innerText));
  // Other page controls stay blocked while rolling is available.
  await page.locator("#tabletop-ac").click({ force: true });
  assert.deepEqual(await page.evaluate(() => [onboardingTour.active, onboardingTour.currentIndex]), [true, 3]);

  // Steps 3 and 4 let the dice button open the roller above the tour; closing it returns to the tour.
  const rollerState = () => page.evaluate(() => ({
    open: document.getElementById("dice-roller-fab").getAttribute("aria-expanded") === "true",
    active: onboardingTour.active,
    index: onboardingTour.currentIndex,
    aboveTour: Number(getComputedStyle(document.getElementById("dice-roller-modal")).zIndex)
      > Number(getComputedStyle(document.getElementById("tour-overlay")).zIndex),
    tourInert: document.getElementById("tour-overlay").inert
  }));
  for (const [index, close] of [[3, "escape"], [2, "button"]]) {
    if (index === 2) {
      await page.locator("#tour-prev-btn").click();
      await ready(page, 2);
    }
    await assertTourDiceClear(page, index);
    if (index === 3) {
      await page.locator(".tour-step-action").press("Shift+Tab");
      assert.equal(await page.evaluate(() => document.activeElement.id), "dice-roller-fab");
      await page.keyboard.press("Enter");
    } else await page.locator("#dice-roller-fab").click();
    await page.waitForFunction(() => document.getElementById("dice-roller-modal").classList.contains("is-open"));
    assert.deepEqual(await rollerState(), { open: true, active: true, index, aboveTour: true, tourInert: true });
    await page.locator('#dice-roller-modal [data-die="20"]').click();
    await page.locator("#dice-roller-roll").click();
    await page.waitForFunction(() => /\d/.test(document.getElementById("dice-roller-total-value")?.textContent || ""));
    // Rolling disables the focused ROLL button; focus must stay in the roller so Escape still works.
    assert.equal(await page.evaluate(() => document.getElementById("dice-roller-modal").contains(document.activeElement)), true);
    // Closing the roller in the tour clears roll results at once, but keeps other messages.
    await page.evaluate(() => {
      DiceRoller.roll({ count: 1, sides: 20, modifier: 0, label: "測試" });
      AppDialog.notify("一般訊息");
    });
    if (close === "escape") await page.keyboard.press("Escape");
    else await page.locator("#dice-roller-close").click();
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#app-toast > .app-toast")].map(toast => toast.dataset.variant)),
      ["default"], `closing by ${close} removes roll results immediately`);
    await page.evaluate(() => AppDialog.dismissToasts());
    await page.waitForFunction(() => document.getElementById("dice-roller-modal").hidden);
    assert.deepEqual(await rollerState(), { open: false, active: true, index, aboveTour: true, tourInert: false },
      `${close} closes only the roller on step ${index + 1}`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("tour-tooltip")).visibility), "visible");
  }
  await page.locator("#dice-roller-fab").click();
  await page.waitForFunction(() => document.getElementById("dice-roller-modal").classList.contains("is-open"));
  await page.evaluate(() => onboardingTour.stop());
  await closed(page);
  assert.equal(await page.evaluate(() => document.getElementById("dice-roller-fab").getAttribute("aria-expanded")), "false",
    "stopping the tour also closes the roller");

  // Without dice, step 4 waits for the link, then pulses the initiative together with the dice button.
  await page.evaluate(() => DiceRoller.setEnabled(false));
  await page.evaluate(() => onboardingTour.start(3, "tabletop"));
  await ready(page, 3);
  assert.equal(await page.locator("#tabletop-initiative").evaluate(el => el.classList.contains("tour-roll-pulse")), false);
  await page.locator("#tour-step-text .tour-step-action").click();
  const pulses = await page.evaluate(() => Promise.all(["tabletop-initiative", "dice-roller-fab"].map(async id => {
    const animation = document.getElementById(id).getAnimations().find(item => /announce|pulse/.test(item.animationName));
    await animation?.ready;
    return animation?.startTime ?? null;
  })));
  assert(pulses.every(time => time !== null) && Math.abs(pulses[0] - pulses[1]) <= 20,
    `the initiative and dice button pulse together: ${JSON.stringify(pulses)}`);
  // Later steps keep the dice button dimmed and closed once its glow ends.
  await page.locator("#tour-next-btn").click();
  await ready(page, 4);
  await page.waitForFunction(() => !document.getElementById("dice-roller-fab").classList.contains("dice-roller-fab--announce"), null, { timeout: 8000 });
  await page.waitForFunction(() => {
    const rect = document.getElementById("dice-roller-fab").getBoundingClientRect();
    return document.elementsFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)
      .some(element => element.classList.contains("tour-mask"));
  });
  await page.locator("#dice-roller-fab").click({ force: true });
  assert.equal(await page.locator("#dice-roller-modal").isHidden(), true, "step 5 does not open the roller");
  await page.keyboard.press("Escape");
  await closed(page);
  assert.equal(await page.evaluate(() => DiceRoller.isEnabled()), true);
  // The menu switch uses the same glow; restoring a saved setting on load does not.
  await page.evaluate(() => {
    const toggle = document.getElementById("dice-system-toggle");
    toggle.click();
    toggle.click();
  });
  assert.equal(await page.locator("#dice-roller-fab").evaluate(el => el.classList.contains("dice-roller-fab--announce")), true);
  await reloadAsOwner(page);
  await page.waitForFunction(() => window.DiceRoller?.isEnabled());
  assert.equal(await page.locator("#dice-roller-fab").evaluate(el => el.classList.contains("dice-roller-fab--announce")), false);
  await page.close();

  for (const viewport of [{ width: 320, height: 568 }, { width: 412, height: 915 }]) {
    const mobile = await browser.newPage({ viewport, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    try {
      await openCharacter(mobile, url);
      await mobile.evaluate(() => {
        DiceRoller.setEnabled(false);
        onboardingTour.start(2, "tabletop");
      });
      for (const index of [2, 3]) {
        if (index === 3) await mobile.locator("#tour-next-btn").tap();
        await ready(mobile, index);
        if (index === 2) {
          await mobile.locator("#tour-step-text .tour-step-action").tap();
          assert.equal(await mobile.locator("#dice-roller-fab").evaluate(el =>
            el.classList.contains("dice-roller-fab--announce") && !el.inert), true, "導覽骰子發光時即可操作");
        }
        await mobile.evaluate(() => DiceRoller.rollExpression("1d6", { label: "導覽試擲" }));
        await mobile.locator(".app-toast__message", { hasText: "導覽試擲" }).waitFor();
        await assertTourDiceClear(mobile, index);
        await mobile.locator("#dice-roller-fab").tap();
        await mobile.locator("#dice-roller-modal.is-open").waitFor();
        await mobile.locator("#dice-roller-close").tap();
        await mobile.locator("#dice-roller-modal").waitFor({ state: "hidden" });
        await ready(mobile, index);
      }
      await mobile.locator("#tour-skip-btn").tap();
      await closed(mobile);
    } finally { await mobile.close(); }
  }
  console.log("First-table tour dice link, synced initiative/dice pulse, in-tour skill/initiative rolls, roller trial above the tour and temporary initiative/speed examples passed.");
}

async function verifySheetExitSafety(browser, url) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await openCharacter(page, url);
  await page.waitForFunction(() => window.onboardingTour);
  const stages = ["identity", "details", "abilities", "choice", "points", "background", "equipment", "spells", "search"];
  for (const stage of stages) {
    for (const exit of ["button", "Escape"]) {
      const index = { identity: 0, details: 0, abilities: 1, choice: 2, points: 2, background: 2, equipment: 3, spells: 4, search: 5 }[stage];
      await page.evaluate(index => onboardingTour.start(index), index);
      await ready(page, index);
      if (stage === "details") { await page.locator("#tour-next-btn").click(); await identityDetailsReady(page); }
      if (["points", "background"].includes(stage)) {
        await page.locator("#ability-choice-point-buy").click();
        await pointBuyReady(page, 1);
        await assertPointBuyFocus(page);
      }
      if (stage === "background") {
        await page.locator("#tour-next-btn").click();
        await pointBuyReady(page, 2);
        await assertPointBuyFullLayout(page, "next from 4/8 restores the rows");
        await page.locator("#tour-prev-btn").click();
        await pointBuyReady(page, 1);
        await assertPointBuyFocus(page);
        await page.locator("#tour-prev-btn").click();
        await page.waitForFunction(() => onboardingTour.stepPhase === 0 && onboardingTour.presentationFrame === null);
        await assertPointBuyFocusRemoved(page, "back from 4/8 removes the temporary layout");
      }
      if (exit === "Escape") await page.keyboard.press("Escape");
      else await page.locator(stage === "search" ? "#tour-next-btn" : "#tour-skip-btn").click();
      await closed(page);
      assert.equal(await page.locator("#ability-choice-modal").isVisible(), false, stage);
      assert.equal(await page.locator("#point-buy-modal").isVisible(), false, stage);
      await assertPointBuyFocusRemoved(page, `${stage} exit removes the temporary layout`);
      await assertPageInteractive(page);
    }
  }
  // Stop and restart across each awaited layout/scroll boundary.
  for (let index = 0; index < 6; index++) {
    for (const delay of [0, 90, 200]) {
      await page.evaluate(({ index, delay }) => {
        onboardingTour.start(index);
        setTimeout(() => onboardingTour.stop(), delay);
      }, { index, delay });
      await closed(page);
      await assertPageInteractive(page);
    }
  }
  await page.evaluate(async () => {
    const original = onboardingTour.getSteps;
    onboardingTour.getSteps = function() {
      const steps = original.call(this);
      steps[0].beforePosition = async () => { throw new Error("test sheet positioning failure"); };
      return steps;
    };
    try { await onboardingTour.start(); }
    finally { onboardingTour.getSteps = original; }
  });
  await closed(page);
  await assertPageInteractive(page);
  assert.deepEqual(errors, []);
  await page.close();
  console.log("Sheet exit safety: every phase via skip/completion/Escape, point-buy backtracking, async cancellation and usable page after exit passed.");
}

async function verifyAbilityGuidance(browser, url) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, reducedMotion });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    await openCharacter(page, url);
    await page.waitForFunction(() => window.onboardingTour);
    await page.waitForTimeout(650);
    await page.evaluate(() => window.flushPendingAutosave?.());
    const before = await snapshot(page);
    await page.evaluate(() => onboardingTour.start(1));
    await ready(page, 1);
    await assertAbilityStep(page);
    if (process.env.DND_ONBOARDING_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_ONBOARDING_SCREENSHOT_DIR, `ability-step-${reducedMotion}.png`) });
    // 拖曳說明框不會前進，點遮罩也不會前進或關閉。
    await verifyTooltipDrag(page);
    const backdropPoint = await page.evaluate(() => ({ x: 5, y: innerHeight - 5 }));
    await page.touchscreen.tap(backdropPoint.x, backdropPoint.y);
    await page.touchscreen.tap(backdropPoint.x, backdropPoint.y);
    assert.deepEqual(await page.evaluate(() => [onboardingTour.active, onboardingTour.currentIndex, onboardingTour.isTransitioning]), [true, 1, false],
      "dragging and backdrop taps cannot advance or close the guide");
    await page.locator("#tour-next-btn").tap();
    await ready(page, 2);
    assert.equal(await page.locator("#ability-choice-modal").isVisible(), true);
    await assertSheetCopy(page, 2);
    if (process.env.DND_ONBOARDING_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_ONBOARDING_SCREENSHOT_DIR, `ability-guidance-${reducedMotion}.png`) });
    await page.locator("#tour-prev-btn").tap();
    await ready(page, 1);
    await assertAbilityStep(page);
    await page.locator("#set-default-abilities").tap();
    await ready(page, 2);
    assert.equal(await page.locator("#ability-choice-modal").isVisible(), true, "touching 決定屬性 opens the choice modal");
    await page.locator("#tour-prev-btn").tap();
    await ready(page, 1);
    assert.equal(await page.locator("#ability-choice-modal").isVisible(), false, "going back closes the choice modal");
    await page.locator("#tour-skip-btn").tap();
    await closed(page);
    assert.equal(await page.locator("#ability-choice-modal").isVisible(), false);
    const after = await snapshot(page);
    for (const key of ["data", "storage", "dice", "hash"]) assert.deepEqual(after[key], before[key], `ability guidance preserves ${key}`);
    await page.close();
  }
  console.log("Ability guidance: heading and grid highlight, button tap, dragging, backdrop, reduced motion, back, cancellation and state preservation passed.");
}

// 4/8 and 5/8 put their first target at the top and lock the card only when
// both targets and the guidance fit; the demo background never persists.
async function verifyPointBuyGuidance(browser, url) {
  for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    await openCharacter(page, url);
    await page.waitForFunction(() => window.onboardingTour);
    await page.waitForTimeout(650);
    await page.evaluate(() => window.flushPendingAutosave?.());
    const before = await snapshot(page);
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (x, y, distance) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let offset = 15; offset <= distance; offset += 15) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - offset }] });
        await page.waitForTimeout(35);
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(350);
    };
    const layout = () => page.evaluate(() => {
      const element = document.querySelector("#point-buy-modal .point-buy-modal-card");
      const card = element.getBoundingClientRect();
      const tip = document.getElementById("tour-tooltip").getBoundingClientRect();
      const holes = onboardingTour.activeHoles;
      const select = document.getElementById("point-buy-background");
      return {
        locked: onboardingTour.pointBuyScrollLocked,
        // Tall screens run out of card to scroll before the target reaches the top.
        firstAtTop: holes[0].top - card.top <= 12 || element.scrollTop >= element.scrollHeight - element.clientHeight - 1,
        holes: holes.length,
        between: holes.length === 2 && tip.top >= holes[0].bottom && tip.bottom <= holes[1].top,
        covers: holes.some(hole => tip.top < hole.bottom && tip.bottom > hole.top),
        scrollTop: document.querySelector("#point-buy-modal .point-buy-modal-card").scrollTop,
        background: select.value,
        choices: [...select.options].filter(option => !option.hidden && !option.disabled).map(option => option.value)
      };
    });
    const cardPoint = () => page.evaluate(() => {
      const card = document.querySelector("#point-buy-modal .point-buy-modal-card").getBoundingClientRect();
      return { x: card.left + 12, y: card.top + card.height * 0.75 };
    });
    await page.evaluate(() => onboardingTour.start(2));
    await ready(page, 2);
    await page.locator("#ability-choice-point-buy").tap();
    await pointBuyReady(page, 1);
    await assertPointBuyFocus(page);
    const points = await layout();
    assert.deepEqual({ ...points, scrollTop: undefined }, {
      locked: true, firstAtTop: true, holes: 1,
      between: false, covers: false, scrollTop: undefined,
      background: "soldier", choices: ["criminal", "soldier"]
    }, `4/8 layout at ${viewport.width}x${viewport.height}`);
    const pointsPoint = await cardPoint();
    await swipe(pointsPoint.x, pointsPoint.y, 120);
    const swiped = await layout();
    assert.equal(swiped.scrollTop, points.scrollTop, "4/8 does not scroll once its target and guidance fit");

    await page.locator("#tour-next-btn").tap();
    await pointBuyReady(page, 2);
    await assertPointBuyFullLayout(page, "5/8 restores the rows and background bonus on phones");
    const bonus = await layout();
    assert.deepEqual({ ...bonus, scrollTop: undefined }, {
      locked: true, firstAtTop: true, holes: 2, between: true, covers: false, scrollTop: undefined,
      background: "soldier", choices: ["criminal", "soldier"]
    }, `5/8 layout at ${viewport.width}x${viewport.height}`);
    const bonusPoint = await cardPoint();
    await swipe(bonusPoint.x, bonusPoint.y, 120);
    assert.equal((await layout()).scrollTop, bonus.scrollTop, "5/8 does not scroll once both targets fit");
    const bonusValue = ability => page.locator(`#point-buy-rows .point-buy-row[data-ability="${ability}"] .point-buy-value--bonus`).textContent();
    await page.locator('#point-buy-rows .point-buy-row[data-ability="dex"] [data-action="bonus-inc"]').tap();
    assert.equal(await bonusValue("dex"), "+1", "5/8 allows DEX's bonus buttons");
    await page.evaluate(() => {
      document.querySelector('#point-buy-rows .point-buy-row[data-ability="str"] [data-action="bonus-inc"]').click();
      document.querySelector('#point-buy-rows .point-buy-row[data-ability="dex"] [data-action="base-inc"]').click();
      document.getElementById("point-buy-reset").click();
    });
    assert.equal(await bonusValue("str"), "+0", "5/8 blocks other bonus buttons");
    assert.equal(await bonusValue("dex"), "+1", "5/8 blocks base values and reset");
    await page.locator("#point-buy-background").selectOption("criminal");
    assert.equal(await bonusValue("dex"), "+1", "switching to the other demo background keeps DEX's bonus");

    await page.locator("#tour-skip-btn").tap();
    await closed(page);
    assert.deepEqual(await page.evaluate(() => {
      const select = document.getElementById("point-buy-background");
      return {
        modal: document.getElementById("point-buy-modal").className,
        hidden: [...select.options].filter(option => option.hidden || option.disabled).length,
        empty: [...select.options].some(option => option.value === "")
      };
    }), { modal: "", hidden: 0, empty: true }, "leaving restores the point-buy background choices");
    const after = await snapshot(page);
    for (const key of ["data", "storage", "hash"]) assert.deepEqual(after[key], before[key], `point-buy guidance preserves ${key}`);
    await page.locator("#set-default-abilities").tap();
    await page.locator("#ability-choice-point-buy").tap();
    assert.deepEqual(await page.evaluate(() => ({
      background: document.getElementById("point-buy-background").value,
      scrollTop: document.querySelector("#point-buy-modal .point-buy-modal-card").scrollTop
    })), { background: "", scrollTop: 0 }, "the next point buy opens without the demo choice");
    await assertPointBuyFullLayout(page, "the next point buy shows all six rows");
    await page.close();
  }
  console.log("Point-buy guidance: targets at the top, fit-based scroll lock, guidance between highlights, demo backgrounds, DEX-only bonus and restore passed.");
}

async function verifyTouch(browser, url) {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  await openCharacter(page, url);
  await page.waitForFunction(() => window.onboardingTour && window.DiceRoller);
  await page.evaluate(() => {
    for (const [id, value] of Object.entries({ class: "fighter", race: "dwarf", background: "soldier", level: "1", hp: "12" })) {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }
    TabletopMode.applyState({ temporaryHp: 7, builtInResourceUsage: { "fighter-second-wind": 1 } });
    TabletopMode.setTabletopFavorites(["official:basic:attack"]);
    TabletopActions.setMode("favorites");
    DiceRoller.setEnabled(true);
    DiceRoller.rollExpression("1d20+2", { label: "導覽前的測試紀錄" });
  });
  await page.waitForTimeout(700);
  await page.evaluate(async () => { await window.flushPendingAutosave?.(); document.getElementById("utility-menu-toggle").focus(); });
  const before = await snapshot(page);
  await page.locator("#utility-menu-toggle").tap();
  await page.locator("#usage-guide-btn .d20-face__label").tap();
  await page.getByRole("button", { name: "初次遊玩", exact: true }).tap();
  await ready(page, 0);
  await assertLayout(page);
  assert.equal(await page.evaluate(() => onboardingTour.tabletopMenuGuidePhase), "button");
  await page.locator("#tour-next-btn").tap();
  await ready(page, 1);
  await assertLayout(page);
  const cdp = await page.context().newCDPSession(page);
  const heading = await page.locator(".tour-heading-row").boundingBox();
  const initialTip = await page.locator("#tour-tooltip").boundingBox();
  const dragX = heading.x + heading.width / 2;
  const dragY = heading.y + heading.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: dragX, y: dragY }] });
  for (let offset = 10; offset <= 40; offset += 10) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: dragX, y: dragY - offset }] });
    // Give Chromium time to recognize each move, as in the swipe below.
    await page.waitForTimeout(35);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert(Math.abs((await page.locator("#tour-tooltip").boundingBox()).y - (initialTip.y - 40)) <= 1, "touch dragging moves the heading");
  // Separate the drag gesture from the subsequent tap in Chromium's touch recognizer.
  await page.waitForTimeout(350);
  assert.equal(await page.locator("#tour-step-text").evaluate(el => el.classList.contains("is-scrollable")), false);
  const shortText = await page.locator("#tour-step-text").boundingBox();
  const beforeTextDrag = await page.locator("#tour-tooltip").boundingBox();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: shortText.x + 8, y: shortText.y + 8 }] });
  for (let offset = 10; offset <= 30; offset += 10) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: shortText.x + 8, y: shortText.y + 8 + offset }] });
    await page.waitForTimeout(35);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert(Math.abs((await page.locator("#tour-tooltip").boundingBox()).y - (beforeTextDrag.y + 30)) <= 1, "touch dragging short guidance moves the window");
  await page.waitForTimeout(350);
  await page.locator("#tour-step-text summary").tap();
  await page.waitForFunction(() => document.querySelector("#tour-step-text details").open);
  assert.equal(await page.locator("#tour-step-text details").evaluate(el => el.open), true);
  const content = page.locator("#tour-step-text");
  const box = await content.boundingBox();
  const windowScroll = await page.evaluate(() => scrollY);
  const tipBeforeSwipe = await page.locator("#tour-tooltip").boundingBox();
  assert.equal(await content.evaluate(el => el.classList.contains("is-scrollable")), true);
  const x = box.x + box.width / 2;
  const startY = box.y + box.height - 12;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: startY }] });
  for (let offset = 15; offset <= 90; offset += 15) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: startY - offset }] });
    await page.waitForTimeout(35);
  }
  await page.waitForTimeout(120);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
  assert(await content.evaluate(el => el.scrollTop > 0), "touch scroll reaches the remaining examples");
  assert.deepEqual(await page.locator("#tour-tooltip").boundingBox(), tipBeforeSwipe, "scrolling long guidance does not drag the window");
  assert.equal(await page.evaluate(() => scrollY), windowScroll, "touching the tooltip does not scroll its background");
  await assertLayout(page);
  // Background operations are blocked even if dispatched directly at a control.
  await page.evaluate(() => document.getElementById("tabletop-condition-manage").click());
  assert.equal(await page.locator("#tabletop-condition-modal").isVisible(), false);
  await page.locator("#tour-skip-btn").tap();
  await closed(page);
  const after = await snapshot(page);
  for (const key of ["data", "storage", "dice", "mode", "panel", "scroll", "focus"]) assert.deepEqual(after[key], before[key], `touch ${key}`);

  // 從「常用」進入導覽，換頁籤、旋轉手機再關閉，原選項及角色資料都要保留。
  await page.evaluate(() => onboardingTour.start(4, "tabletop"));
  await ready(page, 4);
  assert.equal(await page.locator("#tabletop-action-tab-favorites").isVisible(), false);
  const initialBottom = await page.locator("#tour-focus-ring").evaluate(ring => ring.getBoundingClientRect().bottom);
  await page.locator("#tabletop-action-tab-reaction").tap();
  await page.locator("#tabletop-tour-action-preview button").last().tap();
  const dodge = () => assertActionPreview(page, "reaction", ["藉機攻擊", "直覺閃避"], "直覺閃避", "看得見的敵人命中你時，你可以讓這次攻擊的傷害減半（無條件捨去）。");
  await dodge();
  assert(await page.locator("#tour-focus-ring").evaluate(ring => ring.getBoundingClientRect().bottom) > initialBottom);
  const rotate = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => {
      const preview = document.getElementById("tabletop-tour-action-preview").getBoundingClientRect();
      const ring = document.getElementById("tour-focus-ring").getBoundingClientRect();
      return Math.abs(ring.bottom - preview.bottom - 8) <= 1;
    });
  };
  await rotate(568, 320);
  await dodge();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("#tabletop-action-tab-action").tap();
  assert.equal(await page.evaluate(() => onboardingTour.presentationFrame), null);
  await assertActionPreview(page, "action", ["攻擊", "撤離"], "攻擊", "你可以用武器攻擊，也可以徒手打擊。");
  await rotate(320, 568);
  await page.locator("#tour-skip-btn").tap();
  await closed(page);
  assert.equal(await page.locator("#tabletop-tour-action-preview").count(), 0);
  assert.deepEqual(await page.locator("#tabletop-action-tab-favorites").evaluate(tab =>
    [tab.hidden, tab.getAttribute("aria-selected"), TabletopActions.getMode()]), [false, "true", "favorites"]);
  const restored = await snapshot(page);
  for (const key of ["data", "storage", "dice", "mode", "panel", "scroll", "focus"]) assert.deepEqual(restored[key], before[key], `action preview ${key}`);
  await page.close();
  console.log("Touch: collapsed examples, internal swipe, visible controls, blocked background operation and existing HP/resource/dice state preservation passed.");
}

// Quick build and both tours rewrite the identity selects, so share mode closes
// their entries rather than relying on the locked controls.
// Quick build keeps its own card order; every background content file must still get a card.
async function verifyQuickBuildBackgroundCards(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await openCharacter(page, url);
    await page.waitForFunction(() => window.quickBuild && window.getBackgroundRules);
    const fields = await page.evaluate(() => {
      const checks = {};
      function check(id, expected) {
        const select = document.getElementById(id);
        checks[id] = { actual: [...select.options].map(item => [item.value, item.label]), expected };
      }
      check("class", [["", "待選"], ...getCharacterClassCatalog().map(item => [item.id, item.name])]);
      for (const [id, catalog] of [["background", getAllBackgroundRules()], ["race", getAllRaceRules()]]) {
        check(id, [["", "待選"], ...Object.entries(catalog).map(([value, item]) => [value, formatContentSourceName(item.name, item.source)])]);
      }
      for (const { choice } of Object.values(getAllRaceRules())) {
        if (choice) check(choice.id, [["", "--請選擇" + choice.label + "--"], ...choice.options.map(item => [item.value, item.label])]);
      }
      return checks;
    });
    for (const [id, { actual, expected }] of Object.entries(fields)) assert.deepEqual(actual, expected, id + " 依內容目錄填入");
    const { cards, expected, summaries, order } = await page.evaluate(() => {
      quickBuild.open();
      const cards = Array.from(document.querySelectorAll("#quick-build-wizard [data-background]"), card => [card.dataset.background, card.querySelector("h4").textContent]);
      const summaries = Array.from(document.querySelectorAll("#quick-build-wizard [data-background] .quick-build-summary"), summary => summary.textContent);
      quickBuild.close(false);
      const expected = Object.keys(backgroundRules).map(id => [id, backgroundRules[id].name + getContentSourceLabel(getBackgroundSource(id))]);
      const order = typeof privateBackgroundData === "undefined" ? CoreRules.quickBuild.backgroundOrder : privateBackgroundData.quickBuildOrder;
      return { cards, expected, summaries, order };
    });
    assert.deepEqual(cards.map(([id]) => id), order, "background cards follow the quick-build order");
    assert.deepEqual([...cards].sort(), [...expected].sort(), "quick build shows one card per background content file");
    for (const summary of summaries) assert.match(summary, /^技能熟練[^,]+、[^,]+起源專長[^,]+可調整屬性[^,、]+、[^,、]+、[^,、]+$/, "background card lists use 、");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  console.log("Quick build background cards cover every background content file.");
}

// 快速創角的推薦、說明文字與規則摘要要涵蓋內容檔的每個選項，詳情視窗也要實際顯示在創角視窗之上。
function verifyQuickBuildContent() {
  const { readYamlFile, createSchemaValidators } = require("./tools/content/yaml");
  const { checkAbilityPresetKeys, checkQuickBuildGuidance, checkLevelOneDefaults, checkQuickBuildLoadouts } = require("./tools/core-rules");
  const { sortByMenuOrder } = require("./tools/content/menu-order");
  const data = readYamlFile(path.join(__dirname, "content/srd/quick-build.yaml"));
  const schema = createSchemaValidators(["core-rules", "quick-build"])["quick-build"];
  assert.ok(schema(data));
  assert.equal(schema({ ...data, backgroundOrder: ["stale"] }), false);
  assert.equal(schema({ ...data, originFeatBlurbs: {} }), false);
  const validateRace = createSchemaValidators(["feature", "feat", "race"]).race;
  const elf = readYamlFile(path.join(__dirname, "content/srd/races/elf.yaml"));
  assert.ok(validateRace(elf));
  assert.equal(validateRace({ ...elf, quickBuildIntro: " " }), false);
  for (const draftField of ["skill", "size", "cantrip", "feat"]) {
    assert.equal(validateRace({ ...elf, choice: { ...elf.choice, draftField } }), false);
  }
  const check = changes => checkQuickBuildGuidance({ ...data, ...changes });
  check({});
  const { checkCatalogSelects } = require("./tools/content/site-sources");
  const withChoice = (id, field) => checkCatalogSelects(new Map([["elf", { id: "elf", file: "elf.yaml",
    choice: { id, options: field ? [{ cantripChoice: { field } }] : [] } }]]));
  withChoice("elf-lineage", "high-elf-cantrip");
  assert.throws(() => withChoice("elf-lineage", "missing-cantrip"), /elf.yaml.*missing-cantrip/u);
  assert.throws(() => withChoice("missing-choice"), /elf.yaml.*missing-choice/u);
  assert.throws(() => withChoice("gnome-lineage"), /elf.yaml.*gnome-lineage/u);
  const sample = new Map([["a", { file: "a", menuOrder: 1, quickBuildOrder: 2 }], ["b", { file: "b", menuOrder: 2, quickBuildOrder: 1 }], ["c", { file: "c" }]]);
  assert.deepEqual([...sortByMenuOrder(sample, "quickBuildOrder").keys()], ["b", "a", "c"]);
  sample.get("a").quickBuildOrder = 1;
  assert.throws(() => sortByMenuOrder(sample, "quickBuildOrder"), /quickBuildOrder/u);
  for (const field of ["classTypeCopy", "weaponMasterySummaries", "mainHandNotes"]) {
    const { [Object.keys(data[field])[0]]: entry, ...others } = data[field];
    assert.throws(() => check({ [field]: { ...others, typo: entry } }),
      error => error.message.includes(field) && error.message.includes("typo"));
  }
  assert.throws(() => check({ mainHandNotes: { ...data.mainHandNotes, fighter: {} } }), /mainHandNotes\.fighter/u);
  assert.equal(schema({ ...data, levelOneDefaults: { wizard: { cantrips: ["light", "light"] } } }), false);
  const classes = new Map(["wizard", "warlock", "rogue", "barbarian"].map(id =>
    [id, readYamlFile(path.join(__dirname, "content/srd/classes", id + ".yaml"))]));
  const loadout = (id, changes) => ({ [id]: { default: { ...data.loadouts[id].default, ...changes } } });
  const checkEquipment = (id, changes) => checkQuickBuildLoadouts(loadout(id, changes), new Map([[id, classes.get(id)]]));
  assert.equal(schema({ ...data, loadouts: loadout("wizard", { off: { 匕首: ["長棍", "匕首"] } }) }), false);
  checkEquipment("wizard", {}); // 奧術法器（長棍）可作長棍
  checkEquipment("barbarian", {}); // 手斧 ×4 可雙持
  assert.throws(() => checkEquipment("wizard", { main: ["長劍"], off: { 長劍: [] } }), /主手.*長劍/u);
  assert.throws(() => checkEquipment("wizard", { off: { 匕首: ["盾牌"] } }), /副手.*盾牌/u);
  assert.throws(() => checkEquipment("wizard", { off: { 匕首: ["武藝"] } }), /副手.*武藝/u);
  assert.throws(() => checkEquipment("rogue", { armor: "鎖子甲" }), /護甲.*鎖子甲/u);
  assert.throws(() => checkEquipment("rogue", { main: ["短劍"], off: { 短劍: ["短劍"] } }), /副手.*短劍/u);
  assert.throws(() => checkEquipment("barbarian", { main: ["巨斧"], off: { 巨斧: ["手斧"] } }), /雙手武器/u);
  assert.throws(() => checkEquipment("barbarian", { main: ["手斧"], off: { 手斧: ["巨斧"] } }), /雙手武器/u);
  const wizard = structuredClone(classes.get("wizard"));
  wizard.equipment.A.items.push("鏈條");
  assert.throws(() => checkQuickBuildLoadouts(loadout("wizard", { main: ["鏈條（武器）"], off: { "鏈條（武器）": [] } }),
    new Map([["wizard", wizard]])), /主手.*鏈條/u);
  // 最小法表區分戲法與一環。實際資料會經過建置的 SpellCatalog 和下方每一職業的草稿預填檢查。
  const catalog = { getSpellIds: (_id, level) => level === "cantrips" ? ["light"] : ["mage-armor", "sleep"] };
  const defaults = value => checkLevelOneDefaults(value, classes, catalog);
  defaults({ wizard: { cantrips: ["light"] } });
  assert.throws(() => defaults({ typo: { cantrips: ["light"] } }), /levelOneDefaults\.typo/u);
  assert.throws(() => defaults({ wizard: { cantrips: ["sleep"] } }), /cantrips.*sleep/u);
  assert.throws(() => defaults({ wizard: { spellbookSpells: [...data.levelOneDefaults.wizard.spellbookSpells, "shield"] } }), /起始法術書名額/u);
  assert.throws(() => defaults({ barbarian: { weaponMasteries: ["長弓"] } }), /長弓/u);
  assert.throws(() => defaults({ rogue: { weaponMasteries: ["巨斧"] } }), /不熟練.*巨斧/u);
  defaults({ rogue: { weaponMasteries: ["短劍"] } });
  assert.throws(() => defaults({ wizard: { spellbookSpells: ["sleep"], preparedSpells: ["mage-armor"] } }), /mage-armor.*法術書/u);
  assert.throws(() => defaults({ warlock: { invocations: ["thirsting-blade"] } }), /thirsting-blade/u);
  assert.throws(() => defaults({ rogue: { weaponMasteries: ["不存在的武器"] } }), /不存在的武器/u);
  assert.throws(() => defaults({ rogue: { weaponMasteries: ["匕首", "短弓", "短劍"] } }), /weaponMasteries/u);
  checkAbilityPresetKeys(data);
  for (const [key, typo] of [["cleric:guardian", "cleric:guardain"], ["wizard", "wizard:typo"]]) {
    const { [key]: preset, ...rest } = data.abilityPresets;
    assert.ok(preset);
    assert.throws(() => checkAbilityPresetKeys({ ...data, abilityPresets: { ...rest, [typo]: preset } }),
      error => error.message.includes("abilityPresets") && error.message.includes(key) && error.message.includes(typo));
  }
}

// 清單由公開的規則資料列舉，選項說明與詳情則在實際精靈中檢查。
async function verifyQuickBuildOptions(page, openAt) {
  const { skills, origins, styles, alignments, masteries, sizeHeights, notes } = await page.evaluate(() => {
    const feats = type => Object.entries(getAllFeatRules())
      .filter(([, rule]) => rule.type === type && rule.source !== "user").map(([id]) => id);
    const { originFeatBlurbs, fightingStyleIntros, weaponMasterySummaries, alignmentDescriptions } = CoreRules.quickBuild;
    const weapons = getEquipmentList("EQUIPMENT_WEAPON_DEFINITIONS")
      .filter(item => ["simple", "martial"].includes(item.category) && item.mastery);
    return {
      skills: Object.entries(CharacterSkillAbilities).map(([id, ability]) => `${id}(${CoreRules.abilities[ability]})`),
      origins: feats("origin"), styles: feats("style"),
      alignments: [...document.getElementById("alignment").options].filter(item => item.value).map(item => [item.value, item.label]),
      masteries: Object.fromEntries(weapons.map(item => [item.mastery, item.name])),
      notes: { originFeatBlurbs, fightingStyleIntros, weaponMasterySummaries, alignmentDescriptions },
      sizeHeights: CoreRules.quickBuild.sizeHeights
    };
  });
  const options = selector => page.locator(selector).first().evaluate(select => [...select.options]
    .filter(option => option.value).map(option => [option.value, option.label]));
  const values = async selector => (await options(selector)).map(([value]) => value);
  const note = selector => page.locator(selector).first().evaluate(select =>
    select.closest(".quick-build-field").querySelector(".quick-build-option-note")?.textContent.trim() || "");
  const checkNotes = async (selector, ids, expected) => {
    for (const id of ids) {
      await page.locator(selector).first().selectOption(id);
      assert.ok(expected[id], `${selector}: missing note for ${id}`);
      assert.equal(await note(selector), expected[id], `${selector}: note for ${id}`);
    }
  };
  await openAt({ race: "human", background: null }, "race");
  assert.deepEqual((await options("#quick-build-race-skill")).map(([, label]) => label), skills, "每項技能標示對應屬性");
  assert.deepEqual(await values("#quick-build-race-feat"), origins);
  await checkNotes("#quick-build-race-feat", origins, notes.originFeatBlurbs);
  const sizes = await page.evaluate(() => Object.entries(getAllRaceRules())
    .filter(([, race]) => race.sizes.length > 1).map(([key, race]) => [key, race.sizes]));
  assert.deepEqual(Object.keys(sizeHeights).sort(), sizes.map(([key]) => key).sort());
  for (const [race, choices] of sizes) {
    await openAt({ race }, "race");
    assert.deepEqual(await options("#quick-build-race-size"), choices.map(size => {
      const height = sizeHeights[race][size];
      assert.ok(height, `${race}: height ${size}`);
      return [size, `${size}（${height}）`];
    }));
  }

  const languages = ["dwarvish", "elvish"];
  await openAt({ class: "fighter", levelOne: { languages } }, "level-one");
  assert.deepEqual(await values("#quick-build-fighting-style"), styles);
  await checkNotes("#quick-build-fighting-style", styles, notes.fightingStyleIntros);
  const mastery = "[data-level-one-mastery]";
  assert.ok((await values(mastery)).includes("長弓"), "fighter can choose ranged weapons");
  const weaponNotes = Object.fromEntries(Object.entries(masteries).map(([name, weapon]) => [weapon, notes.weaponMasterySummaries[name]]));
  await checkNotes(mastery, Object.values(masteries), weaponNotes);
  // 只先填主手武器時，寫明其餘要自己選，並列出身上還沒選的武器。選滿或拿金幣時不提。
  const lead = () => page.locator("#quick-build-wizard .quick-build-lead", { hasText: "多一種戰術效果" }).innerText();
  const pack = (classId, id, mainHand, weaponMasteries) => openAt({ class: classId, classEquipmentMethod: id, classEquipmentOptions: { mainHand },
    levelOne: { languages, fightingStyle: "防禦", ...(weaponMasteries && { weaponMasteries }) } }, "level-one");
  await pack("fighter", "strength-default", "巨劍");
  assert.match(await lead(), /長休後可改選。已先填入主手武器，其餘請自己選。你還帶著連枷、標槍。$/u);
  assert.deepEqual(await page.locator(mastery).evaluateAll(fields => fields.map(field => field.value)), ["巨劍", "", ""], "不替玩家填其他格");
  await pack("barbarian", "default", "巨斧");
  assert.match(await lead(), /其餘請自己選。你還帶著手斧。$/u);
  await pack("fighter", "strength-default", "巨劍", ["巨劍", "連枷", "標槍"]);
  assert.match(await lead(), /長休後可改選。$/u);
  await openAt({ class: "fighter", levelOne: { languages, fightingStyle: "防禦" } }, "level-one");
  assert.match(await lead(), /長休後可改選。$/u);
  await openAt({ class: "barbarian", levelOne: { languages, weaponMasteries: ["巨斧", "手斧"] } }, "level-one");
  const melee = await values(mastery);
  assert(melee.includes("巨斧") && !melee.includes("短弓") && !melee.includes("長弓"), "barbarian mastery options are melee-only");
  assert.deepEqual(await options("#quick-build-alignment"), alignments);
  await checkNotes("#quick-build-alignment", alignments.map(([value]) => value), notes.alignmentDescriptions);
}

async function verifyQuickBuildClasses(page, openAt) {
  const { classes, types } = await page.evaluate(() => ({
    classes: Object.keys(CoreRules.quickBuild.classCards), types: CoreRules.quickBuild.classTypes
  }));
  for (const key of classes) {
    for (const { id } of types[key] || [{}]) {
      await openAt({ class: key, classOptions: { classType: id } }, "class");
      const { actual, expected } = await page.evaluate(key => {
        const rules = getClassRules(key);
        const primary = rules.primaryAbility;
        const content = quickBuild.getDraft().selections.class.content;
        return {
          actual: [content.keyAbilityText, content.hitDie, content.spellcastingAbility, getPointBuyCost(content.abilities)],
          expected: [(primary.all || primary.any).map(id => CoreRules.abilities[id]).join(primary.any ? "或" : "與"),
            `D${rules.hitDie}，每級多一顆`, rules.spellcastingAbility || null, CoreRules.pointBuy.budget]
        };
      }, key);
      assert.deepEqual(actual, expected, `${key} ${id || ""} 職業摘要或推薦購點`);
      if (id) assert.ok((await page.locator('[data-flow-section="class-type"] .quick-build-lead').textContent()).trim(), `${key}: type guidance`);
      if (id === "guardian") assert.deepEqual(await page.evaluate(() => {
        const { armorTraining, weaponProficiencies } = quickBuild.getDraft().selections.class.content;
        return [armorTraining, weaponProficiencies];
      }), ["輕甲、中甲、重甲和盾牌", "簡易武器和軍用武器"], "守護者的選項熟練");
    }
    await openAt({ class: key }, "level-one");
    const { defaults, choices } = await page.evaluate(key => ({
      defaults: CoreRules.quickBuild.levelOneDefaults[key] || {},
      choices: quickBuild.getDraft().choices.levelOne
    }), key);
    for (const [field, recommended] of Object.entries(defaults)) {
      assert.deepEqual(choices[field].filter(Boolean), recommended, `${key}: ${field} recommendations are selectable and prefilled in order`);
    }
    const features = await page.evaluate(key => getClassRules(key).features.filter(feature => feature.level === 1).map(feature => feature.id), key);
    const buttons = page.locator("[data-level-one-feature-view]");
    assert(await buttons.count(), `${key}: no level 1 feature intro`);
    for (const button of await buttons.all()) {
      const id = await button.getAttribute("data-level-one-feature-view");
      assert(features.includes(id), `${key}: unknown feature ${id}`);
      await button.click();
      const detail = page.locator("#quick-build-spell-detail-content");
      assert(await detail.isVisible() && (await detail.textContent()).trim() && await detail.evaluate(node => node.classList.contains("is-rich-text")),
        `${key}: no feature section ${id}`);
      await page.locator(".quick-build-spell-detail-close").click();
    }
  }
}

async function verifyQuickBuildEquipment(page, openAt) {
  const { loadouts, backgrounds, mainHandNotes } = await page.evaluate(() => ({
    loadouts: CoreRules.quickBuild.loadouts, backgrounds: Object.keys(backgroundRules), mainHandNotes: CoreRules.quickBuild.mainHandNotes
  }));
  const checkTargets = async (owner, list, names) => {
    const targets = await list.evaluate(node => [...node.querySelectorAll("[data-equipment-detail]")].map(button => {
      const name = button.dataset.equipmentDetail;
      if (!renderEquipmentDetailInto(document.createElement("div"), name)) throw new Error(`no detail for ${name}`);
      return name;
    }));
    for (const name of names) if (/套組|甲$/u.test(name)) assert(targets.includes(name), `${owner}: ${name} is not linked`);
  };
  for (const [key, packages] of Object.entries(loadouts)) {
    await openAt({ class: key }, "equipment");
    const items = await page.evaluate(key => getClassRules(key).equipment.A.map(option =>
      option.items.map(item => typeof item === "string" ? item : item.name || item.choose)), key);
    const lists = page.locator('[data-flow-section="equipment-method"] .quick-build-equipment-list');
    assert.equal(await lists.count(), items.length, key);
    for (const [index, names] of items.entries()) await checkTargets(key, lists.nth(index), names);
    for (const [id, pkg] of Object.entries(packages)) {
      if (pkg.main.length < 2) continue;
      await openAt({ class: key, classEquipmentMethod: id }, "equipment");
      for (const main of pkg.main) {
        await page.locator("#quick-build-equipment-main").selectOption(main);
        const note = await page.locator("#quick-build-equipment-main").evaluate(select => select.closest(".quick-build-field").querySelector(".quick-build-option-note")?.textContent);
        assert(note?.startsWith(main) && note.endsWith(mainHandNotes[key][main]), `${key}: main hand ${main}`);
      }
    }
  }
  for (const background of backgrounds) {
    await openAt({ class: "barbarian", background }, "equipment");
    const names = await page.evaluate(key => getBackgroundText(key).equipmentA.split("、"), background);
    await checkTargets(background, page.locator('[data-flow-section="equipment-background"] .quick-build-equipment-list'), names);
  }
}

async function verifyQuickBuildGuidanceCopy(browser, url) {
  verifyQuickBuildContent();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  const openAt = async (choices, step) => {
    await page.evaluate(() => quickBuild.close(false));
    await seedQuickBuild(page, { background: "soldier", race: "dwarf", backgroundWealth: "gold", classEquipmentMethod: "gold", ...choices }, step);
    await page.evaluate(() => quickBuild.open());
  };
  const wizard = page.locator("#quick-build-wizard");
  const coveredAt = locator => locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  try {
    await openCharacter(page, url);
    await page.waitForFunction(() => window.quickBuild && window.renderEquipmentDetailInto);
    await verifyQuickBuildOptions(page, openAt);
    await verifyQuickBuildClasses(page, openAt);
    await verifyQuickBuildEquipment(page, openAt);

    // 名詞與角色卡一致：歌利亞用祖源名稱，龍裔的傷害類型用閃電，裝備沿用「初始裝備」。
    await openAt({ race: "goliath", raceOptions: { ancestry: await page.evaluate(() => getRaceRules("goliath").choice.options[0].draftValue) } }, "race");
    assert.equal(await wizard.locator('label[for="quick-build-race-ancestry"]').textContent(), await page.evaluate(() => getRaceRules("goliath").choice.label));
    assert.match(await wizard.locator("#quick-build-race-ancestry").innerText(), /雲裔（雲遊四方）/u);
    await openAt({ race: "dragonborn", raceOptions: {} }, "race");
    assert.match(await wizard.locator("#quick-build-race-ancestry").innerText(), /藍龍（閃電）/u);
    await openAt({ class: "barbarian", classEquipmentMethod: null }, "equipment");
    const equipmentText = await wizard.locator(".quick-build-body").innerText();
    assert.match(equipmentText, /取得初始裝備/u);
    assert.doesNotMatch(equipmentText, /預設裝備/u);

    // 德魯伊：只留一個標題，選項說明寫出實際效果，額外戲法標示來源。
    await openAt({ class: "druid", levelOne: { classOption: "magician" } }, "level-one");
    assert.equal(await wizard.locator('label[for="quick-build-level-one-class-option"]').evaluate(label => label.classList.contains("sr-only")), true);
    const druidOption = wizard.locator('[data-flow-section="level-one-options"]');
    assert.match(await druidOption.innerText(), /額外學會 1 個德魯伊戲法\n奧祕和自然技能檢定額外 \+\d/u);
    assert.doesNotMatch(await druidOption.innerText(), /技能額外加值/u);
    await wizard.locator("#quick-build-level-one-class-option").selectOption("warden");
    assert.match(await druidOption.innerText(), /獲得軍用武器熟練與中甲訓練/u);
    await wizard.locator("#quick-build-level-one-class-option").selectOption("magician");
    await wizard.locator("#quick-build-language-0").selectOption("draconic");
    await wizard.locator("#quick-build-language-1").selectOption("elvish");
    assert.equal(await wizard.locator('label[for="quick-build-cantrip-2"]').textContent(), "戲法 3（術者額外）");
    assert.match(await wizard.locator('[data-flow-section="level-one-spells"]').innerText(), /動物交談/u, "always-prepared spells are listed");

    // 戰士：戰鬥風格有說明與查看，查看視窗在創角視窗之上；敏捷型不會被建議力量型裝備。
    await openAt({ class: "fighter", classOptions: { classType: "dexterity" }, classEquipmentMethod: null }, "equipment");
    const notice = await wizard.locator('[data-flow-section="equipment-method"]').innerText();
    assert.match(notice, /建議選敏捷型裝備/u);
    assert.doesNotMatch(notice, /建議選力量型裝備/u);
    await wizard.locator('[data-equipment-detail="地城套組"]').first().click();
    const detailDialog = page.locator(".app-dialog").last();
    await detailDialog.waitFor();
    // Measure once the open motion has brought the window to its place.
    await page.waitForFunction(() => !document.querySelector(".app-dialog[data-entering]"));
    assert.equal(await coveredAt(detailDialog.locator(".app-dialog__surface")), true, "equipment detail sits above the wizard");
    assert.match(await detailDialog.innerText(), /背包/u);
    await detailDialog.locator(".app-dialog__close").click();

    await openAt({ class: "fighter", classOptions: { classType: "strength" } }, "level-one");
    await wizard.locator("#quick-build-fighting-style").selectOption("防禦");
    assert.match(await wizard.locator('[data-flow-section="level-one-options"]').innerText(), /AC（護甲等級）\+1/u);
    await wizard.locator("[data-fighting-style-view]").click();
    assert.equal(await page.locator("#quick-build-spell-detail").isVisible(), true);
    await page.locator(".quick-build-spell-detail-close").click();

    // 1 級能力的查看顯示職業頁段落，且不把一般粗體撐成區塊。
    await wizard.locator('[data-level-one-feature-view="fighter-second-wind"]').click();
    assert.match(await page.locator("#quick-build-spell-detail-content").innerText(), /回氣/u);
    await page.locator(".quick-build-spell-detail-close").click();

    // 法師的準備法術不再帶「已學會」後綴，法術書標示儀式。
    await openAt({ class: "wizard", levelOne: { languages: ["draconic", "elvish"] } }, "level-one");
    assert.doesNotMatch(await wizard.locator("#quick-build-prepared-0").innerText(), /法師已學會/u);
    assert.match(await wizard.locator("#quick-build-spellbook-0").innerText(), /（儀式）/u);

    // 屬性點數沒分配完時，點數顯示區捲出畫面才浮在內容區右上角（標題線下 8px）；
    // 完成後新出現的區塊只自動捲一次，回頭調整再完成不再捲。
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openAt({ class: "barbarian", abilities: { str: 15, dex: 14, con: 13, int: 8, wis: 10, cha: 12 }, backgroundAbilityBonuses: { str: 2, con: 1 } }, "class");
    await wizard.locator('[data-flow-section="class-proficiencies"]').waitFor();
    const abilityFlow = await page.evaluate(async () => {
      const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const settle = async () => { await frames(); await new Promise(resolve => setTimeout(resolve, 100)); };
      const modal = document.getElementById("quick-build-wizard");
      const body = modal.querySelector(".quick-build-body");
      const step = adjustment => modal.querySelector(`[data-class-ability-base="str"][data-ability-adjustment="${adjustment}"]`);
      const toRows = async () => { body.scrollTop += modal.querySelector(".quick-build-ability-row").getBoundingClientRect().top - body.getBoundingClientRect().top - 10; await settle(); };
      const float = () => {
        const element = modal.querySelector(".quick-build-ability-float");
        if (!element) return null;
        const box = element.querySelector(".quick-build-ability-status").getBoundingClientRect();
        return { visible: getComputedStyle(element).visibility === "visible", gap: Math.round(box.top - body.getBoundingClientRect().top), hidden: element.getAttribute("aria-hidden") };
      };
      const result = { completeFloat: float() };
      await toRows();
      step(-1).click(); await settle();
      result.scrolledFloat = float();
      body.scrollTop = 0; await settle();
      result.topFloat = float()?.visible;
      await toRows();
      let before = body.scrollTop;
      step(1).click(); await settle();
      result.firstMove = body.scrollTop - before;
      result.floatAfterComplete = float();
      await toRows();
      step(-1).click(); await settle();
      before = body.scrollTop;
      step(1).click(); await settle();
      result.secondMove = body.scrollTop - before;
      return result;
    });
    assert.deepEqual({ ...abilityFlow, firstMove: abilityFlow.firstMove > 0 }, {
      completeFloat: null, scrolledFloat: { visible: true, gap: 8, hidden: "true" }, topFloat: false,
      firstMove: true, floatAfterComplete: null, secondMove: 0
    }, "the point counters float only while unfinished and scrolled away; each revealed section auto-scrolls once");
    await page.emulateMedia({ reducedMotion: null });

    // 提示框能蓋在創角視窗上，鍵盤也能開啟。
    await openAt({ class: "barbarian" }, "class");
    await page.locator('[data-class-ability-base="str"]').first().waitFor();
    const tip = wizard.locator('.quick-build-ability-name .skill-tip[data-skill="力量"]');
    await tip.focus();
    await page.keyboard.press("Enter");
    await page.locator("#skillPopup").waitFor();
    assert.match(await page.locator("#skillPopup").innerText(), /近戰武器/u);
    assert.equal(await coveredAt(page.locator("#skillPopup")), true, "tips sit above the wizard");
    await page.evaluate(() => { quickBuild.close(false); dndStorage.removeItem(quickBuild.storageKey); });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  console.log("Quick build guidance copy covers every option; details and tips open above the wizard.");
}

// 依種族目錄逐一操作，核對創角短評與依角色選擇組成的完成摘要。
async function verifyQuickBuildRaceCards(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  try {
    await openCharacter(page, url);
    await page.waitForFunction(() => window.quickBuild && window.getAllRaceRules);
    const problems = await page.evaluate(async () => {
      const found = [];
      const wait = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
      const openAt = async (race, raceOptions) => {
        const draft = quickBuild.createDraft();
        Object.assign(draft.choices, { background: "soldier", race, raceOptions });
        draft.ui.currentStepId = "race";
        dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
        quickBuild.open();
        await wait();
        return document.getElementById("quick-build-wizard");
      };
      const wizard = await openAt(null, {});
      const cards = Object.fromEntries(Array.from(wizard.querySelectorAll("[data-race]"), card => [card.dataset.race, card]));
      quickBuild.close(false);
      for (const [race, rules] of Object.entries(getAllRaceRules())) {
        const card = cards[race];
        if (!card || card.querySelector("h4")?.textContent !== rules.name || !card.querySelector("p")?.textContent.trim()) found.push(`${race}: card`);
        const sizeChoice = rules.sizes.length > 1 ? { size: rules.sizes[0] } : {};
        const skillChoice = rules.traits.find(trait => trait.skillChoice)?.skillChoice;
        const skill = skillChoice === "any" ? "運動" : skillChoice?.[0];
        const feat = rules.traits.some(trait => trait.feat) ? { feat: "熟習", featOptions: { proficiencies: ["skill:歷史", "tool:盜賊工具", "skill:醫藥"] } } : {};
        for (const option of rules.choice?.options || [null]) {
          const raceOptions = { ...sizeChoice, ...(skill ? { skill } : {}), ...feat, ...(option ? { [rules.choice.draftField]: option.draftValue } : {}), ...(option?.cantripChoice ? { cantrip: option.cantripChoice.default } : {}) };
          const page = await openAt(race, raceOptions);
          const note = page.querySelector(`[data-race-option="${rules.choice?.draftField}"]`)?.closest(".quick-build-field")?.querySelector(".quick-build-option-note");
          if (option && ["elf", "gnome", "tiefling"].includes(race) && !note?.textContent.trim()) found.push(`${race}/${option.value}: lineage note`);
          // 完成摘要在確認種族步驟後顯示。
          page.querySelector(".quick-build-next").click();
          await wait();
          const complete = page.querySelector(".quick-build-complete")?.innerText || "";
          if (!complete.includes(rules.name) || /undefined|：(?:\n|$)/u.test(complete)) found.push(`${race}/${option?.value || "-"}: completion「${complete}」`);
          const expectLine = text => {
            if (!complete.includes(text)) found.push(`${race}/${option?.value || "-"}: missing「${text}」in「${complete}」`);
          };
          expectLine(`體型：${sizeChoice.size || rules.sizes[0]}`);
          expectLine(`速度：${option?.speed || rules.speed} 呎`);
          if (rules.darkvision) expectLine(`黑暗視覺：${option?.darkvision || rules.darkvision} 呎`);
          if (race === "dragonborn") {
            expectLine(`血統：${option.name}`);
            expectLine(`吐息與抗性：${getDamageTypeLabel(option.resistance)}（吐息造成此傷害，受到此傷害時減半）`);
          }
          if (race === "tiefling") {
            expectLine(`邪魔遺贈：${option.short}`);
            expectLine(`傷害抗性：${getDamageTypeLabel(option.resistance)}（此傷害減半）`);
          }
          for (const spell of [...rules.spells, ...(option?.spells || [])]) {
            const name = SpellCatalog.getSpell(spell.spellId).nameZh;
            expectLine(spell.level === 1 ? name : `${name}（${spell.level} 級）`);
          }
          if (raceOptions.cantrip) {
            const spells = [...rules.spells, { spellId: raceOptions.cantrip, level: 1 }, ...option.spells];
            expectLine("種族法術：" + spells.map(({ spellId, level }) =>
              SpellCatalog.getSpell(spellId).nameZh + (level > 1 ? `（${level} 級）` : "")).join("、"));
          }
          quickBuild.close(false);
        }
      }
      // 1 級總覽：體型併進種族、種族選項只列血統類選擇，種族給的技能／專長／法術只在「能力與取得內容」出現；
      // 魔法學徒把職業與來源寫在同一組括號。
      const review = async (background, race, raceOptions) => {
        const draft = quickBuild.createDraft();
        Object.assign(draft.choices, { background, race, raceOptions, class: "druid" });
        draft.ui.currentStepId = "level-one-review";
        dndStorage.setItem(quickBuild.storageKey, JSON.stringify(draft));
        quickBuild.open();
        await wait();
        const rows = Object.fromEntries(Array.from(document.querySelectorAll("#quick-build-wizard .quick-build-review-panel dt"), dt => [dt.textContent.trim(), dt.nextElementSibling.textContent.trim()]));
        quickBuild.close(false);
        return rows;
      };
      const human = await review("sage", "human", { size: "小型", skill: "求生", feat: "魔法學徒", featOptions: { spellClass: "cleric", cantrips: ["resistance", "spare-the-dying"], levelOneSpells: ["guiding-bolt"] } });
      if (human["種族"] !== "人類（小型）" || "種族選項" in human) found.push(`review human race rows: ${JSON.stringify([human["種族"], human["種族選項"]])}`);
      if (human["專長"] !== "魔法學徒（法師，賢者）、魔法學徒（牧師，人類）") found.push(`review feats: ${human["專長"]}`);
      if (!human["技能熟練"]?.includes("求生（人類）") || !human["法術"]?.includes("（人類）")) found.push(`review human acquisitions: ${JSON.stringify([human["技能熟練"], human["法術"]])}`);
      const elf = await review("soldier", "elf", { lineage: getAllRaceRules().elf.choice.options[0].draftValue, skill: "察覺" });
      if (elf["種族"] !== "精靈" || elf["種族選項"] !== `精靈傳承：${getAllRaceRules().elf.choice.options[0].draftValue}`) found.push(`review elf: ${JSON.stringify([elf["種族"], elf["種族選項"]])}`);
      const tiefling = await review("soldier", "tiefling", { size: "中型", legacy: getAllRaceRules().tiefling.choice.options[0].draftValue });
      if (tiefling["種族"] !== "提夫林（中型）" || !tiefling["種族選項"]?.startsWith("邪魔遺贈：")) found.push(`review tiefling: ${JSON.stringify([tiefling["種族"], tiefling["種族選項"]])}`);
      const dwarf = await review("soldier", "dwarf", {});
      if (dwarf["種族"] !== "矮人" || "種族選項" in dwarf || dwarf["專長"] !== "兇蠻打手（士兵）") found.push(`review dwarf: ${JSON.stringify([dwarf["種族"], dwarf["種族選項"], dwarf["專長"]])}`);
      return found;
    });
    assert.deepEqual(problems, [], "quick build race cards, lineage notes and summaries cover every race content option");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  console.log("Quick build race cards, lineage notes and summaries cover every race content option.");
}

// 快速創角會覆寫整張角色卡，入口只放在還沒開始填的角色卡，填了任何一項就收起。
async function verifyQuickBuildEntry(browser, url) {
  for (const width of [320, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    const entry = page.locator("#help-quick-build-btn");
    try {
      await openCharacter(page, url);
      await entry.waitFor();
      assert.equal(await page.locator("#tab-basic").evaluate((tab, id) => tab.firstElementChild.id === id, "help-quick-build-btn"), true, "the entry leads the stats page");
      assert.equal(await entry.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().height >= 44), true);
      if (process.env.DND_ONBOARDING_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DND_ONBOARDING_SCREENSHOT_DIR, `quick-build-entry-${width}.png`) });
      await entry.click();
      await page.locator("#quick-build-wizard.open").waitFor();
      const header = page.locator("#quick-build-wizard .quick-build-header");
      const reset = await header.locator(".quick-build-reset").boundingBox();
      const close = await header.locator(".quick-build-close").boundingBox();
      assert.ok(reset.x + reset.width <= close.x && reset.y === close.y && reset.height === close.height && reset.height >= 40);
      assert.doesNotMatch(await page.locator("#quick-build-wizard .quick-build-body").innerText(), /步建立你的新角色/);
      await page.locator(".quick-build-close").click();
      assert.equal(await entry.evaluate(node => document.activeElement === node), true, "closing the wizard returns to the entry");
      for (const [id, value] of [["class", "fighter"], ["level", "2"], ["race", "elf"], ["background", "sage"]]) {
        await page.locator("#" + id).selectOption(value);
        assert.equal(await entry.isVisible(), false, `choosing ${id} hides the entry`);
        await page.locator("#" + id).selectOption("");
        assert.equal(await entry.isVisible(), true, `clearing ${id} brings the entry back`);
      }
      await page.locator("#str").fill("15");
      await page.locator("#str").blur();
      assert.equal(await entry.isVisible(), false, "a typed ability score hides the entry");
      await page.evaluate(() => flushPendingAutosave());
      await reloadAsOwner(page);
      await page.waitForFunction(() => window.WorkspaceCharacters?.getActive() && document.getElementById("alignment")?.dataset.autosaveBound === "true");
      assert.equal(await entry.isVisible(), false, "a started character stays without the entry after a reload");
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
  console.log("Quick build entry: blank characters only, wizard focus return, hide and restore on each field, reload passed.");
}

async function verifyShareModeEntries(browser, url) {
  const entries = ["#help-quick-build-btn"];
  const identity = page => page.evaluate(() => ["class", "level", "race", "background"].map(id => {
    const select = document.getElementById(id);
    return [select.value, select.disabled];
  }));
  const errors = [];
  const openPage = async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
    page.on("pageerror", error => errors.push(String(error)));
    return page;
  };
  const source = await openPage();
  let hash;
  try {
    await openCharacter(source, url);
    await source.waitForFunction(() => window.onboardingTour && window.quickBuild);
    hash = await source.evaluate(() => {
      applyStateObject({ class: "fighter", level: "3", race: "dwarf", background: "soldier" });
      return encodeStateToHash(collectShareState());
    });
  } finally { await source.close(); }

  const shared = await openPage();
  try {
    const shareUrl = new URL(url); shareUrl.searchParams.set("analytics", "owner"); shareUrl.hash = hash;
    await shared.goto(shareUrl.href);
    await shared.waitForFunction(() => window.SHARE_MODE === true && window.onboardingTour && window.quickBuild);
    const locked = [["fighter", true], ["3", true], ["dwarf", true], ["soldier", true]];
    assert.deepEqual(await identity(shared), locked, "share locks the identity selects");
    assert.equal(await shared.locator("#legal-onboarding-btn").isVisible(), false, "share welcome has no quick-build entry");
    assert.equal(await shared.locator("#legal-onboarding-btn").isDisabled(), true);
    for (const selector of entries) {
      assert.equal(await shared.locator(selector).isVisible(), false, `${selector} is hidden in share mode`);
      assert.equal(await shared.locator(selector).isDisabled(), true, `${selector} is closed in share mode`);
      assert.equal(await shared.locator(selector).getAttribute("title"), "分享模式不提供此功能");
    }
    await openMenu(shared);
    const guide = shared.locator("#usage-guide-btn");
    assert.deepEqual([await guide.innerText(), await guide.getAttribute("aria-label")], ["說明", "使用說明：初次遊玩"], "share offers only the tabletop guide");
    assert.equal(await guide.isDisabled(), false, "the tabletop tour stays open in share mode");
    await closeMenu(shared);
    // Programmatic entries are refused as well, so nothing can re-enable the selects.
    await shared.evaluate(async () => {
      quickBuild.open();
      await onboardingTour.start();
    });
    assert.equal(await shared.locator("#quick-build-wizard.open").count(), 0, "quick build never opens in share mode");
    assert.equal(await shared.evaluate(() => onboardingTour.active), false, "the sheet tour never starts in share mode");
    assert.equal(await shared.locator("#tour-overlay").getAttribute("aria-hidden"), "true");
    assert.equal(await shared.evaluate(() => window.SHARE_MODE), true, "share mode is never dropped");
    assert.deepEqual(await identity(shared), locked, "identity stays locked after refused entries");

    // 初次遊玩可以走完，走完後角色、鎖定與看的人的本機資料都不變。
    const lockState = () => shared.evaluate(() => JSON.stringify({
      data: collectShareState(),
      locked: [...document.querySelectorAll('[data-share-locked="true"]')].map(control => [control.id, control.inert, control.readOnly, control.disabled])
    }));
    const localBefore = await shared.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
    const databasesBefore = await shared.evaluate(() => indexedDB.databases());
    const lockBefore = await lockState();
    await enter(shared);
    for (let index = 1; index < 8; index += 1) {
      await shared.locator("#tour-next-btn").click();
      await ready(shared, index);
    }
    await shared.locator("#tour-next-btn").click();
    await closed(shared);
    assert.equal(await lockState(), lockBefore, "the tabletop tour leaves the character and its locks unchanged");
    assert.equal(await shared.evaluate(() => JSON.stringify(Object.entries(localStorage).sort())), localBefore, "the tabletop tour writes nothing to the viewer's device");
    assert.deepEqual(await shared.evaluate(() => indexedDB.databases()), databasesBefore, "the share tour leaves the role database untouched");
    assert.deepEqual(await identity(shared), locked, "identity stays locked after the tabletop tour");
    assert.equal(await shared.evaluate(() => window.SHARE_MODE), true, "share mode survives the tabletop tour");
  } finally { await shared.close(); }

  const failed = await openPage();
  try {
    const failedUrl = new URL(url); failedUrl.searchParams.set("analytics", "owner"); failedUrl.hash = "#s2=not-a-valid-share";
    await failed.goto(failedUrl.href);
    const dialog = failed.getByRole("dialog", { name: "分享連結讀取失敗", exact: true });
    await dialog.waitFor();
    assert.equal(await failed.evaluate(() => WorkspaceCharacters.ready()), false, "a failed share has not opened the local workspace");
    for (const selector of [...entries, "#usage-guide-btn"]) assert.equal(await failed.locator(selector).isDisabled(), true, `${selector} stays closed after a failed share`);
    await failed.evaluate(() => quickBuild.open());
    assert.equal(await failed.locator("#quick-build-wizard.open").count(), 0);
    const home = failed.locator("#workspace-home").getByRole("heading", { name: "選角頁面", exact: true });
    await failed.keyboard.press("Escape");
    await home.waitFor();
    await failed.goto(failedUrl.href);
    await dialog.getByRole("button", { name: /回.*選角頁面/u }).click();
    await home.waitFor();
  } finally { await failed.close(); }
  assert.deepEqual(errors, [], "share mode entry browser errors");
  console.log("Share mode: identity selects locked, quick-build and sheet tour closed, tabletop tour preserves data, failed share isolates the workspace and returns home.");
}

// 透過商店公開的 wallet 介面建立一次已結帳草稿，讓每個匯入情境都從相同狀態開始。
// 購物簽章、餘額與暫存品項都由創角流程產生，商店 UI 另由 validate-spell-search 驗證。
async function makeOnboardingPurchase(page, url) {
  await openCharacter(page, url);
  await seedQuickBuild(page, {
    background: "soldier", race: "dwarf", class: "barbarian", alignment: "TN",
    backgroundWealth: "gold", classEquipmentMethod: "gold",
    classOptions: { skills: ["察覺", "求生"] },
    levelOne: { languages: ["dwarvish", "elvish"], weaponMasteries: ["巨斧", "手斧"] }
  }, "equipment");
  const { amounts, purchased, choices } = await page.evaluate(async () => {
    quickBuild.open();
    const shop = window.EquipmentShop;
    let wallet;
    try {
      window.EquipmentShop = { ...shop, open: options => { wallet = options.wallet; } };
      document.getElementById("quick-build-shop-open").click();
      const purchased = await wallet.purchaseItems([
        { name: "繩索", gearName: "", amount: 1, currency: "金幣", quantity: 2 },
        { name: "火把", gearName: "", amount: 1, currency: "銅幣", quantity: 1 }
      ]);
      return { amounts: [wallet.formatAmount(1234), MoneyTracker.formatAmount(1234)], purchased, choices: quickBuild.getDraft().choices };
    } finally {
      window.EquipmentShop = shop;
      quickBuild.close(false);
    }
  });
  assert.deepEqual(amounts, ["12 金幣 3 銀幣 4 銅幣", "1 白金幣 2 金幣 3 銀幣 4 銅幣"], "創角／角色卡的幣值進位");
  assert.equal(purchased, true);
  return choices;
}

async function verifyQuickBuildSafety(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    const choices = await makeOnboardingPurchase(page, url);
    // 草稿本身不算角色資料。空卡由橫幅進入時直接匯入，單獨填一項仍要能取消。
    const blank = await page.evaluate(() => collectStateObject());
    for (const field of ["characterName", "alignment", "gear-notes", "inventory", "blank"]) {
      await page.evaluate(({ field, blank }) => {
        if (field !== "blank" && field !== "inventory") blank[field] = field === "alignment" ? "LG" : "保留我";
        applyStateObject(blank);
        if (field === "inventory") Inventory.add({ itemId: "長劍", quantity: 1 });
      }, { field, blank });
      await seedQuickBuild(page, choices);
      const before = await page.evaluate(() => collectStateObject());
      await page.locator("#help-quick-build-btn").click();
      const review = page.locator("#quick-build-wizard .quick-build-lead").first();
      assert.equal((await review.innerText()).includes("取代目前角色卡"), field !== "blank", field);
      await page.locator("[data-import-mobile-card]").click();
      if (field === "blank") {
        await page.locator('[data-variant="quick-build-complete"] .app-dialog__close').click();
        assert.equal(await page.evaluate(() => collectStateObject().class), choices.class);
      } else {
        await page.getByRole("button", { name: "保留目前資料", exact: true }).click();
        assert.deepEqual(await page.evaluate(() => collectStateObject()), before, field);
        await page.locator(".quick-build-close").click();
      }
    }
    await page.evaluate(async blank => {
      applyStateObject({ ...blank, characterName: "保留的角色", class: "wizard", level: "3" });
      Inventory.add({ itemId: "長劍", quantity: 1 });
      ClassOptionMemory.remember("druid", { level: 3, values: { "druid-land": "arid" } });
      dndStorage.setItem("dnd.spellManagementMemories.v1", JSON.stringify({ version: 1, classes: { wizard: { level: 3, entries: [] } } }));
      if (!await saveAllFields()) throw new Error("未建立原始角色");
    }, blank);
    for (const scenario of ["abort", "exception", "commit"]) {
      await seedQuickBuild(page, choices);
      const before = await page.evaluate(async scenario => {
        if (!await flushPendingAutosave()) throw new Error("未儲存草稿");
        const original = WorkspaceCharacters.getActive();
        quickBuild.open();
        window.writes = 0;
        const put = IDBObjectStore.prototype.put;
        const fill = window.fillSaves;
        window.undoQuickFailure = () => { IDBObjectStore.prototype.put = put; window.fillSaves = fill; };
        if (scenario === "exception") window.fillSaves = () => { window.fillSaves = fill; throw new Error("test quick import"); };
        IDBObjectStore.prototype.put = function (...args) {
          const request = put.apply(this, args);
          if (this.name === "characters") {
            window.writes++;
            // 先扣住 IndexedDB 的完成通知，避免在工作區已經解開 Promise 之後才觀察。
            const complete = this.transaction.oncomplete;
            this.transaction.oncomplete = function (event) {
              window.finishQuickSave = () => complete.call(this, event);
            };
            if (scenario === "abort") this.transaction.abort();
          }
          return request;
        };
        return original;
      }, scenario);
      await page.locator("[data-import-mobile-card]").click();
      await page.getByRole("button", { name: "刪除並匯入", exact: true }).click();
      if (scenario === "commit") {
        await page.waitForFunction(() => Boolean(window.finishQuickSave));
        assert.equal(await page.locator('[data-variant="quick-build-complete"]').count(), 0, "角色提交前不能顯示成功");
        await page.evaluate(() => window.finishQuickSave());
      }
      await page.waitForFunction(() => document.querySelector(".app-dialog__header h2")?.textContent.startsWith("角色卡"));
      const after = await page.evaluate(async () => {
        window.undoQuickFailure();
        const active = WorkspaceCharacters.getActive();
        return { active, stored: await WorkspaceCharacters.get(active.id), state: collectStateObject(),
          completed: Boolean(document.querySelector('[data-variant="quick-build-complete"]')), writes };
      });
      assert.equal(after.completed, scenario === "commit", scenario);
      assert.equal(after.writes, scenario === "exception" ? 0 : 1);
      assert.deepEqual(after.active, after.stored);
      assert.deepEqual(after.state, after.stored.state);
      if (scenario !== "commit") {
        assert.deepEqual(after.stored, before);
        assert.equal(await page.evaluate(() => ClassOptionMemory.get("druid")?.values["druid-land"]), "arid");
        const flushed = await page.evaluate(async () => {
          if (!await flushPendingAutosave()) throw new Error("復原後無法存檔");
          return WorkspaceCharacters.get(WorkspaceCharacters.getActive().id);
        });
        assert.deepEqual(flushed, before, "復原後的下一次自動存檔也不能改動原角色、設定和草稿");
      } else {
        assert.equal(after.stored.state.class, "barbarian");
        assert.notEqual(after.stored.revision, before.revision);
      }
      await page.locator(".app-dialog__close").click();
    }
    for (const raw of ['{"version":99,"choices":{"future":true}}', "{", "", '{"version":12,"choices":[]}']) {
      const retained = await page.evaluate(async raw => {
        dndStorage.setItem(quickBuild.storageKey, raw);
        if (!await flushPendingAutosave()) throw new Error("無法存入測試草稿");
        quickBuild.open();
        quickBuild.close();
        return dndStorage.getItem(quickBuild.storageKey);
      }, raw);
      assert.equal(retained, raw, "不能清除或覆寫無法還原的草稿");
      await page.getByRole("button", { name: "保留進度", exact: true }).click();
      assert.equal(await page.evaluate(() => quickBuild.saveDraft()), false);
      assert.equal(await page.evaluate(() => dndStorage.getItem(quickBuild.storageKey)), raw);
    }
    await page.evaluate(() => quickBuild.open());
    await page.getByRole("button", { name: "重置快速創角", exact: true }).click();
    await page.locator(".quick-build-close").click();
    assert.equal(await page.evaluate(() => JSON.parse(dndStorage.getItem(quickBuild.storageKey)).version === quickBuild.createDraft().version), true);
  } finally { await page.close(); }
}

async function verifyImports(browser, url, viewport = { width: 1280, height: 800 }) {
  const page = await browser.newPage({ viewport });
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  if (viewport.width >= 1024) {
    // Every default equipment package lands in the inventory before the hands and armor are written,
    // so the inventory-limited equipment selects accept the quick-build loadout.
    await openCharacter(page, url);
    const { loadouts, backgrounds } = await page.evaluate(() => ({
      loadouts: CoreRules.quickBuild.loadouts,
      backgrounds: Object.keys(backgroundRules)
    }));
    let count = 0;
    for (const [index, [classKey, packages]] of Object.entries(loadouts).entries()) {
      const background = backgrounds[index % backgrounds.length];
      for (const [id, pkg] of Object.entries(packages)) for (const mainHand of pkg.main) {
        const offHand = pkg.off[mainHand][0] || null;
        const key = `${classKey}:${id}:${mainHand}:${background}`;
        await importQuickBuild(page, {
          background, race: "dwarf", class: classKey, backgroundWealth: "default",
          classEquipmentMethod: id, classEquipmentOptions: { mainHand, offHand, instrument: "風笛" },
          classOptions: { tools: ["風笛", "鼓", "揚琴"] }
        }, { replace: count > 0 });
        count++;
        const probe = await page.evaluate(() => ({
          slots: [document.getElementById("mainHand").value, document.getElementById("offHand").disabled ? "" : document.getElementById("offHand").value, document.getElementById("armor").value],
          initial: Inventory.hasInitialEquipment(),
          customs: Inventory.entries().filter(entry => !entry.itemId).map(entry => entry.name),
          weights: Inventory.entries().filter(entry => !entry.itemId).map(entry => [entry.name, entry.weight ?? null]),
          holySymbol: Inventory.entries().some(entry => entry.itemId === "徽章（附於布料／盾牌）")
        }));
        assert.deepEqual(probe.slots, [mainHand, offHand || "", pkg.armor || ""], `${key} keeps the quick-build loadout`);
        assert.equal(probe.initial, true, `${key} marks initial equipment for the PDF`);
        assert.deepEqual(probe.customs.filter(name => name !== "法術書" && !name.endsWith("擇一")), [], `${key} maps starting equipment to catalog items`);
        if (classKey === "wizard") assert.deepEqual(probe.weights.filter(([name]) => name === "法術書"), [["法術書", 3]], `${key} gives the 3 lb spellbook`);
        if (["cleric", "paladin"].includes(classKey)) assert.equal(probe.holySymbol, true, `${key} gives the emblem holy symbol`);
      }
    }
    assert(count >= 12, "every class package is probed");
  }
  const choices = await makeOnboardingPurchase(page, url);
  for (const scenario of ["cancel", "complete", "warning", "failure", "pdf", "share", "close", "stored-manual-close", "stored-manual-escape"]) {
    await openCharacter(page, url);
    if (scenario === "cancel") await page.locator("#alignment").selectOption("LG");
    if (scenario.startsWith("stored-manual-")) {
      await page.evaluate(async () => {
        document.getElementById("weapon-attack-automation").checked = false;
        document.getElementById("atk-main-name").value = "舊角色的自訂攻擊";
        document.getElementById("atk-main-hit").value = "+7";
        document.getElementById("atk-main-dmg").value = "1d8+5";
        saveAllFields();
        await flushPendingAutosave();
      });
      await reloadAsOwner(page);
      await page.waitForFunction(() => window.quickBuild && window.onboardingTour);
      assert.equal(await page.inputValue("#atk-main-name"), "舊角色的自訂攻擊");
    }
    if (scenario === "complete") {
      // Seed other-class memories before load so the card reset is observable.
      await page.evaluate(async () => {
        dndStorage.setItem("dnd.classOptionMemories.v1", JSON.stringify({ version: 1, classes: { druid: { level: 3, values: { "druid-land": "arid" }, lists: {} } } }));
        dndStorage.setItem("dnd.spellManagementMemories.v1", JSON.stringify({ version: 1, classes: { wizard: { level: 3, entries: [{ spellId: "light", spellClass: "wizard" }] } }, manual: null }));
        dndStorage.setItem("dnd.spellManagementBackup.v1", "{\"kept\":true}");
        // 自訂內容庫：快速創角只重置角色，不動作品。
        // 自創法術（全部施法職業、戲法與一環）：快速創角的法術清單不列（第 16.2a 節唯一的例外），作品照樣留著。
        const customSpell = (spellId, nameZh, level) => ({ spellId, nameZh, level, school: "塑能", castingTime: "action", castingTimeText: "", ritual: false,
          rangeType: "60", rangeFeet: 10, rangeText: "", verbal: true, somatic: true, material: false, materials: "", duration: "instant", durationText: "",
          concentration: false, description: "快速創角不列", classes: ["bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "warlock", "wizard"] });
        await UserContent.replaceLibrary({ version: 1, feats: [{ id: "user-feat-quickbld", name: "快速創角前寫的", type: "general",
          effects: [{ name: "效果", text: "說明" }] }], spells: [customSpell("custom-spell-qbcantrip", "快創戲法", 0), customSpell("custom-spell-qblevel1", "快創一環", 1)] });
        await flushPendingAutosave();
      });
      await reloadAsOwner(page);
      await page.waitForFunction(() => window.quickBuild && window.onboardingTour);
    }
    await seedQuickBuild(page, choices);
    await page.evaluate(scenario => {
      if (scenario === "warning") window.fillSkills = null;
      if (scenario === "failure") window.fillSaves = () => { throw new Error("test import failure"); };
      if (scenario === "pdf") window.downloadQuickBuildCompactPdf = async () => { window.pdfRequested = true; };
      if (scenario === "share") window.copyShareUrl = async () => { window.shareRequested = true; };
    }, scenario);
    if (scenario === "complete") await page.evaluate(() => SpellManagement.setManual(true, { confirm: false }));
    await page.evaluate(() => quickBuild.open());
    await page.locator('[data-import-mobile-card]').click();
    if (scenario === "cancel") {
      const before = await page.evaluate(() => collectStateObject());
      await page.locator(".app-dialog__actions .app-dialog__button--secondary").click();
      assert.deepEqual(await page.evaluate(() => collectStateObject()), before);
      await page.locator(".quick-build-close").click();
      await assertPageInteractive(page);
      continue;
    }
    await page.locator(".app-dialog__actions .app-dialog__button--danger").click();
    await page.waitForFunction(() => document.querySelector(".app-dialog__header h2")?.textContent.includes("角色卡"));
    if (scenario === "complete") {
      const storage = await page.evaluate(() => ({ options: dndStorage.getItem("dnd.classOptionMemories.v1"),
        spells: JSON.parse(dndStorage.getItem("dnd.spellManagementMemories.v1") || "{}").classes || {},
        backup: dndStorage.getItem("dnd.spellManagementBackup.v1"), notice: localStorage.getItem("dnd.spellManagementClassNoticeDisabled.v1") }));
      assert.equal(storage.options, null, "quick build clears class option memory");
      assert.equal(Object.hasOwn(storage.spells, "wizard"), false, "quick build clears other-class spell memory");
      assert.deepEqual([storage.backup, storage.notice], ['{"kept":true}', "true"], "legacy backup and notice preference are kept");
      assert.deepEqual(await page.evaluate(async () => [(await Twd20Data.readLibrary()).value.feats.map(feat => feat.id),
        UserContent.getState()?.feats.map(feat => feat.id), Boolean(getFeatRules("user-feat-quickbld"))]),
      [["user-feat-quickbld"], ["user-feat-quickbld"], true], "quick build keeps the custom feats in the device library");
      assert.deepEqual(await page.evaluate(() => [UserContent.getSpells().map(spell => spell.spellId),
        JSON.stringify(SpellManagement.getEntries()).includes("custom-spell-"),
        document.querySelectorAll('#quick-build-wizard option[value^="custom-spell-"]').length]),
      [["custom-spell-qbcantrip", "custom-spell-qblevel1"], false, 0], "quick build never lists or picks custom spells, and keeps them in the library");
      // Quick build ticks exactly the class saves and fills every calculated save and skill.
      assert.deepEqual(await page.evaluate(() => {
        const expected = new Set(getClassSaveProficiencies(document.getElementById("class").value));
        return {
          ticks: ["str", "dex", "con", "int", "wis", "cha"].every(id => document.getElementById(`prof-${id}`).checked === expected.has(id)),
          saves: ["str", "dex", "con", "int", "wis", "cha"].every(id => document.getElementById(`save-${id}`).value === formatSignedValue(getModifier(id) + (expected.has(id) ? getProficiencyBonus() : 0))),
          skills: Array.from(document.querySelectorAll('#tab-skills .skill-grid input[id^="skill-"]')).every(input => input.value),
          auto: document.getElementById("auto-calculate-key-stats-toggle").checked
        };
      }), { ticks: true, saves: true, skills: true, auto: true }, "quick build leaves correct automatic saves and skills");
      // The sheet's skill ticks are exactly what the quick-build draft acquired; the background's automatic ticking stays out of it.
      const quickBuildSkills = await page.evaluate(() => {
        const { skills = [], expertise = [] } = quickBuild.getDraft().acquisitions;
        return {
          acquired: [...new Set([...skills, ...expertise].map(item => item.name))].sort(),
          ticked: Object.keys(CharacterSkillAbilities).filter(skill => document.getElementById(`prof-${skill}`).checked || document.getElementById(`exp-${skill}`).checked).sort()
        };
      });
      assert.ok(quickBuildSkills.acquired.length, "quick build acquired skills");
      assert.deepEqual(quickBuildSkills.ticked, quickBuildSkills.acquired, "quick build ticks only the draft's skills");
      assert.deepEqual(await page.evaluate(() => window.ProficiencyCheck.getExtraIssues().map(issue => issue.message)), [], "a quick-build character has no extra skills or expertise");
      // Temporary quick-build purchases are paid from the starting gold only during the import.
      assert.deepEqual(await page.evaluate(() => ({
        money: ["pp", "gp", "sp", "cp"].map(id => document.getElementById(`money-balance-${id}`).value),
        log: JSON.parse(document.getElementById("money-log-data").value).map(entry => entry.note),
        gear: document.getElementById("gear-notes").value,
        inventory: Inventory.formatText()
      })), { money: ["0", "122", "9", "9"], log: ["購買繩索 ×2、火把"], gear: "", inventory: "繩索 ×2、火把" }, "quick-build shop purchases go into the inventory on import");
    }
    const firstTable = page.getByRole("button", { name: "初次遊玩", exact: true });
    assert.equal(await firstTable.count(), scenario === "failure" ? 0 : 1, await page.locator(".app-dialog__body").innerText());
    if (scenario !== "failure") {
      const dialog = page.locator('.app-dialog[data-variant="quick-build-complete"]');
      assert.equal(await dialog.locator("strong").textContent(), "角色完成，可以開始冒險了！");
      assert.deepEqual(await dialog.locator("li").allTextContents(), [
        "下載PDF：下載可列印的角色卡，方便面團使用。",
        "分享角卡：取得網址連結，將角色卡分享給 DM 查看。",
        "初次遊玩：透過導覽，認識手機跑團模式的基本操作。"
      ]);
      assert.deepEqual(await dialog.locator(".app-dialog__actions button").allTextContents(), ["下載PDF", "分享角卡", "初次遊玩"]);
      assert.equal(await dialog.locator(".app-dialog__button--primary").textContent(), "初次遊玩");
      assert.equal(await firstTable.isDisabled(), scenario === "warning", "incomplete imports keep the tour unavailable");
      const boxes = await dialog.locator(".app-dialog__actions button").evaluateAll(buttons => buttons.map(button => {
        const { x, y, width } = button.getBoundingClientRect();
        return { x, y, width, clipped: button.scrollWidth > button.clientWidth };
      }));
      assert(boxes.every(box => box.y === boxes[0].y && box.width > 0 && !box.clipped), "all three actions fit on one row");
      assert(boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x, "action order matches the descriptions");
    }
    assert.equal(await page.evaluate(() => onboardingTour.active), false);
    if (scenario !== "failure") {
      assert.equal(await page.evaluate(() => SpellManagement.isManual()), false, "quick build imports always activate automatic spell management");
      const hp = await page.evaluate(() => ({
        current: document.getElementById("hp").value,
        maximum: document.getElementById("hp-display").value
      }));
      assert(Number(hp.maximum) > 0);
      assert.equal(hp.current, hp.maximum, "quick-build import fills current HP with maximum HP");
      assert.deepEqual(await page.evaluate(() => ["barbarian-weapon-mastery-pick-1", "barbarian-weapon-mastery-pick-2"].map(id => document.getElementById(id)?.value)),
        ["巨斧", "手斧"], "quick-build weapon masteries fill the class page mastery selects");
    }
    if (scenario === "complete") {
      await firstTable.click();
      await ready(page, 0);
      await page.locator("#tour-skip-btn").click();
      await closed(page);
    } else if (scenario === "pdf") {
      await page.getByRole("button", { name: "下載PDF", exact: true }).click();
      assert.equal(await page.evaluate(() => window.pdfRequested), true);
    } else if (scenario === "share") {
      await page.getByRole("button", { name: "分享角卡", exact: true }).click();
      assert.equal(await page.evaluate(() => window.shareRequested), true);
    } else if (scenario === "failure") {
      await page.getByRole("button", { name: "知道了", exact: true }).click();
    } else if (scenario.startsWith("stored-manual-")) {
      if (scenario === "stored-manual-close") await page.locator(".app-dialog__close").click();
      else await page.keyboard.press("Escape");
      assert.deepEqual(await page.evaluate(() => ({
        inert: document.getElementById("main-content").inert,
        automation: document.getElementById("weapon-attack-automation").checked
      })), { inert: false, automation: true }, "import releases the page and keeps automation enabled after replacing old manual attacks");
    } else {
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(() => onboardingTour.active), false);
    }
    await assertPageInteractive(page);
  }
  await page.close();
  console.log(`Quick-build import (${viewport.width}px): stored manual attacks, close/Escape page unlock, confirmation cancellation, memory reset, completion copy/action order/layout, tour emphasis, warning/exception guards, PDF/share dispatch and close passed.`);
}

async function assertPageInteractive(page) {
  assert.equal(await page.locator("#main-content").evaluate(el => el.inert), false);
  assert.equal(await page.locator(".app-dialog").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("app-dialog-open")), false);
  assert.equal(await page.evaluate(() => document.body.style.position), "");
  await openMenu(page);
  assert.equal(await page.locator("#utility-menu-toggle").getAttribute("aria-expanded"), "true");
  await closeMenu(page);
  await page.evaluate(() => quickBuild.open());
  await page.locator(".quick-build-close").click();
  assert.equal(await page.locator("#main-content").evaluate(el => el.inert), false);
}

async function verifyPdfLifecycle(browser, url) {
  const page = await browser.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("dnd.spellManagementClassNoticeDisabled.v1", "true"); } catch {} });
  await openCharacter(page, url);
  await page.waitForFunction(() => window.quickBuild && window.onboardingTour);
  let attempts = 0;
  await page.route("**/pdf-retry-test.js", route => {
    attempts++;
    return attempts === 1 ? route.abort("failed")
      : route.fulfill({ contentType: "text/javascript", body: "window.pdfRetryLoaded = true;" });
  });
  assert.equal(await page.evaluate(() => loadScriptOnce("pdf-retry-test.js").then(() => false, () => true)), true);
  const retried = await page.evaluate(() => Promise.race([
    loadScriptOnce("pdf-retry-test.js").then(() => window.pdfRetryLoaded),
    new Promise(resolve => setTimeout(() => resolve("timed out"), 2000))
  ]));
  assert.equal(retried, true, "a failed PDF script must be fetched again on retry");
  assert.equal(attempts, 2);

  // Keep the real name dialog and export control flow; isolate font/PDF work.
  for (const scenario of ["cancel", "pending-cancel", "success", "failure"]) {
    await page.evaluate(scenario => {
      window.pdfExportCalls = 0;
      window.validatePdfCharacterName = () => scenario === "pending-cancel"
        ? new Promise(resolve => { window.finishPdfNameCheck = () => resolve({ fits: true }); })
        : Promise.resolve({ fits: true });
      window.preloadPdfExportAssets = async () => {};
      window.exportCharacterPdfFromState = async () => {
        window.pdfExportCalls++;
        if (scenario === "failure") throw new Error("test PDF export failure");
      };
      window.pdfFlow = downloadQuickBuildCompactPdf();
    }, scenario);
    await page.locator("#quick-build-pdf-character-name").fill("測試角色");
    if (scenario !== "cancel") await page.getByRole("button", { name: "下載 PDF", exact: true }).click();
    if (scenario === "pending-cancel") await page.waitForFunction(() => typeof window.finishPdfNameCheck === "function");
    if (scenario.endsWith("cancel")) {
      await page.getByRole("button", { name: "取消", exact: true }).click();
      if (scenario === "pending-cancel") await page.evaluate(() => finishPdfNameCheck());
    }
    if (scenario === "failure") {
      await page.getByRole("heading", { name: "PDF 匯出失敗", exact: true }).waitFor();
      await page.getByRole("button", { name: "關閉", exact: true }).click();
    }
    await page.evaluate(() => window.pdfFlow);
    assert.equal(await page.evaluate(() => window.pdfExportCalls), scenario.endsWith("cancel") ? 0 : 1);
    await assertPageInteractive(page);
  }
  await page.close();
  console.log("PDF lifecycle: failed-script retry, cancellation (including pending name validation), success/error cleanup and page interaction passed; PDF rendering was stubbed.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
